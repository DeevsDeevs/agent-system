#!/usr/bin/env node
// node /abs/skills/explain/visual.mjs /private/dir/new.html [/private/dir/new-preview] < spec.json
// The standard page: one case through its owners, the choices, the state before and after, sources.
// Every text field is escaped and none is read as markup, so the spec can hold text copied from code.
// Fields and limits: visual.md. Smallest spec: example.json. With a preview folder it runs preview.mjs.
import { readFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { writePage } from "./page.mjs"

const problems = []
const esc = (text) => String(text).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";")
const t = esc

// One checker for every object in the spec: known keys only, required ones present, text within its length.
function check(value, at, shape) {
  if (!value || typeof value !== "object" || Array.isArray(value)) { problems.push(`${at}: expected an object`); return {} }
  for (const key of Object.keys(value)) if (!Object.hasOwn(shape, key)) problems.push(`${at}.${key}: unknown field (known: ${Object.keys(shape).join(", ")})`)
  for (const [key, rule] of Object.entries(shape)) {
    const [kind, max] = String(rule).replace("!", "").split(":"), given = value[key]
    if (given === undefined) { if (String(rule).includes("!")) problems.push(`${at}.${key}: missing`); continue }
    if (kind === "text" && (typeof given !== "string" || !given.trim() || /[\r\n]/.test(given))) problems.push(`${at}.${key}: expected one line of text`)
    else if (kind === "text" && given.length > max) problems.push(`${at}.${key}: ${given.length} characters, at most ${max} fit`)
    else if (kind === "list" && (!Array.isArray(given) || !given.length)) problems.push(`${at}.${key}: expected a list with something in it`)
    else if (kind === "list" && given.length > max) problems.push(`${at}.${key}: ${given.length} entries, at most ${max} fit`)
    else if (kind === "flag" && typeof given !== "boolean") problems.push(`${at}.${key}: expected true or false`)
    else if (kind === "number" && !(Number.isFinite(given) && given >= 0)) problems.push(`${at}.${key}: expected a number, zero or more`)
  }
  return value
}
const list = (value) => (Array.isArray(value) ? value : [])
const lines = (values, at, max) => list(values).forEach((value, i) => {
  if (typeof value !== "string" || !value.trim() || /[\r\n]/.test(value) || value.length > max) problems.push(`${at}[${i}]: expected one line of text, at most ${max} characters`)
})

let sourceCount = 0
function refs(src, at) {
  return [].concat(src ?? []).map((n) => {
    if (!Number.isInteger(n) || n < 1 || n > sourceCount) { problems.push(`${at}.src: ${JSON.stringify(n)} is not the number of a source (1 to ${sourceCount})`); return "" }
    return `<a class="ref" href="#s${n}">${n}</a>`
  }).join("")
}

