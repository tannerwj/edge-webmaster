// Maintainer releases use one immutable bundle and the existing bindings in each environment.
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual, parseArgs, promisify } from "node:util";
import { build } from "esbuild";

const exec = promisify(execFile);
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  "dry-run": { type: "boolean" }, "staging-only": { type: "boolean" }, migrate: { type: "boolean" },
}});
const dry = values["dry-run"];
const config = JSON.parse(readFileSync("wrangler.jsonc"));
const version = JSON.parse(readFileSync("package.json")).version;
const profile = process.env.CF_PROFILE || "personal";
const git = async (...args) => (await exec("git", args)).stdout.trim();
const revision = await git("rev-parse", "HEAD");
const { staging, production } = config.env;

async function checkTree() {
  if (dry) return;
  if (await git("status", "--porcelain") || await git("rev-parse", "HEAD") !== revision ||
      !(await git("ls-remote", "origin", "refs/heads/master")).startsWith(revision + "\t"))
    throw Error("Ship the clean commit pushed to master. Use --dry-run to preview local changes.");
}

// Keep account bindings and cf diagnostics out of release logs.
async function cf(cwd, ...args) {
  try {
    const { stdout, stderr } = await exec("cf", [...args, "--profile", profile], { cwd, timeout: 90000,
      env: { ...process.env, NO_COLOR: "1", NODE_OPTIONS: "--dns-result-order=ipv4first" } });
    try { return JSON.parse(stdout); } catch { return stdout + stderr; }
  } catch (error) {
    const message = error.stderr?.match(/"message":"([^"]{1,150})"/)?.[1];
    throw Error(args.slice(0,3).join(" ") + " failed. " + (message ?? "Check cf authentication and the selected profile."));
  }
}

function output(root, options, script) {
  const folder = join(root, ".cloudflare/output/v1");
  const target = join(folder, "workers/default");
  mkdirSync(join(target, "bundle"), { recursive: true });
  writeFileSync(join(folder, "config.json"), JSON.stringify({ buildContext: { isPreview: false } }));
  writeFileSync(join(target, "worker.config.json"), JSON.stringify({
    compatibilityDate: config.compatibility_date, ...options,
    manifest: { type: "complete", mainModule: "index.js", modules: { "index.js": { type: "esm" } } },
  }));
  writeFileSync(join(target, "bundle/index.js"), script);
  if (options.assets) cpSync(config.assets.directory, join(target, "assets"), { recursive: true });
}

function binding(value) {
  switch (value.type) {
    case "plain_text": return { type: "text", value: value.text };
    case "secret_text": return { type: "secret" };
    case "d1": return { type: "d1", id: value.database_id };
    case "kv_namespace": return { type: "kv", id: value.namespace_id };
    case "worker_loader": return { type: "worker-loader" };
    case "assets": return { type: "assets" };
    default: throw Error("Review new binding type before shipping.");
  }
}

async function deploy(root, target, bundle) {
  const { name, vars, d1_databases: [database], kv_namespaces: [kv] } = target;
  const dir = join(root, name);
  const worker = ["--worker", name];
  async function active() {
    const result = await cf(root, "workers", "deployments", "list", ...worker, "--per-page", "1");
    const [{ versions }] = result.deployments ?? result;
    if (versions.length !== 1 || versions[0].percentage !== 100) throw Error("A rollout is already in progress.");
    return versions[0].version_id;
  }
  const get = id => cf(root, "workers", "versions", "get", id, ...worker);
  const before = await get(await active());
  const { env } = before;
  const db = database.database_id;
  if (!db || env.DB.database_id !== db || env.OAUTH_KV?.namespace_id !== kv?.id ||
      env.PUBLIC_URL.text !== vars.PUBLIC_URL || env.MCP_MODE.text !== vars.MCP_MODE)
    throw Error("Check the database, OAuth namespace and origin for " + name);
  const bindings = Object.fromEntries(Object.entries(env).map(([key,value]) => [key,binding(value)]));
  output(dir, { name, env: bindings, compatibilityFlags: config.compatibility_flags,
    assets: { htmlHandling: "none", notFoundHandling: "none", runWorkerFirst: true } }, bundle);
  const upload = ["workers", "versions", "create", "--prebuilt", ...worker, "--tag", "v"+version, "--message", revision];
  const migrations = ["--dir", resolve(database.migrations_dir)];
  const pending = await cf(root,"d1","migrations","list",db,...migrations);
  if (!Array.isArray(pending)) throw Error("Could not verify migrations.");
  console.log(name, "current", before.id, "pending migrations", pending.map(row => row.Name));
  if (pending.length && !dry && !values.migrate) throw Error("Review migrations and pass --migrate to apply them.");
  await cf(dir, ...upload, "--dry-run");
  if (dry) return;
  const result = await cf(dir, ...upload);
  const id = /Worker Version ID:\s*([a-f0-9-]{36})/.exec(result)?.[1];
  if (!id) throw Error("Could not identify uploaded version. Traffic unchanged.");
  const after = await get(id);
  for (const key of ["env","assets","compatibility_date","compatibility_flags","usage_model","main_module"])
    if (!isDeepStrictEqual(before[key],after[key])) throw Error("Unexpected change to "+key+". Traffic unchanged.");
  if (pending.length) {
    await cf(root,"d1","migrations","apply",db,...migrations);
    if ((await cf(root,"d1","migrations","list",db,...migrations)).length) throw Error("Migrations still pending.");
  }
  if (await active() !== before.id) throw Error("Another release moved traffic.");
  const versions = JSON.stringify([{ version_id: id, percentage: 100 }]);
  await cf(dir, "workers", "deployments", "create", ...worker, "--strategy", "percentage", "--versions", versions);
  if (await active() !== id) throw Error("Could not verify the active deployment.");
  console.log(name, "deployed", id);
}

