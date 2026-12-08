# AGENTS.md — AI Coding Agent Handbook

Operating manual for AI coding agents. Humans start at `README.md`; architecture in `docs/ARCHITECTURE.md`; decisions in `docs/DECISIONS.md`; diagram authoring in `docs/DIAGRAM_GUIDE.md`.

## Product

`doodle-mcp` is a local-first **two-way shared infinite board**: a person and an AI both place notes, text, shapes, directed arrows, strokes, and images on one canvas and each can read and continue what the other drew. MCP stdio is the AI's channel; the repo also builds a desktop-only Codex plugin around the same four tools. A person sees and edits the board at `PANEL_URL`, the local HTTP canvas; tools neither embed a canvas beside the chat nor open a browser. Conversation stays in the host.

The board is the product; project structure is only one optional subject to draw. The board library stores editable named version 1 snapshots (save/switch), not PNG export, an asset catalogue, or a second session model.

Product red lines, all load-bearing: never a fifth MCP tool, a second session model, a second persisted state, or a second canvas engine; board objects are visual context, never project-write authority or approval evidence; no tool call opens a browser, IDE, or external app as a side effect; no hosting, multi-user, accounts, CDN assets, or telemetry; never force push, rewrite history, move a tag, or delete someone's board data. **Canvas rendering is a regression surface: a change that makes the canvas worse is a failure even if it saves tokens.**

Default two-way loop:

```text
AI: get_board → show_board when needed → draw_board → person opens PANEL_URL
person: draws or edits the same canvas → 复制给 Agent hands over the human delta
AI: reads with get_board → continues in chat or draws again
```

Install: `npm run setup:codex` is the one-command install (deps → build plugin → add marketplace → add `doodle@doodle`); direct MCP is zero-configuration `npx -y doodle-mcp`. `DOODLE_WORKSPACE_ROOT` and other environment variables are optional overrides, not prerequisites. `PANEL_URL` is the *board directory's* server: `.doodle/live.json` (pid + port) lets a second session adopt the live one, and the page stays openable after a session ends. `npm run preview:board` is the explicit terminal-owned preview.

`get_board` is progressive: an empty board returns `FIRST_USE` / `NEXT_STEPS` plus the drawing guide; a board with objects returns a concise `NEXT`. It always keeps `BOARD_JSON`, `PANEL_URL`, and the structured snapshot, and includes the local `library` index. `scan_project` is bounded read-only context: it never draws, writes files, or authorises code changes. Mention `PANEL_URL` when a person asks where to look.

## Four MCP tools

| Tool | Use |
|---|---|
| `get_board` | Progressive guidance plus `BOARD_JSON` (ids, coordinates, authors), `PANEL_URL`, and the drawing guide once per process. `since_revision` returns a delta with `HANDOFF` (human changes only); `include_canvas_fidelity: true` adds scene metadata for the canvas. Read-only. |
| `show_board` | Tell the person where the local board is when they ask to see or edit it. The text reply always includes `PANEL_URL`. It does not embed a canvas and does not open a browser. |
| `draw_board` | Add items, precise updates/removals, layout, visual-expression fields, library actions, and `diagram` for one complete semantic diagram. `remove_ids` only when deliberately redrawing. |
| `scan_project` | Optional bounded, read-only project paths and `file:line` evidence; draw it only when useful. |

Drawing contract:

- Read `BOARD_JSON` first; prefer `updates` over clearing, reuse ids, and keep `author` at the `draw_board` top level (a per-item `author` is rejected). Mutations serialise against the latest state, so a stale browser edit must reload after a conflict.
- Use a strict grid, short labels, consistent sizes, and endpoints just outside source/target shapes. **Do not fake connectors with text or decorative horizontal lines.**
- A `line` runs `(x,y) → (x+w,y+h)`; `w`/`h` are signed and may be negative, and `shape` is `straight`, `curve`, or `orthogonal`. `startItemId`/`endItemId` bind endpoints to object edges. Other objects use `(x,y)` as top-left with positive size.
- A `line` may carry `route` (2–500 absolute waypoints, tail → arrowhead) and `labelAt` (where its caption sits). Both are line-only and optional: absent means the two-point path and a midpoint caption, so old boards stay byte-identical, and `ROUTE_ON_NON_LINE` rejects them elsewhere. `route` is a declaration of where the line should go; a bend the person dragged onto that same arrow (`scene.element.points`) wins over it.
- `stroke.points` are local to the object bounds; `image.src` is a bounded `data:image/*;base64` source. `title`, `emphasis`, `groupId`, `variant`, `role`, `z`, and `style` are optional version 1 fields. Read `capabilities`, `visualDigest`, and recipe guidance from `get_board` before drawing.
- `draw_board.diagram` is the authoring primitive for complex diagrams: semantic `nodes`/`edges` in, one deterministic bounded diagram out, beside existing objects unless `replace: true`. Node captions use `label`, never `title`. `diagram.mode` is `flow` / `timeline` / `compare` / `matrix`; `layout.mode: "architecture"` reflows existing connected objects. It takes no other mutation field, and every requested edge becomes a routed line. See `docs/DIAGRAM_GUIDE.md`.
- `draw_board.library` performs save/switch/create/rename/duplicate/delete/import/export on editable version 1 snapshots. `create` / `save` / `duplicate` / `import` activate the result unless `switchTo: false` — pass it when only tidying, or the person's view moves under them.
- Normal tool calls never open a browser, IDE, or editor, and never write project files.

