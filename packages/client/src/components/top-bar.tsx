import { useEffect, useRef, useState } from "react";
import { PNG_URL, SVG_URL, downloadRemote, switchBoard, BOARD_ID } from "../api.js";
import type { BoardController } from "../hooks/use-board.js";
import {
  IconChevron, IconCode, IconDownload, IconFit, IconHelp, IconImage, IconMoon,
  IconPanel, IconPlus, IconRedo, IconSun, IconTrash, IconUndo, IconUpload,
  IconZoomIn, IconZoomOut,
} from "./icons.js";

function timeAgo(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

export function TopBar({ board, sideOpen, onToggleSide }: { board: BoardController; sideOpen: boolean; onToggleSide: () => void }) {
  const [boardsOpen, setBoardsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const boardsRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (boardsRef.current && !boardsRef.current.contains(event.target as Node)) setBoardsOpen(false);
      if (exportRef.current && !exportRef.current.contains(event.target as Node)) setExportOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setBoardsOpen(false);
        setExportOpen(false);
        setRenaming(false);
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  function openBoards() {
    const next = !boardsOpen;
    setBoardsOpen(next);
    if (next) void board.loadBoards();
  }

  async function exportPng() {
    setExportOpen(false);
    try {
      await downloadRemote(PNG_URL, `${board.boardName || BOARD_ID}.png`);
    } catch (cause) {
      board.pushToast("error", cause instanceof Error ? cause.message : "导出 PNG 失败");
    }
  }

  async function exportSvg() {
    setExportOpen(false);
    try {
      await downloadRemote(SVG_URL, `${board.boardName || BOARD_ID}.svg`);
    } catch (cause) {
      board.pushToast("error", cause instanceof Error ? cause.message : "导出 SVG 失败");
    }
  }

  return (
    <header className="top-bar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">✎</span>
        <strong>Doodle</strong>
      </div>

      <div className="board-switcher" ref={boardsRef}>
        <button className="board-button" onClick={openBoards} title="切换画板">
          <span className="board-name">{board.boardName}</span>
          <span className="board-rev">rev {board.revision}</span>
          <IconChevron />
        </button>
        {boardsOpen ? (
          <div className="dropdown boards-dropdown">
            <div className="dropdown-title">画板</div>
            <div className="boards-list">
              {(board.boards ?? []).map((meta) => (
                <button
                  key={meta.id}
                  className={`board-row ${meta.id === BOARD_ID ? "current" : ""}`}
                  onClick={() => {
                    if (meta.id !== BOARD_ID) switchBoard(meta.id);
                    else setBoardsOpen(false);
                  }}
                >
                  <span className="board-row-name">{meta.name}</span>
                  <span className="board-row-meta">{meta.itemCount} 个对象 · {timeAgo(meta.updatedAt)}</span>
                </button>
              ))}
              {board.boards === null ? <div className="dropdown-empty">加载中…</div> : null}
              {board.boards?.length === 0 ? <div className="dropdown-empty">还没有画板</div> : null}
            </div>
            <div className="dropdown-sep" />
            <form
              className="dropdown-form"
              onSubmit={(event) => {
                event.preventDefault();
                void board.newBoard(newName.trim() || undefined);
              }}
            >
              <input
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="新画板名称（可留空）"
                maxLength={60}
              />
              <button className="icon-button" type="submit" title="创建并切换"><IconPlus /></button>
            </form>
            {renaming ? (
              <form
                className="dropdown-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (renameValue.trim()) void board.renameCurrent(renameValue.trim());
                  setRenaming(false);
                }}
              >
                <input
                  autoFocus
                  value={renameValue}
                  onChange={(event) => setRenameValue(event.target.value)}
                  placeholder="当前画板的新名称"
                  maxLength={60}
                />
                <button className="icon-button" type="submit" title="保存名称">✓</button>
              </form>
            ) : (
              <div className="dropdown-actions">
                <button
                  className="text-button"
                  onClick={() => {
                    setRenameValue(board.boardName);
                    setRenaming(true);
                  }}
                >
                  重命名当前
                </button>
                <button
                  className="text-button danger"
                  onClick={() => {
                    if (window.confirm(`删除画板「${board.boardName}」？此操作不可撤销。`)) {
                      void board.deleteCurrent();
                    }
                  }}
                >
                  <IconTrash /> 删除当前
                </button>
              </div>
            )}
          </div>
        ) : null}
      </div>

      <div className="top-actions">
        <button className={`icon-button ${sideOpen ? "active" : ""}`} onClick={onToggleSide} title="对象 / 动态 / AI 面板">
          <IconPanel />
        </button>
        <span className="bar-sep" />
        <button className="icon-button" onClick={() => void board.undo()} disabled={!board.canUndo} title="撤销 (Ctrl+Z)">
          <IconUndo />
        </button>
        <button className="icon-button" onClick={() => void board.redo()} disabled={!board.canRedo} title="重做 (Ctrl+Shift+Z)">
          <IconRedo />
        </button>
        <span className="bar-sep" />
        <button className="icon-button" onClick={() => board.zoomBy(1 / 1.15)} title="缩小 (-)">
          <IconZoomOut />
        </button>
        <button className="icon-button zoom-label" onClick={() => board.zoomToFit()} title="适应画布 (0)">
          {Math.round(board.viewport.scale * 100)}%
        </button>
        <button className="icon-button" onClick={() => board.zoomBy(1.15)} title="放大 (+)">
          <IconZoomIn />
        </button>
        <button className="icon-button" onClick={board.zoomToFit} title="适应画布 (0)">
          <IconFit />
        </button>
        <span className="bar-sep" />
        <div className="export-wrap" ref={exportRef}>
          <button className="icon-button" onClick={() => setExportOpen((value) => !value)} title="导出">
            <IconDownload />
          </button>
          {exportOpen ? (
            <div className="dropdown export-dropdown">
              <button className="menu-row" onClick={() => void exportPng()}><IconImage /> PNG 图片</button>
              <button className="menu-row" onClick={() => void exportSvg()}><IconCode /> SVG 矢量</button>
              <button className="menu-row" onClick={() => { setExportOpen(false); board.exportJson(); }}>
                <IconDownload /> JSON 快照（可再导入）
              </button>
            </div>
          ) : null}
        </div>
        <button className="icon-button" onClick={() => fileRef.current?.click()} title="导入 JSON（生成新画板）">
          <IconUpload />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void board.importJson(file);
            event.target.value = "";
          }}
        />
        <span className="bar-sep" />
        <button
          className="icon-button"
          onClick={() => board.setTheme(board.theme === "paper" ? "desk" : "paper")}
          title={board.theme === "paper" ? "切换到夜间桌面" : "切换到纸面模式"}
        >
          {board.theme === "paper" ? <IconMoon /> : <IconSun />}
        </button>
        <button className="icon-button" onClick={() => board.setShowHelp(true)} title="快捷键 (?)">
          <IconHelp />
        </button>
      </div>
    </header>
  );
}