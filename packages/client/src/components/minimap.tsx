import { useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { boundsOf } from "../board-model.js";
import type { BoardController } from "../hooks/use-board.js";
import { IconChevron } from "./icons.js";

const W = 176;
const H = 120;
const PAD = 8;

export function Minimap({ board }: { board: BoardController }) {
  const [collapsed, setCollapsed] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const draggingRef = useRef(false);

  const svg = board.svgRef.current;
  const viewW = svg?.clientWidth ?? 1200;
  const viewH = svg?.clientHeight ?? 800;
  const { viewport } = board;

  const world = useMemo(() => {
    const boxes = Object.values(board.items).map(boundsOf);
    const visible = {
      x: -viewport.x / viewport.scale,
      y: -viewport.y / viewport.scale,
      w: viewW / viewport.scale,
      h: viewH / viewport.scale,
    };
    const all = [...boxes, visible];
    const minX = Math.min(...all.map((box) => box.x));
    const minY = Math.min(...all.map((box) => box.y));
    const maxX = Math.max(...all.map((box) => box.x + box.w));
    const maxY = Math.max(...all.map((box) => box.y + box.h));
    return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
  }, [board.items, viewport, viewW, viewH]);

  const scale = Math.min((W - PAD * 2) / world.w, (H - PAD * 2) / world.h);
  const ox = PAD + (W - PAD * 2 - world.w * scale) / 2;
  const oy = PAD + (H - PAD * 2 - world.h * scale) / 2;
  const toMini = (x: number, y: number) => ({ x: ox + (x - world.x) * scale, y: oy + (y - world.y) * scale });

  function navigate(event: ReactPointerEvent) {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    const bx = (mx - ox) / scale + world.x;
    const by = (my - oy) / scale + world.y;
    board.setViewport((current) => ({
      ...current,
      x: viewW / 2 - bx * current.scale,
      y: viewH / 2 - by * current.scale,
    }));
  }

  const viewTopLeft = toMini(-viewport.x / viewport.scale, -viewport.y / viewport.scale);

  if (collapsed) {
    return (
      <button className="minimap-toggle" onClick={() => setCollapsed(false)} title="展开小地图">
        <IconChevron />
      </button>
    );
  }

  return (
    <div className="minimap">
      <div className="minimap-head">
        <span>小地图</span>
        <button className="icon-button tiny" onClick={() => setCollapsed(true)} title="收起">
          <IconChevron />
        </button>
      </div>
      <svg
        ref={svgRef}
        width={W}
        height={H}
        onPointerDown={(event) => {
          draggingRef.current = true;
          (event.currentTarget as Element).setPointerCapture(event.pointerId);
          navigate(event);
        }}
        onPointerMove={(event) => {
          if (draggingRef.current) navigate(event);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
      >
        <rect width={W} height={H} fill="var(--paper)" rx={6} />
        {Object.values(board.items).map((item) => {
          const box = boundsOf(item);
          const point = toMini(box.x, box.y);
          return (
            <rect
              key={item.id}
              x={point.x}
              y={point.y}
              width={Math.max(2, box.w * scale)}
              height={Math.max(2, box.h * scale)}
              rx={1}
              fill={item.type === "frame" ? "none" : item.color}
              stroke={item.type === "frame" ? item.color : "rgba(38,50,61,0.35)"}
              strokeWidth={0.5}
            />
          );
        })}
        <rect
          x={viewTopLeft.x}
          y={viewTopLeft.y}
          width={(viewW / viewport.scale) * scale}
          height={(viewH / viewport.scale) * scale}
          fill="rgba(76,141,255,0.10)"
          stroke="#4c8dff"
          strokeWidth={1.2}
          rx={2}
        />
      </svg>
    </div>
  );
}
