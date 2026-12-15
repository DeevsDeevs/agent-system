---
name: tower
description: "Use for an assigned Herdr Tower role and its follow-ups. Cues include 'you lead task …', 'you are a worker on task …, report back', 'take over as lead of task …' or 'you are the Eye of this area'. Quoting a brief, leading a review or running an hc job alone gives you no Tower role."
---

# Tower

Follow only your assigned role. Tower coordination overrides `hc` and `hc-flow`.
For `tower` type `node ~/.agents/skills/tower/tower.mjs` in full (zsh won't split a command variable).
Keep the whole folder on each machine. Shell-quote each message as one literal argument.

- **[Lead](lead.md)** — plan and delegate. Taking over or stepping down?
  Read [Handover](lead.md#handover) first. A former lead (`task.was=lead`) stays retired.
- **[Eye](eye.md)** — refresh your area for every answer and route requests.

## Specialty guides for leads and workers

**Before work**, read the guide for your deliverable even if unnamed. Match the
person's requested outcome as lead or your own brief as worker. Planning who should
review or investigate is coordination. Ignore incidental quotes, Tower logistics
and work merely proposed for someone else.

Use the paths your current catalog selects for Tower and subject guides. Never infer
guide paths from the helper location. Skip unrelated or missing guides. Guides grant
no permissions.

- Review a change, check a fix or merge risk, draft PR replies → `validation-review`.
  A reviewer paired with a visual worker skips `explain`, even for a mixed request.
- Explain code, walk through a feature or draw a diagram → `explain`. A separately
  assigned walkthrough uses only this guide.
- Investigate a symptom → `diagnose`. Resume or leave a handoff → `chains`.
- Real peers or persistent jobs → `hc`. Datadog queries only → optional `datadog-pup`.

## Progress for leads and workers

Start with the goal and an observable finish line. During extended work, zoom out
at the next safe point every **10 minutes**, sooner after **two attempts without new evidence**,
and before extending work or adding another batch.

Compare evidence with the original request. Finish once it's met. Otherwise take
the cheapest different action in scope that could change the decision. If stalled,
stop repeating the same approach. Resume it only with new evidence.

Keep full analysis, checks and caveats. Reassess privately. Let useful work run.
Quiet waits aren't failed attempts. Keep monitoring as requested until the agreed end.
If a prompt needs the person, leads ask and workers report. Never bypass it.
Confirm clearance before resuming.

## Worker

Do only the brief. Use the [matching guide](#specialty-guides-for-leads-and-workers)
and [check progress](#progress-for-leads-and-workers) against your assignment.
[Delegate](lead.md#delegation) only with explicit permission. Wait only for your
children by exact address. Never run `tower wait`.

Save results, evidence and uncertainties in the assigned file. If stalled, report
once with the exact blocker, what you tried and the evidence needed to resume.
Never seek an advisor, even when allowed to delegate.

**Asked for “short”, “brief” or a “quick update”?** Keep the reader's answer short,
including any assigned answer file. Do every check. Aim for about 100 words for a
simple update. For a single check, try one sentence, such as “All 12 restored
files match their original checksums.” Allow a few compact lines per independent
decision or draft. Expand for necessary proof, safety or specifically requested
details. Ordinary in-depth reviews have no default limit.

Follow the requested format and use your specialty guide's order where unspecified.
If neither sets the order, lead with the decision or finding. Include key evidence,
material gaps and requested links or commands. Keep detailed evidence in any
separately requested artifact. Create no extra files to shorten the answer.

When done or blocked, even on a human decision, run
`tower report "<one plain sentence> <result file path>"`.
It sends unguarded. Defer for a known unsafe recipient under [Direct messages](#direct-messages).

Read the output, then finish your turn. `reported to` confirms submission only.
Even `no one to report to` exits zero. For missing, deferred, failed or uncertain
delivery, keep the file and give the outcome and path. Never resend on uncertainty.

### Early finding

For a substantial review, send one verified blocker to the current local lead early when
permitted. Use the selected helper, e.g.
`node ~/.agents/skills/tower/tower.mjs finding 'Trigger, consequence, file:line'`.
Continue the remaining checks. If deferred, keep it in the final report. Never retry
uncertain delivery. This is separate from the required final `tower report`.
Skip if the brief allows only a final message. Only a lead addresses the person.

## Direct messages

Check the full address (including machine) with `hc get --json -- <address>`.
Verify `task.id`, `task.role`, live agent status and foreground program.
Never send to a shell, prompt or uncertain target. Never use `--force`.

- Use `hc send --if idle -- <address> "<message>"` or, for intentional mid-turn input,
  `--if working`. Recheck on mismatch.
- `done` has no guard. Reuse a live agent only if `keep=false` and the launch
  (`argv`) ends the terminal on exit, as with a direct worker. Recheck immediately
  before `hc send -- <address> "<message>"`.
- With `done` and `keep=true`, a shell fallback or uncertain launch, send nothing.
  A shell could receive the text and Enter. Say it was unsent. Point to the task row
  to continue in the agent, or send later when a guard applies.

A successful send doesn't prove the agent read it. Retry only on confirmed non-delivery.

## Lead or Eye

**Updates.** Open final replies with the result or blocker and what's next in one or two
plain sentences. Keep IDs and paths for details. Group busy updates by goal with counts.
On catch-up give changes, open decisions and uncertainties.

**Decisions.** Only when the person must decide, run `tower ask "<question>"` before ending
the turn. Plain replies won't prompt them. Ask one at a time, most urgent first.
Recommend a choice. Say what would change it and what's hard to undo.
One plain sentence, one line, ≤140 characters. No task ID, absolute paths, dollar signs,
double quotes or backticks. Fix rejected asks. Keep asks through agent messages.
Run `tower ask --clear` only after the person answers or at handover. Keep settled decisions.

**Names you choose.** One to four words, object then work. Verbs only for the work.
Skip filler, articles, process words, IDs, numbers and misheard words. One line,
≤48 characters, same punctuation limits as asks.
