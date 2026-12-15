#!/usr/bin/env node
// peek: a small first view of a local text log. Reads one regular file, writes nothing.
// A convenience, not a redactor: values that look like secrets are hidden by pattern only.
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { basename } from "node:path";

const USAGE = `peek <log>                      first view: size, ranked signs of trouble with context, the end
peek <log> --find "<text>"      literal, case-insensitive; matches with context
peek <log> --lines A-B          a slice by line number (at most 80 lines per call)
peek <log> --lines N -C 10      one line with context
  -C N           context lines each side (max 20)
  --fields a,b   for JSON lines, also show these fields`;

const KEEP = 256 * 1024; // bytes kept per line: bounds memory on a pathological single line
const SCAN_MAX = 256 * 1024 * 1024;
const OUT_MAX = 8000; // bytes of numbered lines, gap lines and section headings together
const LINE_MAX = 400; // bytes shown per line
const SLICE_MAX = 80, FIND_MAX = 20, TAIL = 5, AFTER_SIGN = 4, FRAMES = 2, TRACE_MAX = 200;

// Signs of trouble, ranked. 3: fatal level, crash, traceback. 2: error level, HTTP 5xx, non-zero
// exit, a named error. 1: a looser word match. All are pattern matches, not a diagnosis.
const NO_ERROR = /\b(?:0|no|zero|without)\s+(?:errors?|failures?|failed|fail)\b|\b(?:errors?|failures?|failed|fail)\s*[:=]\s*0\b/gi; // "0 errors" is not one
const FATAL = /\b(?:FATAL|PANIC|CRITICAL|EMERG|EMERGENCY|SIGSEGV|SIGKILL|SIGABRT|OOM)\b|^Traceback \(most recent call last\)/;
const FATAL_I = /^\s*(?:panic|fatal):|\blevel"?\s*[=:]\s*"?(?:fatal|critical|panic)\b|\[(?:fatal|critical|panic)\]|\bpanicked at\b|\bunhandled (?:exception|rejection|error)\b|\buncaught (?:exception|error)\b|\bsegmentation fault\b|\bout of memory\b|\bcore dumped\b|\bkilled\b/i;
const ERROR = /\b(?:ERROR|ERR|SEVERE)\b|\b[A-Z][A-Za-z0-9_.]*(?:Error|Exception)\b[:(]|\bHTTP(?:\/[\d.]+)?"? 5\d\d\b|" 5\d\d \d/;
const ERROR_I = /\blevel"?\s*[=:]\s*"?(?:error|err)\b|\[(?:error|err)\]|^\s*error(?:\[\w+\])?:|\bstatus(?:[_ ]code)?"?\s*[=:]\s*"?5\d\d\b|\bexit(?:ed)?(?: with)?(?: code| status)[ =:]+[1-9]\d*\b|\bok"?\s*[=:]\s*false\b|\bhttp"?\s*[=:]\s*"?[45]\d\d\b/i;
const WORDS = /\b(?:error|errors|fatal|panic|panicked|exception|traceback|fail|failed|failure|denied|refused|timeout|timed out|segfault|abort|aborted|unreachable)\b/i;
function textTier(raw) {
  const text = raw.slice(0, 4096).replace(NO_ERROR, "");
  if (FATAL.test(text) || FATAL_I.test(text)) return 3;
  if (ERROR.test(text) || ERROR_I.test(text)) return 2;
  return WORDS.test(text) ? 1 : 0;
}

// A field by its literal name first ("http.response.status_code" as one key), then as a path.
const own = (value, key) => value !== null && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, key);
const at = (record, path) => (own(record, path) ? record[path] : path.split(".").reduce((value, key) => (own(value, key) ? value[key] : undefined), record));
const plain = (value) => (typeof value === "string" || typeof value === "number" ? String(value) : "");
const BAD_OUTCOME = /^(?:fail|failed|failure|error|fatal|timeout|timed_out|denied|aborted|crash|crashed|panic)$/i;
const STATUS_PATHS = ["status", "status_code", "http_status", "response.status", "response.status_code", "http.response.status_code"];
const OUTCOME_PATHS = ["outcome", "result", "state", "event.outcome", "status"];
function jsonTier(record) {
  const level = plain(record.level ?? record.severity ?? record.lvl).toLowerCase();
  if (["fatal", "critical", "crit", "panic", "alert", "emergency", "emerg"].includes(level)) return 3;
  let tier = ["error", "err"].includes(level) ? 2 : 0;
  if (STATUS_PATHS.some((path) => /^5\d\d$/.test(plain(at(record, path))))) tier = 2;
  if (record.ok === false || /^[45]\d\d$/.test(plain(record.http))) tier = 2; // a call's own result: a flat ok:false or http 4xx/5xx
  if (OUTCOME_PATHS.some((path) => BAD_OUTCOME.test(plain(at(record, path))))) tier = 2;
  if (["exit_code", "exitCode", "exit_status", "exit", "failed", "failures", "errors", "error_count"].some((key) => typeof record[key] === "number" && record[key] > 0)) tier = 2;
  if (typeof record.signal === "string" && record.signal) tier = 2;
  for (const key of ["error", "err"]) if (record[key] != null && record[key] !== false && record[key] !== "" && record[key] !== 0) tier = 2;
  for (const key of ["msg", "message", "text", "event", "reason"]) if (typeof record[key] === "string") tier = Math.max(tier, textTier(record[key]));
  return tier;
}

