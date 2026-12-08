/**
 * `show_board`: point the person at the local canvas.
 *
 * Separate from `get_board` because asking where to look is a different
 * question from reading the objects. The reply always includes PANEL_URL.
 * The tool does not embed a canvas and does not open a browser.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { READ_ONLY_LOCAL_ANNOTATIONS, type BoardToolContext } from "../context.js";
import { boardJson, boardRecipes, errorResult } from "../presentation.js";

export function registerShowBoardTool(
  server: McpServer,
  ctx: BoardToolContext,
  state: { guideSent: boolean },
): void {
server.registerTool(
  "show_board",
  {
    description: "把本地画板地址交给人。用户要求打开、查看、展示或编辑 Doodle 画布时调用。回复里始终带 PANEL_URL，人在浏览器打开那个地址。此工具不嵌入画布，也不打开浏览器。",
    inputSchema: z.object({}),
    annotations: READ_ONLY_LOCAL_ANNOTATIONS,
  },
  async () => {
    try {
      const current = await ctx.board.snapshot();
      const snapshot = boardJson(current, (await ctx.library.apply({ type: "list" }, current)).index);
      /*
       * The canvas needs the board; the model needs the guide once.
       *
       * `show_board` returned CAPABILITIES and RECIPES on every call, and it is
       * called repeatedly (once per view request, and again after a draw when
       * the person wants the address). The guide is the
       * same bytes each time and `get_board` already shares this flag.
       */
      const withGuide = !state.guideSent;
      if (withGuide) state.guideSent = true;
      return {
        content: [{
          type: "text" as const,
          text: [
            `🎨 共享画布 · revision ${snapshot.revision} · ${snapshot.itemCount} 个对象`,
            `在浏览器打开下面的 PANEL_URL 即可查看和编辑。此工具不嵌入画布，也不代为打开浏览器。`,
            `PANEL_URL: ${ctx.preview.panelUrl ?? "unavailable (standalone preview not started)"}`,
            `NEXT: 画布显示的是完整保真数据；要读对象用 get_board（可传 since_revision: ${snapshot.revision} 只取差量）。`,
            ...(withGuide ? [
              "CAPABILITIES:",
              JSON.stringify(snapshot.capabilities),
              "RECIPES:",
              boardRecipes(),
            ] : [
              "GUIDE: capabilities and recipes are omitted on repeat shows. Call get_board with include_guide: true when you need them.",
            ]),
            "VISUAL_DIGEST:",
            JSON.stringify(snapshot.visualDigest, null, 2),
          ].join("\n"),
        }],
        structuredContent: snapshot,
      };
    } catch (error) {
      return errorResult("show_board", error);
    }
  },
);
}
