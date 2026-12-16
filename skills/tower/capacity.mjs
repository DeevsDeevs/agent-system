// Private state on the launching machine. No prompts, addresses, tokens or history scans.
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const folder = () => join(homedir(), ".config", "agent-system");
const local = (st) => st.uid === process.getuid() && !(st.mode & 0o022);
const plain = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const digest = (value) => createHash("sha256").update(value).digest("hex").slice(0, 20);
function checkedDir() {
  const d = lstatSync(folder());
  if (!local(d) || !d.isDirectory()) throw Error("Check the private worker folder.");
  return folder();
}
export function readPrivate(name) {
  try {
    const file = join(folder(), name);
    const st = lstatSync(file, { throwIfNoEntry: false });
    if (!st) return;
    checkedDir();
    if (!local(st) || !st.isFile() || st.size > 65536) throw Error();
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw Error(`Check the private ${name} file and its folder.`);
  }
}

export function savePrivate(name, data) {
  const bytes = JSON.stringify(data, null, name === "tower-workers.json" ? 2 : 0) + "\n";
  if (Buffer.byteLength(bytes) > 65536) throw Error(`Private ${name} is too large.`);
  const path = join(checkedDir(), name);
  const tmp = path + "." + randomBytes(8).toString("hex");
  try {
    writeFileSync(tmp, bytes, { flag: "wx", mode: 0o600 });
    renameSync(tmp, path);
  } catch {
    try {
      unlinkSync(tmp);
    } catch {}
    throw Error(`Cannot save private ${name}.`);
  }
}

// Only hold the lock for local read/modify/write, never for a client probe or worker.
export function updatePrivate(name, change) {
  const lock = join(checkedDir(), name + ".lock");
  const until = Date.now() + 1000;
  for (;;) {
    try {
      writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
      break;
    } catch (e) {
      if (e.code !== "EEXIST" || Date.now() >= until) throw Error(`Check the private ${name}.lock and its owner.`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try {
    const next = change(readPrivate(name));
    savePrivate(name, next);
    return next;
  } finally {
    unlinkSync(lock);
  }
}

const fileFor = (on) => (on ? `tower-capacity-${digest(on)}.json` : "tower-capacity.json");
const day = 86400000;
function recent(data, now) {
  if (data === undefined) return { caps: {}, days: {} };
  const bad = () => {
    throw Error("Invalid private worker capacity. Check the file before choosing.");
  };
  if (!plain(data) || !plain(data.caps) || !plain(data.days)) bad();
  for (const [k, v] of Object.entries(data.caps)) {
    if (
      !/^(agy|claude|codex)(:[a-f0-9]{20})?$/.test(k) ||
      !Number.isSafeInteger(v) ||
      v < 1 ||
      v > 8640000000000000
    )
      bad();
    if (v <= now) delete data.caps[k];
  }
  const today = Math.floor(now / day);
  for (const [k, counts] of Object.entries(data.days)) {
    if (!/^\d{1,8}$/.test(k) || !plain(counts)) bad();
    if (+k < today - 13) delete data.days[k];
    else if (
      +k > today ||
      Object.entries(counts).some(
        ([p, n]) => !(/^[a-z][a-z0-9-]{0,30}$/.test(p) && Number.isSafeInteger(n) && n >= 0)
      )
    )
      bad();
  }
  return data;
}

const modelKey = ({ client, model }) => client + ":" + digest(model);
export function capacity(on) {
  const { caps, days } = recent(readPrivate(fileFor(on)), Date.now());
  function blocked(p) {
    const account = caps[p.client] ?? 0,
      model = caps[modelKey(p)] ?? 0;
    if (account || model)
      return {
        scope: account >= model ? "account" : "model",
        until: new Date(Math.max(account, model)).toISOString(),
      };
  }
  const starts = (profile) =>
    Object.values(days).reduce((sum, d) => sum + (Object.hasOwn(d, profile) ? d[profile] : 0), 0);
  return { blocked, starts };
}

export function countStart(on, profile) {
  updatePrivate(fileFor(on), (data) => {
    const now = Date.now(),
      state = recent(data, now);
    const bucket = (state.days[Math.floor(now / day)] ??= {});
    bucket[profile] = (Object.hasOwn(bucket, profile) ? bucket[profile] : 0) + 1;
    return state;
  });
}

// A known reset wins over the default. Clearing one scope leaves the other intact.
export function setCap(on, p, { clear, modelOnly, until, automatic = false, dry = false } = {}) {
  const key = modelOnly ? modelKey(p) : p.client;
  const now = Date.now();
  const expires = until === undefined ? now + 1800000 : Date.parse(until);
  if (
    until !== undefined &&
    (clear ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(until) ||
      !Number.isSafeInteger(expires) ||
      expires <= now)
  )
    throw Error("Give --until a future ISO timestamp with time zone.");
  let result;
  const change = (data) => {
    const state = recent(data, now);
    if (clear) delete state.caps[key];
    else if (!automatic || !state.caps[key]) state.caps[key] = expires;
    result = {
      client: p.client,
      scope: modelOnly ? "model" : "account",
      until: clear ? null : new Date(state.caps[key]).toISOString(),
    };
    return state;
  };
  if (dry) change(readPrivate(fileFor(on)));
  else updatePrivate(fileFor(on), change);
  return result;
}
