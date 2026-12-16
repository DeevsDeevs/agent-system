// The tower skill's commands against a fake hc (fake-tower-hc.mjs). Every name is made up.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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
// No real process queries. Accept only the two fixture PIDs and metadata columns.
writeFileSync(join(bin, "ps"), `#!/bin/sh
case "$*" in
  "-p 101 -o pid=,pgid=,tpgid=,tty=,stat=,comm=") echo "$FAKE_ROOT_PS" ;;
  "-p 102 -o pid=,pgid=,tpgid=,tty=,stat=,comm=") echo "$FAKE_FG_PS" ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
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
  return { fake, env: { HOME: fake, FAKE: fake, XDG_STATE_HOME: state ?? fake, HC_TERMINAL_ID: "t9", TOWER_TASK: "", TOWER_WORKER: "", TOWER_AGENT: "", TOWER_CONFIG: "",
    CLAUDECODE: "", TOWER_LOOK_MS: "0", TOWER_RELOOK_MS: "0", PATH: `${bin}:${process.env.PATH}` } };
}
function run(args, { terms = [], waits = {}, env = {}, state, cwd } = {}) {
  const { fake, env: base } = world(terms, waits, state);
  const r = spawnSync("node", [TOWER, ...args], { cwd, encoding: "utf8", env: { ...process.env, ...base, ...env } });
  const calls = existsSync(join(fake, "calls.log")) ? readFileSync(join(fake, "calls.log"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { code: r.status, out: r.stdout, err: r.stderr, calls, sent: calls.filter((c) => c[0] === "send"), labels: calls.filter((c) => c[0] === "label") };
}

const reviewLead = (extra = {}) => lead("t4", { status: agent("working"), foreground: { argv: ["/bin/claude"] }, ...extra });
const evidence = "Empty exports return 500 at export.js:12.";
test("finding: guard the current local lead, independent of the worker parent and stale environment", () => {
  for (const state of ["working", "idle"]) {
    const terms = [me("t2"), term("t2", { labels: { "task.role": "worker" } }), reviewLead({ status: agent(state) })];
    const r = run(["finding", evidence], { terms, env: { TOWER_TASK: "stale" } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.sent, [["send", "--if", state, "--", "t4", `Provisional finding (review continues): ${evidence}`]]);
    assert.match(r.out, /Receipt unconfirmed.*report when done/);
  }
});

test("finding: only an omitted foreground can use a matching local ps group leader", { skip: !["linux", "darwin"].includes(process.platform) }, () => {
  const check = (extra = {}, rows = {}) => run(["finding", evidence], {
    terms: [me("t4"), lead("t4", { status: { app: "codex", state: "working" }, pid: 101, ...extra })],
    env: { FAKE_ROOT_PS: "101 101 102 pts/3 Ss zsh", FAKE_FG_PS: "102 102 102 pts/3 Sl+ codex", ...rows },
  });
  const ok = check();
  assert.equal(ok.code, 0, ok.err);
  assert.deepEqual(ok.sent, [["send", "--if", "working", "--", "t4", `Provisional finding (review continues): ${evidence}`]]);
  for (const r of [
    check({ pid: null }), check({ foreground: null }), check({ foreground: { argv: ["bash"] } }),
    check({ status: agent("working") }), check({ status: { state: "working" } }),
    check({}, { FAKE_ROOT_PS: "101 101 -1 ? Ss zsh" }),
    ...["", "102 102 102 pts/3 S+ zsh", "102 102 102 pts/4 S+ codex", "102 101 102 pts/3 S+ codex",
      "102 102 101 pts/3 S codex", "103 102 102 pts/3 S+ codex", "102 102 102 pts/3 T+ codex"]
      .map((row) => check({}, { FAKE_FG_PS: row })),
  ]) {
    assert.match(r.err, /finding not sent/);
    assert.deepEqual(r.sent, []);
  }
  const changed = check({ atSend: "blocked" });
  assert.equal(changed.code, 1);
  assert.equal(changed.sent.length, 1);
  assert.match(changed.err, /status mismatch/);
});

test("finding: no unsafe recipients or parent fallback", () => {
  for (const terms of [
    [lead("t9"), reviewLead()], [me(null, { "task.role": "worker", "task.id": "" }), reviewLead()],
    [me("box/t1")], [me(null), reviewLead({ address: "box/t4" })], [me(null), reviewLead(), lead("t5")],
    ...[...["blocked", "done", "unknown", "error"].map((state) => ({ status: agent(state) })),
      { status: null }, { foreground: null }, { foreground: { argv: ["/bin/zsh"] } }, { state: "finished" },
      ...[{ "task.role": "shell" }, { "task.id": "other" }, { "task.was": "lead" }, { "task.ask": "Proceed?" }]
        .map((labels) => ({ labels: { "task.id": "k1", "task.role": "lead", ...labels } })),
    ].map((atGet) => [me("t4"), reviewLead({ atGet })]),
  ]) {
    const r = run(["finding", evidence], { terms, env: { TOWER_TASK: "k1" } });
    assert.notEqual(r.code, 0);
    assert.match(r.err, /finding not sent/);
    assert.deepEqual(r.sent, []);
    assert.ok(!r.calls.some((c) => c[0] === "get" && c[1].includes("/")));
  }
});

test("finding: one guarded attempt on status change, one line required", () => {
  const terms = [me("t4"), reviewLead({ atSend: "blocked" })];
  const r = run(["finding", evidence], { terms });
  assert.equal(r.code, 1);
  assert.match(r.err, /unconfirmed.*status mismatch/);
  assert.equal(r.sent.length, 1);
  for (const args of [[], [" "], ["a\nb"], ["a", "b"]]) assert.equal(run(["finding", ...args], { terms }).code, 2);
});

// A verified parent wins. A missing parent is never a license for blind input.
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
    ["parent unreadable, no lead found", [me("mac/t1")], null],
    ["parent unreadable, a lead found", [me("mac/t1"), lead()], "t4"],
  ];
  for (const [name, terms, want] of cases) {
    for (const [i,t] of terms.entries()) {
      t.created_ms = i + 1;
      if (t.status) t.status = agent("working");
      t.foreground = { argv: ["claude"] };
    }
    const r = run(["report", "Review ready."], { terms });
    assert.equal(r.code, want ? 0 : 1, `${name}: ${r.err}`);
    assert.deepEqual(r.sent.map((c) => c[4]), want ? [want] : [], name);
    if (want) assert.match(r.sent[0][5], /^Review ready\.\n\n\[Tower receipt/);
    else assert.match(r.err, /unsent/, name);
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
  const ENDING = "\n\nOn reading run node ~/.agents/skills/tower/tower.mjs ack. When done or blocked run node ~/.agents/skills/tower/tower.mjs report --result <file> \"<one plain sentence>\" (omit --result if no file), then finish your turn. You are a worker on task k1; use the tower skill.";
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
  assert.match(quiet.out, /^no news in 1 s; check reports and worker progress/);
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
  assert.match(second.out, /^no news in 1 s; check reports and worker progress/);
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

const waited = (r) => r.calls.filter(([cmd]) => cmd === "wait").map(([, address]) => address).sort();
const timeout = { ended: false, reason: "timeout" };

test("wait: a large roster needs explicit outstanding work, not a wait on every old terminal", () => {
  const terms = [lead("t9"), ...Array.from({ length: 265 }, (_, i) => worker(`t${100 + i}`, "done")), worker("t7", null, { status: null })];
  const large = run(["wait"], { terms });
  assert.deepEqual(waited(large), []);
  assert.match(large.out, /265 done, 1 no status/);
  assert.match(large.out, /--pending/);
  assert.doesNotMatch(large.out, /none .*working|t100:|complete/i);
  const more = [...terms, worker("box/t3", "idle"), worker("t2", "working")];
  const unscoped = run(["wait"], { terms: more, waits: { t2: timeout } });
  assert.deepEqual(waited(unscoped), ["t2"]);
  assert.match(unscoped.out, /--pending/);
  const scoped = run(["wait", "--pending", "t100,box/t3"], { terms: more, waits: { t100: timeout, "box/t3": timeout, t2: timeout } });
  assert.deepEqual(waited(scoped), ["box/t3", "t100", "t2"]);
  assert.match(scoped.out, /264 done, 1 no status/);
  assert.ok(scoped.out.split("\n").length < 9);
  assert.ok(scoped.calls.every(([cmd]) => ["ls", "get", "wait"].includes(cmd)));
  const named = run(["wait", "--pending", "t7"], { terms, waits: { t7: timeout } });
  assert.deepEqual(waited(named), ["t7"]);
  assert.match(named.out, /t7: no status/);
});

test("wait: exact addresses only, no former leads, other tasks, aliases or silent empty scopes", () => {
  const terms = [lead("t9"), worker("box/t3", "working", { name: "check" }),
    worker("t4", "idle", { labels: { "task.role": "worker", "task.was": "lead" } }),
    worker("t5", "idle", { labels: { "task.id": "k2", "task.role": "worker" } })];
  for (const address of ["", "t3", "check", "t4", "t5", "t9", "box/t3,", "box/t3,t4"]) {
    const r = run(["wait", "--pending", address], { terms });
    assert.equal(r.code, 2, address);
    assert.match(r.err, /--pending/);
    assert.deepEqual(waited(r), []);
  }
  const replaced = run(["wait"], { terms: [lead("t9", { labels: { "task.role": "worker", "task.was": "lead" } })] });
  assert.equal(replaced.code, 2);
  assert.deepEqual(waited(replaced), []);
  const sent = run(["wait", "--pending", "box/t3"], { terms: [lead("t9"), worker("box/t3", "done", { turn: 8 })],
    waits: { "box/t3": { reason: "status", status: "done", turn: 9 } } });
  assert.match(sent.out, /^box\/t3: done/);
  const stale = run(["wait", "--pending", "t2"], { terms: [lead("t9"), worker("t2", "idle", { turn: 8 })],
    waits: { t2: { reason: "status", status: "idle", turn: 8 } } });
  assert.match(stale.out, /no newer turn confirmed/);
});

test("wait: scoped waits still report task-wide news, even on a message wake", () => {
  const terms = [lead("t9"), worker("t3", "idle"), worker("t4", "done"), worker("t5", "idle"), worker("t6", "idle")];
  const after = [lead("t9"), worker("t3", "idle"), worker("t4", "blocked"), worker("t5", "error"), worker("t6", "done", { state: "finished" })];
  const state = mkdtempSync(join(root, "state-"));
  const r = run(["wait", "--pending", "t3"], { terms, state, env: { FAKE_LS_AFTER: JSON.stringify(after) },
    waits: { t3: { reason: "message", from: "t5" } } });
  assert.deepEqual(waited(r), ["t3"]);
  assert.match(r.out, /^a message reached you from t5/);
  assert.match(r.out, /t4: blocked \(hc read/);
  assert.match(r.out, /t5: error \(hc read/);
  assert.match(r.out, /t6 has ended/);
  const next = run(["wait", "--pending", "t3"], { terms: after, state, waits: { t3: timeout } });
  assert.doesNotMatch(next.out, /hc read|has ended/);
  const fresh = run(["wait", "--pending", "t3"], { terms: after });
  assert.deepEqual(waited(fresh), []);
  assert.match(fresh.out, /t5: error/);
  const missing = run(["wait", "--pending", "t8"], { terms: after });
  assert.equal(missing.code, 2);
  assert.match(missing.out, /t4: blocked/);
  assert.deepEqual(waited(missing), []);
});

test("wait: failed reads and mismatched replies never imply completion or an exit", () => {
  const terms = [lead("t9"), worker("t2", "working")];
  for (const label of ["task.was=lead", "task.role=worker"]) {
    const r = run(["wait"], { terms, env: { FAKE_LS_FAIL: label } });
    assert.equal(r.code, 1);
    assert.match(r.err, /state unknown/);
    assert.deepEqual(waited(r), []);
  }
  for (const reply of [null, { reason: "status" }, { reason: "status", terminal: "other/t2", status: "done" }]) {
    const r = run(["wait"], { terms, waits: { t2: reply } });
    assert.equal(r.code, 1);
    assert.match(r.out, /unknown state/);
    assert.doesNotMatch(r.out, /has ended|none .*working|wait again/);
  }
  const lost = run(["wait"], { terms, waits: { t2: timeout }, env: { FAKE_LS_AFTER: JSON.stringify([lead("t9")]) } });
  assert.match(lost.out, /Missing from hc ls: t2.*unknown/);
  const changed = run(["wait"], { terms: [lead("t9"), worker("t2", "idle")],
    waits: { t2: { reason: "status", status: "idle", turn: 0 } }, env: { FAKE_LS_AFTER: JSON.stringify(terms) } });
  assert.doesNotMatch(changed.out, /none .*working/);
  assert.match(changed.out, /t2: working/);
});

test("wait: ten minutes of wall time across calls, once per interval, isolated by lead and task", () => {
  const state = mkdtempSync(join(root, "state-"));
  const at = (seconds, id = "k1", address = "t9") => run(["wait", "--timeout", "3600"], {
    terms: [lead(address, { labels: { "task.role": "lead", "task.id": id } }), worker("t2", "working", { labels: { "task.role": "worker", "task.id": id } })],
    state, waits: { t2: timeout }, env: { HC_TERMINAL_ID: address, NODE_OPTIONS: `--import=data:text/javascript,Date.now=()=>${1000000 + seconds * 1000}` },
  });
  const first = at(0);
  assert.doesNotMatch(first.out, /10-minute/);
  assert.equal(first.calls.find(([cmd]) => cmd === "wait").at(-1), "600");
  const almost = at(599);
  assert.equal(almost.calls.find(([cmd]) => cmd === "wait").at(-1), "1");
  assert.doesNotMatch(almost.out, /10-minute/);
  const due = at(600);
  assert.equal(due.out.match(/10-minute/g)?.length, 1);
  assert.deepEqual(waited(due), []);
  assert.doesNotMatch(at(601).out, /10-minute/);
  assert.doesNotMatch(at(1200, "k1", "t8").out, /10-minute/);
  assert.match(at(1200).out, /10-minute/);
  assert.doesNotMatch(at(1800, "k2").out, /10-minute/);
});

test("wait: a single long call wakes to reassess when the ten-minute wait returns", () => {
  // Advance wall time as soon as the fake records its wait. No sleep or production clock override.
  const clock = `import {existsSync, readFileSync} from "node:fs"
    const log = process.env.FAKE + "/calls.log"
    Date.now = () => existsSync(log) && readFileSync(log, "utf8").includes('["wait",') ? 1600000 : 1000000`;
  const r = run(["wait", "--timeout", "3600"], { terms: [lead("t9"), worker("t2", "working", { turn: 8 })],
    waits: { t2: timeout }, env: { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(clock)}` } });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(waited(r), ["t2"]);
  assert.match(r.out, /t2: working \(turn 8\)/);
  assert.equal(r.out.match(/10-minute/g)?.length, 1);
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
  const old = (address, state, was = true) => term(address, { status: agent(state), created_ms: 10,
    turn: 1, pid: 44, foreground: { argv: ["claude"] }, labels: { "task.role": was ? "worker" : "lead", ...(was ? { "task.was": "lead" } : {}) } });
  const answered = { "t6": { ended: false, reason: "message", from: "t6" } };
  const r = run(["handover"], { terms: [lead("t9"), old("t3", "idle"), old("t6", "idle")], waits: answered });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.sent.map((c) => c.at(-2)), ["t6"], "the newest earlier lead, not the oldest");
  // hc's count: t98, t9b, t9z, t100.
  const newest = (addresses) => run(["handover"], { terms: [lead("t9"), ...addresses.map((x) => old(x, "idle"))] }).sent.map((c) => c.at(-2));
  assert.deepEqual([newest(["t9b", "t98"]), newest(["t100", "t9z"])], [["t9b"], ["t100"]]);
  assert.deepEqual(r.sent[0].slice(0, 5), ["send", "--if", "idle", "--", "t6"]);
  assert.match(r.sent[0].at(-1), /^A new lead, t9, leads this task now\. Save a chain link .* relay t9 "<chain, branch and open question/);
  assert.match(r.sent[0].at(-1), /incoming worker reports unchanged/);
  assert.match(r.out, /a message reached you from t6: read it, and load the chain it names/);
  const twoLeads = run(["handover", "t3"], { terms: [lead("t9"), old("t3", "idle", false), old("t6", "idle")] });
  assert.deepEqual(twoLeads.sent, []);
  const given = run(["handover", "t3"], { terms: [lead("t9"), old("t3", "idle"), old("t6", "idle")] });
  assert.deepEqual(given.sent.map((c) => c.at(-2)), ["t3"]);
  const unrelated = run(["handover"], { terms: [lead("t9"), old("t6", "idle")],
    waits: { t6: { ended: false, reason: "message", from: "t5" } } });
  assert.match(unrelated.out, /Handover unconfirmed/);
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
  assert.match(work.out, /Partial view/);
  assert.equal(work.out.slice(work.out.indexOf("Working")), "Working\n  w1 · Rate study · lead t5 working\nDone\n  w2 · Load sweep · lead box/t6 done\n");
  // A task id: every terminal of it, ended ones too.
  const one = run(["tasks", "a5"], { terms, env: { TOWER_CONFIG: config } });
  assert.equal(one.out.slice(one.out.indexOf("t8 · lead")), "t8 · lead · ended\nt10 · worker · working · claude-code\n");
});