const MARKS = ["new", "changed", "removed"]
const STEP = { event: "text:40", result: "text:40", owner: "text:24", does: "text:40", note: "text:60", gives: "text:24", mark: "text:9", src: "" }
// On a desktop a flow runs across only if every box and connector can be as wide as its longest word within the
// room it has (class fits); otherwise it runs top to bottom as on a phone (class tall). Widths are estimates in px per
// character, on the safe side. Text is cut to its first 300 characters here: this runs before the spec is validated.
const word = (text, px) => String(text ?? "").slice(0, 300).split(/\s+/).reduce((most, w) => Math.max(most, w.length), 0) * px
function fitsAcross(steps, room) {
  // The boxes of a row all get the same width, so the widest one sets it for all of them.
  let widest = 0, vias = 0
  list(steps).forEach((step, i, all) => {
    widest = Math.max(widest, 26 + Math.max(word(step?.owner ?? "Result", 7.3), word(step?.event ?? step?.result ?? step?.does, 8.6), word(step?.note, 7.3)))
    const gives = String(step?.gives ?? "").slice(0, 300)
    if (i < all.length - 1) vias += Math.min(Math.max(52, 18 + gives.length * 7.3), Math.max(104, 18 + word(gives, 7.3)))
  })
  return widest * list(steps).length + vias <= room * 0.98
}
function flow(steps, at, room = 960) {
  const items = list(steps).map((raw, i) => {
    const step = check(raw, `${at}[${i}]`, STEP), where = `${at}[${i}]`, last = i === steps.length - 1
    const forms = [step.event, step.result, step.owner].filter((x) => x !== undefined).length
    if (forms !== 1 || (step.owner !== undefined) !== (step.does !== undefined)) problems.push(`${where}: give exactly one of event, result, or owner with does`)
    if (step.mark !== undefined && !MARKS.includes(step.mark)) problems.push(`${where}.mark: one of ${MARKS.join(", ")}`)
    if (last && step.gives !== undefined) problems.push(`${where}.gives: the last step hands nothing on`)
    if (!last && step.gives === undefined) problems.push(`${where}.gives: missing, name what is handed to the next step`)
    const end = step.owner === undefined
    const open = `<li${end ? ' class="ends"' : ""}${MARKS.includes(step.mark) ? ` data-mark="${step.mark}"` : ""}>`
    const label = step.event !== undefined ? "Event" : step.result !== undefined ? "Result" : t(step.owner ?? "")
    const note = step.note !== undefined || step.src !== undefined ? `<span>${t(step.note ?? "")}${refs(step.src, where)}</span>` : ""
    return ` ${open}<small>${label}</small><strong>${t(step.event ?? step.result ?? step.does ?? "")}</strong>${note}</li>` +
      (last ? "" : `\n <li class="via">${t(step.gives ?? "")}</li>`)
  })
  return `<ol class="flow ${fitsAcross(steps, room) ? "fits" : "tall"}">\n${items.join("\n")}\n</ol>`
}

