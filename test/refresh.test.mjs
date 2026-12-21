// A private socket, no hc binary, no real clients or prompts.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { guideRole, guides, needsGuides, reminder } from "../skills/tower/refresh.mjs";

const script = fileURLToPath(new URL("../skills/tower/refresh.mjs", import.meta.url));
const role = (app, labels = {}) => ({
  address: "t2", state: "live", status: { app, state: "done" }, created_ms: 10,
  labels: { "task.role": "lead", "task.id": "x2", "task.ask": "private", ...labels },
});

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "tg-"));
  const path = join(root, "s");
  const calls = [];
  const server = createServer(client => {
    client.on("error", () => {});
    client.once("data", bytes => {
      const q = JSON.parse(bytes);
      calls.push(q.method);
      assert.deepEqual(q, { jsonrpc: "2.0", id: 1, method: "terminal.get", params: { terminal: "t2" } });
      if (row === null) return client.end("bad reply\n");
      client.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: row }) + "\n");
    });
  });
  t.after(() => { server.close(); rmSync(root, { force: true, recursive: true }); });
  let row;
  server.listen(path);
  await once(server, "listening");
  symlinkSync(script, join(root, "helper.mjs"));
  function run(term, args, extra, input = "") {
    row = term;
    const env = { HOME: root, HC_TERMINAL_ID: "t2", HC_TERMINAL_SOCKET: path, ...extra };
    return new Promise(resolve => {
      const child = execFile(process.execPath, [join(root, "helper.mjs"), ...args], { timeout: 5000, env },
        (err, out, stderr) => resolve({ code: err ? err.code : 0, out, stderr }));
      child.stdin.on("error", () => {}).end(input);
    });
  }
  return { run, calls, root };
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
