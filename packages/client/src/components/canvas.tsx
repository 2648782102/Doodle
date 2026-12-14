import type { PointerEvent as ReactPointerEvent } from "react";
import type { BoardItem } from "@doodle/contracts";
import { boundsOf, NODE_KINDS } from "../board-model.js";
import type { BoardController } from "../hooks/use-board.js";

export function Canvas({ board }: { board: BoardController }) {
  const display = { ...board.items, ...board.preview };

  function renderItem(item: BoardItem) {
    const box = boundsOf(item);
    const isSelected = board.selected.includes(item.id);
    const common = {
      onPointerDown: (event: ReactPointerEvent) => board.onItemDown(event, item),
      style: { cursor: board.tool === "select" ? "move" : "crosshair" },
    };
    let shape;
    if (item.type === "line") {
      shape = (
        <>
          <line
            x1={item.x} y1={item.y} x2={item.x + item.w} y2={item.y + item.h}
            stroke={item.color} strokeWidth={3} markerEnd="url(#arrow)" {...common}
          />
          {item.relation ? (
            <text
              x={(item.x + item.x + item.w) / 2}
              y={(item.y + item.y + item.h) / 2 - 8}
              fontSize="12" fill="#475569" textAnchor="middle"
              stroke="#ffffff" strokeWidth={4} paintOrder="stroke"
            >
              {item.relation}
            </text>
          ) : null}
        </>
      );
    } else if (item.type === "stroke") {
      shape = (
        <polyline
          points={(item.points ?? []).map((point) => `${point.x},${point.y}`).join(" ")}
          fill="none" stroke={item.color} strokeWidth={4} strokeLinecap="round" {...common}
        />
      );
    } else if (item.type === "ellipse") {
      shape = (
        <ellipse
          cx={item.x + item.w / 2} cy={item.y + item.h / 2}
          rx={item.w / 2} ry={item.h / 2}
          fill={item.color} stroke="#1f2937" {...common}
        />
      );
    } else {
      const badge = item.kind ? NODE_KINDS[item.kind]?.label : null;
      shape = (
        <g {...common}>
          <rect x={item.x} y={item.y} width={item.w} height={item.h} rx={12} fill={item.color} stroke="#1f2937" />
          {badge ? <text x={item.x + 12} y={item.y + 22} fontSize="12" fontWeight="700" fill="#334155">{badge}</text> : null}
          <text x={item.x + 12} y={item.y + (badge ? 46 : 28)} fontSize="15" fill="#111827">{item.text}</text>
        </g>
      );
    }
    return (
      <g key={item.id}>
        {shape}
        {isSelected ? (
          <>
            <rect x={box.x - 4} y={box.y - 4} width={box.w + 8} height={box.h + 8} fill="none" stroke="#2563eb" strokeDasharray="5 3" />
            {board.selected.length === 1 ? (
              <rect
                x={box.x + box.w - 4} y={box.y + box.h - 4} width={10} height={10} fill="#2563eb"
                onPointerDown={(event) => board.onResizeDown(event, item)}
              />
            ) : null}
          </>
        ) : null}
      </g>
    );
  }

  return (
    <div className="canvas-wrap">
      <svg
        ref={board.svgRef}
        className={`canvas ${board.isPanning ? "panning" : ""}`}
        onWheel={board.onWheel}
        onPointerDown={board.onBackgroundDown}
        onPointerMove={board.onMove}
        onPointerUp={board.onUp}
        onPointerLeave={board.onUp}
      >
        <defs>
          <marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
            <path d="M0,0 L0,6 L6,3 z" fill="#64748b" />
          </marker>
        </defs>
        <g transform={`translate(${board.viewport.x} ${board.viewport.y}) scale(${board.viewport.scale})`}>
          {Object.values(display).map((item) => renderItem(item))}
          {board.connectFrom && board.items[board.connectFrom] ? (
            <circle
              cx={boundsOf(board.items[board.connectFrom]).x}
              cy={boundsOf(board.items[board.connectFrom]).y}
              r={6}
              fill="#2563eb"
            />
          ) : null}
        </g>
      </svg>
    </div>
  );
}
