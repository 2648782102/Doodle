# Architecture

Doodle is a local-first shared infinite canvas. The repository builds two distribution paths from the same source: the npm CLI/direct MCP server and a desktop-only Codex plugin with a bundled stdio server. Compatible MCP Apps hosts may render its interactive canvas beside the agent conversation as an optional enhancement; the host retains its existing chat surface. Capable hosts also receive the board's final-state delta in that conversation's model context. A standalone local HTTP page provides the same canvas when the host does not render MCP Apps. Both views and the AI tools share one independent version 1 board state file with optional extended object fields.

## Source layout

```text
src/
├── index.ts                    MCP stdio and HTTP lifecycle
├── server.ts                   composition root; four tools
├── board/
│   ├── model/                  ring 0 — Board v1, no I/O and no transport
│   │   ├── types.ts            persisted shapes and tool inputs (types only)
│   │   ├── limits.ts           bounded limits and enum members
│   │   ├── size.ts             geometry bounds shared by writes and persisted state
│   │   ├── validate.ts         parseBoard, normalizeItem, strict predicates
│   │   ├── board.ts            construction and item-level mutation
│   │   ├── digest.ts           deterministic visual summary for agents
│   │   ├── fingerprint.ts      value-ordered, key-ordered stable serialisation
│   │   ├── diff.ts             object-level diff between two boards
│   │   ├── diagnose.ts         isolated/overlapping object diagnosis
│   │   └── clock.ts            time and identity generation
│   ├── errors.ts               ring 0 — validation, revision, and empty-write errors
│   ├── diagram/                ring 1 — deterministic diagram authoring
│   │   ├── recipe.ts           expand high-level intent into nodes and edges
│   │   ├── layout.ts           deterministic placement for flow/timeline/compare/matrix
│   │   └── generate.ts         materialise a diagram into Board v1 items
│   ├── layout/arrange.ts       ring 1 — arrange existing objects, including architecture layers
│   ├── canvas/                 ring 1 — Excalidraw projection, split by direction
│   │   ├── types.ts            structural Excalidraw shapes
│   │   ├── theme.ts            per-theme ink and fill decisions
│   │   ├── primitives.ts       shared numeric/text helpers
│   │   ├── engine.ts           CanvasEngine seam; insurance, not a plan
│   │   ├── to-excalidraw.ts    Board v1 → scene
│   │   └── from-excalidraw.ts  scene → Board v1
│   ├── svg/render.ts           ring 1 — board → standalone SVG snapshot
│   ├── view/                   ring 1 — pure agent-facing projections
│   │   ├── agent-view.ts       agent payload without canvas fidelity
│   │   ├── app-context.ts      final-state delta and bounded model context
│   │   └── handoff.ts          human-attributed share of a delta
│   ├── client/viewport-memory.ts  ring 1 — per-board camera in browser storage
│   ├── state/                  ring 2 — disk and process memory
│   │   ├── store.ts            atomic board.json persistence and revision sync
│   │   ├── mutex.ts            cross-process board write lock
│   │   ├── image-store.ts      image bytes externalised out of board JSON
│   │   ├── revision-cache.ts   bounded recent boards for delta reads
│   │   └── state-watch.ts      re-broadcast writes made by another process
│   ├── library/                ring 2 — named board snapshots
│   │   ├── schema.ts           index shape and strict validation
│   │   └── store.ts            atomic persistence under a mutex
│   ├── project/                ring 2 — read-only project context
│   │   ├── scan.ts             bounded workspace path/evidence scan
│   │   └── diagram.ts          ready-to-draw draft from a scan
│   ├── write/                  ring 3 — the one write pipeline
│   │   ├── commit.ts           shared MCP/HTTP commit, merge, and guard
│   │   └── conflict.ts         object-level conflict resolution and 409 payload
│   ├── mcp/                    ring 4 — tool surface
│   │   ├── context.ts          what a tool receives from the running server
│   │   ├── instructions.ts     MCP initialization guidance for agents
│   │   ├── schemas.ts          input schemas for the four tools
│   │   ├── presentation.ts     response projection and agent payloads
│   │   ├── tools.ts            composition only
│   │   └── tools/              one module per tool
│   ├── http/                   ring 4 — local API surface
│   │   ├── server.ts           local board API, HTML, and WebSocket updates
│   │   ├── security.ts         loopback Host/Origin and asset path boundary guards
│   │   ├── templates.ts        canvas template lookup, caching, and token substitution
│   │   └── assets.ts           Excalidraw bundle delivery and cache policy
│   ├── types.ts                public barrel over kernel + derive
│   ├── excalidraw-adapter.ts   public barrel over canvas/
│   ├── library.ts              public barrel over library/
│   └── index.ts                board module entrypoint (composition surface)
├── infra/
│   ├── config.ts               PREVIEW_HOST / PREVIEW_PORT / OUTPUT_DIR / workspace
│   ├── logger.ts               stderr-only logger
│   ├── project-workspace.ts    plugin-safe workspace resolution
│   ├── workspace.ts            DOODLE_WORKSPACE_ROOT resolution
│   ├── version.ts              package version read
│   └── templates/
│       ├── excalidraw.html     Excalidraw-only standalone and embedded canvas
│       ├── excalidraw-app.tsx  canvas entrypoint wiring the React canvas
│       ├── sw.ts               service worker: offline shell + chunk-graph precache
│       ├── client/
│       │   ├── transport.ts    one façade over HTTP, host bridge, fallback draw
│       │   ├── reconnect.ts    backoff, then a 15 s heartbeat that never stops
│       │   ├── board-cache.ts  IndexedDB copy of each board
│       │   ├── boot-source.ts  cold-boot source choice and reconciliation
│       │   ├── pending-edits.ts   unsent base + edited board, across a reload
│       │   ├── three-way-merge.ts per-object merge of an offline edit
│       │   ├── recover-edits.ts   run that merge on boot and on reconnect
│       │   ├── write-recovery.ts  conflict surface, live and recovered
│       │   └── canvas-* · library-* · sync-state · theme · banner · shortcuts · types
│       └── liquid-glass.ts     per-pane SVG refraction filters for the chrome
plugins/doodle/                 compatibility manifest, MCP config, skill, assets
.agents/plugins/                repository-scoped plugin marketplace
scripts/setup-codex.mjs         one-command local Codex plugin install and first-use guide
scripts/build.mjs               copies HTML and bundles the optional MCP Apps client
scripts/build-plugin.mjs        bundles the self-contained plugin server and templates
scripts/plugin-check.mjs        validates plugin manifests, skill, marketplace, and build output
```

