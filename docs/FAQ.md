# FAQ

## Is Doodle public in the ChatGPT or Codex plugin directory?

No. The repository provides a local/repo marketplace for desktop installation. Public directory publication requires a separate approved local-MCP submission, verified developer or business identity, ZIP package, policy attestations, and review.

## Does Doodle upload my board or project files?

No hosted upload is part of the product. Board state stays on the local machine. `get_board` and `scan_project` return their results to the connected agent host as part of the active MCP conversation; they do not call a Doodle backend. See [PRIVACY.md](../PRIVACY.md).

## How does the AI learn about my canvas edits?

Open `PANEL_URL` and draw on that page. Nothing is silently attached to the agent session. `复制给 Agent` copies the human delta so you can paste it, or ask the AI to call `get_board`.

## Why is `show_board` separate from `get_board`?

`get_board` is the data tool for every MCP host and leads with `FIRST_USE` / `NEXT_STEPS`. `show_board` prints `PANEL_URL` and does not embed a canvas. Either tool gives the local page address.

## What do I say after installing?

Start a new Codex session and say 「打开 Doodle 画板，我们先用画板交流。」 The AI reads the board, gives you `PANEL_URL`, and draws a starter object. Open that address and draw or edit on the same canvas: click-place or drag shapes, double-click text, or select an object and press `Enter` / click `Edit`. Copy the delta with `复制给 Agent`, or ask the AI to read the board again. The AI can answer in chat or draw a visual response on the board. Use the `?` button for short gestures.

## Does a drawing change my source code?

No. Board objects are visual context. Code changes remain a separate, explicitly reviewed coding-agent action.

## Why is the plugin desktop-only?

The plugin starts a local stdio MCP server and a loopback HTTP preview on the user's machine. It has no hosted MCP endpoint and cannot run as a remote web plugin.

## Where is the board saved?

The active version 1 board state is saved as `.doodle/board.json` under `OUTPUT_DIR`, plugin data, or workspace-local `.doodle-data`. Named editable snapshots live beside it in `.doodle/boards/`. Generated runtime bundles and board state are ignored by Git. Use the `图库` panel or `draw_board.library` to save and switch these snapshots; Doodle exports static PNG/JPG/SVG sharing snapshots from the human canvas; library imports/exports remain editable JSON.

## Where do I get help?

See [SUPPORT.md](../SUPPORT.md) and [Troubleshooting](TROUBLESHOOTING.md). Security issues should use private vulnerability reporting.