const SHOWN = ["ts", "time", "timestamp", "@timestamp", "level", "severity", "lvl", "msg", "message", "text", "event", "error", "err", "reason", "outcome", "result", "state", "event.outcome", "event.reason", "ok", "http", "status", "status_code", "http_status", "response.status", "response.status_code", "http.response.status_code", "code", "error_code", "err_code", "errno", "error_type", "error_kind", "exit_code", "exitCode", "exit_status", "signal", "exit", "applied", "failed", "failures", "errors", "error_count", "retries", "attempt", "duration_ms", "elapsed_ms", "component", "logger", "service", "upstream"];
const WORD_ONLY = /^(?:outcome|result|state|event\.outcome)$/; // shown only when the value is one short word
const NAME_ONLY = /^(?:component|logger|service|upstream)$/; // shown only when the value is a plain name
const ON_SIGN = /^(?:service|upstream)$/; // and these only on a row that is itself a sign
const SECRET_KEY = /pass(?:word|wd|phrase)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|signature|session|cookie|auth/i;

function fail(message) {
  process.stderr.write(`peek: ${message}\n`);
  process.exit(2);
}

// --- hiding (best effort) ---------------------------------------------------------------------

const plainWord = (piece) => /^[A-Za-z]+$|^\d+$/.test(piece);
function longToken(token) {
  if (!/[A-Za-z]/.test(token) || !/\d/.test(token)) return token;
  if (token.split(/[-_]/).every(plainWord)) return token; // words and numbers: a name, not a secret
  return `[hidden ${token.length} chars]`;
}