There is no `src/domain/` workbench model, Mermaid renderer, session store, proposal store, or legacy panel template in `0.8.0`. The plugin uses only the supported Codex compatibility layout; generated `.doodle-plugin/` output is ignored.

## Layering rules

Dependencies point inward, and the rule is enforced as a *direction*, not a file
tree. `src/board` is arranged in five rings; a module may import from its own
ring or an inner one, never outward. `scripts/repo-check.mjs` walks the real
import graph and fails on the first outward edge.

| Ring | Directories | May import | Owns |
|---|---|---|---|
| 0 kernel | `model/`, `errors.ts` | kernel | Board v1 shapes, limits, validation, pure mutation, fingerprinting, diffing |
| 1 derive | `diagram/`, `layout/`, `canvas/`, `svg/`, `view/`, `client/` | kernel, derive | Pure projections of a board: placement, Excalidraw/SVG rendering, agent/handoff views, browser viewport memory |
| 2 state | `state/`, `library/`, `project/` | kernel, derive, state | Anything that touches disk or process memory: store, mutex, image files, revision cache, file watcher, saved-board library, read-only project scan |
| 3 app | `write/` | rings 0–2 | The one write pipeline and object-level conflict resolution shared by every entry point |
| 4 transport | `mcp/`, `http/` | rings 0–3 | The two front doors: the MCP tool surface and the local HTTP + WebSocket canvas |

