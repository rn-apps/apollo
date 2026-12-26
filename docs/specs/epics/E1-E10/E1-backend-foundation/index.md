# E1 — Backend foundation

|  |  |
| -- | -- |
| **State** | Active |
| **Start Date** | 2026-11-19 |

<!-- BEGIN derived features -->

| Feature | State | Iteration | Stories |
| -- | -- | -- | -- |
| [F1.1 — Dependencies, entry point and CI tools](F1.1-dependencies-and-entry.md) | Closed | release-1 | 4 Closed |
| [F1.2 — Settings, runtime paths and logging](F1.2-settings-and-runtime.md) | Closed | release-1 | 2 Closed |
| [F1.3 — Errors, paging and the API contract](F1.3-api-contract.md) | Closed | release-1 | 3 Closed |
| [F1.4 — apollo.db](F1.4-apollo-db.md) | Closed | release-1 | 2 Closed |
| [F1.5 — The beets actor, projections, paging and snapshots](F1.5-beets-actor.md) | Closed | release-1 | 4 Closed |
| [F1.6 — Job runtime and event stream](F1.6-jobs-and-events.md) | Closed | release-1 | 4 Closed |
| [F1.7 — Status, tools and capabilities](F1.7-status-and-capabilities.md) | Closed | release-1 | 2 Closed |
| [F1.8 — Audit, trash and undo core](F1.8-audit-and-trash.md) | Closed | release-1 | 3 Closed |
| [F1.9 — Test harness and layering guardrails](F1.9-harness-and-guardrails.md) | Closed | release-1 | 2 Closed |
| [F1.10 — Errors on pykit's classes](F1.10-errors-on-pykit.md) | Closed | release-1 | 2 Closed |
| [F1.11 — Current kiln, ngkit 0.9 and pykit floors](F1.11-current-kiln-and-ngkit.md) | Closed | release-1 | 2 Closed |
| [F1.12 — Retire the starter items route](F1.12-starter-items-route.md) | Closed | release-1 | 1 Closed |
| [F1.13 — Settings on pykit's `EnvSettings`](F1.13-settings-on-envsettings.md) | Closed | release-1 | 1 Closed |
| [F1.14 — Library scan job](F1.14-scan-job.md) | Closed | release-1 | 1 Closed |
| [F1.15 — Logging what apollo does](F1.15-logging.md) | Active | release-1 | 4 New · 1 Closed |

<!-- END derived features -->

The platform every backend feature stands on: dependencies on the current pykit
releases, settings and runtime paths, the problem-based API contract,
`apollo.db` on the async engine, the beets actor and its snapshots, the job
runtime and the event stream, status and capabilities, the audit and trash core,
and the test harness and layering guardrails. It ports the old apollo's generic
infrastructure onto pykit ([ADR-0002](../../../../adr/ADR-0002.md)) and holds no
screen.

Start F1.1 after the
[connected home](../E2-frontend-foundation/F2.7-connected-home.md) has been
reviewed. The [foundation sequence](../../../index.md#foundation-sequence)
breaks E1 into checkpoints for runtime, fixture data, jobs and reversible
writes.

When E1 closes, `task validate` is green, `task api:dev` serves `/v1/status` and
`/v1/events`, a scan job of a generated fixture library runs end to end, and an
audited tag write can be undone. These are what every feature epic (E5–E14)
needs.

Decisions: [ADR-0005](../../../../adr/ADR-0005.md) actor,
[ADR-0006](../../../../adr/ADR-0006.md) snapshots,
[ADR-0007](../../../../adr/ADR-0007.md) jobs,
[ADR-0008](../../../../adr/ADR-0008.md) events,
[ADR-0009](../../../../adr/ADR-0009.md) audit,
[ADR-0019](../../../../adr/ADR-0019.md) layering,
[ADR-0020](../../../../adr/ADR-0020.md) API,
[ADR-0021](../../../../adr/ADR-0021.md) database. Shape:
[backend architecture](../../../../architecture/backend.md).

## Conventions for every E1 story

- Tests are written first. They live in `apps/api/tests/` and are named
  `test_s<epic>_<feature>_<story>_<n>_<slug>`, as in
  `test_s1_4_1_1_engine_uses_wal`.
- Each story names the old module it ports from, under
  `rn_backup/apollo/apps/api/src/apollo/`. It ports behaviour, not file
  layout.
- `task validate` passes when the story closes.
- No file kiln generated is edited. Config changes go through
  `.rn-forge/kiln/config.toml` and `task kiln:apply`.
- Response bodies are camelCase on the wire and snake_case in Python (owner,
  2026-11-20; pykit rule `casing.response-bodies-are-camel-case`). Every model
  that crosses the wire derives from `rn_forge.web.WireModel`, so beets fields
  are camelCased too (`mb_artistid` becomes `mbArtistid`).

## Open questions

- `stash@{0}` in the owner's checkout holds a kiln upgrade that a later one
  replaced (2026-12-19). Drop it? Recommended yes; it waits for the owner.
