// A world survives across commands so a sender's ledger can be checked against a recipient's.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const cli = fileURLToPath(new URL("../skills/tower/tower.mjs", import.meta.url));
const term = (address, role, labels = {}, extra = {}) => ({
  address, state: "live", status: { state: "working", app: "codex" }, turn: 3, pid: 37, created_ms: 100,
  parent: null, keep: false, foreground: { pid: 37, argv: ["codex"] }, argv: ["env", "LANG=C", "codex"],
  labels: { "task.id": "x2", "task.role": role, ...labels }, ...extra,
});
const state = state => ({ app: "codex", state });
const worker = (extra = {}) => term("t3", "worker", {}, { parent: "t2", ...extra });
const lead = () => term("t2", "lead", { "task.area": "home", "task.project": "books" });
const eye = () => term("t1", null, { "tower.eye": "1", "tower.area": "home" }, { labels: { "tower.eye": "1", "tower.area": "home" } });

function world(t, terms = [lead(), worker()]) {
  const dir = mkdtempSync(join(tmpdir(), "delivery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "terms.json"), log = join(dir, "calls.log"), config = join(dir, "config.json");
  const save = rows => writeFileSync(file, JSON.stringify(rows));
  const read = () => JSON.parse(readFileSync(file, "utf8"));
  copyFileSync(new URL("fake-tower-hc.mjs", import.meta.url), join(dir, "hc"));
  chmodSync(join(dir, "hc"), 0o700);
  writeFileSync(config, JSON.stringify({ areas: [{ id: "home", default: true }, { id: "away", machines: ["box"] }] }));
  save(terms);
  function run(as, args, extra) {
    writeFileSync(log, "");
    const env = { PATH: dir + ":" + process.env.PATH, FAKE: dir, HC_TERMINAL_ID: as,
      TOWER_CONFIG: config, TOWER_AREA: as === "t1" ? "home" : "", ...extra };
    const r = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", env });
    const calls = readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(s => JSON.parse(s));
    return { code: r.status, out: r.stdout, err: r.stderr, calls, sends: calls.filter(c => c[0] === "send") };
  }
  return { run, read, save, dir, config };
}

test("pending guide refresh is a separate note, never a new message or an answer to a question", t => {
  const pending = { "tower.guides": "pending:123456abcdef" };
  const leadNow = lead();
  Object.assign(leadNow.labels, pending);
  const { run, read, save } = world(t, [eye(), leadNow]);
  const words = "Check the changed line.";
  const send = () => run("t1", ["send", "x2", "t2", words]);
  const first = send();
  assert.equal(first.sends.length, 1);
  assert.ok(first.sends[0].at(-1).startsWith(words + "\n\n[Tower receipt."));
  assert.match(first.sends[0].at(-1), /tower\.mjs sync/);
  assert.match(run("t1", ["tasks", "--area", "home"]).out, /guides pending/);
  const rows = read();
  rows[1].labels["task.ask"] = "Keep this decision?";
  save(rows);
  assert.deepEqual(send().sends, []);
  const refresh = run("t2", ["sync"]);
  assert.equal(refresh.code, 0, refresh.err);
  assert.match(refresh.out, /# Lead\n/);
  assert.doesNotMatch(refresh.out, /# Eye\n/);
  assert.deepEqual(refresh.sends, []);
  assert.equal(read()[1].labels["task.ask"], "Keep this decision?");
  assert.match(read()[1].labels["tower.guides"], /^served:[a-f0-9]{12}$/);
  assert.ok(!run("t2", ["sync"]).calls.some(c => c[0] === "label"));
  const again = read();
  delete again[1].labels["task.ask"];
  save(again);
  assert.doesNotMatch(send().sends[0].at(-1), /tower\.mjs sync/);
  assert.match(run("t1", ["sync"]).out, /# Eye\n/);
  assert.doesNotMatch(run("t1", ["tasks", "--area", "home"]).err, /guide updated/i);
});

test("sync is local and role-specific, never writes on failure or a changed role", t => {
  const { run, save } = world(t);
  const w = run("t3", ["sync"]);
  assert.match(w.out, /# Worker\n/);
  assert.doesNotMatch(w.out, /^# (Lead|Eye)$/m);
  assert.notEqual(run("t2", ["sync", "t3"]).code, 0);
  assert.notEqual(run("t2", ["sync"], { FAKE_LABEL_FAIL: "1" }).code, 0);
  for (const x of [{ state: "finished" }, { status: null }, { labels: { "task.was": "lead" } },
    { statuses: [state("working"), null] }]) {
    save([{ ...lead(), ...x }]);
    const r = run("t2", ["sync"]);
    assert.notEqual(r.code, 0);
    assert.ok(!r.calls.some(c => c[0] === "label"));
  }
});

test("Eye message, explicit ack and file report keep separate evidence without copying text into labels", t => {
  const { run, read, dir } = world(t, [eye(), lead(), worker()]);
  const text = "--first\nThe reader's exact words.";
  const a = run("t1", ["send", "x2", "t2", text]);
  assert.equal(a.code, 0, a.err);
  const id = a.out.split(" ")[0];
  assert.match(id, /^[0-9a-f]{20}$/);
  assert.deepEqual(a.sends, [["send", "--if", "working", "--", "t2", text +
    `\n\n[Tower receipt. On reading run node ~/.agents/skills/tower/tower.mjs ack ${id}]`]]);
  const view = () => run("t1", ["tasks", "--task", "x2"]).out;
  assert.match(view(), /message t1 → t2 submitted, read unconfirmed/);
  assert.equal(run("t3", ["ack", id]).sends.length, 0);
  assert.doesNotMatch(view(), /acknowledged/);
  const receipt = run("t2", ["ack", id]);
  assert.equal(receipt.code, 0, receipt.err);
  assert.deepEqual(receipt.sends, []);
  assert.match(view(), /message t1 → t2 acknowledged/);

  const file = join(dir, "written result.md");
  assert.equal(run("t3", ["report", "--result", file, "Review complete"]).code, 2);
  writeFileSync(file, "private evidence");
  const b = run("t3", ["report", "--result", file, "Review complete"]);
  assert.equal(b.code, 0, b.err);
  assert.ok(b.sends[0].at(-1).startsWith("Review complete " + file + "\n"));
  assert.match(view(), /report t3 → t2 submitted, read unconfirmed, file saved/);
  assert.doesNotMatch(JSON.stringify(read()), /The reader|Review complete|private evidence|written result/);
  const id2 = b.out.split(" ")[0];
  assert.equal(run("t2", ["ack", id, id2]).code, 0);
  assert.match(view(), /report t3 → t2 acknowledged, file saved/);
});

test("no input on changed or unavailable target, failed ledger, kept done or shell", t => {
  const { run, save } = world(t);
  const args = ["send", "x2", "t3", "Next check"];
  const done = state("done");
  for (const change of [
    { status: state("blocked") }, { status: state("error") }, { status: null }, { state: "finished" },
    { status: done, foreground: { pid: 38, argv: ["codex"] } }, { status: done, keep: true }, { status: done, argv: ["sh", "-c", "codex"] },
    { foreground: { argv: ["sh"] } }, { created_ms: null },
    { labels: { "task.id": "x3", "task.role": "worker" } },
    { labels: { "task.id": "x2", "task.role": "worker", "task.was": "lead" } },
    { labels: { "task.id": "x2", "task.role": "worker", "task.ask": "Choose?" } },
    { statuses: [state("idle"), state("working")] },
  ]) {
    save([lead(), worker(change)]);
    const x = run("t2", args);
    assert.notEqual(x.code, 0, JSON.stringify(change));
    assert.deepEqual(x.sends, [], JSON.stringify(change));
  }
  save([lead(), worker()]);
  assert.deepEqual(run("t2", args, { FAKE_LABEL_FAIL: "1" }).sends, []);
  save([lead(), worker({ status: done })]);
  assert.deepEqual(run("t2", args).sends[0].slice(0, 3), ["send", "--", "t3"]);
});

test("a failed send is unknown even on reconnect, and a new incarnation cannot confirm it", t => {
  const { run, read, save } = world(t, [lead(), worker({ atSend: "blocked" })]);
  const attempt = run("t2", ["send", "x2", "t3", "Read the trace"]);
  assert.equal(attempt.code, 1);
  assert.equal(attempt.sends.length, 1);
  assert.match(attempt.err, /delivery unknown/);
  const id = attempt.err.split(" ")[0];
  const view = () => run("t2", ["tasks", "--task", "x2"]);
  assert.match(view().out, /message t2 → t3 unknown/);
  const [a,b] = read();
  save([a]);
  assert.match(view().out, /message t2 unknown/);
  save([a, { ...b, created_ms: 101 }]);
  assert.equal(run("t3", ["ack", id]).code, 0);
  assert.doesNotMatch(view().out, /acknowledged/);
  save([a,b]);
  assert.equal(run("t3", ["ack", id]).code, 0);
  assert.match(view().out, /message t2 → t3 acknowledged/);
  assert.deepEqual(view().calls, [["connect"]]);
});

test("a saved file persists without any recipient and an unreadable parent receives no input", t => {
  const { run, dir } = world(t, [worker({ parent: "box/t2" })]);
  const f = join(dir, "saved.md");
  writeFileSync(f, "evidence");
  const r = run("t3", ["report", "--result", f, "Finished"]);
  assert.equal(r.code, 1);
  assert.deepEqual(r.sends, []);
  assert.match(run("t3", ["tasks", "--task", "x2"]).out, /report t3 unsent, file saved/);
  assert.equal(readFileSync(f, "utf8"), "evidence");
});

test("area boundaries hold on name collision, missing settings, duplicate owner and partial connections", t => {
  const foreign = term("box/t5", "lead", { "task.area": "away", "task.id": "home", "task.title": "PRIVATE", "task.ask": "PRIVATE?" });
  const { run, save, config } = world(t, [eye(), lead(), foreign]);
  const hidden = run("t1", ["tasks", "--task", "home"]);
  assert.equal(hidden.out, run("t1", ["tasks", "--task", "missing"]).out);
  for (const args of [["tasks"], ["tasks", "home"], ["tasks", "--area", "away"], ["send", "home", "box/t5", "Test"]]) {
    const r = run("t1", args);
    assert.doesNotMatch(r.out + r.err, /PRIVATE|box\/t5/);
    assert.deepEqual(r.sends, []);
  }
  const offline = run("t1", ["tasks"], { FAKE_MACHINES: '[{"name":"other","state":"unreachable"}]' });
  assert.match(offline.out, /Partial view.*other/);
  const collision = { ...foreign, labels: { ...foreign.labels, "task.id": "x2" } };
  save([eye(), lead(), collision]);
  assert.deepEqual(run("t1", ["send", "x2", "t2", "Test"]).sends, []);
  assert.doesNotMatch(run("t1", ["tasks", "--task", "x2"]).out, /PRIVATE|box\/t5/);
  writeFileSync(config, "{");
  assert.equal(run("t1", ["tasks", "home"]).code, 1);
  assert.deepEqual(run("t1", ["tasks", "home"]).calls, []);
  assert.notEqual(run("t1", ["tasks"], { TOWER_CONFIG: "" }).code, 0);
});

test("an explicit area conflict hides the whole task, a cross-machine child alone does not", t => {
  const local = lead();
  const remote = term("box/t3", "worker", { "task.area": "away", "task.ask": "PRIVATE" }, { name: "PRIVATE" });
  const { run, save } = world(t, [eye(), local, remote]);
  for (const opts of [[], ["--task", "x2"]]) {
    const view = run("t1", ["tasks", ...opts]);
    assert.match(view.out, /Partial view/);
    assert.doesNotMatch(view.out, /PRIVATE|box\/t3/);
  }
  delete remote.labels["task.area"];
  save([eye(), local, remote]);
  assert.match(run("t1", ["tasks", "--task", "x2"]).out, /box\/t3/);
});

test("connected with zero returned rows is ambiguous, not proof the machine is empty", t => {
  const { run } = world(t, [eye(), lead()]);
  const view = run("t1", ["tasks"], { FAKE_MACHINES: '[{"name":"other","state":"connected"}]' });
  assert.match(view.out, /Partial view.*other/);
  assert.match(view.out, /x2/);
});

test("no malformed snapshot looks like an empty queue", t => {
  const { run } = world(t);
  const packet = { id: 1, jsonrpc: "2.0", result: { machines: [], terminals: [lead()] } };
  for (const raw of ["{", "null", JSON.stringify({ ...packet, id: 2 }), JSON.stringify({ ...packet, error: {} }),
    JSON.stringify({ ...packet, result: { machines: [], terminals: [lead(), lead()] } }),
    JSON.stringify({ ...packet, result: { machines: [null], terminals: [] } })]) {
    const r = run("t2", ["tasks"], { FAKE_PACKET: raw });
    assert.equal(r.code, 1);
    assert.equal(r.out, "");
    assert.match(r.err, /unavailable/);
  }
});

test("worker acknowledgement is silent and recent history stays bounded", t => {
  const b = worker();
  b.labels["tower.brief"] = "b".repeat(20);
  for (let i=0; i<32; i++) b.labels["tower.rx." + i.toString(16).padStart(20, "0")] = String(i + 1);
  const { run, read } = world(t, [lead(), b]);
  assert.equal(run("t3", ["ack"]).code, 0);
  const row = read()[1];
  assert.equal(Object.keys(row.labels).filter(k => k.startsWith("tower.rx.")).length, 32);
  assert.match(run("t2", ["tasks"]).out, /brief t3 acknowledged/);
  assert.equal(run("t2", ["ack", "../bad"]).code, 2);
  assert.equal(run("t2", ["ack"]).code, 2);
});

test("remote foreground checks use the target machine and stop if it cannot verify the agent", t => {
  const agent = { ...worker(), address: "box/t3", pid: 41 };
  delete agent.foreground;
  const { run } = world(t, [lead(), agent]);
  const args = ["send", "x2", "box/t3", "Update?"];
  const env = name => ({ FAKE_REMOTE_PS: JSON.stringify({
    "box/41": "41 41 44 pts/18 Ss zsh", "box/44": "44 44 44 pts/18 Sl+ " + name,
  }) });
  const result = run("t2", args, env("codex"));
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.calls.filter(a => a[0] === "exec").map(a => [a[2], a[8]]), [["box","41"], ["box","44"]]);
  for (const bad of [env("sh"), {}]) assert.deepEqual(run("t2", args, bad).sends, []);
});

test("hc refusals before paste are unsent, transport failures stay unknown", t => {
  const { run } = world(t);
  for (const kind of ["blocked", "status_mismatch", "unavailable"]) {
    const r = run("t2", ["send", "x2", "t3", "Check"], { FAKE_REFUSED: kind });
    assert.equal(r.sends.length, 1);
    assert.equal(r.code, 1);
    assert.match(r.err, kind === "unavailable" ? /delivery unknown/ : /unsent/);
  }
});

test("a caller's own callback can be reconciled without listing or sending to other peers", t => {
  const b = { ...worker(), unlisted: true, address: "box/t3", argv: ["env", "LANG=C", "codex", "-m", "gpt-5", "--", "--secret"] };
  const { run, save } = world(t, [eye(), lead(), b]);
  const args = ["tasks", "--task", "x2", "--peer", "box/t3"];
  const view = run("t2", args);
  assert.equal(view.code, 0, view.err);
  assert.match(view.out, /box\/t3 · worker · working · codex · requested gpt-5/);
  assert.doesNotMatch(view.out, /--secret|LANG/);
  assert.deepEqual(view.calls.map(c => c[0]), ["connect", "get"]);
  assert.equal(run("t1", args).code, 2);
  assert.notEqual(run("t1", ["tasks"], { TOWER_AREA: "" }).code, 0);
  assert.equal(run("t2", ["tasks", "--peer", "box/t3"]).code, 2);
  assert.notEqual(run("t2", ["tasks", "--task", "z", "--peer", "box/t3"]).code, 0);
  for (const change of [{ "task.id": "z" }, { "task.area": "away" }, { "task.was": "lead" }]) {
    save([lead(), { ...b, name: "PRIVATE", labels: { ...b.labels, ...change } }]);
    const hidden = run("t2", args);
    assert.match(hidden.out, /Partial view/);
    assert.doesNotMatch(hidden.out, /PRIVATE|box\/t3/);
  }
  save([lead()]);
  assert.match(run("t2", args).out, /Partial view/);
});

test("acknowledging twice preserves the first reading and malformed timestamps prove nothing", t => {
  const id = "a".repeat(20);
  const b = worker();
  b.labels["tower.brief"] = id;
  b.labels["tower.rx." + id] = "Infinity";
  const { run, read } = world(t, [lead(), b]);
  assert.match(run("t2", ["tasks"]).out, /read unconfirmed/);
  assert.equal(run("t3", ["ack"]).code, 0);
  const at = read()[1].labels["tower.rx." + id];
  assert.ok(Number.isSafeInteger(Number(at)));
  assert.equal(run("t3", ["ack", id]).code, 0);
  const ids = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(20, "0"));
  assert.equal(run("t3", ["ack", ...ids]).code, 0);
  assert.equal(read()[1].labels["tower.rx." + id], at);
});

test("an older unanswered assignment survives a later receipt in the summary", t => {
  const { run, read } = world(t);
  const first = run("t2", ["send", "x2", "t3", "First"]).out.split(" ")[0];
  const next = run("t2", ["send", "x2", "t3", "Next"]).out.split(" ")[0];
  assert.equal(run("t3", ["ack", next]).code, 0);
  const view = run("t2", ["tasks"]).out;
  assert.ok(view.includes(first) && view.includes(next), view);
  const id = run("t3", ["report", "Done"]).out.split(" ")[0];
  assert.equal(JSON.parse(read()[1].labels["tower.tx." + id]).turn, 3);
});

test("handover and relay verify both roles, exact local address, status and foreground", t => {
  const b = worker();
  b.labels["task.was"] = "lead";
  const { run, save } = world(t, [lead(), b]);
  const args = ["relay", "t2", "branch main"];
  assert.equal(run("t3", args).sends.length, 1);
  assert.deepEqual(run("t2", args).sends, []);
  for (const address of ["t3", "t4", "box/t2", "--help"]) {
    assert.deepEqual(run("t3", ["relay", address, "branch main"]).sends, []);
  }
  for (const change of [{ status: state("blocked") }, { foreground: { argv: ["sh"] } },
    { status: state("done"), keep: true }, { statuses: [state("idle"), state("working")] }]) {
    save([lead(), { ...b, ...change }]);
    assert.deepEqual(run("t2", ["handover", "t3"]).sends, []);
    save([{ ...lead(), ...change }, b]);
    assert.deepEqual(run("t3", args).sends, []);
  }
  save([lead(), worker()]);
  assert.deepEqual(run("t2", ["handover", "t3"]).sends, []);
  assert.deepEqual(run("t3", args).sends, []);
});

test("match the Antigravity status name to agy and keep private options out of tasks", t => {
  const agent = worker({ status: { state: "working", app: "antigravity" },
    argv: ["agy", "--settings", "PRIVATE", "--model", "gemini-4-neon-high", "-i", "PRIVATE"],
    foreground: { pid: 37, argv: ["agy"] } });
  const { run } = world(t, [lead(), agent]);
  const view = run("t2", ["tasks", "--task", "x2"]);
  assert.match(view.out, /antigravity · requested gemini-4-neon-high/);
  assert.doesNotMatch(view.out, /PRIVATE/);
  assert.equal(run("t2", ["send", "x2", "t3", "Update?"]).sends.length, 1);
});

test("a sender replaced during the receipt write cannot continue addressing a worker", t => {
  const { run } = world(t, [{ ...lead(), afterLabel: {
    labels: { "task.id": "x2", "task.role": "worker", "task.was": "lead" },
  } }, worker()]);
  const result = run("t2", ["send", "x2", "t3", "Do the check"]);
  assert.match(result.err, /Sender changed/);
  assert.deepEqual(result.sends, []);
});

test("an older Eye sees the new guide on its normal area read, with no writes or extra calls", t => {
  const { run, save } = world(t, [eye(), lead()]);
  const view = run("t1", ["tasks", "--area", "home"]);
  assert.equal(view.code, 0, view.err);
  assert.match(view.err, /Eye guide updated/);
  assert.deepEqual(view.calls, [["connect"]]);
  save([{ ...eye(), created_ms: Date.now() + 1000 }, lead()]);
  assert.doesNotMatch(run("t1", ["tasks"]).err, /Eye guide/);
  assert.doesNotMatch(run("t2", ["tasks"]).err, /Eye guide/);
});
