// The session archive: one JSON file per session in the store, rewritten at the end of every
// turn, for the web page and for looking back. It always holds the session's memory events (what
// brief and find showed, what was cited or lost, what was written) and its token usage (counts
// only, see usage.mjs). The conversation itself (the
// user's and the agent's text, one line per tool call, secrets masked) is added only for projects
// listed in the store's sessions.json, so work that must not leave the machine stays out of git.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { all, get, now, setMeta } from "./db.mjs";
import { redact } from "./secrets.mjs";
import { storeDir } from "./store.mjs";
import { readTranscript } from "./transcript.mjs";

export const CONFIG = "sessions.json";

// sessions.json: {"dialogue": ["project", ...]}, or {"dialogue": "*", "except": ["project", ...]}
// for every project but some. No file means no project shares its conversation.
const names = value => Array.isArray(value) && value.every(name => typeof name === "string");
export function sharesDialogue(project, dir = storeDir()) {
  const file = path.join(dir, CONFIG);
  if (!fs.existsSync(file)) return false;
  const { dialogue, except = [] } = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!(dialogue === "*" || names(dialogue)) || !names(except) || (except.length && dialogue !== "*")) {
    throw new Error(`${file}: "dialogue" must be a list of project names, or "*" with an optional "except" list.`);
  }
  return dialogue === "*" ? !except.includes(project) : dialogue.includes(project);
}

function memoryEvents(session) {
  const batches = new Map();
  for (const row of all("SELECT * FROM deliveries WHERE session_id = ? ORDER BY at, batch_id, rank", session)) {
    const batch = batches.get(row.batch_id) || { at: row.at, via: row.via, query: row.query, shown: [], cited: [], lost: [] };
    batches.set(row.batch_id, batch);
    if (row.entry_id === null) continue;
    batch.shown.push(row.entry_id);
    if (row.cited) batch.cited.push(row.entry_id);
    if (row.lost) batch.lost.push(row.entry_id);
  }
  return [...batches.values()];
}

const writes = session => all("SELECT entry_id AS entry, action, at FROM writes WHERE session_id = ? ORDER BY at", session);

export const sessionFile = (dir, project, started, session) =>
  path.join(dir, "projects", project, "sessions", started.slice(0, 7), `${started.slice(0, 10)}-${session}.json`);

// Builds and writes one session's file; returns its path when the content changed, else null.
export function archive({ session, project, transcript, dir = storeDir() }) {
  const { agent, cwd, turns, usage } = readTranscript(transcript, session);
  const memory = memoryEvents(session);
  const changes = writes(session);
  const started = get("SELECT started_at FROM sessions WHERE session_id = ?", session)?.started_at
    || turns[0]?.at || memory[0]?.at;
  if (!started) return null;
  const dialogue = sharesDialogue(project, dir);
  const updated = [turns.at(-1)?.at, memory.at(-1)?.at, changes.at(-1)?.at].filter(Boolean).sort().at(-1) || started;
  const count = role => turns.filter(turn => turn.role === role).length;
  const record = {
    v: 2, session, project, agent, host: os.hostname(), started, updated, dialogue,
    counts: { user: count("user"), assistant: count("assistant"), tool: count("tool") }, usage,
    ...(dialogue ? { cwd, turns: turns.map(turn => ({ ...turn, text: redact(turn.text) })) } : {}),
    memory, writes: changes,
  };
  const file = sessionFile(dir, project, started, session);
  const text = `${JSON.stringify(record, null, 2)}\n`;
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return null;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  setMeta("sessions_at", now());
  return file;
}