test("not in hc, or the core down: says so", () => {
  const r = run(["ask", "Go?"], { env: { HC_TERMINAL_ID: "" } });
  assert.equal(r.code, 1);
  assert.match(r.err, /not in an hc terminal/);
  assert.match(run(["report", "x"], { terms: null }).err, /hc get t9 failed/);
});

// Exercise Git revision resolution against two private commits. The only hc here is the stub.
function reviewProject() {
  const cwd = mkdtempSync(join(root, "review space "));
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
      "-c", "user.name=Tester", "-c", "user.email=test@example.invalid", ...args], { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init", "--quiet");
  git("commit", "--allow-empty", "-qm", "base");
  git("commit", "--allow-empty", "-qm", "change");
  const terms = [lead("t9", { cwd, status: agent("working") }), term("t50", { status: agent("working") }), term("t51")];
  const options = { cwd, terms, env: { HOME: mkdtempSync(join(root, "home-")), TOWER_WORKER: process.execPath, FAKE_RUN_RESULTS: '["t50","t51"]' } };
  const args = ["review", "HEAD^", "private", "Begin at one. Then add two."];
  return { cwd, args, options, git };
}

test("review preflights both roles, then starts both before looking at either", () => {
  const { cwd, args, options, git } = reviewProject();
  args.push("--review-agent", "node reviewer", "--browser", process.execPath);
  const out = join(cwd, "private");
  const preview = run([...args, "--dry-run"], options);
  assert.equal(preview.code, 0, preview.err);
  assert.equal(preview.calls.some(c => c[0] === "run"), false);
  assert.equal(existsSync(out), false);
  const { briefs, ...plan } = JSON.parse(preview.out);
  assert.equal(plan.base, git("rev-parse", "HEAD^"));
  assert.equal(plan.head, git("rev-parse", "HEAD"));
  const launched = run(args, options);
  assert.equal(launched.code, 0, launched.err);
  const calls = launched.calls.filter(c => c[0] === "run");
  assert.equal(calls.length, 2);
  assert.ok(launched.calls.indexOf(calls[1]) < launched.calls.findIndex(c => c[0] === "get" && c[1] === "t50"));
  for (const [i, role] of ["page", "review"].entries()) {
    const call = calls[i];
    assert.ok(call.includes("--outlive-parent") && call.includes("task.id=k1") && call.includes("task.role=worker"));
    assert.equal(call.includes("CHROME_BIN=" + process.execPath), !i);
    for (const text of [plan.base, plan.head, args[3], join(out, role, "answer.md"), briefs[i]]) assert.ok(call.at(-1).includes(text));
    assert.equal(readFileSync(join(out, role + ".address"), "utf8"), "t5" + i + "\n");
  }
  assert.equal(statSync(out).mode & 0o777, 0o700);
  assert.deepEqual(JSON.parse(readFileSync(join(out, "review.json"))), plan);
  assert.match(launched.out, /wait --pending t50,t51/);
  const again = run(args, options);
  assert.notEqual(again.code, 0);
  assert.equal(again.calls.some(c => c[0] === "run"), false);
});