async function waitForRelease(check) {
  const deadline = Date.now() + 90000;
  do {
    if (await check().catch(() => false)) return;
    await delay(1500);
  } while (Date.now() < deadline);
  throw Error("The new revision did not pass the live check within 90s.");
}

// The account also protects workers.dev. Limit service access to this disposable name.
async function probeAccess(dir, name, domain, cleanup) {
  const access = (...args) => cf(dir, "zero-trust", "access", ...args);
  const token = await access("service-tokens", "create", "--name", name, "--duration", "1h");
  cleanup.push(() => access("service-tokens", "delete", token.id, "--force"));
  const policy = { name, decision:"non_identity", precedence:1, include:[{ service_token:{ token_id:token.id } }] };
  const app = await access("applications", "create", "--body",
    JSON.stringify({ name, type:"self_hosted", domain, policies:[policy] }));
  cleanup.unshift(() => access("applications", "delete", app.id, "--force"));
  return { "CF-Access-Client-Id":token.client_id, "CF-Access-Client-Secret":token.client_secret };
}

// Access protects staging. The temporary Worker accepts no target URL or request data.
// It can only compare the staged revision and signed assets and return a status code.
async function verifyStaging(root) {
  const name = "ew-check-" + randomUUID().replaceAll("-", "").slice(0, 20);
  const key = randomUUID();
  const dir = join(root, name);
  const origin = JSON.stringify(staging.vars.PUBLIC_URL);
  const files = JSON.parse(readFileSync("src/frontend.gen.ts","utf8").match(/UI_ASSET_FILES: .*? = (.*);/)[1]);
  output(dir, { name, workersDev: true, previewUrls: false, env: { STAGE: {type:"worker", worker:staging.name} } },
    `export default { async fetch(req, {STAGE}) {
      if (Date.now() > ${Date.now()+180000} || req.headers.get("Authorization") !== "Bearer ${key}") return new Response(null,{status:404});
      const get = path => STAGE.fetch(${origin} + path);
      const info = await (await get("/health")).json();
      if (!info.ok || info.revision !== "${revision}") return new Response(null,{status:503});
      const match = await Promise.all(${JSON.stringify(Object.keys(files))}.map(async path => {
        const res = await get(path);
        const hash = await crypto.subtle.digest("SHA-256",await res.arrayBuffer());
        return res.ok && path.endsWith(Array.from(new Uint8Array(hash,0,16),n=>n.toString(16).padStart(2,"0")).join("")+".js");
      }));
      return new Response(null,{status:match.every(Boolean) ? 204 : 503});
    }}`);
  const args = ["deploy", "--prebuilt"];
  await cf(dir,...args,"--dry-run");
  if (dry) return;
  console.log("Verifying staging with",name);
  const cleanup = [() => cf(dir,"workers","delete",name,"--force")];
  const failures = [];
  try {
    const result = await cf(dir,...args);
    const origin = result.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/)?.[0];
    if (!origin?.startsWith("https://"+name+".")) throw Error("Check temporary verification URL.");
    const auth = await probeAccess(dir,name,new URL(origin).hostname,cleanup);
    await waitForRelease(async () => (await fetch(origin, { headers:{...auth, authorization:"Bearer "+key}, redirect:"manual",
      signal:AbortSignal.timeout(5000) })).status === 204);
    console.log("Staging revision and", Object.keys(files).length, "assets verified.");
  } catch (error) { failures.push(error); }
  for (const remove of cleanup) {
    try { await remove(); } catch (error) { failures.push(error); }
  }
  if (failures.length) throw new AggregateError(failures, "Staging verification or cleanup failed for "+name);
}

await checkTree();
const verify = await exec(process.execPath, ["scripts/verify.mjs",...positionals], {maxBuffer: 2**22})
  .catch(e => { console.error(e.stdout, e.stderr); process.exit(1); });
console.log(verify.stdout.trim());
const bundle = (await build({ entryPoints:[config.main], bundle:true, format:"esm", minify:true, write:false,
  external:["cloudflare:*","node:*"], conditions:["workerd","worker","browser"], target:"es2022",
  define:{ __REVISION__: JSON.stringify(revision) } })).outputFiles[0].contents;
const root = mkdtempSync(join(tmpdir(),"ew-ship-"));
try {
  await checkTree();
  await deploy(root,staging,bundle);
  await verifyStaging(root);
  if (!values["staging-only"]) {
    await checkTree();
    await deploy(root,production,bundle);
    if (!dry) await waitForRelease(async () => {
      const reply = await fetch(production.vars.PUBLIC_URL+"/health",{redirect:"manual",signal:AbortSignal.timeout(5000)});
      const info = await reply.json();
      return info.ok && info.revision === revision && info.version === version;
    });
  }
  console.log(dry ? "Dry run complete." : "Verified",version,revision.slice(0,8));
} finally { rmSync(root,{recursive:true,force:true}); }
