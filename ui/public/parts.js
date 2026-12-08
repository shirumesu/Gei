// What the views are built from: the DOM builder, number and time formats, entry chips, project
// pills, stat tiles, the bar chart, and conversation text.
import { projects, state } from "./data.js";
import { markdown } from "./markdown.js";

// DOM builder: strings become text nodes, never markup.
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? "" : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

// ---------- formats ----------
export const NONE = "—";
export const time = at => at ? at.slice(0, 16).replace("T", " ") : NONE;
export const clock = at => time(at).slice(11);
export const short = (text, n) => text.length > n ? `${text.slice(0, n)}…` : text;
// Shares under 10% keep one decimal, so a small share does not read as none.
export const ratio = value => value === null ? NONE : `${value > 0 && value < 0.1 ? (100 * value).toFixed(1) : Math.round(100 * value)}%`;
export const percent = (a, b) => b ? ratio(a / b) : NONE;
export function tokens(n) {
  if (n === null || n === undefined) return NONE;
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)}k`;
  return `${(n / 1e6).toFixed(n < 1e7 ? 2 : 1)}M`;
}
export function minutes(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return "不到 1 分";
  return minutes < 60 ? `${minutes} 分` : `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分` : ""}`;
}
export const ACTIONS = { put: "新增", replace: "修改", wrong: "标错", delete: "删除" };

// ---------- entries and projects ----------
export function chip(id, kind = "shown") {
  const item = state.entries.get(id);
  const label = { cited: "✓ ", lost: "↓ ", shown: "" }[kind];
  return h("a", { class: `chip ${kind}`, href: `#/e/${id}`, title: item ? item.do : "已不在记忆库里" }, `${label}${id}`);
}

export const projectPills = (base, current) => h("p", { class: "chips" },
  h("a", { class: current ? "pill" : "pill on", href: `#/${base}` }, "全部"),
  projects().map(name => h("a", { class: current === name ? "pill on" : "pill", href: `#/${base}/${encodeURIComponent(name)}` }, name)));

// Headline numbers: [label, value, note] each; a note says what the value counts or that it is an estimate.
export const tiles = list => h("div", { class: "tiles" }, list.filter(Boolean).map(([label, value, note]) =>
  h("div", { class: "tile" }, h("span", { class: "tile-label" }, label), h("span", { class: "tile-value" }, value), note ? h("span", { class: "tile-note" }, note) : null)));

// ---------- text ----------
// Conversation text as Markdown, with [m:<id>] citations linked; long text is clamped until expanded.
export function prose(text, clamp = 1400) {
  const body = markdown(text, { cite: id => chip(id, "cited") });
  if (text.length <= clamp) return body;
  body.classList.add("clamped");
  const toggle = h("button", { class: "more", type: "button" }, "展开全文");
  toggle.addEventListener("click", () => { toggle.textContent = body.classList.toggle("clamped") ? "展开全文" : "收起"; });
  return h("div", {}, body, toggle);
}

// ---------- chart ----------
const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  return node;
}

// Columns on one baseline, one series: bars: [{ label, value, tip: [lines] }]. Hovering or
// focusing a column shows its tip; the table beside the chart carries the same numbers.
export function columns(bars, { height = 160, format = String } = {}) {
  const width = 720, top = 12, bottom = 22, left = 56;
  const plot = height - top - bottom;
  const max = Math.max(1, ...bars.map(bar => bar.value));
  const slot = (width - left) / Math.max(bars.length, 1);
  const thick = Math.min(24, slot - 2);
  const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, class: "chart", role: "img" });
  for (const fraction of [0.5, 1]) {
    const y = top + plot * (1 - fraction);
    chart.append(svg("line", { x1: left, x2: width, y1: y, y2: y, class: "grid" }));
    const label = svg("text", { x: left - 6, y: y + 4, class: "axis", "text-anchor": "end" });
    label.textContent = format(Math.round(max * fraction));
    chart.append(label);
  }
  chart.append(svg("line", { x1: left, x2: width, y1: top + plot, y2: top + plot, class: "baseline" }));
  const tip = h("div", { class: "tip", hidden: true });
  bars.forEach((bar, index) => {
    const x = left + slot * index + (slot - thick) / 2;
    const barHeight = bar.value ? Math.max(2, plot * bar.value / max) : 0;
    const y = top + plot - barHeight;
    const r = Math.min(4, barHeight, thick / 2);
    const group = svg("g", { class: "column", tabindex: 0, "aria-label": [bar.label, ...bar.tip].join("，") });
    group.append(svg("rect", { x: left + slot * index, y: top, width: slot, height: plot, class: "hit" }));
    if (barHeight) {
      group.append(svg("path", { class: "bar", d: `M${x},${top + plot}V${y + r}Q${x},${y} ${x + r},${y}H${x + thick - r}Q${x + thick},${y} ${x + thick},${y + r}V${top + plot}Z` }));
    }
    if (bars.length <= 16 || index % Math.ceil(bars.length / 12) === 0) {
      const label = svg("text", { x: x + thick / 2, y: height - 6, class: "axis", "text-anchor": "middle" });
      label.textContent = bar.label.slice(5);
      group.append(label);
    }
    const show = () => {
      tip.replaceChildren(h("strong", {}, bar.label), ...bar.tip.map(line => h("div", {}, line)));
      tip.hidden = false;
      const at = (x + thick / 2) / width;
      tip.style.left = `${100 * at}%`;
      // Near either edge the tip hangs inward instead of past the chart.
      tip.style.transform = `translateX(${at < 0.15 ? 0 : at > 0.85 ? -100 : -50}%)`;
    };
    group.addEventListener("mouseenter", show);
    group.addEventListener("focus", show);
    group.addEventListener("mouseleave", () => { tip.hidden = true; });
    group.addEventListener("blur", () => { tip.hidden = true; });
    chart.append(group);
  });
  return h("div", { class: "chart-wrap" }, chart, tip);
}
