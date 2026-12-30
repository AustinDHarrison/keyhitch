// Sites where you've turned Keyhitch's list off. Kept in this browser only (never synced).
export const OFF_KEY = "offSites";
export const siteKey = (host) => String(host ?? "").toLowerCase().replace(/^www\./, "");

export async function offSites() {
  const { [OFF_KEY]: list = [] } = await chrome.storage.local.get(OFF_KEY);
  return list;
}
export async function isOff(...hosts) {
  const list = await offSites();
  return hosts.some((h) => h && list.includes(siteKey(h)));
}
export async function setOff(host, off) {
  const key = siteKey(host);
  if (!key) return;
  const list = (await offSites()).filter((h) => h !== key);
  await chrome.storage.local.set({ [OFF_KEY]: off ? [...list, key].sort() : list });
}
