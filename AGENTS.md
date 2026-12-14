# AGENTS.md — AI Coding Agent Handbook

Operating manual for AI coding agents. Humans start at `README.md`; architecture in `docs/ARCHITECTURE.md`; decisions in `docs/DECISIONS.md`.

## Product

`doodle-mcp` is a local-first **two-way shared infinite board**: a person and an AI both place notes, text, shapes, directed arrows, strokes, and images on one canvas and each can read and continue what the other drew. MCP stdio is the AI's channel; the repo also builds a desktop-only Codex plugin around the same three tools (`get_board`, `show_board`, `draw_board`). A person sees and edits the board at `PANEL_URL`, the local HTTP canvas; tools neither embed a canvas beside the chat nor open a browser. Conversation stays in the host.

The board is the product; project structure is only one optional subject that can be drawn using the host agent's own code tools. The local board library stores editable named version 1 snapshots (save/switch), not PNG export, an asset catalogue, or a second session model. There is no proposal workflow, approval grant, code-write authority, or workbench.

Product red lines, all load-bearing: keep the MCP surface to the three board tools (`get_board`, `show_board`, `draw_board`), never a second session model, a second persisted state, or a second canvas engine; board objects are visual context, never project-write authority or approval evidence; no tool call opens a browser, IDE, or external app as a side effect; no hosting, multi-user, accounts, CDN assets, or telemetry; never force push, rewrite history, move a tag, or delete someone's board data. Canvas rendering is a regression surface: a change that makes the canvas worse is a failure even if it saves tokens.

Default two-way loop:

```text
AI: get_board → show_board when needed → draw_board → person opens PANEL_URL
person: draws or edits the same canvas → 复制给 Agent hands over the human delta
AI: reads with get_board → continues in chat or draws again
```

Install and first-use experience:

- One kernel, two entry points: one shared board; Codex plugin or direct MCP; three tools always; the local HTTP page is how a person sees the board.
- `npm run setup:codex` is the one-command install (install deps → build plugin → add marketplace → add `doodle@doodle`); it prints one first prompt and never runs as a side effect of validation.
- Local marketplaces and the public plugin directory are different surfaces; an installed plugin's skills and MCP tools are used in a new session.
- Direct MCP examples use zero-configuration `npx -y doodle-mcp`; `DOODLE_WORKSPACE_ROOT` and other environment variables are optional overrides, not installation prerequisites.
- `PANEL_URL` is the *board directory's* server: `.doodle/live.json` (pid + port) lets a second session adopt the live one; the page stays openable after a session ends. `npm run preview:board` is the explicit terminal-owned preview.
- `get_board` is progressive: an empty board returns `FIRST_USE` / `NEXT_STEPS` plus the drawing guide; a board with objects returns a concise `NEXT`. It always keeps `BOARD_JSON`, `PANEL_URL`, and the structured snapshot.
- A `since_revision` from another board falls back to a full read: `BoardRevisionCache` is keyed by revision alone, so a delta across a library switch describes changes nobody made.
- `get_board` includes the local `library` index; `draw_board.library` performs save/switch/create/rename/duplicate/delete/import/export actions on editable version 1 board snapshots and may change the active board.
- The `?` shortcut panel is UI state only, opens once (after the welcome card, never over it, never on a phone), and the first-use card retires when anyone draws — through it or around it. The library drawer owns Escape and `?` while open.
- The top bar names the selection's author (`人画的` / `AI 画的` / `人和 AI`); page chrome, not board state.
- An AI `draw_board` announces its touched ids on `board_updated`; the page badges them (`新`/`改`) and offers `撤销 AI`, which reverses the batch through a normal write and restores each object's prior author. The badge is page chrome: never board state, replaced by the next batch, cleared on canvas pointer-down. The button names what the batch did with object names (kind for unnamed objects) and wraps inside the viewport. Undoing a deletion pans to restored objects only when all are off-screen; zoom is never changed.
- `复制给 Agent` copies the human-attributed delta since the browser's notify anchor (first snapshot this browser saw; survives reload), one line per object id — never the whole board, never a claim of delivery, never a push into the host chat. The click first flushes open edits and the save debounce. A later AI write of the same id drops it from the delta. With no delta, selected ids are named instead. `get_board` stays authoritative.

