# E8 — Inbox and intake

|  |  |
| -- | -- |
| **State** | Active |
| **Start Date** | 2026-12-27 |

<!-- BEGIN derived features -->

| Feature | State | Iteration | Stories |
| -- | -- | -- | -- |
| [F8.1 — Inbox listing](F8.1-inbox-listing.md) | Active | release-1 | 2 New · 2 Closed |
| [F8.2 — Staged edits](F8.2-staged-edits.md) | Active | release-1 | 2 New · 2 Closed |
| [F8.3 — Tag check gates](F8.3-tag-check-gates.md) | Active | release-1 | 1 New · 1 Closed |
| [F8.4 — Promotion](F8.4-promotion.md) | Active | release-1 | 2 New · 2 Closed |
| [F8.5 — External folder onboarding](F8.5-external-onboarding.md) | Active | release-1 | 1 New · 1 Closed |

<!-- END derived features -->

The path-backed staging area where new files wait before they join the library:
listing, staged edits, tag check gates, promotion into the library and
Music.app, and copy-only onboarding of external folders. At parity with old
apollo; the inbox is the same track workspace and media editor as the library,
configured for staged files.

**Order.** Shared pieces come first:
[F7.7](../E7-artwork-and-annotations/F7.7-showing-artwork.md) (artwork),
[F4.9](../E4-shared-domain-components/F4.9-details-panel.md) (details panel) and
[F4.2](../E4-shared-domain-components/F4.2-track-workspace.md) (click behaviour
and list look). Then F8.1, S8.3.1, F8.2, S8.3.2, F8.4; F8.5 any time after F8.1.
Reading tags from file names is
[F9.4](../E9-downloads-and-proposals/F9.4-tag-proposals.md) and
[F9.5](../E9-downloads-and-proposals/F9.5-accept-proposals.md); downloading is
[F9.1](../E9-downloads-and-proposals/F9.1-single-download.md).

Builds on: [E1](../E1-backend-foundation/index.md),
[E2](../E2-frontend-foundation/index.md),
[E4](../E4-shared-domain-components/index.md),
[ADR-0009](../../../../adr/ADR-0009.md),
[ADR-0014](../../../../adr/ADR-0014.md),
[ADR-0017](../../../../adr/ADR-0017.md),
[ADR-0018](../../../../adr/ADR-0018.md),
[ADR-0020](../../../../adr/ADR-0020.md).
