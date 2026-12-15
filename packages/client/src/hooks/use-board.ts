import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { BoardCommand, BoardItem, BoardState, HistoryEntry, ItemType, NodeKind, Point } from "@doodle/contracts";
import { findNearestPort, getPorts, portPoint, routeEdge } from "@doodle/core";
import { BOARD_ID, fetchBoard, fetchHistory, sendCommands } from "../api.js";
import { inverseCommands } from "../board-history.js";
import { GRID_SIZE, normalizeRect, rectsIntersect, resizeItem, snap, type Rect } from "../board-geometry.js";
import {
  clamp,
  NODE_KINDS,
  SHAPE_LABELS,
  isShapeType,
  boundsOf,
  selectionPortPoint,
  type Drag,
  type ShapeType,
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

export function useBoard() {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const previewRef = useRef<Record<string, BoardItem>>({});
  const itemsRef = useRef<Record<string, BoardItem>>({});
  const revisionRef = useRef(0);
  const undoRef = useRef<UndoEntry[]>([]);
  const redoRef = useRef<UndoEntry[]>([]);
  const connectDraftRef = useRef<ConnectDraft | null>(null);
  const undoFnRef = useRef<() => void>(() => undefined);
  const redoFnRef = useRef<() => void>(() => undefined);
  const deleteSelectedFnRef = useRef<() => void>(() => undefined);
  const selectedRef = useRef<string[]>([]);

  const [items, setItems] = useState<Record<string, BoardItem>>({});
  const [preview, setPreviewState] = useState<Record<string, BoardItem>>({});
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [nodeKind, setNodeKind] = useState<NodeKind>("idea");
  const [shapeType, setShapeType] = useState<ShapeType>("rect");
  const [selected, setSelected] = useState<string[]>([]);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [connectDraft, setConnectDraftState] = useState<ConnectDraft | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, scale: 1 });
  const [revision, setRevision] = useState(0);
  const [isPanning, setIsPanning] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  selectedRef.current = selected;

  function setPreview(next: Record<string, BoardItem>) {
    previewRef.current = next;
    setPreviewState(next);
  }

  function setConnectDraft(next: ConnectDraft | null) {
    connectDraftRef.current = next;
    setConnectDraftState(next);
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
    const boxes = Object.values(itemsRef.current)
      .filter((item) => item.type !== "line" && item.type !== "stroke")
      .map(boundsOf);
    if (!svg || !boxes.length) {
      setViewport({ x: 0, y: 0, scale: 1 });
      return;
    }
    const minX = Math.min(...boxes.map((box) => box.x));
    const minY = Math.min(...boxes.map((box) => box.y));
    const maxX = Math.max(...boxes.map((box) => box.x + box.w));
    const maxY = Math.max(...boxes.map((box) => box.y + box.h));
    const padding = 80;
    const scale = clamp(
      Math.min(svg.clientWidth / (maxX - minX + padding), svg.clientHeight / (maxY - minY + padding)),
      0.35,
      1.8,
    );
    setViewport({
      scale,
      x: svg.clientWidth / 2 - ((minX + maxX) / 2) * scale,
      y: svg.clientHeight / 2 - ((minY + maxY) / 2) * scale,
    });
  }

  function updateUndoState() {
    setCanUndo(undoRef.current.length > 0);
    setCanRedo(redoRef.current.length > 0);
  }

  function syncFromState(next: { items: Record<string, BoardItem>; revision: number }) {
    itemsRef.current = next.items;
    revisionRef.current = next.revision;
    setItems(itemsRef.current);
    setRevision(next.revision);
  }

  function resolveConflict() {
    setConflict(null);
    void load();
  }

  function refreshHistory() {
    void fetchHistory()
      .then(setHistory)
      .catch(() => undefined);
  }

  function applyRemoteState(next: { revision: number; state: BoardState }) {
    if (next.revision < revisionRef.current) return;
    if (dragRef.current && next.revision > revisionRef.current) {
      dragRef.current = null;
      setPreview({});
      setIsPanning(false);
      setConflict("画板已被其他人更新，当前操作已取消。请载入最新后重试。");
    }
    syncFromState({ items: next.state.items, revision: next.revision });
    refreshHistory();
  }

  async function load() {
    try {
      const [state, entries] = await Promise.all([fetchBoard(), fetchHistory()]);
      syncFromState(state);
      setHistory(entries);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "加载画板失败");
    }
  }

  useEffect(() => {
    load().catch(() => undefined);
    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelay = 500;

    const connect = () => {
      if (disposed) return;
      socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?board=${BOARD_ID}`);
      socket.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        try {
          const next = JSON.parse(event.data) as { revision?: number; state?: BoardState };
          if (typeof next.revision === "number" && next.state) {
            applyRemoteState({ revision: next.revision, state: next.state });
            retryDelay = 500;
          }
        } catch {
          // ignore malformed socket messages
        }
      };
      socket.onclose = () => {
        if (disposed) return;
        retryTimer = setTimeout(() => {
          void load().catch(() => undefined);
          connect();
        }, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 5000);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      socket?.close();
    };
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const factor = event.deltaY > 0 ? 0.9 : 1.1;
      setViewport((current) => {
        const scale = clamp(current.scale * factor, 0.35, 2.5);
        const ratio = scale / current.scale;
        return { scale, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio };
      });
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
      const inverse = inverseCommands(before, state.items);
      if (options.record !== false && inverse.length) {
        undoRef.current.push({ commands, inverse, label });
        redoRef.current = [];
        updateUndoState();
      }
      syncFromState(state);
      setError(null);
      refreshHistory();
      return state;
    } catch (cause) {
      const code = (cause as Error & { code?: string }).code;
      if (code === "REVISION_CONFLICT") {
        setConflict("画板已被其他人更新，当前操作没有保存。");
      } else {
        setError(cause instanceof Error ? cause.message : "写入失败");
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
    }
  }

  async function redo() {
    const action = redoRef.current.pop();
    if (!action) return;
    const state = await commit(action.commands, "重做", { record: false });
    if (state) {
      undoRef.current.push(action);
      updateUndoState();
    }
  }

  async function updateText(id: string, text: string) {
    await send({ type: "item.update", actor: "human", id, patch: { text } });
  }

  async function deleteSelected() {
    if (!selected.length) return;
    await send({ type: "item.remove", actor: "human", ids: selected });
    setSelected([]);
  }

  async function nudge(dx: number, dy: number) {
    const ids = selectedRef.current;
    if (!ids.length) return;
    const step = snapEnabled ? GRID_SIZE : 1;
    const commands: BoardCommand[] = ids.flatMap((id) => {
      const item = itemsRef.current[id];
      if (!item) return [];
      return [{
        type: "item.update" as const,
        actor: "human" as const,
        id,
        patch: { x: item.x + dx * step, y: item.y + dy * step },
      }];
    });
    if (commands.length) await commit(commands, "微移对象");
  }

  undoFnRef.current = () => { void undo(); };
  redoFnRef.current = () => { void redo(); };
  deleteSelectedFnRef.current = () => { void deleteSelected(); };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable
      ) return;

      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redoFnRef.current();
        else undoFnRef.current();
        return;
      }
      if (mod && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redoFnRef.current();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelectedFnRef.current();
        return;
      }
      if (event.key === "Escape") {
        setSelected([]);
        setConnectFrom(null);
        setConnectDraft(null);
        setMarquee(null);
        return;
      }
      if (event.key === "ArrowLeft") { event.preventDefault(); void nudge(-1, 0); }
      if (event.key === "ArrowRight") { event.preventDefault(); void nudge(1, 0); }
      if (event.key === "ArrowUp") { event.preventDefault(); void nudge(0, -1); }
      if (event.key === "ArrowDown") { event.preventDefault(); void nudge(0, 1); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  async function runAiPrompt(prompt: string) {
    const value = prompt.trim();
    if (!value) return;
    if (value.includes("整理")) {
      const nodes = Object.values(itemsRef.current).filter((item) => item.kind);
      const commands: BoardCommand[] = nodes.map((item, index) => ({
        type: "item.update",
        actor: "ai",
        id: item.id,
        patch: { x: snap(80 + (index % 3) * 260), y: snap(100 + Math.floor(index / 3) * 150) },
      }));
      await commit(commands, "AI 整理布局", { record: false });
      return;
    }
    if (value.includes("风险")) {
      await commit(
        [{
          type: "item.add",
          actor: "ai",
          item: {
            type: "rect", kind: "risk", x: snap(120), y: snap(120), w: 180, h: 80,
            text: value.replace(/.*风险[:：]?\s*/, "") || "风险", color: NODE_KINDS.risk.color,
          },
        }],
        "AI 新增风险",
        { record: false },
      );
      return;
    }
    await commit(
      [{
        type: "item.add",
        actor: "ai",
        item: { type: "note", x: snap(120), y: snap(120), w: 220, h: 100, text: value, color: "#fde68a" },
      }],
      "AI 添加便签",
      { record: false },
    );
  }

  function focusItem(id: string) {
    const item = itemsRef.current[id];
    const svg = svgRef.current;
    if (!item || !svg) return;
    setSelected([id]);
    setViewport((current) => ({
      ...current,
      x: svg.clientWidth / 2 - (item.x + item.w / 2) * current.scale,
      y: svg.clientHeight / 2 - (item.y + item.h / 2) * current.scale,
    }));
  }

  function boardPoint(event: ReactPointerEvent) {
    const rect = svgRef.current!.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left - viewport.x) / viewport.scale,
      y: (event.clientY - rect.top - viewport.y) / viewport.scale,
    };
  }

  function screenPoint(event: ReactPointerEvent) {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function startPan(event: ReactPointerEvent) {
    event.preventDefault();
    capturePointer(event);
    dragRef.current = { mode: "pan", start: screenPoint(event), origin: { x: viewport.x, y: viewport.y } };
    setIsPanning(true);
  }

  function onBackgroundDown(event: ReactPointerEvent) {
    event.preventDefault();
    if (event.button === 1) {
      startPan(event);
      return;
    }
    const point = boardPoint(event);
    if (tool === "hand") {
      startPan(event);
      return;
    }
    if (tool === "node") {
      const kind = NODE_KINDS[nodeKind];
      void send({
        type: "item.add",
        actor: "human",
        item: {
          type: shapeType,
          x: snap(point.x),
          y: snap(point.y),
          w: shapeType === "actor" ? 100 : 200,
          h: shapeType === "actor" ? 120 : 96,
          text: SHAPE_LABELS[shapeType],
          color: kind.color,
          kind: nodeKind,
        },
      });
      return;
    }
    if (tool === "stroke") {
      capturePointer(event);
      dragRef.current = { mode: "stroke", points: [point] };
      setPreview({
        temp: {
          id: "temp", type: "stroke", x: 0, y: 0, w: 0, h: 0,
          text: "", color: "#64748b", author: "human", createdAt: 0, updatedAt: 0, points: [point],
        },
      });
      return;
    }
    if (tool === "select" && event.button === 0) {
      capturePointer(event);
      dragRef.current = { mode: "marquee", start: point, current: point };
      setMarquee(normalizeRect(point, point));
      setSelected([]);
      setConnectFrom(null);
      return;
    }
    setSelected([]);
    setConnectFrom(null);
  }

  function onPortDown(event: ReactPointerEvent, item: BoardItem, portId: string) {
    event.stopPropagation();
    event.preventDefault();
    capturePointer(event);
    const side = (["top", "right", "bottom", "left"] as const).includes(portId as "top")
      ? (portId as "top" | "right" | "bottom" | "left")
      : getPorts(item).find((candidate) => candidate.id === portId)?.side;
    const start = side
      ? selectionPortPoint(item, { id: portId, side, offset: 0.5 })
      : { x: item.x + item.w, y: item.y + item.h / 2 };
    setConnectDraft({ fromId: item.id, fromPortId: portId, start, current: start, hit: null });
  }

  function onItemDown(event: ReactPointerEvent, item: BoardItem) {
    event.stopPropagation();
    event.preventDefault();
    capturePointer(event);
    if (event.button === 1) {
      startPan(event);
      return;
    }
    if (tool === "erase") {
      void send({ type: "item.remove", actor: "human", ids: [item.id] });
      return;
    }
    if (tool === "connect") {
      if (!connectFrom) {
        setConnectFrom(item.id);
        setSelected([item.id]);
        return;
      }
      const from = itemsRef.current[connectFrom];
      if (from && from.id !== item.id) {
        const start = portPoint(from, "right") ?? { x: from.x + from.w, y: from.y + from.h / 2 };
        const end = portPoint(item, "left") ?? { x: item.x, y: item.y + item.h / 2 };
        const route = routeEdge(start, end, "orthogonal");
        void send({
          type: "item.add",
          actor: "human",
          item: {
            type: "line",
            x: start.x,
            y: start.y,
            w: end.x - start.x,
            h: end.y - start.y,
            text: "关联",
            color: "#64748b",
            relation: "关联",
            startItemId: from.id,
            endItemId: item.id,
            fromPortId: "right",
            toPortId: "left",
            route,
            routeMode: "orthogonal",
          },
        });
      }
      setConnectFrom(null);
      return;
    }
    if (tool !== "select") return;
    const ids = event.shiftKey
      ? selected.includes(item.id) ? selected.filter((id) => id !== item.id) : [...selected, item.id]
      : [item.id];
    setSelected(ids);
    dragRef.current = {
      mode: "move",
      start: boardPoint(event),
      origins: ids.map((id) => [id, { x: itemsRef.current[id].x, y: itemsRef.current[id].y }] as [string, { x: number; y: number }]),
    };
  }

  function onResizeDown(event: ReactPointerEvent, item: BoardItem) {
    event.stopPropagation();
    capturePointer(event);
    dragRef.current = { mode: "resize", start: boardPoint(event), id: item.id, origin: item };
  }

  function onMove(event: ReactPointerEvent) {
    const connect = connectDraftRef.current;
    if (connect) {
      const point = boardPoint(event);
      const hit = findNearestPort(itemsRef.current, point, 20, connect.fromId);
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
    if (drag.mode === "stroke") {
      drag.points.push(point);
      setPreview({
        temp: {
          id: "temp", type: "stroke", x: 0, y: 0, w: 0, h: 0,
          text: "", color: "#64748b", author: "human", createdAt: 0, updatedAt: 0, points: [...drag.points],
        },
      });
      return;
    }
    if (drag.mode === "move") {
      const dx = point.x - drag.start.x;
      const dy = point.y - drag.start.y;
      const next: Record<string, BoardItem> = {};
      for (const [id, origin] of drag.origins) {
        next[id] = {
          ...itemsRef.current[id],
          x: snap(origin.x + dx, snapEnabled),
          y: snap(origin.y + dy, snapEnabled),
        };
      }
      setPreview(next);
      return;
    }
    if (drag.mode === "resize") {
      setPreview({
        [drag.id]: resizeItem(
          drag.origin,
          snap(drag.origin.w + point.x - drag.start.x, snapEnabled),
          snap(drag.origin.h + point.y - drag.start.y, snapEnabled),
        ),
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
            color: "#64748b",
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
          await send({ type: "item.update", actor: "human", id: drag.id, patch: { w: item.w, h: item.h, points: item.points } });
        }
      } else if (drag.mode === "stroke") {
        const stroke = currentPreview.temp;
        if (stroke?.points && stroke.points.length > 1) {
          await commit([{
            type: "item.add",
            actor: "human",
            item: { type: "stroke", x: 0, y: 0, w: 1, h: 1, text: "", color: "#64748b", points: stroke.points },
          }], "手绘");
        }
      }
    } finally {
      setPreview({});
    }
  }

  return {
    svgRef, items, preview, history, tool, setTool, nodeKind, setNodeKind, shapeType, setShapeType,
    selected, setSelected, connectFrom, setConnectFrom, viewport, setViewport,
    revision, isPanning, snapEnabled, setSnapEnabled, error, conflict, canUndo, canRedo,
    connectDraft, onPortDown,
    marquee, zoomToFit,
    send, commit, undo, redo, updateText, deleteSelected, runAiPrompt, focusItem,
    clearError: () => setError(null),
    clearConflict: resolveConflict,
    onBackgroundDown, onItemDown, onResizeDown, onMove, onUp,
  };
}

export type BoardController = ReturnType<typeof useBoard>;
