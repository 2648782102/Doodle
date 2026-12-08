/**
 * Appearance state, theme switcher wiring, and canvas ground palette.
 */

import { aiBadgeLabel, aiBatchRevert, aiUndoLabel, isEmptyDiff } from "../../../board/model/diff.js";
import { forgetPersonUndo, selectedBoardIds, selectionAuthorLabel, selectionAuthorship } from "../../../board/view/notify-message.js";
import type { BoardItem } from "../../../board/model/types.js";
import type { LiquidGlassController } from "../liquid-glass.js";
import { showError } from "./banner.js";
import { aiTouchRects } from "./sticky-note.js";
import type { ExcalidrawAPI } from "./types.js";

/**
 * Every appearance Doodle ships, in switcher order.
 *
 * This array is the single source of truth: the type is derived from it, the
 * switcher renders it, and `readTheme` validates against it. Adding a fourth
 * appearance is a one-line change here plus a token block in the template —
 * no `if (theme === …)` chain to thread through.
 */
export const THEMES = [
  { id: "light", label: "浅色", hint: "纸面与铅笔" },
  { id: "dark", label: "深色", hint: "夜纸与浅墨" },
  { id: "glass", label: "液态玻璃", hint: "暖纸与松绿" },
] as const;

export type DoodleTheme = (typeof THEMES)[number]["id"];

const THEME_IDS = THEMES.map((theme) => theme.id) as readonly DoodleTheme[];
export const THEME_STORAGE_KEY = "doodle-theme";

/** Cross-bundle event name; both the switcher and the canvas import this. */
export const THEME_CHANGE_EVENT = "doodle-theme-change";

export function isDoodleTheme(value: unknown): value is DoodleTheme {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value);
}

/**
 * The canvas ground for each appearance.
 *
 * `view` is always transparent so `--doodle-canvas-bg` paints the surface
 * without reinitialising Excalidraw; `export` is opaque for PNG/JPG sharing.
 */
export const canvasColors: Record<DoodleTheme, { view: string; export: string }> = {
  light: { view: "transparent", export: "#faf7f0" },
  dark: { view: "transparent", export: "#faf7f0" },
  glass: { view: "transparent", export: "#f7f8f5" },
};

/**
 * Excalidraw inverts element colours when its own theme is dark. Doodle keeps
 * Excalidraw on light so stored colours stay literal, and paints dark mode
 * with `--doodle-canvas-bg`.
 */
export const EXCALIDRAW_THEME = "light" as const;

export function canvasThemeFor(theme: DoodleTheme): "light" | "dark" {
  return theme === "dark" ? "dark" : "light";
}

export function readTheme(): DoodleTheme {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return isDoodleTheme(stored) ? stored : "light";
  } catch {
    return "light";
  }
}

export function syncThemeSwitcher(theme: DoodleTheme): void {
  const active = THEMES.find((entry) => entry.id === theme) ?? THEMES[0];
  const group = document.querySelector<HTMLElement>("#doodleThemeToggle");
  if (group) {
    group.setAttribute("aria-label", `外观：${active.label}`);
    group.title = `外观：${active.label}（${active.hint}）`;
    for (const button of group.querySelectorAll<HTMLButtonElement>("[data-theme-option]")) {
      const selected = button.dataset.themeOption === theme;
      button.setAttribute("aria-pressed", selected ? "true" : "false");
    }
  }
}

export function applyTheme(theme: DoodleTheme, animate = false): void {
  if (document.documentElement.dataset.doodleTheme === theme) return;
  if (animate) {
    document.documentElement.classList.add("theme-switching");
    window.setTimeout(() => document.documentElement.classList.remove("theme-switching"), 260);
  }
  document.documentElement.dataset.doodleTheme = theme;
  document.documentElement.dataset.doodleMaterial = theme === "glass" ? "glass" : "paper";
  (window as unknown as { DOODLE_THEME?: DoodleTheme }).DOODLE_THEME = theme;
  syncThemeSwitcher(theme);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {}
  window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: theme }));
}

