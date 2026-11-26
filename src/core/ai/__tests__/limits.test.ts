import { describe, it, expect } from "vitest";
import { DEFAULT_CONTEXT_LIMIT, resolveContextLimit } from "../limits";
import { mergeFormValues, normalizeConfig, blankConfig } from "../configDraft";

describe("resolveContextLimit", () => {
  it("配置里写了窗口 → 用配置（优先于全局自动学习值）", () => {
    expect(resolveContextLimit({ contextLimit: 128000 }, 8000)).toBe(128000);
  });

  it("配置没写 → 用全局存储值", () => {
    expect(resolveContextLimit({}, 32000)).toBe(32000);
    expect(resolveContextLimit(null, 32000)).toBe(32000);
  });

  it("都没有 / 值不合理 → 兜底 8000", () => {
    expect(resolveContextLimit({}, null)).toBe(DEFAULT_CONTEXT_LIMIT);
    expect(resolveContextLimit({ contextLimit: 100 }, 0)).toBe(DEFAULT_CONTEXT_LIMIT);
  });
});

describe("配置表单里的上下文窗口", () => {
  it("填写后合并进配置", () => {
    const base = blankConfig("openai");
    const next = mergeFormValues(base, { contextLimit: "200000" });
    expect(next.contextLimit).toBe(200000);
  });

  it("清空 → 删除该项（回落到自动）", () => {
    const base = { ...blankConfig("openai"), contextLimit: 64000 };
    const next = mergeFormValues(base, { contextLimit: "" });
    expect(next.contextLimit).toBeUndefined();
  });

  it("归一化时低于 1000 视为未设置", () => {
    const c = { ...blankConfig("openai"), contextLimit: 500 };
    expect(normalizeConfig(c).contextLimit).toBeUndefined();
    const ok = { ...blankConfig("openai"), contextLimit: 128000 };
    expect(normalizeConfig(ok).contextLimit).toBe(128000);
  });

  it("maxTokens 与 contextLimit 互不影响", () => {
    const base = blankConfig("openai");
    const next = mergeFormValues(base, { maxTokens: "4096", contextLimit: "128000" });
    expect(next.maxTokens).toBe(4096);
    expect(next.contextLimit).toBe(128000);
  });
});