function amounts(raw, review) {
  const a = check(raw, "amounts", { unit: "text!:8", total: "number!", alt: "text!:300", mark: "", bars: "list!:3", ticks: "", key: "!" })
  if (!(a.total > 0)) problems.push("amounts.total: expected a number above zero")
  // Widths are percentages of the total: grow factors that add up to less than 1 would not fill the bar.
  const kinds = new Set(), total = a.total > 0 ? a.total : 1, share = (n) => +(((Number(n) || 0) / total) * 100).toFixed(4)
  const bars = list(a.bars).map((rawBar, i) => {
    const bar = check(rawBar, `amounts.bars[${i}]`, { label: "text!:20", note: "text:40", result: "text:40", split: "flag", parts: "list!:12" })
    let sum = 0
    const parts = list(bar.parts).map((rawPart, j) => {
      const part = check(rawPart, `amounts.bars[${i}].parts[${j}]`, { n: "number!", kind: "text:4", joined: "flag" })
      if (part.kind !== undefined && !["kept", "lost"].includes(part.kind)) problems.push(`amounts.bars[${i}].parts[${j}].kind: kept, lost, or leave it out for what is still to come`)
      if (part.n === 0) problems.push(`amounts.bars[${i}].parts[${j}].n: zero has no width, leave the part out`)
      sum += part.n || 0
      kinds.add(part.kind ?? "rest")
      const classes = [part.kind, part.joined && "cut"].filter(Boolean).join(" ")
      return `<i${classes ? ` class="${classes}"` : ""} style="flex:${share(part.n)}"></i>`
    })
    if (Math.abs(sum - total) > total * 1e-9) problems.push(`amounts.bars[${i}].parts: they add up to ${sum}, the total is ${a.total}`)
    return ` <div><span><b>${t(bar.label ?? "")}</b>${bar.note ? " · " + t(bar.note) : ""}</span>${bar.result ? `<em>${t(bar.result)}</em>` : ""}</div>\n` +
      ` <div class="bar${bar.split ? " parts" : ""}">${parts.join("")}</div>`
  })
  let drop = ""
  if (a.mark !== undefined) {
    const mark = check(a.mark, "amounts.mark", { at: "number!", label: "text!:30" })
    if (mark.at > a.total) problems.push("amounts.mark.at: past the total")
    drop = ` <div class="drop" style="--at:${share(mark.at)}%"><span>${t(mark.label ?? "")}</span></div>\n`
  }
  if (a.ticks !== undefined && !Array.isArray(a.ticks)) problems.push("amounts.ticks: expected a list of numbers")
  const ticks = [0, ...list(a.ticks), a.total]
  if (ticks.some((n, i) => !Number.isFinite(n) || (i && n <= ticks[i - 1]))) problems.push("amounts.ticks: numbers in rising order, above zero and below the total")
  // Each label starts at its value, whatever its width. An inner label that would touch its neighbour or the total on
  // the narrowest phone (280px of plot, 7px a character) is left out, so the same labels show at every width.
  const wide = (label) => String(label).length * 7 + 6, end = `${a.total}\u00a0${a.unit ?? ""}`
  let taken = wide(0)
  const scale = ['<span>0</span>', ...ticks.slice(1, -1).map((n) => {
    const x = (n / total) * 280
    if (!(x >= taken && x + wide(n) <= 280 - wide(end))) return ""
    taken = x + wide(n)
    return `<span style="position:absolute;left:${share(n)}%">${n}</span>`
  }), `<span style="position:absolute;right:0">${t(end)}</span>`]
  const key = check(a.key, "amounts.key", { kept: "text:40", lost: "text:40", rest: "text:40" })
  const swatch = { kept: '<i class="bar kept" style="background:var(--fg)"></i>', lost: '<i class="bar"><i class="lost" style="flex:1"></i></i>', rest: '<i class="bar"><i style="flex:1"></i></i>' }
  const keys = [...kinds].filter((kind) => Object.hasOwn(swatch, kind)).map((kind) => {
    if (key[kind] === undefined) problems.push(`amounts.key.${kind}: missing, the bars use it`)
    return `<span>${swatch[kind] ?? ""}${t(key[kind] ?? "")}</span>`
  })
  return `<figure class="measure"${review ? " data-review" : ""} role="img" data-figure="amounts" aria-label="${esc(a.alt ?? "")}">\n <div class="plot">\n${drop}${bars.join("\n")}\n` +
    ` <div class="scale" style="position:relative" aria-hidden="true">${scale.join("")}</div>\n </div>\n` +
    ` <figcaption class="key">${keys.join("")}</figcaption>\n</figure>`
}

function choice(raw, i) {
  const at = `choices[${i}]`, c = check(raw, at, { at: "text!:24", asks: "text!:60", note: "text:60", src: "", ways: "list!:4" })
  if (list(c.ways).length === 1) problems.push(`${at}.ways: a choice has at least two outcomes`)
  const ways = list(c.ways).map((rawWay, j) => {
    const way = check(rawWay, `${at}.ways[${j}]`, { when: "text!:24", taken: "flag", then: "list!:3" })
    return ` <li${way.taken ? ' class="taken"' : ""}><span class="if">${t(way.when ?? "")}${way.taken ? " · this case" : ""}</span>${flow(way.then, `${at}.ways[${j}].then`, 800)}</li>`
  })
  if (list(c.ways).filter((way) => way?.taken === true).length !== 1) problems.push(`${at}.ways: put "taken": true on exactly one way, the one the case follows`)
  const asks = `<ol class="flow tall ask">\n <li><small>${t(c.at ?? "")}</small><strong>${t(c.asks ?? "")}${refs(c.src, at)}</strong></li>\n</ol>`
  return `<section data-figure="choice-${i + 1}"><h2>Where it chooses${c.note ? ` <span>${t(c.note)}</span>` : ""}</h2>\n${asks}\n<ul class="ways">\n${ways.join("\n")}\n</ul>\n</section>`
}

