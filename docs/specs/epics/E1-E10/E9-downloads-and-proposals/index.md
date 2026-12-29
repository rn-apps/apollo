# E9 — Downloads and proposals

|  |  |
| -- | -- |
| **State** | Active |
| **Start Date** | 2026-12-29 |

<!-- BEGIN derived features -->

| Feature | State | Iteration | Stories |
| -- | -- | -- | -- |
| [F9.1 — Single download](F9.1-single-download.md) | Active | release-1 | 2 Closed |
| [F9.2 — Playlist download](F9.2-playlist-download.md) | Active | release-1 | 1 Closed |
| [F9.3 — URL list builder](F9.3-url-list-builder.md) | Active | release-1 | 1 Closed |
| [F9.4 — Tag proposals](F9.4-tag-proposals.md) | Active | release-1 | 1 Closed |
| [F9.5 — Accept proposals](F9.5-accept-proposals.md) | Active | release-1 | 1 New · 1 Closed |

<!-- END derived features -->

Getting audio in with yt-dlp, a single URL or a whole playlist, and turning what
a file's path, filename or retained `.info.json` says into proposed tags that
the user accepts. At parity with old apollo; downloads land in the inbox
([E8](../E8-inbox-and-intake/index.md)) and run as jobs.

Builds on: [E1](../E1-backend-foundation/index.md),
[E4](../E4-shared-domain-components/index.md),
[ADR-0007](../../../../adr/ADR-0007.md),
[ADR-0018](../../../../adr/ADR-0018.md),
[ADR-0020](../../../../adr/ADR-0020.md).