test("review keeps the written review with the lead by default", () => {
  const { cwd, args, options } = reviewProject();
  const r = run(args, options);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.calls.filter(c => c[0] === "run").length, 1);
  assert.match(r.calls.find(c => c[0] === "run").at(-1), /unpreviewed/);
  assert.equal(JSON.parse(readFileSync(join(cwd, "private/review.json"))).reviewer, "lead");
  assert.ok(!existsSync(join(cwd, "private/review")));
});

function configuredReview() {
  const { cwd, args, options } = reviewProject();
  const lead = options.terms[0];
  lead.cwd = root;
  lead.labels["task.project"] = "paper";
  const file = join(options.env.HOME, ".config/agent-system/tower-review.json");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const profile = { root, pageAgent: "node --model ink --flag private-value", browser: process.execPath };
  const save = value => writeFileSync(file, JSON.stringify({ paper: value }), { mode: 0o600 });
  save(profile);
  return { cwd, args, options, lead, file, profile, save };
}

test("review picks the project artist and offline wrapper from the lead root only", () => {
  const { cwd, args, options, profile } = configuredReview();
  const preview = run([...args, "--dry-run"], options);
  assert.equal(preview.code, 0, preview.err);
  assert.doesNotMatch(preview.out, /private-value/);
  assert.equal(existsSync(join(cwd, "private")), false);
  assert.ok(!preview.calls.some(c => c[0] === "run"));
  const { briefs, ...plan } = JSON.parse(preview.out);
  assert.deepEqual(plan.page, { agent: "project", requestedModel: "ink", preview: "project" });
  assert.equal(plan.reviewer, "lead");
  assert.match(briefs[0], /inspect the final captures/);
  const launched = run(args, options);
  assert.equal(launched.code, 0, launched.err);
  const calls = launched.calls.filter(c => c[0] === "run");
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes("CHROME_BIN=" + profile.browser));
  assert.ok(calls[0].includes("TOWER_AGENT=" + profile.pageAgent));
  assert.deepEqual(calls[0].slice(-6,-1), profile.pageAgent.split(" "));
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, "private/review.json"))), plan);
});

