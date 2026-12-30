#!/usr/bin/env node
// Shows which popular domains the lookalike check would warn about, to tune it.
//   node scripts/lookalike-report.mjs top-1m.csv [howMany]   (rows of "rank,domain" or just "domain")
import { readFileSync } from "node:fs";
import { lookalike, splitHost } from "../src/lib/lookalike.js";

const [file, max = "1000000"] = process.argv.slice(2);
const seen = new Set(), flagged = new Set(), hits = [];
let n = 0;
for (const line of readFileSync(file, "utf8").split("\n").slice(0, Number(max))) {
  const host = line.trim().split(",").pop();
  const site = splitHost(host)?.site;
  if (!site) continue;
  // Names repeat a lot in these lists: judge each site once, plus any host with a dot-com inside it.
  if (seen.has(site) && !/\.(com|org|net|io|me|us)\./.test(host)) continue;
  n++;
  seen.add(site);
  const r = lookalike(host);
  if (r && !flagged.has(site)) { flagged.add(site); hits.push(`${line.split(",")[0]}\t${r.reason}\t${host}\t${r.like}`); }
}
console.log(hits.join("\n"));
console.error(`${hits.length} sites flagged out of ${n} hosts`);
