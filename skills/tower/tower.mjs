#!/usr/bin/env node
// The tower skill's commands: the mechanics of Tower's roles, so the skill keeps only rules.
// Plain Node, no dependencies; it calls hc. Usage: node tower.mjs (or tower.mjs help).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const USAGE = `node ~/.agents/skills/tower/tower.mjs <command>
  ask "<sentence>"        ask the person (task.ask); ask --clear takes it back
  title "<Name>"          name your task once (never over a name from the person or the Eye)
  spawn <role> [--on <machine>] [--cwd <dir>] [--agent "<command>"] "<brief>"
                          start a worker of your task and look at it once
  wait [--timeout <s>]    wait for news from the task's workers (from Claude Code: in the background)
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
  const [role, brief] = rest;
  const m = me();
  const task = needTask(m);
  if (!/^[a-z][a-z0-9-]*$/.test(role)) fail(`role "${role}": lowercase letters, digits and -, saying what the worker works on`, 2);
  const name = `${task}-${role}`;
  if (name.length > 32) fail(`${name} is longer than 32 characters; a shorter role`, 2);
  const remote = Boolean(opts.on);
  const cwd = opts.cwd ?? (remote ? null : m.t.cwd);
  const bad = cwdWhy(cwd, remote);
  if (bad) fail(`not started: ${bad}`, 2);
  const { argv, env } = workerArgv(opts.agent, remote);
  const vars = Object.entries(env).map(([k, v]) => `${k}=${v}`);
  const ending = `\n\nWhen done or blocked, report with: ${SELF} report "<one plain sentence> <result file path>", then finish your turn. You are a worker on task ${task}; use the tower skill.`;
  const r = hc(["run", "--bg", "--json", "--outlive-parent", "--label", `task.id=${task}`, "--label", "task.role=worker",
    "--name", name, "--cwd", cwd, ...(remote ? ["--on", opts.on] : []), "--", ...(vars.length ? ["env", ...vars] : []), ...argv, `${brief.trim()}${ending}`]);
  if (r.code !== 0) fail(`not started: ${r.err || r.out}`);
  let address;
  try {
    address = JSON.parse(r.out).address;
  } catch {
    fail(`started, but hc said: ${r.out}`);
  }
  if (remote && !address.includes("/")) address = `${opts.on}/${address}`;
  // Look at it once: a trust, sign-in or permission prompt stalls a new worker without a word.
  const seen = await look(address);
  console.log(`started ${address} (${name}) in ${cwd}${remote ? ` on ${opts.on}` : ""}: ${seen}`);
}

// Blocked only when a second look says so too: a starting agy says "sign in required" for a moment.
async function look(address, ms = Number(process.env.TOWER_LOOK_MS ?? 30000), again = Number(process.env.TOWER_RELOOK_MS ?? 4000)) {
  const until = Date.now() + ms;
  let blockedOnce = false;
  for (;;) {
    const t = get(address);
    const s = stateOf(t);
    if (!t || t.state !== "live") return `it has ended${t?.exit_code != null ? ` (exit ${t.exit_code})` : ""}; hc read ${address} shows why`;
    if (s === "blocked" && blockedOnce) return `blocked: ${t.status?.msg || "on a prompt"}. Routine (trusting the folder you chose): answer it with hc keys; anything else: ask the person.\n${screen(address)}`;
    if (s === "blocked") {
      blockedOnce = true;
      await sleep(again);
      continue;
    }
    if (s === "working" || s === "done" || s === "idle") return s;
    if (Date.now() > until) return `no agent status after ${Math.round(ms / 1000)} s: it may wait on a prompt.\n${screen(address)}`;
    await sleep(2000);
  }
}
const screen = (address) => hc(["read", address, "--lines", "12"]).out.replace(/\n+$/, "").split("\n").map((l) => `  | ${l}`).join("\n");