test("review honors explicit overrides, preview opt-out and a clean bypass", () => {
  const { args, options, save } = configuredReview();
  save({ root, pageAgent: "nonexistent-program-111", browser: "/missing-wrapper-111" });
  const flags = ["--page-agent", "node -m art"];
  const plan = (...extra) => {
    const r = run([...args, ...extra, "--dry-run"], options);
    assert.equal(r.code, 0, r.err);
    return JSON.parse(r.out).page;
  };
  assert.deepEqual(plan(...flags, "--browser", process.execPath), { agent: "flag", requestedModel: "art", preview: "flag" });
  assert.deepEqual(plan(...flags, "--no-preview"), { agent: "flag", requestedModel: "art", preview: "off" });
  assert.deepEqual(plan("--no-defaults"), { agent: "worker", requestedModel: null, preview: "off" });
  for (const extra of [[], flags, ["--no-preview"], [...flags, "--browser", process.execPath, "--no-preview"]]) {
    const r = run([...args, ...extra], options);
    assert.notEqual(r.code, 0);
    assert.ok(!r.calls.some(c => c[0] === "run"));
  }
  const r = run([...args, ...flags, "--no-preview"], options);
  assert.equal(r.code, 0, r.err);
  const call = r.calls.find(c => c[0] === "run");
  assert.ok(!call.some(s => s.startsWith("CHROME_BIN=")));
  assert.match(call.at(-1), /unpreviewed/);
});

