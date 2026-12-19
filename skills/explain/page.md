# A page by hand

For what [the standard page](visual.md) cannot show. Try that first: it is one command and escapes everything for you.

Render only markup you wrote and reviewed for this task. Never render HTML, scripts or resources someone supplied. Escape text you copy in from code or data (`&`, `<`, `>`, and quotes inside an attribute). Keep the body, the page and the captures in a private working folder.

Read `templates/page.html`, the example; `visual.mjs` on `example-full.json` shows the markup of every block. Write only the body for the actual case, `<header>` to the last `</section>`, with the same classes. `page.mjs` adds the head, stylesheet and script, and never replaces a file. Call it by its absolute path in the installed skill, the folder this file is in:

```sh
SKILL=/absolute/path/to/skills/explain
node "$SKILL/page.mjs" "Resuming saves 10 MB on this upload" "/private/dir/new.html" < "/private/dir/body.html"
```

Give a one-line title, a new `.html` path and optionally
[`--feedback item`](feedback.md) for private figure notes. The title shows
in the process list. Keep it free of sensitive information. Put extra CSS at
the top of the body. No custom scripts or network resources. Aim for one to
one and a half screens. Folded material prints in full.

| Block | Shows |
| --- | --- |
| `h1`, `.lead` | The answer, and one sentence |
| `figure.measure` | Amounts to scale, before and after on one axis |
| `table.states` | A sequence or states: moments down, things across, the changed cell marked. Past three columns, copy the `stack` markup `visual.mjs` writes, so a phone shows labelled rows |
| `ol.flow` | Event, owners, the data handed on, result |
| `ol.flow.ask` then `ul.ways` | A choice: the decision, then one row per outcome with its condition in `span.if` |
| `ul.rows` | Limits: what you did not read or could not tell, and how you looked |
| `details` | Files and numbered sources, folded and last |

- **First screen:** the title and one figure of the data, not of the code. An amount that changes is `.measure`, an order of events or states is `table.states`. Never bend one into the other.
- **Routing:** where the code chooses, draw the choice as one connected diagram, even when the example follows one path: the decision, a connector from it to every outcome that matters, each connector labelled with its condition. Use `ol.flow.ask` and `ul.ways`, with `li.taken` on the way the case follows. A table may add the state changes beside it. It never replaces the drawing.
- **Words:** text adds what the figure cannot show and never repeats the title or its numbers. Labels are short and everyday. An approved example from the user is read first: take its hierarchy, material and voice, not its content.
- **Accessible names:** an `aria-label` or description says exactly what the figure shows. Compare it with the visible labels and with the events in the source, timing included.
- **Marks:** a flow has at most five boxes; mark only what changed. Colour never works alone; orange is for what changed, broke or is weak.
- **Stillness:** hover and focus change colour only. Folds sit last. Anything that loads late has its size reserved. Motion only to show a change or a wait, with reduced motion honoured and a still state that reads alone.
- **Sources:** `<a class="ref" href="#s1">1</a>` to an element with that `id`. Leave room around each for a thumb. A source is text, path and line at a commit, never a link to a local file.

## Look before handing over

```sh
node "$SKILL/preview.mjs" "$CHROME_BIN" "/private/dir/new.html" "/private/dir/new-preview"
node "$SKILL/preview.mjs" --verify "/private/dir/new.html" "/private/dir/new-preview"
```

Use self-contained HTML. All captures use a private snapshot. On success
`preview.json` records hashes. The second command compares the actual delivery
and all three captures without launching a browser. It detects stale copies.
It cannot establish authorship, external asset contents or visual correctness.
After a change, regenerate into a new directory and inspect the new files.

`preview.mjs` writes `390.png`, `1280.png` and `print.pdf` to a new folder: look at them. `$CHROME_BIN` is an absolute path to a Chromium or wrapper that the host set and trusts. The preview is allowed only with the network denied by the host, the browser's sandbox on and a fresh profile; the script supplies the profile, the host the rest. Never write a new checker for a routine preview and never loosen the sandbox. Without `$CHROME_BIN`, another browser is acceptable only under the same three conditions; otherwise say the page was not checked. Captures are 1800 and 1200 pixels high, so a taller page is cut off, and a still frame proves nothing about motion.

- No sideways scroll; the flow runs down on the phone, across on the desktop.
- Marks on a scaled figure sit where the numbers say.
- Opening the folds moves nothing above them; print shows them and the hatching.
- The reader's copy opens from where they will open it, by private path or private link, with its links working.
- On a revision, say which revision you checked and label alternatives apart.
