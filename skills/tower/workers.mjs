// Private preferences are reread every launch. Cache only the small public model lists.
// The catalog is evidence of an advertised choice, never of a successful generation.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { capacity, readPrivate, savePrivate, setCap, updatePrivate } from "./capacity.mjs";
import { homedir } from "node:os";
import { join } from "node:path";

const record = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const key = /^[a-z][a-z0-9-]{0,30}$/;
const scope = /^[a-zA-Z0-9][\w.-]{0,39}$/;
const host = /^[a-z0-9][a-z0-9_.-]{0,31}$/;
const model = /^[a-zA-Z0-9][\w.-]{0,95}$/;
const family = /^(gpt|gemini)-\*-([a-z][\w-]{0,48})$/;
const configName = "tower-workers.json";
const probes = {
  codex: ["--no-daemon", "debug", "models"],
  claude: ["--help"],
  agy: ["models"],
};
const only = (obj, keys) => record(obj) && Object.keys(obj).every((k) => keys.includes(k));
function check(ok, where) {
  if (!ok) throw Error(`Check ${configName} (${where}). No worker started.`);
}

export function preferences() {
  return validate(readPrivate(configName));
}
function validate(cfg) {
  if (cfg === undefined) return null;
  check(
    only(cfg, [
      "profiles",
      "roles",
      "areas",
      "projects",
      "remotes",
      "refreshHours",
      "verify",
      "leastUsedChecks",
      "pairedReviews",
    ]) && record(cfg.profiles),
    "keys"
  );
  for (const name of ["verify", "leastUsedChecks", "pairedReviews"])
    check(cfg[name] === undefined || typeof cfg[name] === "boolean", name);
  if (cfg.pairedReviews) check(cfg.roles?.review && cfg.roles.review !== "inherit", "review profile");
  const hours = cfg.refreshHours === undefined ? 24 : cfg.refreshHours;
  check(Number.isInteger(hours) && hours >= 1 && hours <= 168, "refreshHours");
  for (const [name, p] of Object.entries(cfg.profiles)) {
    check(
      key.test(name) &&
        name !== "inherit" &&
        only(p, ["client", "model", "permissionMode"]) &&
        typeof p.client === "string" &&
        Object.hasOwn(probes, p.client) &&
        typeof p.model === "string" &&
        (p.permissionMode === undefined || (p.client === "claude" && p.permissionMode === "auto")),
      "profile"
    );
    const prefix = p.client === "codex" ? "gpt-" : "gemini-";
    const pattern = family.test(p.model) && p.model.startsWith(prefix);
    check(p.client === "claude" ? key.test(p.model) : pattern || model.test(p.model), "model");
  }
  function rules(map) {
    check(record(map), "roles");
    for (const [role, name] of Object.entries(map)) {
      const names = [name].flat();
      check(
        key.test(role) &&
          names.length > 0 &&
          names.length <= 12 &&
          new Set(names).size === names.length &&
          (name === "inherit" || names.every((n) => typeof n === "string" && Object.hasOwn(cfg.profiles, n))),
        "role or profile reference"
      );
    }
  }
  rules(cfg.roles);
  for (const kind of ["areas", "projects", "remotes"]) {
    if (cfg[kind] === undefined) continue;
    check(record(cfg[kind]), kind);
    for (const [k, item] of Object.entries(cfg[kind])) {
      check((kind === "remotes" ? host : scope).test(k), kind);
      if (kind === "projects") {
        check(
          only(item, ["root", "roles"]) && typeof item.root === "string" && /^\/[^\x00-\x1f\x7f]+$/.test(item.root),
          "project root"
        );
        rules(item.roles);
      } else rules(item);
    }
  }
  return cfg;
}

