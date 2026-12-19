import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, isAbsolute } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import test from "node:test"
import { identify } from "../skills/explain/feedback.mjs"
import { writePage } from "../skills/explain/page.mjs"

const skill = fileURLToPath(new URL("../skills/explain/", import.meta.url))
const run = (name, args, input) => spawnSync(process.execPath, [join(skill, name), ...args], { encoding: "utf8", input })
const body = '<section data-figure="price"><h2>Price per seat</h2>€15</section>'
const read = path => readFileSync(path, "utf8")
const fixture = t => {
  const dir = mkdtempSync(join(tmpdir(), "paper-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test("feedback stays opt-in, private and tied to the exact document and version", t => {
  const dir = fixture(t)
  const plain = join(dir, "plain.html"), page = join(dir, "seats.html"), json = join(dir, "notes.json")
  writePage("Seats", body, plain)
  assert.doesNotMatch(read(plain), /review-copy|review-notes/)
  assert.throws(() => identify(read(plain)), /no feedback/)
  assert.equal(run("page.mjs", ["Seats", page, "--feedback", "stage-seats"], body).status, 0)
  if (process.platform !== "win32") assert.equal(statSync(page).mode & 0o077, 0)
  assert.throws(() => writePage("Seats", body, page, "stage-seats"), /exists/)
  const document = read(page)
  const id = identify(document)
  const note = { figure: "price", intent: "Keep", width: 390, x: 0, y: 100, text: "private phrase" }
  const packet = { ...id, notes: [note] }
  assert.equal(id.item, "stage-seats")
  assert.equal(id.revision.length, 64)
  assert.deepEqual(identify(document, packet), id)
  writeFileSync(json, JSON.stringify(packet))
  const result = run("feedback.mjs", [page, json])
  assert.equal(result.status, 0)
  assert.deepEqual(JSON.parse(result.stdout), id)
  assert.throws(() => identify(document.replace("€15", "€14")), /changed/)
  const newer = join(dir, "later.html")
  writePage("Seats", body.replace("€15", "€20"), newer, id.item)
  assert.notEqual(identify(read(newer)).revision, id.revision)
  const stale = run("feedback.mjs", [newer, json])
  assert.equal(stale.status, 1)
  assert.match(stale.stderr, /different item or revision/)
  assert.throws(() => identify(document, { ...packet, item: "elsewhere" }))
  writeFileSync(json, "{private phrase")
  const bad = run("feedback.mjs", [page, json])
  assert.equal(bad.status, 1)
  for (const r of [result, stale, bad]) {
    assert.ok(!(r.stdout + r.stderr).includes(dir))
    assert.ok(!(r.stdout + r.stderr).includes("private phrase"))
  }
})

test("ambiguous targets, malformed notes and unsafe IDs cannot become anchors", t => {
  const dir = fixture(t), page = join(dir, "index.html")
  for (const invalid of ["../doc", "\"/><script>", " ", "a".repeat(81)])
    assert.throws(() => writePage("Seats", body, page, invalid), /lowercase/)
  for (const duplicate of [body + body, body.replace("price", "page")])
    assert.throws(() => writePage("Seats", duplicate, page, "show"), /unique/)
  writePage("Seats", body, page, "show")
  const html = read(page)
  const note = { width: 390, figure: "price", text: "ok", intent: "Keep" }
  for (const change of [{ width: 0 }, { figure: "rent" }, { intent: "publish" }, { text: "" },
    { x: 50 }, { x: 101, y: 4 }, { x: 3, y: -1 }, { text: "z".repeat(1601) }])
    assert.throws(() => identify(html, { ...identify(html), notes: [{ ...note, ...change }] }), /invalid note/)
})

test("custom figure names agree with HTML across quotes, spacing and case", t => {
  const dir = fixture(t), page = join(dir, "index.html")
  const alternative = "<section\nDATA-FIGURE = 'price'>Seats</section>"
  assert.throws(() => writePage("Seats", body + alternative, page, "show"), /unique/)
  const examples = '<!-- <section data-figure="old"> -->' +
    '<script>const text = "<b data-figure=old>"</script>' +
    '<section title="Example data-figure=old" data-figure=terms>Example data-figure="price"</section>'
  writePage("Seats", alternative + examples, page, "show")
  const html = read(page)
  assert.ok(!html.includes('<option value="old">'))
  assert.throws(() => identify(html, { ...identify(html), notes: [
    { figure: "old", width: 390, text: "ok", intent: "Keep" }
  ] }), /invalid note/)
  for (const figure of ["price", "terms"]) {
    assert.ok(html.includes('<option value="' + figure + '">'))
    identify(html, { ...identify(html), notes: [{ figure, width: 390, text: "ok", intent: "Keep" }] })
  }
})

test("standard review supports anchored notes with escaped text", t => {
  const dir = fixture(t), page = join(dir, "review.html")
  const spec = JSON.parse(read(join(skill, "example-review.json")))
  spec.title = "<script>unsafe()</script>"
  const result = run("visual.mjs", [page], JSON.stringify(spec))
  assert.equal(result.status, 0, result.stderr)
  const html = read(page)
  assert.doesNotMatch(html, /<script>unsafe/)
  const id = identify(html)
  for (const figure of ["page", "flow", "state", "choice-1", "evidence"])
    identify(html, { ...id, notes: [{ figure, width: 320, text: "Revise", intent: "Change" }] })
  assert.equal(id.item, spec.feedback)
})

const browser = process.env.CHROME_BIN
const offline = { skip: process.env.PREVIEW_OFFLINE !== "1" || !browser || !isAbsolute(browser) }

test("the pinned width survives resize and undo in a real browser", offline, t => {
  const dir = fixture(t), page = join(dir, "index.html"), probe = join(dir, "probe.html")
  writePage("Seats", body.replace('"price"', "'price'"), page, "show")
  // The trusted parent exercises a real, local copy without changing the child's HTML.
  function exercise() {
    const frame = document.querySelector("iframe")
    const doc = frame.contentDocument
    const panel = doc.getElementById("review-notes")
    const [pin, add, undo] = panel.querySelectorAll("button")
    const [draft, result] = panel.querySelectorAll("textarea")
    const region = doc.querySelector("[data-figure]")
    const top = region.getBoundingClientRect().top
    panel.open = true
    pin.click()
    const r = region.getBoundingClientRect()
    region.dispatchEvent(new MouseEvent("click", {bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2}))
    const stable = top === region.getBoundingClientRect().top
    frame.width = 800
    frame.getBoundingClientRect()
    draft.value = "Keep the old price."
    add.click()
    draft.value = "Second"
    add.click()
    undo.click()
    const packet = JSON.parse(result.value)
    document.body.textContent = JSON.stringify({ stable, packet })
  }
  writeFileSync(probe, '<iframe srcdoc="' + read(page).replaceAll("&", "&amp;").replaceAll('"', "&quot;") +
    '" width="390" height="800"></iframe><script>onload=' + exercise + '</script>')
  const p = spawnSync(browser, ["--headless", "--user-data-dir=" + join(dir, "data"), "--disable-extensions",
    "--no-first-run", "--disable-background-networking", "--dump-dom", pathToFileURL(probe).href],
    { cwd: dir, timeout: 15000, encoding: "utf8", env: { PATH: process.env.PATH, HOME: dir, TMPDIR: "." } })
  assert.equal(p.status, 0)
  const result = JSON.parse(/<body>([^<]+)<\/body>/.exec(p.stdout)?.[1] || "null")
  assert.ok(result?.stable)
  assert.deepEqual(identify(read(page), result.packet), identify(read(page)))
  assert.equal(result.packet.notes.length, 1)
  const [note] = result.packet.notes
  assert.equal(note.figure, "price")
  assert.equal(note.width, 390)
  assert.equal(note.text, "Keep the old price.")
  for (const value of [note.x, note.y]) assert.ok(Math.abs(value - 50) <= 3)
})