export function initThemeToggle(getGlass: () => LiquidGlassController | null): void {
  applyTheme(readTheme());
  const group = document.querySelector<HTMLElement>("#doodleThemeToggle");
  group?.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-theme-option]");
    if (button && isDoodleTheme(button.dataset.themeOption)) applyTheme(button.dataset.themeOption, true);
  });
  window.addEventListener(THEME_CHANGE_EVENT, () => {
    requestAnimationFrame(() => getGlass()?.refresh());
  });
}

/** Same step the zoom buttons use. A notch up and the same notch down undo. */
const WHEEL_ZOOM_STEP = 0.1;

/**
 * Ctrl+wheel without Excalidraw's log boost.
 *
 * That boost grows with the current zoom and points the same way as the
 * gesture, so zooming in and then out by the same amount does not return.
 */
export function nextWheelZoom(current: number, deltaY: number): number {
  const sign = Math.sign(deltaY);
  if (!sign || !Number.isFinite(current)) return current;
  const delta = Math.abs(deltaY) > WHEEL_ZOOM_STEP * 100 ? WHEEL_ZOOM_STEP * 100 * sign : deltaY;
  const next = current - delta / 100;
  return Math.min(30, Math.max(0.1, Math.round(next * 1e6) / 1e6));
}

export function zoomKeepingPoint(
  state: { zoom?: { value?: number }; scrollX?: number; scrollY?: number; offsetLeft?: number; offsetTop?: number },
  clientX: number,
  clientY: number,
  nextZoom: number,
): { scrollX: number; scrollY: number; zoom: { value: number } } {
  const current = state.zoom?.value && state.zoom.value > 0 ? state.zoom.value : 1;
  const appLayerX = clientX - (state.offsetLeft ?? 0);
  const appLayerY = clientY - (state.offsetTop ?? 0);
  const scrollX = (state.scrollX ?? 0) + (appLayerX - appLayerX / current) - (appLayerX - appLayerX / nextZoom);
  const scrollY = (state.scrollY ?? 0) + (appLayerY - appLayerY / current) - (appLayerY - appLayerY / nextZoom);
  return { scrollX, scrollY, zoom: { value: nextZoom } };
}

/** Replace Excalidraw's ctrl+wheel zoom with a step that undoes itself. */
export function initSymmetricWheelZoom(getApi: () => ExcalidrawAPI | null): void {
  window.addEventListener("wheel", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    if (!(event.target instanceof HTMLCanvasElement)) return;
    if (!event.target.closest(".excalidraw")) return;
    const api = getApi();
    if (!api?.getAppState || !api.updateScene) return;
    event.preventDefault();
    event.stopPropagation();
    const state = api.getAppState() as { zoom?: { value?: number }; scrollX?: number; scrollY?: number; offsetLeft?: number; offsetTop?: number };
    const next = nextWheelZoom(state.zoom?.value ?? 1, event.deltaY);
    if (next === (state.zoom?.value ?? 1)) return;
    api.updateScene({
      appState: zoomKeepingPoint(state, event.clientX, event.clientY, next),
      captureUpdate: "NEVER",
    });
  }, { capture: true, passive: false });
}

/**
 * zh-CN is missing these keys, so the panel falls back to the English string.
 *
 * Only the phrases a person actually meets: arrow type, the extra swatches
 * behind 「更多选项」, canvas search, and image crop. Everything else stays.
 */
