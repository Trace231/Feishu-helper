"use strict";

// 通义千问（Qwen）客户端，使用 DashScope 的 OpenAI 兼容接口。
// 模型任务（理解、总结、分类、生成）由这里完成；未配置 Key 或调用失败时
// 调用方会自动降级回 src/agent.js 中的本地规则引擎，保证系统稳定可用。

const DEFAULT_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1";
const DEFAULT_MODEL = "qwen3.7-plus";
const DEFAULT_TIMEOUT_MS = 60_000;

function getConfig() {
  return {
    apiKey: String(process.env.DASHSCOPE_API_KEY || "").trim(),
    baseUrl: String(process.env.DASHSCOPE_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/$/, ""),
    model: String(process.env.QWEN_MODEL || DEFAULT_MODEL).trim()
  };
}

function isEnabled() {
  return Boolean(getConfig().apiKey);
}

async function chat(messages, options = {}) {
  const { apiKey, baseUrl, model } = getConfig();
  if (!apiKey) {
    throw new Error("未配置 DASHSCOPE_API_KEY，无法调用大模型。");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || DEFAULT_TIMEOUT_MS);

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: options.model || model,
        messages,
        temperature: options.temperature ?? 0.4,
        max_tokens: options.maxTokens ?? 1600,
        // qwen3.7 等为深度思考模型，关闭思考以走快速、稳定的结构化输出（非流式）。
        enable_thinking: false,
        ...(options.json ? { response_format: { type: "json_object" } } : {})
      }),
      signal: controller.signal
    });

    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Qwen 接口返回 ${response.status}：${text.slice(0, 300)}`);
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error("Qwen 响应不是合法 JSON。");
    }

    const content = data?.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error("Qwen 响应缺少 content 字段。");
    }
    return content;
  } finally {
    clearTimeout(timeout);
  }
}

function stripJsonFence(text) {
  return String(text)
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

// 让 Qwen 严格返回 JSON 对象。失败时抛错，由调用方降级处理。
async function chatJson(systemPrompt, userPrompt, options = {}) {
  const content = await chat(
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt }
    ],
    { ...options, json: true }
  );

  const cleaned = stripJsonFence(content);
  try {
    return JSON.parse(cleaned);
  } catch (error) {
    throw new Error(`Qwen 返回的 JSON 解析失败：${error.message}`);
  }
}

// 文本向量化（DashScope embeddings），分批调用，返回与输入顺序对齐的向量数组。
async function embed(inputs, options = {}) {
  const { apiKey, baseUrl } = getConfig();
  if (!apiKey) {
    throw new Error("未配置 DASHSCOPE_API_KEY，无法生成向量。");
  }
  const model = options.model || process.env.QWEN_EMBED_MODEL || "text-embedding-v4";
  const list = Array.isArray(inputs) ? inputs : [inputs];
  const batchSize = 10; // DashScope 单次最多 10 条
  const vectors = [];

  for (let i = 0; i < list.length; i += batchSize) {
    const batch = list.slice(i, i + batchSize);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs || DEFAULT_TIMEOUT_MS);
    try {
      const response = await fetch(`${baseUrl}/embeddings`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, input: batch }),
        signal: controller.signal
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`Embedding 接口返回 ${response.status}：${text.slice(0, 200)}`);
      }
      const data = JSON.parse(text);
      const sorted = (data.data || []).slice().sort((a, b) => a.index - b.index);
      for (const item of sorted) vectors.push(item.embedding);
    } finally {
      clearTimeout(timeout);
    }
  }
  return vectors;
}

module.exports = {
  getConfig,
  isEnabled,
  chat,
  chatJson,
  embed
};