function hide(text) {
  return text
    .replace(/-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g, "[key block hidden]")
    .replace(/\b((?:proxy-)?authorization|(?:set-)?cookie|x-[a-z-]*(?:key|token|auth|secret)[a-z-]*)(["']?\s*[:=]\s*).*/gi, "$1$2[hidden]")
    .replace(/\b((?:api[_ -]?)?(?:key|token|password|secret|credential))\s+["']?[\w./+=~-]{10,}["']?/gi, "$1 [hidden]")
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [hidden]")
    .replace(/(["']?)([\w.-]*(?:pass(?:word|wd|phrase)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|signature|session[_-]?id)[\w.-]*)\1(\s*[:=]\s*)("(?:[^"\\]|\\.)*"?|'[^']*'?|[^\s,;&}\]]+)/gi, "$2$3[hidden]")
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]*@/gi, "$1[hidden]@")
    .replace(/(?:\b[a-z][a-z0-9+.-]*:\/\/|\/)[^\s"'<>]*\?[^\s"'<>]+/gi, (url) => url.replace(/([?&;][^=&;#\s]+)=[^&;#\s]*/g, "$1=[hidden]"))
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[hidden token]")
    .replace(/\b(?:sk-|ghp_|gho_|github_pat_|xox[baprs]-|AKIA)[A-Za-z0-9_-]{8,}/g, "[hidden token]")
    .replace(/[A-Za-z0-9+/]{40,}={1,2}/g, (t) => `[hidden ${t.length} chars]`)
    .replace(/[A-Za-z0-9_-]{32,}/g, longToken)
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, s => /@\d+\.\d+\.\d+$/.test(s) ? s : "[email]")
    .replace(/\/(?:home|Users)\/[^/\s:"']+/g, "~");
}

// Terminal control out; a line redrawn with carriage returns shows its last state.
function clean(text) {
  const shown = text.replace(/\r+$/, "").split("\r").pop();
  return shown
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\|$)/g, "")
    .replace(/\x1b[PX^_][\s\S]*?(?:\x1b\\|$)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-Z\\-_]?/g, "")
    .replace(/\t/g, "  ")
    .replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "");
}

// Cut by UTF-8 bytes, never inside a character.
function cutBytes(text, max) {
  if (Buffer.byteLength(text) <= max) return text;
  let used = 0, out = "";
  for (const ch of text) {
    used += Buffer.byteLength(ch);
    if (used > max) break;
    out += ch;
  }
  return out;
}
const cut = (text, width) => (text.length > width ? `${[...text].slice(0, width).join("")}…` : text);

// Only a bounded window of a line is cleaned and hidden, so a huge line costs little. Hiding runs
// on the window before anything is cut for display, and a window edge that fell inside the line
// is dropped: a secret cut in half there would no longer match its pattern.
const WINDOW = 1200, EDGE = 64;
function windowed(raw, focus = -1, needle = "") {
  // Do not begin inside a possibly masked value. The line number still identifies a far match.
  if (focus > WINDOW) return { text: "", lost: true };
  let text = hide(clean(raw.slice(0, Math.max(focus, 0) + WINDOW)));
  if (Math.max(focus, 0) + WINDOW < raw.length) {
    const short = text.slice(0, Math.max(0, text.length - EDGE));
    text = short.replace(/\S*$/, "") || short; // back to a word boundary, when there is one
  }
  if (focus < 0) return { text };
  const found = text.toLowerCase().indexOf(needle);
  if (found < 0) return { text, lost: true }; // the match is in hidden text
  const from = found > LINE_MAX / 2 ? found - 100 : 0;
  return { text: `${from > 0 ? "…" : ""}${text.slice(from)}` };
}

function scalar(value) {
  if (value === null || typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return JSON.stringify(cut(windowed(value).text, 160));
  if (own(value, "message") || own(value, "msg") || own(value, "code") || own(value, "name") || own(value, "type") || own(value, "reason")) {
    const inner = ["name", "type", "code", "message", "msg", "reason"].filter((k) => ["string", "number"].includes(typeof value[k]));
    if (inner.length) return `{${inner.map((k) => `${k}=${scalar(value[k])}`).join(" ")}}`;
  }
  return null;
}

const IDENT = /^[A-Za-z][\w.-]{0,39}$/;
// One listed field as text, or null when it is not shown at all.
function field(key, value, tier) {
  if (SECRET_KEY.test(key)) return "[hidden]";
  if (["exit", "applied"].includes(key) && typeof value === "object") return null;
  if (key === "exit" && !Number.isInteger(value)) return null;
  if (key === "applied" && !Number.isInteger(value) && !(typeof value === "string" && /^\d+ (of|\/) \d+$/.test(value))) return null;
  if (ON_SIGN.test(key) && tier < 2) return null;
  const text = scalar(value);
  if (text === null || typeof value !== "string") return text;
  if (WORD_ONLY.test(key) && !/^[A-Za-z_-]{1,24}$/.test(value)) return "[text not shown]";
  if (NAME_ONLY.test(key) && !(IDENT.test(value) && hide(value) === value)) return "[text not shown]";
  return text;
}

// A JSON row shows only fields from the list (plus --fields). The rest is named, never shown.
function jsonView(record, extra, tier) {
  const parts = [], used = new Set();
  for (const key of [...SHOWN, ...extra]) {
    if (parts.some((p) => p.key === key)) continue;
    const value = at(record, key);
    const text = value === undefined ? null : field(key, value, extra.includes(key) ? 3 : tier);
    if (text === null) continue;
    parts.push({ key, text });
    used.add(own(record, key) ? key : key.split(".")[0]);
  }
  const rest = Object.keys(record).filter((key) => !used.has(key));
  const named = rest.filter((key) => /^[A-Za-z_@][\w.@-]{0,31}$/.test(key)).slice(0, 8);
  const tail = rest.length ? ` (+${rest.length} not shown${named.length ? `: ${named.join(", ")}${rest.length > named.length ? ", …" : ""}` : ""})` : "";
  return `${parts.map((p) => `${p.key}=${p.text}`).join(" ")}${tail}`.trim();
}

// One line of indented (multi-line) JSON: a listed field shows its scalar, anything else its name only.
function fragment(raw, extra) {
  const line = raw.trim();
  if (/^[{}\[\],]+$/.test(line) && /^\s/.test(raw)) return line;
  let m = /^"((?:[^"\\]|\\.)*)"\s*:\s*(.*?),?$/.exec(line);
  if (!m) return /^\s/.test(raw) && /^(?:"(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*|true|false|null),?$/.test(line) ? "[value not shown]" : null;
  const key = /^[A-Za-z_@][\w.@-]{0,31}$/.test(m[1]) ? m[1] : "[field]";
  if (/^[{\[]$/.test(m[2])) return `${key}: ${m[2]}`;
  let value;
  try {
    value = JSON.parse(m[2]);
  } catch {
    return `${key}=[not shown]`;
  }
  const text = [...SHOWN, ...extra].includes(key) && (value === null || typeof value !== "object") ? field(key, value, 0) : null;
  return `${key}=${text ?? "[not shown]"}`;
}

function parseJson(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

// --- reading ----------------------------------------------------------------------------------

function open(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK); // never waits on a pipe
  } catch (e) {
    fail(e.code === "ENOENT" ? "no such file" : `cannot open the file (${e.code})`);
  }
  const stat = fstatSync(fd);
  if (!stat.isFile()) {
    closeSync(fd);
    fail("not a regular file (pipes, devices and folders are refused)");
  }
  return { fd, size: stat.size };
}

// Calls line(number, keptText, totalBytes) for each line, keeping at most KEEP bytes of it.
function scan(fd, size, line) {
  const chunk = Buffer.allocUnsafe(64 * 1024), decoder = new TextDecoder("utf-8");
  const limit = Math.min(size, SCAN_MAX);
  let kept = [], keptBytes = 0, total = 0, number = 0, position = 0, binary = false;
  const emit = () => {
    number++;
    line(number, decoder.decode(Buffer.concat(kept, keptBytes)).replace(/�+$/, ""), total);
    kept = [];
    keptBytes = 0;
    total = 0;
  };
  while (position < limit) {
    const read = readSync(fd, chunk, 0, Math.min(chunk.length, limit - position), position);
    if (!read) break;
    if (position === 0 && chunk.subarray(0, Math.min(read, 8192)).includes(0)) {
      binary = true;
      break;
    }
    position += read;
    for (let start = 0; start < read; ) {
      const newline = chunk.indexOf(10, start), stop = newline === -1 || newline >= read ? read : newline;
      const take = Math.min(stop - start, KEEP - keptBytes);
      if (take > 0) {
        kept.push(Buffer.from(chunk.subarray(start, start + take)));
        keptBytes += take;
      }
      total += stop - start;
      if (stop === read) break;
      emit();
      start = stop + 1;
    }
  }
  if (total > 0) emit();
  return { lines: number, scanned: position, binary };
}

// --- views ------------------------------------------------------------------------------------

function parseArgs(argv) {
  const opt = { fields: [] };
  let file;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], value = () => argv[++i] ?? fail(`${a} needs a value`);
    if (a === "--help" || a === "-h") {
      process.stdout.write(`${USAGE}\n`);
      process.exit(0);
    } else if (a === "--find") opt.find = value();
    else if (a === "--lines") opt.lines = value();
    else if (a === "-C") opt.context = value();
    else if (a === "--fields") opt.fields = value().split(",").map((f) => f.trim()).filter(Boolean);
    else if (a === "--") file ??= argv[++i];
    else if (a.startsWith("-") && a.length > 1) fail(`unknown option ${a}\n${USAGE}`);
    else if (file === undefined) file = a;
    else fail(`one file at a time\n${USAGE}`);
  }
  if (opt.fields.length > 20 || opt.fields.some(f => !/^[a-zA-Z_@][a-zA-Z0-9_@.-]{0,79}$/.test(f)))
    fail("--fields takes up to 20 identifier paths");
  if (!file) fail(`which file?\n${USAGE}`);
  if (opt.find !== undefined && opt.lines !== undefined) fail("use --find or --lines, not both");
  if (opt.find === "") fail("--find needs some text");
  if (opt.context !== undefined) {
    if (!/^\d+$/.test(opt.context)) fail("-C takes a number");
    opt.context = Math.min(20, Number(opt.context));
  }
  if (opt.lines !== undefined) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(opt.lines);
    if (!m || Number(m[1]) < 1 || (m[2] && Number(m[2]) < Number(m[1]))) fail("--lines takes N or A-B, counted from 1");
    opt.from = Number(m[1]);
    opt.to = Number(m[2] ?? m[1]);
  }
  return { file, opt };
}

const size = (bytes) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

function main() {
  const { file, opt } = parseArgs(process.argv.slice(2));
  const { fd, size: bytes } = open(file);
  const needle = opt.find?.toLowerCase();
  const context = opt.context ?? (opt.lines ? 0 : 2);
  const mode = needle !== undefined ? "find" : opt.lines ? "lines" : "first";
  const KEY_LINE = "[key block line hidden]";

  const picked = new Map(); // line number -> { text, label, main }
  const before = [], tail = []; // the last lines seen: context for a match, and the end
  const active = []; // captures still collecting the lines after their match
  // A quiet failure can have no familiar error words. In a repetitive log, keep
  // a few rare line shapes independent of the language, never as a diagnosis.
  // Stop tracking when forms vary widely. Bound both the map and retained lines.
  const shapes = new Map(), repeated = new Set();
  function observe(raw, record, entry) {
    if (shapes.size >= 128 || raw.length > 1024 || !raw.trim()) return;
    const key = record ? JSON.stringify(Object.keys(record)) :
      raw.slice(0, 200).replace(/[\p{L}\p{M}]+/gu, "a").replace(/\d+/g, "0");
    if (repeated.has(key)) shapes.set(key, null);
    else if (shapes.has(key)) repeated.add(key);
    else shapes.set(key, entry);
  }
  const counts = [0, 0, 0, 0], first = [], last = [], found = [];
  let inKey = false, hits = 0, longLines = 0, longRows = 0, clipped = 0, jsonRows = 0;

  // A JSON row is read as fields only when the whole row was kept and parses; never guessed at.
  const row = (raw, totalBytes) => {
    const text = raw.trimStart();
    if (text[0] !== "{") return {};
    if (totalBytes > KEEP) return { tooLong: true };
    const whole = parseJson(text);
    if (!whole) return {};
    try {
      return { whole, tier: jsonTier(whole) };
    } catch {
      return { odd: true };
    }
  };

  // One display line: JSON summary or cleaned text, cut around the match when the line is long.
  const render = (raw, totalBytes, focus) => {
    const json = row(raw, totalBytes);
    if (json.tooLong) return `[JSON row of ${totalBytes} bytes: too long to read as fields, not shown]`;
    let text, note = "", wasCut = totalBytes > Buffer.byteLength(raw);
    try {
      if (json.odd) throw new Error("odd");
      if (json.whole) {
        text = jsonView(json.whole, opt.fields, json.tier);
        if (focus >= 0 && !text.toLowerCase().includes(needle)) note = " (match is in a field not shown)";
      } else {
        const piece = fragment(raw, opt.fields);
        const view = piece === null ? windowed(raw, focus, needle) : { text: piece, lost: focus >= 0 && !piece.toLowerCase().includes(needle) };
        text = view.text;
        if (view.lost) note = " (match is in text not shown)";
        wasCut ||= piece === null && raw.length > WINDOW;
      }
    } catch {
      return "[JSON row not shown: unusual shape]";
    }
    const shown = cutBytes(text, LINE_MAX);
    wasCut ||= shown.length < text.length;
    return `${shown}${wasCut ? `…[+${Math.max(1, totalBytes - Buffer.byteLength(shown))} bytes]` : ""}${note}`;
  };

  // Lines are rendered only when picked: most lines of a big file are never shown.
  const pick = (entry, label, main) => {
    const have = picked.get(entry.number);
    if (!have) picked.set(entry.number, { text: entry.text(), label, main });
    else if (main) Object.assign(have, { label, main }); // a match keeps its own label over another's context
  };
  // A capture is a match with the lines before and after it. Stack frames after it (indented
  // lines) are followed to their end; the first and the last few are kept, the middle is a gap.
  const capture = (entry, left) => {
    const c = { number: entry.number, entries: [...before, entry], lastFrames: [], left, frames: 0, seen: left > 0 ? 0 : TRACE_MAX };
    active.push(c);
    return c;
  };
  const feed = (entry, raw) => {
    const frame = /^(?:\s+\S|at )/.test(raw);
    for (let i = active.length - 1; i >= 0; i--) {
      const c = active[i];
      if (frame && c.seen < TRACE_MAX) {
        c.seen++;
        if (c.frames < FRAMES) {
          c.frames++;
          c.entries.push(entry);
        } else {
          c.lastFrames.push(entry);
          if (c.lastFrames.length > FRAMES) c.lastFrames.shift();
        }
      } else if (c.left > 0) {
        c.left--;
        c.entries.push(entry);
        if (c.left === 0) active.splice(i, 1);
      } else active.splice(i, 1);
    }
  };

  const result = scan(fd, bytes, (number, raw, totalBytes) => {
    if (totalBytes > KEEP) longLines++;
    // Key blocks spanning lines: hide every line from BEGIN to END.
    const begins = /-----BEGIN [A-Z0-9 ]+-----/.test(raw) && !/-----END [A-Z0-9 ]+-----/.test(raw);
    const ends = inKey && /-----END [A-Z0-9 ]+-----/.test(raw);
    const insideKey = inKey;
    const focus = mode === "find" ? raw.toLowerCase().indexOf(needle) : -1;
    const entry = {
      number,
      text: () => (insideKey ? KEY_LINE : begins ? `${cutBytes(windowed(raw.slice(0, raw.search(/-----BEGIN/))).text, LINE_MAX - 20)}[key block hidden]` : render(raw, totalBytes, focus)),
    };
    feed(entry, raw);

    if (mode === "lines") {
      if (number >= opt.from - context && number <= opt.to + context) {
        if (picked.size < SLICE_MAX) pick(entry, "", number >= opt.from && number <= opt.to);
        else clipped++;
      }
    } else if (mode === "find") {
      if (focus >= 0) {
        hits++;
        if (found.length < FIND_MAX) found.push(capture(entry, context));
      }
    } else if (!insideKey) {
      const json = row(raw, totalBytes);
      if (json.tooLong) longRows++;
      if (json.whole) jsonRows++;
      const tier = json.tooLong || json.odd ? 0 : json.whole ? json.tier : textTier(raw);
      if (!begins) observe(raw, json.whole, entry);
      if (tier) {
        counts[tier]++;
        // Kept: the first of each rank, and only the newest later one.
        if (!first[tier]) first[tier] = capture(entry, AFTER_SIGN);
        else {
          const old = active.indexOf(last[tier]);
          if (old >= 0) active.splice(old, 1);
          last[tier] = capture(entry, AFTER_SIGN);
        }
      }
    }
    before.push(entry);
    if (before.length > context) before.shift();
    tail.push(entry);
    if (tail.length > TAIL) tail.shift();
    if (begins) inKey = true;
    if (ends) inKey = false;
  });
  closeSync(fd);
  if (result.binary) fail("looks binary (a zero byte near the start); peek reads text logs only");
  const whole = result.scanned >= bytes;

  const NAMES = ["", "word match", "error-level sign", "fatal-level sign"];
  const show = (c, label) => c && [...c.entries, ...c.lastFrames].forEach((e) => pick(e, label, e.number === c.number));
  if (mode === "find") for (const c of found) show(c, "");
  if (mode === "first") {
    const top = counts[3] ? 3 : counts[2] ? 2 : 1;
    if (top > 1) {
      // The earliest strong sign is often the cause; the strongest and the latest say how it ended.
      const earliest = [first[2], first[3]].filter(Boolean).sort((x, y) => x.number - y.number)[0];
      show(earliest, `first strong sign (${NAMES[earliest === first[3] ? 3 : 2]})`);
      if (first[top] !== earliest) show(first[top], `first ${NAMES[top]}`);
      show(last[top], `last ${NAMES[top]}`);
    } else {
      show(first[1], "first word match");
      show(last[1], "last word match");
    }
    for (const l of tail) pick(l, whole ? "end of file" : "end of the scanned part", false);
  }

  if (mode === "first" && result.lines >= 100 && shapes.size < 128) {
    const rare = [...shapes.values()].filter(e => e && !picked.has(e.number));
    for (const e of rare.slice(0, 6)) pick(e, "unusual line format", false);
  }
  const out = [];
  out.push(`peek ${cutBytes(hide(clean(basename(file))), 80)}: ${result.lines} lines${whole ? "" : " in the scanned part"}, ${size(bytes)}${whole ? "" : `, scanned the first ${size(result.scanned)} only`}`);
  if (mode === "first") {
    out.push(counts[1] + counts[2] + counts[3]
      ? `signs by pattern, not a diagnosis: ${counts[3]} fatal-level, ${counts[2]} error-level (level, HTTP error, non-zero exit, failure outcome), ${counts[1]} other word matches`
      : `no signs of trouble found by pattern${jsonRows ? " in the fields that are read (fields listed as not shown were not checked)" : ""}; showing the end${whole ? "" : " of the scanned part"}`);
  }
  if (mode === "find") out.push(`${hits} lines contain the search text${hits > found.length ? `; showing the first ${found.length}` : ""}`);
  if (mode === "lines" && opt.from > result.lines) out.push(whole ? `line ${opt.from} is past the end (${result.lines} lines)` : `line ${opt.from} is past the scanned part (${result.lines} lines scanned)`);

  // The byte budget goes to matches and the end first, then to context, in line order.
  const numbers = [...picked.keys()].sort((a, b) => a - b);
  const cost = (number) => Buffer.byteLength(picked.get(number).text) + 9 + 48; // the line, its number, and room for a gap line or heading
  const keep = new Set();
  let used = 0, resume = Infinity;
  for (const wanted of [true, false]) {
    for (const number of numbers) {
      if (number >= resume) break;
      const item = picked.get(number);
      if ((item.main || item.label.startsWith("end of")) !== wanted) continue;
      if (used + cost(number) > OUT_MAX) {
        // A shorter later row must not hide a gap in an explicitly requested slice.
        if (mode === "lines" && wanted) resume = number;
        continue;
      }
      keep.add(number);
      used += cost(number);
    }
  }
  const headed = new Set();
  let previous = 0, label = "", hiddenKeyLines = 0;
  for (const number of numbers) {
    if (!keep.has(number)) continue;
    const item = picked.get(number);
    if (item.label && item.label !== label && !headed.has(item.label)) out.push(`-- ${item.label}`);
    else if (previous && number > previous + 1) out.push(`   ...| lines ${previous + 1}-${number - 1} not shown`);
    label = item.label;
    headed.add(label);
    out.push(`${String(number).padStart(6)}| ${item.text}`);
    if (item.text === KEY_LINE) hiddenKeyLines++;
    previous = number;
  }
  const dropped = numbers.length - keep.size;
  if (mode === "lines") {
    const next = Math.min(resume, previous + 1), end = Math.min(opt.to + context, result.lines);
    if ((clipped || dropped) && next <= end) out.push(`lines ${next}-${end} of this request not shown (at most ${SLICE_MAX} lines and about ${OUT_MAX / 1000} KB per call): continue with --lines ${next}-${end}`);
  } else if (dropped) out.push(`${dropped} context lines left out to stay within about ${OUT_MAX / 1000} KB: see them with --lines A-B`);
  if (out.some((line) => /\(\+\d+ not shown: |=\[not shown\]/.test(line))) out.push("Inspect safe omitted fields with --lines N --fields name1,name2. Masking is best effort.");
  if (hiddenKeyLines) out.push(`${hiddenKeyLines} of the lines above are inside a key block and hidden`);
  if (longRows) out.push(`${longRows} JSON rows are longer than ${KEEP / 1024} KiB and were not read as fields or ranked`);
  if (longLines) out.push(`${longLines} lines are longer than ${KEEP / 1024} KiB: only their first ${KEEP / 1024} KiB were read and searched`);
  out.push("Values that look like secrets are hidden by pattern only, not guaranteed. The file is unchanged.");
  process.stdout.write(`${out.join("\n")}\n`);
}

main();
