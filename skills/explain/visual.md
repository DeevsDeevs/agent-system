# The standard page

One command turns a small JSON spec into the page: one case carried through its owners, the choices, the state before and after, the sources. Same paper look every time, readable on a phone and in print. Every field is plain text: it is escaped and never read as markup, so text copied from code is safe.

```sh
SKILL=/absolute/path/to/skills/explain      # the folder this file is in
node "$SKILL/visual.mjs" "/private/dir/new.html" < "/private/dir/spec.json"
```

Start from [example.json](example.json), the smallest spec, or [example-review.json](example-review.json) for a review. [example-full.json](example-full.json) uses every field. The output must be a new `.html` path; nothing is ever replaced. A wrong field stops the run with its name and writes nothing.

```json
{
  "title": "The badge counts unread threads, not unread messages",
  "kind": "Question",
  "lead": "One thread with five new messages adds one to the badge.",
  "case": "an inbox with 2 threads, 5 and 1 new messages",
  "flow": [
    { "event": "Six messages arrive", "gives": "6 messages" },
    { "owner": "Inbox store", "does": "Groups them by thread", "gives": "2 threads" },
    { "result": "Badge shows 2" }
  ]
}
```

Numbers in brackets are the most characters that fit; one more is refused. Every text is one line.

| Field | Holds |
| --- | --- |
| `title` (90), `lead` (200) | The answer, and one sentence the figure cannot show |
| `kind` (30), `subject` (60), `stamp` (60) | The header line: what this is, of what, at which commit or date. Only `kind` is required |
| `feedback` (80) | Stable document key for [private figure notes](feedback.md). Use on review copies that will be revised. Omit on static copies. |
| `case` (90) | The one actual case every figure follows, with its real values |
| `flow` | Two to five steps. A step is `event` (40), `result` (40), or `owner` (24) with `does` (40). Every step that has a step after it needs `gives` (24), what it hands on; the last has none. Optional `note` (60), `mark` (`new`, `changed`, `removed`), `src` |
| `choices` | Up to three. Each: `at` (24, the owner), `asks` (60), optional `note` (60) and `src`, and two to four `ways`. A way is `when` (24, the condition) and `then`, one to three steps under the same rules as `flow`: with two steps, the first needs `gives`. `taken: true` on exactly one way, the one the case follows |
| `state` | `columns` (up to five, 24 each), optional `note` (60), and up to eight `rows`: `when` (40), one of `cells` (40 each) per column, optional `changed` (column numbers, from 1) and `src` |
| `amounts` | Bars to scale, before and after on one axis: copy the block from the full example. `total` and every part are above zero, each bar's parts add up to the total; fractions are fine |
| `limits` | `how` (80) you looked, and up to six `rows` of `label` (16) and `text` (240) for what you did not read or could not tell. Optional `weak: true` marks one in orange; optional `src` |
| `folds` | Up to three folded lists at the end, such as the files: `title` (30), optional `note` (80), up to twelve `rows` of `label` (16) and `text` (240) |
| `sources` | Up to twelve: `at` (120, path and line), `says` (200), optional `url` (an `https` permalink). Cite them by position with `src: 2` or `src: [1, 2]` on a step, a choice, a state row or a limits row; nowhere else |

A value that does not fit is a sign to shorten the words: say `closed by a second clerk` in a cell, and move the sentence to `note` or `says`. Leave out every block the case has nothing to show for. Draw a choice whenever the code has one that matters, even though the case follows one way.

## For a review

Copy [example-review.json](example-review.json). Replace its example feedback
key for your project or omit it. With `"mode": "review"`, keep the flow,
state and sources. The title names the change. The reply carries the critique,
verdict and drafts. Leave out `limits` and `folds`.

When the point is a change in quantity, put `amounts` first. Compare like units
on one scale and cite the inputs in the flow or state. Use the table for the
underlying values and keep unrelated branches off the page. For example, on a
100% axis use these bars for a change in disk use. Omit zero-width parts.

```json
{
  "unit": "%", "total": 100, "ticks": [25, 50, 75],
  "alt": "Disk use falls from 75% to 50%.",
  "bars": [
    {"label": "Before", "result": "75%", "parts": [{"n": 75, "kind": "kept"}, {"n": 25}]},
    {"label": "After", "result": "50%", "parts": [{"n": 50, "kind": "kept"}, {"n": 50}]}
  ],
  "key": {"kept": "Used", "rest": "Free"}
}
```

## Look at it

Add a new folder as a second argument and the same command also writes `390.png`, `1280.png` and `print.pdf` there, using `$CHROME_BIN`:

```sh
node "$SKILL/visual.mjs" "/private/dir/new.html" "/private/dir/new-preview" < "/private/dir/spec.json"
```

Check the [preview conditions](page.md#look-before-handing-over). On success
`preview.json` binds the captures to the exact self-contained page. Run
`node "$SKILL/preview.mjs" --verify new.html new-preview` on the delivered
copy. Without `$CHROME_BIN` the page is still written. Say it was unchecked.

When the case needs something these fields cannot show, write the page by hand: [page.md](page.md).
