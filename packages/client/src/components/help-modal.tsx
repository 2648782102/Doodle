import type { BoardController } from "../hooks/use-board.js";
import { IconClose } from "./icons.js";

const TOOL_KEYS: Array<[string, string]> = [
  ["V", "选择"], ["H", "平移（或按住空格）"], ["N", "便签"], ["R", "方框"],
  ["O", "椭圆"], ["D", "判定（菱形）"], ["T", "文字"], ["L", "连线"],
  ["P", "手绘"], ["E", "橡皮"], ["G", "网格吸附开关"],
];

const EDIT_KEYS: Array<[string, string]> = [
  ["Ctrl+Z / Ctrl+Shift+Z", "撤销 / 重做"],
  ["Ctrl+C / Ctrl+V", "复制 / 粘贴"],
  ["Ctrl+D", "创建副本"],
  ["Ctrl+A", "全选"],
  ["Ctrl+S", "导出 JSON 快照"],
  ["Del / Backspace", "删除选中"],
  ["方向键（Shift 加速）", "微移选中对象"],
  ["双击对象", "编辑文字"],
  ["双击空白", "新建便签"],
  ["右键", "上下文菜单"],
  ["Esc", "取消选择 / 关闭弹层"],
];

const CANVAS_KEYS: Array<[string, string]> = [
  ["滚轮", "平移画布"],
  ["Ctrl+滚轮 / 触控板捏合", "缩放（指向光标）"],
  ["+ / - / 0", "放大 / 缩小 / 适应画布"],
  ["中键拖动 / 空格+拖动", "平移"],
  ["Shift+点击", "加选 / 减选"],
  ["拖动选中框四角小圆点", "拉出连线"],
  ["?", "打开本帮助"],
];

function KeyTable({ title, rows }: { title: string; rows: Array<[string, string]> }) {
  return (
    <section className="help-section">
      <h3>{title}</h3>
      <dl>
        {rows.map(([key, description]) => (
          <div key={key} className="help-row">
            <dt><kbd>{key}</kbd></dt>
            <dd>{description}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function HelpModal({ board }: { board: BoardController }) {
  if (!board.showHelp) return null;
  return (
    <div className="modal-overlay" onClick={() => board.setShowHelp(false)}>
      <div className="help-modal" onClick={(event) => event.stopPropagation()} role="dialog" aria-label="快捷键帮助">
        <div className="panel-head">
          <strong>快捷键与操作</strong>
          <button className="icon-button tiny" onClick={() => board.setShowHelp(false)} title="关闭">
            <IconClose />
          </button>
        </div>
        <div className="help-columns">
          <KeyTable title="工具" rows={TOOL_KEYS} />
          <KeyTable title="编辑" rows={EDIT_KEYS} />
          <KeyTable title="画布" rows={CANVAS_KEYS} />
        </div>
      </div>
    </div>
  );
}