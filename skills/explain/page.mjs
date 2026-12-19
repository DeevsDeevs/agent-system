#!/usr/bin/env node
// node /abs/skills/explain/page.mjs "<title>" /private/dir/new.html < /private/dir/body.html
// Wraps a body fragment you wrote and reviewed in the template's head, stylesheet and script.
// The fragment goes in as it is: escape any text you copied into it. The title shows in the process list.
// visual.mjs imports writePage, so both paths share one stylesheet.
import { readFileSync, realpathSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { withFeedback } from "./feedback.mjs"

export function writePage(title, body, out, feedback) {
  const template = readFileSync(new URL("templates/page.html", import.meta.url), "utf8")
  const open = /<body>\r?\n/.exec(template)
  const scriptAt = template.lastIndexOf("<script>")
  const titleTag = /<title>.*<\/title>/
  if (!open || template.split("<body>").length !== 2 || scriptAt < open.index ||
      !template.slice(scriptAt).includes("</script>") || !titleTag.test(template.slice(0, open.index)))
    throw Error("the template has lost its <title>, <body> or closing <script>; nothing written")
  const escaped = title.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c])
  const head = template
    .slice(0, open.index + open[0].length)
    .replace(titleTag, () => `<title>${escaped}</title>`)
    .replace(/<!-- The example.*-->\r?\n/, "")
  const page = `${head}${body}\n${template.slice(scriptAt)}`
  const html = feedback === undefined ? page : withFeedback(page, feedback)
  try {
    // wx never replaces a file; 0600 keeps the page to its owner until they share it.
    writeFileSync(out, html, { flag: "wx", mode: 0o600 })
  } catch (error) {
    throw Error(error.code === "EEXIST" ? "the output file exists, choose a new name" : `cannot write the output (${error.code})`)
  }
}

const isMain = () => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) } catch { return false } }
if (isMain()) {
  const fail = (message, code = 1) => {
    console.error(`page.mjs: ${message}`)
    process.exit(code)
  }
  const [title, out, ...extra] = process.argv.slice(2)
  if (!title?.trim() || /[\r\n]/.test(title) || !out || (extra.length && (extra.length !== 2 || extra[0] !== "--feedback")))
    fail('usage: node page.mjs "<one-line title>" <new file.html> [--feedback item] < body.html', 2)
  if (!/\.html$/i.test(out)) fail("the output name must end in .html", 2)
  const body = readFileSync(0, "utf8").trim()
  if (!body) fail("no body on stdin", 2)
  try { writePage(title, body, out, extra[1]) } catch (error) { fail(error.message) }
  console.log(out)
}
