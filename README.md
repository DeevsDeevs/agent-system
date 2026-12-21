# agent-system

Seven shared skills for Claude Code, Codex, pi and Antigravity CLI.

| Skill | What it does |
|---|---|
| [chains](skills/chains/SKILL.md) | Save decisions, evidence and next steps in `.chains/` across sessions. |
| [hc](skills/hc/SKILL.md) | Run persistent or remote jobs, parallel shell commands or one agent in [herdr-core](https://herdr.dev). |
| [hc-flow](skills/hc-flow/SKILL.md) | Coordinate several agents outside Tower. Use manual delivery with guarded sends by default. |
| [tower](skills/tower/SKILL.md) | Follow an assigned Eye, lead or worker role in Herdr’s Tower mod. |
| [diagnose](skills/diagnose/SKILL.md) | Trace a failure, slowdown or regression. Preview a large local log with `peek.mjs`. |
| [explain](skills/explain/SKILL.md) | Map unfamiliar code or walk through one case with a diagram or offline page. |
| [validation-review](skills/validation-review/SKILL.md) | Explain a change, challenge the design, verify findings and draft comments. Recheck fixes or assess release readiness on request. |

**Legacy [`flow.mjs`](skills/hc-flow/flow.md).** A late permission prompt can appear
between the runner’s readiness check and its unguarded send. Cleanup after a failed
send or timeout can terminate a worker still waiting for a decision.

## Install

For a pilot, copy complete folders from this checkout into a project skill root.
For the published version, keep only the agents you use below. Scripts need
Node.js and no extra npm packages.

```sh
npx skills add DeevsDeevs/agent-system -g \
  --agent claude-code codex pi antigravity-cli \
  --skill chains hc hc-flow tower diagnose explain validation-review
```

**Design.** For a contract change, [try the call](skills/explain/contract.md)
on one real input. Compare a working alternative with the new behavior,
then challenge the choice with a failure case. Using a stable API stays simple.

**Reviews.** Use `--skill validation-review explain`. Focused answers stay inline.
When a substantial feature needs a diagram and delegation is authorized, review
the change while a worker builds one private walkthrough. Share the revision,
starting values and event order. Surface a verified blocker early when allowed.
[Tower leads](skills/tower/lead.md#feature-reviews) can use `tower review` for one
shared example on pinned local commits. Optional [project defaults](skills/tower/lead.md#review-defaults)
select the diagram worker and offline preview. Workers can use `tower finding` with
a verified local lead. Keep the final design check, decision and drafts together,
with one link to the checked page.
Without delegation, one reviewer handles both. If files are off limits or a page
is unavailable, draw a labelled inline flow. Comment style follows project guidance
or the optional private, untracked `~/.config/agent-system/review-style.md`.

**Second looks.** [Revisit a review](skills/validation-review/revisit.md)
by item and exact revision. With permission, use the existing private
[chain](skills/validation-review/revisit.md#handoff) for decisions and open
checks. Compare new evidence before carrying anything forward.

**Workers.** [Private preferences](skills/tower/workers.md) let `tower spawn build-api`
select a model by role. `tower workers` previews the choices. Each client’s list
refreshes on use. Ordered choices skip known quota limits. Independent checks can
rotate by recent starts. Opt into paired reviews to start the saved reviewer and
artist together, or add `--with-reviewer` for one review.

**Handoffs.** `tower tasks --area <id>` reads one current snapshot via `hc connect`.
`tower tasks --task <id>` shows the members and recent receipts. `tower send`
and `tower report` record submission separately from the recipient’s `tower ack`.
Labels keep 32 recent sends and 32 acknowledgements, plus the original worker
brief receipt. Leads keep up to 512 acknowledgements for larger teams. Labels
contain no message text or result paths. A disconnected machine can be missing.
A lead can add an incoming worker with `tasks --task <id> --peer <machine/tN>`.
Check before retrying. Update both ends together for receipts.

**Check references.** For saved reviews or review specs, use actual paths with
`node skills/validation-review/check.mjs ../project ../answer.md ../spec.json`.
Each input needs a verified line. It checks project-relative file and line ranges
and simple local Markdown links. Verify revision prefixes, older code, other formats
and the substance of each claim by hand. Keep accurate citations on parser warnings.

**Portable pages.** [`visual.mjs`](skills/explain/visual.md) takes JSON. Try the
[small example](skills/explain/example.json) or this [review example](skills/explain/example-review.json)
with state changes and sources. Choose a new output path.

```sh
node skills/explain/visual.mjs ../review.html < skills/explain/example-review.json
```

In the example, open **Leave feedback** to attach a note to a figure at the
current width. Copy the notes back to the conversation. The
[optional controls](skills/explain/feedback.md) use no server or storage.
Check the item and version with `node skills/explain/feedback.mjs ../review.html`.

For custom layouts, [`page.mjs`](skills/explain/page.md) wraps markup you wrote and
reviewed. Preview only trusted, self-authored pages. `preview.mjs` supplies a fresh
profile. The host must block network access and provide sandboxed Chromium at
`$CHROME_BIN`. Otherwise report the preview as unchecked. A preview captures the
phone, desktop and PDF in parallel with a geometry check. Inspect the final
images and print pages for legibility, overlap and correctness.
Run `node skills/explain/preview.mjs --verify ../review.html ../shots` on
the delivered copy and preview folder to detect stale captures. The recorded
hashes cover the self-contained page, both images and the PDF.

**Tower uses fixed global helper paths** even with a project install. The client
selects the guides separately.

- On each participating machine, install the entire `skills/tower/` folder in
  `~/.agents/skills/tower/`. The command imports its sibling modules.
- Leads need `chains`. On the project’s home machine, `~/.agents/skills/chains/` needs `SKILL.md`, `details.md` and `chain.mjs`.

**Existing sessions.** After a Tower update, run `node ~/.agents/skills/tower/tower.mjs sync`
inside the assigned terminal. It prints the entry and the current role guide.
The `tower.guides=served:<version>` label records what was supplied. It cannot
prove that a model followed the instructions. For an existing lead or Eye, a
deployment can set `tower.guides=pending:<version>` using the 12 hex digits
from `node ~/.agents/skills/tower/refresh.mjs version`. Never type a reminder
into an unattended terminal. A normal Tower delivery carries it separately.

An optional local prompt hook runs `node ~/.agents/skills/tower/refresh.mjs prompt claude`
or `prompt codex` on `UserPromptSubmit`, or `prompt agy` on `PreInvocation`.
It reads only the current terminal through its existing hc socket and checks the
installed guides. The agy adapter checks the invocation number on standard input.
An unavailable core yields no reminder. Review new client hooks before enabling
them. Keep the standard client trust settings.

One client is enough. Codex and pi each use these paths with `-g`. If your client installs
elsewhere, link or copy the full folders to these paths and keep them current.

**Optional [datadog-pup](skills/datadog-pup/SKILL.md).** Draft queries offline.
Live Datadog access through `pup` needs authorization.

```sh
npx skills add DeevsDeevs/agent-system -g \
  --agent claude-code codex pi antigravity-cli --skill datadog-pup
```

### Check copies before a pilot

From this checkout, compare the roots you use. Omit unused paths in this example.

```sh
node check-skills.mjs ../project/.claude/skills ~/.claude/skills ~/.agents/skills
```

The [read-only checker](check-skills.mjs) numbers roots in argument order,
distinguishes folder aliases from separate copies and compares known files byte
for byte. Link whole folders. See `--help` for file link limits and exit codes.

Subsets pass. For Tower, look for `tower` under `match` in the global root on
each machine and `chains` on the project home. To verify selection, try an ordinary
request in a fresh session and check which `SKILL.md` the client read, if shown.

### Migrating an existing install

`explain` replaces `codebase-orientation` and `concept-diagrams`. `npx skills update -g`
checks tracked skills across all global sources. It may offer to remove old names
interactively. It won’t add `explain`.

1. Check sources and agents with `npx skills list -g`. Save local edits and run the shared install.
2. List again to confirm `explain`. Replace both old names in instructions and install scripts.
3. Remove only the retired names from this repo for the same agents.

```sh
npx skills remove -g codebase-orientation concept-diagrams \
  --agent claude-code codex pi antigravity-cli
```

For project installs, run `list`, `add` and `remove` from the project root without `-g`.
Tower still needs the global paths above. Refresh whole folders including scripts,
guides, templates and JSON examples. Check separate personal copies as well.

Existing `datadog-pup` installs stay in place. Earlier plugins remain on the
[`legacy` branch](https://github.com/DeevsDeevs/agent-system/tree/legacy).

## Sources and adaptations

These independently maintained skills draw on [Kit Langton’s collection](https://skills.kitlangton.com/).

| Source | Practice here |
|---|---|
| [catch-up](https://skills.kitlangton.com/skills/catch-up/SKILL.md) | `chains` and `tower` lead with what changed and what’s pending. |
| [decisions](https://skills.kitlangton.com/skills/decisions/SKILL.md) | `tower` recommends a choice and says what would change it. |
| [first-principles](https://skills.kitlangton.com/skills/first-principles/SKILL.md) | `diagnose` locates the rule behind a reported limit. |
| [pr-brief](https://skills.kitlangton.com/skills/pr-brief/SKILL.md) | One user-visible choice, its scope and evidence on a private page or inline. Tower pairs the neutral walkthrough with a separate design check. |
| [api-design](https://skills.kitlangton.com/skills/api-design/SKILL.md) | `explain` starts with actual calls. `validation-review` compares the intended cost and benefit before testing the failure path. |
| [Docket](https://github.com/kitlangton/docket/blob/14dd18fb806b70f74c9c78b260d9c277a7398138/skill/SKILL.md) | Order dependent reviews and keep the owner's decision keyed to the exact revision in `chains`. No automatic merge or posting. |
| [Behold](https://github.com/kitlangton/behold/blob/78e43e47f995b19c306a03b888905f2a7a825e63/server/agent-guide.ts) | Optional figure notes on a versioned offline page. The reader chooses what to share. |
| [simplify](https://skills.kitlangton.com/skills/simplify/SKILL.md) | `validation-review` skips churn and favors fewer concepts without shifting work to callers. A review can find nothing actionable. |
| [swarm](https://skills.kitlangton.com/skills/swarm/SKILL.md) | `hc-flow` and `tower` read full reports and verify key claims. |
| [effect](https://skills.kitlangton.com/skills/effect/SKILL.md) | We borrow only the reference layout. Short entries link to task-specific guides. No Effect requirements apply. |

Workers run in visible hc terminals.
Reviews retain file and line references. Posting comments requires separate approval.

Reviewed 2026-12-14. The eight site `SKILL.md` files matched the SHA-256 digests in
[`skills.json`](https://skills.kitlangton.com/.well-known/skills.json).
The index’s SHA-256 was `1d433b2087d6a2e60ebe36098717fc62548d32c406c3f513c6740c2311ad406a`.

## Test

```sh
node --test test/
```
