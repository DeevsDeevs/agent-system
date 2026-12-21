// A private socket, no hc binary, no real clients or prompts.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { guideRole, guides, needsGuides, reminder } from "../skills/tower/refresh.mjs";

const script = fileURLToPath(new URL("../skills/tower/refresh.mjs", import.meta.url));
const role = (app, labels = {}) => ({
  address: "t2", pid: 23, turn: 1, state: "live", status: { app, state: "done" }, created_ms: 10,
  labels: { "task.role": "lead", "task.id": "x2", "task.ask": "private", ...labels },
});

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "tg-"));
  const path = join(root, "s");
  const calls = [];
  const connections = [];
  const server = createServer(client => {
    client.on("error", () => {});
    connections.push(true);
    let seq = 0;
    client.on("data", bytes => {
      const q = JSON.parse(bytes);
      calls.push(q.method);
      assert.equal(q.jsonrpc, "2.0");
      assert.equal(q.id, ++seq);
      if (q.method === "terminal.get") assert.deepEqual(q.params, { terminal: "t2" });
      else {
        assert.equal(q.method, "terminal.label");
        assert.deepEqual(q.params, { terminal: "t2", labels: { "tower.guides": "served:" + guides().id } });
        Object.assign(row.labels, q.params.labels);
      }
      if (seq === 2 && row?.disconnect) return client.end();
      if (seq === 2 && row?.change) Object.assign(row, row.change);
      if (row === null) return client.end("bad reply\n");
      client.write(JSON.stringify({ jsonrpc: "2.0", id: seq, result: row }) + "\n");
    });
  });
  t.after(() => { server.close(); rmSync(root, { force: true, recursive: true }); });
  let row;
  server.listen(path);
  await once(server, "listening");
  symlinkSync(script, join(root, "helper.mjs"));
  function run(term, args, extra, input = "", entry = join(root, "helper.mjs")) {
    row = term;
    const env = { HOME: root, HC_TERMINAL_ID: "t2", HC_TERMINAL_SOCKET: path, ...extra };
    return new Promise(resolve => {
      const child = execFile(process.execPath, [entry, ...args], { timeout: 5000, env },
        (err, out, stderr) => resolve({ code: err ? err.code : 0, out, stderr }));
      child.stdin.on("error", () => {}).end(input);
    });
  }
  const sync = (term, extra) => run(term, ["sync"], extra, "", join(dirname(script), "tower.mjs"));
  return { run, calls, root, connections, sync };
}

test("a replacement of the same version stays quiet after sync, changed guides re-arm it", () => {
  const g = guides();
  assert.match(g.id, /^[0-9a-f]{12}$/);
  const old = role("claude");
  assert.ok(needsGuides(old, g));
  const recent = { ...old, created_ms: Math.ceil(g.updated) + 1 };
  assert.ok(!needsGuides(recent, g));
  recent.labels["tower.guides"] = "pending:" + g.id;
  assert.ok(needsGuides(recent, g));
  old.labels["tower.guides"] = "served:" + g.id;
  assert.ok(!needsGuides(old, g));
  assert.ok(needsGuides(old, { id: "0123456789ab", updated: 1 }));
  assert.equal(guideRole(role("codex", { "task.was": "lead" })), undefined);
});

test("hooks only remind the current assigned program, without copying private fields", async t => {
  const { run } = await fixture(t);
  for (const [client, app] of [["claude", "claude-code"], ["codex", "codex"], ["agy", "antigravity"]]) {
    const term = role(app);
    const args = ["prompt", client];
    const hint = input => run(term, args, {}, JSON.stringify({ invocationNum: input, prompt: "private" }));
    const r = await hint(0);
    assert.equal(r.code, 0);
    assert.equal(r.stderr, "");
    assert.deepEqual(JSON.parse(r.out), client === "agy" ? { injectSteps: [{ systemMessage: { systemMessage: reminder } }] }
      : { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: reminder } });
    if (client === "agy") assert.equal((await hint(1)).out, "{}\n");
    term.labels["tower.guides"] = "served:" + guides().id;
    assert.equal((await hint(0)).out, client === "agy" ? "{}\n" : "");
  }
});

