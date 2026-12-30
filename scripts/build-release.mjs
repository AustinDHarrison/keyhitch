#!/usr/bin/env node
// Builds the Chrome Web Store package: dist/keyhitch-<version>.zip
// Same files as the developer build, minus the "key" field (the Web Store assigns its own ID
// and refuses packages that set one).
//   node scripts/build-release.mjs [--tag v0.5.0]   (with --tag, fails unless it matches the manifest)
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const tagArg = process.argv.indexOf("--tag");
if (tagArg > 0) {
  const tag = process.argv[tagArg + 1]?.replace(/^refs\/tags\//, "");
  if (tag !== `v${manifest.version}`) {
    console.error(`Tag ${tag} doesn't match manifest version ${manifest.version}. Bump "version" in manifest.json first.`);
    process.exit(1);
  }
}

const stage = join(root, "dist", "stage");
rmSync(join(root, "dist"), { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
for (const dir of ["src", "icons"]) cpSync(join(root, dir), join(stage, dir), { recursive: true });
for (const f of ["LICENSE", "NOTICE"]) cpSync(join(root, f), join(stage, f));
delete manifest.key;
writeFileSync(join(stage, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

const zip = join(root, "dist", `keyhitch-${manifest.version}.zip`);
execFileSync("zip", ["-qrX", zip, "."], { cwd: stage });
rmSync(stage, { recursive: true });
const sha = createHash("sha256").update(readFileSync(zip)).digest("hex");
writeFileSync(`${zip}.sha256`, `${sha}  keyhitch-${manifest.version}.zip\n`);
console.log(`${zip}\nsha256 ${sha}`);
