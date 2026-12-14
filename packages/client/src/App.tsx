import { useEffect, useRef, useState } from "react";
import { YBoard } from "@doodle/crdt";
import type { BoardCommand, BoardItem, Point } from "@doodle/core";

type Tool = "select" | "note" | "rect" | "ellipse" | "line" | "stroke";
type Drag =
  | { mode: "create"; tool: Tool; start: Point; points: Point[] }
  | { mode: "move"; start: Point; origin: BoardItem };

const BOARD_ID = new URLSearchParams(location.search).get("board") || "default";
const API = `/api/boards/${BOARD_ID}`;

function bounds(points: Point[]) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
}

export default function App() {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [items, setItems] = useState<Record<string, BoardItem>>({});
  const [preview, setPreview] = useState<BoardItem | null>(null);
  const [tool, setTool] = useState<Tool>("note");
  const [color, setColor] = useState("#fde68a");
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const board = new YBoard(BOARD_ID);
    const refresh = () => setItems({ ...board.getState().items });

    fetch(API)
      .then((response) => response.json())
      .then((state) => {
        board.loadState(state);
        refresh();
      })
      .catch(refresh);

    const socket = new WebSocket(
      `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?board=${BOARD_ID}`,
    );
    socket.binaryType = "arraybuffer";
    socket.onmessage = (event) => {
      board.applyUpdate(new Uint8Array(event.data as ArrayBuffer));
      refresh();
    };

    return () => {
      socket.close();
      board.destroy();
    };
  }, []);

  async function send(command: BoardCommand) {
    await fetch(`${API}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(command),
    });
  }

  function point(event: React.PointerEvent): Point {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function onBackgroundDown(event: React.PointerEvent) {
    if (tool === "select") {
      setSelected(null);
      return;
    }
    const start = point(event);
    dragRef.current = { mode: "create", tool, start, points: [start] };
    setPreview({
      id: "preview",
      type: tool === "stroke" ? "stroke" : tool === "line" ? "line" : tool,
      x: start.x,
      y: start.y,
      w: 0,
      h: 0,
      text: "",
      color,
      author: "human",
      createdAt: 0,
      updatedAt: 0,
      points: [start],
    });
  }

  function onItemDown(event: React.PointerEvent, item: BoardItem) {
    if (tool !== "select") return;
    event.stopPropagation();
    setSelected(item.id);
    dragRef.current = { mode: "move", start: point(event), origin: item };
    setPreview({ ...item });
  }

  function onMove(event: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    const current = point(event);
    if (drag.mode === "move") {
      setPreview({
        ...drag.origin,
        x: drag.origin.x + current.x - drag.start.x,
        y: drag.origin.y + current.y - drag.start.y,
      });
      return;
    }
    if (drag.tool === "stroke") {
      drag.points.push(current);
      setPreview({
        id: "preview",
        type: "stroke",
        ...bounds(drag.points),
        text: "",
        color,
        author: "human",
        createdAt: 0,
        updatedAt: 0,
        points: [...drag.points],
      });
      return;
    }
    setPreview((prev) =>
      prev
        ? {
            ...prev,
            x: Math.min(drag.start.x, current.x),
            y: Math.min(drag.start.y, current.y),
            w: Math.abs(current.x - drag.start.x),
            h: Math.abs(current.y - drag.start.y),
          }
        : prev,
    );
  }

  async function onUp() {
    const drag = dragRef.current;
    dragRef.current = null;
    setPreview(null);
    if (!drag) return;

    if (drag.mode === "move") {
      if (!preview) return;
      await send({
        type: "item.update",
        actor: "human",
        id: drag.origin.id,
        patch: { x: preview.x, y: preview.y },
      });
      return;
    }

    if (drag.tool === "stroke") {
      await send({
        type: "item.add",
        actor: "human",
        item: { type: "stroke", ...bounds(drag.points), text: "", color, points: [...drag.points] },
      });
      return;
    }

    if (!preview || preview.w < 4 || preview.h < 4) return;
    await send({
      type: "item.add",
      actor: "human",
      item: {
        type: preview.type,
        x: preview.x,
        y: preview.y,
        w: preview.w,
        h: preview.h,
        text: preview.type === "note" ? "便签" : "",
        color,
      },
    });
  }

  async function editText(item: BoardItem) {
    const next = window.prompt("内容", item.text);
    if (next === null) return;
    await send({ type: "item.update", actor: "human", id: item.id, patch: { text: next } });
  }

  async function removeSelected() {
    if (!selected) return;
    await send({ type: "item.remove", actor: "human", ids: [selected] });
    setSelected(null);
  }

  function renderItem(item: BoardItem, key: string) {
    const common = {
      key,
      onPointerDown: (event: React.PointerEvent) => onItemDown(event, item),
      onDoubleClick: () => editText(item),
      style: { cursor: tool === "select" ? "move" : "crosshair" },
    };
    if (item.type === "line") {
      return (
        <line
          {...common}
          x1={item.x}
          y1={item.y}
          x2={item.x + item.w}
          y2={item.y + item.h}
          stroke={item.color}
          strokeWidth={4}
        />
      );
    }
    if (item.type === "stroke") {
      return (
        <polyline
          {...common}
          points={(item.points ?? []).map((p) => `${p.x},${p.y}`).join(" ")}
          fill="none"
          stroke={item.color}
          strokeWidth={4}
          strokeLinecap="round"
        />
      );
    }
    if (item.type === "ellipse") {
      return (
        <ellipse
          {...common}
          cx={item.x + item.w / 2}
          cy={item.y + item.h / 2}
          rx={item.w / 2}
          ry={item.h / 2}
          fill={item.color}
          stroke="#1f2937"
        />
      );
    }
    return (
      <g {...common}>
        <rect x={item.x} y={item.y} width={item.w} height={item.h} fill={item.color} stroke="#1f2937" rx={8} />
        <text x={item.x + 10} y={item.y + 22} fontSize="14" fill="#111827">
          {item.text}
        </text>
      </g>
    );
  }

  return (
    <div className="app">
      <header>
        <strong>Doodle v2</strong>
        <span> · Command + CRDT 画板</span>
        <div className="tools">
          {(["select", "note", "rect", "ellipse", "line", "stroke"] as Tool[]).map((name) => (
            <button key={name} className={tool === name ? "active" : ""} onClick={() => setTool(name)}>
              {name}
            </button>
          ))}
          <input aria-label="颜色" type="color" value={color} onChange={(e) => setColor(e.target.value)} />
          <button onClick={removeSelected}>删除</button>
        </div>
      </header>
      <svg
        ref={svgRef}
        className="canvas"
        onPointerDown={onBackgroundDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={onUp}
      >
        {Object.values(items).map((item) => renderItem(item, item.id))}
        {preview && renderItem(preview, "preview")}
      </svg>
    </div>
  );
}
