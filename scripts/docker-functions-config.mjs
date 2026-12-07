import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Reads `[functions.<name>] verify_jwt = false` sections from config.toml.
// Functions without a section keep Supabase's default of verify_jwt = true.
export function parseVerifyJwt(configToml) {
  const settings = {};
  let current = null;
  for (const rawLine of configToml.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const section = /^\[([^\]]+)\]$/.exec(line);
    if (section) {
      const match = /^functions\.("?)([A-Za-z0-9_-]+)\1$/.exec(section[1].trim());
      current = match ? match[2] : null;
      continue;
    }
    const verify = /^verify_jwt\s*=\s*(true|false)$/.exec(line);
    if (current && verify) settings[current] = verify[1] === "true";
  }
  return settings;
}

// Builds the routing table the Docker functions router (docker/functions-main)
// loads: every directory under supabase/functions with an index.ts, except
// shared folders whose names start with an underscore.
export function buildFunctionsConfig({ functionsDir, configToml, routerRoot }) {
  const verifyJwt = parseVerifyJwt(configToml);
  const config = {};
  for (const entry of readdirSync(functionsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith("_")) continue;
    if (!existsSync(join(functionsDir, entry.name, "index.ts"))) continue;
    const denoJson = join(functionsDir, entry.name, "deno.json");
    config[entry.name] = {
      verifyJWT: verifyJwt[entry.name] ?? true,
      ...(existsSync(denoJson) ? { importMapPath: `${routerRoot}/supabase/functions/${entry.name}/deno.json` } : {}),
    };
  }
  return config;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Usage: node docker-functions-config.mjs <supabase dir> <output file> <path the router sees>
  const [supabaseDir = "supabase", output = "functions.json", routerRoot = "/home/deno/reloops"] = process.argv.slice(2);
  const config = buildFunctionsConfig({
    functionsDir: join(supabaseDir, "functions"),
    configToml: readFileSync(join(supabaseDir, "config.toml"), "utf8"),
    routerRoot,
  });
  writeFileSync(output, `${JSON.stringify(config, null, 2)}\n`);
  const open = Object.entries(config).filter(([, value]) => !value.verifyJWT).map(([name]) => name);
  console.log(`Wrote ${Object.keys(config).length} functions (${open.length} without JWT verification) to ${output}`);
}
