// Read the current terminal only. A hook must never start a core, send input or answer a prompt.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, isAbsolute, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const pending = t => /^pending:[a-f0-9]{12}$/.test(t?.labels?.["tower.guides"]);
export const reminder = "Tower guides changed. Before coordinating, run node ~/.agents/skills/tower/tower.mjs sync and follow the current role and specialty guides. Keep existing decisions and open questions.";

export function guideRole(t) {
  const l = t?.labels;
  if (t?.state !== "live" || !t.status?.app || !l || l["task.was"]) return;
  if (l["tower.eye"] === "1") return l["tower.area"] && !l["task.role"] ? "eye" : undefined;
  if (l["task.id"] && ["lead", "worker"].includes(l["task.role"])) return l["task.role"];
}

export function guides() {
  const hash = createHash("sha256");
  let updated = 0;
  const text = {};
  for (const file of ["SKILL.md", "lead.md", "eye.md", "workers.md"]) {
    const url = new URL(file, import.meta.url);
    const path = realpathSync(url);
    const dir = dirname(fileURLToPath(import.meta.url));
    if (!path.startsWith(dir + sep) && !path.endsWith(sep + join("skills", "tower", file)))
      throw Error("Check the linked Tower guide");
    const st = lstatSync(path);
    if (!st.isFile() || !st.size || st.size > 128 * 1024) throw Error("Incomplete Tower guides");
    updated = Math.max(updated, st.ctimeMs);
    text[file] = readFileSync(path, "utf8");
    hash.update(file).update("\0").update(text[file]).update("\0");
  }
  return { text, updated, id: hash.digest("hex").slice(0, 12) };
}

export function needsGuides(t, { id, updated }) {
  const seen = t.labels?.["tower.guides"];
  if (pending(t)) return true;
  if (/^served:[a-f0-9]{12}$/.test(seen)) return seen !== "served:" + id;
  return Number.isSafeInteger(t.created_ms) && t.created_ms > 0 && t.created_ms < updated;
}

// Pin all reads and the optional label write to the terminal's own socket.
// No CLI fallback: hc get can start a core when the original has gone away.
async function session(use) {
  const { HC_TERMINAL_ID: terminal, HC_TERMINAL_SOCKET: path } = process.env;
  const lost = () => Error("No verified connection to this terminal. Check the original session before retrying.");
  if (!/^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/.test(terminal) || !path || !isAbsolute(path)) throw lost();
  const dir = lstatSync(dirname(path), { throwIfNoEntry: false });
  const socket = lstatSync(path, { throwIfNoEntry: false });
  if (!dir?.isDirectory() || !socket?.isSocket() || dir.mode & 0o077 ||
      dir.uid !== process.getuid() || socket.uid !== dir.uid) throw lost();
  const stream = createConnection({ path }).setEncoding("utf8");
  const timer = setTimeout(() => stream.destroy(), 1200);
  const input = stream[Symbol.asyncIterator]();
  let seq = 0;
  async function call(value) {
    if (stream.destroyed) throw lost();
    const method = value ? "terminal.label" : "terminal.get";
    const params = value ? { terminal, labels: { "tower.guides": value } } : { terminal };
    stream.write(JSON.stringify({ jsonrpc: "2.0", id: ++seq, method, params }) + "\n");
    let line = "";
    while (!line.includes("\n")) {
      const part = await input.next();
      if (part.done || (line += part.value).length > 4 * 1024 * 1024) throw lost();
    }
    const r = JSON.parse(line);
    if (r.id !== seq || r.jsonrpc !== "2.0" || r.error || r.result?.address !== terminal) throw lost();
    return r.result;
  }
  try {
    return await use((value) => call(value).catch(() => { throw lost(); }));
  } finally {
    clearTimeout(timer);
    stream.destroy();
  }
}

const self = () => session(get => get());

export async function sync(args) {
  if (args.length) throw Error("Run tower sync without arguments inside your own Tower terminal.");
  await session(async call => {
    const t = await call();
    const role = guideRole(t);
    if (!role || !Number.isSafeInteger(t.created_ms) || t.created_ms <= 0 ||
        !Number.isSafeInteger(t.pid) || t.pid <= 0) throw Error("No current Tower role here.");
    const { text, id } = guides();
    const label = t.labels["tower.guides"];
    if (label && label !== "pending:" + id && !/^served:[0-9a-f]{12}$/.test(label)) {
      const wanted = pending(t) ? label.slice(8) : "unknown";
      throw Error("Tower guides requested " + wanted + ", installed " + id + ". Check the installation. Mark unchanged.");
    }
    const content = [text["SKILL.md"], text[role + ".md"]].filter(Boolean).join("\n");
    await new Promise((resolve, reject) => process.stdout.write(
      "Tower guides " + id + " · " + role + "\n" + content + "\n", err => err ? reject(err) : resolve()));
    // Supplied to the caller, not proof the agent understood or acted on it.
    const same = now => guideRole(now) === role && now.created_ms === t.created_ms && now.pid === t.pid &&
      now.turn === t.turn && now.status.app === t.status.app &&
      ["task.id", "task.area", "task.project", "tower.area"].every(k => now.labels[k] === t.labels[k]);
    const now = await call();
    if (!same(now) || now.labels["tower.guides"] !== label || guides().id !== id)
      throw Error("Session or guides changed. Version not recorded.");
    const served = "served:" + id;
    if (label === served) return;
    const updated = await call(served);
    if (!same(updated) || updated.labels["tower.guides"] !== served)
      throw Error("Guides supplied. Could not confirm the label. Check before retrying.");
  });
}

async function prompt(client) {
  // Native PreInvocation also runs between tool calls. Only the first needs a reminder.
  if (client === "agy" && JSON.parse(readFileSync(0, "utf8")).invocationNum !== 0) return;
  const t = await self();
  const app = { "claude-code": "claude", antigravity: "agy" }[t?.status?.app] ?? t?.status?.app;
  if (!guideRole(t) || app !== client || !needsGuides(t, guides())) return;
  if (client === "agy") return { injectSteps: [{ systemMessage: { systemMessage: reminder } }] };
  return { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: reminder } };
}

async function main(args) {
  if (args.length === 1 && args[0] === "version") return console.log(guides().id);
  if (args.length === 1 && args[0] === "worker") {
    // Managed launches (including explicit overrides and inheritance) carry an initial receipt.
    // This catches obsolete launch instructions. Labels are not an authentication boundary.
    const t = await self().catch(() => undefined);
    const l = t?.labels;
    if (t?.state === "live" && l?.["task.id"] && l["task.role"] === "worker" && !l["task.was"] &&
        !l["tower.eye"] && /^[a-f0-9]{20}$/.test(l["tower.brief"])) return;
    console.error("Unverified Tower worker. Check the original launch and refresh the lead with tower sync.");
    process.exitCode = 1;
    return;
  }
  if (args.length === 2 && args[0] === "prompt" && ["claude", "codex", "agy"].includes(args[1])) {
    const hint = await prompt(args[1]).catch(() => undefined);
    if (hint || args[1] === "agy") console.log(JSON.stringify(hint ?? {}));
    return;
  }
  process.exitCode = 2;
}

if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)))
  await main(process.argv.slice(2));
