# E10 — Trim and replace

|  |  |
| -- | -- |
| **State** | New |

<!-- BEGIN derived features -->

| Feature | State | Iteration | Stories |
| -- | -- | -- | -- |
| [F10.1 — Trim](F10.1-trim.md) | New | release-1 | — |
| [F10.2 — Replace](F10.2-replace.md) | New | release-1 | — |

<!-- END derived features -->

Cutting a track's start and end, and replacing a track's audio from a local path
or a URL behind a quality gate. At parity with old apollo, for library tracks
and for inbox files. Both are jobs and both are panels of the one E4 media
editor, so replace is available on the inbox target as well.

Builds on: [E1](../E1-backend-foundation/index.md),
[E4](../E4-shared-domain-components/index.md),
[ADR-0007](../../../../adr/ADR-0007.md),
[ADR-0009](../../../../adr/ADR-0009.md),
[ADR-0018](../../../../adr/ADR-0018.md),
[ADR-0020](../../../../adr/ADR-0020.md).

## Open questions

- The media editor already shows the Trim and Replace tabs, disabled with a
  reason, for library tracks. F10.1 and F10.2 enable them.