export const UPSTREAM_LABELS: Readonly<Record<string, string>> = {
  "Arrow type": "箭头类型",
  "Sharp arrow": "直线箭头",
  "Curved arrow": "曲线箭头",
  "Elbow arrow": "折线箭头",
  "More options": "更多选项",
  "Crow's foot (one)": "鸦爪（一）",
  "Crow's foot (many)": "鸦爪（多）",
  "Crow's foot (one or many)": "鸦爪（一或多）",
  "Find on canvas": "在画布上查找",
  "Find text on canvas...": "在画布上查找文字…",
  "No matches found...": "没有找到匹配",
  "Escape to dismiss search": "按 Esc 关闭查找",
  "Crop image": "裁剪图片",
  "Finish image cropping": "完成裁剪",
  "Image cropping": "正在裁剪",
  "Uncropped dimension": "未裁剪尺寸",
  "Double click the image or press ENTER to crop the image": "双击图片，或按 Enter 开始裁剪",
  "Click outside the image or press ENTER or ESCAPE to finish cropping": "点击图片外部，或按 Enter / Esc 完成裁剪",
};

export function localizeUpstreamText(value: string | null | undefined): string | null | undefined {
  if (value == null) return value;
  const exact = UPSTREAM_LABELS[value];
  if (exact) return exact;
  const counted = value.match(/^(\d+) results?$/);
  if (counted) return `${counted[1]} 个结果`;
  const shortcut = value.split(" — ");
  if (shortcut.length === 2 && UPSTREAM_LABELS[shortcut[0]]) {
    return `${UPSTREAM_LABELS[shortcut[0]]} — ${shortcut[1]}`;
  }
  return value;
}

function writeIfChanged(current: string | null, next: string | null | undefined): string | null {
  if (next == null || next === current) return null;
  return next;
}

function applyUpstreamLabels(root: ParentNode): void {
  const scope = root instanceof Document ? root.body : root;
  if (!scope) return;
  scope.querySelectorAll<HTMLElement>("[title], [aria-label], [placeholder]").forEach((node) => {
    for (const name of ["title", "aria-label", "placeholder"] as const) {
      const next = writeIfChanged(node.getAttribute(name), localizeUpstreamText(node.getAttribute(name)));
      if (next) node.setAttribute(name, next);
    }
  });
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
  const replacements: Array<{ node: Text; next: string }> = [];
  let current = walker.nextNode();
  while (current) {
    const text = current.nodeValue ?? "";
    const next = localizeUpstreamText(text.trim());
    if (next && next !== text.trim()) replacements.push({ node: current as Text, next });
    current = walker.nextNode();
  }
  for (const replacement of replacements) replacement.node.nodeValue = replacement.next;
}

const KEEP_AFTER_STROKE = new Set(["arrow", "line"]);

export type DrawHold = { tool?: string; ids: Set<string> };

/**
 * Excalidraw drops the arrow tool the moment the stroke ends.
 *
 * Binding has already been decided by then. Putting the tool back only stops
 * the next drag from moving a note. A deliberate switch, with no new line,
 * still wins. Selection and the eraser are not drawing tools, so they stay
 * one-shot or momentary exactly as they were.
 */
export function noteDrawingTool(
  hold: DrawHold,
  tool: string | undefined,
  elements: readonly { id: string; type?: string; isDeleted?: boolean }[],
): string | null {
  const added = elements.some((element) =>
    !element.isDeleted
    && (element.type === "arrow" || element.type === "line")
    && !hold.ids.has(element.id));
  const restore = hold.tool && KEEP_AFTER_STROKE.has(hold.tool) && tool === "selection" && added
    ? hold.tool
    : null;
  hold.ids = new Set(elements.map((element) => element.id));
  hold.tool = restore ?? tool;
  return restore;
}

/** Whether a board change may move keyboard focus onto the canvas. */
export function shouldFocusCanvas(input: {
  editing: boolean;
  writing: boolean;
  drawerOpen: boolean;
  alreadyInside: boolean;
}): boolean {
  return !input.editing && !input.writing && !input.drawerOpen && !input.alreadyInside;
}