// Resolve by scope first. An explicit "inherit" masks broader defaults.
// Remote machines never inherit a local model choice from this file.
export function routes(cfg, { project, cwd, area, on }) {
  const find = (obj, k) => (obj && k && Object.hasOwn(obj, k) ? obj[k] : undefined);
  if (on) return [["remote", find(cfg.remotes, on)]];
  const p = find(cfg.projects, project);
  return [
    ["project", p && p.root === cwd ? p.roles : undefined],
    ["area", find(cfg.areas, area)],
    ["global", cfg.roles],
  ];
}
// Explicit role names always win. Match whole prefixes only, never words from a brief.
export function jobFor(role) {
  if (/^(?:review|code-review|pr-review|recheck|reviewer)(?:-|$)/.test(role)) return "review";
  if (/^(?:dev|development|implement|implementation|build)(?:-|$)/.test(role)) return "build";
  if (/^(?:visual|artifact|diagram|page)(?:-|$)/.test(role)) return "page";
  if (/^(?:independent|check)(?:-|$)/.test(role)) return "check";
  return role;
}
export function lookup(layers, role) {
  check(typeof role === "string" && key.test(role), "role");
  for (const [source, rules] of layers) {
    if (!rules) continue;
    let k = role;
    while (k && !Object.hasOwn(rules, k)) k = k.includes("-") ? k.slice(0, k.lastIndexOf("-")) : "";
    if (!k) {
      const job = jobFor(role);
      if (Object.hasOwn(rules, job)) k = job;
      else if (Object.hasOwn(rules, "default")) k = "default";
    }
    if (k) return { source, rule: k, profile: rules[k] };
  }
  return null;
}

function executableId(client) {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    if (!dir.startsWith("/")) continue;
    const path = join(dir, client);
    try {
      accessSync(path, constants.X_OK);
      const st = statSync(path);
      if (st.isFile()) return { path, id: [realpathSync(path), st.ino, st.size, st.mtimeMs].join(":") };
    } catch {}
  }
  throw Error(`Missing ${client} on this machine.`);
}

export function parseCatalog(client, text) {
  let ids;
  if (client === "codex") {
    ids = JSON.parse(text)
      .models.filter((x) => x.visibility === "list")
      .map((x) => x.slug);
  } else if (client === "agy") {
    ids = text.split(/\r?\n/).flatMap((line) => /^([a-z0-9][\w.-]*)\t[^\t]/.exec(line)?.[1] ?? []);
  } else {
    // Claude publishes aliases in --help. This is not a list of account entitlements.
    const flag = /\n[ \t]+--model <model>([\s\S]*?)(?=\n[ \t]+-|$)/.exec(text)?.[1] ?? "";
    ids = [...flag.matchAll(/'([a-z][a-z0-9-]*)'/g)].map((m) => m[1]);
  }
  if (!ids.length || ids.length > 512 || ids.some((id) => typeof id !== "string" || !model.test(id))) throw Error();
  return [...new Set(ids)];
}

