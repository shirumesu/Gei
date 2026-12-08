// Token usage read from a transcript, for the session archive: the model requests a session made,
// in total, per model and per user prompt, and how much text memo itself put into the context.
// Counts are normalized to uncached input, cache reads, cache writes and output (reasoning
// included). Claude Code writes one record per content block, each carrying its message's usage,
// so a request counts once per message id; Codex writes running totals in token_count events.

const FIELDS = ["input", "cache_read", "cache_write", "output"];
// Both formats are internal to their tools: a count that is not a number means the format changed.
function counted(value, what) {
  if (!Number.isInteger(value)) throw new Error(`${what} is ${JSON.stringify(value)}, not a token count; the transcript format may have changed.`);
  return value;
}
const zero = () => ({ calls: 0, input: 0, cache_read: 0, cache_write: 0, output: 0 });
const context = call => call.input + call.cache_read + call.cache_write;
function add(sum, call) {
  sum.calls += 1;
  for (const field of FIELDS) sum[field] += call[field];
  return sum;
}

// A memo tool however the client names the server: mcp__plugin_sumistack_memo__find in Claude
// Code, mcp__sumistack_memo__find in Codex, mcp__memo__find from this repository's .mcp.json.
const MEMO_TOOL = /(?:^|_)memo__(?:brief|find|keys|show|put|wrong|del)$/u;
// SessionStart's notes, as read.mjs usage() writes them.
const MEMO_NOTES = /^# \S+ memo · /u;
const resultText = content => typeof content === "string" ? content
  : Array.isArray(content) ? content.filter(block => block.type === "text").map(block => block.text).join("\n") : "";

// A rough token count for the text memo added, shown as an estimate: the model's tokenizer is not
// available here. CJK characters count one token each, other characters one per four.
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/gu;
const estimate = text => {
  const cjk = (text.match(CJK) || []).length;
  return cjk + Math.ceil((text.length - cjk) / 4);
};

// Claude Code: requests (subagents' too, from isSidechain records or the files under
// <session>/subagents/) and the text memo added to the main conversation: SessionStart's notes
// and memo tool results.
export function claudeUsage(records, subagentRecords) {
  const requests = new Map();
  const memoCalls = new Set();
  const memo = { calls: 0, chars: 0, tokens_est: 0 };
  const count = text => { memo.chars += text.length; memo.tokens_est += estimate(text); };
  for (const record of [...records, ...subagentRecords]) {
    const sidechain = record.isSidechain === true;
    if (record.type === "assistant" && record.message?.usage && record.message.model !== "<synthetic>") {
      const usage = record.message.usage;
      if (typeof record.message.id !== "string") throw new Error(`An assistant message at ${record.timestamp} has no id; the transcript format may have changed.`);
      requests.set(record.message.id, {
        at: record.timestamp, model: record.message.model, sidechain,
        input: counted(usage.input_tokens, "input_tokens"), cache_read: counted(usage.cache_read_input_tokens, "cache_read_input_tokens"),
        cache_write: counted(usage.cache_creation_input_tokens, "cache_creation_input_tokens"), output: counted(usage.output_tokens, "output_tokens"),
      });
      for (const block of record.message.content || []) if (block.type === "tool_use" && MEMO_TOOL.test(block.name)) memoCalls.add(block.id);
    }
    if (sidechain) continue;
    if (record.type === "user" && Array.isArray(record.message?.content)) {
      for (const block of record.message.content) {
        if (block.type !== "tool_result" || !memoCalls.has(block.tool_use_id)) continue;
        memo.calls += 1;
        count(resultText(block.content));
      }
    }
    const attachment = record.attachment;
    if (attachment?.type === "hook_additional_context" && attachment.hookEvent === "SessionStart") {
      for (const text of [attachment.content].flat()) if (MEMO_NOTES.test(text)) count(text);
    }
  }
  return { requests: [...requests.values()], memo };
}

// Codex: each token_count event carries the running total and the last request's usage; an event
// that repeats the previous total adds nothing. Codex counts cached input inside input_tokens.
export function codexUsage(records) {
  const requests = [];
  let model = null;
  let total = null;
  for (const record of records) {
    const payload = record.payload || {};
    if (record.type === "turn_context") model = payload.model;
    if (record.type !== "event_msg" || payload.type !== "token_count" || !payload.info) continue;
    const { total_token_usage: running, last_token_usage: last } = payload.info;
    if (total !== null && running.total_tokens === total) continue;
    total = running.total_tokens;
    requests.push({
      at: record.timestamp, model, sidechain: false,
      input: counted(last.input_tokens, "input_tokens") - counted(last.cached_input_tokens, "cached_input_tokens"), cache_read: last.cached_input_tokens,
      cache_write: counted(last.cache_write_input_tokens, "cache_write_input_tokens"), output: counted(last.output_tokens, "output_tokens"),
    });
  }
  return { requests, memo: null };
}

// Time spent working: the gaps between consecutive prompts and requests, leaving out any gap
// longer than IDLE (the session sat open). A session resumed days later is not days long.
const IDLE = 5 * 60 * 1000;
function activeTime(times) {
  const sorted = times.map(at => Date.parse(at)).sort((a, b) => a - b);
  return sorted.slice(1).reduce((sum, at, index) => sum + (at - sorted[index] <= IDLE ? at - sorted[index] : 0), 0);
}

// The totals, the per-model split, subagents apart, each user prompt's requests (those made from
// that prompt until the next) with the largest context any of them sent, and the active time.
export function summarize({ requests, memo }, promptTimes) {
  const main = requests.filter(call => !call.sidechain).sort((a, b) => a.at.localeCompare(b.at));
  const sub = requests.filter(call => call.sidechain);
  const total = main.reduce(add, zero());
  const models = {};
  for (const call of main) models[call.model] = add(models[call.model] || zero(), call);
  const prompts = promptTimes.map(at => ({ at, ...zero(), context: 0 }));
  let index = 0;
  for (const call of main) {
    while (index + 1 < prompts.length && prompts[index + 1].at <= call.at) index += 1;
    const prompt = prompts[index];
    if (!prompt) break;
    add(prompt, call);
    prompt.context = Math.max(prompt.context, context(call));
  }
  return {
    ...total, peak_context: Math.max(0, ...main.map(context)), active_ms: activeTime([...promptTimes, ...main.map(call => call.at)]), models,
    subagents: sub.length ? sub.reduce(add, zero()) : null,
    prompts: prompts.filter(prompt => prompt.calls), memo,
  };
}
