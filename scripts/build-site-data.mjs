#!/usr/bin/env node
// Rebuilds the public site lists in src/data/. They ship inside Keyhitch, so looking a site up
// never touches the network. Run by hand now and then; the output is committed.
//
//   node scripts/build-site-data.mjs <dir>
//
// <dir> holds:
//   password-rules.json, shared-credentials.json, shared-credentials-historical.json
//     from github.com/apple/password-manager-resources (quirks/)
//   twofactorauth/  an unpacked copy of github.com/2factorauth/twofactorauth
//   passkeys/       an unpacked copy of github.com/2factorauth/passkeys
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const src = process.argv[2];
if (!src) { console.error("Usage: node scripts/build-site-data.mjs <dir>"); process.exit(1); }
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "data");
const read = (f) => JSON.parse(readFileSync(join(src, f), "utf8"));
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
// One entry per line keeps diffs readable.
const write = (f, o) => writeFileSync(join(out, f),
  `{\n${Object.entries(sorted(o)).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(",\n")}\n}\n`);

// { domain: rule }
const rules = {};
for (const [d, r] of Object.entries(read("password-rules.json"))) if (HOST.test(d)) rules[d] = r["password-rules"];
write("password-rules.json", rules);

// { domain: group } for sites known to share one set of accounts, now or in the past.
const parent = new Map();
const find = (d) => { while (parent.get(d) !== d) d = parent.get(d); return d; };
const join2 = (a, b) => { for (const d of [a, b]) if (!parent.has(d)) parent.set(d, d); parent.set(find(b), find(a)); };
for (const g of [...read("shared-credentials.json"), ...read("shared-credentials-historical.json")]) {
  const all = [...(g.shared ?? []), ...(g.from ?? []), ...(g.to ?? [])].filter((d) => HOST.test(d));
  all.forEach((d) => join2(all[0], d));
}
write("shared-sites.json", Object.fromEntries([...parent.keys()].map((d) => [d, find(d)])));

// { domain: { c?: 1, p?: 1, d?: help page } }: c = codes from an app, p = signing in with a passkey.
const options = {};
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".json") ? [join(dir, e.name)] : []));
const each = (repo, fn) => {
  for (const f of walk(join(src, repo, "entries"))) {
    const domainFromName = f.split("/").pop().replace(/\.json$/, "");
    for (const e of Object.values(JSON.parse(readFileSync(f, "utf8")))) {
      const doc = /^https:\/\//.test(e.documentation ?? "") ? e.documentation : undefined;
      for (const d of [e.domain ?? domainFromName, ...(e["additional-domains"] ?? [])]) if (HOST.test(d)) fn(d, e, doc);
    }
  }
};
each("twofactorauth", (d, e, doc) => { if (e.tfa?.includes("totp")) options[d] = { ...options[d], c: 1, ...(doc && { d: doc }) }; });
each("passkeys", (d, e, doc) => { if (e.passwordless) options[d] = { ...options[d], p: 1, ...(doc && { d: doc }) }; });
write("sign-in-options.json", options);
console.log(`${Object.keys(rules).length} password rules, ${parent.size} linked sites, ${Object.keys(options).length} sites with codes or passkeys`);
