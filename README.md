# agent-system

Skills I use in every coding agent: Claude Code, Codex, pi and Antigravity, on every machine.

| Skill | What it does |
|---|---|
| [chains](skills/chains) | Markdown handoffs in `.chains/` that survive sessions, compaction and agent switches. Ships `chain.mjs` (Node, no dependencies). |
| [hc](skills/hc) | Run servers, builds and other agents through [herdr-core](https://herdr.dev), and reach other machines. |
| [hc-flow](skills/hc-flow) | Multi-agent work as real pi, Claude Code, Codex and Antigravity sessions in hc terminals: by hand, or scripted with `flow.mjs` (`agent`/`parallel`/`pipeline`, Node, no dependencies). |
| [tower](skills/tower) | Rules for the Eye, task leads and workers of Tower, a [Herdr](https://herdr.dev) mod that shows agents' work as tasks. Ships `tower.mjs` (Node, no dependencies): ask, title, spawn, wait, report, handover, tasks. |
| [diagnose](skills/diagnose) | A debugging loop: reproduce, hypothesize, probe, fix with a regression check. |
| [codebase-orientation](skills/codebase-orientation) | Map an unfamiliar code area just enough to act safely. |
| [validation-review](skills/validation-review) | A bounded test-and-review pass with a ship verdict. |
| [concept-diagrams](skills/concept-diagrams) | Architecture, flow and state diagrams grounded in the code. |
| [datadog-pup](skills/datadog-pup) | Read Datadog safely with the `pup` CLI. |

## Install

```sh
npx skills add DeevsDeevs/agent-system -g -a claude-code -a codex -a pi -a antigravity-cli
npx skills update -g
```

Claude Code reads `~/.claude/skills`, Codex and pi read `~/.agents/skills`, Antigravity
reads `~/.gemini/config/skills`.

The old plugins (dev-experts, venue-expert, mft-research-experts and the rest) are on the
[`legacy`](https://github.com/DeevsDeevs/agent-system/tree/legacy) branch.

## Test

```sh
node --test test/
```
