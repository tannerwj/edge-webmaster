import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { summarize } from "../src/logs/aggregate.ts";

const help=`Read an access log from standard input. Only numeric summaries and known
client labels reach stdout. Supply the complete ordered sites.log_scope result.
Works offline. Review the local counts before sharing.

  node scripts/summarize-logs.mjs --scope scope.json --day YYYY-MM-DD --format json < access.ndjson

  --format    json, cloudflare or combined
  --single-host   Required for Combined logs from one confirmed virtual host
  --complete      Assert that this is a finished and fully covered UTC day

Use --help or see docs/logs.md for fields and coverage.`;

async function run() {
  const string={type:"string"};
  const {values}=parseArgs({options:{scope:string,day:string,format:string,help:{type:"boolean",short:"h"},
    complete:{type:"boolean"},"single-host":{type:"boolean"}}});
  if (values.help) { console.log(help); return; }
  if (!values.scope || !values.day || !values.format) throw new Error("Specify --scope, --day and --format.");
  if (values.format==="combined" && !values["single-host"])
    throw new Error("Combined logs lack host information. Confirm a single site's file with --single-host.");
  const scope=JSON.parse(readFileSync(values.scope,"utf8"));
  const {aggregate,stats}=await summarize(process.stdin,scope,values.day,values.format);
  console.error(JSON.stringify(stats));
  if (!aggregate.totals.requests) throw new Error("No matching requests. Check the source, host, format and date.");
  if (values.day>new Date().toISOString().slice(0,10)) throw new Error("Use a recorded UTC day.");
  if (values.complete && (stats.invalid || values.day>=new Date().toISOString().slice(0,10)))
    throw new Error("Do not mark an unfinished day or a file with malformed rows as complete.");
  aggregate.complete=values.complete===true;
  console.log(JSON.stringify(aggregate));
}

run().catch(error=>{
  console.error(error.code || error instanceof SyntaxError || error instanceof TypeError ?
    "Check the options and exported page list." : error.message);
  process.exitCode=1;
});
