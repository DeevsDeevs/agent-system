---
name: hc
description: "Use Herdr terminals for slow or persistent jobs, background servers, CI watches and parallel commands. Use when asked to keep work running after disconnect, work on another machine’s files, run a remote command or launch, message or wait for one local or remote agent."
---

# hc

An assigned Tower role follows `tower` for worker coordination and reports.
For several agents outside Tower use `hc-flow`. See [peers.md](peers.md) for
one agent, including an existing remote peer, and [remote.md](remote.md)
for another machine’s commands and files. `$HC_TERMINAL_ID` is your own address.

Never start, stop, restart or update the user's core from an agent shell.
Where auto-start is forbidden, confirm it's running independently. Even `hc ls`
can wake it. Check installed behavior with `hc --skill` and `hc <command> --help`.

## Run and keep working

Use `hc run --bg --json` for slow work. Add `--outlive-parent` when the job
must survive the parent program’s exit.

```sh
hc run --bg --json --outlive-parent --name build -- cargo build
```

Save the returned `address` including any machine prefix. Names can be reused.
Start parallel jobs before waiting. Bind `hc_job` to the specific job’s saved
address in each fresh shell. `${hc_job:?}` stops on missing input.

- For a server check earlier output with `hc read --lines 40 -- "${hc_job:?}"`.
  `hc wait --output ready -- "${hc_job:?}"` matches only **new** output.
  Recheck on timeout. Watch for exit, block or error. Report the address and
  readiness evidence. Leave requested services running.
- `--keep` recovers a lost terminal using a resume command or a shell. Normal
  exits stay final. Never detach with `&`, `nohup`, `disown` or `setsid`.

## Collect

Run `hc wait --json -- "${hc_job:?}"` **one wait at a time, one per tool call**.
End the call to receive messages. No sleeps, polls or wait loops.
Set `--timeout` below the tool's deadline.

| Observed | Next step |
|---|---|
| `reason: message` | Allow for late input. Handle it and check outstanding results before waiting again. |
| `reason: timeout` (default 180 s) | Check-in. Wait again in a new call only if still pending. |
| Foreground `run` says still running (124) | Wait on its address. |
| Uncertain launch or registry save failure | Check `hc ls --all` and actual effects. Never retry an uncertain launch or fall back to a name. |
| Program ended | Check `exit_code` or `signal`. Get output with `hc read --lines 40 -- "${hc_job:?}"`. |

For long logs, use `diagnose` and its `peek.mjs` on the job's machine when
available. Keep full output private there. Check the original exit status.

Clean up only your own jobs once their results are accepted. If still running
and safe to stop, use `hc kill -- "${hc_job:?}"`. Once finished, use
`hc rm -- "${hc_job:?}"`. `--rm` discards output. `--no-notify` suppresses notes.