function catalog(client, on, hours, force) {
  const program = on ? null : executableId(client);
  const digest = createHash("sha256")
    .update(JSON.stringify([on, client, program?.id]))
    .digest("hex")
    .slice(0, 20);
  const name = `tower-catalog-${digest}.json`;
  if (!force) {
    let c;
    try {
      c = readPrivate(name);
    } catch {}
    const age = Date.now() - c?.checked;
    if (
      Number.isSafeInteger(c?.checked) &&
      age >= 0 &&
      age < hours * 3600000 &&
      c.client === client &&
      Array.isArray(c.models) &&
      c.models.length &&
      c.models.length <= 512 &&
      c.models.every((s) => typeof s === "string" && model.test(s))
    )
      return { client, models: c.models, checked: c.checked, cached: true };
  }
  const args = probes[client];
  // Fixed probes only. Never run a command supplied by a checkout, model response or brief.
  const r = spawnSync(
    on ? "hc" : program.path,
    on ? ["exec", "--on", on, "--timeout", "15", "--", client, ...args] : args,
    {
      cwd: homedir(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: on ? 19000 : 15000,
      killSignal: "SIGKILL",
      maxBuffer: 8 << 20,
    }
  );
  let models;
  try {
    if (r.status !== 0) throw Error();
    models = parseCatalog(client, r.stdout);
  } catch {
    // A failed manual refresh must also invalidate any previously fresh catalog.
    if (force) savePrivate(name, { client, checked: 0, models: [] });
    throw Error(
      `Could not refresh ${client}${on ? " on the destination" : ""}. Check the client and run tower workers --refresh. No substitution.`
    );
  }
  const fresh = { client, checked: Date.now(), models };
  savePrivate(name, fresh);
  return { ...fresh, cached: false };
}

function newest(pattern, ids) {
  const [, client, kind] = family.exec(pattern);
  const versions = ids
    .map((id) => /^(gpt|gemini)-(\d{1,4}(?:\.\d{1,4})*)-([\w-]+)$/.exec(id))
    .filter((m) => m && m[1] === client && m[3] === kind);
  versions.sort((a, b) => {
    const x = a[2].split(".").map(Number),
      y = b[2].split(".").map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) return (y[i] ?? -1) - (x[i] ?? -1);
    return 0;
  });
  return versions[0]?.[0];
}

export function policy(cfg, context, force = false) {
  const layers = routes(cfg, context);
  const sources = new Map(),
    failures = new Map();
  const state = capacity(context.on);
  const profiles = Object.keys(cfg.profiles).sort();
  const status = profiles.map((profile) => ({
    profile,
    client: cfg.profiles[profile].client,
    starts: state.starts(profile),
    blocked: state.blocked(cfg.profiles[profile]),
  }));
  function choose(role, named, against) {
    const match = named === undefined ? lookup(layers, role) : { source: "flag", rule: role, profile: named };
    if (!match || (named === undefined && match.profile === "inherit")) {
      if (against !== undefined) throw Error("Set a check profile before requesting an independent worker.");
      return null;
    }
    const names = [match.profile].flat();
    const checkJob = jobFor(role) === "check";
    if (against !== undefined && !checkJob) throw Error("--against is for independent checks.");
    const rotate = cfg.leastUsedChecks && checkJob;
    if (rotate || against !== undefined) {
      // The order in the file breaks ties. Count accepted starts across all jobs.
      if (rotate) names.sort((a, b) => state.starts(a) - state.starts(b));
      const other = against ?? context.caller;
      const exclude =
        against !== undefined && Object.hasOwn(cfg.profiles, other) ? cfg.profiles[other].client : other;
      if (exclude !== undefined && !Object.hasOwn(probes, exclude))
        throw Error("Unknown comparison. Give --against a profile or client.");
      if (exclude === undefined && !context.inspect)
        throw Error("Give --against the profile or client being checked.");
      against = exclude;
    }
    const skipped = [];
    for (const profile of names) {
      check(typeof profile === "string" && Object.hasOwn(cfg.profiles, profile), "named profile");
      const p = cfg.profiles[profile];
      if (p.client === against) {
        skipped.push({ profile, reason: "same client" });
        continue;
      }
      const cap = state.blocked(p);
      if (cap) {
        skipped.push({ profile, reason: "quota", ...cap });
        continue;
      }
      // Only a known quota or exclusion permits skipping an approved choice.
      // Missing clients, probes and unlisted models stay hard failures.
      const pick = resolve({ ...match, profile });
      if (names.length > 1) pick.info.order = names;
      if (against) pick.info.against = against;
      if (skipped.length) pick.info.skipped = skipped;
      return pick;
    }
    const until = skipped
      .map((s) => s.until)
      .filter(Boolean)
      .sort()[0];
    throw Error(
      `No eligible ${role} worker (${skipped.map((s) => s.profile + " " + s.reason).join(", ")}).${until ? " Earliest retry " + until + "." : ""} No worker started.`
    );
  }
  function resolve(match) {
    const { client, model: requested, permissionMode } = cfg.profiles[match.profile];
    if (failures.has(client)) throw failures.get(client);
    const select = (models) =>
      family.test(requested) ? newest(requested, models) : models.find((id) => id === requested);
    try {
      if (!sources.has(client)) {
        let list = catalog(client, context.on, cfg.refreshHours ?? 24, force);
        // Refresh on an initial miss, then use one snapshot throughout a multi-worker plan.
        if (list.cached && !select(list.models)) list = catalog(client, context.on, cfg.refreshHours ?? 24, true);
        sources.set(client, list);
      }
    } catch (e) {
      sources.delete(client);
      failures.set(client, e);
      throw e;
    }
    const { models, checked } = sources.get(client);
    const resolved = select(models);
    if (!resolved)
      throw Error(
        `${match.profile}: ${client} does not list ${requested}. Check tower workers --refresh. No substitution.`
      );
    const command = [
      client,
      ...(client === "codex" ? ["--no-daemon"] : []),
      "--model",
      resolved,
      ...(permissionMode ? ["--permission-mode", permissionMode] : []),
    ].join(" ");
    return { command, info: { ...match, client, requestedModel: resolved, selector: requested, checked } };
  }
  const probe = (profile) => resolve({ source: "probe", rule: "default", profile });
  return { choose, layers, sources, profiles, probe, status, pairedReviews: cfg.pairedReviews === true };
}

