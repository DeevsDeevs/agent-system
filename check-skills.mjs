#!/usr/bin/env node
// Compare only catalog paths. Never enumerate a supplied root or run installed code.
import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs"
import { join, sep } from "node:path"
import { fileURLToPath } from "node:url"

const catalog = {
  chains: ["chain.mjs", "details.md"],
  hc: ["peers.md", "remote.md"],
  "hc-flow": ["flow.md", "flow.mjs"],
  tower: ["lead.md", "eye.md", "tower.mjs", "workers.mjs", "capacity.mjs", "observed.mjs", "refresh.mjs", "workers.md"],
  diagnose: ["recipes.md", "peek.mjs"],
  explain: ["orient.md", "visual.md", "visual.mjs", "example.json", "example-review.json",
    "example-full.json", "page.md", "page.mjs", "templates/page.html", "preview.mjs",
    "feedback.mjs", "feedback.md", "contract.md"],
  "validation-review": ["validation.md", "check.mjs", "revisit.md"],
  "datadog-pup": [],
}
const retired = ["codebase-orientation", "concept-diagrams"]
const roots = process.argv.slice(2)
const help = roots.length === 1 && ["--help", "-h"].includes(roots[0])
if (!roots.length || roots.some(arg => !arg || arg.startsWith("-"))) {
  const print = help ? console.log : console.error
  print(`Usage: node check-skills.mjs ROOT [ROOT ...]
Pass directories containing skill folders, including global roots you want checked.
Roots are numbered in argument order. Folder aliases are followed.
File links must stay in the skill or point to its matching checkout file.
Matching bytes cannot predict client selection.
0  Present skills match. Subsets and aliases are fine.
1  A copy differs or is incomplete, a retired name exists or no catalog skill was found.
2  Invalid arguments, unavailable root or incomplete checkout.`)
  process.exit(help ? 0 : 2)
}

const source = fileURLToPath(new URL("./skills/", import.meta.url))
const expected = new Map()
for (const [name, companions] of Object.entries(catalog)) {
  const files = new Map()
  for (const file of ["SKILL.md", ...companions]) {
    const key = name + "/" + file
    const path = join(source, key)
    try {
      if (realpathSync(path) !== path || !statSync(path).isFile()) throw Error()
      files.set(file, { path, bytes: readFileSync(path) })
    } catch {
      console.error("Unavailable checkout file", key)
      process.exit(2)
    }
  }
  expected.set(name, files)
}

function issue(message, code = 1) {
  console.log("  " + message)
  process.exitCode = Math.max(process.exitCode || 0, code)
}

function compare(folder, file, reference) {
  try {
    const path = join(folder, file)
    const info = statSync(path, { throwIfNoEntry: false })
    if (!info) return "missing"
    if (!info.isFile()) return "not a regular file"
    const target = realpathSync(path)
    if (target !== reference.path && !target.startsWith(folder + sep)) return "external file link"
    if (info.size !== reference.bytes.length || !reference.bytes.equals(readFileSync(target))) return "differs"
  } catch {
    return "unreadable"
  }
}

// Track real folders, but identify them to the caller only by argument number.
const seen = new Map()
function track(path, name, number) {
  const target = realpathSync(path)
  if (!statSync(target).isDirectory()) throw Error()
  const copies = seen.get(name) || new Map()
  if (copies.has(target)) {
    console.log(name ? "  alias " + name + " of root" : "  alias of root", copies.get(target))
    return name ? target : undefined
  }
  if (name && copies.size) console.log("  separate copy", name, "also in root", copies.values().next().value)
  copies.set(target, number)
  seen.set(name, copies)
  return target
}

for (const [index, arg] of roots.entries()) {
  const number = index + 1
  console.log("Root", number)
  let root
  try {
    root = track(arg, "", number)
    if (!root) continue
  } catch {
    issue("unavailable skill root", 2)
    continue
  }
  const absent = [], matching = []
  for (const name of [...expected.keys(), ...retired]) {
    let folder
    try {
      const dir = join(root, name)
      const present = lstatSync(dir, { throwIfNoEntry: false })
      if (retired.includes(name)) {
        if (present) issue("retired name " + name)
        continue
      }
      if (!present) {
        absent.push(name)
        continue
      }
      folder = track(dir, name, number)
    } catch {
      issue("unavailable folder " + name)
      continue
    }
    let complete = true
    for (const [file, reference] of expected.get(name)) {
      const problem = compare(folder, file, reference)
      if (problem) {
        issue(problem + " " + name + "/" + file)
        complete = false
      }
    }
    if (complete) matching.push(name)
  }
  if (matching.length) console.log("  match", matching.join(", "))
  if (absent.length === expected.size) issue("no catalog skills found")
  const shared = absent.filter(name => name !== "datadog-pup")
  if (shared.length) console.log("  absent", shared.join(", "))
  if (absent.includes("datadog-pup")) console.log("  optional absent datadog-pup")
  if (matching.includes("validation-review") && absent.includes("explain"))
    console.log("  no sibling explain for review pages")
}
