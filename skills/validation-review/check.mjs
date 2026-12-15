// Read-only location checks for a private answer and its explain review specs.
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const [project, ...inputs] = process.argv.slice(2);
if (!inputs.length) {
  console.error("usage: node check.mjs <project-root> <answer.md-or-review-spec.json> [more files]");
  process.exit(2);
}
let root;
try {
  root = realpathSync(project);
  if (!lstatSync(root).isDirectory()) throw Error();
} catch {
  console.error("cannot read project root");
  process.exit(2);
}

let links = 0, spans = 0, issues = 0;
const lengths = new Map();
function issue(where, why) {
  if (++issues <= 12) console.error(`${where}: ${why}`);
}

// Check containment before touching a target. Refuse symlinks at every level,
// including intermediate directories. Only sibling HTML may live outside root.
function check(where, base, name, ranges = []) {
  if (!name || /[:\\\0-\x1f]/.test(name) || isAbsolute(name) || /(^|\/)~\//.test(name))
    return issue(where, "unverified target, use a relative local path");
  if (name.replace(/^(?:\.\.?\/)+/, "").split("/").includes(".."))
    return issue(where, "unverified parent traversal");
  const file = resolve(base, name);
  const rel = relative(root, file);
  const outside = rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel);
  if (outside && (ranges.length || dirname(file) !== base || !/\.html?$/i.test(file)))
    return issue(where, "outside project or sibling HTML");
  try {
    let path = outside ? base : root;
    for (const part of outside ? [basename(file)] : rel.split(sep)) {
      path = join(path, part);
      if (lstatSync(path).isSymbolicLink()) return issue(where, "symlink refused");
    }
    const stat = lstatSync(file);
    if (!stat.isFile()) return issue(where, "expected a regular file");
    if (!ranges.length) return;
    if (!lengths.has(file)) {
      const text = readFileSync(file, "utf8");
      if (text.includes("\0")) return issue(where, "binary source unverified");
      lengths.set(file, text ? text.split(/\r\n?|\n/).length - Number(/[\r\n]$/.test(text)) : 0);
    }
    const lines = lengths.get(file);
    for (const span of ranges) {
      const [start, end = start] = span.match(/\d+/g).map(Number);
      if (start < 1 || start > end || end > lines)
        issue(where, `invalid lines ${start}-${end} (file has ${lines})`);
      else spans++;
    }
  } catch { issue(where, "missing or unreadable file"); }
}

const span = String.raw`L?\d+(?:\s*(?:[-–—]|\.\.)\s*L?\d+)?`;
const citation = new RegExp(String.raw`(?<![\w./%:+~-])([\w./@+-]+\.[a-zA-Z][\w+-]*)[\x60*]*(?::\s*|#L)(${span}(?:,\s*${span})*)(?![\w:–—-]|\.\.)`, "g");
function locations(text, where) {
  return text.replace(citation, (_, file, list) => {
    check(where, root, file, list.split(","));
    return "";
  });
}

function markdown(text, dir, id) {
  text.split(/\r\n?|\n/).forEach((line, i) => {
    const where = `${id}:${i + 1}`;
    const rest = line.replace(/\]\(([^()]*)\)/g, (_, target) => {
      const [name, anchor] = target.split(/#(.*)/);
      if (name.includes("?") || (anchor != null && !/^L\d+(?:-L?\d+)?$/.test(anchor)))
        issue(where, "unverified link, use a path and optional #Lx-Ly");
      else {
        try {
          const path = decodeURIComponent(name);
          links++;
          check(where, dir, path, anchor ? [anchor] : []);
        } catch { issue(where, "invalid link encoding"); }
      }
      return "]";
    });
    const extra = locations(rest, where);
    if (/\]\(|(?<!\w)\[[^[\]]+\]\[|^\s*\[[^\]]+\]:|\.[a-zA-Z]\w*(?::L?\d|#L\d)/.test(extra))
      issue(where, "unparsed link or location");
  });
}

for (const [i, input] of inputs.entries()) {
  const id = `input[${i + 1}]`;
  const before = spans;
  try {
    const dir = realpathSync(dirname(resolve(input)));
    if (!lstatSync(input).isFile()) throw Error();
    const text = readFileSync(input, "utf8");
    if (/\.md$/i.test(input)) markdown(text, dir, id);
    else if (/\.json$/i.test(input)) {
      const { sources } = JSON.parse(text);
      if (!Array.isArray(sources)) issue(id, "missing sources array");
      else sources.forEach((source, j) => {
        const where = `${id}:sources[${j}].at`;
        const at = source?.at;
        const rest = typeof at === "string" ? locations(at, where) : at;
        if (rest === at) issue(where, "expected path:line or range");
        else if (/[^\s,·;]/.test(rest)) issue(where, "unverified extra text in source location");
      });
    } else issue(id, "expected .md or .json");
  } catch { issue(id, "cannot read input or parse review JSON"); }
  if (spans === before) issue(id, "no verified source line evidence");
}
console.log(`Inputs ${inputs.length}, ${links} links, ${spans} in-bounds spans, ${issues} issues. Paths and line bounds only. Claims and diffs unchecked.`);
if (issues) process.exitCode = 1;