// A permanent edit touches just one rule. One name promotes it, a list replaces the order.
export function manage(action, args, opts) {
  const { on, area, project, until, only } = opts;
  const dry = opts["dry-run"],
    modelOnly = opts["model-only"];
  if (on !== undefined && !host.test(on)) throw Error("Invalid destination.");
  const verifyProfile = (cfg, name) => {
    if (!cfg || !Object.hasOwn(cfg.profiles, name)) throw Error("Unknown worker profile.");
    return cfg.profiles[name];
  };
  if (action === "cap" || action === "clear") {
    if (
      args.length !== 1 ||
      only ||
      area !== undefined ||
      project !== undefined ||
      (action === "clear" && until !== undefined)
    )
      throw Error("Specify one profile and a quota scope.");
    const profile = args[0];
    const p = verifyProfile(preferences(), profile);
    return { action, profile, on, dry, ...setCap(on, p, { until, modelOnly, clear: action === "clear", dry }) };
  }
  if (
    action !== "prefer" ||
    args.length < 2 ||
    modelOnly ||
    until !== undefined ||
    [on, area, project].filter((v) => v !== undefined).length > 1
  )
    throw Error("Use prefer <role> <profile> ... in one scope.");
  const [role, ...names] = args;
  if (!key.test(role) || (only && names.length > 1) || new Set(names).size !== names.length)
    throw Error("Give a role and distinct profiles.");
  let result;
  const edit = (data) => {
    const cfg = validate(data);
    for (const name of names) verifyProfile(cfg, name);
    let rules = cfg.roles;
    const scoped = (obj, id) => {
      if (!obj || !Object.hasOwn(obj, id)) throw Error("Choose a configured scope.");
      return obj[id];
    };
    if (on !== undefined) rules = scoped(cfg.remotes, on);
    if (area !== undefined) rules = scoped(cfg.areas, area);
    if (project !== undefined) rules = scoped(cfg.projects, project).roles;
    const layers = [["scope", rules]];
    if (rules !== cfg.roles && !on) layers.push(["global", cfg.roles]);
    const old = lookup(layers, role)?.profile;
    const order =
      names.length === 1 && !only && old && old !== "inherit" ? [...new Set([...names, ...[old].flat()])] : names;
    result = { action, role, area, project, on, previous: old, order, dry };
    rules[role] = order.length === 1 ? order[0] : order;
    return validate(cfg);
  };
  if (dry) edit(readPrivate(configName));
  else updatePrivate(configName, edit);
  return result;
}
