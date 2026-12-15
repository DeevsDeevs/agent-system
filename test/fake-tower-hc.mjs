#!/usr/bin/env node
// A stand-in for `hc` in the tower command's tests. $FAKE holds the world as files:
// terms.json: [{address, state, status, name, parent, cwd, labels}] (status as hc get shows it:
// {app, state, msg} or null); wait-<address>.json: what `hc wait <address>` prints (default: stopped;
// an array: one per call, the last repeated; "sleep": never answers);
// calls.log: every call, one JSON line each. A missing terms.json is a core that is down.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.FAKE;
const argv = process.argv.slice(2);
appendFileSync(join(dir, "calls.log"), `${JSON.stringify(argv)}\n`);
const file = join(dir, "terms.json");
if (!existsSync(file)) {
  process.stderr.write("core down\n");
  process.exit(1);
}
const terms = JSON.parse(readFileSync(file, "utf8"));
const out = (v) => process.stdout.write(`${JSON.stringify(v)}\n`);
const flags = (name) => argv.flatMap((a, i) => (a === name ? [argv[i + 1]] : []));
const [cmd] = argv;

if (cmd === "connect") {
  const request = JSON.parse(readFileSync(0, "utf8"));
  if (request.method !== "terminal.list" || !request.params.all) process.exit(1);
  const result = { terminals: terms.filter(t => !t.unlisted), machines: JSON.parse(process.env.FAKE_MACHINES || "[]") };
  if (process.env.FAKE_PACKET) process.stdout.write(process.env.FAKE_PACKET);
  else out({ id: request.id, jsonrpc: "2.0", result });
} else if (cmd === "get") {
  const t = terms.find((x) => x.address === argv[1]);
  if (!t) {
    process.stderr.write(`no terminal "${argv[1]}"\n`);
    process.exit(4);
  }
  // A peer can answer get without appearing in ls, then disconnect or change during wait.
  if (t.afterWait !== undefined && readFileSync(join(dir, "calls.log"), "utf8").includes('["wait",')) t.atGet = t.afterWait;
  if (t.atGet === null) process.exit(4);
  if (t.atGet === "malformed") { process.stdout.write("{"); process.exit(0); }
  if (t.atGet === "sleep") await new Promise((resolve) => setTimeout(resolve, 2000));
  // statuses: one status per get of it, the last repeated (a worker that changes while looked at).
  if (t.statuses) {
    const seen = readFileSync(join(dir, "calls.log"), "utf8").split("\n").filter((l) => l === JSON.stringify(argv)).length;
    t.status = t.statuses[Math.min(seen, t.statuses.length) - 1];
  }
  if (t.afterLabel && readFileSync(join(dir, "calls.log"), "utf8").includes('["label",')) Object.assign(t, t.afterLabel);
  out({ ...t, ...t.atGet });
} else if (cmd === "ls") {
  if (argv.includes(process.env.FAKE_LS_FAIL)) process.exit(1);
  // A different worker can block or exit while the lead waits for the first.
  const after = process.env.FAKE_LS_AFTER && readFileSync(join(dir, "calls.log"), "utf8").includes('["wait",');
  const rows = after ? JSON.parse(process.env.FAKE_LS_AFTER) : terms;
  const want = flags("--label").map((l) => l.split("="));
  const all = argv.includes("--all");
  const live = rows.filter((t) => !t.unlisted && (all || t.state === "live") && want.every(([k, v]) => (t.labels ?? {})[k] === v));
  // hc ls carries no labels, and its status is a word.
  out({ terminals: live.map((t) => ({ address: t.address, name: t.name, state: t.state, status: t.status?.state ?? null, turn: t.turn ?? 0 })) });
} else if (cmd === "wait") {
  const w = join(dir, `wait-${argv[1].replace("/", "_")}.json`);
  const said = existsSync(w) ? JSON.parse(readFileSync(w, "utf8")) : { ended: true, reason: "status", status: "done", terminal: argv[1] };
  const seen = readFileSync(join(dir, "calls.log"), "utf8").split("\n").filter((l) => l.startsWith(`["wait","${argv[1]}"`)).length;
  const one = Array.isArray(said) ? said[Math.min(seen, said.length) - 1] : said;
  if (one === "failed") process.exit(4);
  if (one === "sleep") {
    // A wait that never answers: its pid, so a test can see it ended with the command.
    writeFileSync(join(dir, `pid-${process.pid}`), "");
    setInterval(() => {}, 1000);
  } else out(one);
} else if (cmd === "run") {
  const on = flags("--on")[0];
  const count = readFileSync(join(dir, "calls.log"), "utf8").split("\n").filter(l => l.startsWith('["run",')).length;
  const result = JSON.parse(process.env.FAKE_RUN_RESULTS || '["t50"]')[count - 1];
  if (result === null) process.exit(1);
  out({ address: on ? `${on}/${result}` : result, name: flags("--name")[0], state: "live" });
} else if (cmd === "exec" && process.env.FAKE_REMOTE_PS && argv[6] === "/bin/ps") {
  const match = JSON.parse(process.env.FAKE_REMOTE_PS)[argv[2] + "/" + argv[8]];
  if (!match) process.exit(1);
  process.stdout.write(match + "\n");
} else if (cmd === "send" && argv[1] === "--if") {
  if (process.env.FAKE_REFUSED) {
    process.stderr.write(JSON.stringify({ error: { kind: process.env.FAKE_REFUSED } }));
    process.exit(1);
  }
  const t = terms.find((x) => x.address === argv[4]);
  if (argv[3] !== "--" || (t?.atSend ?? t?.status?.state) !== argv[2]) {
    process.stderr.write("status mismatch\n");
    process.exit(1);
  }
  out({ ok: true });
} else if (cmd === "label") {
  if (process.env.FAKE_LABEL_FAIL) process.exit(1);
  const t = terms.find(x => x.address === argv[1]);
  if (!t) process.exit(1);
  for (const arg of argv.slice(2)) {
    const eq = arg.indexOf("=");
    const key = arg.slice(0, eq);
    if (arg.endsWith("=") && eq === arg.length - 1) delete t.labels[key];
    else t.labels[key] = arg.slice(eq + 1);
  }
  writeFileSync(file, JSON.stringify(terms));
  out({ ok: true });
} else if (cmd === "send") out({ ok: true });
else if (cmd === "read") process.stdout.write(`screen of ${argv[1]}\n`);
else process.exit(64);
