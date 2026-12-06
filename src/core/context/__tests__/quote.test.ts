import { describe, it, expect } from "vitest";
import { applyQuote, describeQuotePosition } from "../outgoing";
import type { ContextMessage } from "../builder";

const ANSWER = `第一段：介绍背景与研究动机。

第二段：方法部分，用到微囊藻毒素的提取与 HPLC 检测。

第三段：结果与讨论。`;

const messages = (): ContextMessage[] => [
  { role: "user", content: "第一篇问题" },
  { role: "assistant", content: "第一篇回答" },
  { role: "user", content: "讲讲方法", sourceNodeId: "n1" },
  { role: "assistant", content: ANSWER, sourceNodeId: "n1" },
  { role: "user", content: "那结果呢" },
];

describe("describeQuotePosition", () => {
  it("计算段落序号与百分比位置", () => {
    const pos = describeQuotePosition(ANSWER, "HPLC");
    expect(pos?.index).toBe(2);
    expect(pos?.total).toBe(3);
    expect(pos!.percent).toBeGreaterThan(20);
  });

  it("找不到片段返回 null", () => {
    expect(describeQuotePosition(ANSWER, "不存在的句子")).toBeNull();
  });
});

describe("applyQuote（就地标记）", () => {
  it("被引用回答在上下文中：就地加标记，不再重复追加问答", () => {
    const snippet = "用到微囊藻毒素的提取与 HPLC 检测";
    const out = applyQuote(
      messages(),
      "这段用的什么方法？",
      snippet,
      { question: "讲讲方法", answer: ANSWER },
      "n1"
    );

    // 末尾只剩一条带引用的提问，没有重复的问答对
    const tail = out[out.length - 1];
    expect(tail.role).toBe("user");
    expect(tail.content).toContain("⟦引用开始⟧");
    expect(tail.content).toContain("第 2/3 段");

    // 原文被就地标记，且整段回答只出现一次
    const answerMsgs = out.filter(
      (m) => m.role === "assistant" && m.content.includes("微囊藻毒素")
    );
    expect(answerMsgs).toHaveLength(1);
    expect(answerMsgs[0].content).toContain(
      "⟦引用开始⟧用到微囊藻毒素的提取与 HPLC 检测⟦引用结束⟧"
    );

    // 不能再额外追加一份「讲讲方法 + 完整回答」
    const dup = out.filter((m) => m.role === "assistant" && m.content === ANSWER);
    expect(dup).toHaveLength(0);
  });

  it("按文本兜底匹配（nodeId 对不上时）", () => {
    const snippet = "第三段：结果与讨论。";
    const out = applyQuote(messages(), "结论是什么？", snippet, null, null);
    const marked = out.find((m) => m.content.includes("⟦引用开始⟧"));
    expect(marked?.role).toBe("assistant");
  });

  it("引用来源不在上下文：补出处并标注位置", () => {
    const snippet = "老回答里的一句话。";
    const oldAnswer = "老回答开头。\n\n老回答里的一句话。";
    const out = applyQuote(
      [
        { role: "user", content: "现在的问题" },
        { role: "assistant", content: "现在的回答" },
      ],
      "展开说说",
      snippet,
      { question: "老问题", answer: oldAnswer },
      "old-node"
    );

    expect(out.some((m) => m.content.includes("【引用出处·更早的提问】老问题"))).toBe(true);
    expect(out.some((m) => m.role === "assistant" && m.content === oldAnswer)).toBe(true);
    const tail = out[out.length - 1];
    expect(tail.content).toContain("【引用位置】第 2/2 段");
    expect(tail.content).toContain("⟦引用开始⟧老回答里的一句话。⟦引用结束⟧");
  });

  it("没有引用文本时原样返回", () => {
    const input = messages();
    expect(applyQuote(input, "q", "", null, null)).toBe(input);
  });
});