test("review ignores checkout settings, loose tasks, wrong roots and other projects", () => {
  const { cwd, args, options, lead } = configuredReview();
  mkdirSync(join(cwd, ".config/agent-system"), { recursive: true });
  writeFileSync(join(cwd, ".config/agent-system/tower-review.json"), "invalid");
  for (const [label, dir] of [["paper",cwd], ["other",root], ["",root], ["constructor",root]]) {
    lead.labels["task.project"] = label;
    lead.cwd = dir;
    const r = run([...args,"--dry-run"], options);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(r.out).page, { agent: "worker", requestedModel: null, preview: "off" });
  }
});

test("review refuses invalid or writable defaults privately before reserving the folder", () => {
  const { cwd, args, options, file, profile, save } = configuredReview();
  const reject = () => {
    const r = run(args, options);
    assert.notEqual(r.code, 0);
    assert.doesNotMatch(r.err, /private-value/);
    assert.ok(!r.calls.some(c => c[0] === "run"));
    assert.ok(!existsSync(join(cwd, "private")));
  };
  for (const bad of [null, [], { root: 4 }, { root, browser: 42 }, { root, pageAgent: "foo\nbar" },
    { root, pageAgent: "./local" }, { root, reviewAgent: "node" }, { root, browser: "relative" }]) {
    save(bad);
    reject();
  }
  writeFileSync(file, "private-value is invalid");
  reject();
  assert.equal(run([...args, "--no-defaults", "--dry-run"], options).code, 0);
  save(profile);
  chmodSync(file, 0o666);
  reject();
  chmodSync(file, 0o600);
  chmodSync(dirname(file), 0o777);
  reject();
  chmodSync(dirname(file), 0o700);
  const link = join(file + ".link");
  writeFileSync(link, readFileSync(file), { mode: 0o600 });
  rmSync(file);
  symlinkSync(link, file);
  reject();
});

