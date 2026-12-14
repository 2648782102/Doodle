import type { BoardItem } from "@doodle/contracts";
import { NODE_KINDS } from "../board-model.js";

export function Inspector({
  item,
  onDelete,
  onChangeText,
}: {
  item: BoardItem | null;
  onDelete: () => void;
  onChangeText: (id: string, text: string) => void;
}) {
  return (
    <>
      <h3>Inspector</h3>
      {item ? (
        <div className="inspector">
          <div>类型：{item.kind ? NODE_KINDS[item.kind].label : item.type}</div>
          <label className="field-label" htmlFor="inspector-text">文本</label>
          <textarea
            id="inspector-text"
            key={`${item.id}-${item.text}`}
            defaultValue={item.text}
            rows={3}
            onBlur={(event) => onChangeText(item.id, event.target.value)}
          />
          <button onClick={onDelete}>删除</button>
        </div>
      ) : <div className="muted">未选中对象</div>}
    </>
  );
}
