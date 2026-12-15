import { useLayoutEffect, useRef, useState } from "react";
import type { BoardController } from "../hooks/use-board.js";
import {
  IconBack, IconCopy, IconDown, IconFit, IconFront, IconLock, IconPlus,
  IconSelect, IconTrash, IconUnlock, IconUp,
} from "./icons.js";

export function ContextMenu({ board }: { board: BoardController }) {
  const menu = board.contextMenu;
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    if (!menu || !ref.current) {
      setPosition(null);
      return;
    }
    const rect = ref.current.getBoundingClientRect();
    setPosition({
      x: Math.min(menu.x, window.innerWidth - rect.width - 8),
      y: Math.min(menu.y, window.innerHeight - rect.height - 8),
    });
  }, [menu]);

  if (!menu) return null;
  const close = () => board.setContextMenu(null);
  const hasItems = menu.ids.length > 0;
  const items = menu.ids.map((id) => board.items[id]).filter(Boolean);
  const allLocked = items.length > 0 && items.every((item) => item.locked);
  const single = items.length === 1 ? items[0] : null;

  return (
    <div
      ref={ref}
      className="context-menu"
      style={{ left: position?.x ?? menu.x, top: position?.y ?? menu.y, visibility: position ? "visible" : "hidden" }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {hasItems ? (
        <>
          {single && !single.locked ? (
            <button className="menu-row" onClick={() => { board.startEdit(single.id); close(); }}>
              编辑文字 <kbd>双击</kbd>
            </button>
          ) : null}
          <button className="menu-row" onClick={() => { board.copySelected(); close(); }}>
            <IconCopy /> 复制 <kbd>Ctrl+C</kbd>
          </button>
          <button className="menu-row" onClick={() => { void board.duplicateSelected(); close(); }}>
            <IconPlus /> 创建副本 <kbd>Ctrl+D</kbd>
          </button>
          <div className="menu-sep" />
          <button className="menu-row" onClick={() => { void board.reorder("front"); close(); }}><IconFront /> 置于顶层</button>
          <button className="menu-row" onClick={() => { void board.reorder("forward"); close(); }}><IconUp /> 上移一层</button>
          <button className="menu-row" onClick={() => { void board.reorder("backward"); close(); }}><IconDown /> 下移一层</button>
          <button className="menu-row" onClick={() => { void board.reorder("back"); close(); }}><IconBack /> 置于底层</button>
          <div className="menu-sep" />
          <button className="menu-row" onClick={() => { void board.toggleLock(); close(); }}>
            {allLocked ? <IconUnlock /> : <IconLock />} {allLocked ? "解锁" : "锁定"}
          </button>
          <button className="menu-row danger" onClick={() => { void board.deleteSelected(); close(); }}>
            <IconTrash /> 删除 <kbd>Del</kbd>
          </button>
        </>
      ) : (
        <>
          <button className="menu-row" disabled={!board.canPaste} onClick={() => { void board.paste(); close(); }}>
            <IconCopy /> 粘贴 <kbd>Ctrl+V</kbd>
          </button>
          <button className="menu-row" onClick={() => { board.selectAll(); close(); }}>
            <IconSelect /> 全选 <kbd>Ctrl+A</kbd>
          </button>
          <button className="menu-row" onClick={() => { board.zoomToFit(); close(); }}>
            <IconFit /> 适应画布 <kbd>0</kbd>
          </button>
          <div className="menu-sep" />
          <button className="menu-row" onClick={() => { void board.createDemo(); close(); }}>
            生成示例图
          </button>
        </>
      )}
    </div>
  );
}