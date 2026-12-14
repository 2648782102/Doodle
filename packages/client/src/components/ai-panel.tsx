import { useState } from "react";

export function AiPanel({ onRun }: { onRun: (prompt: string) => void }) {
  const [prompt, setPrompt] = useState("");
  return (
    <div className="ai-panel">
      <h3>AI 指令</h3>
      <p className="muted">试试「整理布局」或「新增风险：登录过期」</p>
      <div className="ai-row">
        <input
          aria-label="AI 指令"
          value={prompt}
          placeholder="告诉 AI 想做什么"
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && prompt.trim()) {
              onRun(prompt);
              setPrompt("");
            }
          }}
        />
        <button
          onClick={() => {
            if (!prompt.trim()) return;
            onRun(prompt);
            setPrompt("");
          }}
        >
          执行
        </button>
      </div>
    </div>
  );
}
