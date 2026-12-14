// The tower skill's commands against a fake hc (fake-tower-hc.mjs). Every name is made up.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const TOWER = join(here, "../skills/tower/tower.mjs");
const root = mkdtempSync(join(tmpdir(), "tower-cmd-"));
const bin = join(root, "bin");
mkdirSync(bin);
writeFileSync(join(bin, "hc"), `#!/bin/sh\nexec node ${JSON.stringify(join(here, "fake-tower-hc.mjs"))} "$@"\n`);
chmodSync(join(bin, "hc"), 0o755);
after(() => rmSync(root, { recursive: true, force: true }));

const agent = (state = "done", msg = "") => ({ app: "claude-code", state, msg });
// turn: hc's turn count; statuses: what each hc get of it says, in order.
const term = (address, { state = "live", status = agent(), labels = {}, parent = null, name = null, cwd = "/made/up/tasks/gate-k1", ...more } = {}) =>
  ({ address, state, status, parent, name, cwd, ...more, labels: { "task.id": "k1", ...labels } });
const me = (parent, labels = { "task.role": "worker" }) => term("t9", { parent, labels });
const lead = (address = "t4", extra = {}) => term(address, { labels: { "task.role": "lead" }, ...extra });

let n = 0;
// state: the folder that keeps what the last wait saw (a fresh one per run unless given).
function world(terms, waits, state) {
  const fake = join(root, `case-${++n}`);
  mkdirSync(fake);
  if (terms) writeFileSync(join(fake, "terms.json"), JSON.stringify(terms));
  for (const [a, w] of Object.entries(waits)) writeFileSync(join(fake, `wait-${a.replace("/", "_")}.json`), JSON.stringify(w));
  return { fake, env: { FAKE: fake, XDG_STATE_HOME: state ?? fake, HC_TERMINAL_ID: "t9", TOWER_TASK: "", TOWER_WORKER: "", TOWER_AGENT: "", TOWER_CONFIG: "",
    CLAUDECODE: "", TOWER_LOOK_MS: "0", TOWER_RELOOK_MS: "0", PATH: `${bin}:${process.env.PATH}` } };
}
function run(args, { terms = [], waits = {}, env = {}, state } = {}) {
  const { fake, env: base } = world(terms, waits, state);
  const r = spawnSync("node", [TOWER, ...args], { encoding: "utf8", env: { ...process.env, ...base, ...env } });
  const calls = existsSync(join(fake, "calls.log")) ? readFileSync(join(fake, "calls.log"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { code: r.status, out: r.stdout, err: r.stderr, calls, sent: calls.filter((c) => c[0] === "send"), labels: calls.filter((c) => c[0] === "label") };
}

// Whom a worker reports to: its parent if that runs an agent and is neither a shell nor a replaced
// lead, else the task's lead, else a parent hc can't read; never a shell or an ended terminal.
test("report: the right recipient, or no one", () => {
  const cases = [
    ["parent a live lead", [me("t1"), lead("t1"), lead()], "t1"],
    ["parent a sub-lead", [me("t2"), term("t2", { labels: { "task.role": "worker" } }), lead()], "t2"],
    ["parent carries task.was", [me("t1"), term("t1", { labels: { "task.role": "worker", "task.was": "lead" } }), lead()], "t4"],
    ["parent a shell", [me("t1"), term("t1", { status: null, labels: { "task.role": "shell", "task.was": "lead" } }), lead()], "t4"],
    ["parent a shell, no lead found", [me("t1"), term("t1", { status: null, labels: { "task.role": "shell" } })], null],
    ["parent ended", [me("t1"), lead("t1", { state: "finished" }), lead()], "t4"],
    ["parent's agent exited", [me("t1"), lead("t1", { status: null })], null],
    ["parent's agent exited, another lead", [me("t1"), lead("t1", { status: null }), lead()], "t4"],
    ["no parent", [me(null), lead()], "t4"],
    ["no parent, no lead", [me(null)], null],
    ["parent unreadable, no lead found", [me("mac/t1")], "mac/t1"],
    ["parent unreadable, a lead found", [me("mac/t1"), lead()], "t4"],
  ];
  for (const [name, terms, want] of cases) {
    const r = run(["report", "Done: the gate is fixed. /made/up/tasks/gate-k1/result.md"], { terms });
    assert.equal(r.code, 0, `${name}: ${r.err}`);
    assert.deepEqual(r.sent.map((c) => c[1]), want ? [want] : [], name);
    if (want) assert.equal(r.sent[0][2], "Done: the gate is fixed. /made/up/tasks/gate-k1/result.md");
    else assert.match(r.out, /no one to report to/, `${name}: says so`);
  }
  assert.equal(run(["report"], { terms: [me(null), lead()] }).code, 2, "nothing to say: usage");
});

test("ask: a plain sentence for the person, or refused with why", () => {
  const terms = [lead("t9")];
  for (const s of ["Ship the export to every customer, or to the beta group first?", "Should we wait for Mira's review before shipping?",
    "Store the backups in S3 or in R2?", "Deploy at 10am, e.g. before the weekend?", "Should the API be read/write or read-only?"]) {
    const ok = run(["ask", s], { terms });
    assert.equal(ok.code, 0, `${s}: ${ok.err}`);
    assert.deepEqual(ok.labels, [["label", "t9", `task.ask=${s}`]]);
  }
  assert.deepEqual(run(["ask", "--clear"], { terms }).labels, [["label", "t9", "task.ask="]]);
  for (const [s, why] of [["Merge k1 now?", "the task's id"], ["Delete /srv/old/logs now?", "an absolute path"], ["Clean ~/stash/old?", "an absolute path"],
    ["Use $HOME?", "dollar"], ['Say "yes"?', "double quote"], ["Run `make`?", "backtick"], ["x".repeat(141), "141 characters"], ["Ship it\nnow?", "more than one line"]]) {
    const r = run(["ask", s], { terms });
    assert.equal(r.code, 2, s);
    assert.match(r.err, new RegExp(why), s);
    assert.deepEqual(r.labels, [], `${s}: nothing set`);
  }
});

test("title: the lead names its task once, never over the person's or the Eye's name", () => {
  const named = (by) => [lead("t9", { labels: { "task.role": "lead", ...(by ? { "task.by": by } : {}), "task.title": "Old words" } })];
  for (const by of ["raw", "lead", null]) {
    const r = run(["title", "Gate latch fix"], { terms: named(by) });
    assert.equal(r.code, 0, `${by}: ${r.err}`);
    assert.deepEqual(r.labels, [["label", "t9", "task.title=Gate latch fix", "task.by=lead"]]);
  }
  for (const [terms, why] of [[named("eye"), /the Eye's name/], [named("you"), /the person's name/], [[me(null)], /only the task's lead/]]) {
    const r = run(["title", "Gate latch fix"], { terms });
    assert.equal(r.code, 2);
    assert.match(r.err, why);
    assert.deepEqual(r.labels, []);
  }
  assert.match(run(["title", "Fix the gate latch today"], { terms: named("raw") }).err, /one to four words/);
});

test("spawn: labels, name, folder, agent command, brief ending", () => {
  const workerScript = join(root, "worker-claude");
  writeFileSync(workerScript, '#!/bin/sh\nexec claude --model opus "$@"\n');
  const terms = [lead("t9", { labels: { "task.role": "lead" } }), term("t50", { status: agent("working") }), term("box/t50", { status: agent("working") })];
  const env = { TOWER_WORKER: workerScript };
  const runOf = (r) => r.calls.find((c) => c[0] === "run");
  const argvOf = (r) => runOf(r).slice(runOf(r).indexOf("--") + 1);
  const ENDING = "\n\nWhen done or blocked, report with: node ~/.agents/skills/tower/tower.mjs report \"<one plain sentence> <result file path>\", then finish your turn. You are a worker on task k1; use the tower skill.";
  // Here: the script itself, in the lead's folder; the worker gets it in its env to spawn the same way.
  const a = run(["spawn", "api-review", "Review the gate API."], { terms, env });
  assert.equal(a.code, 0, a.err);
  const ra = runOf(a);
  for (const [flag, value] of [["--name", "k1-api-review"], ["--cwd", "/made/up/tasks/gate-k1"], ["--label", "task.id=k1"]]) assert.ok(ra.some((x, i) => x === flag && ra[i + 1] === value), `${flag} ${value}`);
  assert.ok(ra.includes("--outlive-parent") && ra.includes("--bg") && ra.includes("task.role=worker"));
  assert.deepEqual(argvOf(a), ["env", `TOWER_WORKER=${workerScript}`, workerScript, `Review the gate API.${ENDING}`]);
  assert.match(a.out, /started t50 \(k1-api-review\) in \/made\/up\/tasks\/gate-k1: working/);
  // Another machine: the script's text through sh -c (the file is here only), in the folder given there.
  const b = run(["spawn", "load", "--on", "box", "--cwd", "/srv/gate", "Load test."], { terms, env });
  assert.equal(b.code, 0, b.err);
  const rb = runOf(b);
  assert.ok(rb.some((x, i) => x === "--on" && rb[i + 1] === "box"));
  assert.deepEqual(argvOf(b).slice(0, -1), ["sh", "-c", '#!/bin/sh\nexec claude --model opus "$@"\n', "sh"]);
  assert.match(b.out, /started box\/t50/);
  // agy: trusts the folder it runs in, and reads its first message after -i (added when missing).
  for (const given of ["agy -i", "agy"]) {
    const c = argvOf(run(["spawn", "docs", "--agent", given, "Write the docs."], { terms, env }));
    assert.deepEqual(c.slice(0, 2), ["env", `TOWER_AGENT=${given}`]);
    assert.equal(c[2], "sh");
    assert.match(c[4], /exec 'agy' --settings "\{\\"trustedWorkspaces\\":\[\\"\$d\\"\]\}" '-i' "\$@"/);
  }
  assert.deepEqual(argvOf(run(["spawn", "x", "--agent", "codex --no-daemon", "Go."], { terms, env })), ["env", "TOWER_AGENT=codex --no-daemon", "codex", "--no-daemon", `Go.${ENDING}`]);
  // A worker spawned with --agent spawns the same way without it.
  assert.deepEqual(argvOf(run(["spawn", "x", "Go."], { terms, env: { TOWER_AGENT: "codex --no-daemon" } })), ["env", "TOWER_AGENT=codex --no-daemon", "codex", "--no-daemon", `Go.${ENDING}`]);
  // Refused, nothing started: no --cwd with --on, a shared folder, a bad role, no workers' command, quotes in --agent.
  for (const [args, why, e] of [[["spawn", "load", "--on", "box", "Go."], /say --cwd/], [["spawn", "x", "--cwd", "/tmp", "Go."], /shared folder/],
    [["spawn", "x", "--cwd", "/home/someone", "Go."], /shared folder/], [["spawn", "R7!", "Go."], /role/], [["spawn", "x", "Go."], /TOWER_WORKER/, {}],
    [["spawn", "x", "--agent", "agy --model 'x y' -i", "Go."], /no quotes/]]) {
    const r = run(args, { terms, env: e ?? env });
    assert.equal(r.code, 2, args.join(" "));
    assert.match(r.err, why);
    assert.equal(runOf(r), undefined, `${args.join(" ")}: nothing started`);
  }
  // A worker stalled on a prompt: said, with its screen.
  const stalled = run(["spawn", "slow", "Go."], { terms: [lead("t9"), term("t50", { status: null })], env });
  assert.match(stalled.out, /no agent status after 0 s: it may wait on a prompt\.\n {2}\| screen of t50/);
  // Blocked only when a second look says so too (a starting agy says "sign in required" for a moment).
  const flash = run(["spawn", "docs", "Go."], { terms: [lead("t9"), term("t50", { statuses: [agent("blocked", "sign in required"), agent("working")] })], env });
  assert.match(flash.out, /: working$/m);
  const held = run(["spawn", "docs", "Go."], { terms: [lead("t9"), term("t50", { status: agent("blocked", "sign in required") })], env });
  assert.match(held.out, /blocked: sign in required/);
  const empty = run(["spawn", "docs", "Go."], { terms: [lead("t9"), term("t50", { status: agent("blocked", "") })], env });
  assert.match(empty.out, /blocked: on a prompt\./);
});

const worker = (address, state, extra = {}) => term(address, { status: agent(state), labels: { "task.role": "worker" }, ...extra });

test("wait: every worker of the task, own and inherited, and what happened", () => {
  const terms = [lead("t9"), worker("t20", "working", { name: "k1-api" }), worker("box/t21", "working", { name: "k1-load" }),
    term("t22", { status: agent("idle"), labels: { "task.role": "worker", "task.was": "lead" } }),
    term("t30", { status: agent("working"), labels: { "task.id": "k2", "task.role": "worker" } })];
  const r = run(["wait"], { terms, waits: { "t20": { ended: false, reason: "timeout" }, "box/t21": { ended: true, reason: "status", status: "done" } } });
  assert.equal(r.code, 0, r.err);
  const waited = r.calls.filter((c) => c[0] === "wait").map((c) => c[1]);
  assert.ok(waited.includes("t20") && waited.includes("box/t21"), "both, the inherited one too");
  assert.ok(!waited.includes("t22") && !waited.includes("t30"), "not an earlier lead, not another task's");
  assert.match(r.out, /^box\/t21 \(k1-load\): done/);
  assert.match(r.out, /workers now:\nt20 \(k1-api\): working\nbox\/t21 \(k1-load\): working/);
  const msg = run(["wait"], { terms, waits: { "t20": { ended: true, reason: "message", from: "box/t21" }, "box/t21": { ended: false, reason: "timeout" } } });
  assert.match(msg.out, /^a message reached you from box\/t21: read it/);
  // Idle workers nobody sent to: no news.
  const none = run(["wait"], { terms: [lead("t9"), worker("t20", "idle", { turn: 3 })], waits: { "t20": { ended: true, reason: "status", status: "idle", turn: 3 } } });
  assert.match(none.out, /^none of the task's workers is working\nworkers now:\nt20: idle/);
  // A worker just sent to (idle still): hc waits for the turn the send started, and its end is news.
  const sent = run(["wait"], { terms: [lead("t9"), worker("t20", "idle", { turn: 3, name: "k1-api" })], waits: { "t20": { ended: true, reason: "status", status: "done", turn: 4 } } });
  assert.match(sent.out, /^t20 \(k1-api\): done/);
  // From Claude Code: a long but finite limit.
  const cc = run(["wait"], { terms: [lead("t9"), worker("t20", "working")], env: { CLAUDECODE: "1" }, waits: { "t20": { ended: true, reason: "status", status: "done" } } });
  assert.ok(cc.calls.some((c) => c[0] === "wait" && c.join(" ").endsWith("--timeout 600")), "600 s per hc wait");
  const quiet = run(["wait", "--timeout", "1"], { terms: [lead("t9"), worker("t20", "working")], waits: { "t20": { ended: false, reason: "timeout" } } });
  assert.match(quiet.out, /^no news in 1 s; wait again/);
});

test("wait: a worker that ended or went blocked since the last wait is news", () => {
  const state = mkdtempSync(join(root, "state-"));
  const before = [lead("t9"), worker("t20", "working", { name: "k1-api" }), worker("t21", "working", { name: "k1-load" })];
  const first = run(["wait"], { terms: before, state, waits: { "t20": { ended: false, reason: "timeout" }, "t21": { ended: true, reason: "status", status: "done" } } });
  assert.match(first.out, /^t21 \(k1-load\): done/);
  const after = [lead("t9"), worker("t20", "working", { name: "k1-api", state: "finished" }), worker("t21", "blocked", { name: "k1-load" })];
  const second = run(["wait"], { terms: after, state });
  assert.match(second.out, /^t20 \(k1-api\) has ended since your last wait; hc read t20 shows why\nt21 \(k1-load\): blocked \(hc read t21/);
  assert.equal(second.calls.filter((c) => c[0] === "wait").length, 0, "said at once");
  assert.match(second.out, /workers now:\nt20 \(k1-api\): ended\nt21 \(k1-load\): blocked/);
  // Said once: the next wait waits.
  const third = run(["wait"], { terms: after, state });
  assert.doesNotMatch(third.out, /since your last wait/);
});

// hc drops its own note to a parent about a stuck child once the parent has hc get or hc wait on it,
// so wait reads workers with hc ls only and never arms hc wait on a stuck one: it says so itself.
test("wait: a stuck worker no earlier wait reported is news at once, and hc's own note is left alone", () => {
  const state = mkdtempSync(join(root, "state-"));
  const terms = [lead("t9"), worker("t5", "blocked", { name: "k1-gate", turn: 2 }), worker("t6", "working", { name: "k1-shed", turn: 1 })];
  const first = run(["wait", "--timeout", "1"], { terms, state, waits: { "t6": { ended: false, reason: "timeout" } } });
  assert.match(first.out, /^t5 \(k1-gate\): blocked \(hc read t5; a routine prompt: hc keys; else ask the person\)\nworkers now:/);
  assert.deepEqual(first.calls.filter((c) => c[0] === "wait"), [], "said at once, no hc wait");
  assert.deepEqual(first.calls.filter((c) => c[0] === "get").map((c) => c[1]), ["t9"], "no hc get on a worker");
  // Said once: the next wait leaves t5 alone (no hc wait on it) and waits on t6.
  const second = run(["wait", "--timeout", "1"], { terms, state, waits: { "t6": { ended: false, reason: "timeout" } } });
  assert.match(second.out, /^no news in 1 s; wait again/);
  assert.ok(second.calls.filter((c) => c[0] === "wait").every((c) => c[1] === "t6"), "never armed on t5");
  // Blocked again in a later turn: news again.
  const again = run(["wait", "--timeout", "1"], { terms: [lead("t9"), worker("t5", "blocked", { name: "k1-gate", turn: 4 }), worker("t6", "working", { turn: 1 })], state });
  assert.match(again.out, /^t5 \(k1-gate\): blocked/);
  // Alone with an idle worker: the blocked one is the news, not "none is working".
  const idle = run(["wait"], { terms: [lead("t9"), worker("t5", "blocked", { turn: 2 }), worker("t7", "idle", { turn: 3 })], waits: { "t7": { ended: true, reason: "status", status: "idle", turn: 3 } } });
  assert.match(idle.out, /^t5: blocked/);
  // One that goes blocked while waited on: news, and not said again by the next wait.
  const st2 = mkdtempSync(join(root, "state-"));
  const during = run(["wait"], { terms: [lead("t9"), worker("t6", "working", { turn: 1 })], state: st2, waits: { "t6": { ended: true, reason: "status", status: "blocked" } } });
  assert.match(during.out, /^t6: blocked \(hc read t6/);
  const after = run(["wait", "--timeout", "1"], { terms: [lead("t9"), worker("t6", "blocked", { turn: 1 })], state: st2 });
  assert.match(after.out, /^none of the task's workers is working/);
});

test("wait: its hc waits end with it on SIGTERM", async () => {
  const { fake, env } = world([lead("t9"), worker("t20", "working"), worker("t21", "working")], { "t20": "sleep", "t21": "sleep" });
  const p = spawn("node", [TOWER, "wait"], { env: { ...process.env, ...env }, stdio: "ignore" });
  const pids = () => readdirSync(fake).filter((f) => f.startsWith("pid-")).map((f) => Number(f.slice(4)));
  for (let i = 0; pids().length < 2 && i < 100; i++) await new Promise((done) => setTimeout(done, 50));
  assert.equal(pids().length, 2, "two hc waits");
  p.kill("SIGTERM");
  await new Promise((done) => p.on("exit", done));
  await new Promise((done) => setTimeout(done, 200));
  for (const pid of pids()) assert.throws(() => process.kill(pid, 0), `hc wait ${pid} ended`);
});

test("handover: asks the earlier lead it is given, else the newest, and waits a bounded time", () => {
  const old = (address, state, was = true) => term(address, { status: agent(state), labels: { "task.role": was ? "worker" : "lead", ...(was ? { "task.was": "lead" } : {}) } });
  const answered = { "t6": { ended: false, reason: "message", from: "t6" } };
  const r = run(["handover"], { terms: [lead("t9"), old("t3", "idle"), old("t6", "idle")], waits: answered });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.sent.map((c) => c[1]), ["t6"], "the newest earlier lead, not the oldest");
  // hc's count: t98, t9b, t9z, t100.
  const newest = (addresses) => run(["handover"], { terms: [lead("t9"), ...addresses.map((x) => old(x, "idle"))] }).sent.map((c) => c[1]);
  assert.deepEqual([newest(["t9b", "t98"]), newest(["t100", "t9z"])], [["t9b"], ["t100"]]);
  assert.match(r.sent[0][2], /^A new lead, t9, leads this task now\. Save a chain link .* hc send t9 one message: the chain's name and your open question/);
  assert.match(r.sent[0][2], /One duty stays: pass every worker's report that reaches you on to t9 unchanged/);
  assert.match(r.out, /a message reached you from t6: read it, and load the chain it names/);
  // The address the first message gives wins, labelled yet or not.
  const given = run(["handover", "t3"], { terms: [lead("t9"), old("t3", "idle", false), old("t6", "idle")] });
  assert.deepEqual(given.sent.map((c) => c[1]), ["t3"]);
  assert.match(given.out, /it finished its turn/);
  const silent = run(["handover", "t3", "--timeout", "1"], { terms: [lead("t9"), old("t3", "working")], waits: { "t3": { ended: false, reason: "timeout" } } });
  assert.match(silent.out, /no answer in 1 s: go on from the task's terminals \(node ~\/\.agents\/skills\/tower\/tower\.mjs tasks k1\)/);
  const blocked = run(["handover"], { terms: [lead("t9"), old("t3", "blocked")] });
  assert.deepEqual(blocked.sent, []);
  assert.match(blocked.out, /blocked on the person: send it nothing/);
  assert.match(run(["handover"], { terms: [lead("t9")] }).out, /no earlier lead runs/);
});

test("tasks: what needs the person, what works, what is done; an area by the list's rule", () => {
  const leadOf = (address, id, title, extra = {}, state = "idle") => term(address, { status: agent(state), labels: { "task.id": id, "task.role": "lead", "task.title": title, ...extra } });
  const terms = [
    leadOf("t1", "a1", "Gate fix", { "task.area": "home", "task.ask": "Paint it green?" }),
    leadOf("t2", "a2", "Shed roof", { "task.area": "home" }),
    term("t3", { status: agent("working"), labels: { "task.id": "a2", "task.role": "worker" } }),
    leadOf("t4", "a3", "Fence count", { "task.area": "home" }, "done"),
    leadOf("t5", "w1", "Rate study", { "task.area": "work" }, "working"),
    leadOf("box/t6", "w2", "Load sweep", {}, "done"),
    leadOf("t7", "a4", "Pond pump", { "task.area": "gone" }, "done"),
    term("t8", { state: "finished", status: null, labels: { "task.id": "a5", "task.role": "lead", "task.title": "Barn paint", "task.area": "home" } }),
    term("t10", { status: agent("working"), labels: { "task.id": "a5", "task.role": "worker" } }),
  ];
  const config = join(root, "tower-config.json");
  writeFileSync(config, JSON.stringify({ areas: [{ id: "home", default: true }, { id: "work", machines: ["box"] }] }));
  const r = run(["tasks", "home"], { terms, env: { TOWER_CONFIG: config } });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, "Needs you\n  a1 · Gate fix · lead t1 idle · asks: Paint it green?\n  a5 · Barn paint · its lead has ended · 1 workers live, 1 working: t10\n"
    + "Working\n  a2 · Shed roof · lead t2 idle · 1 more, 1 working\nDone\n  a3 · Fence count · lead t4 done\n  a4 · Pond pump · lead t7 done\n");
  const work = run(["tasks", "work"], { terms, env: { TOWER_CONFIG: config } });
  assert.equal(work.out, "Working\n  w1 · Rate study · lead t5 working\nDone\n  w2 · Load sweep · lead box/t6 done\n");
  // A task id: every terminal of it, ended ones too.
  const one = run(["tasks", "a5"], { terms, env: { TOWER_CONFIG: config } });
  assert.equal(one.out, "t8 · lead · ended\nt10 · worker · working\n");
});

test("not in hc, or the core down: says so", () => {
  const r = run(["ask", "Go?"], { env: { HC_TERMINAL_ID: "" } });
  assert.equal(r.code, 1);
  assert.match(r.err, /not in an hc terminal/);
  assert.match(run(["report", "x"], { terms: null }).err, /hc get t9 failed/);
});
