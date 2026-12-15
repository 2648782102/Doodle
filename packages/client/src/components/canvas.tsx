import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { BoardItem, Point } from "@doodle/contracts";
import { isNodeLike, wrapText } from "../board-geometry.js";
import { boundsOf, NODE_KINDS, selectionPortPoint } from "../board-model.js";
import type { BoardController } from "../hooks/use-board.js";

type ShapeProps = {
  item: BoardItem;
  selected: boolean;
  singleSelected: boolean;
  cursor: string;
  showPorts: boolean;
  onItemDown: (event: ReactPointerEvent, item: BoardItem) => void;
  onResizeDown: (event: ReactPointerEvent, item: BoardItem) => void;
  onPortDown: (event: ReactPointerEvent, item: BoardItem, portId: string) => void;
};

function linePoints(item: BoardItem): Point[] {
  if (item.route?.length) return item.route;
  return [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }];
}

function arrowHead(points: Point[]): string {
  const tip = points[points.length - 1];
  const previous = points[points.length - 2] ?? { x: tip.x - 1, y: tip.y };
  const angle = Math.atan2(tip.y - previous.y, tip.x - previous.x);
  const length = 12;
  const halfWidth = 6;
  const backX = tip.x - Math.cos(angle) * length;
  const backY = tip.y - Math.sin(angle) * length;
  const left = {
    x: backX + Math.cos(angle + Math.PI / 2) * halfWidth,
    y: backY + Math.sin(angle + Math.PI / 2) * halfWidth,
  };
  const right = {
    x: backX - Math.cos(angle + Math.PI / 2) * halfWidth,
    y: backY - Math.sin(angle + Math.PI / 2) * halfWidth,
  };
  return `${tip.x},${tip.y} ${left.x},${left.y} ${right.x},${right.y}`;
}

function shapeText(item: BoardItem, y: number, anchor: "start" | "middle" = "start") {
  const maxChars = Math.max(8, Math.floor((item.w - 24) / 9));
  const lines = wrapText(item.text, maxChars, 3);
  return (
    <text x={item.x + (anchor === "middle" ? item.w / 2 : 12)} y={y} fontSize="16" fill="#26323d" textAnchor={anchor}>
      {lines.map((line, index) => (
        <tspan key={index} x={item.x + (anchor === "middle" ? item.w / 2 : 12)} dy={index === 0 ? 0 : 18}>{line}</tspan>
      ))}
    </text>
  );
}

const SELECTION_PORTS = [
  { id: "top", side: "top", offset: 0.5 },
  { id: "right", side: "right", offset: 0.5 },
  { id: "bottom", side: "bottom", offset: 0.5 },
  { id: "left", side: "left", offset: 0.5 },
] as const;

