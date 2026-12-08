// The memory store as the page sees it, read through the Worker at the store's newest commit: the
// entry snapshots and the session archives (see skills/memo/scripts/archive.mjs), and what the
// views compute from them. Archives written before v2 have no token usage; their numbers show "—".
export const RECENT = 80;
export const state = { sha: null, date: null, entries: new Map(), sessions: [], records: new Map() };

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

export async function load() {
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
}

// A session not among the RECENT loaded at start is read when it is opened.
export async function sessionRecord(path) {
  if (!state.records.has(path)) state.records.set(path, JSON.parse(await file(path)));
  return state.records.get(path);
}

// Projects that have something to show: an active entry or an archived session.
export function projects() {
  const names = new Set(state.sessions.map(item => item.project));
  for (const item of state.entries.values()) if (item.state === "active") names.add(item.project);
  return [...names].sort((a, b) => (a === "共享") - (b === "共享") || a.localeCompare(b));
}

export const loaded = project => state.sessions.filter(item => state.records.has(item.path) && (!project || item.project === project))
  .map(item => ({ ...item, record: state.records.get(item.path) }));
export const finds = record => record.memory.filter(event => event.via === "find");
export const citedIds = record => new Set(record.memory.flatMap(event => event.cited));

// ---------- tokens ----------
export const promptTokens = usage => usage.input + usage.cache_read + usage.cache_write;
export const cacheRate = usage => promptTokens(usage) ? usage.cache_read / promptTokens(usage) : null;
export const span = record => Date.parse(record.updated) - Date.parse(record.started);

// Sums the usage of the records that have it; `measured` says how many did. Memo's text is counted
// once per session (it then rides along in every later request), so it is set against the
// session's largest context, not against the summed input.
export function sumUsage(records) {
  const sum = { calls: 0, input: 0, cache_read: 0, cache_write: 0, output: 0, memo: 0, memoShare: 0, memoSessions: 0, measured: 0, of: records.length };
  for (const record of records) {
    if (!record.usage) continue;
    sum.measured += 1;
    for (const field of ["calls", "input", "cache_read", "cache_write", "output"]) sum[field] += record.usage[field];
    const { memo, peak_context: peak } = record.usage;
    if (memo && peak) { sum.memo += memo.tokens_est; sum.memoShare += memo.tokens_est / peak; sum.memoSessions += 1; }
  }
  return sum;
}

// ---------- retrieval ----------
// Per entry, across the loaded sessions: how often a result showed it (`found`: a find result,
// which shows the entry's text; brief shows only its "when" line), a citation used it, or it
// ranked above a cited entry and lost.
export function entryStats(project) {
  const stats = new Map();
  const of = id => stats.get(id) || stats.set(id, { shown: 0, found: 0, cited: 0, lost: 0 }).get(id);
  for (const { record } of loaded(project)) {
    for (const event of record.memory) {
      for (const id of event.shown) {
        const row = of(id);
        row.shown += 1;
        if (event.via === "find") row.found += 1;
        if (event.cited.includes(id)) row.cited += 1;
        if (event.lost.includes(id)) row.lost += 1;
      }
    }
  }
  return stats;
}

// find calls grouped by their words (order ignored), each with how often it found nothing or
// found entries none of which was cited, and the sessions it came from.
export function findGroups(project) {
  const groups = new Map();
  for (const { path, record } of loaded(project)) {
    for (const event of finds(record)) {
      const key = event.query.toLowerCase().split(/\s+/u).filter(Boolean).sort().join(" ");
      const group = groups.get(key) || groups.set(key, { query: event.query, count: 0, empty: 0, unused: 0, used: 0, last: event.at, paths: new Set(), shown: new Set() }).get(key);
      group.count += 1;
      if (!event.shown.length) group.empty += 1;
      else if (event.cited.length) group.used += 1;
      else group.unused += 1;
      if (event.at > group.last) group.last = event.at;
      group.paths.add(path);
      for (const id of event.shown) group.shown.add(id);
    }
  }
  return [...groups.values()];
}
