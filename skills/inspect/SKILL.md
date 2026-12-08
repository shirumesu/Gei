---
name: inspect
description: "Use when implementing a request that lists three or more explicit requirements (a numbered or bulleted list, or a written spec, issue, plan, or checklist), and when the user asks to check work against the request. Once the change works and before you report done, a fresh subagent that sees only the request and the diff finds missing or wrongly built requirements, unrequested additions, and removable design. Skip single-requirement edits, small fixes, questions, and exploration; bug finding stays with the host's own review."
---

# Inspect

The agent that wrote a change reads it through its own intent. A reviewer that sees only the request and the diff notices what the author cannot: a requirement quietly dropped, an option nobody asked for, a fallback that guards against nothing. Host reviews (`/code-review`, `/review`) look for bugs; Inspect checks fidelity and size.

## When You Start It Yourself

Load it when the request lists three or more distinct requirements, or points to a written spec, issue, plan, or checklist. Do the work first; run the steps below once, after the change works and before the final report. Skip it when the user asked for something small or only asked a question. A user's request to check the work always runs it.

## Steps

1. **Scope.** Use the ref the user gives (`git diff <ref>...HEAD` plus uncommitted changes). Otherwise review all uncommitted changes, including untracked files, plus local commits not on the upstream. When you started it yourself, scope it to this task's changes. Stop if the diff is empty.
2. **Request.** Write to a file in a temporary directory outside the repository, verbatim and in order, every user message that defines or changes the task, plus linked issues or specs and decisions the user accepted. Do not summarize into your own design: a reviewer given your reading inherits it.
3. **Standards.** List paths only: the user-level instruction files that exist (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`) and the repository's AGENTS.md, CLAUDE.md, CONTRIBUTING.md, or style guides.
4. **Review.** Spawn one fresh subagent with the [brief](references/brief.md), using the host's subagent tool and default model. Do not pass the conversation. Without a subagent tool, work the brief yourself and say the review was not independent.
5. **Verify.** Open each cited file:line and rerun each cited command. Drop findings that the code, the output, or the request contradicts, and say how many you dropped. Delete the request file.

## Report

Three sections, each possibly "none": **Missing or wrong**, **Not asked for**, **Removable**, then standards breaches if any. Each finding gives file:line, the quoted request line or rule it concerns, and the concrete effect. End with one line naming the worst finding, or "matches the request". A clean result is a valid result.

When the user started Inspect, it is report-only: edit nothing unless the user then asks for fixes. When you started it yourself, act on the verified findings before the final report: build what is missing or wrong, remove what neither the request nor the standards back, and say in the report what Inspect found and what you changed.