// The roles keep it a table for a screen reader when the phone layout turns its rows into blocks.
function state(raw) {
  const s = check(raw, "state", { note: "text:60", columns: "list!:5", rows: "list!:8" })
  lines(s.columns, "state.columns", 24)
  const head = list(s.columns).map((name) => `<th role="columnheader">${t(name)}</th>`).join("")
  const rows = list(s.rows).map((rawRow, i) => {
    const row = check(rawRow, `state.rows[${i}]`, { when: "text!:40", cells: "list!:5", changed: "", src: "" })
    if (list(row.cells).length !== list(s.columns).length) problems.push(`state.rows[${i}].cells: one cell for each of the ${list(s.columns).length} columns`)
    lines(row.cells, `state.rows[${i}].cells`, 40)
    const changed = [].concat(row.changed ?? [])
    if (changed.some((n) => !Number.isInteger(n) || n < 1 || n > list(row.cells).length)) problems.push(`state.rows[${i}].changed: column numbers, counted from 1`)
    const cells = list(row.cells).map((cell, j) => `<td role="cell" data-label="${t(list(s.columns)[j] ?? "")}"${changed.includes(j + 1) ? ' class="now"' : ""}>${t(cell)}</td>`)
    return ` <tr role="row"><th role="rowheader">${t(row.when ?? "")}${refs(row.src, `state.rows[${i}]`)}</th>${cells.join("")}</tr>`
  })
  return `<section data-figure="state"><h2>State <span>${t(s.note ?? "orange: changed at that moment")}</span></h2>\n<div class="wide"><table class="states stack" role="table">\n <thead role="rowgroup"><tr role="row"><td role="cell"></td>${head}</tr></thead>\n <tbody role="rowgroup">\n${rows.join("\n")}\n </tbody>\n</table></div>\n</section>`
}

