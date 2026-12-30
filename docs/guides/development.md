# Development

Everything goes through `task`. Nobody — human, agent or CI — invokes `uv`,
`pytest`, `ruff`, `pyright`, `mkdocs` or `kiln` directly; `kiln doctor`'s
`ci-entrypoint` check fails the build if a workflow step does.

```bash
task setup       # sync the venv with the dev and docs groups
task validate    # the whole gate: lint, typecheck, test, docs build
task format      # ruff format + fix, in place
task docs:serve  # live docs on http://127.0.0.1:8080
```

## The ten root verbs

`setup`, `validate`, `lint`, `format`, `typecheck`, `test`, `test:coverage`,
`build`, `clean`, `version` — plus the public `docs:build`, `docs:serve`,
`docs:generate`. Every other task is `internal: true` and exists to be composed
by a wrapper. That list is fixed by kiln ADR-0007, and `kiln doctor`'s
`task-layout` check fails if a gate stops being reachable from `validate`.

## Acceptance gates

The gates of
[F15.1](../specs/epics/E11-E20/E15-acceptance-and-cutover/F15.1-gates-on-a-copy.md)
that take a real folder are marked `library_mutation`, so a normal `task test`
skips them. Point them at a copy of the library, never the library itself:

- `APOLLO_GATE_LIBRARY`: the folder to check. It is only read.
- `APOLLO_GATE_OUT`: where reports go, outside that folder. Accepted path
  differences are read from `path_exceptions.yaml` there.
- `APOLLO_GATE_SAMPLE`: how many files the mutation gate copies (500 by
  default). The copy goes to the temporary folder, which needs free space for
  it.

```bash
set -euo pipefail
task test
APOLLO_GATE_LIBRARY="$GATE_COPY" APOLLO_GATE_OUT="$HOME/apollo-cutover/copy" \
  task test -- -m library_mutation
```

```yaml
exceptions:
  - path: Rock/Artist/Album/Title.mp3 # the current path, relative or absolute
    reason: why it stays there
```

The scale gate leaves 12,000 generated tracks in the output folder. For the
frame-rate check, this shows them in the app:

```bash
APOLLO_STATE_DIR=<out>/state APOLLO_LIBRARY_ROOT=<out>/library task dev:all
```

## After changing a generated file

Don't. Change `.rn-forge/kiln/config.toml` and run `kiln apply`. If you edited
one anyway, `task lint` will tell you which file drifted and from what.

## After adding a docs page

Run `task docs:generate` — `task lint` fails on a stale nav.
