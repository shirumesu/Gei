// `memo replay`: replays this machine's logged lookups against the current ranking, so a change to
// ranking can be measured on real use instead of a hand-made benchmark.
//
// A case is an entry cited in a session that a `find` delivered there. Its query is the first of the
// "rephrasing chain": the find that delivered it plus up to three finds just before it in the same
// session that delivered nothing that was cited. A case counts as a hit when that first query puts
// the entry in the top three, among the entries that existed at the time.
//
// Learned words are the words of the failed queries of a chain that do not match the entry; they are
// what the agent tried first. They are scored here only as a fallback for a query that matches
// nothing, and only when at least two other sessions taught the same word for the same entry.
// v0.18 measures them and does not use them in `find` (see memo-v3-plan.md).
import { all, entries } from "./db.mjs";
import { matcher, rankQuery, strength } from "./rank.mjs";

const CHAIN = 3;
const SUPPORT = 2;
const words = query => (query || "").split(" ").filter(Boolean);

function load() {
  const sessions = new Map();
  for (const row of all("SELECT * FROM deliveries WHERE session_id IS NOT NULL AND via = 'find' ORDER BY at, batch_id, rank")) {
    const batches = sessions.get(row.session_id) || new Map();
    sessions.set(row.session_id, batches);
    const batch = batches.get(row.batch_id) || { at: row.at, project: row.project, query: row.query, items: [] };
    batches.set(row.batch_id, batch);
    if (row.entry_id !== null) batch.items.push({ id: row.entry_id, cited: row.cited === 1 });
  }
  return sessions;
}

function cases(sessions, byId) {
  const out = [];
  for (const [session, batches] of sessions) {
    const finds = [...batches.values()];
    const cited = new Set(finds.flatMap(batch => batch.items.filter(item => item.cited).map(item => item.id)));
    for (const id of cited) {
      if (!byId.has(id)) continue;
      const index = finds.findIndex(batch => batch.items.some(item => item.id === id));
      const chain = [finds[index]];
      for (let back = index - 1; back >= 0 && chain.length <= CHAIN; back -= 1) {
        if (finds[back].items.some(item => item.cited)) break;
        chain.unshift(finds[back]);
      }
      out.push({ session, id, project: finds[index].project, chain });
    }
  }
  return out;
}

const hitsEntry = (word, item) => { const test = matcher(word); return item.keys.some(test) || test(item.when) || test(item.do); };

function learn(list, byId) {
  const taught = new Map();
  for (const item of list) {
    const target = byId.get(item.id);
    for (const word of new Set(item.chain.slice(0, -1).flatMap(batch => words(batch.query)))) {
      if (hitsEntry(word, target)) continue;
      const key = `${item.id}\t${word}`;
      taught.set(key, new Set([...(taught.get(key) || []), item.session]));
    }
  }
  return taught;
}

// The entries a query would have searched: in the project's scope or the shared one, created by
// then, and not deleted before then.
const pool = (items, project, at) => items.filter(item => (item.scope === project || item.scope === "context")
  && item.created_at <= at && (item.state === "active" || item.updated_at > at));

function fallback(items, query, taught, session) {
  const scored = [];
  for (const item of items) {
    const support = query.map(word => [...(taught.get(`${item.id}\t${word}`) || [])].filter(other => other !== session).length);
    const matched = support.filter(count => count >= SUPPORT).length;
    if (matched) scored.push({ item, matched, support: support.reduce((a, b) => a + b, 0) });
  }
  return scored.sort((a, b) => (b.matched - a.matched) || (b.support - a.support) || strength(a.item, b.item)).map(score => score.item.id);
}

export function replay() {
  const items = entries();
  const byId = new Map(items.map(item => [item.id, item]));
  const sessions = load();
  const list = cases(sessions, byId);
  if (!list.length) return "Nothing to replay yet: no entry delivered by find has been cited on this machine.";
  const taught = learn(list, byId);
  const result = { now: { top: 0, rr: 0 }, learned: { top: 0, rr: 0 } };
  for (const item of list) {
    const first = item.chain[0];
    const candidates = pool(items, item.project, first.at);
    const ranked = rankQuery(candidates, words(first.query)).map(match => match.entry.id);
    const withLearned = ranked.length ? ranked : fallback(candidates, words(first.query), taught, item.session);
    for (const [name, order] of [["now", ranked], ["learned", withLearned]]) {
      const place = order.indexOf(item.id);
      if (place >= 0 && place < 3) result[name].top += 1;
      if (place >= 0) result[name].rr += 1 / (place + 1);
    }
  }
  const rephrased = list.filter(item => item.chain.length > 1).length;
  const usable = [...taught.values()].filter(set => set.size >= SUPPORT).length;
  const empty = [...sessions.values()].flatMap(batches => [...batches.values()]).filter(batch => !batch.items.length).length;
  const percent = n => `${n} of ${list.length} (${(100 * n / list.length).toFixed(1)}%)`;
  return [
    `Replayed ${list.length} cited entries that find delivered, in ${new Set(list.map(item => item.session)).size} sessions on this machine; ${rephrased} were found only after rephrasing. ${empty} finds returned nothing.`,
    `Current ranking: the first query puts the entry in the top 3 for ${percent(result.now.top)}; mean reciprocal rank ${(result.now.rr / list.length).toFixed(3)}.`,
    `Learned words: ${taught.size} taught by rephrasings, ${usable} seen in ${SUPPORT}+ sessions.`,
    `With learned words as a fallback for queries that match nothing (measured only, not used by find): top 3 for ${percent(result.learned.top)}; mean reciprocal rank ${(result.learned.rr / list.length).toFixed(3)}.`,
  ].join("\n");
}