Shared visual context is objects, coordinates, text, and authors; either side may add or revise. Normal tool calls never open a browser, IDE, or editor, and never write project files. Mention `PANEL_URL` when a person asks where to look.

## Three MCP tools

| Tool | Use |
|---|---|
| `get_board` | Progressive guidance plus `BOARD_JSON` (ids, coordinates, authors), `PANEL_URL`, and the drawing guide once per process. `since_revision` returns a delta with `HANDOFF` (human compound changes and 2D spatial stroke targets); `include_image: true` attaches a rendered PNG snapshot and pasted raster images as native MCP `ImageContent`; `include_canvas_fidelity: true` adds scene metadata for the canvas. Read-only. |
| `show_board` | Tell the person where the local board is when they ask to see or edit it. The text reply always includes `PANEL_URL`. It does not embed a canvas and does not open a browser. |
| `draw_board` | Add items, precise updates/removals, layout, visual-expression fields, library actions, and `diagram` (with optional nested `groups` swimlanes, cyclic flow layering, barycenter crossing reduction, and obstacle-avoiding connectors). `remove_ids` only when deliberately redrawing. |

Drawing contract:

- Read `BOARD_JSON` first; prefer `updates` for precise changes and reuse existing item IDs for removals. Board mutations are serialized against the latest state; stale browser edits require a reload after conflict.
- Put `author` at the `draw_board` top level, not inside each item.
- Use a strict grid, short labels, consistent sizes, and endpoints just outside source/target shapes.
- A `line` runs `(x,y) → (x+w,y+h)`; `w`/`h` are signed and may be negative, and `shape` is `straight`, `curve`, or `orthogonal`. `startItemId`/`endItemId` bind endpoints to object edges. Other objects use `(x,y)` as top-left with positive size.
- A `line` may carry `route` (2–500 absolute waypoints, tail → arrowhead) and `labelAt` (where its caption sits). Both are line-only and optional: absent means the two-point path and a midpoint caption, so old boards stay byte-identical, and `ROUTE_ON_NON_LINE` rejects them elsewhere. `route` is a declaration of where the line should go; a bend the person dragged onto that same arrow (`scene.element.points`) wins over it.
- `draw_board.diagram` is the authoring primitive for complex diagrams: semantic `nodes`/`edges` in, one deterministic bounded diagram out, beside existing objects unless `replace: true`. Node captions use `label`, never `title`. `diagram.mode` is `flow` / `timeline` / `compare` / `matrix`; `layout.mode: "architecture"` reflows existing connected objects. It takes no other mutation field and validates the whole Board v1 candidate before committing.
- A diagram without `origin` lands right of existing objects (below near the board limit); `origin` or `replace: true` keeps the requested placement. Cut labels/details are listed in `truncated`.
- `diagram` reports what it drew (`n 个节点 · m 条连接`); every requested edge becomes a routed line. A flow longer than six columns snakes rather than becoming one strip, and an id collision on append gets a numeric suffix with its bindings rewritten.
- Connector bindings may reference an item declared *later* in the array; `parseBoard` validates existence only after collecting every item, so never reintroduce an incremental `itemIds.has()` check.
- `stroke.points` are local to the object bounds; `image.src` is a bounded `data:image/*;base64` source. `title`, `emphasis: focus`, and `groupId` are optional version 1 fields; old boards remain valid.
- `variant`, `role`, `z`, `style`, `startItemId`, and `endItemId` are optional version 1 visual-expression fields. `get_board` returns `capabilities`, `visualDigest`, and recipe guidance; read them before drawing or interpreting a board.
- In the human canvas, click places a default object, drag sizes/sketches, double-click makes a note, drag on empty canvas marquees. Space-drag or middle-drag pans; wheel pans, Ctrl/⌘-wheel zooms; Ctrl/⌘+V pastes a bounded image.
- The library is a modal surface: it takes focus, traps Tab, closes on Escape or the scrim, returns focus, and page notices hide behind it while the conflict bar stays above. `test/browser-contract.test.mjs` owns these.
- Do not fake connectors with text or decorative horizontal lines.
- Normal tool calls never open a browser, IDE, or editor, and never write project files.

