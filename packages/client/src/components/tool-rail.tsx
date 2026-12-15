import type { ReactNode } from "react";
import { FILL_PALETTE, INK_PALETTE, type Tool } from "../board-model.js";
import type { BoardController } from "../hooks/use-board.js";
import {
  IconConnector, IconDiamond, IconEllipse, IconErase, IconHand, IconNote,
  IconPen, IconRect, IconSelect, IconText,
} from "./icons.js";

const TOOLS: Array<{ id: Tool; label: string; key: string; icon: () => ReactNode }> = [
  { id: "select", label: "选择", key: "V", icon: IconSelect },
  { id: "hand", label: "平移", key: "H", icon: IconHand },
  { id: "note", label: "便签", key: "N", icon: IconNote },
  { id: "rect", label: "方框", key: "R", icon: IconRect },
  { id: "ellipse", label: "椭圆", key: "O", icon: IconEllipse },
  { id: "diamond", label: "判定", key: "D", icon: IconDiamond },
  { id: "text", label: "文字", key: "T", icon: IconText },
  { id: "connector", label: "连线", key: "L", icon: IconConnector },
  { id: "pen", label: "手绘", key: "P", icon: IconPen },
  { id: "erase", label: "橡皮", key: "E", icon: IconErase },
];

export function ToolRail({ board }: { board: BoardController }) {
  const inkMode = board.tool === "pen" || board.tool === "connector";
  return (
    <div className="tool-rail" role="toolbar" aria-label="画板工具">
      {TOOLS.map(({ id, label, key, icon: ToolIcon }) => (
        <button
          key={id}
          className={`rail-button ${board.tool === id ? "active" : ""}`}
          onClick={() => board.setTool(id)}
          title={`${label} (${key})`}
          aria-pressed={board.tool === id}
        >
          <ToolIcon />
        </button>
      ))}
      <div className="rail-sep" />
      <div className="rail-palette" aria-label={inkMode ? "笔触颜色" : "填充颜色"}>
        {(inkMode ? INK_PALETTE : FILL_PALETTE).map((swatch) => (
          <button
            key={swatch}
            className={`swatch ${(inkMode ? board.ink : board.color) === swatch ? "active" : ""}`}
            style={{ background: swatch }}
            onClick={() => (inkMode ? board.setInk(swatch) : board.setColor(swatch))}
            title={swatch}
            aria-label={`颜色 ${swatch}`}
          />
        ))}
      </div>
      <div className="rail-sep" />
      <button
        className={`rail-button ${board.snapEnabled ? "active" : ""}`}
        onClick={() => board.setSnapEnabled(!board.snapEnabled)}
        title="网格吸附 (G)"
        aria-pressed={board.snapEnabled}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M6 3v8a6 6 0 0 0 12 0V3" />
          <path d="M6 3h4M14 3h4M6 8h4M14 8h4" />
        </svg>
      </button>
    </div>
  );
}