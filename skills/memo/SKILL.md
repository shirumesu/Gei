---
name: memo
description: Save, revise and remove the user's memory entries with the memo tools (a table of short entries outside the repository, shared across machines and agents). Load before writing memory - when the user asks to remember, correct, or forget something, corrects you, states a preference, or warns you, or the work reveals a pitfall that will recur - and land the write before the final reply. Also for /sumistack:memo tidy, a manual cleanup with `memo review`. Looking entries up (`brief`, `find`) needs no skill.
---

# Memo

Memory is a table of short entries kept outside the repository. Reads and writes go through the memo MCP tools (`brief`, `find`, `keys`, `show`, `put`, `wrong`, `del`), so the user sees each call and its result; maintenance the user asks for (pin, unpin, restore, move, review, log, sync) goes through the `memo` shell command; where `memo` is not on PATH (Codex), run `node "<this skill's directory>/../../bin/memo"`. Never read or edit the store's files (`~/.agents/sumistack-memory`) directly. Most work earns no entry; no write is a normal outcome.

## What Earns An Entry

- The user corrects you, states a preference, or warns you about something. Set `user`.
- A pitfall that will recur: an error a tool gives on a known input, a step that must not be skipped.

Not worth saving: progress, finished work, one-off problems, rejected proposals, general knowledge, anything the code, git history or repository docs already answer, and secrets (`put` refuses likely secrets).

## Writing One

Call `put` with `keys`, `when`, `do` and `why`, and `user`, `shared` or `group` when they apply.

- **keys** (1 to 6, each at most 24 characters): the literal things that will show up again - a tool, command, file, error text, host - plus one broad key (the service, tool or area). When the action has common synonyms (deploy, release, ship), add the one the user says. Lookups match keys first.
- **when** (at most 60 characters): the situation in which the entry applies.
- **do** (at most 300 characters): an imperative that stands on its own for a reader without this session. A prohibition states its condition: "do not X when Y". A procedure is "step → step". A pointer to a file starts with its path.
- **why** (at most 200 characters): the source - what the user said, or the failure seen in this work. A rule with no source is a guess; do not save it.
- **shared** puts the entry in the scope every project sees. Use it only when the user says it holds everywhere, or the same preference shows up in a second, unrelated project. `memo mv <id> --shared` in the shell moves an existing one.
- **group** names the steps of one procedure that are saved as several entries.
- Write in the language of the existing entries.

## Replace Or New

When an entry close to yours exists, `put` refuses and prints it. Then decide:

- The same rule, corrected or sharpened: `put` with `replace` set to its id and the full new keys, when and do. It keeps the id, level and uses; the old text goes to the history.
- A different rule that only looks alike (same template, different fact): the same `put` again with `new`.

## When An Entry Is Wrong

Follow the current code and what the user says now. Then `wrong` (level 0; a second time deletes it), or `put` with `replace` and the corrected rule. `del` removes an entry the user wants gone; `memo restore <id>` in the shell brings it back.

## Long Documents

Anything longer than an entry (a full procedure, a design note) is a Markdown file under the scope's `docs/` directory in the store: `~/.agents/sumistack-memory/projects/<project>/docs/<name>.md`, or `~/.agents/sumistack-memory/context/docs/<name>.md` for every project. Write it with your file tools, then save one pointer entry whose `do` starts with that path. Never write memory into the source repository.

## Citing

When you act on an entry, cite it in the reply as `[m:<id>]`. Cited entries rise; entries shown above a cited one in a `find` result sink a little. Write an id in that form only for an entry you acted on; mentioning one you set aside counts as a use.

## Pinning

`memo pin <id>` puts an entry's `do` at the top of every `brief` (at most 8 per scope, `do` at most 160 characters). Pin only when the user asks.

## Tidy

Run only when the user asks (`/sumistack:memo tidy`).

1. Run `memo review`. It lists entries never used, at level 0, deleted after `wrong`, pinned or said by the user but never used, possible duplicates, entries brought back from shadow, entries used often, and searches that found nothing more than once. `show` gives the full entry and its history.
2. Propose changes one line each: delete, merge two duplicates into one (`put` with `replace` on one, `del` the other), sharpen keys or `when`, move to the shared scope, unpin, or add an entry for words that keep finding nothing.
3. For each entry used often whose mistake a machine could catch, propose the check that makes it impossible instead: a type, a lint rule whose message names the fix, a hook, or a script, in the project the entry belongs to (a hook for a shared entry). An entry that needs judgment stays an entry.
4. Apply only the ones the user accepts, with the tools and `memo` commands. For a check, show it failing on the old mistake, then delete the entry. Run `memo sync`.

## Finish

Land qualifying memory before the final reply and mention the write in one line. Keep a no-write decision silent. The hooks sync the store; if a sync failure is reported, tell the user and do not resolve a git conflict in the store unless asked. Tools, commands and storage: [storage](references/storage.md).
