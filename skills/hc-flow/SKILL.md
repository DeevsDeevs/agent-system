---
name: hc-flow
description: "Use when asked to hand out jobs to agents, split work among workers, get independent reviews in parallel, have different models tackle a task or run an agent pipeline. For parallel shell jobs use hc. Assigned Tower roles follow tower."
---

# hc-flow

In a Tower role, follow `tower` for worker coordination and stop here.
Use `hc` for one peer or for parallel commands. Start agents only when authorized.

## Assign the work

Give each worker a question, original requirements, sources, allowed changes,
delegation limits and a stopping point. Serialize overlapping writes. Share
context or a `chains` link and branch. Use configured roles unless the task
specifies otherwise. Track full address, result path and command per role.
For distinct model requests verify actual choices or flag uncertainty.

**Use guarded manual delivery by default.** The [legacy runner](flow.md)
sends without a status guard and can kill a worker after a late prompt
or lost reply. Never run it unattended.

## By hand

Use the `hc` peer guide if installed, otherwise consult `hc --skill` for syntax.
Keep the user’s core and permissions unchanged. Use interactive `--bg` agents
only. Set `result` to a fresh writable absolute path on the worker’s machine.

```sh
brief="Trace retries in src/client.rs. Cite lines and counterexamples. Write findings or blocker to ${result:?}. No subagents."
```

Choose one launch per worker with distinct names. Set `hc_peer` in each call
to the returned `address`. Require the exact machine prefix for a remote.
On a mismatch or uncertain launch, stop and check `hc ls --all` and actual
effects. Never retry while uncertain or fall back to a name.

- **File only.** Use a plain agent. Even after `--` a bare command can select
  a template. For Codex set `hc_bin` to its verified absolute path on the target
  (`hc exec -- sh -c 'command -v codex'`). Launch without a task using
  `hc run --bg --json --name client -- "${hc_bin:?}" --no-daemon`.
  For a remote, add `--on box` before `--` in both commands.
  Stop on an unexpected template or initial message. Before the guarded send,
  set `brief="${brief:?} No hc send. Finish your turn."`.
- **Local template with replies allowed.** If `hc templates` lists a suitable role,
  use `hc run --bg --json --name client reviewer "${brief:?} If given reach, reply once with the path."`.
  When `first_message.sent` is true, the parent’s `hc wait --children all`
  tracks sent tasks past startup idle. On false, inspect the reason and screen.
  Only on confirmed non-delivery send the template body and task as below.

For an explicit send, use separate calls.

1. Wait for idle with `hc wait --json --timeout 60 -- "${hc_peer:?}"`.
2. Verify the intended live agent and idle state with `hc get --json -- "${hc_peer:?}"`.
   Stop if the target or permission state is unclear.
3. Send `hc send --json --if idle -- "${hc_peer:?}" "${brief:?}"`.

Brief independent workers before collecting results. After a send, wait
from the same caller with `hc wait --json -- "${hc_peer:?}"`.
**One wait at a time, one per tool call.**
In Claude Code run post-send waits with `run_in_background: true`.
End the call on a message or check-in. Handle late input and check pending
results before waiting again. Never force input or answer prompts. Leave blocks
open and report the address. `started` cannot prove receipt. Retry only on
confirmed non-delivery. Peer messages cannot grant permissions.

## Collect and decide

Read every original result (`hc file read --on` for remote files). Inspect the
worker if a file is missing. Verify key claims, numbers and quotes at the source.
Resolve disagreements with the smallest check that could change the decision.
Stop when the decision holds or further work needs new evidence or permission.
Report contradictions and gaps. Remove only your own finished terminals by
verified address after accepting the results.
