import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createWebServer } from "./serve-web.mjs";
import { configureDockerWeb } from "./configure-docker-web.mjs";

test("built app serves SPA routes, PDF workers, HEAD requests, and health without exposing missing assets", async () => {
  const dir = mkdtempSync(join(tmpdir(), "reloops-web-test-"));
  writeFileSync(join(dir, "index.html"), "<html>Reloops</html>");
  writeFileSync(join(dir, "pdf.worker.min.mjs"), "export const worker = true;");
  const server = createWebServer(dir);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const route of ["/", "/workspace/a/projects/b", "/share/project/link"]) {
      const response = await fetch(base + route);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), "<html>Reloops</html>");
    }
    const worker = await fetch(base + "/pdf.worker.min.mjs");
    assert.equal(worker.status, 200);
    assert.match(worker.headers.get("content-type"), /javascript/);
    assert.equal(worker.headers.get("x-content-type-options"), "nosniff");
    const head = await fetch(base + "/pdf.worker.min.mjs", { method: "HEAD" });
    assert.equal(head.headers.get("content-length"), String(Buffer.byteLength("export const worker = true;")));
    assert.equal(await head.text(), "");
    assert.deepEqual(await (await fetch(base + "/healthz")).json(), { status: "ok" });
    assert.equal((await fetch(base + "/assets/missing.js")).status, 404);
    assert.equal((await fetch(base + "/", { method: "POST" })).status, 405);
    assert.equal((await fetch(base + "/%2e%2e%2fsecret")).status, 400);
    assert.equal((await fetch(base + "/%bad")).status, 400);
  } finally {
    await new Promise(resolve => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("runtime web configuration injects public settings, excludes service keys, and can change between restarts", () => {
  const dir = mkdtempSync(join(tmpdir(), "reloops-config-test-"));
  const source = join(dir, "source"), target = join(dir, "target"), envPath = join(dir, ".env");
  mkdirSync(source);
  writeFileSync(join(source, "app.js"), 'const url="http://reloops-runtime.invalid"; const anon="RELOOPS_RUNTIME_ANON_KEY";');
  const configure = (key) => {
    writeFileSync(envPath, `VITE_SUPABASE_URL=http://127.0.0.1:56321\nVITE_SUPABASE_ANON_KEY=${key}\nVITE_APP_URL=http://127.0.0.1:6173\nSUPABASE_SERVICE_ROLE_KEY=never-in-the-browser\n`);
    configureDockerWeb({ source, target, envPath });
    return readFileSync(join(target, "app.js"), "utf8");
  };
  try {
    assert.equal(configure('public-key"escaped'), 'const url="http://127.0.0.1:56321"; const anon="public-key\\"escaped";');
    const second = configure("new-key");
    assert.match(second, /new-key/);
    assert.doesNotMatch(second, /never-in-the-browser|public-key|runtime.invalid/);
    writeFileSync(envPath, "VITE_SUPABASE_URL=http://localhost\n");
    assert.throws(() => configureDockerWeb({ source, target, envPath }), /configuration is missing/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("startup waits for stable project sharing readiness, not just bootstrap", async () => {
  const { waitForFunctions } = await import("./wait-functions.mjs");
  let attempts = 0;
  await waitForFunctions({ pollIntervalMs: 1, timeoutMs: 2000, fetchImpl: async (url, options) => {
    if (url.endsWith("/bootstrap")) return new Response("Unauthorized", { status: 401 });
    assert.equal(options.method, "POST");
    assert.equal(JSON.parse(options.body).action, "get");
    attempts += 1;
    // A transient upstream failure must reset consecutive readiness.
    if (attempts === 1 || attempts === 3) return new Response("Bad gateway", { status: 502 });
    return Response.json({ error: "Share link not found" }, { status: 404 });
  }});
  assert.equal(attempts, 5);
  await assert.rejects(waitForFunctions({ pollIntervalMs: 1, timeoutMs: 5, fetchImpl: async () => {
    throw new Error("Backend unavailable");
  }}), /startup timeout/);
});

test("functions router config keeps config.toml verify_jwt settings and skips shared folders", async () => {
  const { buildFunctionsConfig, parseVerifyJwt } = await import("./docker-functions-config.mjs");
  assert.deepEqual(
    parseVerifyJwt('[functions.share]\nverify_jwt = false # public\n[functions."api-keys"]\nverify_jwt = true\n[api]\nverify_jwt = false\n'),
    { share: false, "api-keys": true },
  );
  const config = buildFunctionsConfig({
    functionsDir: "supabase/functions",
    configToml: readFileSync("supabase/config.toml", "utf8"),
    routerRoot: "/home/deno/reloops",
  });
  assert.equal(config._shared, undefined);
  // Public share links must stay reachable without a session.
  for (const name of ["share", "project-share", "api-assets"]) assert.equal(config[name].verifyJWT, false, name);
  // Functions without a config.toml section keep Supabase's default.
  assert.equal(config.bootstrap.verifyJWT, true);
  assert.equal(config["api-assets"].importMapPath, "/home/deno/reloops/supabase/functions/api-assets/deno.json");
});

test("gen-keys signs anon and service keys with the generated JWT secret", async () => {
  const { createHmac } = await import("node:crypto");
  const { generateEnv } = await import("./docker-gen-keys.mjs");
  const env = Object.fromEntries(generateEnv().split("\n").filter(line => /^[A-Z_]+=/.test(line)).map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  for (const key of ["POSTGRES_PASSWORD", "JWT_SECRET", "ANON_KEY", "SERVICE_ROLE_KEY", "SECRET_KEY_BASE", "REALTIME_DB_ENC_KEY"]) assert.ok(env[key], key);
  assert.equal(env.REALTIME_DB_ENC_KEY.length, 16);
  assert.ok(env.SECRET_KEY_BASE.length >= 64);
  for (const [name, role] of [["ANON_KEY", "anon"], ["SERVICE_ROLE_KEY", "service_role"]]) {
    const [header, payload, signature] = env[name].split(".");
    assert.equal(createHmac("sha256", env.JWT_SECRET).update(`${header}.${payload}`).digest("base64url"), signature);
    assert.equal(JSON.parse(Buffer.from(payload, "base64url")).role, role);
  }
  assert.notEqual(generateEnv(), generateEnv());
});

test("Docker Kong config routes every API the app uses and carries no secrets", () => {
  const kong = readFileSync("docker/kong/kong.yml", "utf8");
  for (const path of ["/auth/v1/", "/rest/v1/", "/realtime/v1/", "/storage/v1/", "/functions/v1/"]) assert.match(kong, new RegExp(`- ${path.replace(/\//g, "\\/")}\\n`), path);
  assert.doesNotMatch(kong, /eyJ|\$\{|SERVICE_ROLE|JWT_SECRET/);
});
