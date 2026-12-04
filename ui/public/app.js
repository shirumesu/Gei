// The memo page. Everything is computed in the browser from the memory store's files at its newest
// commit: the entry snapshots and the session archives (see skills/memo/scripts/archive.mjs).
const RECENT = 80;
const WEEKS = 8;
const view = document.getElementById("view");
const status = document.getElementById("status");
const state = { sha: null, date: null, entries: new Map(), sessions: [], records: new Map() };

// DOM builder: strings become text nodes, never markup.
function h(tag, attrs = {}, ...children) {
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

async function api(path) {
  const response = await fetch(path);
  const text = await response.text();
  if (!response.ok) {
    const json = (response.headers.get("Content-Type") || "").includes("application/json");
    throw new Error(json ? JSON.parse(text).error : `${response.status} ${text.slice(0, 200)}`);
  }
  return text;
}
const file = path => api(`/api/file?path=${encodeURIComponent(path)}&ref=${state.sha}`);

async function pool(items, size, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => { while (queue.length) await work(queue.shift()); }));
}

const SIGNALS = ["id", "level", "uses", "losses", "shadow", "flagged", "used_at", "signal_at"];
async function loadScope(scope) {
  const [entries, signals] = await Promise.all([file(`${scope}/entries.jsonl`), file(`${scope}/signals.tsv`)]);
  const strength = new Map();
  const [head, ...rows] = signals.split("\n").filter(Boolean);
  if (head !== SIGNALS.join("\t")) throw new Error(`${scope}/signals.tsv has an unexpected header.`);
  for (const row of rows) {
    const cells = row.split("\t");
    strength.set(cells[0], { level: Number(cells[1]), uses: Number(cells[2]), losses: Number(cells[3]), shadow: cells[4] === "1", flagged: Number(cells[5]), used_at: cells[6] === "-" ? null : cells[6] });
  }
  for (const line of entries.split("\n").filter(Boolean)) {
    const item = JSON.parse(line);
    state.entries.set(item.id, { ...item, scope, project: scope === "context" ? "共享" : scope.slice("projects/".length), ...strength.get(item.id) });
  }
}

function parseSession(path) {
  const match = /^projects\/([^/]+)\/sessions\/\d{4}-\d{2}\/(\d{4}-\d{2}-\d{2})-(.+)\.json$/u.exec(path);
  if (!match) throw new Error(`Unexpected session path ${path}.`);
  return { path, project: match[1], date: match[2], id: match[3] };
}

async function load() {
  const tree = JSON.parse(await api("/api/tree"));
  Object.assign(state, { sha: tree.sha, date: tree.date });
  const scopes = tree.files.filter(path => path.endsWith("/entries.jsonl")).map(path => path.slice(0, -"/entries.jsonl".length));
  await Promise.all(scopes.map(loadScope));
  state.sessions = tree.files.filter(path => path.includes("/sessions/")).map(parseSession)
    .sort((a, b) => b.date.localeCompare(a.date) || b.path.localeCompare(a.path));
  await pool(state.sessions.slice(0, RECENT), 6, async item => { state.records.set(item.path, JSON.parse(await file(item.path))); });
  // File names carry only the date; loaded sessions are ordered by their start time within it.
  const started = item => state.records.get(item.path)?.started || item.date;
  state.sessions.sort((a, b) => b.date.localeCompare(a.date) || started(b).localeCompare(started(a)));
  status.textContent = `记忆库 ${state.date.slice(0, 16).replace("T", " ")} · ${state.sessions.length} 个会话`;
}

// ---------- helpers ----------
const time = at => at ? at.slice(0, 16).replace("T", " ") : "—";
const short = (text, n) => text.length > n ? `${text.slice(0, n)}…` : text;
const ACTIONS = { put: "新增", replace: "修改", wrong: "标错", delete: "删除" };
const loaded = () => state.sessions.filter(item => state.records.has(item.path)).map(item => ({ ...item, record: state.records.get(item.path) }));
const finds = record => record.memory.filter(event => event.via === "find");

function chip(id, kind) {
  const item = state.entries.get(id);
  const label = { cited: "✓ ", lost: "↓ ", shown: "" }[kind];
  return h("a", { class: `chip ${kind}`, href: `#/e/${id}`, title: item ? item.do : "已不在记忆库里" }, `${label}${id}`);
}
const projectChips = (base, current) => h("p", { class: "chips" },
  h("a", { class: current ? "pill" : "pill on", href: `#/${base}` }, "全部"),
  [...new Set([...state.entries.values()].map(item => item.project))].sort().map(name =>
    h("a", { class: current === name ? "pill on" : "pill", href: `#/${base}/${encodeURIComponent(name)}` }, name)));

function collapsible(text, limit = 700) {
  if (text.length <= limit) return h("div", { class: "text" }, text);
  return h("details", { class: "text" }, h("summary", {}, short(text, limit)), text);
}

// ---------- views ----------
function weekOf(date) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

