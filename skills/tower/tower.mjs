#!/usr/bin/env node
// The tower skill's commands: the mechanics of Tower's roles, so the skill keeps only rules.
// Plain Node, no dependencies; it calls hc. Usage: node tower.mjs (or tower.mjs help).
import { spawn, spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { preferences, policy, lookup, manage } from "./workers.mjs";
import { countStart, setCap } from "./capacity.mjs";
import { observedModel, validModel } from "./observed.mjs";
import { guideRole, guides, needsGuides, pending, reminder } from "./refresh.mjs";

const USAGE = `node ~/.agents/skills/tower/tower.mjs <command>
  sync                    show the current guides for this role and record the version supplied
  ask "<sentence>"        ask the person (task.ask); ask --clear takes it back
  title "<Name>"          name your task once (never over a name from the person or the Eye)
  workers [--on <machine>] [--refresh] [--json]
                          inspect effective worker preferences or refresh their model lists
  workers prefer <role> <profile> ... [--only] [--area ID | --project ID | --on machine] [--dry-run]
  workers cap <profile> [--model-only] [--until timestamp] [--on machine] [--dry-run]
  workers clear <profile> [--model-only] [--on machine] [--dry-run]
  spawn <role> [--on <machine>] [--cwd <dir>] [--agent "<command>" | --use <profile>]
         [--against <profile|client>] [--dry-run] "<brief>"
                          start one worker or preview the choice without a launch
  review <base> <new-folder> "<case and scope>" [--repo path] [--page-agent "<command>"]
         [--with-reviewer | --review-agent "<command>"] [--browser <offline-wrapper> | --no-preview]
         [--no-defaults] [--dry-run]
                          local feature, base..HEAD. The lead reviews unless a reviewer is requested or configured.
  wait [--pending t2,box/t3] [--timeout <s>]   watch working workers and outstanding assignments
  finding "<short concrete evidence>"   optional provisional finding for the local lead, then continue review
  send <task-id> <address> "<words>"   route to a verified lead or worker
  ack [<receipt> ...]    acknowledge a message or the initial worker brief
  report [--result <file>] "<sentence>"   report to the current parent or lead
  handover [<address>] [--timeout <s>]   a new lead asks its predecessor for a handover
  relay <successor> "<words>"   an earlier lead forwards the handover or a worker report
  tasks [--area ID] [--task ID] [--peer machine/tN]   tasks and recent delivery evidence`;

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

let refreshAfter;
function me() {
  const address = process.env.HC_TERMINAL_ID;
  if (!address) fail("not in an hc terminal ($HC_TERMINAL_ID is not set)");
  const t = get(address) ?? fail(`hc get ${address} failed`);
  if (cmd !== "sync" && guideRole(t)) refreshAfter = t;
  // The label first: a core restarted from another task's shell hands its env to every terminal.
  const task = t.labels?.["task.id"] || process.env.TOWER_TASK || null;
  return { address, t, labels: t.labels ?? {}, task };
}
const needTask = (m) => m.task || fail("you are not in a task (no task.id label)");

async function sync(args) {
  if (args.length || !/^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/.test(process.env.HC_TERMINAL_ID))
    fail("Run tower sync without arguments inside your own Tower terminal.", 2);
  const { address, t } = me();
  const role = guideRole(t);
  if (!role || t.address !== address || !incarnation(t)) fail("No current Tower role here.");
  const { text, id } = guides();
  const content = [text["SKILL.md"], text[role + ".md"]].filter(Boolean).join("\n");
  await new Promise((resolve, reject) => process.stdout.write(
    `Tower guides ${id} · ${role}\n${content}\n`, err => err ? reject(err) : resolve()));
  // Supplied to the caller, not proof the agent understood or acted on it.
  const now = get(address);
  if (guideRole(now) !== role || now.address !== address || incarnation(now) !== incarnation(t) ||
      now.pid !== t.pid || now.turn !== t.turn || now.labels["task.id"] !== t.labels["task.id"] ||
      now.labels["tower.area"] !== t.labels["tower.area"] || now.labels["tower.guides"] !== t.labels["tower.guides"] ||
      guides().id !== id) fail("Session or guides changed. Version not recorded.");
  if (now.labels["tower.guides"] !== "served:" + id && hc(["label", address, "tower.guides=served:" + id]).code !== 0)
    fail("Guides supplied. Could not confirm the label. Check before retrying.");
}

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
  if (agent !== null) return { argv: agentArgv(agent), env: { TOWER_AGENT: agent } };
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

// Bind project settings to the original lead folder, never the shell's working directory.
function workerPolicy(m, on, force = false, named = false, inspect = false) {
  if (on !== undefined && !/^[a-z0-9][a-z0-9_.-]{0,31}$/.test(on)) fail("invalid worker machine", 2);
  const cfg = preferences();
  if (!cfg) return null;
  let t = m?.t;
  if (!named && !on && t?.labels?.["task.role"] === "worker" && (cfg.areas || cfg.projects)) {
    const leads = ls("task.id=" + needTask(m), "task.role=lead");
    t = leads.length === 1 && !machineOf(leads[0].address) ? get(leads[0].address) : null;
    if (!isCurrent(t, m.task, "lead")) fail("Cannot verify worker preferences for this lead.", 2);
  }
  const owner = { on, project: t?.labels?.["task.project"], area: t?.labels?.["task.area"], cwd: t?.cwd };
  return { ...policy(cfg, { ...owner, inspect, caller: program(m?.t.status?.app) }, force), owner };
}

function useArtist(match, options) {
  return match?.source !== "project" && !(options?.pairedReviews && match?.rule === "page" && match.profile !== "inherit");
}
function assignment(agent, role, options, fallback) {
  if (agent !== undefined) return { command: agent };
  const match = options && lookup(options.layers, role);
  // An opted-in pair uses its managed page path. Keep the project's browser.
  if (fallback && useArtist(match, options)) return { command: fallback, legacy: true };
  return options?.choose(role) ?? {};
}

function workerOptions(args, options) {
  try {
    const parsed = parseArgs({ args, options, allowPositionals: true, tokens: true });
    const names = parsed.tokens.filter((t) => t.kind === "option").map((t) => t.name);
    if (new Set(names).size !== names.length) fail("give each worker flag once", 2);
    return parsed;
  } catch {
    fail("Invalid worker arguments. See tower help.", 2);
  }
}

function showWorkers(args) {
  const flag = { type: "boolean" };
  const str = { type: "string" };
  if (["prefer", "cap", "clear"].includes(args[0])) {
    const { values, positionals } = workerOptions(args.slice(1), {
      on: str, area: str, project: str, until: str, only: flag, "model-only": flag, "dry-run": flag,
    });
    if (process.env.HC_TERMINAL_ID && !values["dry-run"]) {
      const m = me();
      const standalone = !m.task && !m.labels["task.role"] && !m.labels["tower.eye"] && m.t.status == null;
      if (!standalone && (!m.task || !isCurrent(m.t, m.task, "lead") || m.t.address !== m.address || m.labels["task.ask"]))
        fail("Only the current lead can change worker settings in a Tower task.", 2);
    }
    const result = manage(args[0], positionals, values);
    return console.log(JSON.stringify(result, null, 2));
  }
  const { values, positionals } = workerOptions(args, { on: str, refresh: flag, json: flag });
  if (positionals.length) fail("workers [--on machine] [--refresh] [--json]", 2);
  const m = process.env.HC_TERMINAL_ID ? me() : null;
  const options = workerPolicy(m, values.on, values.refresh, false, true);
  const keys = new Set(options?.layers.flatMap(([, rules]) => Object.keys(rules ?? {})));
  if (options) keys.add("default");
  const rows = [],
    errors = new Set();
  for (const role of [...keys].sort()) {
    try {
      const picked = options.choose(role);
      rows.push({ role, ...(picked?.info ?? inheritedChoice()) });
    } catch (e) {
      rows.push({ role, error: e.message });
      errors.add(e.message);
    }
  }
  // Old review-only choices can differ from a standalone page worker.
  const owner = options?.owner ?? { project: m?.labels["task.project"], cwd: m?.t.cwd };
  const artist = !values.on && reviewDefaults(owner.project, owner.cwd).pageAgent;
  if (artist && useArtist(options && lookup(options.layers, "page"), options))
    rows.push({ role: "review page", source: "review project", requestedModel: requestedModel(artist) });
  const profiles = options?.profiles ?? [];
  if (values.refresh && !values.on) {
    for (const name of profiles) {
      try {
        options.probe(name);
      } catch (e) {
        errors.add(e.message);
      }
    }
  }
  const catalogs = [...(options?.sources.values() ?? [])];
  const usage = options?.status ?? [];
  if (values.json) {
    console.log(JSON.stringify({ roles: rows, profiles, usage, pairedReviews: !!options?.pairedReviews, catalogs, errors: [...errors] }, null, 2));
  } else {
    if (!rows.length) console.log("No matching preferences. Inherit the ordinary worker.");
    for (const r of rows) {
      if (r.error) console.log(`${r.role} · unavailable`);
      else
        console.log(
          `${r.role} · ${r.profile ? r.profile + " → " : ""}${r.requestedModel ?? "ordinary worker"} · ${r.source}`
        );
    }
    if (usage.length) console.log("Starts · 14 UTC days · " + usage.map(s => s.profile + " " + s.starts).join(", "));
    for (const s of usage) if (s.blocked) console.log(`${s.profile} · ${s.blocked.scope} capped until ${s.blocked.until}`);
    if (options?.pairedReviews) console.log("Paired reviews · saved reviewer and page worker");
    if (values.refresh || errors.size) {
      for (const c of catalogs)
        console.log(
          `${c.client} · ${c.cached ? "cached" : "checked"} ${new Date(c.checked).toISOString()} · ${c.models.join(", ")}`
        );
    }
    for (const e of errors) console.error(e);
  }
  if (errors.size) process.exitCode = 2;
}

function requestedModel(cmd) {
  return cmd?.match(/(?:^|\s)(?:--model|-m)(?:=|\s+)([\w./-]+)(?=\s|$)/)?.[1] ?? null;
}

// Recognize the simple script written by the mod. Never evaluate an inherited script.
function inheritedChoice() {
  const script = process.env.TOWER_WORKER;
  if (!script) return { source: "inherited agent", requestedModel: requestedModel(process.env.TOWER_AGENT) };
  let id = null;
  try {
    const st = lstatSync(script);
    if (st.isFile() && st.uid === process.getuid() && st.size < 4096) {
      // Only strip the exact three-line guard written by the mod. Never run the script to inspect it.
      let body = readFileSync(script, "utf8");
      const guard = body.match(/^#!\/bin\/sh\n((?:[^\n]*\n){3})/)?.[1];
      if (guard && createHash("sha256").update(guard).digest("hex") ===
          "aeaf97937bc36113fc4a62ffcdb00a904e34d78401c0ee68fea2b4bf2d6aa719")
        body = "#!/bin/sh\n" + body.slice("#!/bin/sh\n".length + guard.length);
      const match = /^#!\/bin\/sh\nexec ((?:claude|codex|agy|pi)[ \w.-]+) "\$@"\n?$/.exec(body);
      id = requestedModel(match?.[1]);
    }
  } catch {}
  return { source: "worker script", requestedModel: id };
}

function workerTarget(m, role, opts) {
  const task = needTask(m);
  if (!/^[a-z][a-z0-9-]*$/.test(role))
    fail(`role "${role}": lowercase letters, digits and -, saying what the worker works on`, 2);
  const name = `${task}-${role}`;
  if (name.length > 32) fail(`${name} is longer than 32 characters; a shorter role`, 2);
  if (opts.on !== undefined && !/^[a-z0-9][a-z0-9_.-]{0,31}$/.test(opts.on)) fail("invalid worker machine", 2);
  const remote = Boolean(opts.on);
  const cwd = opts.cwd ?? (remote ? null : m.t.cwd);
  const bad = cwdWhy(cwd, remote);
  if (bad) fail(`not started: ${bad}`, 2);
  return { task, name, cwd, remote, on: opts.on };
}

async function spawnWorker(args) {
  const str = { type: "string" };
  const { values: opts, positionals: rest } = workerOptions(args, {
    on: str,
    cwd: str,
    agent: str,
    use: str,
    against: str,
    "dry-run": { type: "boolean" },
  });
  const [role, brief] = rest;
  if (
    !(rest.length === 2 || (rest.length === 1 && opts["dry-run"])) ||
    (brief !== undefined && !brief.trim()) ||
    (opts.agent !== undefined && (opts.use !== undefined || opts.against !== undefined))
  )
    fail('spawn <role> [--on machine] [--cwd dir] [--agent command | --use profile] [--dry-run] "<brief>"', 2);
  const m = me();
  const target = workerTarget(m, role, opts);
  const options = opts.agent === undefined ? workerPolicy(m, opts.on, false, opts.use !== undefined) : null;
  if (opts.use !== undefined && !options) fail("No worker profiles configured.", 2);
  if (opts.against !== undefined && !options) fail("No independent profiles configured.", 2);
  const picked = options ? (options.choose(role, opts.use, opts.against) ?? {}) : assignment(opts.agent, role, options);
  const spec = workerSpec(target, brief ?? "", picked);
  const { name, cwd } = spec;
  if (opts["dry-run"]) {
    const selection =
      picked.info ?? (opts.agent ? { source: "flag", requestedModel: requestedModel(opts.agent) } : inheritedChoice());
    return console.log(JSON.stringify({ name, ...selection }, null, 2));
  }
  const r = hc(spec.argv);
  if (r.code !== 0) fail("Worker start unconfirmed. Inspect hc ls and the task before retrying.");
  let address;
  try {
    address = JSON.parse(r.out).address;
  } catch {
    fail("Worker address unknown. Check hc ls before retrying.");
  }
  if (opts.on && typeof address === "string" && !address.includes("/")) address = `${opts.on}/${address}`;
  if (!isAddress(address) || machineOf(address) !== (opts.on ?? null)) fail("Worker address unconfirmed. Check hc ls before retrying.");
  startedChoice(role, picked.info, opts.on);
  if (picked.info)
    console.log(`${address} requested ${picked.info.requestedModel} (${picked.info.source} · ${picked.info.rule})`);
  const seen = await look(address, { task: picked.info && m.task });
  console.log(`started ${address} (${name}) in ${cwd}${opts.on ? ` on ${opts.on}` : ""}: ${seen}`);
  if (seen.startsWith("error.")) process.exitCode = 1;
}

function startedChoice(role, info, on) {
  if (!info) return;
  const skipped = info.skipped?.filter(s => s.reason === "quota");
  if (skipped?.length)
    console.log(`${role} · ${skipped.map(s => s.profile + " capped until " + s.until).join(", ")} · using ${info.profile}`);
  try { countStart(on, info.profile); }
  catch { console.error("Worker already started. Usage count unavailable. Check private capacity state."); }
}

function workerSpec({ task, name, cwd, remote, on }, brief, { command, info }, extra = {}) {
  const { argv, env } = workerArgv(command, remote);
  const vars = Object.entries({ ...env, ...extra }).map(([k, v]) => `${k}=${v}`);
  const ending = `\n\nOn reading run ${SELF} ack. When done or blocked run ${SELF} report --result <file> "<one plain sentence>" (omit --result if no file), then finish your turn. You are a worker on task ${task}; use the tower skill.`;
  return {
    name,
    cwd,
    argv: [
      "run",
      "--bg",
      "--json",
      "--outlive-parent",
      "--label",
      `task.id=${task}`,
      "--label",
      "task.role=worker",
      "--label",
      "tower.brief=" + receiptId(),
      ...(info
        ? [
            "--label",
            "tower.choice=" +
              JSON.stringify({
                client: info.client,
                model: info.requestedModel,
                source: info.source,
                rule: info.rule,
              }),
          ]
        : []),
      "--name",
      name,
      "--cwd",
      cwd,
      ...(remote ? ["--on", on] : []),
      "--",
      ...(vars.length ? ["env", ...vars] : []),
      ...argv,
      `${brief.trim()}${ending}`,
    ],
  };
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
    "no-preview": toggle, "no-defaults": toggle, "dry-run": toggle, "with-reviewer": toggle,
  } });
  if (values["with-reviewer"] && values["review-agent"]) fail("choose --with-reviewer or --review-agent", 2);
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
  const options = values["no-defaults"] || (values["page-agent"] && values["review-agent"]) ? null : workerPolicy(m);
  const pageChoice = assignment(values["page-agent"], "page", options, profile.pageAgent);
  const pageAgent = pageChoice.command;
  const browser = values["no-preview"] ? null : values.browser ?? profile.browser;
  if (browser && (!browser.startsWith("/") || !executable(browser)))
    fail("--browser needs an absolute executable offline wrapper path", 2);
  const tag = createHash("sha256").update(out).digest("hex").slice(0, 8);
  const scope = `Inspect the committed change and necessary context at ${base}..${head} in ${repo}. Use both pinned revisions even if HEAD moves.\nShared case and scope: ${scenario}\nWork privately and offline. No project execution, tests, project edits, external actions, further delegation or reading the other worker's files.`;
  const job = (role, { command: agent, info }, brief, env) => {
    const configured = agent || process.env.TOWER_WORKER || process.env.TOWER_AGENT;
    const program = !agent && configured && executable(configured) ? configured : configured?.trim().split(/\s+/)[0];
    if (program?.includes("/") && !program.startsWith("/")) fail("use an absolute path for the worker command", 2);
    const paths = program?.includes("/") ? [program] : (process.env.PATH ?? "").split(":")
      .filter(dir => dir.startsWith("/")).map(dir => join(dir, program || ""));
    if (!program || !paths.some(executable)) fail(`missing local ${role} command. Give --${role}-agent`, 2);
    const folder = join(out, role);
    const prompt = `${brief}\n${scope}\nWrite only under ${folder}. Save your handoff in ${join(folder, "answer.md")}. Report its absolute path.`;
    const target = workerTarget(m, role + "-" + tag, { cwd });
    return { role, folder, prompt, info, spec: workerSpec(target, prompt, { command: agent, info }, env) };
  };
  const jobs = [job("page", pageChoice,
    "Only the visual walkthrough. Use explain. Draw the shared example through state and owners. Show the prior behavior on that input and the intended change. Save walkthrough.html in your folder with source citations. No verdict. " +
      (browser ? "Use only the supplied offline CHROME_BIN for this page and inspect the final captures." : "Skip browser execution and mark the page unpreviewed.") +
      " Hand back just its path, final preview folder if any, checks and material gaps.", browser ? { CHROME_BIN: browser } : {})];
  if (values["review-agent"] || values["with-reviewer"] || options?.pairedReviews) {
    const reviewer = assignment(values["review-agent"], "review", options);
    if (options?.pairedReviews && !reviewer.command) fail("Paired reviews need an explicit reviewer in this scope.", 2);
    jobs.push(job("review", reviewer,
    "Own the written review only. Use validation-review. A parallel worker draws the walkthrough. Send one verified blocker early if found, then finish the review. Show the gain and accepted cost on the same successful input before and after if possible. Separately check failure paths and give evidence, verdict, gaps and private drafts. Respect requests for one final reply. Leave the timeline on the page."));
  }
  // Show intent without recording the command, credentials or other arguments.
  const page = {
    agent: pageChoice.info?.source ?? (values["page-agent"] ? "flag" : pageChoice.legacy ? "project" : "worker"),
    requestedModel: requestedModel(pageAgent),
    preview: !browser ? "off" : values.browser ? "flag" : "project",
  };
  return { jobs, out, cwd, repo, base, head, scenario, page, task: id, dry: values["dry-run"] };
}

