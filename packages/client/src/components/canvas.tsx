import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import type { BoardItem, Point } from "@doodle/contracts";
import { buildScene, scenePaintOrder, SCENE_FONT_FAMILY, SCENE_INK } from "@doodle/core";
import type { SceneOp, SceneStyle, SceneText, SceneTextLines } from "@doodle/core";
import { isNodeLike, HANDLE_CURSORS, HANDLE_IDS, handlePoints } from "../board-geometry.js";
import { boundsOf, selectionPortPoint } from "../board-model.js";
import type { BoardController } from "../hooks/use-board.js";

const INK = SCENE_INK;
const NO_OPS: SceneOp[] = [];

type ShapeProps = {
  item: BoardItem;
  /** Decoration for this item, straight from the shared scene. */
  ops: SceneOp[];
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

function linePoints(item: BoardItem): Point[] {
  if (item.route?.length) return item.route;
  return [{ x: item.x, y: item.y }, { x: item.x + item.w, y: item.y + item.h }];
}

function pointsAttr(points: Point[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

function styleProps(style: SceneStyle) {
  return {
    fill: style.fill,
    stroke: style.stroke,
    strokeWidth: style.strokeWidth,
    strokeDasharray: style.dash,
    strokeLinecap: style.lineCap,
    strokeLinejoin: style.lineJoin,
    opacity: style.opacity,
  };
}

function SceneTextView({ op }: { op: SceneText | SceneTextLines }) {
  const { style } = op;
  return (
    <text
      x={op.x}
      y={op.y}
      fontFamily={SCENE_FONT_FAMILY}
      fontSize={style.fontSize}
      fontWeight={style.fontWeight}
      fontStyle={style.italic ? "italic" : undefined}
      fill={style.fill}
      textAnchor={style.anchor}
      opacity={style.opacity}
    >
      {op.kind === "text"
        ? op.text
        : op.lines.map((line, index) => (
            <tspan key={index} x={op.x} y={op.y + index * op.lineHeight}>{line}</tspan>
          ))}
    </text>
  );
}

/** One scene primitive → one React SVG element. Mirrors `sceneOpToSvg` on the server. */
export function SceneOpView({ op }: { op: SceneOp }) {
  switch (op.kind) {
    case "rect":
      return <rect x={op.x} y={op.y} width={op.w} height={op.h} rx={op.rx} {...styleProps(op.style)} />;
    case "ellipse":
      return <ellipse cx={op.cx} cy={op.cy} rx={op.rx} ry={op.ry} {...styleProps(op.style)} />;
    case "polygon":
      return <polygon points={pointsAttr(op.points)} {...styleProps(op.style)} />;
    case "polyline":
      return <polyline points={pointsAttr(op.points)} {...styleProps(op.style)} />;
    case "line":
      return <line x1={op.x1} y1={op.y1} x2={op.x2} y2={op.y2} {...styleProps(op.style)} />;
    default:
      return <SceneTextView op={op} />;
  }
}

/** Decoration layer: the shared scene ops, drawn in scene order. */
export function SceneLayer({ ops }: { ops: SceneOp[] }) {
  return (
    <>
      {ops.map((op, index) => (
        <SceneOpView key={index} op={op} />
      ))}
    </>
  );
}

const SELECTION_PORTS = [
  { id: "top", side: "top", offset: 0.5 },
  { id: "right", side: "right", offset: 0.5 },
  { id: "bottom", side: "bottom", offset: 0.5 },
  { id: "left", side: "left", offset: 0.5 },
] as const;

const BoardShape = memo(function BoardShape({
  item, ops, selected, singleSelected, scale, cursor, pulse, editing,
  onItemDown, onResizeDown, onPortDown, onDoubleClick, onContextMenu,
}: ShapeProps) {
  const box = boundsOf(item);
  const common = {
    onPointerDown: (event: ReactPointerEvent) => onItemDown(event, item),
    onDoubleClick: (event: ReactMouseEvent) => { event.stopPropagation(); onDoubleClick(event, item); },
    onContextMenu: (event: ReactMouseEvent) => { event.stopPropagation(); onContextMenu(event, item); },
    style: { cursor },
  };
  // while editing a connector the chip would sit under the textarea
  const visibleOps = editing ? ops.filter((op) => op.tag !== "chip") : ops;

  const hitArea =
    item.type === "line" ? (
      <polyline points={pointsAttr(linePoints(item))} fill="none" stroke="transparent" strokeWidth={14} {...common} />
    ) : item.type === "stroke" ? (
      <polyline points={pointsAttr(item.points ?? [])} fill="none" stroke="transparent" strokeWidth={10} {...common} />
    ) : (
      <rect x={box.x} y={box.y} width={box.w} height={box.h} fill="transparent" {...common} />
    );

  const showHandles = selected && singleSelected && !item.locked && item.type !== "line";
  const handles = handlePoints(box);

  return (
    <g>
      <g pointerEvents="none">
        <SceneLayer ops={visibleOps} />
      </g>
      {hitArea}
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

  // one scene description drives both renderers: same ops, same paint order
  const scene = useMemo(
    () => buildScene({ id: "client", revision: 0, updatedAt: 0, items: board.display }),
    [board.display],
  );
  const ordered = useMemo(() => scenePaintOrder(Object.values(board.display)), [board.display]);
  const opsByItem = useMemo(() => {
    const map = new Map<string, SceneOp[]>();
    for (const op of scene) {
      const bucket = map.get(op.itemId);
      if (bucket) bucket.push(op);
      else map.set(op.itemId, [op]);
    }
    return map;
  }, [scene]);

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
          fontFamily: SCENE_FONT_FAMILY,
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
          {ordered.map((item) => (
            <BoardShape
              key={item.id}
              item={item}
              ops={opsByItem.get(item.id) ?? NO_OPS}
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