test("absent or invalid endpoints, unrelated, changed and retired terminals give no prompt", async t => {
  const { run, root, calls } = await fixture(t);
  const args = ["prompt", "claude"];
  const lead = role("claude");
  for (const extra of [{ HC_TERMINAL_ID: "box/t2" }, { HC_TERMINAL_SOCKET: "" }, { HC_TERMINAL_SOCKET: root }])
    assert.equal((await run(lead, args, extra)).out, "");
  chmodSync(root, 0o755);
  assert.equal((await run(lead, args)).out, "");
  assert.equal(calls.length, 0);
  chmodSync(root, 0o700);
  for (const term of [null, { ...lead, address: "t6" }, { ...lead, state: "finished" }, { ...lead, labels: {} },
    role("codex"), role("claude", { "task.role": "shell" }), role("claude", { "task.was": "lead" })])
    assert.deepEqual(await run(term, args), { code: 0, out: "", stderr: "" });
});

test("the legacy launcher accepts a managed worker without requiring a profile or prior status", async t => {
  const { run } = await fixture(t);
  const term = role("claude", { "task.role": "worker", "tower.brief": "1234567890abcdef1234" });
  term.status = null;
  const args = ["worker"];
  assert.deepEqual(await run(term, args), { code: 0, out: "", stderr: "" });
  for (const change of [{ "task.id": "" }, { "task.was": "lead" }, { "tower.eye": "1" },
    { "task.role": "lead" }, { "tower.brief": "x" }, { "tower.brief": null }]) {
    const r = await run({ ...term, labels: { ...term.labels, ...change } }, args);
    assert.equal(r.code, 1);
    assert.doesNotMatch(r.stderr, /private/);
  }
  assert.equal((await run(null, args)).code, 1);
  assert.equal((await run(term, args, { HC_TERMINAL_SOCKET: "" })).code, 1);
});


test("sync supplies just this role on one connection and keeps the open question", async t => {
  const { calls, connections, sync } = await fixture(t);
  const id = guides().id;
  for (const [name, labels] of [["Lead", {}], ["Worker", { "task.role": "worker" }],
    ["Eye", { "tower.eye": "1", "tower.area": "orchard", "task.role": null }]]) {
    const term = role("claude", { ...labels, "tower.guides": "pending:" + id });
    const before = structuredClone(term);
    const count = connections.length;
    const r = await sync(term, { HC_SOCKET: "/unused", HC_SESSION: "different" });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(connections.length, count + 1);
    assert.deepEqual(calls.splice(0), ["terminal.get", "terminal.get", "terminal.label"]);
    assert.ok(r.out.includes(" · " + name.toLowerCase() + "\n"));
    assert.equal(/^# Lead$/m.test(r.out), name === "Lead");
    assert.equal(/^# Eye$/m.test(r.out), name === "Eye");
    before.labels["tower.guides"] = "served:" + id;
    assert.deepEqual(term, before);
    assert.equal((await sync(term)).code, 0);
    assert.deepEqual(calls.splice(0), ["terminal.get", "terminal.get"]);
  }
});

test("sync never switches cores, clears a different requested version or marks a replaced role", async t => {
  const { calls, sync } = await fixture(t);
  const term = role("codex");
  const mismatch = role("codex", { "tower.guides": "pending:ffffffffffff" });
  const result = await sync(mismatch);
  assert.notEqual(result.code, 0);
  assert.ok(result.stderr.includes(guides().id) && result.stderr.includes("ffffffffffff"));
  assert.equal(result.out, "");
  for (const change of [{ pid: 25 }, { created_ms: 12 }, { turn: 4 }, { status: null },
                        { labels: { "task.was": "lead" } }])
    assert.notEqual((await sync({ ...term, change })).code, 0);
  assert.notEqual((await sync({ ...term, disconnect: true })).code, 0);
  assert.notEqual((await sync(term, { HC_TERMINAL_SOCKET: "" })).code, 0);
  assert.ok(!calls.includes("terminal.label"));
});
