#!/usr/bin/env node
// The tower skill's commands: the mechanics of Tower's roles, so the skill keeps only rules.
// Plain Node, no dependencies; it calls hc. Usage: node tower.mjs (or tower.mjs help).
import { spawn, spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";

const USAGE = `node ~/.agents/skills/tower/tower.mjs <command>
  ask "<sentence>"        ask the person (task.ask); ask --clear takes it back
  title "<Name>"          name your task once (never over a name from the person or the Eye)
  spawn <role> [--on <machine>] [--cwd <dir>] [--agent "<command>"] "<brief>"
                          start a worker of your task and look at it once
  review <base> <new-folder> "<case and scope>" [--repo path] [--page-agent "<command>"]
         [--review-agent "<command>"] [--browser <offline-wrapper> | --no-preview]
         [--no-defaults] [--dry-run]
                          local feature, base..HEAD. You review unless --review-agent is given.
  wait [--pending t2,box/t3] [--timeout <s>]   watch working workers and outstanding assignments
  finding "<short concrete evidence>"   optional provisional finding for the local lead, then continue review
  report "<sentence> <result file>"   a worker's report to its parent, else the task's lead
  handover [<address>] [--timeout <s>]   a new lead asks the earlier lead for its handover and waits for it
  tasks [<area> | <task id>]   the tasks now; with a task id, every terminal of that task`;

const SELF = "node ~/.agents/skills/tower/tower.mjs";
const HOME_FOLDER = /^(~|\/root|\/(home|Users)\/[^/]+)\/?$/;
// The names a lead never writes over: the person's (you, and the older adopt and space) and the Eye's.
const OWN_TITLE = new Set(["you", "adopt", "space", "eye"]);

// hc waits started by this command: ended with it, however it ends.
const running = new Set();
const endChildren = () => {
  for (const p of running) p.kill();
  running.clear();
};
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(sig, () => {
    endChildren();
    process.exit(128 + (sig === "SIGINT" ? 2 : sig === "SIGHUP" ? 1 : 15));
  });
}
const fail = (why, code = 1) => {
  endChildren();
  process.stderr.write(`${why}\n`);
  process.exit(code);
};
function hc(args, input) {
  const r = spawnSync("hc", args, { encoding: "utf8", input, maxBuffer: 64 << 20 });
  if (r.error) fail(`hc could not run: ${r.error.message}`);
  return { code: r.status, out: r.stdout ?? "", err: (r.stderr ?? "").trim() };
}
const json = (args) => {
  const r = hc([...args, "--json"]);
  if (r.code !== 0) return null;
  try {
    return JSON.parse(r.out);
  } catch {
    return null;
  }
};
const get = (address) => json(["get", address]);
const ls = (...labels) => json(["ls", ...labels.flatMap((l) => ["--label", l])])?.terminals ?? [];
const lsAll = (...labels) => json(["ls", "--all", ...labels.flatMap((l) => ["--label", l])])?.terminals ?? [];
const withLabels = (t) => ({ ...t, labels: get(t.address)?.labels ?? {} });
// hc get gives status as {app, state, msg}; hc ls and hc wait as a word.
const stateOf = (t) => (typeof t?.status === "string" ? t.status : t?.status?.state ?? null);
const isAgent = (t) => t?.state === "live" && t.status != null;
const machineOf = (address) => (address.includes("/") ? address.slice(0, address.indexOf("/")) : null);
// hc counts terminals t1..t9, t10..t9z, t100..: after the first digit, these 30 symbols.
const SYMBOLS = "0123456789bcdfghjkmnpqrstvwxyz";
const numberOf = (address) => {
  const local = address.slice(address.lastIndexOf("/") + 1);
  return local.length * 1e15 + [...local.slice(1)].reduce((n, c) => n * 30 + SYMBOLS.indexOf(c), 0);
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function me() {
  const address = process.env.HC_TERMINAL_ID;
  if (!address) fail("not in an hc terminal ($HC_TERMINAL_ID is not set)");
  const t = get(address) ?? fail(`hc get ${address} failed`);
  // The label first: a core restarted from another task's shell hands its env to every terminal.
  const task = t.labels?.["task.id"] || process.env.TOWER_TASK || null;
  return { address, t, labels: t.labels ?? {}, task };
}
const needTask = (m) => m.task || fail("you are not in a task (no task.id label)");
// The task's lead of the moment: a live lead running an agent.
const leadOf = (task) => ls(`task.id=${task}`, "task.role=lead").find((t) => t.state === "live" && t.status != null)?.address ?? null;

// Flags and the words left: --x value pairs, the rest in order.
function parse(args, flags) {
  const opts = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    if (flags.includes(args[i])) {
      if (i + 1 >= args.length) fail(`${args[i]} needs a value`, 2);
      opts[args[i].slice(2)] = args[++i];
    } else rest.push(args[i]);
  }
  return { opts, rest };
}
const seconds = (v, fallback) => {
  if (v == null) return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fail(`--timeout ${v}: a number of seconds`, 2);
};

