import type { NodeKind } from "@doodle/contracts";
import { FILL_PALETTE, NODE_KINDS } from "../board-model.js";
import type { BoardController } from "../hooks/use-board.js";
import {
  IconAlignBottom, IconAlignCenterX, IconAlignCenterY, IconAlignLeft, IconAlignRight,
  IconAlignTop, IconBack, IconCopy, IconDistributeH, IconDistributeV, IconDown,
  IconFront, IconLock, IconTrash, IconUnlock, IconUp,
} from "./icons.js";

const TYPE_LABELS: Record<string, string> = {
  note: "便签", rect: "方框", ellipse: "椭圆", decision: "判定", text: "文字",
  line: "连线", stroke: "笔迹", class: "类", interface: "接口", actor: "参与者",
  usecase: "用例", component: "组件", package: "包",
};

function GeometryField({ label, value, onCommit }: { label: string; value: number; onCommit: (value: number) => void }) {
  return (
    <label className="geo-field">
      <span>{label}</span>
      <input
        type="number"
        key={`${label}-${Math.round(value)}`}
        defaultValue={Math.round(value)}
        onBlur={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next) && next !== Math.round(value)) onCommit(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") (event.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

export function Inspector({ board }: { board: BoardController }) {
  const selectedItems = board.selected.map((id) => board.display[id]).filter(Boolean);
  if (!selectedItems.length) return null;
  const single = selectedItems.length === 1 ? selectedItems[0] : null;
  const allLocked = selectedItems.every((item) => item.locked);

  return (
    <aside className="inspector-panel" aria-label="属性面板">
      <div className="panel-head">
        <strong>{single ? TYPE_LABELS[single.type] ?? single.type : `${selectedItems.length} 个对象`}</strong>
        <button className="icon-button tiny" onClick={() => board.setSelected([])} title="取消选择">×</button>
      </div>

      <div className="panel-body">
        {single ? (
          <>
            <label className="field-label" htmlFor="inspector-text">文本</label>
            <textarea
              id="inspector-text"
              key={`${single.id}-${single.text}-${single.relation ?? ""}`}
              defaultValue={single.type === "line" ? single.relation ?? single.text : single.text}
              rows={3}
              disabled={single.locked}
              onBlur={(event) => {
                const value = event.target.value;
                const previous = single.type === "line" ? single.relation ?? single.text : single.text;
                if (value === previous) return;
                if (single.type === "line") {
                  void board.send({ type: "item.update", actor: "human", id: single.id, patch: { text: value, relation: value } });
                } else {
                  void board.updateText(single.id, value);
                }
              }}
            />
            {single.type !== "line" && single.type !== "stroke" && single.type !== "text" ? (
              <>
                <label className="field-label" htmlFor="inspector-kind">语义类型</label>
                <select
                  id="inspector-kind"
                  value={single.kind ?? ""}
                  disabled={single.locked}
                  onChange={(event) => {
                    const kind = event.target.value as NodeKind;
                    if (kind) void board.updateSelected({ kind });
                  }}
                >
                  <option value="" disabled>未设置</option>
                  {(Object.keys(NODE_KINDS) as NodeKind[]).map((kind) => (
                    <option key={kind} value={kind}>{NODE_KINDS[kind].label}</option>
                  ))}
                </select>
              </>
            ) : null}
            <div className="geo-grid">
              <GeometryField label="X" value={single.x} onCommit={(x) => void board.setItemGeometry(single.id, { x })} />
              <GeometryField label="Y" value={single.y} onCommit={(y) => void board.setItemGeometry(single.id, { y })} />
              <GeometryField label="宽" value={single.w} onCommit={(w) => void board.setItemGeometry(single.id, { w: Math.max(24, w) })} />
              <GeometryField label="高" value={single.h} onCommit={(h) => void board.setItemGeometry(single.id, { h: Math.max(24, h) })} />
            </div>
            {single.type !== "line" && single.type !== "stroke" ? (
              <div className="geo-grid one">
                <GeometryField
                  label="字号"
                  value={single.fontSize ?? 16}
                  onCommit={(fontSize) => void board.updateSelected({ fontSize: Math.max(8, Math.min(120, fontSize)) })}
                />
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="field-label">对齐</div>
            <div className="align-grid">
              <button className="icon-button" title="左对齐" onClick={() => void board.align("left")}><IconAlignLeft /></button>
              <button className="icon-button" title="水平居中" onClick={() => void board.align("centerX")}><IconAlignCenterX /></button>
              <button className="icon-button" title="右对齐" onClick={() => void board.align("right")}><IconAlignRight /></button>
              <button className="icon-button" title="顶对齐" onClick={() => void board.align("top")}><IconAlignTop /></button>
              <button className="icon-button" title="垂直居中" onClick={() => void board.align("centerY")}><IconAlignCenterY /></button>
              <button className="icon-button" title="底对齐" onClick={() => void board.align("bottom")}><IconAlignBottom /></button>
            </div>
            <div className="field-label">等间距分布</div>
            <div className="align-grid two">
              <button className="icon-button" title="水平等间距（3 个以上）" onClick={() => void board.distribute("h")}><IconDistributeH /></button>
              <button className="icon-button" title="垂直等间距（3 个以上）" onClick={() => void board.distribute("v")}><IconDistributeV /></button>
            </div>
          </>
        )}

        <div className="field-label">颜色</div>
        <div className="palette-row">
          {FILL_PALETTE.map((swatch) => (
            <button
              key={swatch}
              className={`swatch ${single?.color === swatch ? "active" : ""}`}
              style={{ background: swatch }}
              onClick={() => board.setColor(swatch)}
              title={swatch}
              aria-label={`颜色 ${swatch}`}
            />
          ))}
        </div>

        <div className="field-label">图层</div>
        <div className="align-grid four">
          <button className="icon-button" title="置于顶层" onClick={() => void board.reorder("front")}><IconFront /></button>
          <button className="icon-button" title="上移一层" onClick={() => void board.reorder("forward")}><IconUp /></button>
          <button className="icon-button" title="下移一层" onClick={() => void board.reorder("backward")}><IconDown /></button>
          <button className="icon-button" title="置于底层" onClick={() => void board.reorder("back")}><IconBack /></button>
        </div>

        <div className="inspector-actions">
          <button className="text-button" onClick={() => void board.toggleLock()}>
            {allLocked ? <IconUnlock /> : <IconLock />} {allLocked ? "解锁" : "锁定"}
          </button>
          <button className="text-button" onClick={() => void board.duplicateSelected()}>
            <IconCopy /> 副本
          </button>
          <button className="text-button danger" onClick={() => void board.deleteSelected()}>
            <IconTrash /> 删除
          </button>
        </div>
      </div>
    </aside>
  );
}