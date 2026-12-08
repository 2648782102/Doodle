/**
 * The button that hands the person's changes to the agent.
 *
 * Two honest outcomes, and no third:
 *   - the host can take a user message (`sendMessage`): send the human delta
 *   - it cannot: copy that same text and say so
 *
 * A click that did not reach a conversation must not read as "已发送".
 */

import { humanDeltaMessage, notePersonUndo, selectedBoardIds, type HumanDeltaBoard } from "../../../board/view/notify-message.js";
export { notePersonUndo, selectedBoardIds };
import { showError, showNotice } from "./banner.js";
import type { BoardSnapshot } from "./types.js";

const COPY_NOTICE = "这个页面连不到当前对话。改动已复制，贴到宿主聊天里发给 Agent。";
const QUIET_NOTICE = "还没有新的人为改动，不必发给 Agent。";

export interface NotifyButtonDeps {
  button: HTMLButtonElement;
  /** True only when this host can accept a user message into the open conversation. */
  canSend(): boolean;
  /** Capabilities not known yet. Keep the button hidden rather than guessing. */
  capabilitiesPending(): boolean;
  current(): BoardSnapshot | null;
  load(): Promise<BoardSnapshot>;
  /**
   * Finish an open text edit and any debounced gesture before the delta is read.
   *
   * Otherwise the person writes a note, clicks immediately, and the agent is
   * told nothing changed — the save was still waiting out its debounce.
   */
  prepare?(): Promise<void>;
  baseline(): BoardSnapshot | null;
  /** Canvas selection, as board ids. Empty when nothing is selected. */
  selectedIds?: () => readonly string[];
  /** Remember the board we just delivered, so the next click is only what came after. */
  advanceBaseline(snapshot: BoardSnapshot): void;
  publish(snapshot: BoardSnapshot): Promise<void>;
  send(text: string): Promise<void>;
  /** Runs only after `send` resolves. The copy path must not call it. */
  onSent(): void;
}

function asDeltaBoard(snapshot: BoardSnapshot): HumanDeltaBoard {
  return {
    id: snapshot.id,
    title: snapshot.title,
    revision: snapshot.revision,
    updatedAt: snapshot.updatedAt,
    items: snapshot.items as HumanDeltaBoard["items"],
  };
}

/**
 * Read the board the button should describe.
 *
 * `prepare` runs first so a note still being typed, or a drag still inside the
 * debounce window, is on the snapshot the message is built from.
 */
export async function readBoardForNotify(
  prepare: (() => Promise<void>) | undefined,
  read: () => Promise<BoardSnapshot>,
): Promise<BoardSnapshot> {
  await prepare?.();
  return read();
}

/**
 * Blur the open editor, then write the live scene before anyone reads it.
 *
 * The blur is what commits the textarea into the scene. The frame after that
 * is when those elements are visible to `getSceneElements`. `flush` then
 * writes immediately instead of waiting out the 450ms debounce.
 */
export async function commitSceneBeforeNotify(deps: {
  blurEditing(): void;
  afterBlur(): Promise<void>;
  sceneElements(): unknown[];
  schedule(elements: unknown[]): void;
  flush(): Promise<unknown>;
}): Promise<void> {
  deps.blurEditing();
  await deps.afterBlur();
  const elements = deps.sceneElements();
  if (elements.length > 0) deps.schedule(elements);
  await deps.flush();
}

/**
 * The page cannot push. The banner says so, then shows the one-line delta.
 *
 * Clipboard is best-effort: a click that awaited the save may no longer count
 * as a user gesture, and the summary still has to be readable when the copy fails.
 */
export function copiedDeltaNotice(summary: string, copied = true): string {
  const lead = copied
    ? COPY_NOTICE
    : "这个页面连不到当前对话，剪贴板也没有写成。";
  return `${lead} ${summary}`;
}

async function copyText(text: string): Promise<void> {
  if (!navigator.clipboard?.writeText) {
    throw new Error("这个浏览器不能写入剪贴板");
  }
  await navigator.clipboard.writeText(text);
}

export function bindNotifyButton(deps: NotifyButtonDeps): { refresh(): void } {
  const { button } = deps;

  const refresh = () => {
    if (button.dataset.holding === "1") return;
    if (deps.capabilitiesPending()) {
      button.hidden = true;
      return;
    }
    const send = deps.canSend();
    button.hidden = false;
    button.textContent = send ? "发给 Agent" : "复制给 Agent";
    button.title = send
      ? "把这次的人为改动发给当前对话"
      : "这个页面不能直接发给 Agent，点击后复制改动";
  };

  button.addEventListener("click", async () => {
    const send = deps.canSend();
    button.dataset.holding = "1";
    button.disabled = true;
    button.textContent = send ? "发送中…" : "复制中…";
    try {
      const snapshot = await readBoardForNotify(deps.prepare, async () => deps.current() ?? await deps.load());
      const baseline = deps.baseline();
      if (!baseline) {
        showNotice("还在读取画板，稍后再发给 Agent。");
        return;
      }
      const message = humanDeltaMessage(
        asDeltaBoard(snapshot),
        asDeltaBoard(baseline),
        deps.selectedIds?.() ?? [],
      );
      if (!message.needsAttention) {
        showNotice(QUIET_NOTICE);
        return;
      }
      if (send) {
        await deps.publish(snapshot);
        await deps.send(message.text);
        deps.advanceBaseline(snapshot);
        deps.onSent();
        button.textContent = "已发送 ✓";
      } else {
        let copied = false;
        try {
          await copyText(message.text);
          copied = true;
        } catch {
          copied = false;
        }
        showNotice(copiedDeltaNotice(message.summary, copied));
        button.textContent = copied ? "已复制" : "摘要已显示";
        /*
         * A copy that reached the clipboard is a delivery: the person is
         * about to paste it, so the next click must describe only what came
         * after this one.
         *
         * The anchor used to advance on the send path alone, and this page can
         * never send. Every click therefore restated everything since the page
         * opened: the third copy told the agent "新增 3 处" when two of them
         * were changes it had already answered, and the text grew until it hit
         * the message limit. A copy that failed keeps the anchor, because
         * nothing left the page and the same delta still has to be reported.
         */
        if (copied) deps.advanceBaseline(snapshot);
      }
      window.setTimeout(() => {
        if (button.textContent === "已发送 ✓" || button.textContent === "已复制" || button.textContent === "摘要已显示") {
          delete button.dataset.holding;
          refresh();
        }
      }, 2000);
      return;
    } catch (error) {
      showError(error);
    } finally {
      button.disabled = false;
      if (button.textContent === "发送中…" || button.textContent === "复制中…") {
        delete button.dataset.holding;
        refresh();
      }
    }
  });

  return { refresh };
}
