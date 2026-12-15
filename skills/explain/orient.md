# Orient

The smallest accurate map that makes the next action safe. Not diagnosis: with a failing symptom, orient only far enough to find the area, then switch to `diagnose`.

Bound it first, and ask one question if the scope is unclear. A whole-repo overview is fine when that is the ask: keep it one level deep and say so.

```text
Target: [feature/module/crate/error path]
Scope: [repo root + allowed dirs]
Question: [what the map must answer]
Stop when: [next safe action is clear]
```

1. Repo shape and rules: project instructions, layout, entrypoints, tests, scripts.
2. The path from the user-visible trigger or public API to the code that matters.
3. Core concepts: types, modules, services, state, invariants.
4. Callers and callees, enough to see the impact.
5. Validation hooks: the narrowest build, test and check commands. Name them; run them only if asked.
6. Stop: the map and a recommended next step.

Bounded searches only (`rg`, `find`, package metadata). Source, tests, config and CI beat docs; docs beat chains. Mark a conflict instead of smoothing it. If the area spans many files and you may start a read-only search helper, give it `cwd`, paths and the output shape.

Rust, where relevant: crate boundaries and features (`Cargo.toml`, `cargo metadata --no-deps`), entrypoints, public API, key types and traits, shared state (`Arc`, locks, caches), async boundaries and channels, error flow, `cfg` gates, narrow commands (`cargo check -p`, `cargo test -p <crate> <filter>`).

```text
What this area does
Main files/modules — path, why it matters
Entrypoints
Important types/contracts
Call/data flow
State and invariants
Validation hooks — command, what it proves
Risks before editing
Recommended next step
```

Skip empty headings. A list of files is not a map: say why each matters, and tell facts from inferences.
