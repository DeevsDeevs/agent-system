# Other machines

## Reach an agent

Use the [peer checks and guarded send](peers.md#reach-an-existing-agent) with
the complete `machine/terminal` address. Commands targeting that terminal take
the address directly. A missing row in `hc ls` can mean the link stalled.

To start a new peer, add `--on box --cwd app` before the agent command.
Check which command or template exists there. A bare local `$HC_TERMINAL_ID`
could target a different terminal there. Ask for a result file on that machine
and collect it with `hc file read --on`. Reverse messages require the originating
connection and a permitted parent address.

## Commands and files

Choose a configured machine with `hc machine ls`. For work that must outlast
logout, check `keeps_running_after_logout` in `hc machine ls --json`. False
means the last logout ends jobs. Treat null or absence as unconfirmed.

Relative paths start at the remote home unless you supply `--cwd`. Local file
tools stay local. Choose the authorized operation.

| Need | Example |
|---|---|
| Short command | `hc exec --on box --cwd app -- git status` |
| Read lines | `hc file read --on box app/src/lib.rs --offset 20 --limit 40` |
| Exact edit | `hc file edit --on box app/src/lib.rs --old 'unique text' --new 'replacement'` |
| Replace file | `hc file write --on box app/notes.md < notes.md` |
| Long job | `hc run --bg --json --on box --name build --cwd app -- cargo build` |

For `run` save the full `address` as `hc_remote`, including the machine.
Use `hc wait --json -- "${hc_remote:?}"` in a new call. Keep that address
through cleanup.

- `exec` runs argv directly. Use `sh -c` for shell syntax and set PATH if needed.
  Its timeout ends the job (default 60 s, maximum 600). Use `run` for long work.
- Writes replace the whole file. Each `--old` must match once. Multiple edit pairs
  succeed or fail together.

## Stalled link

A connected listing can hide a stall. Drafts can delay sends by 60 s after the
last key by default. Sends to added machines can wait while the link stays open.
Bound the outer tool call. Preserve stderr, exit status and the result file.
A trailing command or pipe can mask failure.

After disconnect or cancellation, report delivery as unknown. Check receipt
or effects when reconnected. Retry only on confirmed non-delivery.
