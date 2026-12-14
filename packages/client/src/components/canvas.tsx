import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { BoardItem } from "@doodle/contracts";
import { wrapText } from "../board-geometry.js";
import { boundsOf, NODE_KINDS } from "../board-model.js";
import type { BoardController } from "../hooks/use-board.js";

type ShapeProps = {
  item: BoardItem;
  selected: boolean;
  singleSelected: boolean;
  cursor: string;
  onItemDown: (event: ReactPointerEvent, item: BoardItem) => void;
  onResizeDown: (event: ReactPointerEvent, item: BoardItem) => void;
};

const BoardShape = memo(function BoardShape({
  item,
  selected,
  singleSelected,
  cursor,
  onItemDown,
  onResizeDown,
}: ShapeProps) {
  const box = boundsOf(item);
  const common = {
    onPointerDown: (event: ReactPointerEvent) => onItemDown(event, item),
    style: { cursor },
  };

  let shape;
  if (item.type === "line") {
    shape = (
      <>
        <line
          x1={item.x} y1={item.y} x2={item.x + item.w} y2={item.y + item.h}
          stroke={item.color} strokeWidth={3.5} strokeLinecap="round"
          markerEnd="url(#doodle-arrow)" {...common}
        />
        {item.relation ? (
          <text
            x={(item.x + item.x + item.w) / 2}
            y={(item.y + item.y + item.h) / 2 - 8}
            fontSize="13" fontWeight="700" fill="#475569" textAnchor="middle"
            stroke="#fffdf6" strokeWidth={5} paintOrder="stroke"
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
        fill="none" stroke={item.color} strokeWidth={4.5} strokeLinecap="round"
        strokeLinejoin="round" {...common}
      />
    );
  } else if (item.type === "ellipse") {
    shape = (
      <ellipse
        cx={item.x + item.w / 2} cy={item.y + item.h / 2}
        rx={item.w / 2} ry={item.h / 2}
        fill={item.color} stroke="#26323d" strokeWidth={3} {...common}
      />
    );
  } else {
    const badge = item.kind ? NODE_KINDS[item.kind]?.label : null;
    const maxChars = Math.max(8, Math.floor((item.w - 24) / 9));
    const lines = wrapText(item.text, maxChars, 3);
    shape = (
      <g {...common}>
        <rect x={item.x} y={item.y} width={item.w} height={item.h} rx={14} fill={item.color} stroke="#26323d" strokeWidth={3} />
        {badge ? <text x={item.x + 12} y={item.y + 22} fontSize="12" fontWeight="700" fill="#475569">{badge}</text> : null}
        <text x={item.x + 12} y={item.y + (badge ? 52 : 30)} fontSize="17" fill="#26323d">
          {lines.map((line, index) => (
            <tspan key={index} x={item.x + 12} dy={index === 0 ? 0 : 18}>{line}</tspan>
          ))}
        </text>
      </g>
    );
  }

  return (
    <g>
      {shape}
      {selected ? (
        <>
          <rect x={box.x - 4} y={box.y - 4} width={box.w + 8} height={box.h + 8} fill="none" stroke="#2563eb" strokeDasharray="5 3" />
          {singleSelected ? (
            <rect
              x={box.x + box.w - 4} y={box.y + box.h - 4} width={10} height={10} fill="#ff735c"
              onPointerDown={(event) => onResizeDown(event, item)}
            />
          ) : null}
        </>
      ) : null}
    </g>
  );
});

export function Canvas({ board }: { board: BoardController }) {
  const moveFrameRef = useRef<number | null>(null);
  const pendingMoveRef = useRef<ReactPointerEvent | null>(null);

  const onMoveRef = useRef(board.onMove);
  onMoveRef.current = board.onMove;
  const onItemDownRef = useRef(board.onItemDown);
  onItemDownRef.current = board.onItemDown;
  const onResizeDownRef = useRef(board.onResizeDown);
  onResizeDownRef.current = board.onResizeDown;

  const display = useMemo(
    () => (Object.keys(board.preview).length ? { ...board.items, ...board.preview } : board.items),
    [board.items, board.preview],
  );
  const selectedSet = useMemo(() => new Set(board.selected), [board.selected]);
  const cursor = board.tool === "select" ? "move" : "crosshair";

  const handleItemDown = useCallback((event: ReactPointerEvent, item: BoardItem) => {
    onItemDownRef.current(event, item);
  }, []);
  const handleResizeDown = useCallback((event: ReactPointerEvent, item: BoardItem) => {
    onResizeDownRef.current(event, item);
  }, []);

  const handlePointerMove = useCallback((event: ReactPointerEvent) => {
    pendingMoveRef.current = event;
    if (moveFrameRef.current !== null) return;
    moveFrameRef.current = requestAnimationFrame(() => {
      moveFrameRef.current = null;
      const pending = pendingMoveRef.current;
      pendingMoveRef.current = null;
      if (pending) onMoveRef.current(pending);
    });
  }, []);

  useEffect(() => () => {
    if (moveFrameRef.current !== null) cancelAnimationFrame(moveFrameRef.current);
  }, []);

  return (
    <div className="canvas-wrap">
      <svg
        ref={board.svgRef}
        className={`canvas ${board.isPanning ? "panning" : ""}`}
        onWheel={board.onWheel}
        onPointerDown={board.onBackgroundDown}
        onPointerMove={handlePointerMove}
        onPointerUp={board.onUp}
        onPointerLeave={board.onUp}
      >
        <defs>
          <marker id="doodle-arrow" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto">
            <path d="M0,0 L0,9 L8,4.5 z" fill="#26323d" />
          </marker>
        </defs>
        <g transform={`translate(${board.viewport.x} ${board.viewport.y}) scale(${board.viewport.scale})`}>
          {Object.values(display).map((item) => (
            <BoardShape
              key={item.id}
              item={item}
              selected={selectedSet.has(item.id)}
              singleSelected={board.selected.length === 1}
              cursor={cursor}
              onItemDown={handleItemDown}
              onResizeDown={handleResizeDown}
            />
          ))}
          {board.connectFrom && board.items[board.connectFrom] ? (
            <circle
              cx={boundsOf(board.items[board.connectFrom]).x}
              cy={boundsOf(board.items[board.connectFrom]).y}
              r={6}
              fill="#ff735c"
            />
          ) : null}
        </g>
      </svg>
    </div>
  );
}