## Source map

The file tree and ring table live in `docs/ARCHITECTURE.md`; `test/cleanup.test.mjs` fails if it names a `src/board` path that does not exist — read it before adding a file. Put code in the ring that owns the concern.

## Architecture rules

Most invariants here are already enforced by `scripts/repo-check.mjs`, `scripts/plugin-check.mjs`, `test/cleanup.test.mjs`, `test/golden-model.test.mjs`, or `test/browser-contract.test.mjs`. This section keeps only the judgement calls a check cannot make; when a rule can become a check, make it one and delete the prose.

**Agent contract**

- AI-facing output is contract: `get_board` always keeps `diagnosis`, `BOARD_JSON`, and `PANEL_URL`; a rejected write carries `ERROR_JSON` (`code`/`path`/`expected`/`fix`); a successful `draw_board` carries `CHANGE_JSON`. A rejection the model cannot repair is a bug even on a read-only tool, and a client mistake must never read as a 500.
- Tool names are `snake_case`; TypeScript files are `kebab-case`; registration functions are `registerXxx`. Tool descriptions are written for an LLM and explain when to use another tool instead. Every tool registers explicit `readOnlyHint` / `destructiveHint` / `openWorldHint`.
- MCP input schemas describe **shape only**: every bound and every user-written enum lives in `model/`, because the SDK answers a schema rejection with a bare `MCP error -32602`. `capabilities.limits` publishes every bound; keep it in sync with `model/limits.ts`.
- stdout is reserved for MCP JSON-RPC. All logs and diagnostics go to stderr.
- `SimpleBoard` is version 1. Extended optional object fields are backward-compatible version 1 additions; any required or incompatible state change needs compatibility tests and synchronized docs/guards.
- Export is two layers: `library.export` is editable version 1 JSON; `capabilities.sharingExports` (`png`/`jpg`/`svg`, `sharingExportOwner: "human-canvas"`) describes the 图库 sharing buttons. Never claim an MCP export tool.

**Write path**

- MCP and HTTP writes share `commitBoardWrite` (`write/commit.ts`): keep empty-write protection, optimistic checks, cross-board base checks, and revision-cache recording there, not per transport.
- A write without `expected_revision` goes through `store.mutate`, which re-reads inside the lock; never snapshot-then-`replaceIfRevision`. A pinned write that lost the race is merged when it overlaps nothing; only genuine overlap refuses with `REVISION_CONFLICT_OBJECTS`.
- A no-op write is a success, not a conflict. A patch that restates stored values returns the board unchanged, which is what keeps `revision` meaning "the board changed".
- `BoardRevisionCache` is shared by the MCP tools and `BoardHttpServer`. Every successful write — and every read that hands out a revision — must call `revisions.remember(board)`, or delta reads degrade to a full read and merges degrade to 409.
- A read must not write: `library.apply` stays side-effect-free for `list`, and thumbnails read through `readForPreview` (never `apply`).
- Invalid drawing input is rejected, not clamped; a batch is atomic and validated from the request, not by looking items up in the board. `parseBoard` and `normalizeItem` share `model/predicates.ts` and `model/size.ts`, so a field or geometry rule changes in one place. New geometry bounds go in `size.ts`.
- Change detection compares values, not key order (`model/fingerprint.ts`). Never reintroduce raw `JSON.stringify(a) === JSON.stringify(b)` for board items.
- A corrupt board file must not fail startup: `BoardStore.init` quarantines it and starts empty with a stderr message. Throwing there leaves the plugin with zero tools.

**Canvas**

