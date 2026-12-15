// Entirely isolated commands and fake model catalogs. No credentials, real hc or model calls.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lookup, parseCatalog, routes } from "../skills/tower/workers.mjs";

const cli = fileURLToPath(new URL("../skills/tower/tower.mjs", import.meta.url));
const conf = () => ({
  profiles: {
    pen: { client: "claude", model: "fable", permissionMode: "auto" },
    engine: { client: "codex", model: "gpt-*-series" },
    exact: { client: "codex", model: "gpt-3.9-series" },
    independent: { client: "agy", model: "gemini-*-example-high" },
  },
  roles: { build: "engine", review: "engine", page: "pen", check: "independent", default: "inherit" },
});
function world(t) {
  const home = mkdtempSync(join(tmpdir(), "worker-choices-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, "bin"),
    dir = join(home, ".config/agent-system");
  mkdirSync(bin);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const config = join(dir, "tower-workers.json"),
    repo = join(home, "app"),
    log = join(home, "calls.log");
  mkdirSync(repo);
  const lead = {
    address: "t2",
    cwd: home,
    state: "live",
    pid: 10,
    turn: 5,
    status: { app: "codex", state: "working" },
    labels: { "task.id": "w9", "task.role": "lead", "task.project": "garden", "task.area": "indoor" },
  };
  const worker = {
    ...lead,
    address: "t50",
    pid: 11,
    parent: "t2",
    labels: { "task.id": "w9", "task.role": "worker" },
  };
  const cfg = conf();
  const save = () => writeFileSync(config, JSON.stringify(cfg), { mode: 0o600 });
  save();
  const terms = (...rows) => writeFileSync(join(home, "terms.json"), JSON.stringify(rows));
  terms(lead, worker, { ...worker, address: "t51", pid: 12 });
  const script = (name, body) => writeFileSync(join(bin, name), "#!/bin/sh\n" + body + "\n", { mode: 0o700 });
  copyFileSync(new URL("./fake-tower-hc.mjs", import.meta.url), join(home, "fake.mjs"));
  script(
    "hc",
    `if [ "$1" = exec ]; then
  echo "$*" >>"$HOME/probes"
  test "$3" = orchard && test "$7" = codex || exit 3
  printf '%s\\n' '{"models":[{"slug":"gpt-4-series","visibility":"list"}]}'
  exit 0
fi
exec node "$HOME/fake.mjs" "$@"`
  );
  script(
    "codex",
    `echo "codex $*" >>"$HOME/probes"
test "$*" = '--no-daemon debug models' || exit 2
cat "$HOME/catalog"`
  );
  script(
    "claude",
    `echo "claude $*" >>"$HOME/probes"
test "$*" = --help || exit 2
printf "%s\\n" "Options:" "  --model <model>  Use an alias e.g. 'fable' or 'opus'" "  --next  'wrong'"`
  );
  script(
    "agy",
    `echo "agy $*" >>"$HOME/probes"
test "$*" = models || exit 2
printf 'gemini-5-example-high\\tExample\\ngemini-8-example-low\\tOther\\n'`
  );
  const catalog = (...ids) =>
    writeFileSync(
      join(home, "catalog"),
      JSON.stringify({
        models: [
          ...ids.map((slug) => ({ slug, visibility: "list" })),
          { slug: "gpt-9-series", visibility: "hide" },
        ],
      })
    );
  catalog("gpt-3.9-series", "gpt-3.10-series", "gpt-7-other", "gpt-4-series-preview");
  const env = {
    HOME: home,
    PATH: bin + ":" + process.env.PATH,
    FAKE: home,
    HC_TERMINAL_ID: "t2",
    TOWER_LOOK_MS: "0",
    TOWER_WORKER: join(bin, "fallback"),
    FAKE_RUN_RESULTS: '["t50","t51"]',
  };
  script("fallback", "exit 8");
  function run(...args) {
    writeFileSync(log, "");
    const r = spawnSync(process.execPath, [cli, ...args], { cwd: home, env, encoding: "utf8", timeout: 6000 });
    assert.ifError(r.error);
    const calls = readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((s) => JSON.parse(s));
    const launches = calls.filter((c) => c[0] === "run");
    return {
      code: r.status,
      out: r.stdout,
      err: r.stderr,
      calls,
      launches,
      ok() {
        assert.equal(r.status, 0, r.stderr);
        return JSON.parse(r.stdout);
      },
      refused() {
        assert.notEqual(r.status, 0);
        assert.equal(launches.length, 0);
        return r.stderr;
      },
    };
  }
  function git(...args) {
    const r = spawnSync(
      "git",
      [
        "-C",
        repo,
        "-c",
        "user.name=Tester",
        "-c",
        "user.email=test@example.test",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { env: { ...env, GIT_CONFIG_NOSYSTEM: "1" }, encoding: "utf8" }
    );
    assert.equal(r.status, 0, r.stderr);
  }
  function history() {
    git("init", "-q");
    git("commit", "-qm", "first", "--allow-empty");
    git("commit", "-qm", "next", "--allow-empty");
    return ["review", "HEAD^", "output", "An example", "--repo", "app"];
  }
  const probes = () =>
    existsSync(join(home, "probes")) ? readFileSync(join(home, "probes"), "utf8").trim().split("\n") : [];
  return { cfg, config, dir, bin, home, run, probes, terms, lead, worker, save, catalog, history, env };
}

test("longest hyphen-delimited role wins inside the most specific applicable scope", () => {
  const cfg = {
    ...conf(),
    areas: { indoor: { build: "pen" } },
    projects: { garden: { root: "/garden", roles: { "build-fast": "exact" } } },
  };
  const layers = routes(cfg, { area: "indoor", project: "garden", cwd: "/garden" });
  assert.deepEqual(lookup(layers, "build-fast-ui"), { source: "project", rule: "build-fast", profile: "exact" });
  assert.equal(lookup(layers, "build-ui").profile, "pen");
  assert.equal(lookup(layers, "builder").profile, "inherit");
  assert.equal(lookup(layers, "check-abc").profile, "independent");
  assert.equal(
    lookup(routes(cfg, { area: "indoor", project: "garden", cwd: "/different" }), "build-fast").profile,
    "pen"
  );
  assert.equal(
    lookup(routes(cfg, { on: "orchard", area: "indoor", project: "garden", cwd: "/garden" }), "build"),
    null
  );
});

test("model catalog parsing rejects extra lines, hidden IDs and unadvertised aliases", () => {
  assert.deepEqual(parseCatalog("claude", "Flags:\n  --model <model> e.g. 'opus',\n   'sonnet'\n  -p  'bad'"), [
    "opus",
    "sonnet",
  ]);
  assert.deepEqual(parseCatalog("agy", "warning\ngemini-3-fake-high\tExample\n"), ["gemini-3-fake-high"]);
  for (const [client, text] of [
    ["codex", '{"models":[{"visibility":"hide","slug":"abc"}]}'],
    ["codex", '{"models":[{"visibility":"list","slug":"--flag"}]}'],
    ["agy", "--bad\tFake"],
    ["claude", "'something'"],
  ])
    assert.throws(() => parseCatalog(client, text));
});

test("the launch, dry run and current task agree on the resolved model and source", (t) => {
  const w = world(t);
  const preview = w.run("spawn", "build-ui", "--dry-run");
  assert.equal(preview.ok().requestedModel, "gpt-3.10-series");
  assert.equal(preview.launches.length, 0);
  assert.deepEqual(w.probes(), ["codex --no-daemon debug models"]);
  const r = w.run("spawn", "build-ui", "a private request");
  assert.equal(r.code, 0, r.err);
  assert.equal(r.launches.length, 1);
  const a = r.launches[0];
  assert.deepEqual(a.slice(-5, -1), ["codex", "--no-daemon", "--model", "gpt-3.10-series"]);
  const l = a.find((x) => x.startsWith("tower.choice=")).slice(13);
  assert.deepEqual(JSON.parse(l), { client: "codex", model: "gpt-3.10-series", source: "global", rule: "build" });
  w.worker.labels["tower.choice"] = l;
  w.terms(w.lead, w.worker);
  assert.match(w.run("tasks", "--task", "w9").out, /requested gpt-3\.10-series \(global · build\)/);
  assert.doesNotMatch(preview.out + r.out, /private request|TOWER_AGENT=/);
  assert.equal(w.probes().length, 1);
});

test("ordinary launches re-read preferences and cache only lists, with forced and due refreshes", (t) => {
  const w = world(t);
  const pick = () => w.run("spawn", "build", "--dry-run").ok().requestedModel;
  assert.equal(pick(), "gpt-3.10-series");
  w.cfg.roles.build = "exact";
  w.save();
  assert.equal(pick(), "gpt-3.9-series");
  w.catalog("gpt-3.9-series", "gpt-4-series");
  w.cfg.roles.build = "engine";
  w.save();
  assert.equal(pick(), "gpt-3.10-series");
  const now = w.run("workers", "--refresh", "--json").ok();
  assert.equal(now.catalogs.length, 3);
  assert.ok(now.catalogs.every((c) => !c.cached));
  assert.equal(pick(), "gpt-4-series");
  assert.equal(w.probes().length, 4);
  for (const name of readdirSync(w.dir).filter((v) => v.startsWith("tower-catalog-"))) {
    const file = join(w.dir, name);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const data = JSON.parse(readFileSync(file, "utf8"));
    assert.deepEqual(Object.keys(data).sort(), ["checked", "client", "models"]);
    data.checked -= 25 * 3600000;
    writeFileSync(file, JSON.stringify(data));
  }
  w.catalog("gpt-4.1-series");
  assert.equal(pick(), "gpt-4.1-series");
  assert.equal(w.probes().length, 5);
  assert.match(w.run("spawn", "review", "--use", "exact", "check").refused(), /does not list/);
});

test("a missing client, stale catalog or unlisted family never falls back to another model", (t) => {
  const w = world(t);
  w.catalog("gpt-7-other");
  assert.match(w.run("spawn", "build", "go").refused(), /does not list/);
  writeFileSync(join(w.home, "catalog"), "private-bad-data");
  assert.doesNotMatch(w.run("workers", "--refresh").refused(), /private-bad-data/);
  w.env.PATH = w.bin;
  symlinkSync(process.execPath, join(w.bin, "node"));
  rmSync(join(w.bin, "codex"));
  assert.match(w.run("spawn", "build", "go").refused(), /Missing codex/);
});

test("explicit instructions win once, without printing raw commands or changing preferences", (t) => {
  const w = world(t);
  const name = w.run("spawn", "build", "--use", "pen", "--dry-run").ok();
  assert.equal(name.requestedModel, "fable");
  assert.equal(name.source, "flag");
  const r = w.run("spawn", "build", "--agent", "node --model fictional --private private-flag", "--dry-run");
  assert.doesNotMatch(r.out, /private-flag/);
  assert.equal(r.ok().source, "flag");
  assert.equal(w.run("spawn", "build", "--dry-run").ok().requestedModel, "gpt-3.10-series");
  for (const extra of [
    ["--use", "other"],
    ["--use", "inherit"],
    ["--use", "exact", "--agent", "node"],
    ["--agent", "node", "--agent", "node"],
  ])
    w.run("spawn", "build", ...extra, "go").refused();
});

test("project and area choices use the task owner, including a delegated worker", (t) => {
  const w = world(t);
  w.cfg.projects = { garden: { root: w.home, roles: { build: "exact" } } };
  w.cfg.areas = { indoor: { build: "pen" } };
  w.save();
  const pick = () => w.run("spawn", "build-ui", "--dry-run").ok();
  assert.equal(pick().source, "project");
  w.env.HC_TERMINAL_ID = "t50";
  assert.equal(pick().source, "project");
  w.lead.cwd = join(w.home, "app");
  w.terms(w.lead, w.worker);
  assert.equal(pick().source, "area");
  w.terms(w.worker);
  w.run("spawn", "build", "go").refused();
});

test("remote roles require a named destination and query that host only", (t) => {
  const w = world(t);
  w.cfg.remotes = { orchard: { build: "engine" }, away: { build: "engine" } };
  w.save();
  const args = ["--on", "orchard", "--cwd", "/app"];
  const direct = w.run("spawn", "build", ...args, "check");
  assert.equal(direct.code, 0, direct.err);
  assert.ok(direct.launches[0].includes("gpt-4-series"));
  assert.deepEqual(w.probes(), ["exec --on orchard --timeout 15 -- codex --no-daemon debug models"]);
  assert.equal(w.run("spawn", "build", "--dry-run").ok().requestedModel, "gpt-3.10-series");
  assert.equal(w.run("spawn", "build", "--on", "other", "--cwd", "/app", "--dry-run").ok().source, "worker script");
  w.run("spawn", "build", "--on", "away", "--cwd", "/app", "go").refused();
  const before = w.probes().length;
  w.run("spawn", "build", "--on", "orchard", "go").refused();
  assert.equal(w.probes().length, before);
});

test("trusted profile data never supplies free-form command text, repository policy or weak permissions", (t) => {
  const w = world(t);
  const bad = () => w.run("spawn", "check", "go").refused();
  for (const delta of [
    { extra: 1 },
    { refreshHours: 0 },
    { roles: { page: "typo" } },
    { profiles: null },
    { verify: "no" },
    { roles: { "check*": "engine" } },
    { roles: { _: "pen" } },
    { profiles: { ...w.cfg.profiles, pen: { client: "claude", model: "fable", argv: "private-flag" } } },
    {
      profiles: {
        ...w.cfg.profiles,
        pen: { client: "claude", model: "fable", permissionMode: "bypassPermissions" },
      },
    },
  ]) {
    writeFileSync(w.config, JSON.stringify({ ...w.cfg, ...delta }));
    assert.doesNotMatch(bad(), /private-flag/);
  }
  w.save();
  chmodSync(w.config, 0o666);
  bad();
  chmodSync(w.config, 0o600);
  chmodSync(w.dir, 0o777);
  bad();
  chmodSync(w.dir, 0o700);
  copyFileSync(w.config, join(w.home, "other.json"));
  rmSync(w.config);
  symlinkSync(join(w.home, "other.json"), w.config);
  bad();
  assert.deepEqual(w.probes(), []);
});

test("review preflights both choices and only delegates the written review on request", (t) => {
  const w = world(t),
    args = w.history();
  const one = w.run(...args, "--dry-run").ok();
  assert.equal(one.reviewer, "lead");
  assert.deepEqual(Object.keys(one.choices), ["page"]);
  assert.equal(one.page.requestedModel, "fable");
  const both = w.run(...args, "--with-reviewer", "--dry-run").ok();
  assert.equal(both.reviewer, "worker");
  assert.equal(both.choices.review.requestedModel, "gpt-3.10-series");
  const live = w.run(...args, "--with-reviewer");
  assert.equal(live.code, 0, live.err);
  assert.equal(live.launches.length, 2);
  assert.deepEqual(live.launches[0].slice(-6, -1), ["claude", "--model", "fable", "--permission-mode", "auto"]);
  assert.equal(JSON.parse(readFileSync(join(w.home, "output/review.json"))).choices.review.client, "codex");
});

test("a bad reviewer cannot leave a partial pair. Old page preferences and bypass still work", (t) => {
  const w = world(t),
    args = w.history();
  writeFileSync(
    join(w.dir, "tower-review.json"),
    JSON.stringify({ garden: { root: w.home, pageAgent: "node --model original" } })
  );
  const read = (...extra) => w.run(...args, ...extra, "--dry-run").ok().page.requestedModel;
  assert.equal(read(), "original");
  assert.equal(read("--no-defaults"), null);
  w.cfg.projects = { garden: { root: w.home, roles: { page: "pen" } } };
  w.save();
  assert.equal(read(), "fable");
  assert.equal(read("--page-agent", "node --model explicit"), "explicit");
  w.catalog("gpt-7-other");
  w.run(...args, "--with-reviewer").refused();
  assert.equal(existsSync(join(w.home, "output")), false);
});

test("worker command preserves the interactive Gemini launch and chooses only its configured tier", (t) => {
  const w = world(t),
    r = w.run("spawn", "check-api", "check");
  assert.equal(r.code, 0, r.err);
  assert.equal(r.launches.length, 1);
  const a = r.launches[0];
  assert.match(a.at(-3), /exec 'agy'.*'--model' 'gemini-5-example-high' '-i'/);
  assert.ok(a.includes("TOWER_AGENT=agy --model gemini-5-example-high"));
});

test("failed refresh invalidates its old cache, retains other clients and diagnoses all missing choices", (t) => {
  const w = world(t);
  const old = w.run("workers", "--json").ok();
  assert.equal(old.catalogs.length, 3);
  assert.deepEqual(old.errors, []);
  writeFileSync(join(w.home, "catalog"), "unusable-private-client-output");
  const failed = w.run("workers", "--refresh", "--json");
  failed.refused();
  const data = JSON.parse(failed.out);
  assert.equal(data.catalogs.length, 2);
  assert.equal(data.errors.length, 1);
  assert.doesNotMatch(failed.err + failed.out, /unusable-private/);
  assert.equal(w.probes().filter((s) => s.startsWith("codex ")).length, 2);
  assert.match(w.run("spawn", "build", "try again").refused(), /refresh codex/);
  assert.equal(w.run("spawn", "page", "--dry-run").ok().requestedModel, "fable");
  w.catalog("gpt-4-series");
  const changed = w.run("workers", "--refresh");
  assert.match(changed.refused(), /exact: codex does not list/);
  assert.match(changed.out, /gpt-4-series/);
  assert.equal(w.run("spawn", "build", "--dry-run").ok().requestedModel, "gpt-4-series");
});

test("no settings preserves the original script. Explicit commands work even with a damaged file", (t) => {
  const w = world(t);
  rmSync(w.config);
  assert.equal(w.run("workers", "--json").ok().roles.length, 0);
  assert.equal(w.run("spawn", "build", "try").launches[0].at(-2), w.env.TOWER_WORKER);
  w.run("spawn", "build", "--use", "typo", "try").refused();
  writeFileSync(w.config, "{");
  w.run("spawn", "build", "try").refused();
  const direct = w.run("spawn", "build", "--agent", "node --model fictional", "test");
  assert.equal(direct.code, 0, direct.err);
  assert.deepEqual(w.probes(), []);
});

function recording(t, client) {
  const w = world(t);
  const id = "11b9a2c2-9462-4c79-9c2a-f51a16af20e3";
  const timestamp = "2026-09-11T23:59:59Z";
  const model = { codex: "gpt-3.10-series", claude: "fable", agy: "gemini-5-example-high" }[client];
  const prompt = "private-input\n\nOn reading run node ~/.agents/skills/tower/tower.mjs ack.";
  const { worker: term, home: cwd } = w;
  Object.assign(term, {
    argv: [client, "--model", model, prompt],
    created_ms: Date.parse(timestamp) - 1000,
    pid: process.pid,
    turn: 1,
    status: { app: client === "claude" ? "claude-code" : client, state: "working" },
  });
  term.labels["tower.choice"] = JSON.stringify({ client, model, source: "global", rule: "build" });
  term.labels["tower.brief"] = "785643abd00123456789";
  w.terms(w.lead, term);
  w.env.HC_TERMINAL_ID = term.address;
  const store = (dir, name, data) => {
    const folder = join(cwd, dir);
    mkdirSync(folder, { recursive: true });
    const dest = join(folder, name);
    writeFileSync(dest, data.map((d) => JSON.stringify(d)).join("\n") + "\n");
    return dest;
  };
  const labels = (r) => r.calls.filter((c) => c[0] === "label" && c[2].startsWith("tower.observed="));
  const observed = () => w.run("tasks", "--task", "w9").out;
  return { ...w, id, timestamp, prompt, cwd, term, store, labels, observed };
}

test("local Codex records require opt-in and match the exact first turn before flagging a different model", (t) => {
  const w = recording(t, "codex");
  const { cwd, id, timestamp, prompt } = w;
  w.env.CODEX_THREAD_ID = id;
  w.store(".codex/sessions/2026/09/11", "rollout-private-" + id + ".jsonl", [
    { type: "session_meta", timestamp, payload: { id, cwd } },
    { type: "turn_context", timestamp, payload: { cwd, model: "gpt-4-series" } },
    { type: "response_item", timestamp, payload: { type: "message", role: "user", content: [{ text: prompt }] } },
    { type: "turn_context", timestamp, payload: { cwd, model: "gpt-5-series" } },
  ]);
  assert.deepEqual(w.labels(w.run("ack")), []);
  assert.match(w.observed(), /unverified/);
  w.cfg.verify = true;
  w.save();
  const report = w.run("report", "A result");
  assert.deepEqual(w.labels(report), [["label", "t50", "tower.observed=gpt-4-series"]]);
  const out = w.observed();
  assert.match(out, /requested gpt-3.10-series .*first turn gpt-4-series \(different model\)/);
  assert.doesNotMatch(out, /private-input|rollout-private|11b9a2c2/);
  assert.deepEqual(w.labels(w.run("ack")), []);
});

test("wrong Codex record, malformed model, unexpected user and parent session all stay unverified", (t) => {
  const w = recording(t, "codex");
  const { cwd, id, timestamp, prompt } = w;
  w.cfg.verify = true;
  w.save();
  w.env.CODEX_THREAD_ID = id;
  for (const [cid, body, date, folder, model] of [
    ["other", prompt, timestamp, cwd, "gpt-4"],
    [id, "another user", timestamp, cwd, "gpt-4"],
    [id, prompt, "2025-01-01T00:00:00Z", cwd, "gpt-4"],
    [id, prompt, timestamp, cwd + "/other", "gpt-4"],
    [id, prompt, timestamp, cwd, "gpt-4\nprivate-output"],
  ]) {
    w.store(".codex/sessions/2026/09/11", "rollout-private-" + id + ".jsonl", [
      { type: "session_meta", timestamp: date, payload: { id: cid, cwd: folder } },
      { type: "turn_context", timestamp, payload: { cwd, model } },
      { type: "response_item", timestamp, payload: { type: "message", role: "user", content: [{ text: body }] } },
    ]);
    const result = w.run("ack");
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(w.labels(result), []);
    assert.doesNotMatch(result.err + result.out, /private-output/);
  }
  assert.match(w.observed(), /unverified/);
});

test("Claude's resolved alias comes from the right process, project, brief and first assistant", (t) => {
  const w = recording(t, "claude");
  const { cwd, id: sessionId, timestamp, prompt, term } = w;
  w.cfg.verify = true;
  w.save();
  const processFile = (pid) => w.store(".claude/sessions", term.pid + ".json", [{ pid, sessionId, cwd }]);
  w.store(".claude/projects/" + cwd.replace(/[^A-Za-z0-9]/g, "-"), sessionId + ".jsonl", [
    { type: "user", sessionId, cwd, timestamp, message: { content: prompt } },
    { type: "assistant", sessionId, cwd, timestamp, message: { model: "claude-fable-5-2" } },
  ]);
  processFile(term.pid + 1);
  assert.deepEqual(w.labels(w.run("ack")), []);
  processFile(term.pid);
  assert.deepEqual(w.labels(w.run("ack")), [["label", "t50", "tower.observed=claude-fable-5-2"]]);
  assert.match(w.observed(), /first turn claude-fable-5-2/);
  assert.doesNotMatch(w.observed(), /different model/);
});

test(
  "Gemini uses the worker process's one open presence file and its own initial brief",
  { skip: !["linux", "darwin"].includes(process.platform) },
  async (t) => {
    const { openSync, closeSync } = await import("node:fs");
    const w = recording(t, "agy");
    const { id, timestamp, prompt } = w;
    w.cfg.verify = true;
    w.save();
    w.store(".gemini/antigravity-cli/brain/" + id + "/.system_generated/logs", "transcript_full.jsonl", [
      { type: "USER_INPUT", created_at: timestamp, content: "<request>" + prompt + "</request>" },
      { type: "PLANNER_RESPONSE", created_at: timestamp, model: "gemini-5-example-high" },
    ]);
    assert.deepEqual(w.labels(w.run("ack")), []);
    const fd = openSync(w.store(".gemini/antigravity-cli/presence", id + ".lock", []), "r");
    try {
      assert.deepEqual(w.labels(w.run("ack")), [["label", "t50", "tower.observed=gemini-5-example-high"]]);
    } finally {
      closeSync(fd);
    }
  }
);

test("a new pin refreshes once. An updated client invalidates a still-fresh list", (t) => {
  const w = world(t);
  const pick = () => w.run("spawn", "build", "--dry-run").ok().requestedModel;
  assert.equal(pick(), "gpt-3.10-series");
  w.cfg.profiles.engine.model = "gpt-5-series";
  w.save();
  w.catalog("gpt-5-series");
  assert.equal(pick(), "gpt-5-series");
  assert.equal(w.probes().length, 2);
  w.cfg.profiles.engine.model = "gpt-*-series";
  w.save();
  w.catalog("gpt-6-series");
  assert.equal(pick(), "gpt-5-series");
  const bin = join(w.bin, "codex");
  writeFileSync(bin, readFileSync(bin, "utf8") + "\n# new client\n");
  assert.equal(pick(), "gpt-6-series");
  assert.equal(w.probes().length, 3);
});

test("inherited previews describe the mod's simple script without executing other scripts", (t) => {
  const w = world(t);
  const fallback = w.env.TOWER_WORKER;
  writeFileSync(fallback, '#!/bin/sh\nexec claude --model opus --permission-mode auto "$@"\n');
  const preview = () => w.run("spawn", "misc", "--dry-run").ok().requestedModel;
  assert.equal(preview(), "opus");
  writeFileSync(fallback, '#!/bin/sh\ntouch "$HOME/ran"\nexec claude --model opus "$@"\n');
  assert.equal(preview(), null);
  assert.equal(existsSync(join(w.home, "ran")), false);
  w.run("spawn", "misc", "--agent", "", "test").refused();
});
