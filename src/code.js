"use strict";

// 代码辅助助手：用 Qwen 完成代码生成 / 解释 / 修复 / 优化 / 测试用例生成。
// 对应作业目标——使用智能体辅助完成代码生成、代码解释、错误修复、代码优化或测试用例生成。

const llm = require("./llm");

const SYSTEM = "你是一名资深软件工程师，擅长代码生成、解释、调试、优化与测试。请用中文说明，所有代码放在带语言标注的 Markdown 代码块中，确保代码完整、可运行、含必要注释。";

const MODES = {
  generate: {
    label: "代码生成",
    build: (lang, input) => `请用 ${lang} 实现以下需求，给出完整、可运行、带必要注释的代码，并在代码后简要说明关键设计与用法。\n\n需求：\n${input}`
  },
  explain: {
    label: "代码解释",
    build: (lang, input) => `请解释下面这段 ${lang} 代码：逐段说明功能与关键逻辑，并指出潜在问题或注意点。\n\n代码：\n${input}`
  },
  fix: {
    label: "错误修复",
    build: (lang, input) => `下面这段 ${lang} 代码存在问题。请定位 bug、解释原因，并给出修复后的完整代码。\n\n代码：\n${input}`
  },
  optimize: {
    label: "代码优化",
    build: (lang, input) => `请在不改变功能的前提下优化下面这段 ${lang} 代码（可读性、性能、健壮性等），列出优化点并给出优化后的完整代码。\n\n代码：\n${input}`
  },
  test: {
    label: "测试用例生成",
    build: (lang, input) => `请为下面这段 ${lang} 代码生成测试用例，覆盖正常、边界与异常情况，使用 ${lang} 的常用测试框架，给出可运行的测试代码。\n\n代码：\n${input}`
  }
};

const MODE_LIST = Object.keys(MODES).map((key) => ({ key, label: MODES[key].label }));

async function runCodeAssist({ mode, language, input } = {}) {
  const picked = MODES[mode] || MODES.generate;
  const lang = String(language || "JavaScript").trim() || "JavaScript";
  const text = String(input || "").trim();
  if (!text) {
    throw new Error("请输入需求或代码。");
  }

  const output = await llm.chat(
    [
      { role: "system", content: SYSTEM },
      { role: "user", content: picked.build(lang, text) }
    ],
    { maxTokens: 2400, temperature: 0.3, timeoutMs: 90_000 }
  );

  return { mode: mode in MODES ? mode : "generate", language: lang, output, model: llm.getConfig().model };
}

module.exports = { MODES, MODE_LIST, runCodeAssist };
