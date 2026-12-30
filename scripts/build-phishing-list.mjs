#!/usr/bin/env node
// Builds the phishing list Keyhitch downloads: dist-list/phishing-list.bin and phishing-list.json.
//   node scripts/build-phishing-list.mjs <phishing domains.txt> <popular "rank,domain" csv> [previous phishing-list.json]
// Refuses to write a list that looks broken, so a bad day upstream leaves yesterday's copy in place.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { WIDTH, isIp } from "../src/lib/blocklist.js";
import { isBrandSite, isSharedSuffix, splitHost } from "../src/lib/lookalike.js";

const MIN = Number(process.env.MIN_ENTRIES ?? 20000), MAX = 2000000;
const [domainsFile, popularFile, prevFile] = process.argv.slice(2);
const clean = (s) => s.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");

const popular = new Set(readFileSync(popularFile, "utf8").split("\n").map((l) => clean(l.split(",").pop())).filter(Boolean));
const popularSites = new Set([...popular].map((h) => splitHost(h)?.site).filter(Boolean));
if (popular.size < 1000) throw new Error("The popular-sites list looks broken");

// These belong to a brand, but anyone can rent space under them, so a full address there is fair to list.
const RENTED = new Set(["amazonaws.com", "azure.com", "squarespace.com", "myshopify.com", "github.io"]);

const dropped = { invalid: 0, popular: 0 }, keep = new Set();
for (const line of readFileSync(domainsFile, "utf8").split("\n")) {
  const host = clean(line);
  if (!host || host.startsWith("#")) continue;
  const s = /^[a-z0-9._-]+$/.test(host) ? splitHost(host) : null;
  if (!s && isIp(host)) { keep.add(host); continue; }
  if (!s) { dropped.invalid++; continue; }
  // Reports often name a real service that hosted one bad page. Blaming the whole site would be wrong.
  if (popular.has(host) || popularSites.has(host) || (isBrandSite(s.site) && (host === s.site || !RENTED.has(s.site))) || isSharedSuffix(host)) { dropped.popular++; continue; }
  keep.add(host);
}
const count0 = keep.size;
if (count0 < MIN || count0 > MAX) throw new Error(`${count0} entries is outside ${MIN} to ${MAX}`);
if (prevFile && existsSync(prevFile)) {
  const prev = JSON.parse(readFileSync(prevFile, "utf8")).count;
  if (count0 < prev / 2 || count0 > prev * 3) throw new Error(`${count0} entries, but the last list had ${prev}`);
}

const keys = [...new Set([...keep].map((h) => createHash("sha256").update(h).digest("hex").slice(0, WIDTH * 2)))].sort();
const bin = Buffer.from(keys.join(""), "hex");
mkdirSync("dist-list", { recursive: true });
writeFileSync("dist-list/phishing-list.bin", bin);
writeFileSync("dist-list/phishing-list.json", `${JSON.stringify({ builtAt: new Date().toISOString(), count: keys.length, width: WIDTH,
  sha256: createHash("sha256").update(bin).digest("hex"),
  source: "Phishing.Database (https://github.com/Phishing-Database/Phishing.Database), MIT License, Copyright (c) 2018-2026 Mitchell Krog, Nissar Chababy and the Phishing.Database Contributors. Reduced to hashes; sites in the top million removed." }, null, 2)}\n`);
console.log(`${keys.length} entries, ${(bin.length / 1e6).toFixed(1)} MB. Left out: ${JSON.stringify(dropped)}`);
