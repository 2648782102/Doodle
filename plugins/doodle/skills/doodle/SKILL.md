---
name: doodle
description: Use Doodle when a person wants to share visual context with the AI through a local infinite board, or asks to read, show, draw, or edit on it.
---

Doodle is one shared local canvas, not a chat product or project dashboard. It is a two-way board: a person and an AI both draw on it to express intent, then read and continue what the other drew. It is normally installed as a Codex plugin or connected as a direct MCP stdio server; use its three tools (`get_board`, `show_board`, `draw_board`) inside the agent.

- First use is one sentence: 「打开 Doodle 画板，我们先用画板交流。」 Start with `get_board`; read `FIRST_USE`, `NEXT_STEPS`, `BOARD_JSON`, existing object IDs, coordinates, authors, the drawing guide, and the active local `PANEL_URL`.
- Use `show_board` when the person asks to see, open, display, or edit the canvas. Mention `PANEL_URL` when the person asks where to look. All tools remain usable in text-only hosts.
- Reread cheaply and multimodally: pass `get_board.since_revision` with a revision you already hold to receive only changed objects plus `HANDOFF` (human-attributed compound edits and 2D spatial targets hit by freehand strokes). Pass `include_image: true` when freehand ink or pasted screenshots benefit from native multimodal `ImageContent` inspection. The full guide is sent once per session; pass `include_guide: true` only when you need it again.
- Use `draw_board` for notes, text, rectangles, ellipses, strokes, images, and directed arrows. Put `author` at the top level, use short labels and a strict grid, and prefer `updates` over clearing the board. For complex architecture or state-machine diagrams, prefer `draw_board.diagram` with semantic `nodes`, `edges`, and optional nested `groups` (swimlanes/subgraphs): it handles cyclic flows, barycenter crossing reduction, obstacle-avoiding connectors, and retained edge labels, never mixes `diagram` with other mutation fields, and reserves `replace: true` for an intentional full redraw. Set `diagram.mode` to `timeline`, `compare`, or `matrix` when the explanation is ordered or tabular.
- Use `draw_board.library` for editable named board snapshots (`list`, `save`, `switch`, `create`, `rename`, `duplicate`, `delete`, `import`, `export`; pass `switchTo: false` for background housekeeping). `export` returns editable version 1 JSON, never an image file.
- Image export belongs to the human canvas, not the MCP surface. When a person asks for a PNG, JPG, or SVG, point them at 图库 (Library) → 分享快照 → 导出 PNG / JPG / SVG on `PANEL_URL`. Do not answer that Doodle cannot export images.
- Before drawing, read `capabilities`, `visualDigest`, and `RECIPES` from `get_board`. Optional version 1 fields `variant`, `role`, `z`, `style`, `createdBy`, `groupId`, `groupIds`, `startItemId`, and `endItemId` make drawings intentional without adding tools. Deterministic `layout.mode` values are `grid`, `row`, `column`, `timeline`, `cluster`, and `architecture`.
- A `line` is an arrow from `(x,y)` to `(x+w,y+h)`; `w` and `h` are signed endpoint deltas.
- The canvas `?` help button explains the gestures. `复制给 Agent` copies the human-attributed delta and does not push it into the host chat; call `get_board` before drawing over pasted delta text.
- Conversation stays in the agent host chat. Board objects are visual context; they never become approval credentials or project writes.
