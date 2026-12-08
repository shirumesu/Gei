#!/usr/bin/env node
// Stop and SubagentStop: count the citations in the final message, stamp entries created this
// session with its id, rewrite the session's archive (Stop only: a subagent's turn ends inside the
// main session's), and sync when the rules say so.
import { hook, inCodex, sessionId, sessionProject } from "./lib.mjs";

await hook("Stop", async (input, warnings) => {
  const session = sessionId(input);
  const message = input.last_assistant_message;
  if (message !== null && typeof message !== "string") throw new Error("The hook input has no last_assistant_message.");
  const { cite, stampSources } = await import("../skills/memo/scripts/memo.mjs");
  if (message !== null) cite(session, message);
  stampSources(session);
  const { storeKind } = await import("../skills/memo/scripts/store.mjs");
  if (storeKind() === "missing") return {};
  if (input.hook_event_name !== "SubagentStop") {
    try {
      const { findCodexTranscript } = await import("../skills/memo/scripts/transcript.mjs");
      const transcript = input.transcript_path || (inCodex ? findCodexTranscript(session) : null);
      if (!transcript) throw new Error("the hook input has no transcript_path.");
      const { archive } = await import("../skills/memo/scripts/archive.mjs");
      archive({ session, project: (await sessionProject(session, input.cwd)).projectId, transcript });
    } catch (error) { warnings.push(`Sumistack memo could not archive this session: ${error.message}`); }
  }
  if (storeKind() !== "git") return {};
  const { sync, syncDue } = await import("../skills/memo/scripts/sync.mjs");
  if (!syncDue()) return {};
  try { sync(); }
  catch (error) { warnings.push(`Sumistack memo sync failed at the end of this turn; the changes stay local until the next sync. ${error.message}`); }
  return {};
});
