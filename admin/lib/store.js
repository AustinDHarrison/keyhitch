// Small files under DATA_DIR: the audit log (one JSON line per event) and saved reply templates.
// The audit log records who did what and when. It never holds message bodies or passwords.
import { appendFile, readFile, writeFile, mkdir, rename, stat } from "node:fs/promises";
import { join } from "node:path";

export class Store {
  constructor(dir) { this.dir = dir; this.ready = mkdir(dir, { recursive: true, mode: 0o700 }); }
  path(name) { return join(this.dir, name); }

  async audit(entry) {
    await this.ready;
    const line = JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n";
    const file = this.path("audit.log");
    try { if ((await stat(file)).size > 5 * 1024 * 1024) await rename(file, this.path("audit.1.log")); } catch {}
    await appendFile(file, line, { mode: 0o600 });
  }

  async auditTail(n = 200) {
    await this.ready;
    try {
      const lines = (await readFile(this.path("audit.log"), "utf8")).trim().split("\n");
      return lines.slice(-n).reverse().map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } catch { return []; }
  }

  // Chrome Web Store numbers typed in from the developer dashboard, newest first.
  async storeStats() {
    await this.ready;
    try { return JSON.parse(await readFile(this.path("store-stats.json"), "utf8")); } catch { return []; }
  }
  async addStoreStats({ weeklyUsers, installs }) {
    const n = (v) => { const x = Math.round(Number(String(v ?? "").replace(/,/g, ""))); return v === "" || v == null || !Number.isFinite(x) ? null : Math.max(0, Math.min(1e9, x)); };
    const entry = { at: new Date().toISOString(), weeklyUsers: n(weeklyUsers), installs: n(installs) };
    if (entry.weeklyUsers == null && entry.installs == null) throw Object.assign(new Error("Enter a number."), { status: 400 });
    const list = [entry, ...(await this.storeStats())].slice(0, 200);
    const tmp = this.path("store-stats.json.tmp");
    await writeFile(tmp, JSON.stringify(list, null, 2), { mode: 0o600 });
    await rename(tmp, this.path("store-stats.json"));
    return list;
  }

  async templates() {
    await this.ready;
    try { return JSON.parse(await readFile(this.path("templates.json"), "utf8")); } catch { return []; }
  }

  async saveTemplates(list) {
    await this.ready;
    const clean = (Array.isArray(list) ? list : []).slice(0, 50).map((t) => ({
      name: String(t?.name || "").replace(/[\r\n]+/g, " ").trim().slice(0, 80), body: String(t?.body || "").slice(0, 10_000) })).filter((t) => t.name && t.body);
    const tmp = this.path("templates.json.tmp");
    await writeFile(tmp, JSON.stringify(clean, null, 2), { mode: 0o600 });
    await rename(tmp, this.path("templates.json"));
    return clean;
  }
}
