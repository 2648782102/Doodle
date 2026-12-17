import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import type { BoardItem, Point } from "@doodle/contracts";
import { labelAnchor, markerShape, splitAtHops, wrapLabel } from "@doodle/core";
import { isNodeLike, HANDLE_CURSORS, HANDLE_IDS, handlePoints } from "../board-geometry.js";
import { boundsOf, NODE_KINDS, selectionPortPoint } from "../board-model.js";
import type { BoardController } from "../hooks/use-board.js";

type ShapeProps = {
  item: BoardItem;
  selected: boolean;
  singleSelected: boolean;
  scale: number;
  cursor: string;
  pulse?: "human" | "ai";
  editing: boolean;
  onItemDown: (event: ReactPointerEvent, item: BoardItem) => void;
  onResizeDown: (event: ReactPointerEvent, item: BoardItem, handle: import("../board-model.js").HandleId) => void;
  onPortDown: (event: ReactPointerEvent, item: BoardItem, portId: string) => void;
  onDoubleClick: (event: ReactMouseEvent, item: BoardItem) => void;
  onContextMenu: (event: ReactMouseEvent, item: BoardItem) => void;
};

const INK = "#26323d";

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
  const left = { x: backX + Math.cos(angle + Math.PI / 2) * halfWidth, y: backY + Math.sin(angle + Math.PI / 2) * halfWidth };
  const right = { x: backX - Math.cos(angle + Math.PI / 2) * halfWidth, y: backY - Math.sin(angle + Math.PI / 2) * halfWidth };
  return `${tip.x},${tip.y} ${left.x},${left.y} ${right.x},${right.y}`;
}

function textLines(item: BoardItem, padX = 24): { lines: string[]; fontSize: number } {
  const fontSize = item.fontSize ?? 16;
  return { lines: wrapLabel(item.text, item.w - padX, fontSize, 6), fontSize };
}

function BlockText({ item, y, anchor = "start" }: { item: BoardItem; y: number; anchor?: "start" | "middle" }) {
  const { lines, fontSize } = textLines(item);
  const x = item.x + (anchor === "middle" ? item.w / 2 : 12);
  return (
    <text x={x} y={y} fontSize={fontSize} fill={INK} textAnchor={anchor} pointerEvents="none">
      {lines.map((line, index) => (
        <tspan key={index} x={x} dy={index === 0 ? 0 : fontSize * 1.3}>{line}</tspan>
      ))}
    </text>
  );
}

function CenterText({ item }: { item: BoardItem }) {
  const { lines, fontSize } = textLines(item, 40);
  const lineHeight = fontSize * 1.3;
  const startY = item.y + item.h / 2 - ((lines.length - 1) * lineHeight) / 2 + fontSize * 0.35;
  const cx = item.x + item.w / 2;
  return (
    <text x={cx} y={startY} fontSize={fontSize} fill={INK} textAnchor="middle" pointerEvents="none">
      {lines.map((line, index) => (
        <tspan key={index} x={cx} dy={index === 0 ? 0 : lineHeight}>{line}</tspan>
      ))}
    </text>
  );
}

/** class / interface: first line is the name in the title bar, the rest is the body. */
function ClassText({ item }: { item: BoardItem }) {
  const fontSize = item.fontSize ?? 16;
  const raw = item.text.split(/\r?\n/);
  const title = raw[0] ?? "";
  const body = raw.slice(1).flatMap((line) => wrapLabel(line, item.w - 24, fontSize * 0.9, 2));
  return (
    <g pointerEvents="none">
      <text x={item.x + 12} y={item.y + 26} fontSize={fontSize} fontWeight={700} fill={INK}>{title}</text>
      <text x={item.x + 12} y={item.y + 36 + fontSize} fontSize={fontSize * 0.9} fill={INK}>
        {body.map((line, index) => (
          <tspan key={index} x={item.x + 12} dy={index === 0 ? 0 : fontSize * 1.2}>{line}</tspan>
        ))}
      </text>
    </g>
  );
}

const SELECTION_PORTS = [
  { id: "top", side: "top", offset: 0.5 },
  { id: "right", side: "right", offset: 0.5 },
  { id: "bottom", side: "bottom", offset: 0.5 },
  { id: "left", side: "left", offset: 0.5 },
] as const;

