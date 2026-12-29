# Release 1 — Connected home and backend runtime

|  |  |
| -- | -- |
| **Status** | in progress |
| **Start Date** | 2026-11-18 |

The whole rebuild: every feature of every epic, from the connected home and
backend runtime to acceptance and cutover. The owner tests all of it before the
release is cut.

## Entry criteria

- The checkout has Angular and FastAPI dev tasks and the API liveness route.

## Scope

<!-- BEGIN derived scope -->

| Feature | Epic | State |
| -- | -- | -- |
| [F1.1 — Dependencies, entry point and CI tools](../../specs/epics/E1-E10/E1-backend-foundation/F1.1-dependencies-and-entry.md) | E1 | Closed |
| [F1.2 — Settings, runtime paths and logging](../../specs/epics/E1-E10/E1-backend-foundation/F1.2-settings-and-runtime.md) | E1 | Closed |
| [F1.3 — Errors, paging and the API contract](../../specs/epics/E1-E10/E1-backend-foundation/F1.3-api-contract.md) | E1 | Closed |
| [F1.4 — apollo.db](../../specs/epics/E1-E10/E1-backend-foundation/F1.4-apollo-db.md) | E1 | Closed |
| [F1.5 — The beets actor, projections, paging and snapshots](../../specs/epics/E1-E10/E1-backend-foundation/F1.5-beets-actor.md) | E1 | Closed |
| [F1.6 — Job runtime and event stream](../../specs/epics/E1-E10/E1-backend-foundation/F1.6-jobs-and-events.md) | E1 | Closed |
| [F1.7 — Status, tools and capabilities](../../specs/epics/E1-E10/E1-backend-foundation/F1.7-status-and-capabilities.md) | E1 | Closed |
| [F1.8 — Audit, trash and undo core](../../specs/epics/E1-E10/E1-backend-foundation/F1.8-audit-and-trash.md) | E1 | Closed |
| [F1.9 — Test harness and layering guardrails](../../specs/epics/E1-E10/E1-backend-foundation/F1.9-harness-and-guardrails.md) | E1 | Closed |
| [F1.10 — Errors on pykit's classes](../../specs/epics/E1-E10/E1-backend-foundation/F1.10-errors-on-pykit.md) | E1 | Closed |
| [F1.11 — Current kiln, ngkit 0.9 and pykit floors](../../specs/epics/E1-E10/E1-backend-foundation/F1.11-current-kiln-and-ngkit.md) | E1 | Closed |
| [F1.12 — Retire the starter items route](../../specs/epics/E1-E10/E1-backend-foundation/F1.12-starter-items-route.md) | E1 | Closed |
| [F1.13 — Settings on pykit's `EnvSettings`](../../specs/epics/E1-E10/E1-backend-foundation/F1.13-settings-on-envsettings.md) | E1 | Closed |
| [F1.14 — Library scan job](../../specs/epics/E1-E10/E1-backend-foundation/F1.14-scan-job.md) | E1 | Closed |
| [F1.15 — Logging what apollo does](../../specs/epics/E1-E10/E1-backend-foundation/F1.15-logging.md) | E1 | Active |
| [F2.1 — Web dependencies on current ngkit](../../specs/epics/E1-E10/E2-frontend-foundation/F2.1-web-dependencies.md) | E2 | Closed |
| [F2.2 — Generated API client](../../specs/epics/E1-E10/E2-frontend-foundation/F2.2-generated-client.md) | E2 | Closed |
| [F2.3 — Live state: event stream, status store and invalidation](../../specs/epics/E1-E10/E2-frontend-foundation/F2.3-live-state.md) | E2 | Closed |
| [F2.4 — apollo theme over ngkit tokens](../../specs/epics/E1-E10/E2-frontend-foundation/F2.4-theme.md) | E2 | Closed |
| [F2.5 — Shell, navigation, routes and URL state](../../specs/epics/E1-E10/E2-frontend-foundation/F2.5-shell-and-routes.md) | E2 | Closed |
| [F2.6 — Frontend layering lint](../../specs/epics/E1-E10/E2-frontend-foundation/F2.6-frontend-guardrails.md) | E2 | Closed |
| [F2.7 — Branded home with a live API check](../../specs/epics/E1-E10/E2-frontend-foundation/F2.7-connected-home.md) | E2 | Closed |
| [F2.8 — Old apollo's look in the shell](../../specs/epics/E1-E10/E2-frontend-foundation/F2.8-old-apollo-look.md) | E2 | Active |
| [F2.9 — Consistency pass](../../specs/epics/E1-E10/E2-frontend-foundation/F2.9-consistency-pass.md) | E2 | Active |
| [F3.1 — Overlays: modal, side panel and confirm](../../specs/epics/E1-E10/E3-ngkit-primitives/F3.1-overlays.md) | E3 | Closed |
| [F3.2 — Form controls](../../specs/epics/E1-E10/E3-ngkit-primitives/F3.2-form-controls.md) | E3 | Closed |
| [F3.3 — Feedback: states, badges, toast and progress](../../specs/epics/E1-E10/E3-ngkit-primitives/F3.3-feedback.md) | E3 | Closed |
| [F3.4 — Toolbar, selection chip and tabs](../../specs/epics/E1-E10/E3-ngkit-primitives/F3.4-toolbar-and-selection.md) | E3 | Closed |
| [F3.5 — Virtual data grid](../../specs/epics/E1-E10/E3-ngkit-primitives/F3.5-data-grid.md) | E3 | Closed |
| [F3.6 — Command palette](../../specs/epics/E1-E10/E3-ngkit-primitives/F3.6-command-palette.md) | E3 | Closed |
| [F3.7 — File drop zone](../../specs/epics/E1-E10/E3-ngkit-primitives/F3.7-file-drop.md) | E3 | Closed |
| [F4.1 — Media editor side panel](../../specs/epics/E1-E10/E4-shared-domain-components/F4.1-media-editor.md) | E4 | Closed |
| [F4.2 — Track workspace](../../specs/epics/E1-E10/E4-shared-domain-components/F4.2-track-workspace.md) | E4 | Active |
| [F4.3 — Dry-run flow](../../specs/epics/E1-E10/E4-shared-domain-components/F4.3-dry-run-flow.md) | E4 | Closed |
| [F4.4 — Job progress](../../specs/epics/E1-E10/E4-shared-domain-components/F4.4-job-progress.md) | E4 | Closed |
| [F4.5 — Artwork picker](../../specs/epics/E1-E10/E4-shared-domain-components/F4.5-artwork-picker.md) | E4 | Closed |
| [F4.6 — Facet view](../../specs/epics/E1-E10/E4-shared-domain-components/F4.6-facet-view.md) | E4 | Closed |
| [F4.7 — Bulk edit panel](../../specs/epics/E1-E10/E4-shared-domain-components/F4.7-bulk-edit-panel.md) | E4 | Closed |
| [F4.8 — Formatting](../../specs/epics/E1-E10/E4-shared-domain-components/F4.8-formatting.md) | E4 | Closed |
| [F4.9 — Details panel](../../specs/epics/E1-E10/E4-shared-domain-components/F4.9-details-panel.md) | E4 | Active |
| [F5.1 — Songs grid](../../specs/epics/E1-E10/E5-library-browse/F5.1-songs-grid.md) | E5 | Active |
| [F5.2 — Search and fields](../../specs/epics/E1-E10/E5-library-browse/F5.2-search-and-fields.md) | E5 | Closed |
| [F5.3 — Albums](../../specs/epics/E1-E10/E5-library-browse/F5.3-albums.md) | E5 | Active |
| [F5.4 — Artists, genres and composers](../../specs/epics/E1-E10/E5-library-browse/F5.4-facet-drilldowns.md) | E5 | Active |
| [F5.5 — Column manager](../../specs/epics/E1-E10/E5-library-browse/F5.5-column-manager.md) | E5 | Closed |
| [F5.6 — Audio preview](../../specs/epics/E1-E10/E5-library-browse/F5.6-audio-preview.md) | E5 | Closed |
| [F6.1 — Single track edit](../../specs/epics/E1-E10/E6-tag-editing/F6.1-single-track-edit.md) | E6 | Closed |
| [F6.2 — Bulk edit](../../specs/epics/E1-E10/E6-tag-editing/F6.2-bulk-edit.md) | E6 | Closed |
| [F6.3 — Common tags](../../specs/epics/E1-E10/E6-tag-editing/F6.3-common-tags.md) | E6 | Closed |
| [F6.4 — Clean tags](../../specs/epics/E1-E10/E6-tag-editing/F6.4-clean-tags.md) | E6 | Closed |
| [F6.5 — Identity editor](../../specs/epics/E1-E10/E6-tag-editing/F6.5-identity-editor.md) | E6 | Closed |
| [F6.6 — Album edit](../../specs/epics/E1-E10/E6-tag-editing/F6.6-album-edit.md) | E6 | Closed |
| [F7.1 — Track artwork editing](../../specs/epics/E1-E10/E7-artwork-and-annotations/F7.1-track-artwork.md) | E7 | Active |
| [F7.2 — Album artwork](../../specs/epics/E1-E10/E7-artwork-and-annotations/F7.2-album-artwork.md) | E7 | Closed |
| [F7.3 — Inbox artwork editing](../../specs/epics/E1-E10/E7-artwork-and-annotations/F7.3-inbox-artwork.md) | E7 | Closed |
| [F7.4 — Artist annotations](../../specs/epics/E1-E10/E7-artwork-and-annotations/F7.4-artist-annotations.md) | E7 | Active |
| [F7.5 — Album annotations](../../specs/epics/E1-E10/E7-artwork-and-annotations/F7.5-album-annotations.md) | E7 | Active |
| [F7.6 — Orphans and relink](../../specs/epics/E1-E10/E7-artwork-and-annotations/F7.6-orphans-and-relink.md) | E7 | Active |
| [F7.7 — Showing track artwork](../../specs/epics/E1-E10/E7-artwork-and-annotations/F7.7-showing-artwork.md) | E7 | Closed |
| [F8.1 — Inbox listing](../../specs/epics/E1-E10/E8-inbox-and-intake/F8.1-inbox-listing.md) | E8 | Active |
| [F8.2 — Staged edits](../../specs/epics/E1-E10/E8-inbox-and-intake/F8.2-staged-edits.md) | E8 | Active |
| [F8.3 — Tag check gates](../../specs/epics/E1-E10/E8-inbox-and-intake/F8.3-tag-check-gates.md) | E8 | Active |
| [F8.4 — Promotion](../../specs/epics/E1-E10/E8-inbox-and-intake/F8.4-promotion.md) | E8 | Active |
| [F8.5 — External folder onboarding](../../specs/epics/E1-E10/E8-inbox-and-intake/F8.5-external-onboarding.md) | E8 | Active |
| [F9.1 — Single download](../../specs/epics/E1-E10/E9-downloads-and-proposals/F9.1-single-download.md) | E9 | Active |
| [F9.2 — Playlist download](../../specs/epics/E1-E10/E9-downloads-and-proposals/F9.2-playlist-download.md) | E9 | Active |
| [F9.3 — URL list builder](../../specs/epics/E1-E10/E9-downloads-and-proposals/F9.3-url-list-builder.md) | E9 | Closed |
| [F9.4 — Tag proposals](../../specs/epics/E1-E10/E9-downloads-and-proposals/F9.4-tag-proposals.md) | E9 | Closed |
| [F9.5 — Accept proposals](../../specs/epics/E1-E10/E9-downloads-and-proposals/F9.5-accept-proposals.md) | E9 | Active |
| [F10.1 — Trim](../../specs/epics/E1-E10/E10-trim-and-replace/F10.1-trim.md) | E10 | Active |
| [F10.2 — Replace](../../specs/epics/E1-E10/E10-trim-and-replace/F10.2-replace.md) | E10 | Active |
| [F11.1 — Track checks cache](../../specs/epics/E11-E20/E11-checks-and-relocation/F11.1-track-checks-cache.md) | E11 | Closed |
| [F11.2 — Errors page](../../specs/epics/E11-E20/E11-checks-and-relocation/F11.2-errors-page.md) | E11 | Active |
| [F11.3 — Recheck](../../specs/epics/E11-E20/E11-checks-and-relocation/F11.3-recheck.md) | E11 | Closed |
| [F11.4 — Update tags from path](../../specs/epics/E11-E20/E11-checks-and-relocation/F11.4-update-tags-from-path.md) | E11 | Closed |
| [F11.5 — Relocate plan and apply](../../specs/epics/E11-E20/E11-checks-and-relocation/F11.5-relocate-plan-apply.md) | E11 | Active |
| [F12.1 — Home dashboard](../../specs/epics/E11-E20/E12-home-status-settings/F12.1-home-dashboard.md) | E12 | Active |
| [F12.2 — Health and capabilities](../../specs/epics/E11-E20/E12-home-status-settings/F12.2-health-and-capabilities.md) | E12 | Closed |
| [F12.3 — Settings page](../../specs/epics/E11-E20/E12-home-status-settings/F12.3-settings-page.md) | E12 | Closed |
| [F12.5 — Jobs page](../../specs/epics/E11-E20/E12-home-status-settings/F12.5-jobs-page.md) | E12 | Active |
| [F13.1 — Static playlists](../../specs/epics/E11-E20/E13-playlists-and-apple-music/F13.1-static-playlists.md) | E13 | Active |
| [F13.2 — Smart playlists](../../specs/epics/E11-E20/E13-playlists-and-apple-music/F13.2-smart-playlists.md) | E13 | Closed |
| [F13.3 — Reorder](../../specs/epics/E11-E20/E13-playlists-and-apple-music/F13.3-reorder.md) | E13 | Closed |
| [F13.4 — Export](../../specs/epics/E11-E20/E13-playlists-and-apple-music/F13.4-export.md) | E13 | Closed |
| [F13.5 — Apple stats import](../../specs/epics/E11-E20/E13-playlists-and-apple-music/F13.5-apple-stats-import.md) | E13 | Active |
| [F13.6 — Playlist import job](../../specs/epics/E11-E20/E13-playlists-and-apple-music/F13.6-playlist-import-job.md) | E13 | Active |
| [F13.7 — Push to Music.app](../../specs/epics/E11-E20/E13-playlists-and-apple-music/F13.7-push-to-apple.md) | E13 | Active |
| [F14.1 — Audit log](../../specs/epics/E11-E20/E14-audit-and-maintenance/F14.1-audit-log.md) | E14 | Closed |
| [F14.2 — Batch undo](../../specs/epics/E11-E20/E14-audit-and-maintenance/F14.2-batch-undo.md) | E14 | Closed |
| [F14.3 — History page](../../specs/epics/E11-E20/E14-audit-and-maintenance/F14.3-history-page.md) | E14 | Active |
| [F14.4 — Maintenance page](../../specs/epics/E11-E20/E14-audit-and-maintenance/F14.4-maintenance-page.md) | E14 | Active |
| [F14.5 — Prune and empty trash](../../specs/epics/E11-E20/E14-audit-and-maintenance/F14.5-prune-and-empty-trash.md) | E14 | Active |
| [F15.1 — Acceptance gates on a copy](../../specs/epics/E11-E20/E15-acceptance-and-cutover/F15.1-gates-on-a-copy.md) | E15 | Active |
| [F15.2 — Gates on the real library](../../specs/epics/E11-E20/E15-acceptance-and-cutover/F15.2-gates-on-the-real-library.md) | E15 | Active |
| [F15.3 — Daily use and retiring the old repo](../../specs/epics/E11-E20/E15-acceptance-and-cutover/F15.3-daily-use-and-retire.md) | E15 | New |

<!-- END derived scope -->

## Decisions

None yet. The theme and health check follow [ADR-0003](../../adr/ADR-0003.md)
and [ADR-0020](../../adr/ADR-0020.md).

## Breaking changes

None.

## Progress

The connected home is closed: the owner walked through connection and recovery
in the browser on 2026-11-19, and the palette check moved to F2.5. The backend
runtime follows the
[foundation sequence](../../specs/index.md#foundation-sequence): F1.1, F1.2,
F1.3, then F1.9.

On 2026-12-28 the owner put every remaining feature on this release. Of those,
only F3.7 and F4.5 have stories; the others need theirs written before work on
them starts.

## Commits

```sh
git log --oneline -E --grep='([FS]2\.(1|4|7)|[FS]1\.(1|2|3|9))(\.|[^0-9]|$)'
```

## Exit criteria

- All scoped stories meet their acceptance and `task validate` passes.
- The owner has tested every scoped feature.
- The owner verifies the live API connection, the unavailable state and recovery
  through Retry.
- The owner starts the API against a temporary state directory and inspects its
  runtime tree, log and problem responses.
