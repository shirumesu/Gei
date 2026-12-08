// 记忆: the entry list, sortable by how retrieval treated each entry in the loaded sessions, and
// one entry's page with every session that showed, cited, lost or changed it.
import { RECENT, entryStats, loaded, state } from "./data.js";
import { ACTIONS, NONE, chip, h, percent, projectPills, short, time } from "./parts.js";

const recent = item => item.used_at || item.updated_at;
// Each order: its label and its comparison; ties fall back to the most recent.
const ORDERS = {
  recent: ["最近用到或修改", () => 0],
  shown: ["送达最多", (a, b) => b.stats.shown - a.stats.shown],
  idle: ["find 查到却没引用", (a, b) => (a.stats.cited > 0) - (b.stats.cited > 0) || b.stats.found - a.stats.found],
  lost: ["落选最多", (a, b) => b.stats.lost - a.stats.lost],
  uses: ["累计用过最多", (a, b) => b.uses - a.uses],
};
const EMPTY = { shown: 0, found: 0, cited: 0, lost: 0 };

export function entries(project, order = "recent", query = "") {
  const sort = ORDERS[order] ? order : "recent";
  const stats = entryStats(project);
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  const list = [...state.entries.values()].filter(item => item.state === "active" && (!project || item.project === project))
    .filter(item => words.every(word => `${item.id} ${item.keys.join(" ")} ${item.when} ${item.do}`.toLowerCase().includes(word)))
    .map(item => ({ ...item, stats: stats.get(item.id) || EMPTY }))
    .sort((a, b) => ORDERS[sort][1](a, b) || recent(b).localeCompare(recent(a)));
  const go = (nextOrder, nextQuery) => { location.hash = `#/entries/${encodeURIComponent(project)}/${nextOrder}/${encodeURIComponent(nextQuery)}`; };
  const search = h("input", { type: "search", placeholder: "筛选：键、情境、内容", value: query });
  search.addEventListener("change", () => go(sort, search.value));
  return [projectPills("entries", project),
    h("div", { class: "controls" }, search,
      h("span", { class: "chips" }, Object.entries(ORDERS).map(([key, [label]]) =>
        h("a", { class: key === sort ? "pill on" : "pill", href: `#/entries/${encodeURIComponent(project)}/${key}/${encodeURIComponent(query)}` }, label)))),
    h("p", { class: "muted" }, `${list.length} 条。送达、引用、落选按最近 ${RECENT} 个会话的存档计；"用过"是条目自己累计的次数。`),
    h("div", { class: "scroll" }, h("table", {},
      h("tr", {}, ["条目", "项目", "键", "要做的事", "等级", "送达", "引用", "落选", "用过", "最近用到"].map(name => h("th", {}, name))),
      list.map(item => h("tr", {}, h("td", {}, chip(item.id)), h("td", {}, item.project), h("td", {}, item.keys.join(", ")),
        h("td", {}, short(item.do, 140)), h("td", { class: "nowrap" }, `L${item.level}${item.pin ? " 置顶" : ""}${item.shadow ? " 影子" : ""}`),
        h("td", {}, item.stats.shown), h("td", {}, item.stats.cited ? `${item.stats.cited} (${percent(item.stats.cited, item.stats.shown)})` : 0),
        h("td", {}, item.stats.lost), h("td", {}, item.uses), h("td", { class: "nowrap" }, time(item.used_at))))))];
}

function source(session) {
  if (!session) return NONE;
  const found = state.sessions.find(item => item.id === session);
  return found ? h("a", { href: `#/s/${encodeURIComponent(found.path)}` }, `${found.date} ${found.project}`) : session;
}

export function entry(id) {
  const item = state.entries.get(id);
  if (!item) return [h("p", {}, `记忆库里没有 ${id}。`)];
  const events = [];
  for (const { path, record } of loaded()) {
    const link = () => h("a", { href: `#/s/${encodeURIComponent(path)}` }, record.project);
    for (const event of record.memory) {
      const rank = event.shown.indexOf(id);
      if (rank < 0) continue;
      const role = event.cited.includes(id) ? "引用" : event.lost.includes(id) ? "落选" : "送达";
      events.push({ at: event.at, link, role, detail: `${event.via === "find" ? `find「${event.query}」` : "brief"} 第 ${rank + 1} 条` });
    }
    for (const write of record.writes) if (write.entry === id) events.push({ at: write.at, link, role: ACTIONS[write.action], detail: "写入" });
  }
  events.sort((a, b) => b.at.localeCompare(a.at));
  const count = role => events.filter(event => event.role === role).length;
  const row = (name, value) => h("tr", {}, h("th", {}, name), h("td", {}, value));
  return [
    h("h2", {}, `[m:${item.id}]`),
    h("table", { class: "fields" },
      row("要做的事", item.do), row("什么时候", item.when), row("键", item.keys.join(", ")), row("来源", item.why || NONE),
      row("谁定的", item.origin === "u" ? "你说的" : "代理判断的"), row("范围", item.project),
      row("状态", `${item.state === "deleted" ? "已删除" : "有效"}${item.pin ? " · 置顶" : ""}${item.shadow ? " · 影子" : ""}`),
      row("强弱", `L${item.level} · 用过 ${item.uses} 次 · 落选 ${item.losses} 次 · 标错 ${item.flagged} 次`),
      row(`最近 ${RECENT} 个会话`, `送达 ${count("送达") + count("引用") + count("落选")} 次 · 引用 ${count("引用")} 次 · 落选 ${count("落选")} 次`),
      row("时间", `创建 ${time(item.created_at)} · 修改 ${time(item.updated_at)}（第 ${item.rev} 版） · 最近用到 ${time(item.used_at)}`),
      row("创建它的会话", source(item.src))),
    h("h2", {}, "经过"),
    events.length ? h("table", {}, events.map(event => h("tr", {},
      h("td", { class: "nowrap" }, time(event.at)), h("td", {}, event.link()), h("td", {}, event.role), h("td", { class: "muted" }, event.detail))))
      : h("p", { class: "muted" }, `最近 ${RECENT} 个会话里没有出现。`),
  ];
}
