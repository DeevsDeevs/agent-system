# Chains: details

- `.chains` is the nearest one up from the current folder, no further than just below `~` (so a
  repo inside a project folder uses the project's); a new one goes at the git root, else in the
  current folder. `node $C root` prints it.
- Chain and branch names: up to 80 letters, digits, `.`, `_`, `-`, starting with a letter or digit,
  no `..`. `fork` refuses `main` and a branch that already has links; `--from FILE` or
  `--from-branch B` picks its parent (default: newest on `main`).
- Title: the text's first `# ` line; without one, the file name. `save --title T` names the file
  and adds the heading only when the text does not start with `#`. The file's slug is the title,
  cut at 80 characters.
- `--json` on any command gives JSON. `list --max N` limits the chains shown.
- A `[chains reminder]` comes from the end-of-turn hooks (`node $C remind`) after 30 minutes of
  work with no link: save one if the work is worth keeping, otherwise just finish.

## Without Node

Write the file yourself, same layout: `.chains/<chain>/YYYY-MM-DD-HHMMSSmmm-<slug>.md` (local
time), starting with

```yaml
---
chain: "<chain>"
branch: "main"
parent: "<previous link's file name>"
nextStep: "<next step>"
created: "<ISO time>"
---
```

Newest = latest `created` (names are local time, which differs between machines); search = `rg`
in `.chains`.
