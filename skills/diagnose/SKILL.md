---
name: diagnose
description: "Find why something is broken, slow, flaky, hanging or different from before. Use for 'why is this so slow', 'it fails sometimes', 'it just hangs', 'this used to work', 'works locally but not in CI', debugging, large log and CI output triage, root-cause asks, and before accepting that a tool 'can't' do something. Not for reviewing a finished change, explaining code, or an error whose message names the fix."
---

# Diagnose

Find the cause from evidence and say how sure you are. Whether you also run things or fix it
depends on what was asked.

## Before acting

- **Scope.** Settle what you may do before doing it. Asked only to look, or under read-only
  rules: read, do not run anything that changes state, do not fix; report the cause, the evidence
  and what a run would settle. Edits, new tests, test suites, installs, git writes and attaching
  to or stopping processes happen only where the user and the project's rules allow; when unsure,
  ask once, with the one action you want.
- **Evidence already there.** Read it first: the error text, logs, traces, CI output, the recent
  diff and history, what the conversation already showed. Often the cause is in it.
- **Vague report.** Work from the clues within reach (the last failing command, recent changes,
  logs) and ask only for what they cannot give.

## Long logs

Keep the full log on its machine. For permitted text, start with
`node <diagnose-folder>/peek.mjs <log>`. Use the folder containing this guide.
Follow with `--find 'literal'` or `--lines 120 -C 10`. Cite lines and verify the
exit status. An empty preview proves nothing. Gaps, long lines and fields may
hide the cause. Pattern masking can miss secrets. Never feed sensitive data to
the transcript. See [recipes](recipes.md#large-output).

## By symptom

| It is | Look for |
| --- | --- |
| Failing every time | the shortest command or input that shows it |
| Flaky | how often, and what differs between a passing and a failing run (order, shared state, timing, concurrency) |
| Slow | a baseline (an earlier version, a smaller input) and which phase holds the time, before reading code for causes |
| Hanging | what it waits on: its last output, its state, a stack if one can be had |
| Used to work | the last good version and what changed since |
| "The tool can't" | where the limit is enforced (below) |

Ready commands for these: `recipes.md`.

## Proving the cause

- State each plausible cause so a check could refute it: "the retry budget is shared across
  requests, so two concurrent calls exhaust one counter", not "state bug". Check the likeliest
  first, one cause and one variable at a time.
- When runs are allowed, use the fastest command that reaches the problem with the repo's own
  tools, and confirm it shows the user's symptom, not a nearby failure. Slow ones and servers go
  through the `hc` skill, never `&`, `nohup`, `disown` or `setsid`.
- Prefer existing logs and tests to new instrumentation; tag anything you add (`[DEBUG-7f3a]`) so
  it can be removed.
- A cause is proven when a check showed what it predicts and the alternatives do not. Otherwise
  report it as the likeliest, with what would settle it.

## "It can't" is a claim

When the cause looks like a limit of a tool, API or library, find where it is enforced (source
line, spec clause, the code that prints the error) and whether it is real, only in the surface we
call, or avoidable in a lower layer we control. Report the exact constraint, where it lives and
what observation would change the answer. Without the source, say the limit is unverified and
what you relied on.

## Fixing, when asked to

Fix the smallest thing, then rerun the original repro, not only the narrowed one. Add a regression
check where a test seam exists and tests are allowed. A fix made without reproducing is reported
as unverified.

## Report

Cause, evidence, what was and was not verified, remaining risk, and the fix or the proposed one.
Remove probes and stop what you started. If the work outlasts the session, save a link (`chains`
skill): symptom, repro, each cause tried and its result, next step.