test("review rejects stale leads, unsafe destinations and bad commands before starting anyone", () => {
  const { cwd, args, options } = reviewProject();
  symlinkSync(root, join(cwd, "escape"));
  symlinkSync("absent", join(cwd, "taken"));
  for (const [bad, changes] of [
    [[...args, "--review-agent", "does-not-exist-111111"]], [[...args, "--browser", "relative"]],
    [[...args, "--repo", ".", "--repo", "."]], [[...args, "--unsafe"]],
    [args.with(1, "HEAD")], [args.with(1, "missing")], [args.with(2, "escape/wrong")],
    [args.with(2, ".git/wrong")], [args.with(2, "taken")], [args.with(3, "line\nbreak")],
    [args, { terms: [me("t4"), lead()] }], [args, { terms: [...options.terms, lead("t4")] }],
    [args, { terms: [lead("t9", { cwd, status: agent("blocked") })] }],
    [args, { env: { ...options.env, GIT_DIR: cwd } }],
  ]) {
    const r = run(bad, { ...options, ...changes });
    assert.notEqual(r.code, 0, JSON.stringify(bad));
    assert.equal(r.calls.some(c => c[0] === "run"), false);
    assert.equal(existsSync(join(cwd, "private")), false);
  }
});

test("review preserves a partial launch and reports a prompt without reading it or retrying", () => {
  const { cwd, args, options } = reviewProject();
  options.env.FAKE_RUN_RESULTS = '["t50",null]';
  options.terms[1].status = agent("blocked", "operator decision");
  const r = run([...args, "--review-agent", "node reviewer"], options);
  assert.equal(r.code, 1);
  assert.equal(r.calls.filter(c => c[0] === "run").length, 2);
  assert.equal(r.calls.some(c => ["read", "send", "keys", "kill"].includes(c[0])), false);
  assert.match(r.out, /t50 blocked/);
  assert.doesNotMatch(r.out, /wait --pending/);
  assert.match(r.err, /review start unconfirmed/);
  assert.equal(readFileSync(join(cwd, "private/page.address"), "utf8"), "t50\n");
  assert.ok(!existsSync(join(cwd, "private/review.address")));
});

test("review starts nested work at the lead project root and flags a silent startup", () => {
  const { cwd, args, options } = reviewProject();
  options.terms[0].cwd = root;
  options.terms[1].status = null;
  const r = run([...args, "--review-agent", "node reviewer"], options);
  assert.equal(r.code, 1);
  assert.match(r.out, /t50 unknown/);
  assert.match(r.out, /wait --pending t51/);
  assert.doesNotMatch(r.out, /wait --pending t50/);
  for (const c of r.calls.filter(c => c[0] === "run")) {
    assert.equal(c[c.indexOf("--cwd") + 1], root);
    assert.ok(c.at(-1).includes(join(cwd, "private")));
  }
  assert.ok(!r.calls.some(c => ["read", "send", "keys", "kill"].includes(c[0])));
});

const callback = "desk.test/t3b";
const peer = (extra = {}) => worker(callback, "working", {
  unlisted: true, turn: 7, created_ms: 12345, foreground: { argv: ["/bin/claude"] }, ...extra,
});
const peerTimeout = { ...timeout, terminal: callback, status: "working", turn: 7 };
const peerDone = { terminal: callback, ended: true, reason: "status", status: "done", turn: 8 };
const pendingPeer = (fields, reply, { others = [], ...options } = {}) => run(["wait", "--pending", callback, "--timeout", "30"], {
  terms: [lead("t9"), ...others, peer(fields)], waits: { [callback]: reply }, ...options,
});
const gets = (r) => r.calls.filter(([cmd]) => cmd === "get").map(([, address]) => address);

test("wait: one exact callback among hundreds of settled locals, timeout and later turn", () => {
  const others = Array.from({ length: 320 }, (_, i) => worker(`t${100 + i}`, "done"));
  const state = mkdtempSync(join(root, "peer-"));
  const quiet = pendingPeer({}, peerTimeout, { others, state });
  assert.equal(quiet.code, 0, quiet.err);
  assert.deepEqual(gets(quiet), ["t9", callback, callback]);
  assert.deepEqual(waited(quiet), [callback]);
  assert.match(quiet.out, /timed out.*result files/);
  assert.match(quiet.out, /desk\.test\/t3b: working \(turn 7\)/);
  assert.match(quiet.out, /320 done/);
  const completed = pendingPeer({ afterWait: { status: agent("done"), turn: 8 } }, peerDone, { others, state });
  assert.equal(completed.code, 0, completed.err);
  assert.deepEqual(waited(completed), [callback]);
  assert.match(completed.out, /^desk\.test\/t3b: done .*verify the result file/);
  assert.match(completed.out, /done \(turn 8\)/);
  for (const r of [quiet, completed]) assert.ok(r.calls.every(([cmd]) => ["ls", "get", "wait"].includes(cmd)));
  const unscoped = run(["wait"], { terms: [lead("t9"), ...others, peer()], state });
  assert.deepEqual(gets(unscoped), ["t9"]);
  assert.deepEqual(waited(unscoped), []);
});

