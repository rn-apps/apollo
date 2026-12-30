# API

Built by: E1

The API is `rn_forge.fastapi.FastApiApp` at `/v1`, served on `127.0.0.1` with no
auth and no CORS ([ADR-0020](../adr/ADR-0020.md)). The browser reaches it
same-origin through the dev proxy. The interactive schema is at `/openapi.json`.

## Surface

Paths are relative to `/v1`. Deprecated routes of the old app (`/searches*`,
`/playlists/from-search`, `/apple/import-playlist`) are not ported
([ADR-0015](../adr/ADR-0015.md)). Every mutating route accepts `dry_run`
([ADR-0009](../adr/ADR-0009.md)).

The dry run of `POST /apple/import-playlists` reads the export named by
`xmlPath`, else `APOLLO_MUSIC_XML_PATH`, else asks Music.app for a new one. It
returns the playlists that would be created or changed and, as refusals, the
tracks apollo does not have. Applying its token queues an `apple_sync` job that
reads the same file.

`POST /apple/push-playlist` takes `playlistId`, `dryRun` and `planToken`. The
dry run says whether a Music.app playlist is created or refilled; applying it
answers `playlist`, `sent`, `added`, `unmatched` and `batchId`. It refills only
the playlist whose persistent id apollo holds, never deletes one, and cannot be
undone from apollo ([ADR-0017](../adr/ADR-0017.md)).