function overview(project) {
  const sessions = loaded().filter(item => !project || item.project === project);
  const weeks = new Map();
  for (const { date, record } of sessions) {
    const week = weekOf(date);
    const row = weeks.get(week) || { sessions: 0, finds: 0, empty: 0, used: 0, cited: 0, writes: 0 };
    row.sessions += 1;
    for (const event of finds(record)) {
      row.finds += 1;
      if (!event.shown.length) row.empty += 1;
      if (event.cited.length) row.used += 1;
    }
    row.cited += new Set(record.memory.flatMap(event => event.cited)).size;
    row.writes += record.writes.length;
    weeks.set(week, row);
  }
  const percent = (a, b) => b ? `${Math.round(100 * a / b)}%` : "—";
  const activity = [];
  for (const item of state.entries.values()) {
    if (project && item.project !== project) continue;
    if (item.used_at) activity.push({ at: item.used_at, kind: "用到", item });
    activity.push({ at: item.updated_at, kind: item.state === "deleted" ? "删除" : item.rev > 1 ? "修改" : "新增", item });
  }
  activity.sort((a, b) => b.at.localeCompare(a.at));
  return [
    projectChips("p", project),
    h("h2", {}, "每周"),
    h("table", {},
      h("tr", {}, ["周", "会话", "find", "查不到", "用上了的 find", "被引用的条目", "写入"].map(name => h("th", {}, name))),
      [...weeks].sort((a, b) => b[0].localeCompare(a[0])).slice(0, WEEKS).map(([week, row]) => h("tr", {},
        h("td", {}, week), h("td", {}, row.sessions), h("td", {}, row.finds), h("td", {}, `${row.empty} (${percent(row.empty, row.finds)})`),
        h("td", {}, `${row.used} (${percent(row.used, row.finds)})`), h("td", {}, row.cited), h("td", {}, row.writes)))),
    h("p", { class: "muted" }, `按最近 ${RECENT} 个会话的存档计算（只含开启存档之后的会话）。"用上了的 find"：结果里至少有一条后来被引用。`),
    h("h2", {}, "最近的会话"), sessionTable(sessions.slice(0, 12)),
    h("h2", {}, "记忆的最近变化"),
    h("table", {}, activity.slice(0, 20).map(({ at, kind, item }) => h("tr", {},
      h("td", { class: "nowrap" }, time(at)), h("td", {}, kind), h("td", {}, chip(item.id, "shown")), h("td", {}, item.project), h("td", {}, short(item.do, 110))))),
  ];
}

function sessionTable(list) {
  if (!list.length) return h("p", { class: "muted" }, "还没有存档的会话。");
  return h("table", {},
    h("tr", {}, ["日期", "项目", "代理", "对话", "find", "引用", "写入", ""].map(name => h("th", {}, name))),
    list.map(({ path, date, project, record }) => h("tr", {},
      h("td", { class: "nowrap" }, h("a", { href: `#/s/${encodeURIComponent(path)}` }, `${date} ${record ? time(record.started).slice(11) : ""}`)),
      h("td", {}, project),
      h("td", {}, record ? record.agent : "—"),
      h("td", {}, record ? `${record.counts.user} / ${record.counts.assistant}` : "—"),
      h("td", {}, record ? finds(record).length : "—"),
      h("td", {}, record ? new Set(record.memory.flatMap(event => event.cited)).size : "—"),
      h("td", {}, record ? record.writes.length : "—"),
      h("td", { class: "muted" }, record && !record.dialogue ? "只有记忆事件" : ""))));
}

function sessions(project) {
  const list = state.sessions.filter(item => !project || item.project === project).map(item => ({ ...item, record: state.records.get(item.path) }));
  return [projectChips("sessions", project),
    h("p", { class: "muted" }, `共 ${list.length} 个；最近 ${RECENT} 个已加载，更早的点开时再读取。`), sessionTable(list)];
}

