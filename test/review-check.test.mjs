// Offline, with a project and private output beside one another.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../skills/validation-review/check.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "review-check-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const root = join(dir, "project"), output = join(dir, "output");
mkdirSync(join(root, "src"), { recursive: true });
mkdirSync(output);
writeFileSync(join(root, "src/a.js"), "throw Error('SECRET')\r\nsecond\r\nthird\r\n");
writeFileSync(join(root, "a b.txt"), "last");
writeFileSync(join(root, "empty.py"), "");
writeFileSync(join(output, "page.html"), "SECRET");
writeFileSync(join(dir, "private.js"), "SECRET");
const spec = (...ats) => ({ mode: "review", sources: ats.map(at => ({ at })) });
function run(...items) {
  const files = items.map((item, i) => {
    const md = typeof item === "string";
    const file = join(output, i + (md ? ".md" : ".json"));
    writeFileSync(file, md ? item : JSON.stringify(item));
    return file;
  });
  const result = spawnSync(process.execPath, [cli, root, ...files], { encoding: "utf8", timeout: 3000 });
  const log = result.stderr + result.stdout;
  assert.doesNotMatch(log, /SECRET|private\.js|review-check-/);
  return { code: result.status, log };
}

test("resolve Markdown links from the reply, citations and JSON from the project", () => {
  const result = run("items[0][\"id\"] [page](page.html) [source](../project/src/a.js#L1-L3)\n[one](../project/a%20b.txt#L1) `src/a.js:1, 2–3`",
    spec("src/a.js:1-3", "src/a.js:3"));
  assert.equal(result.code, 0, result.log);
  assert.match(result.log, /3 links, 6 in-bounds spans, 0 issues/);
  assert.match(result.log, /Claims and diffs unchecked/);
});

test("zero, reversed and past EOF include both range endpoints, no extra trailing line", () => {
  const result = run("src/a.js:1\nsrc/a.js:3-2\n[bad](../project/src/a.js#L3-L4)\nempty.py:1",
    spec("src/a.js:0", "src/a.js:1, 4", "src/a.js:3"));
  assert.equal(result.code, 1);
  assert.match(result.log, /input\[1\]:2: invalid lines 3-2/);
  assert.match(result.log, /input\[1\]:3: invalid lines 3-4 \(file has 3\)/);
  assert.match(result.log, /file has 0/);
  assert.match(result.log, /sources\[0\].at: invalid lines 0-0/);
  assert.match(result.log, /sources\[1\].at: invalid lines 4-4/);
});

test("missing, malformed and unsupported targets fail even alongside valid evidence", () => {
  for (const bad of ["[file](missing.html)", "absent.ts:1", "[x](../project/src/a.js#bad)", "[x](%ZZ)", "[x](unfinished", "[note][source]", "src/a.js:3-?"])
    assert.equal(run("src/a.js:1 " + bad).code, 1, bad);
  for (const at of ["untagged", undefined, "main:src/a.js:1", "src/a.js:1 @ revision"])
    assert.equal(run(spec("src/a.js:1", at)).code, 1);
});

test("each input needs its own evidence, including Markdown with only a page", () => {
  for (const item of ["[page](page.html)", "SECRET", spec(), {}]) {
    const result = run("src/a.js:1", item);
    assert.equal(result.code, 1);
    assert.match(result.log, /input\[2\]: no verified source line evidence/);
  }
});

test("reject external, absolute, escaping and symlinked targets without echoing them", () => {
  symlinkSync(join(dir, "private.js"), join(root, "alias.js"));
  symlinkSync(dir, join(root, "away"), "dir");
  symlinkSync(join(dir, "private.js"), join(output, "alias.html"));
  for (const target of ["https://example.test/SECRET", "file:///private.js", "//host/SECRET", "/private.js", "../private.js",
    "%2e%2e/private.js", "../project/alias.js#L1", "../project/away/private.js", "alias.html", "../project/away/../src/a.js"]) {
    const result = run(`src/a.js:2 [SECRET](${target})`);
    assert.equal(result.code, 1, target);
  }
  assert.equal(run(spec("../private.js:1")).code, 1);
});
