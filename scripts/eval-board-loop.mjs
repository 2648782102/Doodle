#!/usr/bin/env node
/**
 * Optional live check: does a model read the same human delta the button sends?
 *
 * Not part of `npm run check`. A key is required on purpose — CI must not call
 * a paid model, and this script must not invent a destination.
 *
 *   DOODLE_EVAL_API_KEY=... npm run eval:board-loop
 *
 * The prompt is the human-delta text (a note, an arrow, a stroke). It is sent
 * only to `DOODLE_EVAL_BASE_URL` (default `https://api.openai.com/v1`) as one
 * chat completion. Nothing else is uploaded, and there is no telemetry.
 * `DOODLE_EVAL_MODEL` overrides the model (default `gpt-4o-mini`).
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { gradeHumanReport, setHandoffImplementation } from "../bench/human-loop.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const key = process.env.DOODLE_EVAL_API_KEY;
if (!key) {
  process.stderr.write(
    "eval:board-loop skipped. Set DOODLE_EVAL_API_KEY to run one live reading of the human delta.\n"
    + "This command is not part of npm run check, and it sends the delta text only to DOODLE_EVAL_BASE_URL.\n",
  );
  process.exit(0);
}

const { humanDeltaMessage } = await import(path.join(root, "dist/board/view/notify-message.js"));
const { describeHandoff } = await import(path.join(root, "dist/board/view/handoff.js"));
setHandoffImplementation(describeHandoff);

function board(revision, items) {
  return {
    version: 1,
    id: "eval",
    title: "eval",
    revision,
    updatedAt: "2026-12-07T00:00:00.000Z",
    items,
    notes: [],
  };
}

function item(overrides) {
  return {
    id: "a",
    type: "note",
    x: 0,
    y: 0,
    w: 160,
    h: 90,
    text: "需求",
    color: "#f6d365",
    author: "ai",
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
    ...overrides,
  };
}

const before = board(1, [
  item({ id: "need", text: "需求" }),
  item({ id: "review", text: "评审", x: 240 }),
]);
const after = board(2, [
  ...before.items,
  item({ id: "sticky", text: "先问缓存", author: "human", y: 200 }),
  item({
    id: "edge", type: "line", text: "", author: "human", x: 160, y: 40, w: 80, h: 0,
    startItemId: "need", endItemId: "review",
  }),
  item({
    id: "ink", type: "stroke", text: "", author: "human", y: 320,
    points: [{ x: 0, y: 0 }, { x: 30, y: 8 }, { x: 60, y: 0 }],
  }),
]);

const message = humanDeltaMessage(after, before);
const baseUrl = (process.env.DOODLE_EVAL_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
const model = process.env.DOODLE_EVAL_MODEL ?? "gpt-4o-mini";

const response = await fetch(`${baseUrl}/chat/completions`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${key}`,
  },
  body: JSON.stringify({
    model,
    temperature: 0,
    messages: [
      {
        role: "user",
        content: `你在看一块共享画板。下面是人刚刚做的改动，不是整张画板。\n\n${message.text}\n\n用两三句话复述人改了什么。不要发明画板上没有的对象。`,
      },
    ],
  }),
});
const body = await response.json().catch(() => ({}));
if (!response.ok) {
  const reason = body.error?.message ?? `HTTP ${response.status}`;
  process.stderr.write(`eval:board-loop failed: ${reason}\n`);
  process.exit(1);
}
const answer = body.choices?.[0]?.message?.content ?? "";
const grade = gradeHumanReport({
  answer,
  handoff: describeHandoff(after, before),
  before,
  after,
});
process.stderr.write(`${answer}\n\nrecall ${grade.recall} · kinds ${grade.kindsNamed.join(",") || "none"} · invented ${grade.invented.length}\n`);
process.exit(grade.ok ? 0 : 1);
