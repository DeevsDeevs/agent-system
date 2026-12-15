# Bounded checks

With permission to run checks but no stated depth, choose the smallest project-native check
that could falsify the claim. Get authorization before full workspace or end-to-end runs,
costly operations or destructive actions.

- On a stable diff, overlap independent checks and review. Serialize jobs sharing outputs or scarce
  resources. Recheck after each authorized fix. Reconcile results against the final revision.
- For authorized delegation, default to at most one focused reviewer. Give the working directory,
  revision, scope, command limits and an open failure question. Read the full report and verify
  claims yourself. Skip delegation when a file or command settles it.
- Use the `hc` skill for long runs, servers, browsers and end-to-end work. Wait for readiness,
  assert the observed outcome and clean up only what you started.
- Prefer deterministic checks at a public boundary. Would the old defect fail? Check whether mocks
  bypass the risky path or expected values repeat the implementation. Question changed expectations
  in a refactor. Never weaken a test to get green.
- Record each command or action, observed result and what it proves. Distinguish failures, skipped
  checks and proposals. Stop at the budget. Use `diagnose` for requested root-cause work.