test("wait: direct lookup requires an exact remote miss and a live foreground worker of this task", () => {
  for (const address of ["t3b", "desk.test/name", "-x/t2", "desk/t2/x", "desk/t0", "desk/t1a", "t2/t3", "desk/t12345678"]) {
    const r = run(["wait", "--pending", address], { terms: [lead("t9"), peer()] });
    assert.equal(r.code, 2);
    assert.deepEqual(gets(r), ["t9"]);
    assert.deepEqual(waited(r), []);
  }
  const earlier = pendingPeer({ unlisted: false, labels: { "task.role": "worker", "task.was": "lead" } }, peerTimeout);
  assert.deepEqual(gets(earlier), ["t9"]);
  assert.equal(earlier.code, 2);
  for (const atGet of [null, "malformed", { address: "t3b" }, { address: "other/t3b" }, { state: "finished" },
    { labels: { "task.id": "k2", "task.role": "worker" } }, { labels: { "task.id": "k1", "task.role": "shell" } },
    { labels: { "task.id": "k1", "task.role": "worker", "task.was": "lead" } }, { status: null },
    { status: agent("invalid") }, { foreground: { argv: ["sh"] } }, { foreground: { argv: [123] } }, { turn: "7" }, { created_ms: {} }]) {
    const r = pendingPeer({ atGet }, peerTimeout);
    assert.equal(r.code, 1, JSON.stringify(atGet));
    assert.deepEqual(waited(r), []);
    assert.deepEqual(gets(r), ["t9", callback]);
    assert.match(r.out, /desk\.test\/t3b: unresolved/);
    assert.doesNotMatch(r.out, /has ended|none .*working|: done/);
  }
  const noForeground = pendingPeer({ foreground: undefined, pid: 101 }, peerTimeout, {
    env: { FAKE_ROOT_PS: "101 101 102 tty S sh", FAKE_FG_PS: "102 102 102 tty S claude" },
  });
  assert.deepEqual(waited(noForeground), []);
});

test("wait: a peer wait failure or mismatched turn never yields completion", () => {
  for (const reply of ["failed", null, { ...peerDone, terminal: undefined }, { ...peerDone, terminal: "other/t3b" },
    { ...peerDone, turn: "8" }, { ...peerDone, turn: 6 }, { ...peerDone, ended: false }, { ...peerDone, status: "missing" }]) {
    const r = pendingPeer({}, reply);
    assert.equal(r.code, 1, JSON.stringify(reply));
    assert.match(r.out, /unknown state/);
    assert.deepEqual(gets(r), ["t9", callback, callback]);
    assert.doesNotMatch(r.out, /has ended|: done/);
  }
  const stale = pendingPeer({ status: agent("idle") }, { ...peerDone, turn: 7, status: "idle" });
  assert.match(stale.out, /no newer turn confirmed/);
  for (const afterWait of [{ created_ms: 54321 }, { address: "other/t3b" }, { turn: 6 }, { turn: 9 }, "malformed", {}]) {
    const r = pendingPeer({ afterWait }, peerDone);
    assert.equal(r.code, 1, JSON.stringify(afterWait));
    assert.match(r.out, /unresolved/);
    assert.doesNotMatch(r.out, /: done|has ended/);
  }
});

test("wait: lost peer stays unresolved with the last verified turn, then returns with a result to inspect", () => {
  for (const reply of [peerTimeout, "failed", { ...peerDone, reason: "exit" }]) {
    const r = pendingPeer({ afterWait: null }, reply);
    assert.equal(r.code, 1);
    assert.match(r.out, /unresolved \(last known turn 7\)/);
    assert.doesNotMatch(r.out, /has ended|: done|none .*working/);
  }
  const state = mkdtempSync(join(root, "rejoin-"));
  const lost = pendingPeer({ afterWait: null }, peerDone, { state });
  assert.equal(lost.code, 1);
  assert.match(lost.out, /unresolved \(last known turn 7\)/);
  assert.doesNotMatch(lost.out, /has ended|: done|none .*working/);
  const absent = pendingPeer({ atGet: null }, peerTimeout, { state });
  assert.deepEqual(waited(absent), []);
  assert.match(absent.out, /last known turn 7/);
  const back = pendingPeer({ status: agent("done"), turn: 8 }, peerDone, { state });
  assert.equal(back.code, 0, back.err);
  assert.match(back.out, /turn changed.*result file/);
  assert.match(back.out, /done \(turn 8\)/);
  assert.deepEqual(waited(back), []);
  for (const r of [lost, absent, back]) assert.ok(r.calls.every(([cmd]) => ["ls", "get", "wait"].includes(cmd)));
});

