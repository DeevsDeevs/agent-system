import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PEEK = fileURLToPath(new URL("../skills/diagnose/peek.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "peek-"));
const file = (name, text) => {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
};
const HARD_CAP = 9000; // bytes: the content budget plus the few header and footer lines
const peek = (...args) => {
  const out = execFileSync("node", [PEEK, ...args], { encoding: "utf8" });
  assert.ok(Buffer.byteLength(out) <= HARD_CAP, `${args.slice(1).join(" ")}: ${Buffer.byteLength(out)} bytes`);
  return out;
};
const refuse = (...args) => spawnSync("node", [PEEK, ...args], { encoding: "utf8", timeout: 10_000 });
const info = (n) => `2030-01-02T10:00:00Z INFO step ${n} ok`;
const many = (count, special = {}) => Array.from({ length: count }, (_, i) => special[i + 1] ?? info(i + 1)).join("\n") + "\n";

test("the first view shows the first and last error-word lines with numbers, context and the end", () => {
  const log = file("app.log", many(400, {
    200: "2030-01-02T10:03:19Z ERROR upload failed: connection refused",
    201: "    at send (uploader.js:88:13)",
    350: "FATAL out of memory, exit code 137",
  }));
  const out = peek(log);
  assert.match(out, /^peek app\.log: 400 lines, /);
  assert.match(out, /signs by pattern, not a diagnosis: 1 fatal-level, 1 error-level .*, 0 other word matches/);
  assert.match(out, /-- first strong sign \(error-level sign\)\n\s+198\| .*\n\s+199\| .*\n\s+200\| .*connection refused\n\s+201\|     at send/);
  assert.match(out, /-- first fatal-level sign\n\s+348\| .*\n\s+349\| .*\n\s+350\| FATAL out of memory/);
  assert.match(out, /-- end of file\n\s+396\| /);
  assert.match(out, /\n\s+400\| .*step 400 ok\n/);
  assert.match(out, /hidden by pattern only, not guaranteed\. The file is unchanged\.\n$/);
  assert.equal(out, peek(log), "the same file gives the same view");
});

test("no signs: says so and shows the end, and '0 errors' is not counted", () => {
  const out = peek(file("quiet.log", many(30, { 12: "summary: 0 errors, failed=0, no failures" })));
  assert.match(out, /no signs of trouble found by pattern; showing the end/);
  assert.match(out, /\n\s+26\| .*\n\s+27\| /);
  assert.doesNotMatch(out, /\s12\| /);
});

test("--find is literal and case-insensitive, counts all matches and shows a bounded number", () => {
  const log = file("find.log", many(200, { 7: "cost was $5.00 (a+b)* total", 90: "COST WAS $5.00 (A+B)* again" }));
  const out = peek(log, "--find", "$5.00 (a+b)*", "-C", "1");
  assert.match(out, /\n2 lines contain the search text\n/);
  assert.ok(!out.split("\n")[1].includes("$5.00"), "the search text is not echoed");
  assert.match(out, /\n\s+6\| .*\n\s+7\| cost was .*\n\s+8\| .*\n\s+\.\.\.\| lines 9-88 not shown\n\s+89\| .*\n\s+90\| COST WAS/);
  assert.match(peek(log, "--find", "nowhere"), /\n0 lines contain the search text\n/);

  const noisy = peek(file("noisy.log", many(500).replaceAll("ok", "retry")), "--find", "retry", "-C", "0");
  assert.match(noisy, /500 lines contain the search text; showing the first 20/);
  assert.equal(noisy.split("\n").filter((l) => /^\s+\d+\| /.test(l)).length, 20);
});

test("--lines gives a slice, clips a long range and says how to continue", () => {
  const log = file("slice.log", many(300));
  const slice = peek(log, "--lines", "120-122");
  assert.deepEqual(slice.split("\n").filter((l) => /^\s+\d+\| /.test(l)).map((l) => Number(l.split("|")[0])), [120, 121, 122]);
  assert.match(peek(log, "--lines", "50", "-C", "2"), /\n\s+48\| .*\n\s+49\| .*\n\s+50\| .*\n\s+51\| .*\n\s+52\| /);
  const long = peek(log, "--lines", "1-300");
  assert.match(long, /lines 81-300 of this request not shown \(at most 80 lines and about 8 KB per call\): continue with --lines 81-300/);
  assert.match(peek(log, "--lines", "900"), /line 900 is past the end \(300 lines\)/);
  // The suggested continuation is always a range that exists.
  const short = file("short.log", many(100));
  assert.match(peek(short, "--lines", "1-80", "-C", "20"), /continue with --lines 81-100\n/);
  assert.doesNotMatch(peek(short, "--lines", "41-100", "-C", "20"), /continue with/);
  assert.match(peek(short, "--lines", "1-100"), /continue with --lines 81-100\n/);
  peek(short, "--lines", "81-100");
});

test("output stays small on a pathological single line and says what was cut", () => {
  const log = file("huge.log", `start\n${"x".repeat(3_000_000)} ERROR deep inside\nend\n`);
  for (const args of [[log], [log, "--lines", "1-3"], [log, "--find", "x"]]) {
    const out = peek(...args);
    assert.match(out, /…\[\+\d+ bytes\]/);
    assert.match(out, /1 lines are longer than 256 KiB: only their first 256 KiB were read and searched/);
  }
  const wide = peek(file("wide.log", many(100).replaceAll("ok", "y".repeat(250))), "--lines", "1-80");
  assert.match(wide, /lines \d+-80 of this request not shown .*: continue with --lines \d+-80\n/);
});

test("values that look like secrets are hidden, in text and across a key block", () => {
  const secrets = ["abcDEF123456ghiJKL7890mnop", "hunter2", "tok_live_998877", "swordfish", "MIIEvFictional", "riley", "sam@example.test", "9f8e7d6c5b4a39281706f5e4d3c2b1a0ffee", "sid-4455", "k3y-v4lue"];
  const log = file("secrets.log", [
    "ERROR request failed",
    "Authorization: Bearer abcDEF123456ghiJKL7890mnop",
    "url=https://riley:hunter2@api.example.test/v1/items?token=tok_live_998877&page=2 password=swordfish",
    'config {"db_password": "swordfish", "api-key":"k3y-v4lue"} Cookie: sid-4455',
    "-----BEGIN PRIVATE KEY-----",
    "MIIEvFictionalFictionalFictional0123456789",
    "-----END PRIVATE KEY-----",
    'inline "-----BEGIN RSA PRIVATE KEY-----\\nMIIEvFictional\\n-----END RSA PRIVATE KEY-----" done',
    "trace at /home/riley/app/run.js and /Users/riley/app/run.js for sam@example.test digest 9f8e7d6c5b4a39281706f5e4d3c2b1a0ffee",
    "kept: release-2030-01-02-build and plain_words_only_in_this_long_name stay readable",
  ].join("\n") + "\n");
  for (const out of [peek(log, "--lines", "1-10"), peek(log), peek(log, "--find", "e")]) {
    for (const secret of secrets) assert.ok(!out.includes(secret), `leaked ${secret}`);
  }
  const out = peek(log, "--lines", "1-10");
  assert.match(out, /api\.example\.test\/v1\/items\?token=\[hidden\]&page=\[hidden\]/);
  assert.match(out, /\s5\| \[key block hidden\]\n\s+6\| \[key block line hidden\]\n\s+7\| \[key block line hidden\]\n\s+8\| inline "\[key block hidden\]" done/);
  assert.match(out, /trace at ~\/app\/run\.js and ~\/app\/run\.js for \[email\] digest \[hidden 36 chars\]/);
  assert.match(out, /release-2030-01-02-build and plain_words_only_in_this_long_name stay readable/);
});

test("terminal control is stripped and a redrawn line shows its last state", () => {
  const out = peek(file("ansi.log", "\x1b[31mERROR\x1b[0m red \x1b]0;title\x07done\x08\x7fx\nloading 10%\rloading 100%\r\n"), "--lines", "1-2");
  assert.match(out, /\s1\| ERROR red donex\n\s+2\| loading 100%\n/);
  assert.doesNotMatch(out, /[\x00-\x09\x0b-\x1f\x7f]/);
});

test("JSON lines show listed fields only; --fields adds one and secret-named ones stay hidden", () => {
  const rows = Array.from({ length: 20 }, (_, i) => JSON.stringify({ ts: `t${i + 1}`, level: "info", msg: `step ${i + 1}`, customer: "Sam Fictional", request_id: `r${i + 1}` }));
  rows[9] = JSON.stringify({ ts: "t10", level: "error", msg: "payment declined", error: { name: "GatewayError", message: "upstream 502", stack: "secret-stack" }, api_key: "k-123456", customer: "Sam Fictional", request_id: "r10" });
  const log = file("events.jsonl", rows.join("\n") + "\n");
  const out = peek(log);
  assert.match(out, /0 fatal-level, 1 error-level/);
  assert.match(out, /\s10\| ts="t10" level="error" msg="payment declined" error=\{name="GatewayError" message="upstream 502"\} \(\+3 not shown: api_key, customer, request_id\)/);
  for (const hidden of ["Sam Fictional", "k-123456", "secret-stack", "r10"]) assert.ok(!out.includes(hidden), `leaked ${hidden}`);
  assert.match(peek(log, "--find", "sam fictional", "-C", "0"), /20 lines contain[\s\S]*\(match is in a field not shown\)/);
  const more = peek(log, "--lines", "10", "--fields", "request_id,api_key");
  assert.match(more, /request_id="r10" api_key=\[hidden\] \(\+1 not shown: customer\)/);
});

test("only a regular text file is read, and it is left untouched", () => {
  const log = file("keep.log", many(50, { 20: "ERROR boom" }));
  const before = { hash: createHash("sha256").update(readFileSync(log)).digest("hex"), mtime: statSync(log).mtimeMs };
  peek(log);
  peek(log, "--find", "boom");
  assert.deepEqual({ hash: createHash("sha256").update(readFileSync(log)).digest("hex"), mtime: statSync(log).mtimeMs }, before);

  const link = join(dir, "link.log");
  symlinkSync(log, link);
  assert.match(peek(link), /^peek link\.log: 50 lines/);

  const fifo = join(dir, "pipe");
  execFileSync("mkfifo", [fifo]);
  for (const [args, message] of [
    [[fifo], /not a regular file/],
    [[dir], /not a regular file/],
    [["/dev/null"], /not a regular file/],
    [[join(dir, "missing.log")], /no such file/],
    [[file("blob.bin", Buffer.from([1, 2, 0, 3]))], /looks binary/],
    [[log, "--lines", "0"], /--lines takes N or A-B/],
    [[log, "--find", "a", "--lines", "1"], /not both/],
    [[log, "--exec", "id"], /unknown option/],
    [[], /which file/],
  ]) {
    const result = refuse(...args);
    assert.equal(result.status, 2, args.join(" "));
    assert.match(result.stderr, message);
    assert.equal(result.stdout, "");
  }
});

test("a file without a final newline, an empty file and CRLF are counted right", () => {
  assert.match(peek(file("nonl.log", "one\ntwo ERROR")), /^peek nonl\.log: 2 lines[\s\S]*\s2\| two ERROR\n/);
  assert.match(peek(file("empty.log", "")), /^peek empty\.log: 0 lines, 0 B\nno signs of trouble/);
  assert.match(peek(file("crlf.log", "a\r\nb\r\n"), "--lines", "1-2"), /\s1\| a\n\s+2\| b\n/);
});

test("strong signs outrank word matches: the one ERROR among many harmless alarm words is shown", () => {
  const special = { 4000: "2030-01-02T10:00:00Z ERROR cache write rejected: disk quota exceeded" };
  for (let i = 10; i < 9000; i += 100) special[i] = `2030-01-02T10:00:00Z INFO retry policy: fail fast disabled, error budget ${i}, 0 errors`;
  const out = peek(file("decoys.log", many(9000, special)));
  assert.match(out, /0 fatal-level, 1 error-level .*, 90 other word matches/);
  assert.match(out, /-- first strong sign \(error-level sign\)\n(?:.*\n){2}\s+4000\| .*disk quota exceeded/);
  assert.ok(Buffer.byteLength(out) < 3000);

  const cause = peek(file("cause.log", many(3000, { 500: "ERROR config missing key region", 2900: "FATAL giving up", ...Object.fromEntries(Array.from({ length: 300 }, (_, i) => [600 + i, "ERROR request dropped"])) })));
  assert.match(cause, /1 fatal-level, 301 error-level/);
  assert.match(cause, /first strong sign \(error-level sign\)\n(?:.*\n){2}\s+500\| ERROR config missing key region/);
  assert.match(cause, /-- first fatal-level sign\n(?:.*\n){2}\s+2900\| FATAL giving up/);
});

test("a traceback is followed to its last line, with the middle frames left out", () => {
  const frames = Array.from({ length: 12 }, (_, i) => `  File "app/mod${i}.py", line ${i + 3}, in step${i}\n    run(step${i})`);
  const trace = ["Traceback (most recent call last):", ...frames.join("\n").split("\n"), "ValueError: batch size must be positive", info("after")];
  const log = file("trace.log", [...Array.from({ length: 50 }, (_, i) => info(i + 1)), ...trace, ...Array.from({ length: 50 }, (_, i) => info(i + 100))].join("\n") + "\n");
  for (const out of [peek(log), peek(log, "--find", "traceback")]) {
    assert.match(out, /\s51\| Traceback \(most recent call last\):\n\s+52\|   File "app\/mod0\.py", line 3, in step0\n\s+53\|     run\(step0\)\n\s+\.\.\.\| lines 54-73 not shown\n\s+74\|   File "app\/mod11\.py", line 14, in step11\n\s+75\|     run\(step11\)\n\s+76\| ValueError: batch size must be positive/);
  }
  const java = peek(file("java.log", [info(1), "2030-01-02 ERROR job crashed", "java.lang.IllegalStateException: pool closed", ...Array.from({ length: 30 }, (_, i) => `\tat com.example.Pool.take(Pool.java:${i})`), "Caused by: java.io.IOException: socket reset", "\tat com.example.Net.read(Net.java:9)", info(2), info(3)].join("\n") + "\n"));
  assert.match(java, /IllegalStateException: pool closed\n(?:.*Pool\.take.*\n){2}-- last error-level sign\n(?:.*Pool\.take.*\n){2}\s+34\| Caused by: java\.io\.IOException: socket reset/);
  assert.equal(java.split("\n").filter((l) => l.includes("Pool.take")).length, 4, "30 frames: the first two and the last two");
});

test("HTTP 5xx, non-zero exits and named errors count as strong signs; 2xx and exit 0 do not", () => {
  const access = (n, status) => `203.0.113.${n % 250} - - [02/Jan/2030:10:00:00 +0000] "GET /items/${n} HTTP/1.1" ${status} 512`;
  const out = peek(file("access.log", Array.from({ length: 2000 }, (_, i) => access(i, i >= 1200 && i < 1230 ? 503 : 200)).join("\n") + "\n"));
  assert.match(out, /0 fatal-level, 30 error-level/);
  assert.match(out, /first strong sign \(error-level sign\)\n(?:.*\n){2}\s+1201\| .* 503 512/);
  assert.match(out, /-- last error-level sign\n(?:.*\n){2}\s+1230\| /);
  const mixed = peek(file("mixed.log", ["build exited with code 0", "status=200 ok", "upstream status=502", "worker exited with code 3", "TypeError: x is not a function", "process 12 was killed", "saw 500 items, port 5030"].join("\n") + "\n"));
  assert.match(mixed, /1 fatal-level, 3 error-level .*, 0 other word matches/);
});

test("JSON rows: 5xx status, failure outcomes (also nested), counts and codes are signs and are shown", () => {
  const row = (i, extra = {}) => JSON.stringify({ ts: `t${i}`, level: "info", msg: "request done", status: 200, tenant: "acme", ...extra });
  const rows = Array.from({ length: 300 }, (_, i) => row(i + 1));
  rows[99] = row(100, { status: 503, upstream: "billing" });
  rows[149] = row(150, { event: { outcome: "failure", reason: "quota exceeded", actor: "Sam Fictional" } });
  rows[199] = JSON.stringify({ ts: "t200", level: "error", msg: "write failed", err_code: "E_DISK_FULL", errno: 28, note: "Sam Fictional" });
  rows[249] = row(250, { failed: 3, retries: 2, result: "Sam Fictional said no" });
  const log = file("signs.jsonl", rows.join("\n") + "\n");
  const out = peek(log);
  assert.match(out, /0 fatal-level, 4 error-level/);
  assert.match(out, /\s100\| .*status=503 upstream="billing" \(\+1 not shown: tenant\)/);
  assert.match(out, /-- last error-level sign\n(?:.*\n){2}\s+250\| .*result=\[text not shown\] status=200 failed=3 retries=2/);
  const middle = peek(log, "--lines", "150-200").split("\n");
  assert.match(middle.find((l) => /^\s+150\|/.test(l)), /event\.outcome="failure" event\.reason="quota exceeded" status=200 \(\+1 not shown: tenant\)/);
  assert.match(middle.find((l) => /^\s+200\|/.test(l)), /level="error" msg="write failed" err_code="E_DISK_FULL" errno=28 \(\+1 not shown: note\)/);
  for (const text of [out, middle.join("\n")]) assert.ok(!text.includes("Sam Fictional"), "an unlisted or free-text value was shown");

  const clean = peek(file("clean.jsonl", [row(1), row(2), JSON.stringify({ ts: "t3", level: "info", msg: "drain complete", failed: 0, errors: 0, outcome: "success" })].join("\n") + "\n"));
  assert.match(clean, /no signs of trouble found by pattern/);
  assert.match(clean, /\s3\| .*msg="drain complete" outcome="success" failed=0 errors=0/);
});

test("a JSON row is read as fields only when it was read whole; a longer one is not guessed at", () => {
  const row = (blob) => JSON.stringify({ ts: "t2", level: "info", blob, secret: { message: "nested-secret-text", level: "fatal" }, api_key: "k-998877", customer: "Sam Fictional", reason: "upstream closed the stream", status: 502 });
  const lines = (blob) => [JSON.stringify({ ts: "t1", level: "info", msg: "start" }), row(blob), JSON.stringify({ ts: "t3", level: "info", msg: "end" })].join("\n") + "\n";
  const whole = peek(file("long.jsonl", lines("A1b2".repeat(40_000))));
  assert.match(whole, /0 fatal-level, 1 error-level/);
  assert.match(whole, /\s2\| ts="t2" level="info" reason="upstream closed the stream" status=502 \(\+4 not shown: blob, secret, api_key, customer\)/);

  const log = file("longer.jsonl", lines("A1b2".repeat(70_000)));
  for (const out of [peek(log), peek(log, "--lines", "1-3"), peek(log, "--find", "a1b2a1b2")]) {
    assert.match(out, /\s2\| \[JSON row of \d+ bytes: too long to read as fields, not shown\]/);
    for (const hidden of ["nested-secret-text", "Sam Fictional", "k-998877", "A1b2A1b2", "upstream closed"]) assert.ok(!out.split("\n").slice(2).join("\n").includes(hidden), `leaked ${hidden}`);
  }
  const first = peek(log);
  assert.match(first, /no signs of trouble found by pattern/, "a nested level is not taken for the row's level");
  assert.match(first, /1 JSON rows are longer than 256 KiB and were not read as fields or ranked/);
});

test("the byte cap holds for wide characters, and matches win over context when space is short", () => {
  for (const [name, ch] of [["cjk", "界"], ["emoji", "😀"], ["ascii", "x y "]]) {
    const log = file(`${name}.log`, Array.from({ length: 80 }, (_, i) => `row ${i + 1} ${ch.repeat(300)}`).join("\n") + "\n");
    const out = peek(log, "--lines", "1-80");
    assert.doesNotMatch(out, /�/, "no character is cut in half");
    for (const line of out.split("\n")) assert.ok(Buffer.byteLength(line) <= 480, `${name}: a line of ${Buffer.byteLength(line)} bytes`);
    assert.match(out, /continue with --lines \d+-80\n/);
    peek(log);
    peek(log, "--find", "row", "-C", "20");
  }
  const json = file("wide.jsonl", Array.from({ length: 80 }, (_, i) => JSON.stringify({ msg: "界".repeat(300), reason: "😀".repeat(200), api_key: "k-1", note: "n" })).join("\n") + "\n");
  peek(json, "--lines", "1-80");

  const rows = Array.from({ length: 400 }, (_, i) => `filler ${i + 1} ${"w ".repeat(180)}`);
  for (const at of [50, 120, 190, 260, 330]) rows[at] = `MARK-${at} found here`;
  const found = peek(file("budget.log", rows.join("\n") + "\n"), "--find", "mark-", "-C", "20");
  for (const at of [50, 120, 190, 260, 330]) assert.ok(found.includes(`MARK-${at} found here`), `match ${at} was dropped for context`);
  assert.match(found, /context lines left out to stay within about 8 KB: see them with --lines A-B/);
});

test("a search never shows hidden text around its match, and does not echo the search text", () => {
  const log = file("focus.log", `${"word ".repeat(46)}password="aaa FOCUSMARK bbb" tail\nplain FOCUSMARK here\n${"pad ".repeat(400)}token=xyzFOCUSMARKxyz end\n`);
  const out = peek(log, "--find", "FOCUSMARK", "-C", "0");
  const body = out.split("\n").filter((l) => /^\s+\d+\| /.test(l));
  assert.equal(body.length, 3);
  assert.match(body[0], /\(match is in text not shown\)/);
  assert.ok(!body[0].includes("FOCUSMARK") && !body[0].includes("aaa") && !body[0].includes("bbb"));
  assert.match(body[1], /plain FOCUSMARK here/);
  assert.ok(!body[2].includes("FOCUSMARK") && !body[2].includes("xyz"));
  assert.ok(!out.split("\n")[1].includes("FOCUSMARK"));
});

test("JSON of unusual shape neither crashes nor misleads", () => {
  const deep = `{"level":${"[".repeat(3000)}${"]".repeat(3000)},"msg":"deep"}`;
  const log = file("odd.jsonl", ['{"level":{"toString":1},"msg":"object level"}', deep, '{"status":{"valueOf":1},"result":["failed"],"msg":"odd status"}', '{"http.response.status_code":503,"msg":"flat dotted key"}', '   {"level":"error","msg":"indented row","auth":{"user":"sam","pw":"p4ss"}}', '{"level":"info","msg":"fine"}'].join("\n") + "\n");
  const out = peek(log);
  assert.match(out, /0 fatal-level, 2 error-level/);
  assert.match(out, /\s4\| msg="flat dotted key" http\.response\.status_code=503/);
  assert.match(out, /\s5\| level="error" msg="indented row" \(\+1 not shown: auth\)/);
  const all = peek(log, "--lines", "1-6");
  assert.match(all, /\s1\| msg="object level" \(\+1 not shown: level\)/);
  assert.match(all, /\s2\| msg="deep" \(\+1 not shown: level\)/);
  for (const hidden of ["sam", "p4ss"]) assert.ok(!all.includes(hidden));
});

test("indented multi-line JSON shows listed scalars and field names only", () => {
  const log = file("pretty.json", JSON.stringify({ level: "error", msg: "login failed", auth: { user: "sam", note: "free text here", list: ["alpha-item", 42] }, customer: "Sam Fictional", status: 503 }, null, 2) + "\n");
  const out = peek(log, "--lines", "1-20");
  assert.match(out, /\s2\| level="error"\n\s+3\| msg="login failed"\n\s+4\| auth: \{\n\s+5\| user=\[not shown\]\n\s+6\| note=\[not shown\]\n\s+7\| list: \[\n\s+8\| \[value not shown\]\n\s+9\| \[value not shown\]/);
  assert.match(out, /customer=\[not shown\]\n\s+\d+\| status=503/);
  for (const hidden of ["sam", "free text", "alpha-item", "Sam Fictional", "42"]) assert.ok(!out.split("\n").slice(1).join("\n").includes(hidden), `leaked ${hidden}`);
  assert.match(peek(log), /0 fatal-level, 2 error-level/);
});

test("an anchored lowercase 'panic:' is fatal-level; the word inside a sentence is not", () => {
  const out = peek(file("go.log", many(60, { 20: "note: do not panic: this is expected", 40: "panic: runtime error: index out of range [5] with length 3", 41: "", 42: "goroutine 1 [running]:" })));
  assert.match(out, /1 fatal-level, 0 error-level .*, 1 other word matches/);
  assert.match(out, /-- first strong sign \(fatal-level sign\)\n(?:.*\n){2}\s+40\| panic: runtime error/);
});

test("service and upstream show as plain names on sign rows only", () => {
  const row = (extra) => JSON.stringify({ level: "info", msg: "call done", status: 200, ...extra });
  const log = file("names.jsonl", [
    row({ service: "checkout", upstream: "billing-api" }),
    row({ status: 503, service: "checkout", upstream: "billing-api.internal" }),
    row({ status: 502, service: "Sam Fictional's shop", upstream: "https://user:pw@host.example.test/x?k=v" }),
    row({ status: 504, service: "a".repeat(60), upstream: "abcDEF123456ghiJKL7890mnopQRS12345" }),
  ].join("\n") + "\n");
  const out = peek(log, "--lines", "1-4").split("\n");
  assert.match(out[1], /status=200 \(\+2 not shown: service, upstream\)$/);
  assert.match(out[2], /status=503 service="checkout" upstream="billing-api\.internal"$/);
  assert.match(out[3], /status=502 service=\[text not shown\] upstream=\[text not shown\]$/);
  assert.match(out[4], /status=504 service=\[text not shown\] upstream=\[text not shown\]$/);
});

test("a rare message survives repeated lines without relying on the language or leaking separate tokens", () => {
  const values = Array.from({ length: 200 }, (_, i) => "[" + i + "] copie terminée");
  values[16] = "using token DemoValueLongEnoughToHide";
  values[112] = "fichier: vérification interrompue (ligne 37)";
  values[153] = "library@2.4.0 conflicts with library@1.2.0";
  const out = peek(file("repeated.log", values.join("\n")));
  assert.match(out, /unusual line format/);
  assert.match(out, /113\| fichier: vérification interrompue/);
  assert.match(out, /library@2\.4\.0/);
  assert.doesNotMatch(out, /DemoValueLongEnoughToHide/);
  assert.match(out, /200\|/);
});

test("nested JSON values can be requested by identifier and a distant search cannot start mid-value", () => {
  const input = file("json-fields.log", JSON.stringify({ text: "done", detail: { used: 700, token: "discard" }, exit: 0 }));
  assert.match(peek(input, "--fields", "detail.used,detail.token"), /text="done" exit=0 detail.used=700 detail.token=\[hidden\]/);
  assert.doesNotMatch(peek(input), /700|discard/);
  assert.equal(refuse(input, "--fields", "word\nmore").status, 2);
  const long = file("long-field.log", 'password="' + 'inside '.repeat(400) + 'HIDDENMARK here"');
  assert.doesNotMatch(peek(long, "--find", "HIDDENMARK"), /HIDDENMARK/);
});

test("a flat ok:false or http 4xx/5xx is a sign; hidden fields are named and no view claims they were checked", () => {
  const row = (i, extra = {}) => JSON.stringify({ ts: `t${i}`, event: "deploy.step", ok: true, http: 200, user: "sam", ...extra });
  const rows = Array.from({ length: 200 }, (_, i) => row(i + 1));
  rows[119] = row(120, { event: "deploy.push", ok: false, http: 401, hint: "scope lacks deploy-write", token: "tok_live_445566" });
  const log = file("push.jsonl", rows.join("\n") + "\n");
  const out = peek(log);
  assert.match(out, /0 fatal-level, 1 error-level/);
  assert.match(out, /\s120\| ts="t120" event="deploy\.push" ok=false http=401 \(\+3 not shown: user, hint, token\)/);
  assert.match(out, /Inspect safe omitted fields with --lines N --fields name1,name2/);
  for (const hidden of ["scope lacks", "tok_live_445566", "sam"]) assert.ok(!out.includes(hidden), `shown by default: ${hidden}`);
  const more = peek(log, "--lines", "120", "--fields", "hint,token");
  assert.match(more, /hint="scope lacks deploy-write" token=\[hidden\] \(\+1 not shown: user\)/);

  // ok:true, http 2xx/3xx and a non-boolean ok are not signs; the view does not call the file clean.
  const calm = peek(file("calm.jsonl", [row(1), row(2, { http: 302 }), row(3, { ok: "false-positive", http: "n/a" })].join("\n") + "\n"));
  assert.match(calm, /no signs of trouble found by pattern in the fields that are read \(fields listed as not shown were not checked\); showing the end/);
  assert.match(peek(file("plain-calm.log", many(20))), /no signs of trouble found by pattern; showing the end/);
  assert.match(peek(file("kv.log", many(30, { 9: "step=push ok=false http=403 peer=mirror-2", 12: "step=pull ok=true http=200" }))), /0 fatal-level, 1 error-level/);
});

test("valid pretty-printed JSON: listed scalars rank and show, other fields are named and can be asked for", () => {
  const items = [
    { ts: "t1", result: "accepted", ok: true, http: 200, source: "feed-a", why: "fresh" },
    { ts: "t2", result: "rejected", ok: false, http: 422, source: "feed-b", why: "schema mismatch in price", token: "tok_live_778899" },
    { ts: "t3", result: "accepted", ok: true, http: 200, source: "feed-c", why: "fresh" },
  ];
  const text = JSON.stringify(items, null, 2) + "\n";
  assert.deepEqual(JSON.parse(text), items, "the fixture is valid JSON");
  const log = file("pretty-valid.json", text);
  const out = peek(log);
  assert.match(out, /signs by pattern, not a diagnosis: 0 fatal-level, 2 error-level/);
  assert.match(out, /result="rejected"\n\s+\d+\| ok=false\n(?:-- .*\n)?\s+\d+\| http=422\n\s+\d+\| source=\[not shown\]\n\s+\d+\| why=\[not shown\]/);
  assert.match(out, /Inspect safe omitted fields/);
  for (const hidden of ["feed-b", "schema mismatch", "tok_live_778899"]) assert.ok(!out.includes(hidden), `shown by default: ${hidden}`);
  const more = peek(log, "--lines", "10-18", "--fields", "source,why,token");
  assert.match(more, /source="feed-b"\n\s+\d+\| why="schema mismatch in price"\n\s+\d+\| token=\[hidden\]/);
});

test("a short row after oversized rows cannot hide the continuation of an explicit slice", () => {
  const log = file("mixed.log", ("x".repeat(390) + "\n").repeat(28) + "last\n");
  const out = peek(log, "--lines", "1-29");
  const ids = [...out.matchAll(/^\s*(\d+)\|/gm)].map(m => Number(m[1]));
  assert.deepEqual(ids, Array.from({ length: ids.length }, (_, i) => i + 1));
  assert.ok(ids.length > 0 && ids.length < 28);
  const rest = `${ids.length + 1}-29`;
  assert.ok(out.includes("continue with --lines " + rest));
  assert.match(peek(log, "--lines", rest), /29\| last/);
});
