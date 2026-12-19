---
name: explain
description: "Explain code, architecture or a change, brief a PR, design an API or materially change a caller contract, draw a diagram, or revise a visual from feedback. Use for 'how does this work?', 'walk me through it' and feature review pages. Ordinary API usage needs no design pass. Use diagnose for a bug and validation-review for judging a change."
---

# Explain

The answer first, then how it works, shown on one real case with its real values. Figure before text. Show what you read and mark the rest as a guess.

**Designing or changing a contract?** Start with [a caller and a competing
option](contract.md) before choosing an interface or write policy. A design
question stops at the proposal. When implementing, use that check privately
and continue the requested work. No extra report or page.

Explanation alone permits reading and delivering the requested answer. Tests,
edits to the project, posts and delegation need their own authority.
For a marked figure, revised page or choice between visual options use
[private feedback](feedback.md). Report only what changed and the remaining
checks that matter to the decision. Skip file inventories and style nits.

For a merge, ship or hold decision alone, even with reasons, skip the walkthrough and page.

| Asked for | Give |
| --- | --- |
| What a paragraph answers | The paragraph, with file and line |
| "Orient me", "where does this fit", unfamiliar code before a change | A map: [orient.md](orient.md) |
| A flow, sequence or states, inline | Mermaid in Markdown; in a plain terminal, a table or an arrow line |
| A small, local change | A brief in the reply. A changed variable alone does not call for a page |
| A material feature or one that crosses layers, even in a short diff; an architecture; anything to share or print | The standard page: [visual.md](visual.md) |
| A page the standard one cannot show | By hand: [page.md](page.md) |

## How

1. Name the one question the reader should be able to answer. One per figure.
2. Trace only the path that answers it: the request or event, each owner, the data handed on, the result. Source beats docs.
3. Carry one actual case through every figure. For a change compare old and new on that input. Show why the author chose it and what it costs, if known.
4. Tie each claim to a file and line.

## Review walkthrough

Match the revision, starting values, event order and timing. For a quantity that
changes, lead with [bars on one scale](visual.md#for-a-review). Trace the case
through owners and state. Show only choices that affect the outcome.
Keep the title neutral and leave critique to the reviewer. Hand back the
link, case, final preview folder, checks and material gaps. Verify claims
about local files against the actual directory.

Start with [the example](example-review.json) and [field limits](visual.md). Inspect the
implementation only for failures, custom pages or trust checks. Use project-relative
`path:line` or `path:start-end` in `sources[].at`. Put notes in `says`. Number each file
from 1. When installed together, run
`node /path/to/validation-review/check.mjs ./project ./spec.json` with actual paths
before rendering. Check meaning, base revisions and unsupported references manually.

## The standard page

```sh
SKILL=/absolute/path/to/skills/explain
node "$SKILL/visual.mjs" "/private/dir/new.html" < "/private/dir/spec.json"
```

The spec is a few lines of JSON; start from [example.json](example.json). Write the page where the user said, otherwise outside the repository's tracked files. Hand over a path or private link the reader can open; never publish it. The reply then stays short: the answer, the path and whether the page was checked. Do not retell the page.

**Check the delivered copy.** With approved offline `$CHROME_BIN`, add a
[new preview folder](visual.md#look-at-it). Inspect both PNG crops and every PDF
page. Run `node "$SKILL/preview.mjs" --verify delivered.html shots` on the
actual handoff. After edits render afresh and reopen all three. Report only
what you inspected on the final version, or say it was unchecked.

For a material feature use `"mode": "review"`. If inline was requested or no page is possible,
draw the flow in the reply. Keep safe local changes short.

## Mermaid

Plain-word IDs, labels in brackets: `Queue[upload queue]`. Past about nine nodes, split by view.

## A change

Ask which change is meant only if it is unclear; then look where it lives.

```sh
git status --short                  # local work: also read the new, untracked files it lists
git diff --staged; git diff
BASE=origin/main                    # committed work, when no diff or range was given: the branch it merges into
git log --oneline "$BASE"..HEAD
git diff --stat "$BASE"...HEAD
```

Respect the supplied range. Separate unrelated commits or flag uncertain scope
first. A **PR brief** fits on one screen. Open with the user-visible change,
link the real PR or name the local range and show the choice at stake. Trace
the decisive path through the owners. For a large diff use `git diff --numstat`
on the same revisions to distinguish product code from tests, docs and generated
files. Treat binary sizes as unknown. Finish with what supports the claim,
what could go wrong and what remains unchecked.
