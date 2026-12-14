/**
 * `draw_board`: the write surface.
 *
 * Three mutually exclusive shapes: a semantic `diagram`, a local `library`
 * action, or a set of item mutations (add / update / remove / arrange). They
 * are dispatched explicitly so an ambiguous call fails loudly instead of
 * half-applying.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BOARD_WRITE_ANNOTATIONS, type BoardToolContext } from "../context.js";
import { boardWriteSnapshot, errorResult, jsonLine } from "../presentation.js";
import { diagramInput, itemInput, layoutInput, libraryAction, updateInput } from "../schemas.js";
import {
  boardLibraryIndexText,
  libraryWritesActiveBoard,
  type BoardLibraryAction,
} from "../../library.js";
import { BoardRevisionConflictError, BoardValidationError } from "../../errors.js";
import { commitBoardWrite } from "../../write/commit.js";
import { aiTouchedIds } from "../../model/diff.js";
import { expandRecipe } from "../../diagram/recipe.js";
import { changeReport, changeReportText } from "../change-report.js";
import {
  addBoardItems,
  diagramToBoardItems,
  diagramTruncations,
  placeDiagramBeside,
  parseBoard,
  layoutBoardItems,
  removeBoardItems,
  updateBoardItems,
  replaceBoardContent,
  touchBoard,
  type BoardItemInput,
  type BoardLayoutInput,
  type DiagramInput,
  type SimpleBoard,
} from "../../types.js";

export function registerDrawBoardTool(server: McpServer, ctx: BoardToolContext): void {
server.registerTool(
  "draw_board",
  {
    description: "在共享画布上画或改。三个互斥的用法：diagram 用语义 nodes/edges/groups 一次生成带自动布局、嵌套泳道与避障连线的图，复杂图优先用它；items/updates/remove_ids/layout 做图元增删改与重排（改已有内容用 updates 复用 id）；library 管理本地画板快照。author 放顶层；line 起点 (x,y) 到 (x+w,y+h)。不打开浏览器，不写项目文件。",
    inputSchema: z.object({
      items: z.array(itemInput).optional().describe("New items (omit id)"),
      updates: z.array(updateInput).optional().describe("Patches by existing ID"),
      remove_ids: z.array(z.string()).optional(),
      layout: layoutInput.optional(),
      replace_board: z.unknown().optional().describe("Full Board v1 replacement"),
      author: z.string().meta({ enum: ["human", "ai"] }).optional().describe("Top-level author (default ai)"),
      expected_revision: z.number().int().nonnegative().optional(),
      library: libraryAction.optional().describe("Saved-board action; pass switchTo: false for background housekeeping"),
      diagram: diagramInput.optional().describe("Semantic diagram (nodes, edges, optional nested groups). Appends beside existing content unless replace: true."),
    }),
    annotations: BOARD_WRITE_ANNOTATIONS,
  },
  async ({ items, updates, remove_ids, layout, replace_board, author, expected_revision, library, diagram }) => {
    try {
      /*
       * Reject a per-item author instead of silently rewriting it.
       *
       * `author` is a top-level field; the write path stamps every item in a
       * call with that one value. A caller sending `author` inside an item was
       * previously overridden without a word, so a model that meant to mark a
       * person's words as `human` stored them as `ai`. Authorship is the field
       * that makes the board two-way, so a wrong marker is worse than a
       * rejection. Callers that need both authors send two calls.
       */
      const itemAuthors = [...(items ?? []), ...(updates ?? []).map((update) => update.patch)]
        .filter((item) => item && typeof item === "object" && "author" in item);
      if (itemAuthors.length) {
        throw new BoardValidationError(
          `author must not be set per item (${itemAuthors.length} item(s) did)`,
          "AUTHOR_ON_ITEM",
          "items[].author",
          "omit it",
          "Set author once at the draw_board top level, and send separate calls for human and ai objects.",
        );
      }
      /*
       * `author` is a plain string in the schema so this check can name the
       * repair; a `z.enum` would reject with bare SDK prose before the handler.
       */
      if (author !== undefined && author !== "human" && author !== "ai") {
        throw new BoardValidationError(
          `author must be "human" or "ai", got ${JSON.stringify(author)}`,
          "INVALID_AUTHOR",
          "author",
          `"human" or "ai"`,
          `Set author: "ai" for your own objects. Attribution is what makes the board two-way, so a custom name is refused rather than coerced.`,
        );
      }
      /*
       * The schema describes shape, so enums arrive as plain strings and
       * `model/` narrows them. Re-typing here keeps the write path typed
       * without a second validation pass: anything outside the union was
       * already refused by `normalizeItem` with a repair path.
       */
      const narrow = <T extends Record<string, unknown>>(item: T): BoardItemInput => {
        const { author: _perItemAuthor, ...rest } = item as T & { author?: string };
        return rest as unknown as BoardItemInput;
      };
      const stripAuthor = (item: Record<string, unknown>) => narrow(item);
      const cleanItems = items?.map(stripAuthor);
      const cleanUpdates = updates?.map((update) => ({ ...update, patch: stripAuthor(update.patch) }));
      /*
       * Every write branch ends the same way: reject a stale expected revision,
       * land the candidate at the revision it was derived from, and record the
       * committed revision for delta reads. Three inlined copies of that
       * sequence drifted apart once already — the library branch shipped
       * without the snapshot the canvas repaints from — so it lives here.
       */
      const assertRevision = (current: SimpleBoard): void => {
        if (expected_revision !== undefined && expected_revision !== current.revision) {
          throw new BoardRevisionConflictError(expected_revision, current.revision);
        }
      };
      const writeAuthor = (author ?? "ai") as "human" | "ai";
      const announce = (before: SimpleBoard, board: SimpleBoard): void => {
        const ids = board.revision === before.revision ? [] : aiTouchedIds(writeAuthor, before.items, board.items);
        ctx.preview.broadcast({
          type: "board_updated",
          revision: board.revision,
          ...(ids.length ? { aiTouchedIds: ids } : {}),
        });
      };
      const commit = async (candidate: SimpleBoard, from: SimpleBoard): Promise<SimpleBoard> => {
        const board = await ctx.board.replaceIfRevision(candidate, from.revision);
        ctx.revisions?.remember(board, writeAuthor, from);
        return board;
      };
      /*
       * The per-call batch ceiling moved here from the schema so the rejection
       * carries a repair path. The MCP SDK validates `inputSchema` before this
       * handler runs and reports a failure as bare prose, which is exactly the
       * case a model hits when it tries to draw a large diagram in one call.
       */
      const MUTATION_BATCH_LIMIT = 100;
      for (const [field, list] of [["items", cleanItems], ["updates", cleanUpdates], ["remove_ids", remove_ids]] as const) {
        if (list && list.length > MUTATION_BATCH_LIMIT) {
          throw new BoardValidationError(
            `${field} carries ${list.length} entries, over the ${MUTATION_BATCH_LIMIT} allowed in one call`,
            "BATCH_TOO_LARGE",
            field,
            `at most ${MUTATION_BATCH_LIMIT} entries per call`,
            `Split into ${Math.ceil(list.length / MUTATION_BATCH_LIMIT)} calls of ${MUTATION_BATCH_LIMIT} or fewer. For a diagram, prefer draw_board.diagram with nodes/edges instead of one object per call.`,
          );
        }
      }
      /*
       * The tool has three mutually exclusive shapes, and each must say so.
       *
       * Only `diagram` used to guard this. `replace_board + items` and
       * `library + items` silently dropped the extra field and reported
       * success, so a caller that sent both believed the second half applied.
       * The check is shared now, and it lists the fields that clashed so the
       * caller knows which half to drop.
       */
      const mutationFields = {
        items, updates, remove_ids, layout, replace_board, library, diagram,
      };
      const primaryShapes = (["diagram", "library", "replace_board"] as const)
        .filter((field) => mutationFields[field] !== undefined);
      if (primaryShapes.length > 1) {
        throw new BoardValidationError(
          `draw_board received more than one whole-board action: ${primaryShapes.join(", ")}`,
          "CONFLICTING_ACTIONS",
          primaryShapes[primaryShapes.length - 1],
          "exactly one of diagram, library, or replace_board",
          `Send these as separate calls. A diagram generates a board, library manages saved boards, and replace_board writes a complete one; they cannot be combined.`,
        );
      }
      if (primaryShapes.length === 1) {
        const conflicting = (["items", "updates", "remove_ids", "layout"] as const)
          .filter((field) => mutationFields[field] !== undefined
            && (mutationFields[field] as unknown[] | undefined)?.length !== 0);
        if (conflicting.length) {
          throw new BoardValidationError(
            `${primaryShapes[0]} cannot be combined with ${conflicting.join(", ")}`,
            "CONFLICTING_ACTIONS",
            conflicting[0],
            `only ${primaryShapes[0]}`,
            `${primaryShapes[0]} replaces the board wholesale, so item-level fields would be discarded. Send them as a separate call.`,
          );
        }
      }
      if (diagram) {
        // `resolveDiagramLayout` validates `mode` with a repair path; the
        // schema only proves it is a string.
        const expanded = expandRecipe(diagram as DiagramInput);
        const current = await ctx.board.snapshot();
        assertRevision(current);
        // In append mode the existing ids are reserved so a second iteration
        // that reuses `n1` or `diagram_frame` does not collide.
        const placed = placeDiagramBeside(expanded, diagram.replace ? [] : current.items);
        const truncated = diagramTruncations(placed);
        const generated = diagramToBoardItems(
          placed,
          author ?? "ai",
          diagram.replace ? [] : current.items.map((item) => item.id),
        );
        const candidate = touchBoard({
          ...current,
          title: expanded.title ?? current.title,
          items: diagram.replace ? generated : [...current.items, ...generated],
        });
        parseBoard(candidate);
        const board = await commit(candidate, current);
        announce(current, board);
        const libraryIndex = (await ctx.library.apply({ type: "list" }, board)).index;
        return {
          content: [{
            type: "text" as const,
            text: [
              `✅ 图已生成 · ${expanded.nodes.length} 个节点 · ${expanded.edges.length} 条连接`,
              `JSON: ${JSON.stringify({ revision: board.revision, created: generated.length, ...(truncated.length ? { truncated } : {}) })}`,
              changeReportText(changeReport(current, board)),
            ].join("\n"),
          }],
          structuredContent: { ...boardWriteSnapshot(board, libraryIndex), change: changeReport(current, board) },
        };
      }
      if (library) {
        const current = await ctx.board.snapshot();
        assertRevision(current);
        const result = await ctx.library.apply(library as BoardLibraryAction, current);
        const requested = result.board;
        let active = current;
        if (libraryWritesActiveBoard(library as BoardLibraryAction, current, result)) {
          active = await commit({ ...result.board, revision: current.revision + 1 }, current);
        }
        ctx.preview.broadcast({ type: "board_library_updated", activeId: result.index.activeId, revision: active.revision });
        return {
          content: [{
            type: "text" as const,
            text: [
              `🗂 画板图库 · ${library.type}`,
              boardLibraryIndexText(result.index),
              ...(library.type === "export" || library.type === "get" ? ["BOARD_JSON:", JSON.stringify(result.board, null, 2)] : []),
            ].join("\n"),
          }],
          structuredContent: {
            /*
             * The canvas repaints from this flat snapshot; `libraryRequest`
             * reads `result.board` first and falls back to it. That fallback is
             * the fix for a real bug: this branch used to return only the agent
             * payload, so `result.board` was always undefined and every library
             * action paid for a second `/api/board` fetch.
             *
             * `active` is deliberately the *current* board, not the requested
             * one: exporting or reading a different saved board must not switch
             * what the person is looking at. The requested board travels in
             * `exportBoard`, which the canvas uses for the download only.
             */
            ...boardWriteSnapshot(active, result.index),
            ...(library.type === "export" || library.type === "get" ? { exportBoard: requested } : {}),
          },
        };
      }
      let created = 0;
      let updated = 0;
      const removed = new Set(remove_ids ?? []);
      const change = (current: SimpleBoard) => {
        let next = current;
        if (replace_board !== undefined) {
          next = replaceBoardContent(next, replace_board);
          return next;
        }
        if (cleanItems?.length) {
          next = addBoardItems(next, cleanItems.map((item) => ({ ...item, author: author ?? "ai" as const })));
          created += cleanItems.length;
        }
        if (cleanUpdates?.length) {
          next = updateBoardItems(next, cleanUpdates, author ?? "ai");
          updated += cleanUpdates.length;
        }
        if (removed.size) {
          next = removeBoardItems(next, [...removed]);
        }
        // `layoutBoardItems` validates `mode` itself so the rejection carries a
        // repair path; the schema only proves the field is a string.
        if (layout) next = layoutBoardItems(next, layout as BoardLayoutInput, author ?? "ai");
        return next;
      };
      const { before: initial, board, mergedFrom: mergedFromRevision } = await commitBoardWrite({
        store: ctx.board,
        revisions: ctx.revisions,
        author: writeAuthor,
        expectedRevision: expected_revision,
        wholeBoard: replace_board !== undefined,
        conflictScope: { updates: cleanUpdates, remove_ids, layout },
        uncachedMode: "validation-error",
        change,
      });
      announce(initial, board);
      const libraryIndex = (await ctx.library.apply({ type: "list" }, board)).index;
      return {
        content: [{
          type: "text" as const,
          text: [
            `✅ 画板已更新 · 新增 ${created} · 更新 ${updated} · 删除 ${removed.size}`,
            /*
             * Say when the write was rebased. The caller pinned a revision, so
             * lying about which one it landed on would hide that someone else
             * wrote in between — the model should know its base moved, even
             * though nothing it touched was overwritten.
             */
            ...(mergedFromRevision === undefined ? [] : [
              `MERGED: 你的 expected_revision ${mergedFromRevision} 已落后；本次改动未碰到他人修改的对象，已合并到 revision ${board.revision}。`,
            ]),
            `NEXT: 保持画布可见；人画 / 改完后用 get_board 或当前会话上下文读取。`,
            jsonLine({
              revision: board.revision,
              created,
              updated,
              removed: removed.size,
            }),
            changeReportText(changeReport(initial, board)),
          ].join("\n"),
        }],
        structuredContent: {
          ...boardWriteSnapshot(board, libraryIndex),
          change: changeReport(initial, board),
          ...(mergedFromRevision === undefined ? {} : { mergedFrom: mergedFromRevision }),
        },
      };
    } catch (error) {
      return errorResult("draw_board", error);
    }
  },
);
}
