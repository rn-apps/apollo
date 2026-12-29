# Specs

What this repo is made of and what is left to build. **Start here:** the board
says what is next; the epic says how; its ADRs say why. The Releases and Backlog
sections below are derived from the epic, feature and release pages by
`task docs:generate`; never edit inside their fence.

## Foundation sequence

Build and validate one checkpoint at a time. At each checkpoint, run the
targeted checks, walk through the result with the owner on synthetic data where
needed, and review what the next checkpoint builds on before starting it. Only
the first checkpoint is assigned to a release.

| Checkpoint | Features in build order | What to verify before moving on |
| -- | -- | -- |
| 1. Connected home | [F2.1](epics/E1-E10/E2-frontend-foundation/F2.1-web-dependencies.md) → [F2.4](epics/E1-E10/E2-frontend-foundation/F2.4-theme.md) → [F2.7](epics/E1-E10/E2-frontend-foundation/F2.7-connected-home.md) | The branded home loads and Retry reconnects after an API restart. |
| 2. Backend runtime | [F1.1](epics/E1-E10/E1-backend-foundation/F1.1-dependencies-and-entry.md) → [F1.2](epics/E1-E10/E1-backend-foundation/F1.2-settings-and-runtime.md) → [F1.3](epics/E1-E10/E1-backend-foundation/F1.3-api-contract.md) → [F1.9](epics/E1-E10/E1-backend-foundation/F1.9-harness-and-guardrails.md) | Start the API against a temporary state directory and inspect its runtime tree, log and problem responses. |
| 3. Fixture library | [F1.4](epics/E1-E10/E1-backend-foundation/F1.4-apollo-db.md) → [F1.5](epics/E1-E10/E1-backend-foundation/F1.5-beets-actor.md) | Migrate an empty database and scan, query and page a generated library through the actor. |
| 4. Jobs and status | [F1.6](epics/E1-E10/E1-backend-foundation/F1.6-jobs-and-events.md) → [F1.7](epics/E1-E10/E1-backend-foundation/F1.7-status-and-capabilities.md) → [F2.2](epics/E1-E10/E2-frontend-foundation/F2.2-generated-client.md) → [F2.3](epics/E1-E10/E2-frontend-foundation/F2.3-live-state.md) | Run a fixture scan job, observe its events, and verify that Angular can read typed status and consume the stream. |
| 5. Reversible writes | [F1.8](epics/E1-E10/E1-backend-foundation/F1.8-audit-and-trash.md) | Audit and undo a tag write on a disposable fixture. |
| 6. Navigation shell | [F2.6](epics/E1-E10/E2-frontend-foundation/F2.6-frontend-guardrails.md) → [F2.5](epics/E1-E10/E2-frontend-foundation/F2.5-shell-and-routes.md), after its ngkit prerequisites | Open empty routes by URL and from navigation, and see the live connection and job state in the shell. |

<!-- BEGIN derived board -->

## Releases

| Release | Status | Features |
| -- | -- | -- |
| [Release 1 — Connected home and backend runtime](../releases/release-1/index.md) | in progress | 37 Active · 1 New · 57 Closed |

## Backlog

Features with no Iteration, by State and epic.

### Deferred

| Epic | Features | Entry criteria |
| -- | -- | -- |
| [E12 — Home, status and settings](epics/E11-E20/E12-home-status-settings/index.md) | [F12.6](epics/E11-E20/E12-home-status-settings/F12.6-editable-settings.md) | Per feature; see the epic. |

<!-- END derived board -->

Ideas not yet agreed as work are parked in the [ideas list](ideas/index.md).

Every epic, by number, is on [the epic list](epics/index.md).

## Conventions

- **Taxonomy.** Epic `E<n>` → feature `F<n>.<m>` → story `S<n>.<m>.<k>`. The
  prefix chain locates a bare ID without a lookup. IDs are permanent once a
  commit names them or work starts; a `New` item no commit names takes its new
  parent's next ID when it moves. Gaps are fine.
- **Every piece of work is an epic**, closed work included. There is no build
  log.
- **State lives on the work.** Epics and features carry `State` in a metadata
  table, stories on a `**State:**` line: `New`, `Active`, `Closed` or
  `Removed`. The board above is derived from them, never a second copy.
- **A feature's `Iteration` is its release.** A release page's Scope table is
  derived from it, so moving a feature edits only the feature.
- **A story is closed when its acceptance holds.** Each story carries an
  `**Acceptance:**` list of observable results, and the tests that prove it
  belong in that list.
- **A feature states its predecessors and its acceptance**: a `Predecessors`
  row, and, when it has several stories, a `## Acceptance` block that
  exercises every story and fails loudly.
- **Ideas are a parking lot.** An idea not yet agreed as work is a row in
  `ideas/index.md`, with no ID and no state, and a page beside it when the row
  is not enough. Agreed work that is not ready is tagged `deferred`, with
  entry criteria.
- **Design lives with the work** — a `## Design` section on the feature, or the
  epic's `design.md`. Current behaviour belongs in
  [architecture](../architecture/index.md).
- **Decisions are ADRs**, one file per topic, revised in place with a dated line
  under `## Background` when they change — see [the log](../adr/index.md).
- **Open questions live on the feature or epic they block.** Answered, a
  question becomes an ADR or a rejected option recorded on the feature, and
  leaves the page.
