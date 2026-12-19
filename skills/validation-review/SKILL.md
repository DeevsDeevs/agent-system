---
name: validation-review
description: "Evaluate a PR, feature, branch, diff or review queue. Use for code review, second pushes, rechecking fixes, drafting comments or replies, assessing feedback, validation and ship decisions such as 'safe to merge?'."
---

# Validation review

Review permits inspection and private reporting only. Tests, edits, delegation, posting, thread
resolution, approval, merge and release need separate authorization. Respect scope, time, command
and worker limits.

**Citations.** For reviews, decisions and visuals, number each file from 1 with
`awk '{print FILENAME ":" FNR, $0}' ./a.ts ./b.ts ./c.ts`. For older revisions or
without `awk`, use a numbered file view. Before reporting, verify each cited line
supports the claim in that exact revision. Omit unverified line numbers.

## Choose the answer before opening `explain`

- **Decision only.** “Safe to merge?” and “Should we ship or hold, and why?” ask
  for a call. Reasons, risks and citations fit that request even when a feature
  crosses layers. Skip `explain`, walkthroughs, pages and drafts.
  Lead with ship, ship with follow-ups or hold. Usually one verified fact and its
  consequence suffice. Hold for unmet requirements, missing required evidence or
  material regressions. Keep conditions, uncertainty and residual risks that affect
  the call, plus any requested details. Stop after the call and evidence.

  “Ship. `label.ts:12` prints the original text, so `007` keeps both leading zeros.”

- **Full or mixed request.** Follow the full review format below when requested,
  even alongside a decision. For other combinations, include each requested part.

## A feature review

**Teach the choice first.** On a material change show one ordinary caller
that succeeds both ways. Compare the old and new results on that same input,
what the user gains and the cost the author accepts. Cite the rationale or
mark it inferred. A new success, a regression or a fix cost alone misses the
tradeoff. If no comparable case exists, say so. Use the relevant
[contract questions](../explain/contract.md) for a deeper boundary review.

**Start together.** For a material or cross-layer feature, use authorized parallel work
when it saves time. [Tower leads](../tower/lead.md#feature-reviews) use `tower review` for
local commits. Start the private walkthrough while reviewing. Share the revision, starting
values, event order and timing. Give separate outputs and read-only project access. A paired reviewer
skips `explain`, completes every check and delivers the text without waiting for the page.
Keep the full trace in the diagram. In the answer give the intended change, the decisive
counterexample or guard and the decision. Include the evidence, caveats and drafts below.
Skip duplicate tables and recaps unless requested.

**Early finding.** If substantial work remains, share one blocker after checking intent
and guards. Give trigger, consequence and verified `file:line`. Mark it provisional and
keep reviewing. Tower workers use [finding](../tower/SKILL.md#early-finding) when allowed.
Honor single-response requests. Never send a preliminary all-clear.

### Final review

Open the reply and page with the intended before/after. Keep titles neutral. Give the
verdict only after **Design check**. Here is a complete fictional example.

```md
## Brush opacity

Brushes used to save fractions. For the same opaque stroke the slider now
saves 100 instead of 1 (`slider.ts:18`). That matches the printed scale
but drops sub-percent settings. [Follow one stroke to the canvas](stroke.html)

**Design check.** The canvas still expects a fraction. For a half-opacity stroke,
`Math.min(1, 50)` gives 1 at `paint.ts:31`. The stroke stays opaque.

**Hold for the conversion.** I reviewed `main..opacity` by inspection. Rendering is untested.

## Inline drafts

`paint.ts:31`

> At 50% the stroke is still fully opaque. Can we divide by 100 before clamping?
```

**Walkthrough.** Even on a short diff, a material or cross-layer feature gets one
[review page](../explain/SKILL.md). Solo, make it after any early finding. The lead
reconciles the revision, example, state transitions and citations before linking it once.
For inline requests, a failed handoff or unavailable tools, give a labelled flow and state
missing checks. Explanation alone stops at the walkthrough.

**Finish once.** For saved reviews check file and line bounds with
`node /path/to/validation-review/check.mjs ./project ./answer.md` using real paths.
Check meaning, diff, base revisions and unsupported references manually. Keep sound
citations. Revise for errors, missing evidence or requested style. Avoid repeating a
trace the page already shows.

## Narrower requests take precedence

- **Recheck or queue.** [Recover prior decisions](revisit.md) for the right
  item before comparing revisions. Give one status and evidence per issue,
  flag new regressions and draft follow-ups only when asked.
- **Draft only.** Check the premise and return just the requested wording.
- **Incoming feedback.** Verify each claim. Draft a proposal, clarification or reasoned disagreement
  per open thread.
- **Validation.** Use [bounded checks](validation.md). Report evidence against requirements.

**Safe local edit or focused question.** Here is the whole answer.

Searching for `tea` still finds `Tea` because `search.ts:9` lowercases both strings.

Stop there. Skip headings, inventories and next steps. Expand for a real risk with evidence, location and draft.

## What earns a finding

Pin the supplied diff or base and head. Isolate unrelated commits. Read intent, discussion,
callers and tests. Check fixture assumptions against host behavior. Skip duplicate and resolved points.

In **Design check**, separately challenge the design with a counterexample or guard and consequence.
Can copies diverge from authoritative state mid-update? Consider relevant callers,
schema constraints, transactions, replay, lifetime, migration, scale, late responses or offline recovery.

Try to refute claims against guards, tests and intent. Distinguish new, newly exposed and
pre-existing behavior. Separate conditional risks from reproduced failures. A counterexample
that proves a defect is the finding. Give proof once with revision, file:line, trigger and each
consequence. Order by impact. State checks run and material gaps. Zero findings is valid.

For recurring reviews, [carry the decision forward](revisit.md) in authorized private task memory.

## Drafts

End actionable reviews with separate **Inline drafts**. Verify each new issue's changed `file:line`
in the full PR diff. For replies use the open thread's ID or topic. Keep broader concerns in the
summary. Quote only paste-ready text. Give one trigger and consequence per comment, with a
small fix or genuine question if useful. Leave extended proof in the review. Omit severity,
process notes and empty sections.

For drafts, rechecks and replies, match only confirmed user comments from this project. Otherwise
write plainly. Use project guidance or the optional untracked `~/.config/agent-system/review-style.md`.
Never transfer examples or read unrelated private material.
