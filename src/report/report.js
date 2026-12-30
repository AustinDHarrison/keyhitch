// Builds a report about a page Keyhitch doesn't fill. Nothing leaves this page until you press a button.
import { rpc } from "../ui/rpc.js";

const $ = (id) => document.getElementById(id);
const tabId = Number(new URLSearchParams(location.search).get("tab"));
let host = "";
const line = (f) => Object.entries(f).map(([k, v]) => `${k}=${typeof v === "string" ? JSON.stringify(v) : v}`).join(" ");

try {
  const r = await rpc("reportPage", { tabId });
  host = r.hostname;
  $("details").value = [`Site: ${r.hostname}${r.secure ? "" : " (not https)"}`, `Keyhitch ${chrome.runtime.getManifest().version}, Chrome ${/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] ?? "?"}`,
    ...r.frames.flatMap((f) => ["", `In the ${f.frame === "page" ? "page" : `frame ${f.frame}`} (${f.forms} form${f.forms === 1 ? "" : "s"}):`, ...f.fields.map((x) => `- ${line(x)}`)]),
    ...(r.frames.length ? [] : ["", "Keyhitch found no fields on this page."])].join("\n");
  $("send").disabled = $("copy").disabled = false;
} catch (e) {
  $("details").value = "";
  $("msg").textContent = `${e.message}. Reload the page you're reporting, then try again.`;
}

const text = () => `${$("note").value.trim() || "(no description)"}\n\n\`\`\`\n${$("details").value.trim().replaceAll("```", "'''")}\n\`\`\``;
$("copy").addEventListener("click", async () => { await navigator.clipboard.writeText(text()); $("msg").textContent = "Copied."; });
$("send").addEventListener("click", async () => {
  const url = new URL("https://github.com/AustinDHarrison/keyhitch/issues/new");
  url.searchParams.set("title", `Won't fill: ${host}`);
  url.searchParams.set("body", text());
  // GitHub refuses very long links: put the report on the clipboard instead.
  if (url.href.length > 7500) {
    await navigator.clipboard.writeText(text());
    url.searchParams.set("body", "Paste the report here (it's on your clipboard).");
  }
  chrome.tabs.create({ url: url.href });
});
