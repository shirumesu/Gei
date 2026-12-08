// Reads a Claude Code or Codex session transcript (JSONL) into the turns a person would recognize:
// what the user typed, what the agent said, and one line per tool call; and its token usage (see
// usage.mjs). Tool results, thinking, subagent and injected messages are left out of the turns.
// Both formats are internal to their tools, so a transcript that yields no user turn while the
// agent spoke is an error, not an empty session.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { claudeUsage, codexUsage, summarize } from "./usage.mjs";

const SUMMARY_FIELDS = ["command", "file_path", "skill", "notebook_path", "path", "pattern", "query", "url", "description", "words", "id", "prompt"];
const clip = (text, limit) => text.length > limit ? `${text.slice(0, limit)}…` : text;

// One line for a tool call: its name and the first field that says what it touched.
function toolLine(name, input, cwd) {
  let detail = "";
  if (input && typeof input === "object") {
    for (const field of SUMMARY_FIELDS) {
      const value = input[field];
      if (value === undefined || value === null) continue;
      detail = Array.isArray(value) ? value.join(" ") : String(value);
      break;
    }
  } else if (typeof input === "string") detail = input;
  if (cwd && detail.startsWith(`${cwd}/`)) detail = detail.slice(cwd.length + 1);
  return detail ? `${name}: ${clip(detail.replace(/\s+/gu, " ").trim(), 200)}` : name;
}

function lines(file) {
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line, index) => {
    try { return JSON.parse(line); }
    catch (error) { throw new Error(`${file}:${index + 1} is not JSON: ${error.message}`); }
  });
}

const textOf = content => typeof content === "string" ? [content]
  : Array.isArray(content) ? content.filter(block => block.type === "text" || block.type === "Text").map(block => block.text) : [];

// Claude Code: a person's message carries origin.kind "human"; a prompt sent through the SDK or
// `claude -p` has no origin and turnOrigin "sdk"; older transcripts have neither. Handoffs,
// compaction summaries and notifications (other origins) are not the user's words. Slash-command
// echoes and caveats start with a tag.
function humanText(record) {
  if (record.isMeta || record.isSidechain) return [];
  const human = record.origin?.kind === "human" || (record.origin == null && (record.turnOrigin == null || record.turnOrigin === "sdk"));
  if (!human) return [];
  return textOf(record.message?.content).filter(text => text.trim() && !/^\s*<[a-z-]+>/u.test(text));
}

function readClaude(records) {
  const turns = [];
  let cwd = null;
  for (const record of records) {
    if (record.isSidechain) continue;
    cwd = cwd || record.cwd || null;
    const at = record.timestamp;
    if (record.type === "user") {
      for (const text of humanText(record)) turns.push({ at, role: "user", text });
    } else if (record.type === "assistant") {
      for (const block of record.message?.content || []) {
        if (block.type === "text" && block.text.trim()) turns.push({ at, role: "assistant", text: block.text });
        else if (block.type === "tool_use") turns.push({ at, role: "tool", text: toolLine(block.name, block.input, cwd) });
      }
    }
  }
  return { agent: "claude-code", cwd, turns };
}

// Codex: the rollout's completed items are what the person saw (instructions injected as user
// messages live elsewhere, in response items). Older rollouts use user_message/agent_message events.
function readCodex(records) {
  const turns = [];
  let cwd = null;
  // Newer rollouts record each message as a completed item; older ones only as message events.
  const items = records.some(record => record.type === "event_msg" && record.payload?.type === "item_completed");
  for (const record of records) {
    const payload = record.payload || {};
    const at = record.timestamp;
    if (record.type === "session_meta") cwd = payload.cwd || cwd;
    if (record.type === "turn_context") cwd = cwd || payload.cwd || null;
    if (record.type !== "event_msg") continue;
    if (!items && payload.type === "user_message" && payload.message?.trim()) turns.push({ at, role: "user", text: payload.message });
    if (!items && payload.type === "agent_message" && payload.message?.trim()) turns.push({ at, role: "assistant", text: payload.message });
    if (payload.type !== "item_completed") continue;
    const item = payload.item || {};
    if (item.type === "UserMessage") for (const text of textOf(item.content)) if (text.trim()) turns.push({ at, role: "user", text });
    if (item.type === "AgentMessage") for (const text of textOf(item.content)) if (text.trim()) turns.push({ at, role: "assistant", text });
    if (item.type === "CommandExecution") turns.push({ at, role: "tool", text: toolLine("exec", { command: Array.isArray(item.command) ? item.command.at(-1) : item.command }, cwd) });
    if (item.type === "Extension") turns.push({ at, role: "tool", text: toolLine(item.kind || "extension", { query: item.query }, cwd) });
  }
  return { agent: "codex", cwd, turns };
}

// Claude Code keeps each subagent's transcript in <session>/subagents/agent-<id>.jsonl.
function subagentRecords(file) {
  const dir = path.join(file.replace(/\.jsonl$/u, ""), "subagents");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(name => name.endsWith(".jsonl")).sort().flatMap(name => lines(path.join(dir, name)));
}

// A resumed or forked Claude Code session's transcript starts with a copy of the earlier session's
// records, which keep that session's id; they belong to the earlier session's archive, and counting
// them here would show its turns and tokens twice. Records without a session id stay.
export function readTranscript(file, session) {
  const records = lines(file).filter(record => record.sessionId === undefined || record.sessionId === session);
  const codex = records.some(record => record.type === "session_meta" || record.type === "event_msg");
  const result = codex ? readCodex(records) : readClaude(records);
  const spoke = result.turns.some(turn => turn.role === "assistant");
  if (spoke && !result.turns.some(turn => turn.role === "user")) {
    throw new Error(`Found no user message in ${file}; the ${result.agent} transcript format may have changed.`);
  }
  const prompts = result.turns.filter(turn => turn.role === "user").map(turn => turn.at);
  const usage = summarize(codex ? codexUsage(records) : claudeUsage(records, subagentRecords(file)), prompts);
  return { ...result, usage };
}

// Codex names its rollout files after the session; used when a hook gives no transcript path.
export function findCodexTranscript(session) {
  const root = path.join(os.homedir(), ".codex", "sessions");
  if (!fs.existsSync(root)) return null;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) stack.push(full);
      else if (item.name.endsWith(`${session}.jsonl`)) return full;
    }
  }
  return null;
}
