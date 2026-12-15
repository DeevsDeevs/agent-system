# Worker preferences

Give workers job names. The launcher checks the person's private preferences on every
`spawn` and `review`. No change to lead selection, task permissions or worker count.

```sh
node ~/.agents/skills/tower/tower.mjs workers
node ~/.agents/skills/tower/tower.mjs spawn build-api --dry-run
node ~/.agents/skills/tower/tower.mjs workers --refresh
```

`workers` lists effective choices and named profiles. Run inside the task for project
and area rules. Add `--json` for model lists and check times. `--refresh` checks all
configured local profiles, even unused ones. A failed check exits nonzero and leaves
other clients available. With `--on <machine>` only that destination's rules are checked.

## Set once

Use `~/.config/agent-system/tower-workers.json` on the machine that launches workers.
Keep it outside checkouts. Use a user-owned folder and regular file, no symlinks,
ideally modes 700 and 600. Team members must have no write access. This example uses two
Claude aliases. Check that your client lists them.

```json
{
  "refreshHours": 24,
  "profiles": {
    "builder": { "client": "claude", "model": "opus" },
    "artist": { "client": "claude", "model": "sonnet" }
  },
  "roles": { "build": "builder", "review": "builder", "page": "artist", "default": "inherit" },
  "areas": { "studio": { "check": "builder" } },
  "projects": { "garden": { "root": "/projects/garden", "roles": { "build-small": "artist" } } },
  "remotes": { "orchard": { "build": "builder" } }
}
```

- A one-time `--use artist` or `--agent "<command>"` wins. Only one at a time.
- Locally, try the lead's project ID **and** exact physical folder, then area, then
  global roles. At each level `build-small-ui` tries `build-small-ui`, `build-small`,
  `build`, then `default`. A specific scope's default wins over broader rules.
- With `--on orchard` only `remotes.orchard` applies. The selected client is checked
  there. To use another host's own preferences, delegate to its lead.
- `inherit` stops lookup. It and unmatched roles use the existing `TOWER_WORKER`
  script or `TOWER_AGENT`. Remove the file to restore this behavior everywhere.
- `review` uses `page` and optionally `review`. A [project artist](lead.md#review-defaults)
  still wins over area and global rules. A project `page` rule overrides that artist.
  `--no-defaults` skips both files. Per-command agent flags take priority.

## Stay current

Use a listed model ID for `codex` or `agy`. To follow one family, replace only its
numeric version with `*`. For example, `gpt-*-series` would prefer `gpt-3.10-series`
over `gpt-3.9-series` and ignore `gpt-4-series-preview`. `gemini-*-series-high`
keeps the tier. These names illustrate the syntax. Use real IDs from your client.
`claude` accepts the aliases printed by `claude --help`. Only set its optional
`"permissionMode": "auto"` when already approved. No other command text goes in profiles.

On first use of a client, after 1–168 hours (default 24), or when its local executable
changes, Tower refreshes that list. An initial selection missing in a cached list gets one
fresh lookup. Sources are `codex --no-daemon debug models`, `agy models`
or Claude help. No background job. The cache beside the preferences stores client,
model IDs and check time. Refresh manually after account or remote binary changes.
A listing cannot prove access, quota or a successful turn. Invalid settings, expired
lists that cannot refresh and missing models stop the affected launch. Never substitute
without permission.

## Check the first turn

`tower tasks --task <id>` shows the request. Optional `"verify": true` in the worker
machine's preferences lets a profile-launched worker check its own first turn at
`ack` or `report`. It matches the original brief, start time and a client session
identified by Codex thread ID, Claude process record or Gemini process lock.
It reads up to 2 MiB of that session locally and adds only the observed model ID
to the terminal labels. Missing or ambiguous evidence stays unverified.

This identifies the client's starting model, including a Claude alias resolution.
It cannot attest to provider routing, later model switches or reuse. Investigate
a different model before relying on an independent comparison. Never relaunch on
that signal alone.
