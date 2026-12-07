// Main service for the Supabase Edge Runtime in the Reloops Docker stack.
//
// Routes /functions/v1/<name> to supabase/functions/<name> and enforces each
// function's `verify_jwt` setting from supabase/config.toml, the way
// `supabase functions serve` does in development. The self-hosted Supabase
// router only has a single global switch, which would block the public share
// and API endpoints that config.toml marks `verify_jwt = false`.
//
// The functions config (functions.json next to this file) is generated from
// config.toml by scripts/docker-functions-config.mjs when the image starts.

declare const EdgeRuntime: {
  userWorkers: {
    create(options: Record<string, unknown>): Promise<{ fetch(request: Request): Promise<Response> }>;
  };
  applySupabaseTag?(request: Request, forwarded: Request): void;
};

type FunctionConfig = { verifyJWT: boolean; importMapPath?: string };

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const FUNCTIONS_DIR = `${ROOT}/supabase/functions`;
const JWT_SECRET = Deno.env.get("JWT_SECRET") ?? "";
const MAX_WORKER_RETRIES = 3;

// The router needs the signing secret; user functions never do.
const HIDDEN_ENV = new Set(["HOME", "HOSTNAME", "PATH", "PWD", "JWT_SECRET"]);

const functionsConfig: Record<string, FunctionConfig> = JSON.parse(
  await Deno.readTextFile(`${ROOT}/main/functions.json`),
);
console.log(`Serving ${Object.keys(functionsConfig).length} functions from ${FUNCTIONS_DIR}`);

const ERROR_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Expose-Headers": "sb-error-code",
};

function errorResponse(status: number, code: string, message: string) {
  return Response.json(
    { code, message, msg: message },
    { status, headers: { ...ERROR_HEADERS, "sb-error-code": code } },
  );
}

function base64UrlDecode(value: string) {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "="));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

let hmacKey: Promise<CryptoKey> | undefined;
function getHmacKey() {
  hmacKey ??= crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(JWT_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return hmacKey;
}

// The stack only issues legacy HS256 keys (anon, service_role and GoTrue
// session tokens all share JWT_SECRET), so WebCrypto is enough here.
async function verifyJwt(token: string): Promise<string | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return "UNAUTHORIZED_INVALID_JWT_FORMAT";
  try {
    const header = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0])));
    if (header.alg !== "HS256") return "UNAUTHORIZED_UNSUPPORTED_TOKEN_ALGORITHM";
    const valid = await crypto.subtle.verify(
      "HMAC",
      await getHmacKey(),
      base64UrlDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    if (!valid) return "UNAUTHORIZED_LEGACY_JWT";
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1])));
    if (typeof payload.exp === "number" && payload.exp * 1000 < Date.now()) return "UNAUTHORIZED_LEGACY_JWT";
    return null;
  } catch {
    return "UNAUTHORIZED_INVALID_JWT_FORMAT";
  }
}

function bearer(value: string | null): string | null {
  const [scheme, token, ...rest] = (value ?? "").trim().split(/\s+/);
  return scheme?.toLowerCase() === "bearer" && token && rest.length === 0 ? token : null;
}

// Kong copies the apikey into `sb-api-key` (see docker/kong/kong.yml), which
// covers callers that send only an apikey header.
function requestToken(req: Request): string | null {
  const fromAuthorization = bearer(req.headers.get("authorization"));
  if (fromAuthorization && !fromAuthorization.startsWith("sb_")) return fromAuthorization;
  const compat = req.headers.get("sb-api-key");
  return compat ? bearer(compat) ?? compat.trim() : null;
}

function workerError(error: unknown): Response {
  const errors = Deno.errors as Record<string, (abstract new (...args: never[]) => Error) | undefined>;
  const is = (name: string) => errors[name] !== undefined && error instanceof errors[name]!;
  if (is("InvalidWorkerCreation")) return errorResponse(503, "BOOT_ERROR", "Function failed to start (please check logs)");
  if (is("WorkerRequestCancelled")) return errorResponse(546, "WORKER_LIMIT", "Function hit a resource limit (please check logs)");
  if (is("InvalidWorkerResponse") || is("WorkerAlreadyRetired")) {
    return errorResponse(500, "WORKER_ERROR", "Function exited due to an error (please check logs)");
  }
  return errorResponse(500, "EDGE_FUNCTION_ERROR", "Internal Server Error");
}

Deno.serve(async (req: Request) => {
  const { pathname } = new URL(req.url);
  if (pathname === "/_internal/health") return Response.json({ message: "ok" });

  const name = pathname.split("/")[1];
  const config = name ? functionsConfig[name] : undefined;
  if (!name || !config) return errorResponse(404, "NOT_FOUND", "Requested function was not found");

  if (req.method !== "OPTIONS" && config.verifyJWT) {
    const token = requestToken(req);
    if (!token) return errorResponse(401, "UNAUTHORIZED_NO_AUTH_HEADER", "Missing authorization header");
    const failure = await verifyJwt(token);
    if (failure) return errorResponse(401, failure, "Invalid JWT");
  }

  const env = { ...Deno.env.toObject(), SUPABASE_FUNCTION_SLUG: name };
  const envVars = Object.entries(env).filter(([key]) => !HIDDEN_ENV.has(key));

  const callWorker = async (request: Request, retriesLeft: number): Promise<Response> => {
    const retry = retriesLeft > 0 ? request.clone() : null;
    try {
      const worker = await EdgeRuntime.userWorkers.create({
        servicePath: `${FUNCTIONS_DIR}/${name}`,
        memoryLimitMb: 256,
        workerTimeoutMs: 400_000,
        noModuleCache: false,
        importMapPath: config.importMapPath,
        envVars,
        forceCreate: false,
        cpuTimeSoftLimitMs: 1000,
        cpuTimeHardLimitMs: 2000,
      });
      const forwarded = new Request(request);
      forwarded.headers.delete("sb-api-key");
      EdgeRuntime.applySupabaseTag?.(request, forwarded);
      return await worker.fetch(forwarded);
    } catch (error) {
      const retired = (Deno.errors as Record<string, unknown>).WorkerAlreadyRetired;
      if (retry && typeof retired === "function" && error instanceof retired) {
        EdgeRuntime.applySupabaseTag?.(request, retry);
        return await callWorker(retry, retriesLeft - 1);
      }
      console.error(`[functions] ${name} failed`, error);
      return workerError(error);
    }
  };

  return await callWorker(req, MAX_WORKER_RETRIES);
});
