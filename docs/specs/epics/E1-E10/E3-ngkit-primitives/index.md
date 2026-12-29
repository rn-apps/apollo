# E3 — ngkit primitives apollo needs

|  |  |
| -- | -- |
| **State** | Closed |
| **Start Date** | 2026-12-19 |
| **Closed Date** | 2026-12-29 |

<!-- BEGIN derived features -->

| Feature | State | Iteration | Stories |
| -- | -- | -- | -- |
| [F3.1 — Overlays: modal, side panel and confirm](F3.1-overlays.md) | Closed | release-1 | 1 Closed |
| [F3.2 — Form controls](F3.2-form-controls.md) | Closed | release-1 | 1 Closed |
| [F3.3 — Feedback: states, badges, toast and progress](F3.3-feedback.md) | Closed | release-1 | 1 Closed |
| [F3.4 — Toolbar, selection chip and tabs](F3.4-toolbar-and-selection.md) | Closed | release-1 | 1 Closed |
| [F3.5 — Virtual data grid](F3.5-data-grid.md) | Closed | release-1 | 2 Closed |
| [F3.6 — Command palette](F3.6-command-palette.md) | Closed | release-1 | 1 Closed |
| [F3.7 — File drop zone](F3.7-file-drop.md) | Closed | release-1 | 1 Closed |

<!-- END derived features -->

What apollo needs from `@rn-forge/ng-tailwind` (and `@rn-forge/ng`), by
primitive, before its domain components and screens can be built
([ADR-0003](../../../../adr/ADR-0003.md)). **The building happens in ngkit**,
under ngkit's own epics, briefs and releases. This epic is apollo's requirements
list, and the record of which ngkit release apollo adopted each primitive at.

Each feature here has one story: apollo adopts the primitive at an ngkit
release. It closes when that release is pinned (F2.1) and an apollo spec renders
the primitive under apollo's theme. Each feature's requirements section is the
input to ngkit's spec for that primitive. ngkit decides the API, and apollo
records what it adopted.

## Status at 2026-12-13

ngkit shipped every primitive here, and apollo has pinned it since 0.9 through
[S1.11.1](../E1-backend-foundation/F1.11-current-kiln-and-ngkit.md#s1111-current-kiln-ngkit-and-pykit).
Each feature's *Adopted at* section names what apollo imports and where ngkit
differs from the requirements.

| ngkit release | Ships |
| -- | -- |
| 0.7.0 (2026-12-07) | overlays, feedback, form controls, toolbar, selection chip and tabs (ngkit E9), the virtual grid (ngkit E20), and the command registry and palette |
| 0.8.0 (2026-12-09) | file drop zone, theme toggle on `ColorModeService`, dropdown menu; first npm release |
| 0.9.0 (2026-12-12) | packaging only, with no API change |
| 0.10.0 (2026-12-21) | disabled tabs, tooltip, time range, slider; grid column resize and fixed columns |
| 0.11.0 (2026-12-27) | segmented control, popover, single-choice menu items, start-edge drawer; grid row clicks, focused row, row reordering and divider tokens |

## Order apollo needs them

| Order | Feature | Unblocks |
| -- | -- | -- |
| 1 | [F3.1](F3.1-overlays.md) overlays | shell (F2.5), media editor (F4.1), dry-run flow (F4.3) |
| 2 | [F3.3](F3.3-feedback.md) feedback | every screen's empty, loading and error states; job progress (F4.4) |
| 3 | [F3.2](F3.2-form-controls.md) form controls | media editor (F4.1), bulk edit panel (F4.7) |
| 4 | [F3.4](F3.4-toolbar-and-selection.md) toolbar and selection | track workspace (F4.2) |
| 5 | [F3.5](F3.5-data-grid.md) data grid | track workspace (F4.2), every list screen |
| 6 | [F3.6](F3.6-command-palette.md) command palette | shell palette (S2.5.3) |
| 7 | [F3.7](F3.7-file-drop.md) file drop | artwork picker (F4.5) |

## Acceptance as run

At ngkit 0.11.0, on 2026-12-29, `task test` passes with every adoption spec
(`S3.1.1` to `S3.5.2` and `S3.7.1`) and the shell palette's `S2.5.3` specs,
which prove F3.6.