| Area | Routes |
| -- | -- |
| Tracks | `GET /tracks`, `GET /tracks/{id}`, `GET /tracks/{id}/audio`, `PATCH /tracks/{id}`, `POST /tracks/bulk-edit`, `POST /tracks/common-tags`, `POST /tracks/{id}/clean-tags`, `GET /tracks/{id}/check` |
| Albums, facets | `GET /albums`, `GET /albums/{id}/tracks`, `GET /fields`, `GET /facets/{field}` |
| Artwork | `GET`, `PUT`, `DELETE /tracks/{id}/artwork`; `PUT /albums/{id}/artwork`; `GET`, `PUT`, `DELETE /inbox/artwork` |
| Annotations | `GET`, `POST /annotations/artists/{name}`; `GET`, `POST /annotations/albums/{key}`; `GET /annotations/orphans`; `POST /annotations/relink`; `DELETE /annotations/{kind}/{key}`; writes are dry-run first |
| Inbox, intake | `GET`, `DELETE /inbox`; `GET /inbox/audio`; `GET /inbox/probe`; `POST /inbox/edit`, `/inbox/clean-tags`, `/inbox/common-tags`, `/inbox/bulk-edit`, `/inbox/promote`, `/inbox/trim`, `/inbox/replace`; `POST /intake/onboard` |
| Proposals | `POST /proposals` (targets `inbox:<path>` or `track:<id>`; sources `filename`, `infojson`, `path`), `POST /proposals/accept` |
| Trim, replace | `POST /tracks/{id}/trim`, `POST /tracks/{id}/replace` |
| Relocate | `POST /relocate/plan`, `POST /relocate/apply` |
| Checks | `GET /errors`, `GET /errors/summary`, `POST /errors/recheck` |
| Jobs | `POST /jobs`, `GET /jobs`, `GET /jobs/{id}`, `POST /jobs/{id}/cancel`, `GET /jobs/worker`, `POST /jobs/worker/{pause,resume}` |
| Events | `GET /events` ([Jobs and events](jobs-and-events.md#the-event-stream)) |
| Playlists | static (stored track ids) or smart (a stored query); `GET`, `POST /playlists`; `GET`, `PATCH`, `DELETE /playlists/{id}`; `GET /playlists/{id}/tracks`; `POST /playlists/{id}/tracks` and `/tracks/remove`; `POST /playlists/{id}/export`; writes are dry-run first |
| Apple Music | `GET /apple/status`, `GET /apple/stats` (paged), `GET /apple/reconcile`, `POST /apple/import-stats`, `POST /apple/import-playlists`, `POST /apple/push-playlist` |
| Audit and maintenance | `GET /audit`, `GET /audit/batches`, `POST /audit/batches/{id}/undo`; `GET /maintenance`, `GET /maintenance/config`, `GET /maintenance/logs/{name}`, `POST /maintenance/caches/rebuild`; `POST /maintenance/history/prune`, `POST /maintenance/trash/empty` |
| System | `GET /status`, `POST /status/refresh`, `GET /dashboard`, `GET`, `PATCH /settings` |

`GET /audit` filters by `batchId` and `itemId`, and `GET /audit/batches` by
`jobId`.

The kit adds `GET /livez` and `GET /readyz` at the root, outside `/v1`.
`/health` and the `/api/v1` prefix are gone. Status refresh is
`POST /status/refresh` (F1.7); the prune and empty-trash routes are E14's.
`GET /maintenance/logs/{name}` takes only a log name the overview lists, and
`GET /maintenance/config` redacts secret-looking values.

Long operations return 202 with `jobId` and run as jobs. Synchronous exceptions
are the inbox path-backed bulk edits and proposals accept for inbox files
([ADR-0018](../adr/ADR-0018.md)), and single-item tag edits.

Inbox rows carry `source` and `jobId`, read from the file's `.info.json`
sidecar; both are null without one.

`GET /inbox` takes `q` as plain words over file name, title, artist and album,
plus `field:value` terms for title, artist, album, albumartist, genres and year.
It is not a beets query and never fails to parse.

## Problems

Errors are RFC 9457 `application/problem+json`. `ApolloError` subclasses carry a
stable hyphenated `code` and a `status_code`, and are registered with
`register_hierarchy`. `ApolloError` subclasses the kit's `ProblemError`: a class
publishes only the `error_data` members named in its `wire_fields`, camelCased,
and only below 500.

| Field | Content |
| -- | -- |
| `type` | `/problems/<code>` |
| `title`, `status`, `detail` | from the registry and the exception |
| extensions | the `error_data` members named in the class's `wire_fields`, for example the refusal reason of a relocation |
| `traceId` | the kit's trace id, in place of the old `X-Request-ID` |

The hierarchy is the 13 subclasses, codes hyphenated: `file-missing`,
`write-failed`, `artwork-fetch`, `artwork-invalid-image`, `job-failed`,
`icloud-sync-active`, `invalid-source`, `inbox-preview-stale`, `trim-range`,
`trim-result-too-short`, `capability-unavailable`, `invalid-query` and
`plan-stale`, with `internal-error` for the base. The kit supplies three more:
`NotFound` (`not-found` 404), `DomainConflict` (`conflict` 409) and
`ValidationFailed` (`validation-error` 422). Every class sets `code` and
`status_code`. Request validation failures map to the kit's validation problem
with field errors. An unhandled exception is a 500 problem with no detail, and
5xx responses are logged with their traceback through `log_server_errors`.

Content-check failures (missing tags, path and tag disagreement, unreadable
stream, missing file) are data in `track_check`, not exceptions. The client
matches on `type` through ngkit's problem helpers.

## Paging

Every list answers in the kit's cursor shape,
`{items, nextPageToken, totalSize}`, and takes `pageSize` and `pageToken`
([ADR-0020](../adr/ADR-0020.md)). `pageSize` is clamped to 500, never rejected.

| List | Source | Page token |
| -- | -- | -- |
| Tracks, albums, inbox | beets | apollo's own: the next offset into beets SQL, bound to `q`, `sort` and the route's own filters |
| Jobs, audit, playlists | `apollo.db` | the kit's keyset token; on jobs also bound to `q` |

`GET /jobs` takes `q`: `type:`, `status:`, `error:`, `queued:` and `started:`
terms (dates in the server's time zone); other words match the type or error.

The kit's `keyset` serves SQLAlchemy selects only, so beets lists carry their
own token, built in `index/paging`
([F1.5](../specs/epics/E1-E10/E1-backend-foundation/F1.5-beets-actor.md)). They
always return `totalSize`, which `fetch_page` counts with the page. A malformed
beets token, or one presented with a different `q` or `sort`, answers the kit's
400 `InvalidCursor` problem. Beets routes read `pageToken` through apollo's own
dependency, because the kit's `page_params` decodes only the kit's tokens. Pages
follow the API's casing rule like every body: camelCase on the wire, snake_case
in Python, through `rn_forge.web.WireModel`. Beets fields are camelCased too,
for example `mb_artistid` is `mbArtistid` (pykit rule
`casing.response-bodies-are-camel-case`).

## Artwork

Art is served by `GET /tracks/{id}/artwork` with a content type, a strong `ETag`
and thumbnails, and is never inlined in a list. The track DTO carries
`hasArtwork` as `bool | None`. `GET /tracks/{id}?artwork=true` is the one opt-in
for inline bytes ([ADR-0011](../adr/ADR-0011.md)).

`PUT` and `DELETE /tracks/{id}/artwork` change it. `PUT` is multipart (`file` or
`url`, `dryRun`, `planToken`) and takes JPEG or PNG up to 10 MB; `DELETE` takes
`dryRun` and `planToken` in the query. Undo restores the picture only.

## Status

`GET /v1/status` returns the app version, tool versions (ffmpeg, ffprobe,
yt-dlp, osascript), capabilities, worker state, error counts and track counts. A
capability the host lacks, such as trim without ffmpeg or artwork-by-URL while
iCloud Sync Library is active, is reported there with its reason, and the UI
shows the operation disabled with that reason. The same status frame travels on
`/v1/events`.

## Body limit and tracing

The kit's 1 MiB body limit is raised to 25 MiB for artwork uploads. Security
headers stay on. Tracing is the kit's: `traceId` in problems, with no custom
request-id middleware.

## Generated client

TypeScript types are generated from `/openapi.json` by a repo task, committed
under `apps/web`, and never hand-edited. A test fails if the committed types are
stale. The generator is a dev dependency, since pykit has no codegen extra.
Operation ids are deterministic from the kit, which keeps the generated names
stable.