## Source map

The file tree and ring table live in `docs/ARCHITECTURE.md`, and `test/cleanup.test.mjs` fails if it names a `src/board` path that does not exist — read it before adding a file. Rings: 0 `model/` `errors.ts`; 1 `diagram/` `layout/` `canvas/` `svg/` `view/` `client/`; 2 `state/` `library/` `project/`; 3 `write/`; 4 `mcp/` `http/`. `src/infra/` holds config, logger, workspace resolution, and the canvas templates (`templates/client/` is the split browser client).

## Architecture rules

- Every Excalidraw internal the CSS targets is declared in `upstream-contract.ts` with its purpose; `repo-check.mjs` fails an undeclared or stale selector, and the browser suite proves the elements exist.
- `CanvasEngine` is the seam between Board v1 and the canvas; `excalidrawEngine` is the only implementation and stays that way.
- `boardToSvg` is a read-only projection at `GET /api/board.svg` (`capabilities.svgPreview`): no persist, no revision bump, not a fifth format. Caption plates keep the arrow off the glyphs.
- `GET /api/board/library/:id.svg` renders one saved board through `readForPreview` (never `apply`, which writes); the `id` is required and the client requests it lazily.
- `DOODLE_CANVAS_FONTS=system` (or `build:system-fonts`) drops Xiaolai (~19 MB → ~6.8 MB); Board v1 is unchanged.
- `src/board` has five rings; a module imports only from its own ring or inward (`repo-check.mjs` walks the real graph): 0 `model/` + `errors.ts` (Board v1, limits, pure mutation, diff); 1 `diagram/` `layout/` `canvas/` `svg/` `view/` `client/` (pure projections); 2 `state/` `library/` `project/` (disk/process memory); 3 `write/` (commit pipeline + conflict); 4 `mcp/` `http/` (tool surface + local canvas). Put code in the ring that owns the concern.
- Object-level conflict resolution lives in `write/conflict.ts` (both transports make the same decision). The MCP layer names only its `BoardPreviewPort`, never a transport type.
- **The board must stay readable when the process that served it is gone.** Three independently load-bearing layers: `board-cache.ts` (IndexedDB, not localStorage — boards hold megabytes) paints the last copy before the network answers; `sw.ts` precaches the shell *and follows the entry script's static imports*; `reconnect.ts` heartbeats forever. `/api/` and `/ws` are never cached.
- **An offline edit is merged, never replayed verbatim.** `pending-edits.ts` stores base *and* edited board; `three-way-merge.ts` decides per object. A ready-made request can only be resent as-is and silently drops work whenever anyone else touched the board.
- Recovery runs on boot **and** on the connectivity edge; hooking only `start()` leaves an open page never retrying. A clean merge is silent, a real overlap keeps the stored copy and names the objects.
- `types.ts`, `index.ts`, `excalidraw-adapter.ts`, and `library.ts` are barrels: put code in the owning ring and re-export only what other packages need. `repo-check.mjs` fails a barrel over 120 lines.
- No module under `src/` may exceed 450 lines (`test/cleanup.test.mjs` reports the file). Split by direction; keep the golden snapshot unchanged unless the output change is intended.
- MCP and HTTP writes share `commitBoardWrite` (`write/commit.ts`): keep empty-write protection, optimistic checks, cross-board base checks, and revision-cache recording there, not per transport.
- `test/golden-model.test.mjs` freezes projections, every layout mode, every diagram mode, and the long-flow property; a refactor that changes output updates the snapshot in the same commit.
- stdout is reserved for MCP JSON-RPC. All logs and diagnostics go to stderr.
- Tool names are `snake_case`; TypeScript files are `kebab-case`; registration functions are `registerXxx`.
- Tool descriptions are written for an LLM and explain when to use another tool instead.
- Every MCP tool registers explicit `readOnlyHint`, `destructiveHint`, and `openWorldHint` annotations. `draw_board` is destructive because it can remove or overwrite objects.
- `SimpleBoard` is version 1. Extended optional object fields are backward-compatible version 1 additions; any required or incompatible state change still requires compatibility tests and synchronized docs/guards.
- AI-facing output is contract: `get_board` always keeps `diagnosis`, `BOARD_JSON`, and `PANEL_URL`; a rejected write carries `ERROR_JSON` (`code`/`path`/`expected`/`fix`); a successful `draw_board` carries `CHANGE_JSON`.
- MCP input schemas use Zod 4 `.meta({ enum })` so `listTools()` publishes strict JSON Schema `enum` arrays for constrained decoding while runtime validation still reaches `model/` for repairable `ERROR_JSON` (and direction aliases). Never put `z.max(...)`, `z.enum(...)`, or `z.discriminatedUnion(...)` in `schemas.ts` (`scripts/repo-check.mjs` guards both).
- `BoardRevisionCache` keeps 32 full board snapshots for conflict rebasing plus a longer bounded object-level change journal in `.doodle/revisions.json`, so an old `since_revision` can still be reconstructed for `HANDOFF` without keeping hundreds of whole boards. Items preserve `createdBy` when later edited by the other author, and preserve nested Excalidraw `groupIds`.
- `capabilities.limits` publishes every bound, and the drawing guide restates the ones that shape a first attempt; keep it in sync with `model/limits.ts`.
- Shape and enum rules cover reads too: `scan_project`, `since_revision`, `view`, and unknown library boards answer with a typed code and a fix, never bare prose. A rejection the model cannot repair is a bug even on a read-only tool. Named codes: `INVALID_ITEM_TYPE`, `INVALID_ROLE`, `INVALID_EMPHASIS`, `INVALID_RECIPE`, `UNKNOWN_LIBRARY_ACTION`, `BOARD_NOT_FOUND`, `SCAN_RANGE_OUT_OF_RANGE`, `ROUTE_ON_NON_LINE`.
- A delta read uses the compact projections (`compactDigest` / `compactDiagnosis` in `presentation.ts`, the one shared place). It answers "what changed", so it must not enumerate every object.
- `view: "summary"` must stay flat as the board grows: `readingOrder` and `diagnosis.isolated` become counts; the ids live in `structure` and `detail`.
- `BOARD_JSON` text is byte-identical to `structuredContent`, so only `view: "full"` carries it; graded views emit `BOARD_VIEW_<LEVEL>` plus a byte count and rely on `structuredContent`.
- `get_board` and `show_board` share one `guideSent`: the first call carries CAPABILITIES and RECIPES, repeats send a `GUIDE:` marker. The canvas still receives the full board every time.
- `diagram`, `library`, and `replace_board` are mutually exclusive with `items` / `updates` / `remove_ids` / `layout`; all three reject a mix with `CONFLICTING_ACTIONS` naming both fields.
- Agent-facing items omit per-item `createdAt` / `updatedAt` (board-level `updatedAt` stays); the canvas-facing `boardWriteSnapshot` must keep them — the canvas sends it back as `replace_board`, so trimming there drops the person's creation times.
- A write returns `boardWriteSnapshot`, never `boardJson`; the canvas repaints from `id` / `revision` / `items` / `library`, and `scripts/repo-check.mjs` fails the swap.
- Every write, including a library action, returns the same flat `boardWriteSnapshot` (`id`, `revision`, `items`, `library`) so the canvas repaints without a second fetch. `library.export` separately carries the requested board.
- `create` / `save` / `duplicate` / `import` activate the result unless `switchTo: false`; an agent only tidying the library must pass `switchTo: false` so the person's view does not move.
- A write without `expected_revision` goes through `store.mutate`, which re-reads inside the lock; never snapshot-then-`replaceIfRevision`, or two unpinned writers fail each other for no reason.
- A pinned write that lost the race is merged when it overlaps nothing; only genuine overlap refuses with `REVISION_CONFLICT_OBJECTS` naming the ids. A base revision this process never wrote answers `REVISION_NOT_CACHED` with the revision to retry.
- `parseBoard` and `normalizeItem` share `model/predicates.ts`; a field rule changes there so both paths move together. Every `parseBoard` rejection names `items[N].<field>`.
- `library` `get` and `export` are reads: they return the requested snapshot in `exportBoard` and leave the active board untouched.
- Moving a card moves its bound arrows; same-side endpoints are spaced, a lone arrow stays centred. Deleting an item deletes arrows bound to it; a connector naming a missing id is dropped, not fatal. A patch cannot change `type`.
- A shape keeps the id the canvas assigned (minting new ids broke bound arrows). An arrow released on a label rebinds to its card; a tip landing on a card binds too. The eraser deletes freehand ink only, from a copied before-state. Stored text stays unwrapped. A canvas update missing `title` / `groupId` / `variant` clears the stored value. Sharp corners beat a stored `card`; a non-substitute stroke/label colour is the person's choice and is stored.
- `If-Match-Revision` that is not a non-negative integer is `INVALID_REVISION` (400). A missing header is an unpinned write, not a conflict.
- Export is two layers: `library.export` is editable version 1 JSON; `capabilities.sharingExports` (`png`/`jpg`/`svg`, `sharingExportOwner: "human-canvas"`) describes the 图库 sharing buttons. Never claim an MCP export tool.
- The server version comes from `package.json`; do not hard-code it in `src/server.ts`.
- The empty-write guard is one helper used by both commit paths: `BoardHttpServer.commit` builds every candidate through `candidateFor(current)`, revision-checked or not, before persisting.
- A corrupt board file must not fail startup: `BoardStore.init` quarantines it as `board.json.corrupt-<timestamp>` and starts empty with a stderr message; throwing leaves the plugin with zero tools.
- Invalid drawing input is rejected, not clamped: `normalizeItem` fills defaults for omitted fields but raises a descriptive error for explicit out-of-range values. Silent coercion made the persisted board disagree with the request.
- A batch is atomic and validated from the request, not by looking items up in the board.
- The size floor: `model/size.ts` owns geometry bounds and rejects an explicit `w`/`h` below `MIN_SHAPE_SIZE` (or `MIN_STROKE_SPAN`), never raises it; only an omitted size earns the default. `parseBoard` uses the same helper. New bounds go in `size.ts`.
- `author` is top-level only; a per-item `author` is rejected, not overwritten. The schema declares the field so the check can fire, then `registerDrawBoardTool` strips it.
- `BoardRevisionCache` is shared between the MCP tools and `BoardHttpServer`. Every successful write on either surface must call `revisions.remember(board)`, otherwise `get_board(since_revision)` degrades to a full read for browser edits.
- A read must not write. `library.apply` stays side-effect-free for `list`; thumbnails read through `readForPreview`, or every `get_board` and drawer open saves the active board.
- Change detection compares values, not key order (`model/fingerprint.ts` sorts keys). Never reintroduce raw `JSON.stringify(a) === JSON.stringify(b)` for board items: projections build keys in different orders and a pan became 3 whole-board writes.
- A patch that restates the stored values is a no-op. `updateBoardItems` returns the input board unchanged (same object, same revision) when every patch matches what is already stored. That is what keeps `revision` meaning "the board changed", which both the optimistic check and the delta projection depend on.
- A no-op write is a success, not a conflict: `mutate`, `runLockedWrite`, and `persistIfRevision` return the current board without persisting.
- The no-op check stays cheap: `mutate` / `runLockedWrite` short-circuit on `revision`, not on a content comparison.
- `scene.boundText` is not stored: it is a full Excalidraw text element nothing reads back, and `boardItemsToExcalidrawSkeleton` rebuilds it.
- A *read* that hands out a revision must remember it too. `GET /api/board` returns the revision the canvas pins and echoes as `If-Match-Revision`; without `revisions.remember(current)` there, that revision is never in the cache, every racing edit misses `base`, and merge degrades to the 409 it was written to avoid.
- The preview server binds to `127.0.0.1` by default. `PREVIEW_PORT` selects a fixed port; when unset or `0`, the server binds to a free loopback port and `get_board` reports it as `PANEL_URL`.
- Normal startup connects MCP stdio before starting the local HTTP preview. Preview startup failure is logged on stderr and does not disable the MCP tools.
- Non-GET `/api/board/*` requests require the random HTML-injected `X-AI-Draw-Token` and `confirmedBy: "human"`.
- The reverse projection clamps width/height to the stored floor after rounding (Excalidraw reports a text line as ~15px); `parseBoard` fails the *entire* write below `MIN_SHAPE_SIZE`. Add adapter tests whenever the projection changes.
- Text elements keep their stored `x`/`width` on the way back: Excalidraw re-measures glyphs and would shrink and drift every centred caption.
- A dropped socket must announce itself in the UI and keep reconnecting; a silent reconnect leaves the person drawing on a canvas whose saves have stopped.
- A rejected save surfaces the server's `ERROR_JSON` reason, never a generic "update failed", and never repaints the canvas from the server: keep the local drawing, refresh only the revision so a retry can succeed.
- The HTTP surface returns the same structured rejection as MCP: check `BoardValidationError` before errno, answer 400 with `code`/`path`/`expected`/`fix`. A client mistake must never read as a 500.
- Never gate canvas edits on element counts: bound labels, frames, and standalone text make one board object several elements. `sceneReady` latches on the first non-empty scene.
- The canvas is a closed local surface: the only outbound link is `https://github.com/2648782102/Doodle`. Upstream Socials/help/library-browse links, web embeds, and AI/Mermaid entries stay removed; other object links are prevented at click and `onLinkOpen`.
- `scan_project` returns workspace-relative paths and short evidence only: skips dot-private paths, `.env`-like files, generated dirs, large text, credential lines; at most 40 evidence lines.
- Board mutations are serialized across processes with a filesystem lock and atomic rename; stale snapshot replacement is rejected.
- Board library mutations use their own local lock and atomic JSON files under `OUTPUT_DIR/.doodle/boards/`; the active `board.json` remains authoritative for the current MCP session.
- Board objects are visual context. The local canvas calls only the normal board HTTP routes; it never becomes project-write authority. Code changes remain a separate, explicitly reviewed coding-agent action.
- The local page does not publish board state into a host model context and does not call `sendMessage`. `复制给 Agent` copies the human delta and says the page cannot push.
- The `图库` drawer groups actions by intent; switching/creating/importing closes it, renaming/exporting keeps it open. Rules live in `client/library-list.ts` and `client/library-ui.ts`.
- The plugin package uses one Codex-compatible `.codex-plugin/plugin.json` and `.mcp.json` layout; portable Agent Plugins manifests are not mixed into the same package.
- `OUTPUT_DIR` is the explicit board state directory. Without it, plugin data is preferred; direct MCP launches may use workspace-local `.doodle-data`. `DOODLE_WORKSPACE_ROOT` still controls bounded `scan_project` context.
- `scripts/build-plugin.mjs` bundles the same source into `.doodle-plugin/doodle/server/index.mjs` with its board template and package-version constant. Generated `.doodle-plugin/` output is never committed.

