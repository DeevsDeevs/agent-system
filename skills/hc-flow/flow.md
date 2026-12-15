# Legacy flow.mjs reference

**Use [guarded manual delivery](SKILL.md#by-hand) by default.** Never run the
[runner](flow.mjs) unattended. Consider only trusted, supervised scripts with
explicit authority for the permissions, file writes and worker cleanup below.

## Risks

- The runner waits up to 60 s for readiness. It preserves workers on readiness
  timeout or when an ended wait reports a block. It trusts the launch address,
  sends without `--if idle` and ignores `started`. A late permission prompt
  or lost send reply can trigger `kill` and `rm`.
- Cleanup also runs after success, failures, deadlines, early script exit and
  Ctrl-C. It skips workers recorded as blocked, never rechecks identity or
  status before killing and ignores cleanup errors.
- Bare harness names can select same-named hc templates even after `--`.
  Model flags can become task text. Check the target’s templates and verify
  the actual model in session records. The log shows the request.
- Defaults include Codex `--no-daemon`, non-pi `--add-dir`, Claude
  `--permission-mode auto` unless supplied, and agy session trust for the
  exact `cwd` unless `--settings` is supplied. Omitting remote `cwd` adds no trust.
- Existing directories are reused. `result.json` can be overwritten and old
  worker files mistaken for new ones. Use a fresh private local `--dir`.
  Generated run names can repeat, including on remote machines.

## Script

The CLI is `node flow.mjs run <script.js> [--args JSON] [--max N] [--dir DIR]`.
Use an absolute script path in private scratch. `--dir` overrides local storage
only. Defaults use `hc-flow/<run>` under `XDG_STATE_HOME` or `~/.local/state`.
`--max` limits concurrent calls (default 4). `--args JSON` supplies `args`.

Scripts start with a literal `meta` and use top-level `await` and `return`
without imports. Keep the label even if a worker fails.

```js
export const meta = { name: 'review', description: 'Check the retry contract' }
phase('Review')
const roles = ['client', 'server']
const reports = await parallel(roles.map(role => () =>
  agent('Trace retries in src/' + role + '.rs. Read-only. Cite lines and exceptions.',
    { label: role, harness: args?.harness, model: args?.model })))
return roles.map((role, i) => ({ role, report: reports[i] }))
```

- `agent(prompt, opts)` resolves to file text or, with `schema`, parsed JSON.
  Only object shape and required keys are checked. Verify values yourself.
- `parallel(thunks)` preserves order and returns `null` for rejected calls.
  `pipeline(items, ...stages)` advances items independently. Each stage receives
  `(previous, item, index)` starting with the item. Throwing or returning null
  stops that item as `null`. `phase(title)` and `log(text)` print progress.
- Options include `label`, `phase`, `cwd`, `on` (machine), `harness` (default `pi`),
  `model` (harness default), `args` (extra flags), `schema` and `timeout`
  (seconds, default 1800 from launch). A stalled send can exceed that budget.

## Collect

The runner requests `<run dir>/<name>.md` (`.json` with a schema), no chat report
and no further delegation. A missing, unreadable, empty or invalid result
triggers one unguarded correction. A failed remote read can cause this even
when the file exists. Check the original file and worker before any further send.

`result.json` records `{name, run, ok, result | error, blocked: [{name, address, reason}]}`.
Exit 0 means the script returned, 1 means it threw, 2 signals runner or usage errors.
Ctrl-C attempts cleanup and exits 130. Inspect `null` results, `blocked` and saved
addresses even when `ok` is true. An empty `blocked` list cannot confirm cleanup.