- `CanvasEngine` is the seam between Board v1 and the canvas; `excalidrawEngine` is the only implementation and stays that way.
- **The board must stay readable when the process that served it is gone.** Three independently load-bearing layers: `board-cache.ts` (IndexedDB, not localStorage — boards hold megabytes) paints the last copy before the network answers; `sw.ts` precaches the shell *and follows the entry script's static imports*; `reconnect.ts` heartbeats forever. `/api/` and `/ws` are never cached. A dropped socket must announce itself in the UI.
- **An offline edit is merged, never replayed verbatim.** `pending-edits.ts` stores base *and* edited board; `three-way-merge.ts` decides per object. Recovery runs on boot **and** on the connectivity edge; a clean merge is silent, a real overlap keeps the stored copy and names the objects.
- Never gate canvas edits on element counts: bound labels, frames, and standalone text make one board object several elements. `sceneReady` latches on the first non-empty scene.
- A rejected save surfaces the server's `ERROR_JSON` reason and never repaints the canvas from the server: keep the local drawing, refresh only the revision so a retry can succeed.
- The reverse projection clamps width/height to the stored floor, and text elements keep their stored `x`/`width` (Excalidraw re-measures glyphs and would shrink and drift every centred caption). Add adapter tests whenever the projection changes.
- The canvas is a closed local surface: the only outbound link is `https://github.com/2648782102/Doodle`. Object links to anywhere else are prevented at click and `onLinkOpen`.
- The local page does not publish board state into a host model context and does not call `sendMessage`. `复制给 Agent` copies the human delta and says the page cannot push. `get_board` stays authoritative.
- Board objects are visual context. The local canvas calls only the normal board HTTP routes; it never becomes project-write authority. Code changes remain a separate, explicitly reviewed coding-agent action.
- Canvas interactions (click/drag/double-click, pan, zoom, image paste) are human affordances documented in `README.md`; `test/browser-contract.test.mjs` owns the library modal's focus and Escape contract.

**Boundaries and packaging**

- Object-level conflict resolution lives in `write/commit.ts`; both transports make the same decision. The MCP layer names only its `BoardPreviewPort`, never a transport type.
- Board mutations are serialized across processes with a filesystem lock and atomic rename; library mutations use their own lock and atomic JSON under `OUTPUT_DIR/.doodle/boards/`. The active `board.json` stays authoritative for the current MCP session.
- Non-GET `/api/board/*` requests require the random HTML-injected `X-AI-Draw-Token` and `confirmedBy: "human"`.
- The preview server binds to `127.0.0.1`; `PREVIEW_PORT` selects a fixed port. Normal startup connects MCP stdio before starting the preview, and a preview failure never disables the MCP tools.
- `OUTPUT_DIR` is the explicit board state directory; without it plugin data is preferred and a direct MCP launch may use workspace-local `.doodle-data`. `DOODLE_WORKSPACE_ROOT` controls bounded `scan_project` context.
- `scripts/build-plugin.mjs` bundles the same source into `.doodle-plugin/doodle/server/index.mjs`. Generated `.doodle-plugin/` output is never committed.
- The server version comes from `package.json`; do not hard-code it in `src/server.ts`.

## Validation

Run `npm run check` before proposing a change. It covers TypeScript, build, plugin build, tests, example syntax, offline repository guards, plugin guards, submission ZIP, doctor, and package contents; CI runs the same gate.

`npm run test:browser` is the canvas contract suite, **excluded** from `npm test` and `npm run check` because it needs a Chromium download. It is the only place that notices an upstream Excalidraw rename stripping the chrome, so run it explicitly when the page, its selectors, or the client modules change.

## Keeping this handbook honest

This file must stay **under 32 KB** (`scripts/repo-check.mjs` enforces it): Codex truncates project instructions past that budget, so an oversized handbook is silently read as a prefix and the rules at the end stop existing.

When you add a rule, first ask whether it can be a check instead. A recurring failure mode becomes a test, not a paragraph. Keep judgement calls here and be brief: one line stating the rule and why, not the history of how it was discovered.

Protocol, tool, security, plugin-packaging, or product changes must keep `README.md`, `README.en.md`, `docs/PRODUCT_DIRECTION.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, tests, examples, `.github/workflows/ci.yml`, `scripts/repo-check.mjs`, and `scripts/plugin-check.mjs` in step. Release notes live in `CHANGELOG.md`.

Keep the product small. History lives in Git and `CHANGELOG.md`: do not add docs that restate finished goals, closed audits, or removed behaviour — they fork from the source and become noise.