async function review(args) {
  let plan;
  try { plan = reviewPlan(args); }
  catch (e) { fail("review preflight failed: " + e.message, 2); }
  const { jobs, out, cwd, repo, base, head, scenario } = plan;
  const receipt = { cwd, repo, base, head, scenario, page: plan.page, workers: jobs.map(j => j.spec.name), reviewer: jobs.length === 1 ? "lead" : "worker" };
  if (jobs.some(j => j.info)) receipt.choices = Object.fromEntries(jobs.filter(j => j.info).map(j => [j.role, j.info]));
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
  for (const { role, spec, info } of jobs) {
    const r = hc(spec.argv);
    let addr;
    try { addr = JSON.parse(r.out).address; } catch {}
    if (r.code !== 0 || typeof addr !== "string" || !/^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/.test(addr) || started.includes(addr)) {
      console.error(`${role} start unconfirmed. Check hc ls for ${spec.name} before any retry.`);
      process.exitCode = 1;
      continue;
    }
    started.push(addr);
    startedChoice(role, info);
    console.log(`${role} ${addr} (${spec.name})`);
    writeFileSync(join(out, role + ".address"), addr + "\n", { flag: "wx", mode: 0o600 });
  }
  const statuses = await Promise.all(started.map(addr => look(addr, { quiet: true, task: plan.task })));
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

// Error records can arrive after a worker started. Never replay a brief, send keys,
// trust terminal text or change the address being watched. Remember only an explicit
// account limit on a matching managed worker, for the next eligible assignment.
function noteLimit(t, task, address) {
  if (t?.status?.state !== "error" || !task || t.address !== address || !isAddress(address) ||
      !isCurrent(t, task, "worker") || !ID.test(t.labels["tower.brief"] ?? "") ||
      !Number.isSafeInteger(t.status_ms) || !(t.created_ms > 0 && t.status_ms >= t.created_ms) ||
      t.status_ms > Date.now() || t.status_ms <= Date.now() - 1800000 ||
      !/^(?:usage_limit_reached|insufficient_quota|quota_exhausted|quota_exceeded|you['’]ve hit your usage limit[.!]?)$/i.test(t.status.msg ?? "")) return;
  let c;
  try { c = JSON.parse(t.labels["tower.choice"]); } catch { return; }
  if (!["claude","codex","agy"].includes(c?.client) || program(t.status.app) !== c.client) return;
  const on = machineOf(address) ?? undefined;
  try {
    if (!preferences()) return;
    const until = new Date(t.status_ms + 1800000).toISOString();
    const result = setCap(on, c, { until, automatic: true });
    console.error(`${address} · ${c.client} quota until ${result.until}. Verify work and reset before any handoff. No replay.`);
  } catch {
    console.error(`${address} · check the quota and private worker state before another launch.`);
  }
}

// Blocked only when a second look says so too: a starting agy says "sign in required" for a moment.
async function look(address, { quiet = false, task } = {}) {
  const ms = Number(process.env.TOWER_LOOK_MS ?? 30000);
  const again = Number(process.env.TOWER_RELOOK_MS ?? 4000);
  const until = Date.now() + ms;
  let blockedOnce = false;
  for (;;) {
    const t = get(address);
    const s = stateOf(t);
    if (!t || t.state !== "live") return `it has ended${t?.exit_code != null ? ` (exit ${t.exit_code})` : ""}; hc read ${address} shows why`;
    if (s === "error") {
      noteLimit(t, task, address);
      return quiet ? "error" : "error. Check the worker and any partial result before retrying.";
    }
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
// hc ls omits dialled-in peers and never includes creation time on reconnect.
// Only get requested callbacks. Remote PIDs must never fall back to local ps.
const peerAddress = new RegExp(`^(?!t[1-9][${SYMBOLS}]*/)[a-z0-9][a-z0-9_.-]{0,31}/t[1-9][${SYMBOLS}]{0,6}$`);
function peerWorker(task, address, old, until) {
  const timeout = Math.floor(until - Date.now());
  if (timeout < 1) return;
  const r = spawnSync("hc", ["get", address, "--json"], { encoding: "utf8", timeout, killSignal: "SIGKILL" });
  if (r.error || r.status !== 0) return;
  let t;
  try { t = JSON.parse(r.stdout); } catch { return; }
  if (t?.address !== address || t.labels?.["task.id"] !== task ||
      t.labels["task.role"] !== "worker" || t.labels["task.was"] === "lead" ||
      !Number.isSafeInteger(t.turn) || t.turn < (old?.turn ?? 0) ||
      !Number.isSafeInteger(t.created_ms) || t.created_ms < 0 ||
      (old?.created_ms != null && t.created_ms !== old.created_ms)) return;
  const row = { address, state: t.state, turn: t.turn, created_ms: t.created_ms };
  // hc clears status and foreground on exit. Require a previously verified identity.
  if (t.state === "finished") {
    if (old?.created_ms == null || t.status !== null || (t.exit_code !== null && !Number.isSafeInteger(t.exit_code)) ||
        (t.signal != null && !Number.isSafeInteger(t.signal))) return;
    return { ...row, exit_code: t.exit_code, signal: t.signal };
  }
  if (t.state !== "live" || !["idle", "done", "working", "blocked", "error"].includes(t.status?.state) ||
      !Array.isArray(t.foreground?.argv) || !t.foreground.argv.every((a) => typeof a === "string") || !foregroundAgent(t)) return;
  return { ...row, status: t.status.state };
}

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
  const rows = list("task.role=worker").filter((t) => t.address !== self && !earlier.has(t.address));
  return { earlier, rows: new Map(rows.map((t) => [t.address, t])) };
}

const CHECK_MS = 10 * 60 * 1000;
const SMALL = 12; // Keep ordinary just-sent waits, without a process per old assignment.
const stuck = (s) => s === "blocked" || s === "error";
const labelOf = (t) => `${t.address}${t.name ? ` (${t.name})` : ""}`;
const wordOf = (t) => t.state === "live" ? t.status ?? "no status" : t.state === "finished" ? "ended" : t.state;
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
  const requested = new Set(opts.pending?.split(","));
  const peers = new Map();
  function roster(event) {
    const { earlier, rows } = workers(task, m.address);
    const until = Math.min(deadline, Date.now() + 3000); // One budget for all exact lookups.
    for (const address of requested) {
      if (!peerAddress.test(address) || address === m.address) continue;
      const old = peers.get(address) ?? seen[address];
      if (old?.created_ms == null && old?.state !== "unresolved" && (rows.has(address) || earlier.has(address))) continue;
      const t = !earlier.has(address) && peerWorker(task, address, old, until);
      const exit = event?.address === address && event.exit;
      const mismatch = exit && (t?.state !== "finished" || exit.status !== null || t.turn !== exit.turn ||
        t.exit_code !== exit.exit_code || (t.signal ?? null) !== (exit.signal ?? null));
      const row = t && !mismatch ? t : { address, state: "unresolved", turn: old?.turn, created_ms: old?.created_ms };
      peers.set(address, row);
      rows.set(address, row);
    }
    return [...rows.values()];
  }
  const all = roster();
  const addresses = new Set(all.map((t) => t.address));
  const unknown = [...requested].find((address) => !addresses.has(address));

  const live = all.filter((t) => t.state === "live");
  const small = !requested.size && live.length <= SMALL;
  const ambiguous = !requested.size && !small && live.some((t) => !stuck(t.status) && t.status !== "working");
  const watching = (t) => t.state === "live" && !stuck(t.status) && (small || t.status === "working" || requested.has(t.address));
  const armed = live.filter(watching);
  const prior = new Set(Object.keys(seen).filter((a) => seen[a].state === "live" || (seen[a].state === "unresolved" && requested.has(a))));
  for (const t of live) prior.add(t.address);
  const told = (t) => {
    const old = seen[t.address];
    return old && old.turn === t.turn && (old.told === true || old.told === t.status);
  };
  const news = (t) => t.state === "live" ? stuck(t.status) && !told(t) : t.state === "finished" && prior.has(t.address);
  // Recheck the whole roster on wake. A second worker may have changed while
  // the first was answering, even if it wasn't in --pending.
  let waiting = false;
  let timedOut = false;
  function finish(head, event) {
    endChildren();
    const now = waiting ? roster(event) : all;
    const lost = now.some((t) => t.state === "unresolved");
    const peer = peers.get(event?.address);
    if (peer && (wordOf(peer) !== event.word || peer.turn !== event.turn)) {
      process.exitCode = 1;
      event = null;
      head = peer.state === "unresolved" ? null : `${peer.address}: wait result unresolved on recheck. Verify the result file before any retry.`;
    }
    if (lost) {
      process.exitCode ||= 1;
      console.error(Date.now() >= deadline ? "Unresolved --pending peer. Time budget exhausted. Verify the connection and result file."
        : "Unresolved --pending peer. Check identity, connection and result file before any retry.");
    }
    if (head) console.log(head);
    if (waiting && !head && !lost) {
      const visible = new Set(now.map((t) => t.address));
      const idle = small && !now.some((t) => t.status === "working") && [...prior].every((a) => visible.has(a));
      console.log(idle ? "none of the task's workers is working" : "no newer turn confirmed; verify messages and result files for pending assignments");
    }
    // A wait on another assignment must not replace a lost peer's identity with a short ls row.
    const entries = Object.fromEntries(Object.entries(seen).filter(([a, old]) =>
      old.state === "unresolved" && old.created_ms != null && !requested.has(a)));
    const lines = [];
    const counts = new Map();
    const active = lost || now.some((t) => watching(t) && (timedOut || requested.has(t.address) || !t.status || t.status === "working"));
    const time = Date.now();
    const due = active && time >= check;
    for (const t of now) {
      const a = t.address;
      const fresh = news(t);
      prior.delete(a);
      const word = wordOf(t);
      const observed = event?.address === a ? event.word : null;
      if (fresh && word === "error" && requested.has(a) && !machineOf(a))
        noteLimit(get(a), task, a);
      if (fresh && observed !== word) console.log(word === "ended"
        ? `${labelOf(t)} has ended since your last wait; hc read ${a} shows why` : stuckLine(t, word));
      entries[a] ??= { state: t.state, turn: t.turn, created_ms: t.created_ms, told: stuck(word) ? word : stuck(observed) ? observed : false };
      if (fresh || requested.has(a) || word === "working" || (small && t.state === "live")) {
        const showTurn = (peers.has(a) && t.turn != null) || (due && watching(t));
        lines.push(`${labelOf(t)}: ${word}` + (showTurn ? ` (${word === "unresolved" ? "last known " : ""}turn ${t.turn ?? "?"})` : ""));
      } else counts.set(word, (counts.get(word) ?? 0) + 1);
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
  if (all.some((t) => t.state === "unresolved" || news(t))) return finish();
  const returned = all.find((t) => peers.has(t.address) && t.turn > seen[t.address]?.turn && ["idle", "done"].includes(t.status));
  if (returned) return finish(`${returned.address}: turn changed since the last check. Verify the result file before any retry.`);
  if (!armed.length) return finish(ambiguous ? null : live.length ? "none of the task's workers is working" : "no live workers visible; verify reports and connections");
  // Leave time in the same budget to recheck a callback, even on a quiet timeout.
  const waitUntil = peers.size ? deadline - Math.min(1000, (deadline - start) / 4) : deadline;
  if (Date.now() >= waitUntil) return finish();

  const once = (t) => new Promise((done) => {
    const left = Math.max(1, Math.ceil((waitUntil - Date.now()) / 1000));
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
  const wake = new Promise((done) => setTimeout(done, Math.max(1, waitUntil - Date.now())).unref());
  while (pending.size) {
    const got = await Promise.race([wake, ...pending.values()]);
    if (!got) { timedOut = true; break; }
    const { t, r } = got;
    pending.delete(t.address);
    const peer = peers.has(t.address);
    const invalid = peer && (r?.terminal !== t.address || !Number.isSafeInteger(r.turn) || r.turn < t.turn ||
      r.ended !== (r.reason === "status" || r.reason === "exit"));
    const reason = invalid || (r?.terminal != null && r.terminal !== t.address) ? null : r?.reason;
    if (reason === "timeout") { timedOut = true; continue; }
    if (reason === "message") return finish(`a message reached you${r.from ? ` from ${r.from}` : ""}: read it`);
    if (reason === "exit") return finish(`${labelOf(t)} has ended${r.exit_code != null ? ` (exit ${r.exit_code})` : ""}; hc read ${t.address} shows why`, { address: t.address, word: "ended", turn: r.turn, exit: r });
    if (reason === "status" && stuck(r.status)) return finish(stuckLine(t, r.status), { address: t.address, word: r.status, turn: r.turn });
    if (reason !== "status" || !["idle", "done"].includes(r.status)) {
      process.exitCode = 1;
      return finish(`hc wait ${t.address} failed or returned unknown state. Check the terminal and connection before proceeding.`);
    }
    // A just-sent idle or done worker can still show the previous turn.
    if ((peer || t.status !== "working") && !(r.turn > t.turn)) continue;
    return finish(`${labelOf(t)}: ${r.status}` + (peer ? " (turn changed, verify the result file)" : ""), { address: t.address, word: r.status, turn: r.turn });
  }
  if (timedOut) return finish(peers.size ? "Wait timed out. Check turns and result files before any retry."
    : `no news in ${(deadline - start) / 1000} s; check reports and worker progress. Wait only for outstanding assignments.`);
  finish();
}

// ── finding ──
// Some local cores omit foreground. Inspect only the terminal process and its foreground group leader.
function psProcess(pid, machine) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const argv = ["-p", String(pid), "-o", "pid=,pgid=,tpgid=,tty=,stat=,comm="];
  // Some cores omit foreground. Read only the process name and TTY on the target machine.
  // Never look up a remote PID on this machine, and never shell-expand a machine or PID.
  const r = machine
    ? spawnSync("hc", ["exec", "--on", machine, "--timeout", "2", "--", "/bin/ps", ...argv],
      { encoding: "utf8", timeout: 3000, killSignal: "SIGKILL" })
    : spawnSync("ps", argv, { encoding: "utf8", timeout: 1000 });
  if (r.status !== 0) return null;
  const [id, pgid, tpgid, tty, stat, comm, extra] = r.stdout.trim().split(/\s+/);
  if (id !== String(pid) || !comm || extra || !/^[1-9]\d*$/.test(pgid) || !/^[1-9]\d*$/.test(tpgid) ||
      !/^[a-zA-Z0-9][\w./-]*$/.test(tty) || !/^[RSIDU]/.test(stat)) return null;
  return { pgid: Number(pgid), tpgid: Number(tpgid), tty, comm: basename(comm) };
}
const program = app => app === "claude-code" ? "claude" : app === "antigravity" ? "agy" : app;
function foregroundAgent(t, delivery = false) {
  const app = program(t.status?.app);
  if (!["claude", "codex", "agy", "pi"].includes(app)) return false;
  const sameRoot = delivery && stateOf(t) === "done";
  if (sameRoot && (!Number.isSafeInteger(t.pid) || t.pid < 1)) return false;
  if ("foreground" in t) {
    if (!Array.isArray(t.foreground?.argv) || !t.foreground.argv.every(a => typeof a === "string") ||
        (sameRoot && t.foreground.pid !== t.pid)) return false;
    const [exe, script] = t.foreground.argv;
    const name = basename(exe ?? "");
    return (name === "node" ? basename(script ?? "").replace(/\.js$/, "") : name) === app;
  }
  const machine = machineOf(t.address);
  if (machine ? !delivery || !peerAddress.test(t.address) : !["linux", "darwin"].includes(process.platform)) return false;
  const root = psProcess(t.pid, machine);
  if (!root || (sameRoot && (root.tpgid !== t.pid || root.pgid !== t.pid))) return false;
  const fg = root.tpgid === t.pid ? root : psProcess(root.tpgid, machine);
  return fg && fg.tty === root.tty && fg.pgid === root.tpgid && fg.tpgid === root.tpgid &&
    (fg.comm === app || (app === "claude" && fg.comm === ".claude-unwrapp"));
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

// ── delivery ──
// hc accepting a send is not a read receipt. Each party writes only its own labels.
// Keep text and paths out of them. Separate keys let concurrent reports arrive in any order.
const ID = /^[a-f0-9]{20}$/;
const receiptId = () => randomBytes(10).toString("hex");
const isCurrent = (t, task, role) => isAgent(t) && t.labels?.["task.id"] === task &&
  t.labels["task.role"] === role && !t.labels["task.was"];
const isAddress = (s) => typeof s === "string" && (/^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/.test(s) || peerAddress.test(s));

// The machine prefix can change across a connection. A terminal number alone can be reused.
function incarnation(t) {
  if (!isAddress(t?.address) || !(t.created_ms > 0) || !Number.isSafeInteger(t.created_ms)) return null;
  return createHash("sha256").update(`${basename(t.address)}:${t.created_ms}`).digest("hex").slice(0, 20);
}
function received(t, id, since = t?.created_ms) {
  const value = t?.labels?.["tower.rx." + id];
  return typeof value === "string" && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) &&
    Number(value) >= since && Number(value) >= t.created_ms;
}
function mark(m, prefix, entries) {
  const keys = new Set(entries.map(([id]) => prefix + id));
  const old = Object.keys(m.labels).filter(k => k.startsWith(prefix) && ID.test(k.slice(prefix.length)) && !keys.has(k));
  const time = k => { try { return Number(JSON.parse(m.labels[k])?.at ?? m.labels[k]) || 0; } catch { return 0; } };
  const limit = prefix === "tower.rx." && m.labels["task.role"] === "lead" ? 512 : 32;
  const brief = "tower.rx." + m.labels["tower.brief"];
  const rank = k => k === brief ? Infinity : time(k);
  const remove = old.sort((a, b) => rank(b) - rank(a)).slice(limit - keys.size).filter(k => k !== brief);
  const changes = entries.map(([id, value]) => `${prefix}${id}=${JSON.stringify(value)}`);
  return hc(["label", m.address, ...changes, ...remove.map(k => k + "=")]).code === 0;
}
// This optional local check must never interfere with a receipt or a report.
function recordModel(m) {
  if (!m.labels["tower.choice"] || m.labels["tower.observed"] || !ID.test(m.labels["tower.brief"]) ||
      m.address !== m.t.address || !isCurrent(m.t, m.task, "worker")) return;
  try {
    const { client } = JSON.parse(m.labels["tower.choice"]);
    if (client !== program(m.t.status?.app) || !preferences()?.verify) return;
    const id = observedModel(m.t, client);
    if (id) spawnSync("hc", ["label", m.address, "tower.observed=" + id], { timeout: 1000, stdio: "ignore" });
  } catch {}
}

function ack(args) {
  const m = me();
  if (!isAgent(m.t) || !m.labels["task.id"] || !["lead", "worker"].includes(m.labels["task.role"]) ||
      (m.labels["task.was"] && !(args.length && predecessor(m.t, m.task))))
    fail("only a task lead or worker can acknowledge a receipt");
  const ids = [...new Set(args.length ? args : [m.labels["tower.brief"]])];
  if (ids.length > 32 || ids.some(id => !ID.test(id))) fail("ack [receipt ...] or ack without arguments for the initial worker brief", 2);
  const unread = ids.filter(id => !received(m.t, id));
  if (unread.length && !mark(m, "tower.rx.", unread.map(id => [id, Date.now()]))) fail("could not record acknowledgement");
  if (ids.includes(m.labels["tower.brief"])) recordModel(m);
  console.log(`acknowledged ${ids.join(" ")}`);
}

// A kept shell can replace an agent between get and send. hc has no --if done.
// For done only allow direct, non-kept launches whose own process is the agent.
function direct(t) {
  if (t.keep !== false || !Array.isArray(t.argv)) return false;
  let i = 0;
  if (basename(t.argv[0] ?? "") === "env") {
    i++;
    while (/^[A-Za-z_]\w*=/.test(t.argv[i])) i++;
  }
  return basename(t.argv[i] ?? "") === program(t.status.app);
}
function deliver(m, task, target, kind, message, saved = false, previous = false) {
  const id = receiptId();
  const to = incarnation(target);
  const address = target?.address;
  const role = target?.labels?.["task.role"];
  const state = stateOf(target);
  const entry = { at: Date.now(), task, to, kind, saved, turn: m.t.turn };
  const record = state => mark(m, "tower.tx.", [[id, { ...entry, state }]]);
  const keep = kind === "report" ? " Keep the result and give its location in your final answer." : "";
  const stop = why => fail(`${id} unsent. ${why}.${keep}`);
  if (!to || target.labels["task.ask"] || !["working", "idle", "done"].includes(state) ||
      (state === "done" && !direct(target))) {
    if (!record("unsent")) stop("No receipt recorded");
    stop("No verified, available recipient");
  }
  // An interruption after this point must leave an unknown outcome, never an invitation to replay.
  if (!record("unknown")) stop("No receipt recorded");
  const sender = get(m.address);
  const scope = ["task.id", "task.role", "task.was", "task.area", "task.project", "tower.eye", "tower.area"];
  if (!isAgent(sender) || sender.address !== m.address || sender.created_ms !== m.t.created_ms ||
      sender.pid !== m.t.pid || sender.turn !== m.t.turn || scope.some(key => sender.labels?.[key] !== m.labels[key])) {
    if (sender?.address === m.address && sender.created_ms === m.t.created_ms) record("unsent");
    stop("Sender changed before delivery");
  }
  const now = get(address);
  if (!(previous ? predecessor(now, task) : isCurrent(now, task, role)) || now.address !== address || incarnation(now) !== to ||
      now.pid !== target.pid || now.turn !== target.turn || now.parent !== target.parent || now.labels["task.ask"] ||
      now.labels["task.area"] !== target.labels["task.area"] || now.labels["task.project"] !== target.labels["task.project"] ||
      stateOf(now) !== state || (state === "done" && !direct(now)) || !foregroundAgent(now, true)) {
    record("unsent");
    stop("Recipient changed or foreground agent unverifiable");
  }
  const guard = state === "done" ? [] : ["--if", state];
  const refresh = !previous && pending(now) ? `\n[${reminder}]` : "";
  const body = message + `\n\n[Tower receipt. On reading run ${SELF} ack ${id}]` + refresh;
  const sent = spawnSync("hc", ["send", ...guard, "--", address, body],
    { encoding: "utf8", timeout: 95000, killSignal: "SIGKILL" });
  if (sent.status !== 0) {
    let kind;
    try { kind = JSON.parse(sent.stderr).error.kind; } catch {}
    if (kind === "blocked" || kind === "status_mismatch") {
      record("unsent");
      stop("hc refused before paste");
    }
    fail(`${id} delivery unknown. Check before any retry.${keep}`);
  }
  const tracked = record("submitted");
  console.log(`${id} submitted to ${address}. Read unconfirmed.${tracked ? "" : " Receipt update failed. Do not resend."}`);
}

function report(args) {
  const file = args[0] === "--result" ? args.splice(0, 2)[1] : null;
  if (args.length !== 1 || !args[0].trim()) fail('report [--result <file>] "<one plain sentence>"', 2);
  if (file !== null) {
    try {
      if (!file || safeLine(resolve(file)) !== resolve(file) || !statSync(file).isFile()) throw new Error();
      accessSync(file, constants.R_OK);
    } catch { fail("report --result needs a readable local result file", 2); }
  }
  const m = me();
  const task = m.labels["task.id"];
  if (!task || !isCurrent(m.t, task, "worker")) fail("only a current worker can report");
  recordModel(m);
  const p = m.t.parent;
  let target = isAddress(p) && p !== m.address ? get(p) : null;
  if (target?.address !== p || !(isCurrent(target, task, "worker") || isCurrent(target, task, "lead"))) {
    const leads = ls(`task.id=${task}`, "task.role=lead").filter(isAgent);
    const address = leads.length === 1 && leads[0].address;
    const t = isAddress(address) && address !== m.address && get(address);
    target = t && t.address === address && isCurrent(t, task, "lead") ? t : null;
  }
  deliver(m, task, target, "report", args[0].trim() + (file ? " " + resolve(file) : ""), Boolean(file));
}

function send(args) {
  const [task, address, words] = args;
  if (args.length !== 3 || !/^[\w.-]+$/.test(task) || !isAddress(address) || !words.trim())
    fail('send <task-id> <full-address> "<words>"', 2);
  const m = me();
  if (!isAgent(m.t) || m.address === address || m.labels["task.was"]) fail("no current sender");
  const t = get(address);
  if (m.labels["tower.eye"] === "1") {
    const area = process.env.TOWER_AREA;
    const list = areas();
    if (!area || m.labels["tower.area"] !== area || !list?.some(a => a.id === area) ||
        !isCurrent(t, task, "lead") || areaOf(list, machineOf(address), t.labels["task.area"]) !== area)
      fail("no current lead verified in this Eye's area");
    const leads = ls(`task.id=${task}`, "task.role=lead").filter(isAgent);
    if (leads.length !== 1 || leads[0].address !== address) fail("no unique visible lead");
  } else if (!isCurrent(t, task, "worker") || !(isCurrent(m.t, task, "lead") ||
      (isCurrent(m.t, task, "worker") && t.parent === m.address))) {
    fail("send only to your task's worker or your own child");
  }
  if (t.address !== address) fail("recipient address mismatch");
  deliver(m, task, t, "message", words);
}

// ── handover ──
// A replacement stays on the task's machine. Never address a predecessor by name or by
// the old task id alone. An outgoing lead may only pass the handoff or a report onward.
const predecessor = (t, task) => isAgent(t) && t.labels?.["task.id"] === task &&
  t.labels["task.role"] === "worker" && t.labels["task.was"] === "lead";
function soleLead(task, address) {
  const leads = ls(`task.id=${task}`, "task.role=lead").filter(isAgent);
  return leads.length === 1 && leads[0].address === address;
}
function relay(args) {
  const [address, words] = args;
  const m = me();
  if (args.length !== 2 || !isAddress(address) || machineOf(address) || !words.trim())
    fail('relay <successor> "<words>"', 2);
  if (!m.task || !predecessor(m.t, m.task) || !soleLead(m.task, address)) fail("No verified handover to this lead.");
  const t = get(address);
  if (!isCurrent(t, m.task, "lead") || t.address !== address) fail("The successor changed.");
  deliver(m, m.task, t, "message", words);
}
const handoverWords = (me) => `A new lead, ${me}, leads this task now. Save a chain link with where the task stands, what waits on the person, which workers run and what each was asked. Use ${SELF} relay ${me} "<chain, branch and open question, if any>". Clear your task.ask and stop leading permanently. Start nothing. Use the same relay to pass on incoming worker reports unchanged. Direct other inquiries to ${me}.`;
async function handover(args) {
  const { opts, rest } = parse(args, ["--timeout"]);
  if (rest.length > 1 || (rest.length && (!isAddress(rest[0]) || machineOf(rest[0]))))
    fail("handover [<local address>] [--timeout <s>]", 2);
  const limit = seconds(opts.timeout, 100);
  const m = me();
  const task = needTask(m);
  if (!isCurrent(m.t, task, "lead") || !soleLead(task, m.address)) fail("Only the task's current lead can request a handover.");
  const fallback = `go on from the task's terminals (${SELF} tasks ${task}) and the chain named after the task id, and say so in your first report`;
  const old = rest[0]
    ?? ls(`task.id=${task}`).filter((t) => isAddress(t.address) && !machineOf(t.address) && t.address !== m.address && t.state === "live").map(withLabels)
      .filter((t) => t.labels["task.was"] === "lead").sort((a, b) => numberOf(b.address) - numberOf(a.address))[0]?.address;
  const t = old && get(old);
  if (!t || !predecessor(t, task) || t.address !== old || old === m.address) {
    console.log(`${old ? `${old} is not a verified former lead` : "no earlier lead runs"}: ${fallback}`);
    return;
  }
  if (stateOf(t) === "blocked") {
    console.log(`${old} is blocked on the person: send it nothing; ask the person (ask) to answer or end it and tell you; meanwhile ${fallback}`);
    return;
  }
  if (t.labels["task.ask"] || (stateOf(t) === "done" && !direct(t)) || !["idle", "working", "done"].includes(stateOf(t)))
    return console.log(`${old} is not safe to contact: ${fallback}`);
  deliver(m, task, t, "message", handoverWords(m.address), false, true);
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
    if (w?.reason === "message") return console.log(w.from === old
      ? `asked ${old}; a message reached you from ${old}: read it, and load the chain it names`
      : `asked ${old}; a different or unidentified message arrived. Handover unconfirmed. ${fallback}`);
    if (w?.reason === "timeout" && Date.now() < deadline) continue;
    if (w?.reason === "timeout" || !w) return console.log(`asked ${old}; no answer in ${limit} s: ${fallback}; if its answer comes later, load the chain it names`);
    if (w.reason === "exit") return console.log(`asked ${old}; it ended without answering: ${fallback}`);
    return console.log(`asked ${old}; it finished its turn (${w.status ?? "no status"}): check your messages; if none came, hc read ${old}, and else ${fallback}`);
  }
}

// ── tasks ──
// The CLI list drops labels. A single core snapshot avoids one get and one list per task.
// Never print the raw response: it includes launch arguments, working folders and other areas.
function snapshot() {
  const request = { jsonrpc: "2.0", id: 1, method: "terminal.list", params: { all: true } };
  const r = spawnSync("hc", ["connect"], { encoding: "utf8", input: JSON.stringify(request) + "\n",
    timeout: 8000, killSignal: "SIGKILL", maxBuffer: 64 << 20 });
  const bad = () => fail("Task list unavailable or incomplete. Check the core and connections before routing.");
  if (r.status !== 0) bad();
  let packet;
  try { packet = JSON.parse(r.stdout); } catch { bad(); }
  const { terminals, machines, hidden_finished: hidden } = packet?.result ?? {};
  if (packet?.id !== 1 || packet.jsonrpc !== "2.0" || packet.error || !Array.isArray(terminals) ||
      !Array.isArray(machines) || (hidden != null && hidden !== 0)) bad();
  const seen = new Set();
  for (const t of terminals) {
    if (!isAddress(t?.address) || seen.has(t.address) || !["live", "finished"].includes(t.state) ||
        !t.labels || typeof t.labels !== "object" || Array.isArray(t.labels) ||
        Object.values(t.labels).some(v => typeof v !== "string") ||
        (t.status != null && !["idle", "done", "working", "blocked", "error"].includes(t.status.state))) bad();
    seen.add(t.address);
  }
  if (machines.some(m => typeof m?.name !== "string" || typeof m.state !== "string")) bad();
  return { terminals, machines };
}

function areas() {
  if (!process.env.TOWER_CONFIG) return null;
  let cfg;
  try { cfg = JSON.parse(readFileSync(process.env.TOWER_CONFIG, "utf8")); } catch {}
  const list = cfg?.areas ?? cfg?.activities;
  if (!Array.isArray(list) || !list.length || list.some(a => !a || typeof a.id !== "string" || !a.id ||
      (a.machines != null && (!Array.isArray(a.machines) || a.machines.some(m => typeof m !== "string")))) ||
      new Set(list.map(a => a.id)).size !== list.length)
    fail("Cannot verify Tower areas. Check TOWER_CONFIG.");
  return list;
}
function areaOf(list, machine, area) {
  if (!list) return area ?? null;
  return (list.find(a => a.id === area) ?? list.find(a => machine && a.machines?.includes(machine)) ??
    list.find(a => a.default) ?? list[0]).id;
}

const safeLine = s => String(s).replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " ");
// Never echo a command, prompt or settings. Client records describe the first turn only.
function modelChoice(t) {
  const raw = t.labels?.["tower.choice"];
  if (raw) {
    try {
      const c = JSON.parse(raw);
      if (["global", "area", "project", "remote", "flag"].includes(c.source) && /^[a-z][a-z0-9-]{0,30}$/.test(c.rule) &&
          typeof c.model === "string" && /^[\w.-]{1,96}$/.test(c.model) && ["codex", "claude", "agy"].includes(c.client)) {
        const requested = ` · requested ${c.model} (${c.source} · ${c.rule})`;
        const id = t.labels["tower.observed"];
        if (t.status?.app && program(t.status.app) !== c.client) return requested + " · different client";
        if (!validModel(c.client, id)) return requested + " · unverified";
        const matches = id === c.model || (c.client === "claude" && id.startsWith("claude-" + c.model + "-"));
        return requested + ` · first turn ${id}${matches ? "" : " (different model)"}`;
      }
    } catch {}
  }
  const argv = t.argv;
  if (!Array.isArray(argv) || argv.some(a => typeof a !== "string")) return "";
  let i = 0;
  if (basename(argv[0] ?? "") === "env") {
    i++;
    while (/^[A-Za-z_]\w*=/.test(argv[i])) i++;
  }
  const exe = basename(argv[i++] ?? "");
  if (!["codex", "claude", "agy", "pi"].includes(exe)) return "";
  for (; i < argv.length && argv[i] !== "--"; i++) {
    const model = /^(?:-m|--model)$/.test(argv[i]) ? argv[i + 1] : argv[i].match(/^--model=(.+)$/)?.[1];
    if (model && /^(?:gpt-\d|o\d|claude-|gemini-|opus|sonnet|haiku|fable|mythos|neon)[\w.-]{0,64}$/i.test(model))
      return " · requested " + model;
  }
  return "";
}

function deliveryIndex(terminals, owner) {
  const targets = new Map(), byTask = new Map();
  for (const t of terminals) {
    const key = incarnation(t);
    if (key) targets.set(key, targets.has(key) ? null : t);
  }
  function add(task, at, text, pending) {
    if (!byTask.has(task)) byTask.set(task, []);
    byTask.get(task).push({ at, text, pending });
  }
  for (const t of terminals) {
    const l = t.labels;
    const brief = l["tower.brief"];
    if (l["task.role"] === "worker" && ID.test(brief)) {
      const acked = received(t, brief);
      add(l["task.id"], t.created_ms, `brief ${t.address} ${acked ? "acknowledged" : "read unconfirmed"} ${brief}`, !acked);
    }
    for (const [k, value] of Object.entries(l)) {
      if (!k.startsWith("tower.tx.")) continue;
      const id = k.slice(9);
      let tx;
      try { tx = JSON.parse(value); } catch { continue; }
      if (!ID.test(id) || !Number.isSafeInteger(tx?.at) || !["report", "message"].includes(tx.kind) ||
          !["submitted", "unsent", "unknown"].includes(tx.state) || typeof tx.task !== "string") continue;
      const u = targets.get(tx.to);
      const target = u?.labels["task.id"] === tx.task ? u : null;
      if (l["task.id"] !== tx.task && !(l["tower.eye"] === "1" && target &&
          l["tower.area"] && l["tower.area"] === owner(target))) continue;
      const acked = tx.state !== "unsent" && received(target, id, tx.at);
      const state = acked ? "acknowledged" : tx.state === "submitted" ? "submitted, read unconfirmed" : tx.state;
      const route = `${t.address}${target ? " → " + target.address : ""}`;
      add(tx.task, tx.at, `${tx.kind} ${route} ${state}${tx.saved === true ? ", file saved" : ""} ${id}`, !acked);
    }
  }
  return byTask;
}

function tasks(args) {
  const list = areas();
  const eye = process.env.TOWER_AREA || undefined;
  const { opts, rest } = parse(args, ["--area", "--task", "--peer"]);
  if (rest.length === 1 && !args[0].startsWith("-") && args.length === 1)
    opts[list?.some(a => a.id === rest[0]) ? "area" : "task"] = rest[0];
  else if (rest.length || Object.keys(opts).length * 2 !== args.length)
    fail("tasks [--area ID] [--task ID] [--peer machine/tN]", 2);
  if (opts.peer != null && (!opts.task || !peerAddress.test(opts.peer) || opts.area || eye))
    fail("--peer needs your own --task and an exact remote worker address", 2);
  const area = opts.area ?? eye;
  if ((eye && area !== eye) || (area != null && !list?.some(a => a.id === area)) ||
      (opts.task != null && !/^[\w.-]+$/.test(opts.task))) fail("Unknown or out-of-scope Tower area or task", 2);
  const { terminals, machines } = snapshot();
  const self = terminals.find(t => t.address === process.env.HC_TERMINAL_ID);
  if (self?.labels["tower.eye"] === "1" && (!eye || self.labels["tower.area"] !== eye))
    fail("Cannot verify this Eye's area. Check TOWER_AREA.");
  // Give an already-running Eye its updated routing instruction on its usual
  // read. No input to a kept terminal, restart, label writes or extra hc calls.
  if (eye && self?.labels["tower.eye"] === "1" && needsGuides(self, guides()))
    console.error("Eye guide updated. " + reminder);
  else if (!eye && guideRole(self) && needsGuides(self, guides())) console.error(reminder);
  if (opts.peer) {
    if (!isCurrent(self, opts.task, "lead") || terminals.some(t => t !== self && isCurrent(t, opts.task, "lead")))
      fail("Only the current lead can include an incoming peer.");
    const listed = terminals.find(t => t.address === opts.peer);
    const t = listed ?? get(opts.peer);
    if (!isCurrent(t, opts.task, "worker") || t.address !== opts.peer || !incarnation(t) ||
        !["working", "done", "blocked", "idle", "error"].includes(t.status?.state) ||
        (t.labels["task.area"] && t.labels["task.area"] !== self.labels["task.area"]) ||
        (t.labels["task.project"] && t.labels["task.project"] !== self.labels["task.project"])) {
      if (listed && listed.labels["task.id"] === opts.task) fail("Cannot verify this worker in your task.");
      console.log("Partial view. Requested worker unavailable or unverified. Check the connection.");
    } else if (!listed) terminals.push(t);
  }
  const owner = t => areaOf(list, machineOf(t.address), t.labels["task.area"]);
  const groups = new Map(), rows = [];
  const deliveries = deliveryIndex(terminals, owner);
  for (const t of terminals) {
    const id = t.labels["task.id"];
    if (!id || (opts.task && opts.task !== id)) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(t);
  }
  const expected = list?.filter(a => !area || a.id === area).flatMap(a => a.machines ?? []).filter(Boolean) ?? [];
  const offline = new Set(expected.filter(m => !machines.some(x => x.name === m && x.state === "connected")));
  const remote = machines.filter(m => !area || areaOf(list, m.name) === area);
  for (const m of remote) if (m.state !== "connected") offline.add(m.name);
  if (offline.size) console.log(`Partial view. Unavailable: ${[...offline].map(safeLine).join(", ")}`);
  // A connected peer can miss hc's own reply deadline and silently drop out of a list.
  const seen = new Set(terminals.map(t => machineOf(t.address)));
  const empty = remote.filter(m => m.state === "connected" && !seen.has(m.name));
  if (empty.length) console.log(`Partial view. Empty or missing reply from: ${empty.map(m => safeLine(m.name)).join(", ")}`);
  if (remote.length || expected.length) console.log("Remote listings are best effort. A missing row does not prove a task ended.");
  let uncertain = false;
  for (const [id, all] of groups) {
    const leaders = all.filter(t => t.labels["task.role"] === "lead" && !t.labels["task.was"]);
    const live = leaders.filter(t => t.state === "live");
    if (area && leaders.length && leaders.every(t => owner(t) !== area)) continue;
    // Workers may run on another machine. An explicit conflicting area is different.
    const conflict = area && all.some(t => t.labels["task.area"] && owner(t) !== area);
    if (live.length > 1 || conflict || (area && (!leaders.length || leaders.some(t => owner(t) !== area)))) {
      uncertain = true;
      continue;
    }
    const lead = live[0] ?? leaders.sort((a,b) => b.created_ms - a.created_ms)[0];
    const events = (deliveries.get(id) ?? []).sort((a,b) => b.at - a.at);
    if (opts.task) {
      for (const t of all.sort((a,b) => numberOf(a.address) - numberOf(b.address))) {
        const l = t.labels;
        const role = l["task.was"] === "lead" ? "earlier lead" : l["task.role"] ?? "member";
        const state = t.state === "live" ? stateOf(t) ?? "no agent" : "ended";
        const app = t.status?.app;
        const agent = ["codex", "claude", "pi", "agy"].includes(program(app)) ? " · " + app : "";
        console.log(safeLine(`${t.address}${t.name ? " (" + t.name + ")" : ""} · ${role} · ${state}${agent}${modelChoice(t)}${l["task.ask"] ? " · asks: " + l["task.ask"] : ""}`));
      }
      for (const e of events) console.log(safeLine(e.text));
      return;
    }
    const active = all.filter(t => t.state === "live");
    if (!active.length) continue;
    const workers = active.filter(t => t.labels["task.role"] === "worker" && !t.labels["task.was"]);
    if (!live.length && !workers.length) continue;
    const blocked = active.filter(t => stuck(stateOf(t))).map(t => t.address);
    const working = active.filter(t => stateOf(t) === "working").length;
    const l = lead?.labels ?? {};
    const ask = l["task.ask"];
    const group = !live.length || ask || blocked.length ? "Needs you" : working ? "Working" : stateOf(lead) === "done" ? "Done" : "Idle";
    const bits = [`${id} · ${l["task.title"] || "New task"}`];
    if (!live.length) {
      bits.push(lead ? "its lead has ended" : "no lead visible",
        `${workers.length} workers live, ${working} working: ${workers.map(t => t.address).join(" ")}`);
    } else {
      bits.push(`lead ${lead.address} ${stateOf(lead) ?? "no agent"}`);
      if (ask) bits.push(`asks: ${ask}`);
      if (active.length > 1) bits.push(`${active.length - 1} more, ${working - (stateOf(lead) === "working" ? 1 : 0)} working`);
    }
    if (blocked.length) bits.push(`blocked: ${blocked.join(" ")}`);
    if (l["task.project"]) bits.push("project " + l["task.project"]);
    if (live.length && pending(lead)) bits.push("guides pending");
    if (!area && l["task.area"]) bits.push("area " + l["task.area"]);
    if (events.length) {
      const pending = events.filter(e => e.pending);
      bits.push(events[0].text);
      if (pending.length && !events[0].pending) bits.push(pending[0].text);
      if (pending.length > 1) bits.push(`${pending.length} unconfirmed or unsent`);
    }
    rows.push({ group, text: safeLine(bits.join(" · ")) });
  }
  if (uncertain) console.log("Partial view. Some tasks have no unambiguous owner. Check connections before routing.");
  if (!rows.length) return console.log(opts.task ? "No such task visible here." : "No tasks visible here.");
  for (const g of ["Needs you", "Working", "Done", "Idle"]) {
    const lines = rows.filter(r => r.group === g).map(r => "  " + r.text);
    if (lines.length) console.log([g, ...lines].join("\n"));
  }
}

const [cmd, ...args] = process.argv.slice(2);
const run = { sync, ask, title, workers: showWorkers, spawn: spawnWorker, review, wait, finding, send, ack, report, handover, relay, tasks }[cmd];
if (!run) {
  console.log(USAGE);
  process.exit(cmd && cmd !== "help" ? 2 : 0);
}
try { await run(args); }
catch (e) { fail(e.message, 2); }
endChildren();
// Keep failure diagnostics (including the receipt ID at column one) intact.
if (refreshAfter) {
  try { if (needsGuides(refreshAfter, guides())) console.error(reminder); }
  catch { console.error("Could not check the installed Tower guides."); }
}
