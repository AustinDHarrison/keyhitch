export async function rpc(type, args = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...args });
  if (!res?.ok) {
    const err = new Error(res?.error ?? "No response");
    err.state = res?.state;
    throw err;
  }
  return res.data;
}

export const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat().filter((k) => k != null && k !== false));
  return el;
};

const letter = (host) => {
  const text = (host || "?").replace(/^www\./, "");
  let hash = 0;
  for (const c of text) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return h("span", { class: "avatar", style: `--hue:${Math.abs(hash) % 360}` }, text[0]?.toUpperCase() ?? "?");
};

/** Site icon from Chrome's favicon cache (no network request), letter tile as fallback. */
export function siteIcon(host, size = 32) {
  const wrap = h("span", { class: "site-icon" });
  if (!host) { wrap.append(letter("?")); return wrap; }
  const url = new URL(chrome.runtime.getURL("/_favicon/"));
  url.searchParams.set("pageUrl", `https://${host}`);
  url.searchParams.set("size", String(size));
  const img = h("img", { src: url.href, alt: "", width: size / 2 + 4, height: size / 2 + 4 });
  img.addEventListener("error", () => wrap.replaceChildren(letter(host)));
  wrap.append(img);
  return wrap;
}

export const avatar = (host) => siteIcon(host);

/** "123456" -> "123 456" */
export const groupCode = (c) => (c?.length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : c ?? "");

/** Seconds left in the current 30-second TOTP window (most sites use 30 s). */
export const totpRemaining = () => 30 - (Math.floor(Date.now() / 1000) % 30);
