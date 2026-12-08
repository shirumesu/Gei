// 检索: where lookups fail. find calls that found nothing or found nothing worth citing, grouped by
// their words, and entries that results keep showing but no one cites. Everything is counted over
// the loaded sessions, and each list says so.
import { RECENT, entryStats, findGroups, loaded, state } from "./data.js";
import { chip, h, percent, projectPills, short, tiles, time } from "./parts.js";

const LIMIT = 30;

function sessionLinks(paths) {
  const list = [...paths].slice(0, 3).map(path => {
    const item = state.sessions.find(session => session.path === path);
    return h("a", { href: `#/s/${encodeURIComponent(path)}` }, `${item.date.slice(5)} ${item.project}`);
  });
  return [list.flatMap((link, index) => index ? [" ", link] : [link]), paths.size > 3 ? h("span", { class: "muted" }, ` 等 ${paths.size} 个`) : null];
}

const groupTable = (groups, extra) => groups.length
  ? h("div", { class: "scroll" }, h("table", {},
    h("tr", {}, ["查询", "次数", extra.title, "最近", "会话"].map(name => h("th", {}, name))),
    groups.slice(0, LIMIT).map(group => h("tr", {}, h("td", {}, group.query), h("td", {}, group.count), h("td", {}, extra.cell(group)),
      h("td", { class: "nowrap" }, time(group.last)), h("td", {}, sessionLinks(group.paths))))))
  : h("p", { class: "muted" }, "没有。");

export function quality(project) {
  const records = loaded(project).map(item => item.record);
  const groups = findGroups(project);
  const count = key => groups.reduce((sum, group) => sum + group[key], 0);
  const total = count("count");
  const empty = groups.filter(group => group.empty).sort((a, b) => b.empty - a.empty || b.last.localeCompare(a.last));
  const unused = groups.filter(group => group.unused && !group.used).sort((a, b) => b.unused - a.unused || b.last.localeCompare(a.last));
  const stats = entryStats(project);
  const idle = [...stats].filter(([id, row]) => row.found >= 3 && !row.cited && state.entries.get(id)?.state === "active")
    .sort((a, b) => b[1].found - a[1].found);
  const briefs = records.reduce((sum, record) => sum + record.memory.filter(event => event.via !== "find").length, 0);
  return [
    projectPills("quality", project),
    tiles([
      ["find", total, `${records.length} 个会话 · brief ${briefs} 次`],
      ["查不到", percent(count("empty"), total), `${count("empty")} 次`],
      ["查到没用上", percent(count("unused"), total), `${count("unused")} 次：结果里没有一条被引用`],
      ["用上了", percent(count("used"), total), `${count("used")} 次`],
    ]),
    h("p", { class: "muted" }, `按最近 ${RECENT} 个会话的存档计算；词相同、顺序不同的查询算一组。"没用上"不一定是记忆的问题：那个任务也许本来就不需要记忆。`),
    h("h2", {}, "查不到的 find"),
    h("p", { class: "muted" }, "反复查不到的词，可能是缺一条记忆，或者已有条目的键没写到这个词。"),
    groupTable(empty, { title: "查不到", cell: group => group.empty }),
    h("h2", {}, "查到了却从没用上的 find"),
    groupTable(unused, { title: "送达的条目", cell: group => [...group.shown].slice(0, 6).map(id => chip(id)) }),
    h("h2", {}, "常被 find 查到、从没被引用的条目"),
    h("p", { class: "muted" }, "find 查到 3 次以上、一次也没被引用（brief 只给“何时查”那一行，不算）：键可能太宽，或者内容已经过时，可以在 memo tidy 时看看。"),
    idle.length ? h("table", {}, h("tr", {}, ["条目", "find 查到", "落选", "要做的事"].map(name => h("th", {}, name))),
      idle.slice(0, LIMIT).map(([id, row]) => h("tr", {}, h("td", {}, chip(id)), h("td", {}, row.found), h("td", {}, row.lost), h("td", {}, short(state.entries.get(id).do, 120)))))
      : h("p", { class: "muted" }, "没有。"),
  ];
}
