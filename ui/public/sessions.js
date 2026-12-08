// 会话: the list (with a search over the loaded sessions) and one session's page: its numbers and
// its timeline, the conversation in Markdown with each prompt's requests, memory events and writes.
import { RECENT, cacheRate, citedIds, finds, promptTokens, sessionRecord, span, state } from "./data.js";
import { ACTIONS, NONE, chip, clock, h, minutes, percent, projectPills, prose, ratio, short, tiles, time, tokens } from "./parts.js";

const models = record => record.usage ? Object.keys(record.usage.models).join(", ") : null;

export function sessionTable(list) {
  if (!list.length) return h("p", { class: "muted" }, "没有符合的会话。");
  return h("div", { class: "scroll" }, h("table", {},
    h("tr", {}, ["开始", "项目", "代理 · 模型", "活跃", "对话", "请求", "输入 / 输出", "缓存命中", "find", "引用", "写入"].map(name => h("th", {}, name))),
    list.map(({ path, date, project, record }) => {
      if (!record) return h("tr", {}, h("td", { class: "nowrap" }, h("a", { href: `#/s/${encodeURIComponent(path)}` }, date)), h("td", {}, project), h("td", { colspan: 9, class: "muted" }, "未加载，点开时读取"));
      const usage = record.usage;
      return h("tr", {},
        h("td", { class: "nowrap" }, h("a", { href: `#/s/${encodeURIComponent(path)}` }, `${date} ${clock(record.started)}`)),
        h("td", {}, project),
        h("td", {}, record.agent, models(record) ? h("span", { class: "muted" }, ` · ${models(record)}`) : null),
        h("td", { class: "nowrap", title: `从开始到最后更新 ${minutes(span(record))}` }, usage ? minutes(usage.active_ms) : NONE),
        h("td", {}, record.dialogue ? `${record.counts.user} / ${record.counts.assistant}` : h("span", { class: "muted", title: "这个项目不同步对话" }, `${record.counts.user} / ${record.counts.assistant}`)),
        h("td", {}, usage ? usage.calls : NONE),
        h("td", { class: "nowrap" }, usage ? `${tokens(promptTokens(usage))} / ${tokens(usage.output)}` : NONE),
        h("td", {}, usage ? ratio(cacheRate(usage)) : NONE),
        h("td", {}, finds(record).length), h("td", {}, citedIds(record).size), h("td", {}, record.writes.length));
    })));
}

// Whether a loaded session mentions the words: its id, find queries, and dialogue if archived.
function matches(record, words) {
  const text = [record.session, record.project, ...finds(record).map(event => event.query), ...(record.turns || []).map(turn => turn.text)].join("\n").toLowerCase();
  return words.every(word => text.includes(word));
}

export function sessions(project, query = "") {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  const list = state.sessions.filter(item => !project || item.project === project).map(item => ({ ...item, record: state.records.get(item.path) }))
    .filter(item => !words.length || (item.record && matches(item.record, words)));
  const search = h("input", { type: "search", placeholder: "搜索已加载的会话：对话、find 的词、会话 id", value: query });
  search.addEventListener("change", () => { location.hash = `#/sessions/${encodeURIComponent(project)}/${encodeURIComponent(search.value)}`; });
  return [projectPills("sessions", project), search,
    h("p", { class: "muted" }, `${list.length} 个；最近 ${RECENT} 个已加载${words.length ? "，搜索只查已加载的" : "，更早的点开时再读取"}。`), sessionTable(list)];
}

