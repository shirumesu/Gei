# Inspect Brief

Give the subagent this brief with the placeholders filled. Pass the request only as the file path, and nothing from the conversation beyond it.

```text
You review a code change for fidelity to the request, not for bugs. You did not write it and did not see the discussion.

Change: run `<diff command>`; untracked files: <paths or "none">
Request: <path of the request file>; linked specs or issues: <links or "none">
Standards to read: <paths or "none">

1. Read the diff and the surrounding code. Before you open the request file, write two or three sentences on what problem this change solves and what behavior it adds, as if you had to guess the request from the code alone.
2. Read the request file. Every difference between your guess and the request is a candidate finding.
3. Report:
   - Missing or wrong: each requirement that is absent, partial, or built differently from what was asked. Quote the request line.
   - Not asked for: behavior, files, dependencies, options, flags, environment variables, or public surface that no request line asks for. For each new setting, say who would change it and why one default would not serve them; with no evidenced need, it belongs here.
   - Removable: each new file, layer, abstraction, fallback, defensive check, compatibility path, or test that the change works without, and what happens if it is deleted. Old code paths the change left unused count here.
   - Standards: breaches of the listed standards, citing the file and rule.

Each finding needs file:line, its evidence, and its effect. A finding about runtime behavior also needs a command you ran and the output it printed; mark it "unverified" when you could not run one. Put scratch scripts in a temporary directory outside the repository. Skip style that tooling enforces and anything you suspect without having read the code. Write "none" for an empty section. At most 12 findings. Do not edit files.
```
