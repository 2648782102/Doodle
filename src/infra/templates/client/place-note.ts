/**
 * Double-click on empty canvas places a sticky note and edits it.
 *
 * The welcome card, the shortcut panel, and both READMEs already tell a person
 * to double-click empty canvas for a note. Excalidraw's own gesture creates a
 * bare text run instead: a one-line caption with no fill, easy to miss and
 * hard to grab. That is the gap between "a board" and "a sticky note".
 *
 * Selection stays Excalidraw's. This only runs for the resting selection tool
 * on empty canvas, so a chosen pen, arrow, or shape keeps its own gesture, and
 * a double-click on an existing object still edits that object.
 */

import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import { boardItemsToExcalidrawSkeleton } from "../../../board/canvas/to-excalidraw.js";
import { dismissWelcome } from "./banner.js";
import {
  clientPointFromScene,
  elementAt,
  scenePointFromClient,
  shouldPlaceNote,
  stickyNoteAt,
  STICKY_HEIGHT,
  STICKY_INK,
  STICKY_WIDTH,
  type SceneView,
} from "./sticky-note.js";
import { canvasThemeFor, readTheme } from "./theme.js";
import type { ExcalidrawAPI } from "./types.js";

function viewOf(appState: Record<string, unknown>): SceneView {
  const zoom = appState.zoom;
  const value = typeof zoom === "number" ? zoom
    : typeof zoom === "object" && zoom && "value" in zoom
      ? Number((zoom as { value?: unknown }).value)
      : 1;
  return {
    offsetLeft: typeof appState.offsetLeft === "number" ? appState.offsetLeft : 0,
    offsetTop: typeof appState.offsetTop === "number" ? appState.offsetTop : 0,
    scrollX: typeof appState.scrollX === "number" ? appState.scrollX : 0,
    scrollY: typeof appState.scrollY === "number" ? appState.scrollY : 0,
    zoom: Number.isFinite(value) && value > 0 ? value : 1,
  };
}

function newId(): string {
  return `note_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * The follow-up double-click is ours, and it must reach Excalidraw.
 *
 * Setting `editingTextElement` does not open the editor: Excalidraw only
 * mounts it from `startTextEditing`, which the canvas double-click calls.
 * Replaying the gesture onto the card we just inserted is that call. The flag
 * keeps this listener from swallowing the replay.
 */
let forwarding = false;

/**
 * Listen for the documented gesture and place the note ourselves.
 *
 * Capture phase, and only when the target is the canvas: the welcome card,
 * the library, and the toolbars are not the canvas, and a double-click there
 * must not drop a note behind them.
 */
export function initPlaceNote(deps: { getApi: () => ExcalidrawAPI | null }): void {
  window.addEventListener("dblclick", (event) => {
    if (forwarding) return;
    if (!(event.target instanceof HTMLCanvasElement)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const api = deps.getApi();
    if (!api?.getAppState) return;
    const appState = api.getAppState();
    const tool = (appState.activeTool as { type?: string } | undefined)?.type;
    const view = viewOf(appState);
    const point = scenePointFromClient({ x: event.clientX, y: event.clientY }, view);
    const hit = elementAt(api.getSceneElements(), point);
    if (!shouldPlaceNote(tool, hit, Boolean(appState.editingTextElement))) return;
    event.preventDefault();
    event.stopPropagation();
    forwarding = true;
    try {
      placeStickyNote(api, point, view, event.target);
    } finally {
      forwarding = false;
    }
  }, true);
}

function placeStickyNote(
  api: ExcalidrawAPI,
  point: { x: number; y: number },
  view: SceneView,
  canvas: HTMLCanvasElement,
): void {
  const theme = readTheme();
  const note = stickyNoteAt(point, newId());
  const created = convertToExcalidrawElements(
    boardItemsToExcalidrawSkeleton([note], canvasThemeFor(theme)) as never[],
    { regenerateIds: false },
  );
  const previous = (api.getAppState?.() as { currentItemStrokeColor?: string } | undefined)?.currentItemStrokeColor;
  // The editor paints new text with the active stroke. Yellow needs the note's ink.
  api.updateScene({
    elements: [...api.getSceneElements(), ...created],
    appState: { selectedElementIds: { [note.id]: true }, currentItemStrokeColor: note.style?.textColor ?? STICKY_INK },
    captureUpdate: "IMMEDIATELY",
  });
  // The note exists even before the debounced save. The card must not cover it.
  dismissWelcome();
  const center = clientPointFromScene(
    { x: point.x + STICKY_WIDTH / 2, y: point.y + STICKY_HEIGHT / 2 },
    view,
  );
  canvas.dispatchEvent(new MouseEvent("dblclick", {
    bubbles: true,
    cancelable: true,
    clientX: center.x,
    clientY: center.y,
    view: window,
  }));
  if (previous) {
    api.updateScene({ appState: { currentItemStrokeColor: previous }, captureUpdate: "NEVER" });
  }
}
