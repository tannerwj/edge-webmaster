import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";

const exec = promisify(execFile);
const suite = process.argv[2] ?? "smoke";
if (!["smoke", "access", "onboarding", "full"].includes(suite) || process.argv.length > 3)
  throw Error("Choose smoke, access, onboarding or full.");
if (JSON.parse(readFileSync("package.json")).version !== JSON.parse(readFileSync("server.json")).version)
  throw Error("Match server.json to package.json before shipping.");

async function check(title, command, ...args) {
  const start = performance.now();
  try {
    const { stdout } = await exec(command, args, { maxBuffer: 8 * 1024 * 1024 });
    const passes = stdout.match(/^PASS /gm)?.length;
    console.log("✓", title, passes ? "(" + passes + " checks)" : "", ((performance.now()-start)/1000).toFixed(1)+"s");
  } catch (error) {
    console.error(title, "failed", error.stdout?.slice(-5000), error.stderr?.slice(-5000) || error.message);
    process.exitCode = 1;
  }
}

await check("Dashboard", process.execPath, "scripts/build-frontend.mjs");
if (!process.exitCode) await Promise.all([
  check("Unit tests", "vitest", "run"),
  check("Type checks, lint and size", "abacus", "check", "--with-size"),
  check(suite, "bash", "tests/e2e/local.sh", suite),
]);