const BoardShape = memo(function BoardShape({
  item,
  selected,
  singleSelected,
  cursor,
  showPorts,
  onItemDown,
  onResizeDown,
  onPortDown,
}: ShapeProps) {
  const box = boundsOf(item);
  const common = {
    onPointerDown: (event: ReactPointerEvent) => onItemDown(event, item),
    style: { cursor },
  };

  let shape;
  if (item.type === "line") {
    const points = linePoints(item);
    const labelPoint = points[Math.floor(Math.max(0, points.length - 2) / 2)] ?? points[0];
    const arrow = arrowHead(points);
    shape = (
      <>
        <polyline
          points={points.map((point) => `${point.x},${point.y}`).join(" ")}
          fill="none"
          stroke={item.color}
          strokeWidth={3.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          {...common}
        />
        <polygon points={arrow} fill={item.color} stroke="none" pointerEvents="none" />
        {item.relation ? (
          <text
            x={labelPoint.x}
            y={labelPoint.y - 8}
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
  } else if (item.type === "actor") {
    const cx = item.x + item.w / 2;
    shape = (
      <g {...common}>
        <circle cx={cx} cy={item.y + 22} r={13} fill={item.color} stroke="#26323d" strokeWidth={3} />
        <line x1={cx} y1={item.y + 35} x2={cx} y2={item.y + 78} stroke="#26323d" strokeWidth={3} />
        <line x1={cx - 24} y1={item.y + 50} x2={cx + 24} y2={item.y + 50} stroke="#26323d" strokeWidth={3} />
        <line x1={cx} y1={item.y + 78} x2={cx - 20} y2={item.y + 108} stroke="#26323d" strokeWidth={3} />
        <line x1={cx} y1={item.y + 78} x2={cx + 20} y2={item.y + 108} stroke="#26323d" strokeWidth={3} />
        <text x={cx} y={item.y + 130} fontSize="14" fill="#26323d" textAnchor="middle">{item.text}</text>
      </g>
    );
  } else if (item.type === "usecase" || item.type === "interface") {
    shape = (
      <g {...common}>
        <ellipse
          cx={item.x + item.w / 2} cy={item.y + item.h / 2}
          rx={item.w / 2} ry={item.h / 2}
          fill={item.color} stroke="#26323d" strokeWidth={3}
        />
        <text x={item.x + item.w / 2} y={item.y + item.h / 2 + 5} fontSize="16" fill="#26323d" textAnchor="middle">
          {item.text}
        </text>
      </g>
    );
  } else if (item.type === "component") {
    shape = (
      <g {...common}>
        <rect x={item.x} y={item.y} width={item.w} height={item.h} rx={10} fill={item.color} stroke="#26323d" strokeWidth={3} />
        <rect x={item.x - 10} y={item.y + 20} width={16} height={18} fill={item.color} stroke="#26323d" strokeWidth={3} />
        <rect x={item.x - 10} y={item.y + 52} width={16} height={18} fill={item.color} stroke="#26323d" strokeWidth={3} />
        {shapeText(item, item.y + 34)}
      </g>
    );
  } else if (item.type === "package") {
    shape = (
      <g {...common}>
        <path
          d={`M${item.x},${item.y} h${item.w * 0.35} l12,16 h${item.w * 0.65} v${item.h - 16} h-${item.w} z`}
          fill={item.color} stroke="#26323d" strokeWidth={3}
        />
        {shapeText(item, item.y + 52)}
      </g>
    );
  } else {
    const badge = item.kind ? NODE_KINDS[item.kind]?.label : null;
    shape = (
      <g {...common}>
        <rect x={item.x} y={item.y} width={item.w} height={item.h} rx={14} fill={item.color} stroke="#26323d" strokeWidth={3} />
        {item.type === "class" ? <line x1={item.x} y1={item.y + 38} x2={item.x + item.w} y2={item.y + 38} stroke="#26323d" strokeWidth={2} /> : null}
        {badge ? <text x={item.x + 12} y={item.y + 24} fontSize="12" fontWeight="700" fill="#475569">{badge}</text> : null}
        {shapeText(item, item.y + (badge ? 58 : 34))}
      </g>
    );
  }

  return (
    <g>
      {shape}
      {selected ? (
        <>
          <rect x={box.x - 4} y={box.y - 4} width={box.w + 8} height={box.h + 8} fill="none" stroke="#2563eb" strokeDasharray="5 3" />
          {showPorts && isNodeLike(item)
            ? SELECTION_PORTS.map((port) => {
                const point = selectionPortPoint(item, port);
                return (
                  <circle
                    key={port.id}
                    cx={point.x}
                    cy={point.y}
                    r={6}
                    fill="#fffdf6"
                    stroke="#2563eb"
                    strokeWidth={2}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      onPortDown(event, item, port.id);
                    }}
                  />
                );
              })
            : null}
          {singleSelected ? (
            <g
              style={{ cursor: "nwse-resize" }}
              onPointerDown={(event) => onResizeDown(event, item)}
            >
              <rect
                x={box.x + box.w - 5}
                y={box.y + box.h - 5}
                width={10}
                height={10}
                rx={1}
                fill="#fffdf6"
                stroke="#2563eb"
                strokeWidth={2}
              />
              <title>拖动缩放</title>
            </g>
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
  const onPortDownRef = useRef(board.onPortDown);
  onPortDownRef.current = board.onPortDown;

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
  const handlePortDown = useCallback((event: ReactPointerEvent, item: BoardItem, portId: string) => {
    onPortDownRef.current(event, item, portId);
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
              showPorts={selectedSet.has(item.id) && board.selected.length === 1}
              onItemDown={handleItemDown}
              onResizeDown={handleResizeDown}
              onPortDown={handlePortDown}
            />
          ))}
          {board.connectDraft ? (
            <>
              <line
                x1={board.connectDraft.start.x}
                y1={board.connectDraft.start.y}
                x2={board.connectDraft.current.x}
                y2={board.connectDraft.current.y}
                stroke="#2563eb"
                strokeWidth={3}
                strokeDasharray="6 4"
                markerEnd="url(#doodle-arrow)"
              />
              {board.connectDraft.hit ? (
                <circle cx={board.connectDraft.hit.point.x} cy={board.connectDraft.hit.point.y} r={9} fill="#ffd84d" stroke="#26323d" strokeWidth={2} />
              ) : null}
            </>
          ) : null}
          {board.marquee ? (
            <rect
              x={board.marquee.x}
              y={board.marquee.y}
              width={board.marquee.w}
              height={board.marquee.h}
              fill="rgba(37, 99, 235, 0.08)"
              stroke="#2563eb"
              strokeDasharray="4 3"
              pointerEvents="none"
            />
          ) : null}
        </g>
      </svg>
    </div>
  );
}
