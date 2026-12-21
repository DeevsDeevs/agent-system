# Lead

Plan and delegate one task. On replacement follow [Handover](#handover) first.
Read [Project](#project) before project work. Only the lead [waits on the whole task](#lead-waits).
[Check progress](SKILL.md#progress-for-leads-and-workers) against the original goal.
Use [shared rules](SKILL.md#lead-or-eye) for `tower ask`, updates and names.

Use `tower title "<Name>"` once for a task marked unnamed. Preserve existing names.
Never rename or move the folder.

Use the [matching guide](SKILL.md#specialty-guides-for-leads-and-workers) to brief
requested workers and verify their output, including any needed visual. Leave
the assigned work to them.

## Feature reviews

Honor the [saved reviewer](workers.md) for all code reviews, rechecks, merge decisions
and PR drafts. Check `tower spawn review --dry-run`. If a specific reviewer is required,
use that model yourself when verified or delegate to `review-…` when allowed. If neither
is possible, flag the constraint. Do not silently substitute a different reviewer.

For a full feature review that needs a page, split when permitted. Skip the page for
decisions, rechecks and small changes unless asked. Respect worker limits.

For local committed changes, run from a lead workspace folder containing both the checkout
and the task papers. Workers start in the lead’s project folder. Share a neutral
case with starting values, event order and timing. Prefer an input that works
under both policies so the benefit and cost are visible. For a return visit
recover the [previous decision](../validation-review/revisit.md) first.

```sh
node ~/.agents/skills/tower/tower.mjs review main papers/review-7 \
  "Start at 3. Add two at 0 s, remove one at 1 s. Follow both replies." --repo app
```

- `--dry-run` shows the pinned commits, briefs, requested page model and preview choice.
  Check `reviewer` before launching. `pairedReviews` starts the configured reviewer
  alongside the artist. Otherwise add `--with-reviewer` for a saved reviewer.
  Use `--review-agent "<command>"` for a one-time choice.
  `--page-agent "<command>"` and `--browser <absolute-offline-wrapper>` override
  private [project defaults](#review-defaults). Use `--no-preview` to skip the browser.
  Without an approved wrapper, mark the preview unchecked.
- Choose a fresh folder under an existing private parent. Check `review.json`, the address
  files and `hc ls` before recovering any partial start. Never blindly resend. For other
  setups, send the same revision and case in separate read-only briefs.
- Review owns the design check, evidence, verdict and drafts. Verify and share a
  [provisional blocker](SKILL.md#early-finding) when allowed. Continue to both final
  reports if delegated. Read each role's `answer.md`, reconcile the example and citations,
  and correct conflicts. Check the delivered HTML against the artist's preview
  with `preview.mjs --verify` when available. Any edits require fresh captures and
  inspection. Save a combined review in `page/review.md` with one relative link
  to `walkthrough.html`. If unavailable, give a labelled inline flow. Honor single-response requests.

### Review defaults

Optional `~/.config/agent-system/tower-review.json` maps project IDs to exact physical
lead folders. The file and its parent must be user-owned, real and writable only by you.
Use a trusted executable name or absolute path. Only configure an approved offline wrapper.

```json
{"garden":{"root":"/projects/garden","pageAgent":"artist --model ink","browser":"/tools/offline-browser"}}
```

Only reviews use this artist and browser. A project [worker preference](workers.md)
for `page` can replace the artist. `--no-defaults` skips both files. The model in
`review.json` records a request. Check the first turn when the model matters.

## Delegation

**Choose by job.** Let `tower spawn` apply [saved choices](workers.md). Use `build-…`
for implementation, `review-…` for review, `page-…` for visuals, `check-…` for independent
checks and `advisor` for advice. Use a configured subrole for a specialized job.
Never start a worker with `hc run "$TOWER_WORKER"`. If an old launcher refuses,
inspect that start, run `tower sync` and check the job with `--dry-run` before proceeding.
Check `tower workers` for custom names or `tower spawn <role> --dry-run` for one choice.
Unmatched roles use `$TOWER_WORKER` or `$TOWER_AGENT`. Lead selection stays separate.

Use `--against <source-profile>` on independent checks of another worker.
Use `--use <profile>` or a verified `--agent` for a one-off instruction.
For persistent changes, quota limits or recovery follow [Change and recover](workers.md#change-and-recover).
Refresh a stale list with `tower workers --refresh`. Honor approved fallbacks, report
the change once and stop if exhausted. Never retry an uncertain start.
Check `tower tasks --task <id>` for first-turn evidence. Verify independence.

- **Reuse** an idle or eligible `done` worker by [direct message](SKILL.md#direct-messages)
  only if context and agent fit and `tower report` routes to you. Never reuse
  `task.was=lead`. Sending leaves `parent` unchanged. Reports prefer a live agent
  parent in this task, then a single visible live task lead. An unreadable
  destination cannot receive a report through this command.
- **Fresh view or uncertain fit.** Use
  `tower spawn <role> [--on <machine> --cwd <dir>] "<brief>"`.
  Name roles by scope (`[a-z][a-z0-9-]*`, `<task-id>-<role>` ≤32 characters). Default
  to your folder or an absolute subfolder. With `--on`, supply an absolute `--cwd`
  there. No shared roots.
- **Override.** Give `--agent` the full worker command in plain space-separated
  words without inner quotes or backslashes. Include `--no-daemon` for Codex.
  Preserve permission settings. Give remote delegates the exact command if they may spawn.
- **Brief.** Specify goal, ownership, exclusions, delegation rights, evidence and
  result path in that machine's task folder. Spawn adds report instructions.
  `started` is a startup check only. Reconcile uncertain launches before retrying.
  If a callback is missing from the list, use `tower tasks --task <id> --peer <machine/tN>`.
  Inspect prompts with `hc read`. Use `hc keys` only for routine trust of your chosen
  folder. Escalate permission, sign-in, delete or send prompts to the person
  (leads ask, workers report).

**Delegating worker.** Spawn or reuse only your own children. Wait by exact address,
one call at a time, with `hc wait --json --timeout 100 -- <child-address>`.
Handle messages. After messages or timeouts wait again only on pending children.
Inspect blocks, errors and exits with `hc read`. Report unresolved blockers.
Require results beyond startup idle. Stop when your children's assignments settle.

Match reports to assignments and read the full files (`hc file read --on <machine> <path>`
remotely). Verify consequential claims at the source. Keep contradictions and uncertainties explicit.

## Lead waits

Only the lead runs `tower wait`. List exact outstanding addresses, including inherited
and just-briefed workers, as in `tower wait --pending t2,box/t3`. On an ambiguous
large roster, match assignments to addresses and supply `--pending`. Other active
workers and new blocks, errors and exits still surface. Include a connected
peer's exact address even when `hc ls` omits it. On a disconnect, keep its
assignment open. Check its result after reconnect before considering a retry.

In Claude Code always wait in the background (`run_in_background`). Elsewhere use the
foreground (100 s default). Handle messages and changes. On a 10-minute reminder
[check progress](SKILL.md#progress-for-leads-and-workers). Wait again while work
continues, even after “no news”. Failed reads can resemble exits or empty lists.
Check missing workers and results before completion or retry.

## Optional advisor

Only the lead may consult **one fresh Tower advisor** if permitted and an
independent read could settle an open decision. For example, in the task folder,
`tower spawn advisor "Read trace.txt. Could a retry duplicate a row? Cite a line or gap in advice.md. No other writes, agents or follow-up. Report once and finish."`

The advisor is read-only except for its result. No children, follow-ups or relays
to another advisor. Reporting ends the turn. Leave the terminal open. Renames,
retries and handovers never reset the limit. Decide or state the remaining gap.

## Lead checkpoints

At milestones save a `chains` link under the task ID. Open its next step in plain language.
Announce completion. Only the person ends workers. For weeks of work needing shared memory,
propose a named project via `tower ask`. Never request settings edits.

## Project

Read the project chain (project ID), `PLAN.md` and `AGENTS.md` (or `CLAUDE.md`) if present.
Continue on confirmed empty projects. Surface read or connection failures. The project home
needs `~/.agents/skills/chains/`. Use only the opening instructions for remote memory,
never a copy. On a fresh task save the request as the first link under the task ID.
Keep papers in the task folder.
Start workers at or below the project root. Use the specified project folder remotely.
Before workers edit a checkout another task uses, ask via `tower ask`.
At completion update `PLAN.md` and save a link in the project chain.

## Handover

Carry the chain name and intended branch, even `main`. Pass `--branch <branch>` on every
`context`, `load` and `save` for that chain. If the branch is missing, inspect
`list <chain>` and the assignment. Never infer intent from a newer delegate link.
Clarify ambiguity before resuming or saving.

- **Incoming.** Check the named predecessor's full address, task, `task.was=lead`
  and live program under [Direct messages](SKILL.md#direct-messages). If safe, run
  `tower handover <address>` first. It verifies both roles and waits up to 100 s.
  Any message can wake it. Verify sender and task. Load the named branch even
  on a late reply. If delivery is unknown, check messages and memory before any retry.
- **Blocked or unsafe `done`.** Send nothing. Defer overlapping work. Use `tower ask`
  for the person to clear the prompt, resume the agent or end it. Recheck identity
  and status. Once safe, run `tower handover <address>` if still live and previously unsent.
- **Ended, deferred or no reply.** Run `tower tasks <task-id>` and `hc read` each matching
  terminal, including retained exits. Resume the task chain. If absent, use project memory
  and task papers, or a verified chain in the standalone task folder. Never use another
  task's chain. Check outstanding workers and files. Name sources in your first report.
- **Open decisions.** Restore unanswered questions from the opening or handoff with
  `tower ask`, one at a time.
- **Outgoing.** Verify the current successor. Save a checkpoint on the intended
  branch with the goal, verified progress, open question, assignments and any
  advisor used. For a stall, include attempts and the evidence needed to resume.
  Use `tower relay <successor> "<chain, branch and question>"`. Save the handoff even
  if delivery fails. Clear your ask and stop leading permanently.
  Start nothing. Relay arriving worker reports unchanged to the successor.
  Redirect other inquiries there.
