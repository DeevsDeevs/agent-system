# Worker preferences

`tower workers` shows this task's choices, recent starts and active limits.
`tower spawn build-api --dry-run` previews a job. Add `--json` to `workers`
for the model lists and check times. These commands start no agents.

## Set once

Save `~/.config/agent-system/tower-workers.json` privately on the **launching**
machine. Use a user-owned folder and regular file, no symlinks or shared writes.
Prefer modes 700 and 600. Example with illustrative model families:

```json
{
  "refreshHours": 24,
  "pairedReviews": true,
  "leastUsedChecks": true,
  "profiles": {
    "builder": { "client": "agy", "model": "gemini-*-series-high" },
    "reader": { "client": "codex", "model": "gpt-*-series" },
    "artist": { "client": "claude", "model": "opus" }
  },
  "roles": {
    "build": ["builder", "reader"],
    "review": "reader",
    "page": ["artist", "reader"],
    "check": ["reader", "builder", "artist"],
    "default": "inherit"
  },
  "areas": { "studio": { "build": "artist" } },
  "projects": { "garden": { "root": "/projects/garden", "roles": { "build-small": "reader" } } },
  "remotes": { "orchard": { "build": "builder" } }
}
```

- A one-time `--use artist` or `--agent "<command>"` wins. Never silently change a pin.
- Match the lead's project ID **and** physical folder, then area, then global
  rules. At each level `build-small-ui` tries `build-small-ui`, `build-small`,
  `build`, then `default`. Name jobs `build-`, `review-`, `page-` or `check-`.
  `inherit` or no match uses the ordinary worker script or inherited agent.
- With `--on orchard` only `remotes.orchard` applies. The selected client
  is checked there. A lead on the destination uses its own settings.
- `pairedReviews` opts `tower review` into a written reviewer and a parallel
  walkthrough. An explicit `page` rule then replaces the old project artist.
  Keep its approved browser. Without pairing the old artist wins unless
  overridden by a project page rule. `--no-defaults` skips both preference files.
  Explicit agent flags win. Respect the permitted worker count.
- For `leastUsedChecks`, run `tower spawn check-api --against builder "<brief>"`.
  Give the source profile or client. Otherwise the caller's client is excluded.
  Choose the fewest managed starts across all jobs over 14 UTC days including
  today, breaking ties in configured order. Counts are local to the launcher
  and destination. Previews and unconfirmed launches don't count. This measures
  starts, not tokens or remaining quota. Verify independence if a client offers
  multiple providers. Never reuse the same provider as the work being checked.

## Change and recover

Route the person's words through the Eye to a lead on the right host. Change
settings only when requested. A one-off instruction leaves the file alone.

```sh
node ~/.agents/skills/tower/tower.mjs workers prefer build reader --dry-run
node ~/.agents/skills/tower/tower.mjs workers prefer build reader
node ~/.agents/skills/tower/tower.mjs workers prefer review reader --only
node ~/.agents/skills/tower/tower.mjs workers cap artist
node ~/.agents/skills/tower/tower.mjs workers clear artist
```

`prefer` moves one profile first, keeps the other choices and removes duplicates.
Give several names to replace the order or `--only` to pin one. Default scope
is this machine. Use one configured `--project ID`, `--area ID` or `--on machine`
to narrow it. Check the effective choice after editing. Running sessions stay put.

Only a confirmed quota allows the next approved profile on a new launch.
A matching managed worker's explicit quota error at startup or a local
`wait --pending` can set a 30-minute client limit. Other clients may report
only in their own UI. On clear evidence, use `workers cap` with the reported
`--until` ISO timestamp and zone, otherwise the default is 30 minutes. Use
`--model-only` for a confirmed single model. Otherwise the limit covers that
client's shared account. Use the same scope for `clear`, including `--on`.
Expiry is checked on use. A blocked pin or empty list stops the launch.

Timeouts, sign-in or permission prompts, a generic 429 and missing catalog
entries are never quota evidence. Inspect any accepted or ambiguous launch.
Never replay it automatically. Before reassigning, verify the old worker
cannot continue and reconcile files, receipts and external actions. Hand off
only remaining work. Try each eligible profile once. Honor the advisor limit.

## Stay current

Use listed IDs. A single `*` follows only a numeric version, preferring
`3.10` over `3.9` in the same family and tier. Claude uses advertised aliases.
Set its `"permissionMode": "auto"` only where approved.

Refresh on first use, after 1–168 hours (default 24), or a local executable
change. `tower workers --refresh` checks all configured local profiles.
`--on` checks only the matching destination rules. Sources are
`codex --no-daemon debug models`, `agy models` and `claude --help`. No timer.
A list cannot prove access or quota. Failed checks stop the affected launch.

`tower tasks --task <id>` shows the request. Optional `"verify": true` lets the
worker match its original brief and launch to its own client session on `ack`
or `report`. It reads up to 2 MiB locally and labels only the observed first
model ID. Missing evidence stays unverified. Check discrepancies before trusting
a comparison. This cannot attest to later model switches or backend routing.
