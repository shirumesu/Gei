// 概览: headline numbers, tokens per day, the weekly table, recent sessions and recent changes.
import { RECENT, cacheRate, citedIds, finds, loaded, promptTokens, state, sumUsage } from "./data.js";
import { NONE, chip, columns, h, percent, projectPills, ratio, short, tiles, time, tokens } from "./parts.js";
import { sessionTable } from "./sessions.js";

const WEEKS = 8;
const DAYS = 30;

function weekOf(date) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

function daily(sessions) {
  const days = new Map();
  for (const { date, record } of sessions) {
    if (!record.usage) continue;
    const day = days.get(date) || { sessions: 0, calls: 0, prompt: 0, cache_read: 0, output: 0 };
    day.sessions += 1;
    day.calls += record.usage.calls;
    day.prompt += promptTokens(record.usage) - record.usage.cache_read;
    day.cache_read += record.usage.cache_read;
    day.output += record.usage.output;
    days.set(date, day);
  }
  if (!days.size) return null;
  const last = [...days.keys()].sort().at(-1);
  const bars = [];
  for (let offset = DAYS - 1; offset >= 0; offset -= 1) {
    const at = new Date(`${last}T00:00:00Z`);
    at.setUTCDate(at.getUTCDate() - offset);
    const date = at.toISOString().slice(0, 10);
    const day = days.get(date);
    bars.push({ label: date, value: day ? day.prompt + day.cache_read + day.output : 0,
      tip: day ? [`${day.sessions} 个会话 · ${day.calls} 次请求`, `新输入 ${tokens(day.prompt)} · 缓存读 ${tokens(day.cache_read)}`, `输出 ${tokens(day.output)}`] : ["没有会话"] });
  }
  return bars;
}

export function overview(project) {
  const sessions = loaded(project);
  const records = sessions.map(item => item.record);
  const usage = sumUsage(records);
  const allFinds = records.flatMap(finds);
  const measured = usage.measured < usage.of ? `${usage.of} 个会话中 ${usage.measured} 个有记录` : `${usage.of} 个会话`;
  const weeks = new Map();
  for (const { date, record } of sessions) {
    const week = weekOf(date);
    const row = weeks.get(week) || { sessions: 0, finds: 0, empty: 0, used: 0, cited: 0, writes: 0, records: [] };
    row.sessions += 1;
    row.records.push(record);
    for (const event of finds(record)) {
      row.finds += 1;
      if (!event.shown.length) row.empty += 1;
      if (event.cited.length) row.used += 1;
    }
    row.cited += citedIds(record).size;
    row.writes += record.writes.length;
    weeks.set(week, row);
  }
  const activity = [];
  for (const item of state.entries.values()) {
    if (project && item.project !== project) continue;
    if (item.used_at) activity.push({ at: item.used_at, kind: "用到", item });
    activity.push({ at: item.updated_at, kind: item.state === "deleted" ? "删除" : item.rev > 1 ? "修改" : "新增", item });
  }
  activity.sort((a, b) => b.at.localeCompare(a.at));
  const bars = daily(sessions);
  return [
    projectPills("p", project),
    tiles([
      ["会话", sessions.length, `最近 ${RECENT} 个存档内`],
      ["请求", usage.measured ? usage.calls : NONE, measured],
      ["输入 token", usage.measured ? tokens(promptTokens(usage)) : NONE, usage.measured ? `缓存命中 ${ratio(cacheRate(usage))}` : null],
      ["输出 token", usage.measured ? tokens(usage.output) : NONE],
      ["记忆注入 / 会话", usage.memoSessions ? `约 ${tokens(Math.round(usage.memo / usage.memoSessions))}` : NONE,
        usage.memoSessions ? `估算 · 平均占峰值上下文 ${ratio(usage.memoShare / usage.memoSessions)}` : "只统计 Claude Code 会话"],
      ["find 用上率", percent(allFinds.filter(event => event.cited.length).length, allFinds.length), `${allFinds.length} 次 find`],
    ]),
    bars ? [h("h2", {}, `每天的 token（最近 ${DAYS} 天）`), columns(bars, { format: tokens }),
      h("p", { class: "muted" }, "输入（含缓存读写）加输出；只算有用量记录的会话（v0.21 起的存档），不含子代理。")] : null,
    h("h2", {}, "每周"),
    h("table", {},
      h("tr", {}, ["周", "会话", "请求", "输入 / 输出", "find", "查不到", "用上了的 find", "被引用的条目", "写入"].map(name => h("th", {}, name))),
      [...weeks].sort((a, b) => b[0].localeCompare(a[0])).slice(0, WEEKS).map(([week, row]) => {
        const sum = sumUsage(row.records);
        return h("tr", {},
          h("td", { class: "nowrap" }, week), h("td", {}, row.sessions), h("td", {}, sum.measured ? sum.calls : NONE),
          h("td", { class: "nowrap" }, sum.measured ? `${tokens(promptTokens(sum))} / ${tokens(sum.output)}` : NONE),
          h("td", {}, row.finds), h("td", {}, `${row.empty} (${percent(row.empty, row.finds)})`),
          h("td", {}, `${row.used} (${percent(row.used, row.finds)})`), h("td", {}, row.cited), h("td", {}, row.writes));
      })),
    h("p", { class: "muted" }, `按最近 ${RECENT} 个会话的存档计算（只含开启存档之后的会话）。"用上了的 find"：结果里至少有一条后来被引用。`),
    h("h2", {}, "最近的会话"), sessionTable(sessions.slice(0, 12)),
    h("h2", {}, "记忆的最近变化"),
    h("table", {}, activity.slice(0, 20).map(({ at, kind, item }) => h("tr", {},
      h("td", { class: "nowrap" }, time(at)), h("td", {}, kind), h("td", {}, chip(item.id)), h("td", {}, item.project), h("td", {}, short(item.do, 110))))),
  ];
}
