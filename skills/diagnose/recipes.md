# Diagnose: ready commands

These run things. Use them only where runs are allowed, with tools already installed.

## Flaky: count, then compare

Paste the whole block into one shell call; each call of `batch` is its own count in a fresh
folder, so a recount after a change never mixes with the one before.

```sh
repro() { ./run-case "$input"; }     # your command here
batch() {                            # batch <runs>: prints the folder and the tally
  logs=$(mktemp -d) || return 1      # outside the repo
  for i in $(seq 1 "$1"); do
    if repro >"$logs/$i.log" 2>&1; then code=0; else code=$?; fi    # `if` survives `set -e`
    echo "$i $code" >>"$logs/exits"
  done
  echo "$logs"; awk '{ c[$2]++ } END { for (e in c) print c[e], "runs exit", e }' "$logs/exits"
}
batch 10                             # pick the count by cost: seconds per run, what each run touches
```

Do not loop a command that sends, deletes, deploys or bills. Report each batch's rate as counted ("3 of
10"). Diff a failing log against a passing one, then change one thing and run `batch` again:
alone, a fresh folder, one worker, a fixed seed, another order. A flaky fix is shown by the same count,
not by one pass.

## Slow: baseline, then phase

```sh
for i in 1 2 3; do /usr/bin/time -p ./run-case "$input" >/dev/null; done    # the command itself: a shell function cannot be timed this way
```

Run it more than once: the first run is often cold. Compare against a baseline before reading
code: a smaller input, or the last fast version. To see which phase holds the time, use the
program's own timing or verbose flag, or timestamps already in its log; profile only that phase,
with the profiler the project already uses.

## Hanging: look before stopping

For a process you started: its last output, how long it has run and its state.

```sh
ps -o pid,stat,etime -p "$pid"     # no command line: it can hold secrets
```

Then a stack, if the runtime offers one without extra rights (a thread dump, a debug signal the
program documents). Attaching a debugger or tracer may be refused or disallowed; say so rather
than guess. Do not inspect or stop processes that are not yours.

## Used to work: narrow the change

```sh
git log --oneline "$good".."$bad" -- "$target_path"      # what changed in the area
git diff "$good" "$bad" --stat -- "$target_path"         # not `path`: zsh ties that name to PATH
```

Both are read-only. `git bisect` moves the checkout and is a git write: only where allowed, and in
a separate worktree, with a script that exits 0 on good; `git bisect reset` afterwards.

## Works here, fails there

Compare, in order: the exact command, tool versions, the environment variables the program reads,
the working folder, files present on one side only, network access, parallelism. Print values
only for variables that are not secret (paths, locale, flags, versions). For tokens, keys,
passwords and anything unclear, report only the name and whether it is set, and never put such a
value on a command line or in a test: shell tracing would log it. Never dump the whole
environment.