test("wait: a relisted callback must match its original creation time before reporting a newer turn", () => {
  const state = mkdtempSync(join(root, "relist-"));
  const saved = () => JSON.parse(readFileSync(join(state, "tower", "wait-t9.json"))).workers[callback];
  const back = { unlisted: false, turn: 8, status: agent("done") };
  assert.equal(pendingPeer({ afterWait: null }, peerDone, { state }).code, 1);
  const other = run(["wait", "--pending", "t2"], {
    state, terms: [lead("t9"), worker("t2", "working"), peer(back)], waits: { t2: timeout },
  });
  assert.deepEqual(gets(other), ["t9"]);
  assert.equal(saved().created_ms, 12345);
  assert.equal(saved().turn, 7);
  for (const extra of [{ created_ms: 99999 }, { created_ms: undefined }, { atGet: null }, { foreground: undefined, pid: 101 }]) {
    const r = pendingPeer({ ...back, ...extra }, peerDone, { state });
    assert.equal(r.code, 1);
    assert.deepEqual(gets(r), ["t9", callback]);
    assert.deepEqual(waited(r), []);
    assert.match(r.out, /unresolved \(last known turn 7\)/);
    assert.doesNotMatch(r.out, /: done|has ended|turn changed/);
    assert.equal(saved().created_ms, 12345);
  }
  const r = pendingPeer(back, peerDone, { state });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(gets(r), ["t9", callback]);
  assert.deepEqual(waited(r), []);
  assert.match(r.out, /turn changed.*result file/);
  assert.match(r.out, /done \(turn 8\)/);
  assert.equal(saved().created_ms, 12345);
});

test("wait: a peer exit needs a matching finished record, even when the foreground is gone", () => {
  const exit = { ...peerDone, reason: "exit", status: null, exit_code: 3 };
  const finished = { state: "finished", turn: 8, status: null, foreground: null, exit_code: 3 };
  assert.match(pendingPeer(finished, exit).out, /unresolved/);
  const r = pendingPeer({ afterWait: finished }, exit);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(gets(r), ["t9", callback, callback]);
  assert.match(r.out, /desk\.test\/t3b has ended \(exit 3\)/);
  assert.match(r.out, /ended \(turn 8\)/);
  assert.doesNotMatch(r.out, /unresolved|: done/);
  for (const extra of [{ created_ms: 333 }, { created_ms: null }, { state: "live" }, { turn: 9 }, { exit_code: 0 }, { exit_code: undefined },
    { status: agent("working") }, { labels: { "task.id": "k1", "task.role": "shell" } }]) {
    const bad = pendingPeer({ afterWait: { ...finished, ...extra } }, exit);
    assert.equal(bad.code, 1);
    assert.match(bad.out, /unresolved/);
    assert.doesNotMatch(bad.out, /has ended|: ended|: done/);
  }
  const state = mkdtempSync(join(root, "exit-"));
  assert.equal(pendingPeer({ afterWait: null }, exit, { state }).code, 1);
  const back = pendingPeer({ ...finished, unlisted: false }, exit, { state });
  assert.equal(back.code, 0, back.err);
  assert.deepEqual(waited(back), []);
  assert.match(back.out, /has ended since your last wait/);
});

test("wait: peer checks preserve task-wide news, the progress clock and the lookup budget", () => {
  const blocked = pendingPeer({ status: agent("blocked") }, peerTimeout);
  assert.deepEqual(waited(blocked), []);
  assert.match(blocked.out, /blocked \(hc read/);
  const changed = pendingPeer({ afterWait: { status: agent("error"), turn: 8 } }, { ...peerTimeout, reason: "message" }, {
    others: [worker("t2", "done")], env: { FAKE_LS_AFTER: JSON.stringify([lead("t9"), worker("t2", "blocked")]) },
  });
  assert.match(changed.out, /message reached you/);
  assert.match(changed.out, /t2: blocked/);
  assert.match(changed.out, /desk\.test\/t3b: error/);
  const state = mkdtempSync(join(root, "clock-"));
  const at = (ms) => pendingPeer({}, peerTimeout, { state, env: { NODE_OPTIONS: `--import=data:text/javascript,Date.now=()=>${ms}` } });
  assert.doesNotMatch(at(1000000).out, /10-minute/);
  const due = at(1600000);
  assert.match(due.out, /10-minute/);
  assert.match(due.err, /Time budget exhausted/);
  assert.deepEqual(waited(due), []);
  assert.deepEqual(gets(due), ["t9"]);
  assert.doesNotMatch(at(1601000).out, /10-minute/);
  const slow = run(["wait", "--pending", `${callback},desk.test/t4`, "--timeout", "1"], {
    terms: [lead("t9"), peer({ atGet: "sleep" }), peer({ address: "desk.test/t4" })],
  });
  assert.equal(slow.code, 1);
  assert.deepEqual(waited(slow), []);
  assert.deepEqual(gets(slow), ["t9", callback]);
  assert.match(slow.out, /desk\.test\/t4: unresolved/);
});
