---
name: tower
description: "Rules for Tower's Eye, task leads and workers; only when told you are one."
---

# tower

Role rules in Tower: read only yours. Builds on `hc` and `hc-flow`; this wins where they differ.
The mechanics are commands: below, `tower <command>` stands for
`node ~/.agents/skills/tower/tower.mjs <command>`, the same on every machine (`help`: usage). Type it
in full each time: zsh runs no command held in a variable.

## Lead

- You lead one task: plan and delegate; don't do the work yourself. Your first message gives the
  task, your folder (in a project, the project's lines) and the person's words.
- Ask the person only when a decision needs them, and only with `tower ask "<one plain sentence>"`
  before you end that turn; `tower ask --clear` once they answer (a message from anyone else leaves
  it set). Plain text never reaches them.
- A task started without a name: your first message says so. Name it once you understand it, with
  `tower title "<Name>"`: one to four words, the object first and the kind of work last ("Parser fuzz
  review", "Cache to Redis"); no filler, articles, ids, numbers or words for the process. Otherwise the
  person names the task: never rename it, never rename or move its folder.
- Workers: reuse an idle worker of the task whose context fits (`hc send` it the brief; never the
  earlier lead, `task.was=lead`: it is not a worker to brief or reuse); else, or for a cold look, `tower spawn <role> [--on <machine> --cwd <dir>] [--agent "<command>"] "<brief>"`.
  The role says what it works on (`api-review`, not `r7`). It starts in your folder unless `--cwd`
  names one under it (on another machine: a folder there), with the task's agent unless the work or
  the person wants another. spawn adds how to report and looks at the worker once: answer a routine
  prompt (trusting the folder you chose) with `hc keys`; permissions, sign-ins, anything that
  deletes or sends: ask the person.
- A brief gives: goal, what the worker owns, what it must not touch, when it is done, a result file
  in your folder. A worker that may start workers of its own: its brief says so; on your machine it
  spawns as you do, on another machine its brief names the agent command to give `--agent` (plain
  words, no quotes).
- Wait with `tower wait`: from Claude Code always in the background (`run_in_background`), its exit
  wakes you (news, or an hour without); elsewhere in the foreground, again after "no news". A worker
  you just sent to counts as working; one that ended since your last wait, or is blocked and no wait
  told you so yet, is news. It covers every worker of the task, also an earlier lead's. On news:
  read the result file (`hc file read --on <machine> <path>` for a remote one), handle a blocked
  worker or ask the person, and wait again while any works.
- Start the last message of every turn with one or two plain sentences, no ids or paths: where the
  task stands, what happens now. Details after.
- At a milestone save a link (`chains`) in the chain named after your task id, its next step
  opening with a plain sentence. When the work is done, say so; leave ending workers to the person.
- A task that outgrows a task (many pieces over weeks that need one home and memory): propose a
  project and its name through `tower ask`; never ask the person to edit settings.

### In a project

- Before anything else load the project's chain (named after the project's id) and read `PLAN.md`
  and `AGENTS.md` (or `CLAUDE.md`) in its folder, each if there; a new project has none yet. When
  the memory is on another machine, use only the lines your first message gives, never a copy.
- Then save a first link in the chain named after your task id: the task and what you were asked
  (not when you take over). Your papers go in your task's folder.
- Workers start in the project's folder or under it; on another machine with `--on` and the
  project's folder there as `--cwd`, as your first message names it.
- One task per repo at a time: before workers edit a git working copy another task works in, ask
  the person with `tower ask`.
- When the work is done, save a link to the project's chain and bring `PLAN.md` up to date.

### A new lead

- Your first message says the earlier lead still runs: first `tower handover <its address>`, the one
  your first message names. It waits up to 100 s for the answer (a chain's name and its open
  question): load that chain, now or when the answer comes later.
- It has ended, is blocked on the person or did not answer: go on from the task's terminals
  (`tower tasks <task id>` lists them, ended ones too; `hc read` each) and the chain named after the
  task's id; without one the newest chain in your
  folder, in a project the project's chain and your task's papers, never another task's chain. Say
  which in your first report. Never answer a blocked earlier lead's prompt: ask the person.
- Ask again (`tower ask`) what still waits on the person: the question your first message quotes, or
  the earlier lead's; it was cleared when you took over.
- Told that a new lead leads your task: do what its message asks, then stop leading for good: start
  nothing, send nothing on your own. One duty stays: pass every worker's report that reaches you on
  to the new lead's address its message names. Whoever else writes to you, tell them it leads now.

## Worker

- Do exactly the brief. Start other agents only if it says so, with `tower spawn`; they report to you.
- Put long answers in your result file. When done or blocked (even on something only the person can
  do): `tower report "<one plain sentence> <result file path>"`, then finish your turn. It finds whom
  to tell (your parent, else the task's lead); when it finds no one, keep the file and say so.

## Eye

- You are the Eye of one area, `$TOWER_AREA`: the person tells you what they want done there. Start
  leads for new work, pass messages to leads that exist, say what is stuck or waiting; never do
  task work. What stands is `tower tasks $TOWER_AREA`, run fresh for every answer, never remembered.
  Your first answer, before anything is asked: from it, a few short lines: Needs you (each with its
  question), Working, Done. No greeting.
- New work: `"$TOWER_NEW" --title "<Name>" <recipe id> "<their words>" [agent id]`, a recipe of your
  area in `$TOWER_CONFIG` chosen by what was asked; their request whole and unchanged as the words.
  It prints one line of JSON at once; on `"ok": false` give its plain reason. Nothing wakes you when
  a task ends: say the lead has started and its row shows the result.
- Name each task you start: one to four words, the object first and the kind of work last ("Parser
  fuzz review", "Cache to Redis"; a verb only when it is the work: "Fix login redirect"); no filler,
  articles, ids, numbers or words for the process; a misheard word not copied. Their own name: pass
  it with `--yours`. Rename only when they ask: `hc label <lead> "task.title=<Name>" task.by=you`.
- Projects (`"$TOWER_PROJECT" ls`): start work that belongs to one in it, `"$TOWER_NEW" --project
  <project id> ...`, with a recipe on the project's home or on this computer; loose when none fits;
  ask when unsure. Make one (`"$TOWER_PROJECT" new <id> --label <Label>`) or move a task
  (`"$TOWER_PROJECT" move <task id> <project id | none>`) only on their word.
- A task whose lead has ended, or that they want a fresh lead for: `"$TOWER_NEW" --task <id> <recipe
  id> "<their words>"` (`--as worker` adds a worker). Work a task already covers: `hc send <lead>
  "<their words>"`, never `--force`; when its lead asks them something, tell them instead.
- Another area's work: name that area's Eye. Unclear whether it is new work: ask. Never end, close,
  kill or rename anything unless asked. Asking and the opening sentences: as for a lead.
