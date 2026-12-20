// One small bar chart: one series over days, with a hover tooltip and a table view for screen readers.
const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

export function barChart(host, rows, { fmt = String, label = "" } = {}) {
  host.replaceChildren();
  const wrap = document.createElement("div"); wrap.className = "chart";
  const W = 600, H = 160, padB = 18, padT = 8;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", role: "img", "aria-label": label });
  for (const f of [0.5, 1]) svg.append(svgEl("line", { class: "grid", x1: 0, x2: W, y1: padT + (H - padT - padB) * (1 - f), y2: padT + (H - padT - padB) * (1 - f), "vector-effect": "non-scaling-stroke" }));
  const step = W / rows.length, bw = Math.max(1, step - 2); // 2px gap between bars
  const bars = rows.map((r, i) => {
    const h = r.value ? Math.max(2, (H - padT - padB) * (r.value / max)) : 0;
    const x = i * step + 1, y = H - padB - h;
    const rad = Math.min(4, bw / 2, h);
    // rounded top, square base
    const d = h ? `M${x},${H - padB} V${y + rad} Q${x},${y} ${x + rad},${y} H${x + bw - rad} Q${x + bw},${y} ${x + bw},${y + rad} V${H - padB} Z` : "";
    const path = svgEl("path", { class: "bar", d });
    svg.append(path);
    return path;
  });
  // labels: first, middle, last day
  for (const i of [0, Math.floor(rows.length / 2), rows.length - 1]) {
    if (!rows[i]) continue;
    const t = svgEl("text", { x: i * step + step / 2, y: H - 4, "text-anchor": i === 0 ? "start" : i === rows.length - 1 ? "end" : "middle" });
    t.textContent = rows[i].label.slice(5); svg.append(t);
  }
  const tip = document.createElement("div"); tip.className = "tip"; tip.hidden = true;
  const hit = svgEl("rect", { x: 0, y: 0, width: W, height: H, fill: "transparent" });
  svg.append(hit);
  const move = (e) => {
    const box = svg.getBoundingClientRect();
    const i = Math.min(rows.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * rows.length)));
    bars.forEach((b, j) => b.classList.toggle("dim", j !== i));
    tip.textContent = `${rows[i].label}  ${fmt(rows[i].value)}`;
    tip.style.left = `${((i + 0.5) / rows.length) * box.width}px`; tip.style.top = "0px"; tip.hidden = false;
  };
  hit.addEventListener("pointermove", move);
  hit.addEventListener("pointerleave", () => { tip.hidden = true; bars.forEach((b) => b.classList.remove("dim")); });
  wrap.append(svg, tip);
  // table view
  const det = document.createElement("details");
  const sum = document.createElement("summary"); sum.className = "eyebrow"; sum.textContent = "Table"; det.append(sum);
  const tbl = document.createElement("table"); tbl.className = "t";
  for (const r of rows.filter((r) => r.value)) {
    const tr = tbl.insertRow(); tr.insertCell().textContent = r.label;
    const c = tr.insertCell(); c.className = "n"; c.textContent = fmt(r.value);
  }
  if (!tbl.rows.length) { const tr = tbl.insertRow(); tr.insertCell().textContent = "Nothing in this period."; }
  det.append(tbl);
  host.append(wrap, det);
}
