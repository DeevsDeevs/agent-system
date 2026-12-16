// Optional, worker-side only. Match the first turn to this launch before using any model ID.
// Missing client metadata, changed formats and ambiguous files leave it unverified.
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readSync,
  readdirSync,
  readlinkSync,
  realpathSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const patterns = {
  codex: /^(?:gpt-\d|o\d)[\w.-]{0,88}$/,
  claude: /^claude-[a-z][\w.-]{0,88}$/,
  agy: /^(?:gemini-|claude-)[\w.-]{1,88}$/,
};
export function validModel(client, id) {
  return typeof id === "string" && Object.hasOwn(patterns, client) && patterns[client].test(id);
}

function readStart(path, limit = 2 ** 21) {
  if (realpathSync(path) !== path) throw Error();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid()) throw Error();
    const buf = Buffer.alloc(Math.min(limit, st.size));
    const count = readSync(fd, buf, 0, buf.length, 0);
    return buf.toString("utf8", 0, count);
  } finally {
    closeSync(fd);
  }
}

function codexFile(id, time) {
  if (!uuid.test(id)) return;
  const root = join(homedir(), ".codex", "sessions");
  const days = new Set([time, time + 600000].map((ms) => new Date(ms).toISOString().slice(0, 10)));
  const files = [];
  for (const date of days) {
    const dir = join(root, ...date.split("-"));
    try {
      for (const name of readdirSync(dir))
        if (name.startsWith("rollout-") && name.endsWith("-" + id + ".jsonl")) files.push(join(dir, name));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  if (files.length === 1) return files[0];
}

function agySession(root, pid) {
  let paths;
  if (process.platform === "linux") {
    const base = "/proc/" + pid + "/fd";
    paths = readdirSync(base).flatMap((name) => {
      try {
        return [readlinkSync(join(base, name))];
      } catch {
        return [];
      }
    });
  } else if (process.platform === "darwin") {
    const r = spawnSync("/usr/sbin/lsof", ["-nP", "-Fn", "-p", String(pid)], {
      encoding: "utf8",
      timeout: 1000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (r.status !== 0) return;
    paths = r.stdout
      .split("\n")
      .filter((l) => l.startsWith("n/"))
      .map((l) => l.slice(1));
  } else return;
  const locks = new Set(paths.filter((p) => dirname(p) === join(root, "presence") && p.endsWith(".lock")));
  if (locks.size === 1) return basename([...locks][0], ".lock");
}

function* rows(file) {
  for (const line of readStart(file).split("\n")) if (line.trim()) yield JSON.parse(line);
}

function firstModel(t, client) {
  const prompt = t.argv?.at(-1);
  if (
    !Number.isSafeInteger(t.pid) ||
    t.pid < 1 ||
    !Number.isSafeInteger(t.created_ms) ||
    typeof prompt !== "string" ||
    !/On reading run node (?:~\/)?\.agents\/skills\/tower\/tower\.mjs ack\./.test(prompt)
  )
    return;
  const recent = (ts) => Date.parse(ts) >= t.created_ms - 2000 && Date.parse(ts) <= t.created_ms + 600000;
  if (client === "codex") {
    const id = process.env.CODEX_THREAD_ID;
    const file = codexFile(id, t.created_ms);
    if (!file) return;
    const stream = rows(file);
    const head = stream.next().value;
    if (
      head.type !== "session_meta" ||
      head.payload.id !== id ||
      head.payload.cwd !== t.cwd ||
      !recent(head.timestamp)
    )
      return;
    let context;
    for (const row of stream) {
      const p = row.payload;
      if (row.type === "turn_context") {
        if (context || p.cwd !== t.cwd) return;
        context = p;
      }
      if (!context || row.type !== "response_item" || p.type !== "message") continue;
      if (p.role === "assistant") return;
      if (p.role === "user")
        return recent(row.timestamp) && p.content.some((c) => c.text === prompt) ? context.model : undefined;
    }
  } else if (client === "claude") {
    const root = join(homedir(), ".claude");
    const s = JSON.parse(readStart(join(root, "sessions", t.pid + ".json"), 16384));
    if (s.pid !== t.pid || s.cwd !== t.cwd || !uuid.test(s.sessionId)) return;
    const file = join(root, "projects", t.cwd.replace(/[^A-Za-z0-9]/g, "-"), s.sessionId + ".jsonl");
    let matched = false;
    for (const row of rows(file)) {
      if (row.type !== "user" && row.type !== "assistant") continue;
      if (row.sessionId !== s.sessionId || row.cwd !== t.cwd || !recent(row.timestamp)) return;
      if (row.type === "assistant") return matched ? row.message.model : undefined;
      if (matched || row.message.content !== prompt) return;
      matched = true;
    }
  } else if (client === "agy") {
    const root = join(homedir(), ".gemini", "antigravity-cli");
    const id = agySession(root, t.pid);
    if (!uuid.test(id)) return;
    const stream = rows(join(root, "brain", id, ".system_generated/logs/transcript_full.jsonl"));
    const first = stream.next().value;
    if (first.type !== "USER_INPUT" || !recent(first.created_at) || !first.content.includes(prompt)) return;
    for (const row of stream) {
      if (row.type === "USER_INPUT") return;
      if (row.type === "PLANNER_RESPONSE") return row.model;
    }
  }
}

export function observedModel(t, client) {
  try {
    const value = firstModel(t, client);
    if (validModel(client, value)) return value;
  } catch {}
}