## Validation

Run `npm run check` before proposing a change. It covers TypeScript, build, plugin build, tests, example syntax, offline repository guards, plugin guards, submission ZIP, doctor, and package contents; CI runs the same gate.

`npm run test:browser` is the canvas contract suite and is **excluded** from both `npm test` and `npm run check`: it needs a Chromium download. It is the only place that notices an upstream Excalidraw rename stripping the chrome, so run it explicitly when the page, its selectors, or the client modules change.

## Keeping this handbook honest

This file must stay **under 32 KB**. Codex truncates project instructions past that budget, so an oversized handbook is silently read as a prefix — the rules at the end stop existing. `scripts/repo-check.mjs` enforces the ceiling.

When you add a rule, first ask whether it can be a check instead. `scripts/repo-check.mjs`, `test/cleanup.test.mjs`, `test/glass-material.test.mjs`, and the golden model snapshot already own most invariants. A recurring failure mode becomes a test, not a paragraph. Keep judgement calls here and be brief: one line stating the rule and why, not the history of how it was discovered.

Protocol, tool, security, plugin-packaging, or product changes must keep `README.md`, `README.en.md`, `docs/PRODUCT_DIRECTION.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, tests, examples, `.github/workflows/ci.yml`, `scripts/repo-check.mjs`, and `scripts/plugin-check.mjs` in step. Release notes live in `CHANGELOG.md`.

Keep the product small. History lives in Git and `CHANGELOG.md`: do not add docs that restate finished goals, closed audits, or removed behaviour — they fork from the source and become noise.