Two invariants used to be violated and are now guarded:

- **Conflict resolution is write-path logic, not HTTP.** `reportConflicts` and
  the 409 payload live in `write/conflict.ts`, because the MCP tool path needs
  exactly the same merge decision the browser path does. They previously sat in
  `http/`, so `write/commit.ts` had to import *outward* into transport.
- **The MCP layer declares the canvas port it consumes.** `mcp/context.ts` used
  to import the concrete `BoardHttpServer`. It now declares a `BoardPreviewPort`
  (`broadcast`, `panelUrl`, `getAppHtml`) and `BoardHttpServer` satisfies it
  structurally, so the tool surface names no transport.

`types.ts`, `index.ts`, `excalidraw-adapter.ts`, and `library.ts` are the public
entry points. They re-export across rings by design and are exempt from the ring
check; they remain re-export lists, not implementation, and `scripts/repo-check.mjs`
fails if one grows past 120 lines.

No TypeScript module under `src/` (including `src/board/` and `src/infra/templates/`) may exceed 450 lines. `test/cleanup.test.mjs` reports the offending file so a growing module is a review signal rather than something to discover later.

## Request flows

Three entry points converge on the same write pipeline (`src/board/write/commit.ts`), model, and store:

```text
MCP tool call      → mcp/tools/*          → write/commit → model/* → BoardStore → board.json
browser canvas     → http/server.ts routes       → write/commit → model/* → BoardStore → board.json
standalone preview → http/server.ts routes       → write/commit → model/* → BoardStore → board.json
                                ↓
                        revision cache ──→ get_board(since_revision) delta
                        WebSocket      ──→ canvas reload
```

`BoardStore` serialises every write behind a filesystem mutex and an optimistic
revision check, so concurrent MCP and HTTP writers cannot interleave. Both
surfaces record the committed revision in the shared cache, which is what makes
the delta projection correct regardless of who made the edit.

### Canvas write path