const BoardShape = memo(function BoardShape({
  item, selected, singleSelected, scale, cursor, pulse, editing,
  onItemDown, onResizeDown, onPortDown, onDoubleClick, onContextMenu,
}: ShapeProps) {
  const box = boundsOf(item);
  const common = {
    onPointerDown: (event: ReactPointerEvent) => onItemDown(event, item),
    onDoubleClick: (event: ReactMouseEvent) => { event.stopPropagation(); onDoubleClick(event, item); },
    onContextMenu: (event: ReactMouseEvent) => { event.stopPropagation(); onContextMenu(event, item); },
    style: { cursor },
  };
  const badge = item.role || (item.kind ? NODE_KINDS[item.kind]?.label : null);
  const fontSize = item.fontSize ?? 16;

  let shape;
  if (item.type === "line") {
    const points = linePoints(item);
    const labelPoint = item.labelAt ?? labelAnchor(points);
    const label = item.labelHidden ? "" : item.text || item.relation || "";
    const labelWidth = Math.max(36, label.length * 13 + 14);
    const marker = item.marker ?? (item.arrow === false ? "none" : "arrow");
    shape = (
      <g {...common}>
        {splitAtHops(points, item.hops).map((run, index) => (
          <polyline
            key={index}
            points={run.map((point) => `${point.x},${point.y}`).join(" ")}
            fill="none" stroke={item.color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"
            strokeDasharray={item.style === "dashed" ? "8 6" : undefined}
          />
        ))}
        <polyline
          points={points.map((point) => `${point.x},${point.y}`).join(" ")}
          fill="none" stroke="transparent" strokeWidth={14}
        />
        {marker === "arrow" ? (
          <polygon points={arrowHead(points)} fill={item.color} stroke="none" pointerEvents="none" />
        ) : null}
        {marker === "generalization" || marker === "composition" || marker === "aggregation" ? (
          <polygon
            points={markerShape(points, marker).map((point) => `${point.x},${point.y}`).join(" ")}
            fill={marker === "composition" ? item.color : "#fffdf6"}
            stroke={item.color}
            strokeWidth={2}
            pointerEvents="none"
          />
        ) : null}
        {label && !editing ? (
          <g pointerEvents="none">
            <rect x={labelPoint.x - labelWidth / 2} y={labelPoint.y - 24} width={labelWidth} height={20} rx={9} fill="#fffdf6" stroke="#d8d2c4" />
            <text x={labelPoint.x} y={labelPoint.y - 10} fontSize={12} fontWeight={700} fill="#475569" textAnchor="middle">{label}</text>
          </g>
        ) : null}
      </g>
    );
  } else if (item.type === "stroke") {
    shape = (
      <polyline
        points={(item.points ?? []).map((point) => `${point.x},${point.y}`).join(" ")}
        fill="none" stroke={item.color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" {...common}
      />
    );
  } else if (item.type === "text") {
    const { lines } = textLines(item, 8);
    shape = (
      <g {...common}>
        <rect x={item.x} y={item.y} width={item.w} height={item.h} fill="transparent" />
        <text x={item.x + 4} y={item.y + fontSize} fontSize={fontSize} fill={item.color} pointerEvents="none">
          {lines.map((line, index) => (
            <tspan key={index} x={item.x + 4} dy={index === 0 ? 0 : fontSize * 1.3}>{line}</tspan>
          ))}
        </text>
      </g>
    );
  } else if (item.type === "actor") {
    const cx = item.x + item.w / 2;
    const top = item.y;
    const unit = item.h / 130;
    shape = (
      <g {...common}>
        <circle cx={cx} cy={top + 22 * unit} r={13 * unit} fill={item.color} stroke={INK} strokeWidth={2.5} />
        <line x1={cx} y1={top + 35 * unit} x2={cx} y2={top + 78 * unit} stroke={INK} strokeWidth={2.5} />
        <line x1={cx - 24 * unit} y1={top + 50 * unit} x2={cx + 24 * unit} y2={top + 50 * unit} stroke={INK} strokeWidth={2.5} />
        <line x1={cx} y1={top + 78 * unit} x2={cx - 20 * unit} y2={top + 108 * unit} stroke={INK} strokeWidth={2.5} />
        <line x1={cx} y1={top + 78 * unit} x2={cx + 20 * unit} y2={top + 108 * unit} stroke={INK} strokeWidth={2.5} />
        <text x={cx} y={top + 126 * unit} fontSize={14} fill={INK} textAnchor="middle" pointerEvents="none">{item.text}</text>
      </g>
    );
  } else if (item.type === "usecase" || item.type === "ellipse") {
    shape = (
      <g {...common}>
        <ellipse cx={item.x + item.w / 2} cy={item.y + item.h / 2} rx={item.w / 2} ry={item.h / 2} fill={item.color} stroke={INK} strokeWidth={2} />
        <CenterText item={item} />
      </g>
    );
  } else if (item.type === "decision") {
    const cx = item.x + item.w / 2;
    const cy = item.y + item.h / 2;
    shape = (
      <g {...common}>
        <polygon
          points={`${cx},${item.y} ${item.x + item.w},${cy} ${cx},${item.y + item.h} ${item.x},${cy}`}
          fill={item.color} stroke={INK} strokeWidth={2} strokeLinejoin="round"
        />
        <CenterText item={item} />
      </g>
    );
  } else if (item.type === "component") {
    shape = (
      <g {...common}>
        <rect x={item.x} y={item.y} width={item.w} height={item.h} rx={8} fill={item.color} stroke={INK} strokeWidth={2} />
        <rect x={item.x - 9} y={item.y + item.h * 0.2} width={16} height={16} fill={item.color} stroke={INK} strokeWidth={2} />
        <rect x={item.x - 9} y={item.y + item.h * 0.55} width={16} height={16} fill={item.color} stroke={INK} strokeWidth={2} />
        <BlockText item={item} y={item.y + 32} />
      </g>
    );
  } else if (item.type === "package") {
    shape = (
      <g {...common}>
        <path
          d={`M${item.x},${item.y} h${item.w * 0.35} l12,16 h${item.w * 0.65 - 12} v${item.h - 16} h-${item.w} z`}
          fill={item.color} stroke={INK} strokeWidth={2} strokeLinejoin="round"
        />
        <BlockText item={item} y={item.y + 48} />
      </g>
    );
  } else if (item.type === "note") {
    const fold = 18;
    shape = (
      <g {...common}>
        <path
          d={`M${item.x},${item.y} h${item.w} v${item.h - fold} l-${fold},${fold} h-${item.w - fold} z`}
          fill={item.color} stroke={INK} strokeWidth={2} strokeLinejoin="round"
        />
        <path d={`M${item.x + item.w - fold},${item.y + item.h - fold} h${fold} l-${fold},${fold} z`} fill="rgba(38,50,61,0.14)" />
        {badge ? <text x={item.x + 12} y={item.y + 22} fontSize={11} fontWeight={700} fill="#6f7c88" pointerEvents="none">{badge}</text> : null}
        <BlockText item={item} y={item.y + (badge ? 46 : 32)} />
      </g>
    );
  } else if (item.type === "frame") {
    shape = (
      <g {...common}>
        <rect
          x={item.x} y={item.y} width={item.w} height={item.h} rx={12}
          fill="rgba(38,50,61,0.035)" stroke={item.color} strokeWidth={1.5} strokeDasharray="7 5"
        />
        <text x={item.x + 14} y={item.y + 26} fontSize={14} fontWeight={700} fill="#475569" pointerEvents="none">{item.text}</text>
      </g>
    );
  } else {
    shape = (
      <g {...common}>
        <rect x={item.x} y={item.y} width={item.w} height={item.h} rx={10} fill={item.color} stroke={INK} strokeWidth={2} />
        {item.type === "class" || item.type === "interface" ? (
          <line x1={item.x} y1={item.y + 36} x2={item.x + item.w} y2={item.y + 36} stroke={INK} strokeWidth={1.5} />
        ) : null}
        {item.type === "interface" ? (
          <text x={item.x + 12} y={item.y + 24} fontSize={12} fontStyle="italic" fill="#6f7c88" pointerEvents="none">«interface»</text>
        ) : badge ? (
          <text x={item.x + 12} y={item.y + 24} fontSize={11} fontWeight={700} fill="#6f7c88" pointerEvents="none">{badge}</text>
        ) : null}
        {item.type === "class" || item.type === "interface" ? (
          <ClassText item={item} />
        ) : (
          <BlockText item={item} y={item.y + (badge ? 60 : 32)} />
        )}
      </g>
    );
  }

  const showHandles = selected && singleSelected && !item.locked && item.type !== "line";
  const handles = handlePoints(box);

  return (
    <g>
      {shape}
      {pulse ? (
        <rect
          className={`pulse-ring pulse-${pulse}`}
          x={box.x - 6} y={box.y - 6} width={box.w + 12} height={box.h + 12} rx={10}
          fill="none" strokeWidth={4} pointerEvents="none"
        />
      ) : null}
      {selected ? (
        <>
          <rect
            x={box.x - 4} y={box.y - 4} width={box.w + 8} height={box.h + 8}
            fill="none" stroke="#4c8dff" strokeWidth={1.5 / scale} strokeDasharray={`${5 / scale} ${3 / scale}`} pointerEvents="none"
          />
          {selected && singleSelected && !item.locked && isNodeLike(item)
            ? SELECTION_PORTS.map((port) => {
                const point = selectionPortPoint(item, port);
                return (
                  <circle
                    key={port.id}
                    cx={point.x} cy={point.y} r={6 / scale}
                    fill="#fffdf6" stroke="#4c8dff" strokeWidth={2 / scale}
                    style={{ cursor: "crosshair" }}
                    onPointerDown={(event) => onPortDown(event, item, port.id)}
                  />
                );
              })
            : null}
          {showHandles
            ? HANDLE_IDS.map((handle) => (
                <rect
                  key={handle}
                  x={handles[handle].x - 4.5 / scale} y={handles[handle].y - 4.5 / scale}
                  width={9 / scale} height={9 / scale} rx={2 / scale}
                  fill="#fffdf6" stroke="#4c8dff" strokeWidth={1.5 / scale}
                  style={{ cursor: HANDLE_CURSORS[handle] }}
                  onPointerDown={(event) => onResizeDown(event, item, handle)}
                />
              ))
            : null}
          {item.locked ? (
            <g transform={`translate(${box.x + box.w - 16} ${box.y + 4})`} pointerEvents="none">
              <rect x={0} y={5} width={12} height={9} rx={2} fill={INK} />
              <path d="M2.5,5 v-2 a3.5,3.5 0 0 1 7,0 v2" fill="none" stroke={INK} strokeWidth={2} />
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
  const onDoubleClickRef = useRef(board.onDoubleClick);
  onDoubleClickRef.current = board.onDoubleClick;
  const onContextMenuRef = useRef(board.onContextMenu);
  onContextMenuRef.current = board.onContextMenu;

  const selectedSet = useMemo(() => new Set(board.selected), [board.selected]);
  const cursor = board.isPanning || board.spaceHeld
    ? board.isPanning ? "grabbing" : "grab"
    : board.tool === "select" ? "default"
    : board.tool === "hand" ? "grab"
    : "crosshair";

  const handleItemDown = useCallback((event: ReactPointerEvent, item: BoardItem) => onItemDownRef.current(event, item), []);
  const handleResizeDown = useCallback((event: ReactPointerEvent, item: BoardItem, handle: import("../board-model.js").HandleId) => onResizeDownRef.current(event, item, handle), []);
  const handlePortDown = useCallback((event: ReactPointerEvent, item: BoardItem, portId: string) => onPortDownRef.current(event, item, portId), []);
  const handleDoubleClick = useCallback((event: ReactMouseEvent, item: BoardItem) => onDoubleClickRef.current(event, item), []);
  const handleContextMenu = useCallback((event: ReactMouseEvent, item: BoardItem) => onContextMenuRef.current(event, item), []);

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

  const { viewport } = board;
  const editingItem = board.editing ? board.display[board.editing.id] : null;
  const editBox = editingItem
    ? editingItem.type === "line"
      ? (() => {
          const points = linePoints(editingItem);
          const mid = points[Math.floor(points.length / 2)] ?? points[0];
          return { x: mid.x - 80, y: mid.y - 24, w: 160, h: 44 };
        })()
      : boundsOf(editingItem)
    : null;

  return (
    <div className="canvas-wrap">
      <svg
        ref={board.svgRef}
        className="canvas"
        style={{
          cursor,
          fontFamily: "Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif",
        }}
        onPointerDown={board.onBackgroundDown}
        onPointerMove={handlePointerMove}
        onPointerUp={board.onUp}
        onPointerLeave={board.onUp}
        onDoubleClick={(event) => board.onDoubleClick(event, null)}
        onContextMenu={(event) => board.onContextMenu(event, null)}
      >
        <defs>
          <pattern
            id="doodle-grid"
            width={24}
            height={24}
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.scale})`}
          >
            <circle cx={1.2} cy={1.2} r={1.2} fill="var(--grid)" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#doodle-grid)" pointerEvents="none" />
        <g transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.scale})`}>
          {board.ordered.map((item) => (
            <BoardShape
              key={item.id}
              item={item}
              selected={selectedSet.has(item.id)}
              singleSelected={board.selected.length === 1}
              scale={viewport.scale}
              cursor={cursor}
              pulse={board.pulses[item.id]}
              editing={board.editing?.id === item.id}
              onItemDown={handleItemDown}
              onResizeDown={handleResizeDown}
              onPortDown={handlePortDown}
              onDoubleClick={handleDoubleClick}
              onContextMenu={handleContextMenu}
            />
          ))}
          {board.guides.map((guide, index) =>
            guide.axis === "x" ? (
              <line key={index} x1={guide.at} y1={guide.from} x2={guide.at} y2={guide.to} stroke="#ff735c" strokeWidth={1 / viewport.scale} strokeDasharray={`${4 / viewport.scale} ${3 / viewport.scale}`} pointerEvents="none" />
            ) : (
              <line key={index} x1={guide.from} y1={guide.at} x2={guide.to} y2={guide.at} stroke="#ff735c" strokeWidth={1 / viewport.scale} strokeDasharray={`${4 / viewport.scale} ${3 / viewport.scale}`} pointerEvents="none" />
            ),
          )}
          {board.connectDraft ? (
            <>
              <line
                x1={board.connectDraft.start.x} y1={board.connectDraft.start.y}
                x2={board.connectDraft.current.x} y2={board.connectDraft.current.y}
                stroke="#4c8dff" strokeWidth={2.5} strokeDasharray="6 4" pointerEvents="none"
              />
              {board.connectDraft.hit ? (
                <circle cx={board.connectDraft.hit.point.x} cy={board.connectDraft.hit.point.y} r={9} fill="#ffd84d" stroke={INK} strokeWidth={2} pointerEvents="none" />
              ) : null}
            </>
          ) : null}
          {board.createDraft ? (
            <rect
              x={board.createDraft.x} y={board.createDraft.y}
              width={board.createDraft.w} height={board.createDraft.h}
              fill="rgba(76,141,255,0.08)" stroke="#4c8dff" strokeWidth={1.5 / viewport.scale}
              strokeDasharray={`${5 / viewport.scale} ${3 / viewport.scale}`} pointerEvents="none"
            />
          ) : null}
          {board.marquee ? (
            <rect
              x={board.marquee.x} y={board.marquee.y}
              width={board.marquee.w} height={board.marquee.h}
              fill="rgba(76,141,255,0.08)" stroke="#4c8dff" strokeWidth={1 / viewport.scale}
              strokeDasharray={`${4 / viewport.scale} ${3 / viewport.scale}`} pointerEvents="none"
            />
          ) : null}
          {board.editing && editBox ? (
            <foreignObject x={editBox.x} y={editBox.y} width={Math.max(120, editBox.w)} height={Math.max(44, editBox.h)}>
              <textarea
                className="inline-editor"
                autoFocus
                value={board.editing.value}
                placeholder="输入文字…"
                onChange={(event) => board.setEditingValue(event.target.value)}
                onBlur={() => void board.commitEdit()}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) {
                    event.preventDefault();
                    void board.commitEdit();
                  }
                }}
                onPointerDown={(event) => event.stopPropagation()}
              />
            </foreignObject>
          ) : null}
        </g>
      </svg>
    </div>
  );
}
