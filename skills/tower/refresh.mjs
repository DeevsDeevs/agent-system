// Read the current terminal only. A hook must never start a core, send input or answer a prompt.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, isAbsolute } from "node:path";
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
    const st = lstatSync(url);
    if (!st.isFile() || !st.size || st.size > 128 * 1024) throw Error("Incomplete Tower guides");
    updated = Math.max(updated, st.ctimeMs);
    text[file] = readFileSync(url, "utf8");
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

// Use the socket hc gave this terminal, even in a different session or workspace.
// No CLI fallback: hc get can start a core when the original has gone away.
async function self() {
  const { HC_TERMINAL_ID: terminal, HC_TERMINAL_SOCKET: path } = process.env;
  if (!/^t[1-9][0-9bcdfghjkmnpqrstvwxyz]*$/.test(terminal) || !path || !isAbsolute(path)) return;
  const dir = lstatSync(dirname(path)), socket = lstatSync(path);
  if (!dir.isDirectory() || !socket.isSocket() || dir.mode & 0o077 ||
      dir.uid !== process.getuid() || socket.uid !== dir.uid) return;
  const stream = createConnection({ path });
  const timer = setTimeout(() => stream.destroy(), 1000);
  try {
    stream.setEncoding("utf8");
    stream.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "terminal.get", params: { terminal } }) + "\n");
    let line = "";
    for await (const chunk of stream) {
      line += chunk;
      if (line.length > 4 * 1024 * 1024) return;
      if (!line.includes("\n")) continue;
      const r = JSON.parse(line);
      if (r.id === 1 && r.jsonrpc === "2.0" && !r.error && r.result?.address === terminal) return r.result;
      return;
    }
  } finally {
    clearTimeout(timer);
    stream.destroy();
  }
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