function entries(project, query = "") {
  const list = [...state.entries.values()].filter(item => item.state === "active" && (!project || item.project === project))
    .filter(item => !query || `${item.id} ${item.keys.join(" ")} ${item.when} ${item.do}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => (b.used_at || b.updated_at).localeCompare(a.used_at || a.updated_at));
  const search = h("input", { type: "search", placeholder: "筛选：键、情境、内容", value: query });
  search.addEventListener("change", () => render(entries(project, search.value)));
  return [projectChips("entries", project), search,
    h("p", { class: "muted" }, `${list.length} 条，按最近用到或修改排序。`),
    h("table", {}, h("tr", {}, ["条目", "项目", "键", "要做的事", "等级", "用过", "最近用到"].map(name => h("th", {}, name))),
      list.map(item => h("tr", {}, h("td", {}, chip(item.id, "shown")), h("td", {}, item.project), h("td", {}, item.keys.join(", ")),
        h("td", {}, short(item.do, 140)), h("td", {}, `L${item.level}${item.pin ? " 置顶" : ""}${item.shadow ? " 影子" : ""}`), h("td", {}, item.uses), h("td", { class: "nowrap" }, time(item.used_at)))))];
}

async function session(path) {
  if (!state.records.has(path)) state.records.set(path, JSON.parse(await file(path)));
  const record = state.records.get(path);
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
      out.push(h("div", { class: `turn ${item.turn.role}` }, h("span", { class: "who" }, item.turn.role === "user" ? "你" : "代理", " · ", time(item.turn.at).slice(11)), collapsible(item.turn.text)));
    } else if (item.event) {
      const { via, query, shown, cited, lost } = item.event;
      out.push(h("div", { class: "memory" }, h("span", { class: "who" }, via === "find" ? `find「${query}」` : "brief", " · ", time(item.at).slice(11)),
        shown.length ? shown.map(id => chip(id, cited.includes(id) ? "cited" : lost.includes(id) ? "lost" : "shown")) : h("span", { class: "muted" }, "什么也没查到")));
    } else {
      const entry = state.entries.get(item.write.entry);
      out.push(h("div", { class: "memory write" }, h("span", { class: "who" }, `写入 · ${ACTIONS[item.write.action]}`), chip(item.write.entry, "shown"), entry ? short(entry.do, 120) : ""));
    }
  }
  flush();
  return [
    h("h2", {}, `${record.project} · ${time(record.started)}`),
    h("p", { class: "muted" }, `${record.agent} · ${record.host} · 最后更新 ${time(record.updated)} · 会话 ${record.session}`),
    record.dialogue ? null : h("p", { class: "notice" }, "这个项目没有开启对话同步（不在记忆库的 sessions.json 里），这里只有记忆事件。"),
    h("p", { class: "legend" }, h("span", { class: "chip cited" }, "✓ 引用"), " 这个会话里被引用过　", h("span", { class: "chip lost" }, "↓ 落选"), " 排在被引用的条目前面却没用上　", h("span", { class: "chip shown" }, "送达"), " 送到了"),
    out,
  ];
}

function source(session) {
  if (!session) return "—";
  const found = state.sessions.find(item => item.id === session);
  return found ? h("a", { href: `#/s/${encodeURIComponent(found.path)}` }, `${found.date} ${found.project}`) : session;
}

function entry(id) {
  const item = state.entries.get(id);
  if (!item) return [h("p", {}, `记忆库里没有 ${id}。`)];
  const seen = [];
  for (const { path, date, record } of loaded()) {
    const roles = new Set();
    for (const event of record.memory) {
      if (event.cited.includes(id)) roles.add("引用");
      else if (event.lost.includes(id)) roles.add("落选");
      else if (event.shown.includes(id)) roles.add("送达");
    }
    for (const write of record.writes) if (write.entry === id) roles.add(ACTIONS[write.action]);
    if (roles.size) seen.push(h("li", {}, h("a", { href: `#/s/${encodeURIComponent(path)}` }, `${date} ${record.project}`), ` · ${[...roles].join("、")}`));
  }
  const row = (name, value) => h("tr", {}, h("th", {}, name), h("td", {}, value));
  return [
    h("h2", {}, `[m:${item.id}]`),
    h("table", { class: "fields" },
      row("要做的事", item.do), row("什么时候", item.when), row("键", item.keys.join(", ")), row("来源", item.why || "—"),
      row("谁定的", item.origin === "u" ? "你说的" : "代理判断的"), row("范围", item.project),
      row("状态", `${item.state === "deleted" ? "已删除" : "有效"}${item.pin ? " · 置顶" : ""}${item.shadow ? " · 影子" : ""}`),
      row("强弱", `L${item.level} · 用过 ${item.uses} 次 · 落选 ${item.losses} 次 · 标错 ${item.flagged} 次`),
      row("时间", `创建 ${time(item.created_at)} · 修改 ${time(item.updated_at)}（第 ${item.rev} 版） · 最近用到 ${time(item.used_at)}`),
      row("创建它的会话", source(item.src))),
    h("h2", {}, "出现过的会话"),
    seen.length ? h("ul", {}, seen) : h("p", { class: "muted" }, `最近 ${RECENT} 个会话里没有出现。`),
  ];
}

// ---------- routing ----------
function render(nodes) { view.replaceChildren(...[nodes].flat(Infinity).filter(Boolean)); }

async function route() {
  const [, kind = "", arg = ""] = location.hash.split("/").map(part => decodeURIComponent(part));
  try {
    if (kind === "s") render(await session(arg));
    else if (kind === "e") render(entry(arg));
    else if (kind === "sessions") render(sessions(arg));
    else if (kind === "entries") render(entries(arg));
    else render(overview(kind === "p" ? arg : ""));
    window.scrollTo(0, 0);
  } catch (error) { render(h("p", { class: "error" }, error.message)); }
}

window.addEventListener("hashchange", route);
load().then(route).catch(error => { status.textContent = ""; render(h("p", { class: "error" }, `读不到记忆库：${error.message}`)); });
