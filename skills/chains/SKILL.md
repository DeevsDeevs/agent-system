---
name: chains
description: "Saved work context (.chains links) that survives sessions, compaction and handoffs between agents. Use to pick work up ('continue', 'resume', 'where were we', 'carry on from yesterday') and to leave it ('save progress', 'leave a handoff', 'I'm stopping here', 'hand this to another agent'), also unasked before compaction or a task switch with work pending. Not for git history, the user's preferences, or notes that matter only in this session."
---

# Chains

A chain is a folder of markdown links in the project, `.chains/<chain>/<timestamp>-<slug>.md`,
each a handoff another agent can act on without this conversation.

```sh
C=<this skill's folder>/chain.mjs
node $C list [chain]                 # chains, or one chain's links with [branch], newest first
node $C context <chain>              # newest link + 2 parents + recent titles
node $C load <chain>                 # newest link only (--link FILE for another)
node $C search <words> [--chain C]
node $C save <chain> --next "…" < link.md     # parent = the branch's newest link
node $C fork <chain> <branch>        # prints the parent for the branch's first save
```

`context`, `load` and `save` work on `main` unless given `--branch B`; nothing remembers a branch.

Where `.chains` is found, names, `--json`, the reminder hook and links without Node: `details.md`.

## Load

- Resuming earlier work: `context` the chain on the branch you were given, `main` when none was;
  unsure which chain: `list`, then `search`.
- `list` shows each chain's newest link on any branch, which may be a delegate's spike. Never take
  your branch from it: when unsure, read `list <chain>` and ask before saving.
- Before non-trivial work where a `.chains` folder exists: one `search` for old decisions.
- A link marked stale (older than 7 days) or at odds with the files is a lead to verify, not a fact.
- Telling a person where things stand: the state first, ids and paths only if they ask.

## Save

After a milestone or a decision worth keeping, and before context may be lost (compaction, task
switch, handoff, stopping mid-work). Not for what the git diff says, and never when the user says
not to. Save to the chain you loaded; for new work, a short name for it (in a task, its id).

```sh
node $C save <chain> --next "<the single next step>" <<'LINK'
# <the state in plain words>

<What was asked and where it stands.>

- Decided: <choice>, because <reason>
- Open: <question>; my pick <choice>; flips if <condition>; <easy | hard> to undo
- Done: <result> (<how verified, or "not verified">)
- Running: <terminal address or agent id>, <role, what it may write>
LINK
```

A few lines are enough; drop the lines that do not apply.

- Always pass `--next`. It and the title (the text's first `# ` line) show in every list: plain
  sentences, no ids or paths. Exact paths, commands, ids and errors go in the body.
- Write what changed since the parent link and whatever is still open. A decision appears once,
  with its reason.

## Branches

Branch only for a different hypothesis (a competing design, a risky spike, a delegate's research
track); continuations and handoffs stay on the current branch. `fork work spike` prints the parent,
and the first save names it: `save work --branch spike --parent <file> --next "…"`. That link says
why the branch exists and what should come back. Whoever works the branch passes `--branch spike` on every
`context`, `load` and `save`, or they read and append to `main`; everyone else stays on theirs. When the branch is accepted or
dropped, save an outcome link on `main` (no `--branch`).

## Handing work to another agent

Put the `context` output in the delegate's task, or the chain's name, its branch when not `main`,
and the exact command (`context work --branch spike`). Handing your own work over, name the branch
to continue the same way, even when it is `main`. When its report changes a decision, exposes a risk or creates follow-up work,
save a link: who reported, what you checked yourself, what changed.
