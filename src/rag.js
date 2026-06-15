"use strict";

// 真 RAG：把上传资料切块 → DashScope 向量化 → 本地余弦检索 → 让 Qwen 基于命中片段带引用作答。

const llm = require("./llm");
const store = require("./store");

const SYSTEM = "你是严谨的资料问答助手。只能依据【参考资料】回答；资料中没有的内容必须明确说“资料中未提及”，不要编造。回答末尾用 [1][2] 形式标注引用了哪些资料片段。";

// 按段落聚合到约 size 字的块，块间留少量重叠以保留上下文。
function chunkText(text, size = 400, overlap = 80) {
  const clean = String(text || "").replace(/\r/g, "").trim();
  if (!clean) return [];
  const paras = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let buf = "";
  for (const para of paras) {
    if ((buf + "\n" + para).length > size && buf) {
      chunks.push(buf.trim());
      buf = buf.slice(Math.max(0, buf.length - overlap));
    }
    buf += (buf ? "\n" : "") + para;
    // 单段超长时再硬切。
    while (buf.length > size * 1.6) {
      chunks.push(buf.slice(0, size).trim());
      buf = buf.slice(size - overlap);
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks;
}

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

async function ingest(projectId, docName, text) {
  const chunks = chunkText(text);
  if (!chunks.length) {
    throw new Error("资料为空，无法入库。");
  }
  const embeddings = await llm.embed(chunks);
  const rows = chunks.map((content, index) => ({ docName, chunkIndex: index, content, embedding: embeddings[index] }));
  store.addRagChunks(projectId, rows);
  return { docName, chunks: chunks.length };
}

async function query(projectId, question, k = 4) {
  const text = String(question || "").trim();
  if (!text) throw new Error("请输入问题。");

  const all = store.getRagChunks(projectId);
  if (!all.length) {
    return { answer: "知识库为空，请先在上方添加资料。", sources: [] };
  }

  const [qvec] = await llm.embed([text]);
  const ranked = all
    .map((c) => ({ ...c, score: cosine(qvec, c.embedding) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);

  const context = ranked.map((c, i) => `[${i + 1}] (${c.docName}#${c.chunkIndex}) ${c.content}`).join("\n\n");
  const answer = await llm.chat(
    [
      { role: "system", content: SYSTEM },
      { role: "user", content: `参考资料：\n${context}\n\n问题：${text}\n\n请基于上述资料作答，并标注引用编号。` }
    ],
    { maxTokens: 1200, temperature: 0.2, timeoutMs: 60_000 }
  );

  const sources = ranked.map((c, i) => ({
    ref: i + 1,
    docName: c.docName,
    chunkIndex: c.chunkIndex,
    score: Math.round(c.score * 1000) / 1000,
    snippet: c.content.length > 160 ? `${c.content.slice(0, 160)}…` : c.content
  }));

  return { answer, sources };
}

module.exports = { chunkText, cosine, ingest, query };