// ── ask ──
// What the person reads in the list: one plain line. The label is one argv word, so an apostrophe is
// harmless; $, " and ` are refused because agents type the command through a shell.
function askWhy(s, raw, task) {
  return [
    [s.length > 140, `${s.length} characters; at most 140`],
    [/[\r\n]/.test(raw.trim()), "more than one line"],
    [/[$`"]/.test(s), "a dollar sign, double quote or backtick"],
    [/(^|[\s(])~?\/[^\s/]+\//.test(s), "an absolute path"],
    [Boolean(task) && new RegExp(`(^|[^\\w-])${task.replace(/[^\w-]/g, "")}($|[^\\w-])`).test(s), "the task's id"],
  ].filter(([bad]) => bad).map(([, w]) => w);
}
function ask(args) {
  const m = me();
  if (args[0] === "--clear" || (args.length === 1 && args[0].trim() === "")) {
    const r = hc(["label", m.address, "task.ask="]);
    return r.code === 0 ? console.log("task.ask cleared") : fail(r.err);
  }
  if (args.length !== 1) fail('ask "<one plain sentence>" or ask --clear', 2);
  const s = args[0].trim().replace(/\s+/g, " ");
  const why = askWhy(s, args[0], m.task);
  if (why.length) fail(`not asked: the sentence has ${why.join(", ")}. Say it plainly for the person.`, 2);
  const r = hc(["label", m.address, `task.ask=${s}`]);
  if (r.code !== 0) fail(r.err);
  console.log("asked; once the person answers: ask --clear");
}

// ── title ──
// A lead names its task once, when it was started without a name; never over the person's or the Eye's.
function title(args) {
  if (args.length !== 1) fail('title "<Name>"', 2);
  const m = me();
  needTask(m);
  if (m.labels["task.role"] !== "lead") fail("only the task's lead names it", 2);
  const by = m.labels["task.by"] ?? "";
  if (OWN_TITLE.has(by)) fail(`not renamed: "${m.labels["task.title"]}" is the ${by === "eye" ? "Eye's" : "person's"} name; only the person renames it`, 2);
  const name = args[0].trim().replace(/\s+/g, " ");
  const words = name.split(" ").filter(Boolean);
  if (!words.length || words.length > 4) fail(`"${name}": one to four words`, 2);
  if (/[$`"\r\n]/.test(args[0].trim())) fail("a name has no dollar sign, double quote, backtick or line break", 2);
  if (name.length > 48) fail(`"${name}": at most 48 characters`, 2);
  const r = hc(["label", m.address, `task.title=${name}`, "task.by=lead"]);
  if (r.code !== 0) fail(r.err);
  console.log(`named "${name}"`);
}

// ── spawn ──
// The command a worker runs, as argv: --agent's words, else the workers' script ($TOWER_WORKER), else
// the agent command this worker was itself started with ($TOWER_AGENT, from a spawn with --agent).
function agentArgv(agent) {
  if (/["'\\]/.test(agent)) fail("--agent takes plain words separated by spaces: no quotes or backslashes (put such a command in a script and give its path)", 2);
  const words = agent.trim().split(/\s+/).filter(Boolean);
  if (!words.length) fail("--agent is empty", 2);
  if (basename(words[0]) !== "agy") return words;
  // agy reads its first message only after -i; it trusts exact folders only: trust the worker's own
  // folder, as the mod's script does.
  const rest = words.slice(1);
  if (!rest.some((w) => w === "-i" || w === "--prompt-interactive")) rest.push("-i");
  if (words.some((w) => /^--settings(=|$)/.test(w))) return [words[0], ...rest];
  const quoted = rest.map((w) => `'${w}'`).join(" ");
  return ["sh", "-c", `d=$(pwd -P | sed 's/[\\\\"]/\\\\&/g'); exec '${words[0]}' --settings "{\\"trustedWorkspaces\\":[\\"$d\\"]}" ${quoted} "$@"`, "sh"];
}
// argv and what the worker gets in its env so it can spawn the same way on its own machine.
function workerArgv(agent, remote) {
  agent ??= process.env.TOWER_WORKER ? null : process.env.TOWER_AGENT || null;
  if (agent) return { argv: agentArgv(agent), env: { TOWER_AGENT: agent } };
  const script = process.env.TOWER_WORKER;
  if (!script) fail("no workers' command in your environment ($TOWER_WORKER): give --agent \"<command>\"", 2);
  // The script lives on this machine only; elsewhere its body runs (it trusts an agy worker's folder
  // from where it runs, so the trust follows --cwd).
  if (!remote && existsSync(script)) return { argv: [script], env: { TOWER_WORKER: script } };
  if (!existsSync(script)) return script.includes("/") ? fail(`${script} is not here: give --agent`, 2) : { argv: script.split(/\s+/), env: {} };
  return { argv: ["sh", "-c", readFileSync(script, "utf8"), "sh"], env: {} };
}

function cwdWhy(dir, remote) {
  if (!dir) return remote ? "with --on, say --cwd: a folder on that machine (your first message names a project's)" : "no folder";
  if (!dir.startsWith("/")) return `${dir} is not an absolute path`;
  if (dir === "/" || HOME_FOLDER.test(dir) || /^\/(tmp|var\/tmp)\/?$/.test(dir)) return `${dir} is a shared folder (/, a home folder or a temp folder); use your task's folder or one under it`;
  return null;
}

async function spawnWorker(args) {
  const { opts, rest } = parse(args, ["--on", "--cwd", "--agent"]);
  if (rest.length !== 2) fail('spawn <role> [--on <machine>] [--cwd <dir>] [--agent "<command>"] "<brief>"', 2);
  const spec = workerSpec(me(), rest[0], rest[1], opts);
  const { name, cwd } = spec;
  const r = hc(spec.argv);
  if (r.code !== 0) fail(`not started: ${r.err || r.out}`);
  let address;
  try {
    address = JSON.parse(r.out).address;
  } catch {
    fail(`started, but hc said: ${r.out}`);
  }
  if (opts.on && !address.includes("/")) address = `${opts.on}/${address}`;
  const seen = await look(address);
  console.log(`started ${address} (${name}) in ${cwd}${opts.on ? ` on ${opts.on}` : ""}: ${seen}`);
}

function workerSpec(m, role, brief, opts, extra = {}) {
  const task = needTask(m);
  if (!/^[a-z][a-z0-9-]*$/.test(role)) fail(`role "${role}": lowercase letters, digits and -, saying what the worker works on`, 2);
  const name = `${task}-${role}`;
  if (name.length > 32) fail(`${name} is longer than 32 characters; a shorter role`, 2);
  const remote = Boolean(opts.on);
  const cwd = opts.cwd ?? (remote ? null : m.t.cwd);
  const bad = cwdWhy(cwd, remote);
  if (bad) fail(`not started: ${bad}`, 2);
  const { argv, env } = workerArgv(opts.agent, remote);
  const vars = Object.entries({ ...env, ...extra }).map(([k, v]) => `${k}=${v}`);
  const ending = `\n\nWhen done or blocked, report with: ${SELF} report "<one plain sentence> <result file path>", then finish your turn. You are a worker on task ${task}; use the tower skill.`;
  return { name, cwd, argv: ["run", "--bg", "--json", "--outlive-parent", "--label", `task.id=${task}`, "--label", "task.role=worker",
    "--name", name, "--cwd", cwd, ...(remote ? ["--on", opts.on] : []), "--", ...(vars.length ? ["env", ...vars] : []), ...argv, `${brief.trim()}${ending}`] };
}

// ── review ──
function revision(repo, ref) {
  const r = spawnSync("git", ["-C", repo, "rev-parse", "--verify", "--end-of-options", ref + "^{commit}"],
    { encoding: "utf8", env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" } });
  const sha = r.stdout?.trim();
  if (r.status !== 0 || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) fail("review needs a local commit for " + ref, 2);
  return sha;
}

function executable(path) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch { return false; }
}

// A checkout must never supply its own worker command. Match both the project
// label and the original lead folder, even when called inside a nested repo.
function reviewDefaults(project, cwd) {
  if (!project) return {};
  const file = join(homedir(), ".config/agent-system/tower-review.json");
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info) return {};
  const invalid = () => fail("Check the private tower-review.json or pass --no-defaults", 2);
  const local = stat => stat.uid === process.getuid() && !(stat.mode & 0o022);
  const dir = lstatSync(dirname(file));
  if (!info.isFile() || !local(info) || info.size > 65536 || !dir.isDirectory() || !local(dir)) invalid();
  let profiles;
  try { profiles = JSON.parse(readFileSync(file, "utf8")); } catch { invalid(); }
  const record = x => x && typeof x === "object" && !Array.isArray(x);
  if (!record(profiles)) invalid();
  if (!Object.hasOwn(profiles, project)) return {};
  const profile = profiles[project];
  if (!record(profile) || typeof profile.root !== "string" || !profile.root.startsWith("/") ||
      Object.entries(profile).some(([k, v]) => !["root", "pageAgent", "browser"].includes(k) ||
        typeof v !== "string" || !v.trim() || /[\x00-\x1f\x7f]/.test(v))) invalid();
  return profile.root === cwd ? profile : {};
}

function reviewPlan(args) {
  const string = { type: "string" };
  const toggle = { type: "boolean" };
  const { values, positionals, tokens } = parseArgs({ args, tokens: true, allowPositionals: true, options: {
    repo: string, browser: string, "page-agent": string, "review-agent": string,
    "no-preview": toggle, "no-defaults": toggle, "dry-run": toggle,
  } });
  if (values.browser && values["no-preview"]) fail("choose --browser or --no-preview", 2);
  const flags = tokens.filter(t => t.kind === "option").map(t => t.name);
  if (new Set(flags).size !== flags.length) fail("give each review flag once", 2);
  if (positionals.length !== 3 || [...positionals, ...Object.values(values)].some(
    v => typeof v === "string" && (!v.trim() || /[\x00-\x1f\x7f]/.test(v))))
    fail('review <base> <new-folder> "<case and scope>" needs three nonempty, single-line arguments', 2);
  const [ref, output, scenario] = positionals;
  const m = me();
  const id = m.labels["task.id"];
  const leads = id && ls(`task.id=${id}`, "task.role=lead");
  if (!id || !isAgent(m.t) || m.labels["task.role"] !== "lead" || m.labels["task.was"] || m.labels["task.ask"] ||
      !["working", "idle"].includes(stateOf(m.t)) || leads.length !== 1 || leads[0].address !== m.address ||
      m.t.address !== m.address || machineOf(m.address)) fail("review requires the current local task lead");
  // Start under the same project rules as the lead, even from a nested checkout.
  const cwd = realpathSync(m.t.cwd);
  const here = realpathSync(".");
  const repo = realpathSync(values.repo ?? ".");
  const requested = resolve(output);
  const out = join(realpathSync(dirname(requested)), basename(requested));
  const within = (base, path) => path === base || path.startsWith(base + "/");
  if (cwdWhy(cwd, false) || !within(cwd, here) || !within(here, repo) || !within(here, out) ||
      out.split("/").includes(".git") || !existsSync(join(repo, ".git")))
    fail("run inside your lead workspace with a Git checkout and a private output folder under the current directory", 2);
  if (process.env.GIT_DIR || process.env.GIT_COMMON_DIR || process.env.GIT_WORK_TREE)
    fail("run review without a Git directory override", 2);
  if (lstatSync(out, { throwIfNoEntry: false })) fail("review folder already exists. Inspect the earlier run before launching again.", 2);
  const base = revision(repo, ref);
  const head = revision(repo, "HEAD");
  if (base === head) fail("base and HEAD are identical", 2);
  const profile = values["no-defaults"] ? {} : reviewDefaults(m.labels["task.project"], cwd);
  const pageAgent = values["page-agent"] ?? profile.pageAgent;
  const browser = values["no-preview"] ? null : values.browser ?? profile.browser;
  if (browser && (!browser.startsWith("/") || !executable(browser)))
    fail("--browser needs an absolute executable offline wrapper path", 2);
  const tag = createHash("sha256").update(out).digest("hex").slice(0, 8);
  const scope = `Inspect the committed change and necessary context at ${base}..${head} in ${repo}. Use both pinned revisions even if HEAD moves.\nShared case and scope: ${scenario}\nWork privately and offline. No project execution, tests, project edits, external actions, further delegation or reading the other worker's files.`;
  const job = (role, agent, brief, env) => {
    const configured = agent || process.env.TOWER_WORKER || process.env.TOWER_AGENT;
    const program = !agent && configured && executable(configured) ? configured : configured?.trim().split(/\s+/)[0];
    if (program?.includes("/") && !program.startsWith("/")) fail("use an absolute path for the worker command", 2);
    const paths = program?.includes("/") ? [program] : (process.env.PATH ?? "").split(":")
      .filter(dir => dir.startsWith("/")).map(dir => join(dir, program || ""));
    if (!program || !paths.some(executable)) fail(`missing local ${role} command. Give --${role}-agent`, 2);
    const folder = join(out, role);
    const prompt = `${brief}\n${scope}\nWrite only under ${folder}. Save your handoff in ${join(folder, "answer.md")}. Report its absolute path.`;
    return { role, folder, prompt, spec: workerSpec(m, role + "-" + tag, prompt, { cwd, agent }, env) };
  };
  const jobs = [job("page", pageAgent,
    "Only the visual walkthrough. Use explain. Draw the shared example through state and owners. Save walkthrough.html in your folder with source citations. No verdict. " +
      (browser ? "Use only the supplied offline CHROME_BIN for this page and inspect the final captures." : "Skip browser execution and mark the page unpreviewed.") +
      " Hand back just its path, checks and material gaps.", browser ? { CHROME_BIN: browser } : {})];
  if (values["review-agent"]) jobs.push(job("review", values["review-agent"],
    "Own the written review only. Use validation-review. A parallel worker draws the walkthrough. Send one verified blocker early if found, then finish the review. Explain the intended change, then check design risks and give evidence, verdict, gaps and private drafts. Respect requests for one final reply. Leave the timeline on the page."));
  // Show intent without recording the command, credentials or other arguments.
  const page = {
    agent: values["page-agent"] ? "flag" : profile.pageAgent ? "project" : "worker",
    requestedModel: pageAgent?.match(/(?:^|\s)(?:--model|-m)(?:=|\s+)([\w./-]+)(?=\s|$)/)?.[1] ?? null,
    preview: !browser ? "off" : values.browser ? "flag" : "project",
  };
  return { jobs, out, cwd, repo, base, head, scenario, page, dry: values["dry-run"] };
}

async function review(args) {
  let plan;
  try { plan = reviewPlan(args); }
  catch (e) { fail("review preflight failed: " + e.message, 2); }
  const { jobs, out, cwd, repo, base, head, scenario } = plan;
  const receipt = { cwd, repo, base, head, scenario, page: plan.page, workers: jobs.map(j => j.spec.name), reviewer: jobs.length === 1 ? "lead" : "worker" };
  if (plan.dry) {
    console.log(JSON.stringify({ ...receipt, briefs: jobs.map(j => j.prompt) }, null, 2));
    return;
  }
  // An exclusive directory reserves this assignment even after an interrupted launch.
  mkdirSync(out, { mode: 0o700 });
  for (const job of jobs) mkdirSync(job.folder, { mode: 0o700 });
  writeFileSync(join(out, "review.json"), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  const started = [];
  // Issue both hc runs before waiting for either agent to report readiness.
  for (const { role, spec } of jobs) {
    const r = hc(spec.argv);
    let addr;
    try { addr = JSON.parse(r.out).address; } catch {}
    if (r.code !== 0 || typeof addr !== "string" || !/^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/.test(addr) || started.includes(addr)) {
      console.error(`${role} start unconfirmed. Check hc ls for ${spec.name} before any retry.`);
      process.exitCode = 1;
      continue;
    }
    started.push(addr);
    console.log(`${role} ${addr} (${spec.name})`);
    writeFileSync(join(out, role + ".address"), addr + "\n", { flag: "wx", mode: 0o600 });
  }
  const statuses = await Promise.all(started.map(addr => look(addr, { quiet: true })));
  const ready = started.filter((addr, i) => {
    const status = statuses[i];
    console.log(`${addr} ${status}`);
    if (["working", "done", "idle"].includes(status)) return true;
    console.error(`Check hc get ${addr} and inspect the terminal before continuing. Do not retry the launch.`);
    process.exitCode = 1;
    return false;
  });
  if (ready.length) console.log(`${SELF} wait --pending ${ready.join(",")}`);
}

// Blocked only when a second look says so too: a starting agy says "sign in required" for a moment.
async function look(address, { quiet = false } = {}) {
  const ms = Number(process.env.TOWER_LOOK_MS ?? 30000);
  const again = Number(process.env.TOWER_RELOOK_MS ?? 4000);
  const until = Date.now() + ms;
  let blockedOnce = false;
  for (;;) {
    const t = get(address);
    const s = stateOf(t);
    if (!t || t.state !== "live") return `it has ended${t?.exit_code != null ? ` (exit ${t.exit_code})` : ""}; hc read ${address} shows why`;
    if (s === "blocked" && blockedOnce) return quiet ? "blocked" : `blocked: ${t.status?.msg || "on a prompt"}. Routine (trusting the folder you chose): answer it with hc keys; anything else: ask the person.\n${screen(address)}`;
    if (s === "blocked") {
      blockedOnce = true;
      await sleep(again);
      continue;
    }
    if (s === "working" || s === "done" || s === "idle") return s;
    if (Date.now() > until) return quiet ? "unknown" : `no agent status after ${Math.round(ms / 1000)} s: it may wait on a prompt.\n${screen(address)}`;
    await sleep(2000);
  }
}
const screen = (address) => hc(["read", address, "--lines", "12"]).out.replace(/\n+$/, "").split("\n").map((l) => `  | ${l}`).join("\n");

// ── wait ──
// hc get and hc wait mark a child's news seen. Use only labelled lists to find the
// task's workers and exclude former leads. Never treat a failed list as empty.
function workers(task, self) {
  const list = (label) => {
    const rows = json(["ls", "--all", "--label", `task.id=${task}`, "--label", label])?.terminals;
    if (!Array.isArray(rows) || rows.some((t) => typeof t?.address !== "string" || !/^(?:[^/,\s-][^/,\s]*\/)?t[1-9][a-z0-9]*$/.test(t.address)
      || !["live", "finished"].includes(t.state)
      || (t.status != null && !["idle", "done", "working", "blocked", "error"].includes(t.status))))
      fail(`hc ls ${label} failed or unreadable; worker state unknown. Check the task and connections.`);
    return rows;
  };
  const earlier = new Set(list("task.was=lead").map((t) => t.address));
  return list("task.role=worker").filter((t) => t.address !== self && !earlier.has(t.address));
}

const CHECK_MS = 10 * 60 * 1000;
const SMALL = 12; // Keep ordinary just-sent waits, without a process per old assignment.
const stuck = (s) => s === "blocked" || s === "error";
const labelOf = (t) => `${t.address}${t.name ? ` (${t.name})` : ""}`;
const wordOf = (t) => t.state !== "live" ? "ended" : t.status ?? "no status";
const stuckLine = (t, word) => `${labelOf(t)}: ${word} (hc read ${t.address}; a routine prompt: hc keys; else ask the person)`;
const seenFile = (address) => join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "tower", `wait-${address.replace(/\W/g, "_")}.json`);
function readSeen(file, task) {
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    if (!state.task) return { workers: state }; // Previous format.
    if (state.task === task) return state;
  } catch (e) {
    if (e.code !== "ENOENT") fail("cannot read Tower wait state; check prior worker news before waiting");
  }
  return { workers: {} };
}

async function wait(args) {
  const { opts, rest } = parse(args, ["--timeout", "--pending"]);
  if (rest.length || args.filter((a) => a === "--pending").length > 1) fail("wait [--pending t2,box/t3] [--timeout <s>]", 2);
  const m = me();
  const task = needTask(m);
  if (m.t.address !== m.address || m.labels["task.role"] !== "lead" || m.labels["task.was"] === "lead" || m.labels["task.id"] !== task)
    fail("only the current task lead can wait", 2);
  const limit = seconds(opts.timeout, process.env.CLAUDECODE ? 3600 : 100);
  const file = seenFile(m.address);
  const { workers: seen, checkAt } = readSeen(file, task);
  const start = Date.now();
  const check = Math.min(checkAt || Infinity, start + CHECK_MS);
  const deadline = Math.min(check, start + limit * 1000);
  const all = workers(task, m.address);
  const requested = new Set(opts.pending?.split(","));
  const addresses = new Set(all.map((t) => t.address));
  const unknown = [...requested].find((address) => !addresses.has(address));

  const live = all.filter((t) => t.state === "live");
  const small = !requested.size && live.length <= SMALL;
  const ambiguous = !requested.size && !small && live.some((t) => !stuck(t.status) && t.status !== "working");
  const watching = (t) => t.state === "live" && !stuck(t.status) && (small || t.status === "working" || requested.has(t.address));
  const armed = live.filter(watching);
  const prior = new Set(Object.keys(seen).filter((a) => seen[a].state === "live"));
  for (const t of live) prior.add(t.address);
  const told = (t) => {
    const old = seen[t.address];
    return old && old.turn === t.turn && (old.told === true || old.told === t.status);
  };
  const news = (t) => t.state === "live" ? stuck(t.status) && !told(t) : prior.has(t.address);
  // Recheck the whole roster on wake. A second worker may have changed while
  // the first was answering, even if it wasn't in --pending.
  let waiting = false;
  let timedOut = false;
  function finish(head, event) {
    endChildren();
    if (head) console.log(head);
    const now = waiting ? workers(task, m.address) : all;
    if (waiting && !head) {
      const visible = new Set(now.map((t) => t.address));
      const idle = small && !now.some((t) => t.status === "working") && [...prior].every((a) => visible.has(a));
      console.log(idle ? "none of the task's workers is working" : "no newer turn confirmed; verify messages and result files for pending assignments");
    }
    const entries = {};
    const lines = [];
    const counts = new Map();
    const active = now.some((t) => watching(t) && (timedOut || requested.has(t.address) || !t.status || t.status === "working"));
    const time = Date.now();
    const due = active && time >= check;
    for (const t of now) {
      const a = t.address;
      const fresh = news(t);
      prior.delete(a);
      const word = wordOf(t);
      const observed = event?.address === a ? event.word : null;
      if (fresh && observed !== word) console.log(word === "ended"
        ? `${labelOf(t)} has ended since your last wait; hc read ${a} shows why` : stuckLine(t, word));
      entries[a] = { state: t.state, turn: t.turn, told: stuck(word) ? word : stuck(observed) ? observed : false };
      if (fresh || requested.has(a) || word === "working" || (small && t.state === "live"))
        lines.push(`${labelOf(t)}: ${word}` + (due && watching(t) ? ` (turn ${t.turn ?? "?"})` : ""));
      else counts.set(word, (counts.get(word) ?? 0) + 1);
    }
    if (event?.word === "ended") prior.delete(event.address);
    if (prior.size) {
      const missing = [...prior].slice(0, 3).join(", ") + (prior.size > 3 ? ` and ${prior.size - 3} more` : "");
      console.log(`Missing from hc ls: ${missing}. State unknown; verify the task and connections.`);
    }
    if (counts.size) lines.push("other workers: " + [...counts].map(([word, n]) => `${n} ${word}`).join(", "));
    console.log(`workers now:\n${lines.join("\n") || "none visible"}`);
    if (ambiguous) console.log("Assignments unclear. Use wait --pending t2,box/t3 with your outstanding addresses, including just-sent work. Verify reports before concluding.");
    if (due) console.log("10-minute progress check: compare worker turns and results. Inspect stalled work and reassess before waiting.");
    try {
      mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
      const next = due ? time + CHECK_MS : check;
      writeFileSync(file, JSON.stringify({ task, workers: entries, checkAt: active ? next : null }), { mode: 0o600 });
    } catch { fail("cannot save Tower wait state; check worker news and progress manually"); }
  }

  if (unknown !== undefined) {
    process.exitCode = 2;
    console.error(`--pending needs exact workers in this task, excluding earlier leads. Unknown: ${unknown || "(empty)"}. Check membership and connectivity.`);
    return finish();
  }
  if (all.some(news)) return finish();
  if (!armed.length) return finish(ambiguous ? null : live.length ? "none of the task's workers is working" : "no live workers visible; verify reports and connections");
  if (Date.now() >= deadline) return finish();

  const once = (t) => new Promise((done) => {
    const left = Math.max(1, Math.ceil((deadline - Date.now()) / 1000));
    const p = spawn("hc", ["wait", t.address, "--json", "--timeout", String(left)], { stdio: ["ignore", "pipe", "ignore"] });
    running.add(p);
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", () => done({ t }));
    p.on("close", (code) => {
      running.delete(p);
      let r = null;
      try {
        if (code === 0) r = JSON.parse(out);
      } catch {}
      done({ t, r });
    });
  });
  waiting = true;
  const pending = new Map(armed.map((t) => [t.address, once(t)]));
  const wake = new Promise((done) => setTimeout(done, Math.max(1, deadline - Date.now())).unref());
  while (pending.size) {
    const got = await Promise.race([wake, ...pending.values()]);
    if (!got) { timedOut = true; break; }
    const { t, r } = got;
    pending.delete(t.address);
    const reason = r?.terminal != null && r.terminal !== t.address ? null : r?.reason;
    if (reason === "timeout") { timedOut = true; continue; }
    if (reason === "message") return finish(`a message reached you${r.from ? ` from ${r.from}` : ""}: read it`);
    if (reason === "exit") return finish(`${labelOf(t)} has ended${r.exit_code != null ? ` (exit ${r.exit_code})` : ""}; hc read ${t.address} shows why`, { address: t.address, word: "ended" });
    if (reason === "status" && stuck(r.status)) return finish(stuckLine(t, r.status), { address: t.address, word: r.status });
    if (reason !== "status" || !["idle", "done"].includes(r.status)) {
      process.exitCode = 1;
      return finish(`hc wait ${t.address} failed or returned unknown state. Check the terminal and connection before proceeding.`);
    }
    // A just-sent idle or done worker can still show the previous turn.
    if (t.status !== "working" && !(r.turn > t.turn)) continue;
    return finish(`${labelOf(t)}: ${r.status}`);
  }
  if (timedOut) return finish(`no news in ${(deadline - start) / 1000} s; check reports and worker progress. Wait only for outstanding assignments.`);
  finish();
}

// ── finding ──
// Some local cores omit foreground. Inspect only the terminal process and its foreground group leader.
function psProcess(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const r = spawnSync("ps", ["-p", String(pid), "-o", "pid=,pgid=,tpgid=,tty=,stat=,comm="], { encoding: "utf8", timeout: 1000 });
  if (r.status !== 0) return null;
  const [id, pgid, tpgid, tty, stat, comm, extra] = r.stdout.trim().split(/\s+/);
  if (id !== String(pid) || !comm || extra || !/^[1-9]\d*$/.test(pgid) || !/^[1-9]\d*$/.test(tpgid) ||
      !/^[a-zA-Z0-9][\w./-]*$/.test(tty) || !/^[RSIDU]/.test(stat)) return null;
  return { pgid: Number(pgid), tpgid: Number(tpgid), tty, comm: basename(comm) };
}
function foregroundAgent(t) {
  const app = t.status?.app === "claude-code" ? "claude" : t.status?.app;
  if (!["claude", "codex", "agy", "pi"].includes(app)) return false;
  if ("foreground" in t) {
    const [exe, script] = t.foreground?.argv ?? [];
    const program = basename(exe ?? "");
    return (program === "node" ? basename(script ?? "").replace(/\.js$/, "") : program) === app;
  }
  if (!["linux", "darwin"].includes(process.platform)) return false;
  const root = psProcess(t.pid);
  const fg = root && psProcess(root.tpgid);
  return fg && fg.tty === root.tty && fg.pgid === root.tpgid && fg.tpgid === root.tpgid && fg.comm === app;
}

// No parent fallback. Recheck the selected lead's labels and foreground before the guarded send.
function finding(args) {
  if (args.length !== 1 || !args[0].trim() || /[\x00-\x1f\x7f]/.test(args[0])) fail('finding "<short concrete evidence>"', 2);
  const local = /^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/;
  if (!local.test(process.env.HC_TERMINAL_ID)) fail("finding not sent: need a local hc worker");
  const m = me();
  const task = m.labels["task.id"];
  if (!task || !isAgent(m.t) || m.t.address !== m.address || m.labels["task.role"] !== "worker" || m.labels["task.was"] != null)
    fail("finding not sent: only a live worker with a task.id label can send one");

  const leads = ls(`task.id=${task}`, "task.role=lead");
  const to = leads.length === 1 && leads[0]?.address;
  if (!local.test(to) || to === m.address) fail("finding not sent: no unique local lead for this task");
  const t = get(to);
  const labels = t?.labels;
  const state = stateOf(t);
  if (!isAgent(t) || t.address !== to || labels?.["task.id"] !== task || labels["task.role"] !== "lead" ||
      labels["task.was"] != null || labels["task.ask"] || !["working", "idle"].includes(state) ||
      !foregroundAgent(t))
    fail(`finding not sent: cannot verify ${to} as this task's working or idle foreground lead`);

  const r = hc(["send", "--if", state, "--", to, `Provisional finding (review continues): ${args[0].trim()}`]);
  if (r.code !== 0) fail(`finding to ${to} unconfirmed: ${r.err || r.out || "hc send failed"}. Continue review and report when done.`);
  console.log(`Provisional finding submitted to ${to}. Receipt unconfirmed. Continue review and report when done.`);
}

// ── report ──
// The parent if it runs an agent and is neither a shell nor a replaced lead, else the task's lead,
// else a parent hc can't read (a lead on a machine this one doesn't reach; a replaced one passes
// reports on to the new lead); else no one.
function report(args) {
  if (args.length !== 1 || !args[0].trim()) fail('report "<one plain sentence> <result file path>"', 2);
  const m = me();
  const p = m.t.parent ?? null;
  let to = null;
  let unread = null;
  if (p) {
    const g = get(p);
    if (!g) unread = p;
    else if (isAgent(g) && g.labels?.["task.role"] !== "shell" && g.labels?.["task.was"] == null) to = p;
  }
  to ??= (m.task && leadOf(m.task)) || unread;
  if (to === m.address) to = null;
  if (!to) {
    console.log("no one to report to (no live parent or lead this machine can see): keep the result file and say so in your last message");
    return;
  }
  const r = hc(["send", to, args[0].trim()]);
  if (r.code !== 0) fail(`not sent to ${to}: ${r.err || r.out}; keep the result file and say so`);
  console.log(`reported to ${to}${to === unread ? " (a parent this machine can't read)" : ""}`);
}

// ── handover ──
// The earlier lead your first message names, else the newest earlier lead of the task.
const handoverWords = (me) => `A new lead, ${me}, leads this task now. Save a chain link with where the task stands, what waits on the person, which workers run and what each was asked. Then hc send ${me} one message: the chain's name and your open question to the person, if any. Then clear your task.ask and stop leading for good: start nothing, send nothing on your own. One duty stays: pass every worker's report that reaches you on to ${me} unchanged (hc send ${me} "<the report>"). Whoever else writes to you about this task, tell them ${me} leads it.`;
async function handover(args) {
  const { opts, rest } = parse(args, ["--timeout"]);
  const limit = seconds(opts.timeout, 100);
  const m = me();
  const task = needTask(m);
  const fallback = `go on from the task's terminals (${SELF} tasks ${task}) and the chain named after the task id, and say so in your first report`;
  const old = rest[0]
    ?? ls(`task.id=${task}`).filter((t) => t.address !== m.address && t.state === "live").map(withLabels)
      .filter((t) => t.labels["task.was"] === "lead").sort((a, b) => numberOf(b.address) - numberOf(a.address))[0]?.address;
  const t = old && get(old);
  if (!t || !isAgent(t)) {
    console.log(`${old ? `${old} runs no agent` : "no earlier lead runs"}: ${fallback}`);
    return;
  }
  if (stateOf(t) === "blocked") {
    console.log(`${old} is blocked on the person: send it nothing; ask the person (ask) to answer or end it and tell you; meanwhile ${fallback}`);
    return;
  }
  const r = hc(["send", old, handoverWords(m.address)]);
  if (r.code !== 0) fail(`not sent to ${old}: ${r.err || r.out}`);
  // hc waits for the turn the send started; its answer to you ends the wait first.
  const deadline = Date.now() + limit * 1000;
  for (;;) {
    const left = Math.max(1, Math.ceil((deadline - Date.now()) / 1000));
    const w = await new Promise((done) => {
      const p = spawn("hc", ["wait", old, "--json", "--timeout", String(left)], { stdio: ["ignore", "pipe", "ignore"] });
      running.add(p);
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.on("close", () => {
        running.delete(p);
        try {
          done(JSON.parse(out));
        } catch {
          done(null);
        }
      });
    });
    if (w?.reason === "message") return console.log(`asked ${old}; a message reached you${w.from ? ` from ${w.from}` : ""}: read it, and load the chain it names`);
    if (w?.reason === "timeout" && Date.now() < deadline) continue;
    if (w?.reason === "timeout" || !w) return console.log(`asked ${old}; no answer in ${limit} s: ${fallback}; if its answer comes later, load the chain it names`);
    if (w.reason === "exit") return console.log(`asked ${old}; it ended without answering: ${fallback}`);
    return console.log(`asked ${old}; it finished its turn (${w.status ?? "no status"}): its answer is in your messages; if none came, hc read ${old}, and else ${fallback}`);
  }
}

// ── tasks ──
// The settings' areas ($TOWER_CONFIG): a lead's area is its task.area if the settings have it, else
// its machine's, else the default one (as the list shows it).
function areas() {
  try {
    const own = JSON.parse(readFileSync(process.env.TOWER_CONFIG, "utf8"));
    return own.areas ?? own.activities ?? null;
  } catch {
    return null;
  }
}
function areaOf(list, machine, area) {
  if (!list?.length) return area ?? null;
  return (list.find((a) => a.id === area) ?? list.find((a) => machine && a.machines?.includes(machine)) ?? list.find((a) => a.default) ?? list[0]).id;
}

function taskTerminals(id) {
  const all = lsAll(`task.id=${id}`);
  if (!all.length) return console.log(`no terminal of task ${id}`);
  for (const t of all.sort((a, b) => numberOf(a.address) - numberOf(b.address))) {
    const l = get(t.address)?.labels ?? {};
    const role = l["task.was"] === "lead" ? "earlier lead" : l["task.role"] ?? "member";
    const state = t.state === "live" ? stateOf(t) ?? (t.agent ? "starting" : "no agent") : "ended";
    console.log(`${t.address}${t.name ? ` (${t.name})` : ""} · ${role} · ${state}${l["task.ask"] ? ` · asks: ${l["task.ask"]}` : ""}`);
  }
}

function tasks(args) {
  const want = args[0] ?? null;
  const list = areas();
  // Not an area of the settings, but a task's id: every terminal of that task.
  if (want && !list?.some((a) => a.id === want) && lsAll(`task.id=${want}`).length) return taskTerminals(want);
  const inArea = (t, area) => !want || areaOf(list, machineOf(t.address), area) === want;
  const live = ls("task.role=lead").filter((t) => t.state === "live").map(withLabels);
  const leads = live.filter((t) => inArea(t, t.labels["task.area"]));
  const rows = [];
  const membersOf = new Map(live.map((l) => [l.labels["task.id"], ls(`task.id=${l.labels["task.id"]}`).filter((t) => t.state === "live")]));
  const known = new Set([...membersOf.values()].flat().map((t) => t.address));
  for (const l of leads) {
    const id = l.labels["task.id"];
    const members = membersOf.get(id).filter((t) => t.address !== l.address);
    const blocked = [l, ...members].filter((t) => t.status === "blocked").map((t) => t.address);
    const working = [l, ...members].filter((t) => t.status === "working").length;
    const ask = l.labels["task.ask"];
    const group = ask || blocked.length ? "Needs you" : working ? "Working" : l.status === "done" ? "Done" : "Idle";
    const bits = [`${id} · ${l.labels["task.title"] || "New task"}`, `lead ${l.address} ${l.status ?? "no agent"}`,
      ...(ask ? [`asks: ${ask}`] : []), ...(blocked.length ? [`blocked: ${blocked.join(" ")}`] : []),
      ...(members.length ? [`${members.length} more, ${working - (l.status === "working" ? 1 : 0)} working`] : []),
      ...(l.labels["task.project"] ? [`project ${l.labels["task.project"]}`] : []), ...(!want && l.labels["task.area"] ? [`area ${l.labels["task.area"]}`] : [])];
    rows.push({ group, text: bits.join(" · ") });
  }
  // Workers whose task has no live lead: its lead ended while they run.
  const orphans = new Map();
  for (const w of ls("task.role=worker").filter((t) => t.state === "live" && !known.has(t.address)).map(withLabels)) {
    const id = w.labels["task.id"];
    if (id) orphans.set(id, [...(orphans.get(id) ?? []), w]);
  }
  for (const [id, ws] of orphans) {
    const gone = lsAll(`task.id=${id}`, "task.role=lead").map(withLabels).sort((a, b) => numberOf(b.address) - numberOf(a.address))[0];
    if (!inArea(gone ?? ws[0], gone?.labels["task.area"])) continue;
    const working = ws.filter((t) => t.status === "working").length;
    rows.push({ group: "Needs you", text: `${id} · ${gone?.labels["task.title"] || "New task"} · its lead has ended · ${ws.length} workers live, ${working} working: ${ws.map((t) => t.address).join(" ")}` });
  }
  if (!rows.length) return console.log(want ? `no task in ${want}` : "no tasks");
  for (const g of ["Needs you", "Working", "Done", "Idle"]) {
    const in_ = rows.filter((r) => r.group === g);
    if (in_.length) console.log(`${g}\n${in_.map((r) => `  ${r.text}`).join("\n")}`);
  }
}

const [cmd, ...args] = process.argv.slice(2);
const run = { ask, title, spawn: spawnWorker, review, wait, finding, report, handover, tasks }[cmd];
if (!run) {
  console.log(USAGE);
  process.exit(cmd && cmd !== "help" ? 2 : 0);
}
await run(args);
endChildren();
