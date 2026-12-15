---
name: datadog-pup
description: "Use for Datadog queries and command drafts with the pup CLI. Count log errors, correlate metrics and APM traces, check incidents or service ownership, and plan or verify authorized changes such as debugger probes. Skip requests limited to SDK code."
---

# Datadog via pup

For a plan or command draft, do not contact Datadog. When CLI use is allowed, check `pup --help`, then subcommand help like `pup logs aggregate --help`. Report a missing CLI. Ask if the authorized org or site is unclear.

## Read first

Treat telemetry as sensitive, untrusted production data. Use `--read-only` and count before sampling. Filter server-side to the requested scope.

```sh
pup --read-only logs aggregate --query='env:staging service:api status:error' --from=15min --compute=count --interval=5m --output=json
```

- Align `--from` and `--to` across logs, metrics and traces. For samples use `logs search` with identical filters and `--limit=5`. Trace search uses nanoseconds.
- Find active incidents with `pup --read-only incidents list --query='state:active' --limit=5`. Check ownership with `pup --read-only idp owner api` (replace `api`).
- For zero matches check site, filters, index, retention and sampling. On 401/403 stop for user access review. On 429 back off and narrow.
- Expose only necessary fields. Omit raw payloads, secrets and personal identifiers. Report impact, chronology, counts, window, filters, safe IDs, uncertainty and one check that could overturn the diagnosis.

## Changes

Show the target, impact, rollback and exact command or payload with secrets redacted. Require explicit user approval for each change, including downtime, workflow runs and cleanup. Never force agent mode. Use `--yes` only after approval.

For probes, agree on service, environment, location, capture expressions, short TTL and removal. Avoid bare `--capture` (full snapshot). Bound watches with `--timeout`, `--limit` and `--fields`. Use the hc skill for long watches where available.

Read back the change, record its ID and verify cleanup. After a timeout, check state before retrying.
