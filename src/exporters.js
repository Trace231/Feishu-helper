"use strict";

function escapeCsv(value) {
  const text = String(value ?? "");
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function tasksToCsv(rows) {
  const headers = ["task_id", "title", "owner", "deadline", "priority", "status"];
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((header) => escapeCsv(row[header])).join(","));
  }
  return lines.join("\n");
}

function resultToMarkdown(result) {
  const { input, plan, research, tasks, risks, documents } = result;
  const taskLines = tasks.tasks
    .map((task) => `| ${task.id} | ${task.title} | ${task.owner} | ${task.deadline} | ${task.priority} | ${task.status} |`)
    .join("\n");
  const riskLines = risks.risks
    .map((risk) => `| ${risk.level} | ${risk.type} | ${risk.description} | ${risk.mitigation} |`)
    .join("\n");

  return `# ${input.title}\n\n## 项目规划\n\n- 项目类型：${plan.projectType}\n- 关键词：${plan.keywords.join("、") || "待补充"}\n- 健康状态：${risks.health}\n\n## 目标边界\n\n${plan.goals.map((item) => `- ${item}`).join("\n")}\n\n${plan.boundaries.map((item) => `- ${item}`).join("\n")}\n\n## 资料研究\n\n${research.sourceSummaries.map((item) => `- ${item.id} ${item.title}：${item.summary}`).join("\n")}\n\n## 任务表\n\n| ID | 任务 | 负责人 | 截止时间 | 优先级 | 状态 |\n| --- | --- | --- | --- | --- | --- |\n${taskLines}\n\n## 风险表\n\n| 等级 | 类型 | 描述 | 应对 |\n| --- | --- | --- | --- |\n${riskLines || "| 低 | 暂无 | 暂无明显风险 | 持续测试与复盘 |"}\n\n## 周报草稿\n\n${documents.weekly}\n\n## 答辩提纲\n\n${documents.defenseOutline.map((item) => `- ${item}`).join("\n")}\n`;
}

function resultToJson(result) {
  return JSON.stringify(result, null, 2);
}

module.exports = {
  tasksToCsv,
  resultToMarkdown,
  resultToJson
};