// ---------- one session ----------
function usageTiles(record) {
  const usage = record.usage;
  if (!usage) return h("p", { class: "notice" }, "这个存档没有用量记录（v0.21 之前写的存档；会话再有一轮对话时会补上）。");
  const sub = usage.subagents;
  const memo = usage.memo;
  return [
    tiles([
      ["活跃时长", minutes(usage.active_ms), `间隔超过 5 分钟不计 · 跨度 ${minutes(span(record))}`],
      ["请求", usage.calls, sub ? `另有子代理 ${sub.calls} 次` : null],
      ["输入 token", tokens(promptTokens(usage)), `新 ${tokens(usage.input)} · 缓存写 ${tokens(usage.cache_write)} · 缓存读 ${tokens(usage.cache_read)}`],
      ["缓存命中", ratio(cacheRate(usage)), "缓存读 ÷ 全部输入"],
      ["输出 token", tokens(usage.output), "含思考"],
      ["峰值上下文", tokens(usage.peak_context), "单次请求最多送入"],
      ["记忆注入", memo ? `约 ${tokens(memo.tokens_est)}` : NONE, memo ? `估算 · ${memo.calls} 次调用 · ${memo.chars} 字 · 占峰值 ${percent(memo.tokens_est, usage.peak_context)}` : "Codex 会话不统计"],
      sub ? ["子代理 token", tokens(promptTokens(sub) + sub.output), `输入 ${tokens(promptTokens(sub))} · 输出 ${tokens(sub.output)}`] : null,
    ]),
    Object.keys(usage.models).length > 1 ? h("table", {},
      h("tr", {}, ["模型", "请求", "输入", "缓存读", "输出"].map(name => h("th", {}, name))),
      Object.entries(usage.models).map(([name, row]) => h("tr", {}, h("td", {}, name), h("td", {}, row.calls), h("td", {}, tokens(promptTokens(row))), h("td", {}, tokens(row.cache_read)), h("td", {}, tokens(row.output))))) : null,
  ];
}

const promptLine = prompt => prompt
  ? h("span", { class: "usage-line" }, `这一轮 ${prompt.calls} 次请求 · 上下文 ${tokens(prompt.context)} · 输出 ${tokens(prompt.output)}`)
  : null;

export async function session(path) {
  const record = await sessionRecord(path);
  const prompts = new Map((record.usage?.prompts || []).map(prompt => [prompt.at, prompt]));
  const items = [
    ...(record.turns || []).map(turn => ({ at: turn.at, order: 0, turn })),
    ...record.memory.map(event => ({ at: event.at, order: 1, event })),
    ...record.writes.map(write => ({ at: write.at, order: 2, write })),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.order - b.order);
  const out = [];
  let tools = [];
  const flush = () => {
    if (!tools.length) return;
    out.push(h("details", { class: "tools" }, h("summary", {}, `${tools.length} 次工具调用`), tools.map(text => h("div", {}, text))));
    tools = [];
  };
  for (const item of items) {
    if (item.turn?.role === "tool") { tools.push(item.turn.text); continue; }
    flush();
    if (item.turn) {
      const user = item.turn.role === "user";
      out.push(h("div", { class: `turn ${item.turn.role}` },
        h("span", { class: "who" }, user ? "你" : "代理", " · ", clock(item.turn.at), user ? promptLine(prompts.get(item.turn.at)) : null),
        prose(item.turn.text)));
    } else if (item.event) {
      const { via, query, shown, cited, lost } = item.event;
      out.push(h("div", { class: "memory" }, h("span", { class: "who" }, via === "find" ? `find「${query}」` : "brief", " · ", clock(item.at)),
        shown.length ? shown.map(id => chip(id, cited.includes(id) ? "cited" : lost.includes(id) ? "lost" : "shown")) : h("span", { class: "muted" }, "什么也没查到")));
    } else {
      const entry = state.entries.get(item.write.entry);
      out.push(h("div", { class: "memory write" }, h("span", { class: "who" }, `写入 · ${ACTIONS[item.write.action]} · ${clock(item.at)}`), chip(item.write.entry), " ", entry ? short(entry.do, 120) : ""));
    }
  }
  flush();
  return [
    h("h2", {}, `${record.project} · ${time(record.started)}`),
    h("p", { class: "muted" }, [record.agent, models(record), record.host, `最后更新 ${time(record.updated)}`, `会话 ${record.session}`].filter(Boolean).join(" · ")),
    usageTiles(record),
    record.dialogue ? null : h("p", { class: "notice" }, "这个项目没有开启对话同步（不在记忆库的 sessions.json 里），这里只有记忆事件。"),
    h("p", { class: "legend" }, h("span", { class: "chip cited" }, "✓ 引用"), " 这个会话里被引用过　", h("span", { class: "chip lost" }, "↓ 落选"), " 排在被引用的条目前面却没用上　", h("span", { class: "chip shown" }, "送达"), " 送到了"),
    out,
  ];
}
