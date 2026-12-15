import { useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { createId } from "@doodle/core";
import type { BoardCommand, BoardItem, BoardMeta, BoardState, HistoryEntry, Point } from "@doodle/contracts";
import { findNearestPort, getPorts, portPoint, routeEdge } from "@doodle/core";
import {
  BOARD_ID,
  createBoard,
  deleteBoard,
  downloadBlob,
  fetchBoard,
  fetchBoards,
  fetchHistory,
  importAsNewBoard,
  renameBoard,
  sendCommands,
  switchBoard,
} from "../api.js";
import { duplicateItems, inverseCommands } from "../board-history.js";
import {
  GRID_SIZE,
  alignPatches,
  computeAlignment,
  distributePatches,
  normalizeRect,
  rectsIntersect,
  resizeWithHandle,
  snap,
  zOrderPatches,
  type AlignMode,
  type Rect,
  type ZAction,
} from "../board-geometry.js";
import {
  DEFAULT_SIZE,
  TOOL_ITEM_TYPE,
  boundsOf,
  clamp,
  selectionPortPoint,
  sortItems,
  type ContextMenuState,
  type Drag,
  type Guide,
  type HandleId,
  type ShapeTool,
  type Theme,
  type Toast,
  type Tool,
  type Viewport,
} from "../board-model.js";

interface UndoEntry {
  commands: BoardCommand[];
  inverse: BoardCommand[];
  label: string;
}

interface ConnectDraft {
  fromId: string;
  fromPortId: string;
  start: Point;
  current: Point;
  hit: { itemId: string; portId: string; point: Point } | null;
}

interface Editing {
  id: string;
  value: string;
}

const SHAPE_TOOLS: ShapeTool[] = ["note", "rect", "ellipse", "diamond", "text"];
const TOOL_KEYS: Record<string, Tool> = {
  v: "select", h: "hand", n: "note", r: "rect", o: "ellipse",
  d: "diamond", t: "text", l: "connector", p: "pen", e: "erase",
};

export function useBoard() {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const previewRef = useRef<Record<string, BoardItem>>({});
  const itemsRef = useRef<Record<string, BoardItem>>({});
  const revisionRef = useRef(0);
  const ownRevisionRef = useRef(-1);
  const undoRef = useRef<UndoEntry[]>([]);
  const redoRef = useRef<UndoEntry[]>([]);
  const connectDraftRef = useRef<ConnectDraft | null>(null);
  const selectedRef = useRef<string[]>([]);
  const clipboardRef = useRef<BoardItem[]>([]);
  const pasteCountRef = useRef(0);
  const spaceRef = useRef(false);
  const editingRef = useRef<Editing | null>(null);
  const toastIdRef = useRef(0);
  const pulseTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const snapRef = useRef(true);
  const colorRef = useRef("#fde68a");
  const inkRef = useRef("#26323d");
  const boardNameRef = useRef(BOARD_ID);

  const [items, setItems] = useState<Record<string, BoardItem>>({});
  const [preview, setPreviewState] = useState<Record<string, BoardItem>>({});
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [tool, setToolState] = useState<Tool>("select");
  const [selected, setSelected] = useState<string[]>([]);
  const [connectDraft, setConnectDraftState] = useState<ConnectDraft | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [createDraft, setCreateDraft] = useState<Rect | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, scale: 1 });
  const [revision, setRevision] = useState(0);
  const [boardName, setBoardName] = useState<string>(BOARD_ID);
  const [connection, setConnection] = useState<"online" | "reconnecting">("reconnecting");
  const [isPanning, setIsPanning] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [snapEnabled, setSnapEnabledState] = useState(true);
  const [color, setColorState] = useState("#fde68a");
  const [ink, setInkState] = useState("#26323d");
  const [editing, setEditingState] = useState<Editing | null>(null);
  const [pulses, setPulses] = useState<Record<string, "human" | "ai">>({});
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [canPaste, setCanPaste] = useState(false);
  const [boards, setBoards] = useState<BoardMeta[] | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [theme, setThemeState] = useState<Theme>(() => (localStorage.getItem("doodle-theme") as Theme) || "paper");
  const [loading, setLoading] = useState(true);

  selectedRef.current = selected;
  snapRef.current = snapEnabled;
  colorRef.current = color;
  inkRef.current = ink;
  editingRef.current = editing;
  boardNameRef.current = boardName;

  function setTool(next: Tool) {
    setToolState(next);
    setConnectDraft(null);
    connectDraftRef.current = null;
    setContextMenu(null);
  }

  function setSnapEnabled(next: boolean) {
    setSnapEnabledState(next);
  }

  function setColor(next: string) {
    setColorState(next);
    const ids = selectedRef.current.filter((id) => itemsRef.current[id] && !itemsRef.current[id].locked);
    if (ids.length) {
      void commit(ids.map((id) => ({ type: "item.update" as const, actor: "human" as const, id, patch: { color: next } })), "改颜色");
    }
  }

  function setInk(next: string) {
    setInkState(next);
  }

  function setTheme(next: Theme) {
    setThemeState(next);
    localStorage.setItem("doodle-theme", next);
  }

  function setPreview(next: Record<string, BoardItem>) {
    previewRef.current = next;
    setPreviewState(next);
  }

  function setConnectDraft(next: ConnectDraft | null) {
    connectDraftRef.current = next;
    setConnectDraftState(next);
  }

  function setEditing(next: Editing | null) {
    editingRef.current = next;
    setEditingState(next);
  }

  function pushToast(kind: Toast["kind"], message: string, actionLabel?: string, onAction?: () => void) {
    const id = ++toastIdRef.current;
    setToasts((current) => [...current.slice(-3), { id, kind, message, actionLabel, onAction }]);
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), kind === "error" ? 6000 : 4000);
  }

  function dismissToast(id: number) {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }

  function capturePointer(event: ReactPointerEvent) {
    try {
      (event.currentTarget as Element).setPointerCapture(event.pointerId);
    } catch {
      // pointer capture is best-effort
    }
  }

  function releasePointer(event?: ReactPointerEvent) {
    if (!event) return;
    try {
      (event.currentTarget as Element).releasePointerCapture(event.pointerId);
    } catch {
      // pointer capture is best-effort
    }
  }

  function zoomToFit() {
    const svg = svgRef.current;
    const boxes = Object.values(itemsRef.current).map(boundsOf);
    if (!svg || !boxes.length) {
      setViewport({ x: 0, y: 0, scale: 1 });
      return;
    }
    const minX = Math.min(...boxes.map((box) => box.x));
    const minY = Math.min(...boxes.map((box) => box.y));
    const maxX = Math.max(...boxes.map((box) => box.x + box.w));
    const maxY = Math.max(...boxes.map((box) => box.y + box.h));
    const padding = 100;
    const scale = clamp(
      Math.min(svg.clientWidth / (maxX - minX + padding), svg.clientHeight / (maxY - minY + padding)),
      0.2,
      1.6,
    );
    setViewport({
      scale,
      x: svg.clientWidth / 2 - ((minX + maxX) / 2) * scale,
      y: svg.clientHeight / 2 - ((minY + maxY) / 2) * scale,
    });
  }

  function zoomBy(factor: number) {
    const svg = svgRef.current;
    if (!svg) return;
    const px = svg.clientWidth / 2;
    const py = svg.clientHeight / 2;
    setViewport((current) => {
      const scale = clamp(current.scale * factor, 0.2, 4);
      const ratio = scale / current.scale;
      return { scale, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio };
    });
  }

  function updateUndoState() {
    setCanUndo(undoRef.current.length > 0);
    setCanRedo(redoRef.current.length > 0);
  }

  function syncFromState(next: BoardState) {
    itemsRef.current = next.items;
    revisionRef.current = next.revision;
    setItems(itemsRef.current);
    setRevision(next.revision);
    if (next.name) setBoardName(next.name);
  }

  function refreshHistory() {
    void fetchHistory().then(setHistory).catch(() => undefined);
  }

  function pulse(touched: string[], actor: "human" | "ai") {
    if (!touched.length) return;
    setPulses((current) => {
      const next = { ...current };
      for (const id of touched) next[id] = actor;
      return next;
    });
    const timer = setTimeout(() => {
      setPulses((current) => {
        const next = { ...current };
        for (const id of touched) delete next[id];
        return next;
      });
    }, 1500);
    pulseTimersRef.current.push(timer);
  }

  function applyRemoteState(next: { revision: number; state: BoardState; touched?: string[]; actor?: "human" | "ai" }) {
    if (next.revision < revisionRef.current) return;
    if (dragRef.current && next.revision > revisionRef.current) {
      dragRef.current = null;
      setPreview({});
      setGuides([]);
      setMarquee(null);
      setCreateDraft(null);
      setIsPanning(false);
      pushToast("error", "画板已被更新，当前操作已取消", "载入最新", () => void load());
    }
    const own = next.revision === ownRevisionRef.current;
    syncFromState(next.state);
    refreshHistory();
    if (!own && next.touched?.length && next.actor) {
      pulse(next.touched, next.actor);
      if (next.actor === "ai") pushToast("ai", `AI 更新了 ${next.touched.length} 个对象`);
    }
  }

  async function load() {
    try {
      const [state, entries] = await Promise.all([fetchBoard(), fetchHistory()]);
      syncFromState(state);
      setHistory(entries);
      setLoading(false);
    } catch (cause) {
      setLoading(false);
      pushToast("error", cause instanceof Error ? cause.message : "加载画板失败");
    }
  }

  useEffect(() => {
    void load();
    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelay = 500;

    const connect = () => {
      if (disposed) return;
      socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?board=${BOARD_ID}`);
      socket.onopen = () => setConnection("online");
      socket.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        try {
          const next = JSON.parse(event.data) as { revision?: number; state?: BoardState; touched?: string[]; actor?: "human" | "ai" };
          if (typeof next.revision === "number" && next.state) {
            applyRemoteState({ revision: next.revision, state: next.state, touched: next.touched, actor: next.actor });
            retryDelay = 500;
          }
        } catch {
          // ignore malformed socket messages
        }
      };
      socket.onclose = () => {
        if (disposed) return;
        setConnection("reconnecting");
        retryTimer = setTimeout(() => {
          void load();
          connect();
        }, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 5000);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      for (const timer of pulseTimersRef.current) clearTimeout(timer);
      socket?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const rect = svg.getBoundingClientRect();
        const px = event.clientX - rect.left;
        const py = event.clientY - rect.top;
        const factor = event.deltaY > 0 ? 0.9 : 1.1;
        setViewport((current) => {
          const scale = clamp(current.scale * factor, 0.2, 4);
          const ratio = scale / current.scale;
          return { scale, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio };
        });
        return;
      }
      const dx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
      const dy = event.shiftKey && event.deltaX === 0 ? 0 : event.deltaY;
      setViewport((current) => ({ ...current, x: current.x - dx, y: current.y - dy }));
    };
    svg.addEventListener("wheel", handleWheel, { passive: false });
    return () => svg.removeEventListener("wheel", handleWheel);
  }, []);

  async function commit(
    commands: BoardCommand[],
    label: string,
    options: { record?: boolean } = {},
  ): Promise<BoardState | null> {
    const before = itemsRef.current;
    try {
      const state = await sendCommands(commands, revisionRef.current);
      ownRevisionRef.current = state.revision;
      const inverse = inverseCommands(before, state.items);
      if (options.record !== false && inverse.length) {
        undoRef.current.push({ commands, inverse, label });
        if (undoRef.current.length > 100) undoRef.current.shift();
        redoRef.current = [];
        updateUndoState();
      }
      syncFromState(state);
      refreshHistory();
      return state;
    } catch (cause) {
      const code = (cause as Error & { code?: string }).code;
      if (code === "REVISION_CONFLICT") {
        pushToast("error", "画板已被其他人更新，这次操作没有保存", "载入最新", () => void load());
      } else {
        pushToast("error", cause instanceof Error ? cause.message : "写入失败");
      }
      return null;
    }
  }

  async function send(command: BoardCommand) {
    return commit([command], "编辑画板");
  }

  async function undo() {
    const action = undoRef.current.pop();
    if (!action) return;
    const state = await commit(action.inverse, "撤销", { record: false });
    if (state) {
      redoRef.current.push(action);
      updateUndoState();
    } else {
      undoRef.current.push(action);
    }
  }

  async function redo() {
    const action = redoRef.current.pop();
    if (!action) return;
    const state = await commit(action.commands, "重做", { record: false });
    if (state) {
      undoRef.current.push(action);
      updateUndoState();
    } else {
      redoRef.current.push(action);
    }
  }

  function startEdit(id: string) {
    const item = itemsRef.current[id];
    if (!item || item.locked) return;
    setEditing({ id, value: item.type === "line" ? item.relation ?? item.text : item.text });
  }

  async function commitEdit() {
    const current = editingRef.current;
    if (!current) return;
    setEditing(null);
    const item = itemsRef.current[current.id];
    if (!item) return;
    const previous = item.type === "line" ? item.relation ?? item.text : item.text;
    if (current.value === previous) return;
    const patch = item.type === "line" ? { text: current.value, relation: current.value } : { text: current.value };
    await send({ type: "item.update", actor: "human", id: current.id, patch });
  }

  function cancelEdit() {
    setEditing(null);
  }

  function setEditingValue(value: string) {
    const current = editingRef.current;
    if (current) setEditing({ ...current, value });
  }

  async function updateText(id: string, text: string) {
    await send({ type: "item.update", actor: "human", id, patch: { text } });
  }

  function unlockedSelected(): string[] {
    return selectedRef.current.filter((id) => itemsRef.current[id] && !itemsRef.current[id].locked);
  }

  async function deleteSelected() {
    const ids = unlockedSelected();
    const skipped = selectedRef.current.length - ids.length;
    if (!ids.length) {
      if (skipped) pushToast("info", "锁定的对象不能删除，先解锁");
      return;
    }
    await send({ type: "item.remove", actor: "human", ids });
    setSelected([]);
    if (skipped) pushToast("info", `已删除 ${ids.length} 个对象，跳过 ${skipped} 个锁定对象`);
  }

  async function duplicateSelected() {
    const source = selectedRef.current.map((id) => itemsRef.current[id]).filter(Boolean);
    if (!source.length) return;
    const clones = duplicateItems(source);
    const state = await commit(clones.map((item) => ({ type: "item.add" as const, actor: "human" as const, item })), "复制对象");
    if (state) setSelected(clones.map((item) => item.id!));
  }

  function copySelected() {
    const source = selectedRef.current.map((id) => itemsRef.current[id]).filter(Boolean);
    if (!source.length) return;
    clipboardRef.current = source.map((item) => ({ ...item }));
    pasteCountRef.current = 0;
    setCanPaste(true);
    pushToast("info", `已复制 ${source.length} 个对象`);
  }

  async function paste() {
    if (!clipboardRef.current.length) return;
    pasteCountRef.current += 1;
    const clones = duplicateItems(clipboardRef.current, 24 * pasteCountRef.current);
    const state = await commit(clones.map((item) => ({ type: "item.add" as const, actor: "human" as const, item })), "粘贴");
    if (state) setSelected(clones.map((item) => item.id!));
  }

  function selectAll() {
    setSelected(Object.keys(itemsRef.current));
  }

  async function nudge(dx: number, dy: number, big: boolean) {
    const ids = unlockedSelected();
    if (!ids.length) return;
    const step = (snapRef.current ? GRID_SIZE : 1) * (big ? 5 : 1);
    const commands: BoardCommand[] = ids.flatMap((id) => {
      const item = itemsRef.current[id];
      if (!item) return [];
      return [{ type: "item.update" as const, actor: "human" as const, id, patch: { x: item.x + dx * step, y: item.y + dy * step } }];
    });
    if (commands.length) await commit(commands, "微移对象");
  }

  async function updateSelected(patch: Partial<Pick<BoardItem, "fontSize" | "kind">>) {
    const ids = unlockedSelected();
    if (!ids.length) return;
    await commit(ids.map((id) => ({ type: "item.update" as const, actor: "human" as const, id, patch })), "修改属性");
  }

  async function setItemGeometry(id: string, patch: { x?: number; y?: number; w?: number; h?: number }) {
    await send({ type: "item.update", actor: "human", id, patch });
  }

  async function toggleLock() {
    const ids = selectedRef.current.filter((id) => itemsRef.current[id]);
    if (!ids.length) return;
    const allLocked = ids.every((id) => itemsRef.current[id].locked);
    await commit(ids.map((id) => ({ type: "item.update" as const, actor: "human" as const, id, patch: { locked: !allLocked } })), allLocked ? "解锁" : "锁定");
  }

  async function reorder(action: ZAction) {
    const ids = selectedRef.current;
    if (!ids.length) return;
    const patches = zOrderPatches(Object.values(itemsRef.current), ids, action);
    if (!patches.length) return;
    await commit(patches.map(({ id, patch }) => ({ type: "item.update" as const, actor: "human" as const, id, patch })), "调整图层");
  }

  async function align(mode: AlignMode) {
    const source = unlockedSelected().map((id) => itemsRef.current[id]);
    const patches = alignPatches(source, mode);
    if (!patches.length) return;
    await commit(patches.map(({ id, patch }) => ({ type: "item.update" as const, actor: "human" as const, id, patch })), "对齐");
  }

  async function distribute(axis: "h" | "v") {
    const source = unlockedSelected().map((id) => itemsRef.current[id]);
    const patches = distributePatches(source, axis).filter(({ patch }) => patch.x !== undefined || patch.y !== undefined);
    if (!patches.length) return;
    await commit(patches.map(({ id, patch }) => ({ type: "item.update" as const, actor: "human" as const, id, patch })), "分布");
  }

  function focusItem(id: string) {
    const item = itemsRef.current[id];
    const svg = svgRef.current;
    if (!item || !svg) return;
    const box = boundsOf(item);
    setSelected([id]);
    setViewport((current) => ({
      ...current,
      x: svg.clientWidth / 2 - (box.x + box.w / 2) * current.scale,
      y: svg.clientHeight / 2 - (box.y + box.h / 2) * current.scale,
    }));
  }

  async function runAiPrompt(prompt: string) {
    const value = prompt.trim();
    if (!value) return;
    if (value.includes("整理")) {
      const nodes = Object.values(itemsRef.current).filter((item) => item.kind && !item.locked);
      const commands: BoardCommand[] = nodes.map((item, index) => ({
        type: "item.update",
        actor: "ai",
        id: item.id,
        patch: { x: snap(80 + (index % 3) * 260), y: snap(100 + Math.floor(index / 3) * 150) },
      }));
      if (commands.length) await commit(commands, "AI 整理布局", { record: false });
      return;
    }
    if (value.includes("风险")) {
      await commit(
        [{
          type: "item.add",
          actor: "ai",
          item: {
            type: "rect", kind: "risk", x: snap(120), y: snap(120), w: 200, h: 96,
            text: value.replace(/.*风险[:：]?\s*/, "") || "风险", color: "#fecaca",
          },
        }],
        "AI 新增风险",
        { record: false },
      );
      return;
    }
    if (value.includes("示例") || value.toLowerCase().includes("demo")) {
      await createDemo();
      return;
    }
    await commit(
      [{ type: "item.add", actor: "ai", item: { type: "note", x: snap(120), y: snap(120), w: 180, h: 140, text: value, color: "#fde68a" } }],
      "AI 添加便签",
      { record: false },
    );
  }

  async function createDemo() {
    const state = await commit(
      [{
        type: "diagram",
        actor: "ai",
        diagram: {
          layout: "architecture",
          origin: { x: 120, y: 120 },
          nodes: [
            { id: "idea", label: "本地优先画板", kind: "idea" },
            { id: "server", label: "服务器权威状态", kind: "decision", shape: "decision" },
            { id: "human", label: "人：画布编辑", kind: "task" },
            { id: "ai", label: "AI：MCP 命令", kind: "task" },
            { id: "risk", label: " revision 冲突", kind: "risk" },
          ],
          edges: [
            { from: "human", to: "server", relation: "调用" },
            { from: "ai", to: "server", relation: "调用" },
            { from: "server", to: "idea", relation: "属于" },
            { from: "server", to: "risk", relation: "导致" },
          ],
        },
      }],
      "生成示例图",
      { record: false },
    );
    if (state) zoomToFit();
  }

  function exportJson() {
    const state: BoardState = {
      id: BOARD_ID,
      name: boardNameRef.current,
      revision: revisionRef.current,
      items: itemsRef.current,
      updatedAt: Date.now(),
    };
    downloadBlob(new Blob([JSON.stringify({ schemaVersion: 1, state }, null, 2)], { type: "application/json" }), `${boardNameRef.current || BOARD_ID}.doodle.json`);
  }

  async function importJson(file: File) {
    try {
      const parsed = JSON.parse(await file.text()) as { state?: { items?: Record<string, BoardItem> }; items?: Record<string, BoardItem> };
      const items = parsed.state?.items ?? parsed.items;
      if (!items || typeof items !== "object" || !Object.keys(items).length) {
        pushToast("error", "文件里没有可导入的对象");
        return;
      }
      const name = file.name.replace(/\.(doodle\.)?json$/i, "");
      pushToast("info", "正在导入为新画板…");
      const id = await importAsNewBoard(name, Object.values(items));
      switchBoard(id);
    } catch (cause) {
      pushToast("error", cause instanceof Error ? cause.message : "导入失败");
    }
  }

  async function loadBoards() {
    try {
      setBoards(await fetchBoards());
    } catch {
      setBoards(null);
      pushToast("error", "无法加载画板列表");
    }
  }

  async function newBoard(name?: string) {
    try {
      const created = await createBoard(name);
      switchBoard(created.id);
    } catch (cause) {
      pushToast("error", cause instanceof Error ? cause.message : "创建画板失败");
    }
  }

  async function renameCurrent(name: string) {
    try {
      const meta = await renameBoard(name);
      setBoardName(meta.name);
      pushToast("info", "画板已重命名");
    } catch (cause) {
      pushToast("error", cause instanceof Error ? cause.message : "重命名失败");
    }
  }

  async function deleteCurrent() {
    try {
      await deleteBoard();
      const remaining = (await fetchBoards()).filter((meta) => meta.id !== BOARD_ID);
      if (remaining.length) switchBoard(remaining[0].id);
      else {
        const created = await createBoard("默认画板");
        switchBoard(created.id);
      }
    } catch (cause) {
      pushToast("error", cause instanceof Error ? cause.message : "删除画板失败");
    }
  }

  function boardPoint(event: ReactMouseEvent): Point {
    const rect = svgRef.current!.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left - viewport.x) / viewport.scale,
      y: (event.clientY - rect.top - viewport.y) / viewport.scale,
    };
  }

  function screenPoint(event: ReactPointerEvent): Point {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function startPan(event: ReactPointerEvent) {
    event.preventDefault();
    capturePointer(event);
    dragRef.current = { mode: "pan", start: screenPoint(event), origin: { x: viewport.x, y: viewport.y } };
    setIsPanning(true);
  }

  function startCreate(event: ReactPointerEvent, shapeTool: ShapeTool) {
    capturePointer(event);
    const point = boardPoint(event);
    dragRef.current = { mode: "create", start: point, current: point, tool: shapeTool };
    setCreateDraft(normalizeRect(point, point));
  }

  function onBackgroundDown(event: ReactPointerEvent) {
    if (event.button === 2) return;
    event.preventDefault();
    setContextMenu(null);
    if (event.button === 1 || spaceRef.current || tool === "hand") {
      startPan(event);
      return;
    }
    const point = boardPoint(event);
    if (SHAPE_TOOLS.includes(tool as ShapeTool)) {
      startCreate(event, tool as ShapeTool);
      return;
    }
    if (tool === "pen") {
      capturePointer(event);
      dragRef.current = { mode: "stroke", points: [point] };
      setPreview({
        temp: { id: "temp", type: "stroke", x: 0, y: 0, w: 0, h: 0, text: "", color: inkRef.current, author: "human", createdAt: 0, updatedAt: 0, points: [point] },
      });
      return;
    }
    if (tool === "select" && event.button === 0) {
      capturePointer(event);
      dragRef.current = { mode: "marquee", start: point, current: point };
      setMarquee(normalizeRect(point, point));
      setSelected([]);
      return;
    }
    setSelected([]);
  }

  function onPortDown(event: ReactPointerEvent, item: BoardItem, portId: string) {
    event.stopPropagation();
    event.preventDefault();
    capturePointer(event);
    const port = getPorts(item).find((candidate) => candidate.id === portId);
    const start = port
      ? selectionPortPoint(item, port)
      : { x: item.x + item.w, y: item.y + item.h / 2 };
    setConnectDraft({ fromId: item.id, fromPortId: portId, start, current: start, hit: null });
  }

  function onItemDown(event: ReactPointerEvent, item: BoardItem) {
    if (event.button === 2) return;
    event.stopPropagation();
    event.preventDefault();
    setContextMenu(null);
    if (event.button === 1 || spaceRef.current || tool === "hand") {
      startPan(event);
      return;
    }
    if (tool === "erase") {
      if (!item.locked) void send({ type: "item.remove", actor: "human", ids: [item.id] });
      return;
    }
    if (tool === "connector") {
      const port = getPorts(item)[0] ?? { id: "right", side: "right" as const, offset: 0.5 };
      const start = portPoint(item, port.id) ?? { x: item.x + item.w, y: item.y + item.h / 2 };
      capturePointer(event);
      setConnectDraft({ fromId: item.id, fromPortId: port.id, start, current: start, hit: null });
      return;
    }
    if (SHAPE_TOOLS.includes(tool as ShapeTool)) {
      startCreate(event, tool as ShapeTool);
      return;
    }
    if (tool === "pen") {
      const point = boardPoint(event);
      capturePointer(event);
      dragRef.current = { mode: "stroke", points: [point] };
      return;
    }
    if (tool !== "select") return;
    const ids = event.shiftKey
      ? selected.includes(item.id) ? selected.filter((id) => id !== item.id) : [...selected, item.id]
      : selected.includes(item.id) ? selected : [item.id];
    setSelected(ids);
    if (item.locked) return;
    const movable = ids.filter((id) => !itemsRef.current[id]?.locked);
    if (!movable.length) return;
    capturePointer(event);
    dragRef.current = {
      mode: "move",
      start: boardPoint(event),
      origins: movable.map((id) => [id, { x: itemsRef.current[id].x, y: itemsRef.current[id].y }] as [string, Point]),
    };
  }

  function onResizeDown(event: ReactPointerEvent, item: BoardItem, handle: HandleId) {
    event.stopPropagation();
    event.preventDefault();
    capturePointer(event);
    dragRef.current = { mode: "resize", start: boardPoint(event), id: item.id, origin: item, handle };
  }

  function onMove(event: ReactPointerEvent) {
    const connect = connectDraftRef.current;
    if (connect) {
      const point = boardPoint(event);
      const hit = findNearestPort(itemsRef.current, point, 24 / viewport.scale, connect.fromId);
      setConnectDraft({
        ...connect,
        current: hit?.point ?? point,
        hit: hit ? { itemId: hit.itemId, portId: hit.port.id, point: hit.point } : null,
      });
      return;
    }
    const drag = dragRef.current;
    if (!drag) return;
    const point = boardPoint(event);
    if (drag.mode === "pan") {
      const currentPoint = screenPoint(event);
      setViewport((current) => ({
        ...current,
        x: drag.origin.x + currentPoint.x - drag.start.x,
        y: drag.origin.y + currentPoint.y - drag.start.y,
      }));
      return;
    }
    if (drag.mode === "marquee") {
      drag.current = point;
      setMarquee(normalizeRect(drag.start, point));
      return;
    }
    if (drag.mode === "create") {
      drag.current = point;
      setCreateDraft(normalizeRect(drag.start, point));
      return;
    }
    if (drag.mode === "stroke") {
      const last = drag.points[drag.points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) < 2 / viewport.scale) return;
      drag.points.push(point);
      setPreview({
        temp: { id: "temp", type: "stroke", x: 0, y: 0, w: 0, h: 0, text: "", color: inkRef.current, author: "human", createdAt: 0, updatedAt: 0, points: [...drag.points] },
      });
      return;
    }
    if (drag.mode === "move") {
      const dx = point.x - drag.start.x;
      const dy = point.y - drag.start.y;
      const moving: BoardItem[] = [];
      for (const [id, origin] of drag.origins) {
        const item = itemsRef.current[id];
        if (!item) continue;
        moving.push({ ...item, x: snap(origin.x + dx, snapRef.current), y: snap(origin.y + dy, snapRef.current) });
      }
      const movingIds = new Set(moving.map((item) => item.id));
      const statics = Object.values(itemsRef.current).filter((item) => !movingIds.has(item.id));
      const alignment = computeAlignment(moving, statics, 6 / viewport.scale);
      const next: Record<string, BoardItem> = {};
      for (const item of moving) {
        next[item.id] = { ...item, x: item.x + alignment.dx, y: item.y + alignment.dy };
      }
      setGuides(alignment.guides);
      setPreview(next);
      return;
    }
    if (drag.mode === "resize") {
      const resized = resizeWithHandle(drag.origin, drag.handle, point.x - drag.start.x, point.y - drag.start.y);
      setPreview({
        [drag.id]: snapRef.current
          ? { ...resized, x: snap(resized.x), y: snap(resized.y), w: snap(resized.w), h: snap(resized.h) }
          : resized,
      });
    }
  }

  async function onUp(event?: ReactPointerEvent) {
    releasePointer(event);
    const connect = connectDraftRef.current;
    if (connect) {
      setConnectDraft(null);
      if (connect.hit && connect.hit.itemId !== connect.fromId) {
        const route = routeEdge(connect.start, connect.hit.point, "orthogonal");
        await commit([{
          type: "item.add",
          actor: "human",
          item: {
            type: "line",
            x: connect.start.x,
            y: connect.start.y,
            w: connect.hit.point.x - connect.start.x,
            h: connect.hit.point.y - connect.start.y,
            text: "关联",
            color: inkRef.current,
            relation: "关联",
            startItemId: connect.fromId,
            endItemId: connect.hit.itemId,
            fromPortId: connect.fromPortId,
            toPortId: connect.hit.portId,
            route,
            routeMode: "orthogonal",
          },
        }], "连接对象");
      }
      return;
    }
    const drag = dragRef.current;
    dragRef.current = null;
    setIsPanning(false);
    setGuides([]);
    if (!drag) return;
    const currentPreview = previewRef.current;
    if (drag.mode === "marquee") {
      const rect = normalizeRect(drag.start, drag.current);
      const ids = Object.values(itemsRef.current)
        .filter((item) => rectsIntersect(rect, boundsOf(item)))
        .map((item) => item.id);
      setSelected(ids);
      setMarquee(null);
      setPreview({});
      return;
    }
    if (drag.mode === "create") {
      setCreateDraft(null);
      const rect = normalizeRect(drag.start, drag.current);
      const size = DEFAULT_SIZE[drag.tool];
      const tiny = rect.w < 8 && rect.h < 8;
      const box = tiny
        ? { x: snap(drag.start.x - size.w / 2), y: snap(drag.start.y - size.h / 2), w: size.w, h: size.h }
        : { x: snap(rect.x), y: snap(rect.y), w: Math.max(40, snap(rect.w)), h: Math.max(40, snap(rect.h)) };
      const id = createId(TOOL_ITEM_TYPE[drag.tool]);
      const isText = drag.tool === "text";
      const state = await commit([{
        type: "item.add",
        actor: "human",
        item: {
          id,
          type: TOOL_ITEM_TYPE[drag.tool],
          ...box,
          text: "",
          color: isText ? inkRef.current : colorRef.current,
          ...(isText ? { fontSize: 20 } : {}),
        },
      }], "创建对象");
      setTool("select");
      if (state) {
        setSelected([id]);
        if (drag.tool === "note" || drag.tool === "text") startEdit(id);
      }
      return;
    }

    try {
      if (drag.mode === "move") {
        const commands: BoardCommand[] = [];
        for (const [id] of drag.origins) {
          const item = currentPreview[id];
          const original = itemsRef.current[id];
          if (item && original && (item.x !== original.x || item.y !== original.y)) {
            commands.push({ type: "item.update", actor: "human", id, patch: { x: item.x, y: item.y } });
          }
        }
        if (commands.length) await commit(commands, "移动对象");
      } else if (drag.mode === "resize") {
        const item = currentPreview[drag.id];
        if (item && JSON.stringify(item) !== JSON.stringify(drag.origin)) {
          await send({ type: "item.update", actor: "human", id: drag.id, patch: { x: item.x, y: item.y, w: item.w, h: item.h, points: item.points } });
        }
      } else if (drag.mode === "stroke") {
        const stroke = currentPreview.temp;
        if (stroke?.points && stroke.points.length > 1) {
          await commit([{
            type: "item.add",
            actor: "human",
            item: { type: "stroke", x: 0, y: 0, w: 1, h: 1, text: "", color: inkRef.current, points: stroke.points },
          }], "手绘");
        }
      }
    } finally {
      setPreview({});
    }
  }

  function onDoubleClick(event: ReactMouseEvent, item: BoardItem | null) {
    event.preventDefault();
    if (item) {
      startEdit(item.id);
      return;
    }
    if (tool !== "select") return;
    const point = boardPoint(event);
    const id = createId("note");
    void commit([{
      type: "item.add",
      actor: "human",
      item: { id, type: "note", x: snap(point.x - 90), y: snap(point.y - 70), w: 180, h: 140, text: "", color: colorRef.current },
    }], "创建便签").then((state) => {
      if (state) {
        setSelected([id]);
        startEdit(id);
      }
    });
  }

  function onContextMenu(event: ReactMouseEvent, item: BoardItem | null) {
    event.preventDefault();
    let ids: string[] = [];
    if (item) {
      ids = selected.includes(item.id) ? selected : [item.id];
      setSelected(ids);
    }
    setContextMenu({ x: event.clientX, y: event.clientY, ids });
  }

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT" || target?.isContentEditable) return;
      if (event.code === "Space" && !event.repeat) {
        spaceRef.current = true;
        setSpaceHeld(true);
        event.preventDefault();
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (mod && key === "z") { event.preventDefault(); if (event.shiftKey) void redo(); else void undo(); return; }
      if (mod && key === "y") { event.preventDefault(); void redo(); return; }
      if (mod && key === "a") { event.preventDefault(); selectAll(); return; }
      if (mod && key === "c") { event.preventDefault(); copySelected(); return; }
      if (mod && key === "v") { event.preventDefault(); void paste(); return; }
      if (mod && key === "d") { event.preventDefault(); void duplicateSelected(); return; }
      if (mod && key === "s") { event.preventDefault(); exportJson(); return; }
      if (mod) return;
      if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); void deleteSelected(); return; }
      if (event.key === "Escape") {
        setContextMenu(null);
        setShowHelp(false);
        setSelected([]);
        setConnectDraft(null);
        setMarquee(null);
        setCreateDraft(null);
        dragRef.current = null;
        return;
      }
      if (event.key === "ArrowLeft") { event.preventDefault(); void nudge(-1, 0, event.shiftKey); return; }
      if (event.key === "ArrowRight") { event.preventDefault(); void nudge(1, 0, event.shiftKey); return; }
      if (event.key === "ArrowUp") { event.preventDefault(); void nudge(0, -1, event.shiftKey); return; }
      if (event.key === "ArrowDown") { event.preventDefault(); void nudge(0, 1, event.shiftKey); return; }
      if (event.key === "+" || event.key === "=") { zoomBy(1.15); return; }
      if (event.key === "-" || event.key === "_") { zoomBy(1 / 1.15); return; }
      if (event.key === "0") { zoomToFit(); return; }
      if (key === "g") { setSnapEnabledState((value) => !value); return; }
      if (event.key === "?" || event.key === "F1") { event.preventDefault(); setShowHelp((value) => !value); return; }
      if (TOOL_KEYS[key]) { setTool(TOOL_KEYS[key]); }
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        spaceRef.current = false;
        setSpaceHeld(false);
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const display = Object.keys(preview).length ? { ...items, ...preview } : items;
  const ordered = sortItems(display);

  return {
    svgRef, items, display, ordered, preview, history, tool, setTool,
    selected, setSelected, viewport, setViewport, revision, boardName, connection,
    isPanning, spaceHeld, snapEnabled, setSnapEnabled, color, setColor, ink, setInk,
    editing, startEdit, commitEdit, cancelEdit, setEditingValue,
    pulses, toasts, pushToast, dismissToast, contextMenu, setContextMenu, onContextMenu,
    canUndo, canRedo, canPaste, boards, loadBoards, showHelp, setShowHelp, theme, setTheme, loading,
    marquee, createDraft, guides, connectDraft, zoomToFit, zoomBy,
    send, commit, undo, redo, updateText, deleteSelected, duplicateSelected, copySelected, paste,
    selectAll, nudge, updateSelected, setItemGeometry, toggleLock, reorder, align, distribute,
    runAiPrompt, createDemo, exportJson, importJson, newBoard, renameCurrent, deleteCurrent, focusItem,
    onBackgroundDown, onItemDown, onResizeDown, onPortDown, onMove, onUp, onDoubleClick,
  };
}

export type BoardController = ReturnType<typeof useBoard>;
