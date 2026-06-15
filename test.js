"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { runProjectOS } = require("./src/agent");
const { tasksToCsv, resultToMarkdown } = require("./src/exporters");
const { buildTextMessage, buildCardMessage, sign, validateWebhookUrl } = require("./src/feishu");

const sample = {
  title: "ProjectOS AI：学生项目全生命周期智能协同平台",
  scenario: "学生团队课程大作业",
  requirements: "需要多智能体、RAG、任务拆解、飞书协同、CLI 测试和项目文档。",
  resources: ["课程要求：需要真实场景、智能体工作流、飞书结合和测试迭代。", "团队已有前端基础，但飞书 API 不熟悉。"],
  team: "王同学,李同学,赵同学,陈同学",
  durationWeeks: 6
};

test("生成完整项目分析结果", () => {
  const result = runProjectOS(sample);
  assert.equal(result.plan.projectType, "AI 智能体应用");
  assert.ok(result.tasks.tasks.length >= 9);
  assert.ok(result.documents.report.includes("项目定位"));
});

test("空输入会提示补充信息", () => {
  assert.throws(() => runProjectOS({}), /至少输入项目主题/);
});

test("CSV 导出包含飞书表格字段", () => {
  const result = runProjectOS(sample);
  const csv = tasksToCsv(result.documents.feishuTableRows);
  assert.ok(csv.startsWith("task_id,title,owner"));
  assert.ok(csv.includes("T1"));
});

test("Markdown 导出包含任务和风险表", () => {
  const result = runProjectOS(sample);
  const markdown = resultToMarkdown(result);
  assert.ok(markdown.includes("## 任务表"));
  assert.ok(markdown.includes("## 风险表"));
});

test("飞书文本和卡片消息格式可生成", () => {
  const result = runProjectOS(sample);
  const textMessage = buildTextMessage(result.documents.feishuText);
  const cardMessage = buildCardMessage(result);
  assert.equal(textMessage.msg_type, "text");
  assert.equal(cardMessage.msg_type, "interactive");
});

test("飞书签名稳定返回 base64 字符串", () => {
  const signature = sign("1710000000", "test-secret");
  assert.match(signature, /^[A-Za-z0-9+/=]+$/);
});

test("飞书 Webhook 只接受官方机器人地址", () => {
  assert.doesNotThrow(() => validateWebhookUrl("https://open.feishu.cn/open-apis/bot/v2/hook/test"));
  assert.throws(() => validateWebhookUrl("http://example.com/hook"), /飞书官方 HTTPS/);
});
