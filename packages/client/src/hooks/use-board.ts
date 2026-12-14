import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from "react";
import type { BoardCommand, BoardItem, HistoryEntry, NodeKind } from "@doodle/contracts";
import { YBoard } from "@doodle/crdt";
import { BOARD_ID, fetchBoard, fetchHistory, sendCommand } from "../api.js";
import { boundsOf, clamp, NODE_KINDS, type Drag, type Tool, type Viewport } from "../board-model.js";

export function useBoard() {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const previewRef = useRef<Record<string, BoardItem>>({});
  const yBoardRef = useRef<YBoard | null>(null);
  if (!yBoardRef.current) yBoardRef.current = new YBoard();

  const [items, setItems] = useState<Record<string, BoardItem>>({});
  const [preview, setPreviewState] = useState<Record<string, BoardItem>>({});
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [nodeKind, setNodeKind] = useState<NodeKind>("idea");
  const [selected, setSelected] = useState<string[]>([]);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, scale: 1 });
  const [revision, setRevision] = useState(0);
  const [isPanning, setIsPanning] = useState(false);

  function setPreview(next: Record<string, BoardItem>) {
    previewRef.current = next;
    setPreviewState(next);
  }

  function syncFromState(next: { items: Record<string, BoardItem>; revision: number }) {
    yBoardRef.current!.setItems(next.items);
    setItems(yBoardRef.current!.getItems());
    setRevision(next.revision);
  }

  function applyEnvelope(envelope: { revision: number; update: string }) {
    const binary = atob(envelope.update);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    yBoardRef.current!.applyUpdate(bytes);
    setItems(yBoardRef.current!.getItems());
    setRevision(envelope.revision);
  }

  async function load() {
    const [state, entries] = await Promise.all([fetchBoard(), fetchHistory()]);
    syncFromState(state);
    setHistory(entries);
  }

  useEffect(() => {
    load().catch(() => undefined);
    const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?board=${BOARD_ID}`);
    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      try {
        const envelope = JSON.parse(event.data) as { revision?: number; update?: string };
        if (typeof envelope.revision === "number" && typeof envelope.update === "string") {
          applyEnvelope({ revision: envelope.revision, update: envelope.update });
        }
      } catch {
        // ignore malformed socket messages
      }
    };
    return () => socket.close();
  }, []);

  async function send(command: BoardCommand) {
    const state = await sendCommand(command);
    syncFromState(state);
    setHistory(await fetchHistory());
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
    dragRef.current = { mode: "pan", start: screenPoint(event), origin: { x: viewport.x, y: viewport.y } };
    setIsPanning(true);
  }

  function onWheel(event: ReactWheelEvent) {
    event.preventDefault();
    const rect = svgRef.current!.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const factor = event.deltaY > 0 ? 0.9 : 1.1;
    setViewport((current) => {
      const scale = clamp(current.scale * factor, 0.35, 2.5);
      const ratio = scale / current.scale;
      return { scale, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio };
    });
  }

  function onBackgroundDown(event: ReactPointerEvent) {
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
        item: { type: "rect", x: point.x, y: point.y, w: 180, h: 80, text: kind.label, color: kind.color, kind: nodeKind },
      });
      return;
    }
    if (tool === "stroke") {
      dragRef.current = { mode: "stroke", points: [point] };
      setPreview({
        temp: {
          id: "temp", type: "stroke", x: 0, y: 0, w: 0, h: 0,
          text: "", color: "#64748b", author: "human", createdAt: 0, updatedAt: 0, points: [point],
        },
      });
      return;
    }
    setSelected([]);
  }

  function onItemDown(event: ReactPointerEvent, item: BoardItem) {
    event.stopPropagation();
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
      const from = items[connectFrom];
      if (from && from.id !== item.id) {
        const a = boundsOf(from);
        const b = boundsOf(item);
        const start = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
        const end = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
        void send({
          type: "item.add",
          actor: "human",
          item: {
            type: "line", x: start.x, y: start.y, w: end.x - start.x, h: end.y - start.y,
            text: "关联", color: "#64748b", relation: "关联", startItemId: from.id, endItemId: item.id,
          },
        });
      }
      setConnectFrom(null);
      return;
    }
    if (tool !== "select") return;
    const ids = event.shiftKey
      ? selected.includes(item.id)
        ? selected.filter((id) => id !== item.id)
        : [...selected, item.id]
      : [item.id];
    setSelected(ids);
    dragRef.current = {
      mode: "move",
      start: boardPoint(event),
      origins: ids.map((id) => [id, { x: items[id].x, y: items[id].y }] as [string, { x: number; y: number }]),
    };
  }

  function onResizeDown(event: ReactPointerEvent, item: BoardItem) {
    event.stopPropagation();
    dragRef.current = { mode: "resize", start: boardPoint(event), id: item.id, origin: item };
  }

  function onMove(event: ReactPointerEvent) {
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
        next[id] = { ...items[id], x: origin.x + dx, y: origin.y + dy };
      }
      setPreview(next);
      return;
    }
    if (drag.mode === "resize") {
      setPreview({
        [drag.id]: {
          ...drag.origin,
          w: Math.max(40, drag.origin.w + point.x - drag.start.x),
          h: Math.max(40, drag.origin.h + point.y - drag.start.y),
        },
      });
    }
  }

  async function onUp() {
    const drag = dragRef.current;
    dragRef.current = null;
    setIsPanning(false);
    if (!drag) return;
    const currentPreview = previewRef.current;
    setPreview({});
    if (drag.mode === "move") {
      for (const [id] of drag.origins) {
        const item = currentPreview[id];
        if (item) await send({ type: "item.update", actor: "human", id, patch: { x: item.x, y: item.y } });
      }
    } else if (drag.mode === "resize") {
      const item = currentPreview[drag.id];
      if (item) await send({ type: "item.update", actor: "human", id: drag.id, patch: { w: item.w, h: item.h } });
    } else if (drag.mode === "stroke") {
      const stroke = currentPreview.temp;
      if (stroke?.points && stroke.points.length > 1) {
        const box = boundsOf(stroke);
        await send({
          type: "item.add",
          actor: "human",
          item: { type: "stroke", ...box, text: "", color: "#64748b", points: stroke.points },
        });
      }
    }
  }

  return {
    svgRef, items, preview, history, tool, setTool, nodeKind, setNodeKind,
    selected, setSelected, connectFrom, setConnectFrom, viewport, setViewport,
    revision, isPanning, send, onWheel, onBackgroundDown, onItemDown, onResizeDown, onMove, onUp,
  };
}

export type BoardController = ReturnType<typeof useBoard>;
