---
name: explain
description: "Help someone understand code, a change, a design or an idea: 'help me understand', 'explain this', 'how does this work', 'what does this do', 'walk me through', 'what changed in this PR', 'orient me', 'where does this fit', 'show me the architecture', 'draw, diagram or visualize this'. Gives a short answer, a map of the code, a diagram, or a compact offline visual page of one case through its owners and state. Also the walkthrough page a review links to. Not for finding a bug (diagnose) or judging a change (validation-review)."
---

# Explain

The answer first, then how it works, shown on one real case with its real values. Figure before text. Show what you read and mark the rest as a guess.

Explaining is reading: no tests, edits, posts or agents without their own request. It is not a review either. Say what you did not read or could not tell, and leave judging the design to a review.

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
3. Carry one actual case through every figure. The numbers must agree, and the title states the result.
4. Tie each claim to a file and line.

## Review walkthrough

Match the revision, starting values, event order and timing. For a quantity that
changes, lead with [bars on one scale](visual.md#for-a-review). Trace the case
through owners and state. Show only choices that affect the outcome. Avoid
repeating the chart in prose. Keep the title neutral and leave critique to
the reviewer. Hand back the link, case, checks and material gaps. Verify claims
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

**Check the final page.** When the host sets `$CHROME_BIN` and denies network access, add a [new preview folder](visual.md#look-at-it). Open `390.png` and `1280.png` (fixed-height crops) and inspect every page of `print.pdf`. Fix only concrete issues such as clipped text, overlaps or wrong numbers. After edits, render into a fresh folder and reopen all three. Report only what you inspected on the final version, or say it was unchecked.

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

"My local changes" means the first two lines; an empty range does not mean nothing changed. Given a diff or a range, explain exactly that. Commits from other work: set them aside if they separate cleanly and say so; if not, say that first. A brief gives what changes for people, how much is app code, what to decide and what you did not verify, with the full link.
