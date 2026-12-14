import type { BoardCommand, BoardItem } from "@doodle/contracts";
import { NODE_KINDS } from "../board-model.js";

export function Inspector({
  item,
  onDelete,
}: {
  item: BoardItem | null;
  onDelete: () => void;
}) {
  return (
    <>
      <h3>Inspector</h3>
      {item ? (
        <div className="inspector">
          <div>类型：{item.kind ? NODE_KINDS[item.kind].label : item.type}</div>
          <div>文本：{item.text || "（空）"}</div>
          <button onClick={onDelete}>删除</button>
        </div>
      ) : <div className="muted">未选中对象</div>}
    </>
  );
}