function build(spec) {
  const s = check(spec, "spec", {
    mode: "text:6", title: "text!:90", kind: "text!:30", subject: "text:60", stamp: "text:60", lead: "text!:200", case: "text!:90",
    amounts: "", flow: "list!:5", choices: "list:3", state: "", limits: "", folds: "list:3", sources: "list:12",
    feedback: "text:80",
  })
  // A review can show measured changes. Keep the critique in the reply.
  if (s.mode !== undefined && s.mode !== "review") problems.push('spec.mode: "review", or leave it out')
  if (s.mode === "review") {
    for (const key of ["limits", "folds"]) if (s[key] !== undefined) problems.push(`spec.${key}: not on a review page, it belongs in the reply`)
    for (const key of ["state", "sources"]) if (s[key] === undefined) problems.push(`spec.${key}: missing, a review page shows it (see example-review.json)`)
  }
  sourceCount = list(s.sources).length
  const out = [
    `<header><span><b>${t(s.kind ?? "")}</b>${s.subject ? " · " + t(s.subject) : ""}</span><span>${t(s.stamp ?? "")}</span></header>`,
    // A number stays on one line with its unit.
    `<h1>${t(s.title ?? "").replace(/(\d) (?=\S{1,3}(\s|$))/g, "$1&nbsp;")}</h1>\n<p class="lead">${t(s.lead ?? "")}</p>`,
  ]
  if (s.amounts !== undefined) out.push(amounts(s.amounts, s.mode === "review"))
  if (list(s.flow).length === 1) problems.push("flow: at least two steps")
  const how = flow(s.flow, "flow")
  const legend = [how.includes("data-mark") && "orange tab: what this change did to the step", sourceCount && "a boxed number opens its source, listed last"].filter(Boolean)
  out.push(`<section data-figure="flow"><h2>How <span>${t(s.case ?? "")}</span></h2>\n${how}${legend.length ? `\n<div class="key">${legend.map((text) => `<span>${text}</span>`).join("")}</div>` : ""}\n</section>`)
  list(s.choices).forEach((c, i) => out.push(choice(c, i)))
  if (s.state !== undefined) out.push(state(s.state))
  if (s.limits !== undefined) {
    const l = check(s.limits, "limits", { how: "text!:80", rows: "list!:6" })
    const rows = list(l.rows).map((raw, i) => {
      const row = check(raw, `limits.rows[${i}]`, { label: "text!:16", text: "text!:240", weak: "flag", src: "" })
      return ` <li${row.weak ? ' class="weak"' : ""}><b>${t(row.label ?? "")}</b><span class="t">${t(row.text ?? "")}${refs(row.src, `limits.rows[${i}]`)}</span></li>`
    })
    out.push(`<section data-figure="limits"><h2>Limits <span>${t(l.how ?? "")}</span></h2>\n<ul class="rows">\n${rows.join("\n")}\n</ul>\n</section>`)
  }
  const folds = list(s.folds).map((raw, i) => {
    const fold = check(raw, `folds[${i}]`, { title: "text!:30", note: "text:80", rows: "list!:12" })
    const rows = list(fold.rows).map((rawRow, j) => {
      const row = check(rawRow, `folds[${i}].rows[${j}]`, { label: "text!:16", text: "text!:240" })
      return ` <li><b>${t(row.label ?? "")}</b><span>${t(row.text ?? "")}</span></li>`
    })
    return `<details><summary>${t(fold.title ?? "")}${fold.note ? ` <span>${t(fold.note)}</span>` : ""}</summary>\n<ul class="rows">\n${rows.join("\n")}\n</ul></details>`
  })
  if (sourceCount) {
    const rows = s.sources.map((raw, i) => {
      const source = check(raw, `sources[${i}]`, { at: "text!:120", says: "text!:200", url: "text:300" })
      // Only a web permalink may be a link: a link to a local file breaks when the page is moved.
      if (source.url !== undefined && !/^https:\/\/[^\s"<>]+$/.test(source.url)) problems.push(`sources[${i}].url: an https link, or leave it out`)
      const at = `<code>${esc(source.at ?? "")}</code>`
      return ` <li id="s${i + 1}"><b>${i + 1}</b><span>${source.url ? `<a href="${esc(source.url)}" rel="noreferrer">${at}</a>` : at}<span class="t">${t(source.says ?? "")}</span></span></li>`
    })
    folds.push(`<details><summary>Sources <span>${sourceCount}</span></summary>\n<ol class="rows">\n${rows.join("\n")}\n</ol></details>`)
  }
  if (folds.length) out.push(`<section data-figure="evidence">\n${folds.join("\n")}\n</section>`)
  return out.join("\n\n")
}

const fail = (lines, code) => { for (const line of [].concat(lines)) console.error("visual.mjs: " + line); process.exit(code) }
const [out, shots, ...extra] = process.argv.slice(2)
if (!out || extra.length) fail("usage: node visual.mjs <new file.html> [new preview folder] < spec.json", 2)
if (shots === "") fail("the preview folder name is empty; leave it out for no preview", 2)
if (!/\.html$/i.test(out)) fail("the output name must end in .html", 2)
let spec
try { spec = JSON.parse(readFileSync(0, "utf8")) } catch (error) { fail(`the input is not JSON (${error.message.slice(0, 80)}); see example.json beside this script`, 2) }
const body = build(spec)
if (problems.length) fail([...problems, "nothing written"], 2)
try { writePage(spec.title, body, out, spec.feedback) } catch (error) { fail(error.message, 1) }
console.log(out)
if (shots) {
  if (!process.env.CHROME_BIN) fail("page written; not previewed: CHROME_BIN is not set, say the page was not checked", 3)
  const preview = fileURLToPath(new URL("preview.mjs", import.meta.url))
  process.exit(spawnSync(process.execPath, [preview, process.env.CHROME_BIN, out, shots], { stdio: "inherit" }).status ?? 1)
}
