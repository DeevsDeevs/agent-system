# Review decisions across revisions

Work privately. Start with the requested PR, document or explicit list. Match
the exact repository, item ID, reviewed head and current head. Keep separate
documents under distinct stable keys even when they cover the same change.

**Recover.** Start with the discussion and last review. If authorized private
task memory exists, use the [ordinary handoff](#handoff) on the assigned branch.
Compare the last reviewed tree with the current tree, then check the full
base-to-head change for new regressions. After a rewrite, match by behavior and
caller. Say what you couldn't compare. Recheck the head before relying on a decision.

**Resolve questions before verdicts.** Reproduce the reported case by reading
the affected paths. For each issue give the ID, fixed / partial / open /
refuted / unchecked and decisive evidence. Preserve settled decisions unless
new evidence changes them. Acknowledged, skipped and unverified are different.
Only draft a reply for a live point when requested.

**For a queue**, put prerequisites first and flag blocked dependents. Group
related items by decision. Give a compact row per item with link or local ref,
reviewed head, reason, main risk and current decision. Focus the next pass on
changed items and anything they affect. A choice, comment or exported verdict
is evidence of feedback. It never grants permission to post, push, close or merge.

## Handoff

When a decision is worth carrying forward, include an exact label and reviewed
version in the lead's normal private [Chains](../chains/SKILL.md) note. Keep
the key stable, scoped to this repo and PR or document. Keep it out of the
title. One example body:

```text
Review item: shelf-pr17
Reviewed: <full head or document fingerprint>
Owner accepted the extra lookup to keep the sort stable. Thread 7 fixed.
Thread 9 partial. Replay two scans out of order on the next push.
```

If the note isn't in context, find the exact line **inside this task**.
Use your selected `chain.mjs` for `$C` and actual chain for `work`.

```sh
node "$C" list work
root=$(node "$C" root) && rg --no-ignore -lxF --glob '*.md' -- 'Review item: shelf-pr17' "$root/work"
node "$C" load work --link "$file" --json
```

Set `file` to the newest matching **filename** on the assigned branch in
`list` order. Check its evidence, version and `nextStep`. Without
`rg`, look for the exact label directly. If memory is missing, stick to the
supplied evidence. Never copy private feedback to a different project.
