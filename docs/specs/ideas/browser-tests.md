# Browser tests

[Back to the ideas](index.md)

A small Playwright suite, about five to eight flows, that drives the built app
in a browser against the real API and real files. Apollo edits real music files,
and the unit specs do not exercise the browser, the API and the disk together.

## Flows

- Browse: the library loads, scrolls, filters and opens the side panel.
- Tag edit: save, then check that the file on disk changed.
- Artwork: replace, then check the file.
- Inbox: intake through to the library.
- A rejected write shows an error and leaves the file untouched.
- The 12k-track, 60 fps gate of
  [F15.1](../epics/E11-E20/E15-acceptance-and-cutover/F15.1-gates-on-a-copy.md),
  run locally only: frame timing in CI is unreliable.

Component states, validation and formatting stay in the unit specs. Screenshot
comparisons are out while the UI is still changing.

## Setup

- The real API runs against a throwaway copy of a small fixture library, never
  the real one.
- Chromium only.
- A CI job of its own, outside `task test`.
- `tasks/node.yml` has an internal `e2e` task that nothing calls, and `nx.json`
  sets `e2eTestRunner` to `none`. The public task and the CI job belong in the
  files kiln generates, so kiln has to offer them first.

## Order

1. The harness and the browse flow, as one story in
   [E2](../epics/E1-E10/E2-frontend-foundation/index.md), once the core
   screens settle.
1. Each write flow, with the feature that delivers it, in
   [E6](../epics/E1-E10/E6-tag-editing/index.md),
   [E7](../epics/E1-E10/E7-artwork-and-annotations/index.md) and
   [E8](../epics/E1-E10/E8-inbox-and-intake/index.md).
1. [E15](../epics/E11-E20/E15-acceptance-and-cutover/index.md) reuses the suite
   in its acceptance gates.