A human gesture does not write immediately: `canvas-sync.ts` holds the finished
scene for 450 ms so a drag is one write rather than thirty. When the timer fires,
the frame is projected against the board that exists *then*, not the one that
existed when the gesture ended, and the diff is computed there. Two failure modes
have to stay fixed together: dropping the write because someone else landed first
(the person's drag disappears while the board still looks saved), and re-projecting
a stale scene (an object the other writer deleted comes back as an addition). The
provenance board is tracked separately from the newest board for exactly that
reason — `rebaseScene` drops only the elements that vanished from the newer one,
and locally created elements are never in the provenance board, so they survive.

`sync-state.ts` turns that into one visible phase — `未保存`, `保存中`, `已保存`,
`已同步`, `等 Agent`, plus `待处理` and `已断线` — and names the path
(`本机页面` / `宿主内嵌`). `已同步` is claimed only after `updateModelContext`
resolves. A rejected write that overlaps another writer raises the conflict
surface instead of a toast: it names the objects and offers `载入最新` or
`保留我的`, never an automatic overwrite.

## MCP surface

Both runtime paths register exactly four tools:

| Tool | Effect | Output |
|---|---|---|
| `get_board` | Reads one shared version 1 board | progressive `FIRST_USE` / `NEXT_STEPS` or `NEXT`, `BOARD_JSON`, `PANEL_URL`, structured board snapshot; drawing guide on an empty board |
| `show_board` | Returns the optional MCP App resource beside the conversation | initial structured board snapshot and interactive UI |
| `draw_board` | Adds items, applies precise updates/removals, arranges objects, generates one complete semantic diagram, and can reject stale app edits by expected revision | revision, counts, authoritative structured snapshot |
| `scan_project` | Reads bounded project paths and evidence | `PROJECT_JSON` and `PROJECT_TEXT` |

All tools are registered through the MCP SDK config API with explicit annotations: `get_board`, `show_board`, and `scan_project` are read-only, non-destructive, and local-scope; `draw_board` is destructive because it can remove or overwrite visual objects. These values are integration-tested and guarded by the offline repository checks.

The optional canvas resource uses `text/html;profile=mcp-app` and is attached to `show_board` and to successful `draw_board` results. `show_board` remains the explicit render tool; the write result also advertises the canvas so compatible hosts automatically show the board after an AI drawing. The app calls `get_board` and `draw_board` through the host bridge, refreshes at a low rate while visible, and sends the revision it has rendered so a concurrent model edit cannot be overwritten. This keeps browser HTTP credentials inside the standalone page while the embedded canvas uses the host's authenticated MCP connection. Text-only hosts retain the complete tool workflow and should call `show_board` after drawing when they support it.

### Host model context bridge

After `app.connect()` inside `src/infra/templates/excalidraw-app.tsx`, the embedded canvas reads `getHostCapabilities()`. When `updateModelContext.text` is available, every newly observed board revision produces one context update. `src/board/view/app-context.ts` compares the current snapshot with the last successfully published snapshot by object ID and stable object fields; its `added`, `updated`, and `removed` arrays contain final object values or removed IDs, never click, drag, or edit events. Because `updateModelContext` overwrites prior context, the request also carries the complete current structured snapshot. The text content is a bounded Chinese projection; `structuredContent` preserves the untruncated final state and fixed read-only safety flags. A failed update is not marked as published, so the next refresh retries the latest delta.

Context updates do not trigger a model turn. If `message.text` is also available, the button is labelled `发给 Agent`. Its click first commits an open text edit and any gesture still waiting out the save debounce, then publishes the latest context and sends `humanDeltaMessage` — the human-attributed readings since the browser's notify anchor, each line prefixed with the object id — through `app.sendMessage({ role: "user" })`. The anchor survives a reload and moves only after a successful send. A host without that capability, and the standalone page, label the same button `复制给 Agent`, copy that text, and say the page cannot push. Neither path dumps the whole board. `get_board` remains the authoritative reread. `test/board-loop.test.mjs` is the deterministic loop; `npm run eval:board-loop` is the optional live model reading and is outside `npm run check`.

No tool opens a browser, writes a project file, launches an IDE, or emits approval credentials. MCP initialization instructions and `get_board` describe the directed-arrow contract and strict-grid workflow.

## Board state

`BoardStore` persists `.doodle/board.json` under the configured output directory through a uniquely named temporary file and atomic rename. A filesystem lock serializes mutations across processes; mutations always read the latest board while holding the lock. Snapshot-based browser edits require the expected revision and fail instead of overwriting a concurrent update. Stale-lock recovery checks the recorded process ID. It can read the legacy `.ai-draw/board.json` under the same output directory once when the new file does not exist.

`SimpleBoard` remains version 1 and contains bounded `items` and `notes`. Existing note data is retained only for persisted-state compatibility and is not exposed in the current tool projection or UI. Items have finite coordinates, one of five simple types, a hex color, a `human` / `ai` author, and timestamps. For `line`, `(x,y)` is the start point and `(x+w,y+h)` is the end point; `w` and `h` are signed endpoint deltas. Other types use `(x,y)` as the top-left corner and positive width/height.

All board mutations are pure functions in `src/board/types.ts`. They validate finite numbers, bound text and collection sizes, reject unknown authors, and raise the board revision once per change. Persisted text is revalidated against the same limits.

## Human HTTP surface

The HTTP server binds to `127.0.0.1` by default and a free loopback port when `PREVIEW_PORT` is unset or `0`. During normal MCP operation, its lifetime is the MCP server process: when the host session or stdio process exits, `PANEL_URL` stops resolving. `npm run preview:board` starts the same HTTP server without registering MCP tools, for an explicit terminal-owned preview that stops with `Ctrl+C`; it installs no background service and adds no tool. MCP stdio is connected first; preview startup failure is logged on stderr and leaves the tools usable. `get_board` reports the active `PANEL_URL`. The standalone and embedded canvas share one template with an on-demand `?` help popover and selection-scoped edit/delete actions; help is never auto-opened, and view preferences live in browser localStorage only. The bundled plugin resolves both templates relative to its own `server/index.mjs`, so the human fallback works even when the host starts it from a project root. The server serves the standalone canvas:

| Endpoint | Purpose |
|---|---|
| `GET /` | Standalone infinite canvas |
| `GET /api/board` | Current version 1 board state |
| `GET /api/board/library` | Local index of editable named board snapshots |
| `POST /api/board/library` | Human-confirmed save/switch/create/rename/duplicate/delete/import/export action |
| `POST /api/board/batch` | Human-confirmed add/update/remove/layout batch |
| `POST /api/board/replace` | Human-confirmed full replacement with preserved identity and revision increment |
| `POST /api/board/items` | Human-confirmed object creation |
| `PATCH /api/board/items/:id` | Human-confirmed object update |
| `DELETE /api/board/items/:id` | Human-confirmed object deletion |
| `GET /api/board/project` | Bounded read-only project structure JSON |
| `GET /api/board/project/text` | Plain-text projection of the same scan |
| `WS /ws` | `board_updated` revision broadcasts |

Non-GET `/api/board/*` requests require the random `X-AI-Draw-Token` injected into the HTML and `confirmedBy: "human"`. The human canvas also sends `If-Match-Revision` equal to its last read board revision; a conflict returns HTTP 409. Legacy clients without the revision header are serialized against the latest state. Oversized JSON returns HTTP 413. The token exists only in the local browser session and never enters persisted state.

## Read-only project scan

`scan_project` walks the configured workspace root with bounded depth and entry count, skips common generated/private directories, ignores dot-private files including `.env`, and reads only small text files for at most five evidence lines per file and 40 total. Candidate lines containing common secret names or credential formats are omitted. Paths are workspace-relative. It returns no file contents beyond short evidence excerpts, no absolute workspace path, and no write capability.

The canvas supports click-to-place defaults, drag-to-size shapes, directional drag-to-draw arrows, immediate freehand ink with continuous drawing, freehand-only drag-to-erase, image paste, double-click on empty canvas to place a yellow note and edit it, marquee multi-select, batch move/delete/group/layout, undo/redo, arrow-key nudging, alignment snapping, Space or middle-button panning, wheel panning, and Ctrl/Command-wheel zoom. An arrow released on a label is stored against the card. A tip on a card, or within 16px of one, is bound when that end has no explicit binding; frames are not targets. A bent arrow keeps its saved route while the endpoint still matches. Panning only moves the camera: the half-pixel inset Excalidraw reports on an arrow is not stored, and a line's `shape` round-trips, so repeated pans do not walk the arrow. A `图库` drawer saves, lists, switches, renames, duplicates, deletes, imports, and exports editable version 1 board snapshots; in MCP Apps it uses the same `draw_board.library` protocol as text-only hosts. The drawer overlays the canvas rather than changing Excalidraw's padding, hides its launcher while open, gives the named-board list the only scroll region, and keeps action and share rows fixed so they cannot be covered by entries. The Doodle top bar also yields while an Excalidraw dropdown or modal is open, because those native layers start in the same top-left area and own their own click targets. Hover and active styles change color, border, or shadow only; geometry-changing transforms are rejected by the offline guard because they overlap neighbouring controls. One palette covers both Doodle chrome and native Excalidraw chrome: warm paper and pine green in light mode, green-tinted charcoal and pale mint in dark mode. The template remaps Excalidraw's design variables (primary, surface, island, border, input, button, and shadow tokens) instead of leaving its upstream violet defaults next to Doodle's accent; offline guards reject a reintroduced `#6965db` primary or missing dark mapping. The canvas is a closed local surface for outbound navigation: a custom main menu exposes local search, help, and one project GitHub link; native social links, help-header links, the materials-library browse destination, arbitrary web embeds, and Excalidraw AI/Mermaid generation entries are hidden; object links and anchor clicks are allowed only for the Doodle repository and otherwise prevented by both the capture listener and `onLinkOpen`. Text editing is available through double-click, the `编辑` button, or `Enter` for a selected text-bearing object; creation returns to the select tool except for pen and eraser, which stay active for repeated strokes. Pointer cancellation discards an in-progress drawing. Dragging arrows uses their bounds so negative endpoint deltas do not make them jump. Extended version 1 fields include `title`, `shape`, `points`, `src`, `mime`, `groupId`, `emphasis`, `variant`, `role`, `z`, `style`, `startItemId`, and `endItemId`. Connected arrows resolve their endpoints from bound object edges. In MCP Apps hosts, a small `展开` control appears when fullscreen is available.

`src/board/library.ts` stores snapshots in `OUTPUT_DIR/.doodle/boards/` with a separate lock and atomic JSON writes. The active `.doodle/board.json` remains authoritative. `get_board` and HTTP `GET /api/board` include the library index; `draw_board.library` and `POST /api/board/library` apply the same action vocabulary. Switching a board writes the selected version 1 snapshot into the active state with a higher revision and broadcasts the change so the canvas and embedded App reopen the new active board.

`src/board/view/agent-view.ts` separates what the agent needs from what only the canvas needs: board items keep `scene` fidelity on disk, while agent payloads replace it with a `canvasFidelity` marker and add a stable summary. `src/board/state/revision-cache.ts` keeps the last few boards in memory so `get_board.since_revision` can answer with a delta; `src/board/view/handoff.ts` attributes the human share of that delta (`added`, `edited`, `removed`) so the agent never reviews its own writes. A new or rebound arrow is read as a connection, and a freehand stroke as ink, ahead of the coordinate change that usually comes with them. `src/board/types.ts` derives `boardVisualDigest()` from final board objects: bounded reading order, group counts, connection labels/endpoints, focus markers, freehand/image counts. `get_board`, `show_board`, and HTTP `GET /api/board` also return `capabilities` and recipe names. These are deterministic visual summaries for agents, not operation logs, interpretations, or project-write authority. `resolveDiagramLayout()` is the shared deterministic source for semantic diagrams and `diagramToBoardItems()` writes ordinary version 1 objects; no native Excalidraw scene is persisted alongside the board.

Project scanning does not modify the board. If the AI wants to show structure, it calls `draw_board` with a layout derived from the scan result.

## Safety model

- stdout is reserved for MCP JSON-RPC; all logs go to stderr.
- The preview server defaults to `127.0.0.1`; use `PREVIEW_HOST` only for explicit local configuration.
- The board is visual context, never an authorization channel.
- Board mutations acquire a cross-process lock, read current state inside the lock, and persist with a unique temporary file plus atomic rename.
- Project-scan evidence filters common credential lines and is capped at 40 lines total.
- `scan_project` never writes files; board writes never write project files.
- Offline guards in `scripts/repo-check.mjs` verify the four-tool surface, optional MCP App registration, dependency setup, plugin packaging, docs alignment, arrow contract, HTTP authentication, and read-only scan boundary. `scripts/plugin-check.mjs` validates the plugin identity, marketplace, skill, bundle template paths, generated runtime, and desktop-only flag. `scripts/build.mjs` prunes stale compiled files, copies the canvas template, and bundles the embedded App.
- Offline guards also verify that the bundled App uses `updateModelContext` / `sendMessage`, that the shared template exposes the notification button, and that the context builder is a final-state delta rather than an operation log.
- `npm run check` runs lint, build, plugin build, tests, example syntax, offline guards, plugin guard, doctor, and package dry-run.

## Compatibility

Existing version 1 `.ai-draw/board.json` files under the configured output directory remain readable, including their notes. `AI_DRAW_WORKSPACE_ROOT` remains a legacy alias for `DOODLE_WORKSPACE_ROOT`. Explicit `OUTPUT_DIR`, plugin data, and workspace-local `.doodle-data` all point at the same board-state layout. `CODEX_PROJECT_ROOT`/`PWD` help the plugin find the launched workspace without exposing plugin-internal paths. The removed `0.3.x` workbench, 29-tool catalogue, session proposals, Mermaid diagram library, and VS Code extension remain only as historical records under `docs/archive/adr-legacy/`.