// ── wait ──
// The task's workers, ended ones too, from hc ls alone (an earlier lead is not one, though hc lists
// it): an hc get or hc wait by a worker's parent marks its news seen, and hc then drops its own note
// to the parent about that worker being stuck or gone.
function workers(task, self) {
  const earlier = new Set(lsAll(`task.id=${task}`, "task.was=lead").map((t) => t.address));
  return lsAll(`task.id=${task}`, "task.role=worker").filter((t) => t.address !== self && !earlier.has(t.address));
}
const line = (t) => `${t.address}${t.name ? ` (${t.name})` : ""}: ${t.state !== "live" ? "ended" : stateOf(t) ?? "starting"}`;
// What the last wait saw, per caller: which workers were live, and which were stuck (blocked or in
// error) and said so as news, in which turn. A worker that ended since, or that is stuck and was not
// said so in this turn, is news.
const seenFile = (address) => join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "tower", `wait-${address.replace(/\W/g, "_")}.json`);
function readSeen(address) {
  try {
    return JSON.parse(readFileSync(seenFile(address), "utf8"));
  } catch {
    return {};
  }
}
const stuck = (s) => s === "blocked" || s === "error";
const told = (seen, t) => Boolean(seen[t.address]?.told) && seen[t.address].turn === (t.turn ?? 0);
function saveSeen(address, list, seen, said) {
  const file = seenFile(address);
  // hc's turn goes up when a worker leaves working, so a stuck one that works and sticks again is news again.
  const entry = (t) => ({ state: t.state, turn: t.turn ?? 0, told: said.has(t.address) || (stuck(stateOf(t)) && told(seen, t)) });
  try {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, JSON.stringify(Object.fromEntries(list.map((t) => [t.address, entry(t)]))));
  } catch {}
}
const stuckLine = (t, word = stateOf(t)) => `${t.address}${t.name ? ` (${t.name})` : ""}: ${word} (hc read ${t.address}; a routine prompt: hc keys; else ask the person)`;
const newsNow = (seen, t) => {
  if (t.state !== "live") return seen[t.address]?.state === "live" ? `${t.address}${t.name ? ` (${t.name})` : ""} has ended since your last wait; hc read ${t.address} shows why` : null;
  return stuck(stateOf(t)) && !told(seen, t) ? stuckLine(t) : null;
};

async function wait(args) {
  const { opts } = parse(args, ["--timeout"]);
  const m = me();
  const task = needTask(m);
  // From Claude Code the wait runs in the background and comes back with news or after an hour;
  // elsewhere it checks in under the tool's two minutes.
  const limit = seconds(opts.timeout, process.env.CLAUDECODE ? 3600 : 100);
  const deadline = Date.now() + limit * 1000;
  const seen = readSeen(m.address);
  const all = workers(task, m.address);
  const said = new Set();
  const finish = (head) => {
    endChildren();
    const now = workers(task, m.address);
    saveSeen(m.address, now, seen, said);
    const shown = now.filter((t) => t.state === "live" || seen[t.address]?.state === "live");
    console.log(`${head}\nworkers now:\n${shown.length ? shown.map(line).join("\n") : "none live"}`);
  };
  const at = all.filter((t) => newsNow(seen, t));
  if (at.length) {
    for (const t of at) said.add(t.address);
    return finish(at.map((t) => newsNow(seen, t)).join("\n"));
  }
  // Never on a stuck worker: its hc wait would answer at once and mark the news seen (see workers).
  const armed = all.filter((t) => t.state === "live" && !stuck(stateOf(t)));
  if (!armed.length) return finish(all.some((t) => t.state === "live") ? "none of the task's workers is working" : "the task has no live workers");

  const once = (t) => new Promise((done) => {
    const left = Math.max(1, Math.ceil((deadline - Date.now()) / 1000));
    const p = spawn("hc", ["wait", t.address, "--json", "--timeout", String(Math.min(600, left))], { stdio: ["ignore", "pipe", "ignore"] });
    running.add(p);
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("close", () => {
      running.delete(p);
      let r = null;
      try {
        r = JSON.parse(out);
      } catch {}
      done({ t, r });
    });
  });
  // One wait per live worker. A worker not working when this began answers at once unless a send
  // started a turn in it (hc waits for that turn): an answer with no newer turn is no news.
  const busy = (t) => t.status == null || t.status === "working";
  const pending = new Map(armed.map((t) => [t.address, once(t)]));
  let news = null;
  let timedOut = false;
  while (!news && pending.size) {
    const got = await Promise.race(pending.values());
    pending.delete(got.t.address);
    const reason = got.r?.reason;
    if (reason === "timeout") {
      if (Date.now() < deadline) pending.set(got.t.address, once(got.t));
      else {
        timedOut = true;
        break;
      }
    } else if (reason === "status" && !busy(got.t) && (got.r.turn ?? 0) <= (got.t.turn ?? 0)) continue;
    else news = got;
  }
  if (!news) return finish(timedOut ? `no news in ${limit} s; wait again` : "none of the task's workers is working");
  const { t, r } = news;
  if (r?.reason === "message") return finish(`a message reached you${r.from ? ` from ${r.from}` : ""}: read it`);
  if (r?.reason === "exit" || !r) return finish(`${t.address}${t.name ? ` (${t.name})` : ""} has ended${r?.exit_code != null ? ` (exit ${r.exit_code})` : ""}; hc read ${t.address} shows why`);
  const word = r.status ?? null;
  if (stuck(word)) {
    said.add(t.address);
    return finish(stuckLine(t, word));
  }
  finish(`${t.address}${t.name ? ` (${t.name})` : ""}: ${word ?? "starting"}`);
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
const run = { ask, title, spawn: spawnWorker, wait, report, handover, tasks }[cmd];
if (!run) {
  console.log(USAGE);
  process.exit(cmd && cmd !== "help" ? 2 : 0);
}
await run(args);
endChildren();