/** Put tool shortcuts on the canvas, unless a text field or the open library owns the keyboard. */
export function focusCanvasForKeys(): void {
  const active = document.activeElement as HTMLElement | null;
  const canvas = document.querySelector<HTMLElement>(".excalidraw");
  if (!canvas) return;
  const writing = active instanceof HTMLInputElement
    || active instanceof HTMLTextAreaElement
    || active instanceof HTMLSelectElement
    || Boolean(active?.isContentEditable);
  if (!shouldFocusCanvas({
    editing: Boolean(document.querySelector(".excalidraw-wysiwyg")),
    writing,
    drawerOpen: document.body.classList.contains("doodle-drawer-open"),
    alreadyInside: active === canvas || Boolean(active && canvas.contains(active)),
  })) return;
  canvas.focus({ preventScroll: true });
}

type AiTouchItem = { id?: string; x?: number; y?: number; w?: number; h?: number };
type AiBatchChange = {
  items: Array<Record<string, unknown>>;
  remove_ids: string[];
  updates: Array<{ id: string; patch: Record<string, unknown> }>;
};
let aiTouchSource: {
  getItems(): readonly unknown[];
  getApi(): ExcalidrawAPI | null;
  undo?(change: AiBatchChange): Promise<void>;
} | null = null;
let aiTouched: string[] = [];
let aiRevert: AiBatchChange | null = null;
let aiTouchListening = false;
let aiTouchSpace = false;
let aiUndoBusy = false;
let aiTouchRevision = "";
let aiUndoText = "撤销 AI";

function rememberAiBatch(ids: readonly string[], before: readonly unknown[], after: readonly unknown[]): void {
  aiTouched = [...new Set(ids.filter((id) => id))];
  const revert = aiBatchRevert(before as BoardItem[], after as BoardItem[], aiTouched);
  aiRevert = isEmptyDiff(revert) ? null : {
    items: revert.added as unknown as Array<Record<string, unknown>>,
    remove_ids: revert.removed,
    updates: revert.updated.map((entry) => ({ id: entry.id, patch: entry.patch as Record<string, unknown> })),
  };
  const editedNow = (after as BoardItem[]).filter((item) => revert.updated.some((entry) => entry.id === item.id));
  const addedNow = (after as BoardItem[]).filter((item) => revert.removed.includes(item.id));
  aiUndoText = aiUndoLabel({ added: revert.removed.length, edited: revert.updated.length, removed: revert.added.length, removedNames: revert.added.map((item) => item.title || item.text || ""), removedKinds: revert.added.map((item) => item.type), editedNames: editedNow.map((item) => item.title || item.text || ""), editedKinds: editedNow.map((item) => item.type), addedNames: addedNow.map((item) => item.title || item.text || ""), addedKinds: addedNow.map((item) => item.type) });
}

function clearAiBatch(): void {
  aiTouched = [];
  aiRevert = null;
  aiUndoText = "撤销 AI";
  paintAiTouches();
}

function aiTouchLayer(): HTMLElement {
  const existing = document.querySelector<HTMLElement>("#doodleAiTouch");
  if (existing) return existing;
  const layer = document.createElement("div");
  layer.id = "doodleAiTouch";
  layer.className = "doodle-ai-touch-layer";
  layer.hidden = true;
  document.body.append(layer);
  return layer;
}

function paintAiTouches(): void {
  const layer = aiTouchLayer();
  const api = aiTouchSource?.getApi() ?? null;
  const state = api?.getAppState?.() ?? {};
  const zoom = state.zoom as { value?: number } | number | undefined;
  const rects = aiTouchRects((aiTouchSource?.getItems() ?? []) as AiTouchItem[], aiTouched, {
    offsetLeft: Number(state.offsetLeft ?? 0),
    offsetTop: Number(state.offsetTop ?? 0),
    scrollX: Number(state.scrollX ?? 0),
    scrollY: Number(state.scrollY ?? 0),
    zoom: typeof zoom === "number" ? zoom : Number(zoom?.value ?? 1),
  });
  layer.hidden = rects.length === 0;
  const undo = undoAiButton();
  undo.hidden = !aiRevert;
  undo.textContent = aiUndoText;
  undo.dataset.revision = aiTouchRevision;
  layer.replaceChildren(...rects.map((rect) => {
    const mark = document.createElement("div");
    mark.className = "doodle-ai-touch";
    mark.dataset.aiTouch = rect.id;
    mark.style.left = `${rect.x}px`;
    mark.style.top = `${rect.y}px`;
    mark.style.width = `${rect.width}px`;
    mark.style.height = `${rect.height}px`;
    const badge = document.createElement("span");
    badge.textContent = aiBadgeLabel(rect.id, aiRevert?.remove_ids ?? []);
    mark.append(badge);
    return mark;
  }));
}

function undoAiButton(): HTMLButtonElement {
  const existing = document.querySelector<HTMLButtonElement>("#doodleUndoAi");
  if (existing) return existing;
  const button = document.createElement("button");
  button.id = "doodleUndoAi";
  button.type = "button";
  button.className = "doodle-undo-ai";
  button.textContent = "撤销 AI";
  button.hidden = true;
  button.addEventListener("click", () => {
    const change = aiRevert;
    const undo = aiTouchSource?.undo;
    if (!change || !undo || aiUndoBusy) return;
    aiUndoBusy = true;
    button.disabled = true;
    void undo(change).then(() => {
      clearAiBatch();
    }).catch((error: unknown) => {
      showError(error);
    }).finally(() => {
      aiUndoBusy = false;
      button.disabled = false;
    });
  });
  document.body.append(button);
  return button;
}

export function bindAiTouchSource(source: {
  getItems(): readonly unknown[];
  getApi(): ExcalidrawAPI | null;
  undo?(change: AiBatchChange): Promise<void>;
}): void {
  aiTouchSource = source;
  if (aiTouchListening) return;
  aiTouchListening = true;
  window.addEventListener("keydown", (event) => { if (event.code === "Space") aiTouchSpace = true; });
  window.addEventListener("keyup", (event) => { if (event.code === "Space") aiTouchSpace = false; });
  window.addEventListener("pointerdown", (event) => {
    if (!aiTouched.length || aiTouchSpace || event.button === 1) return;
    const canvas = document.querySelector(".excalidraw");
    if (!canvas?.contains(event.target as Node)) return;
    clearAiBatch();
  }, true);
}

export function queueAiTouches(
  ids: readonly string[],
  before: readonly unknown[] = [],
  after: readonly unknown[] = [],
  revision?: number,
): void {
  forgetPersonUndo(ids); rememberAiBatch(ids, before, after);
  aiTouchRevision = revision === undefined ? "" : String(revision);
  paintAiTouches();
}

/** Say who drew the current selection. Hidden when nothing on the board is selected. */
export function placeSelectionAuthor(items: readonly unknown[] | undefined, selected: Record<string, unknown> | null | undefined): void {
  const chip = document.querySelector<HTMLElement>("#doodleAuthorChip");
  if (!chip) return;
  const label = selectionAuthorLabel(selectionAuthorship(
    (items ?? []) as { id?: string; author?: string }[],
    selectedBoardIds(selected),
  ));
  chip.hidden = !label;
  chip.textContent = label ?? "";
}

/** Keep the badges on the objects while the camera moves. */
export function placeAiTouches(): void {
  if (aiTouched.length) paintAiTouches();
}

/** The properties panel is created when an arrow is selected, so keep watching. */
export function initUpstreamLabels(root: ParentNode = document): void {
  applyUpstreamLabels(root);
  const scope = root instanceof Document ? root.body : root;
  if (!scope) return;
  const observer = new MutationObserver(() => applyUpstreamLabels(scope));
  observer.observe(scope, { subtree: true, childList: true, attributes: true, attributeFilter: ["title", "aria-label"] });
}
