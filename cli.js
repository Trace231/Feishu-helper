"use strict";

const fs = require("fs");
const path = require("path");
const { runProjectOSAsync } = require("./src/agent");
const { resultToMarkdown, resultToJson, tasksToCsv } = require("./src/exporters");

function loadEnvFile() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const [key, ...rest] = trimmed.split("=");
    if (!process.env[key]) process.env[key] = rest.join("=").trim();
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 1) {
    const item = argv[i];
    if (item.startsWith("--")) {
      const key = item.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args[key] = next;
        i += 1;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

function loadInput(args) {
  if (args.sample) {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "data", "sample-project.json"), "utf8"));
  }
  if (args.input) {
    return JSON.parse(fs.readFileSync(path.resolve(args.input), "utf8"));
  }
  return {
    title: args.title || "ProjectOS AI：学生项目全生命周期智能协同平台",
    scenario: args.scenario || "学生团队课程大作业",
    requirements: args.requirements || "需要智能体工作流、飞书协同、CLI、测试和完整文档。",
    team: args.team || "组长,前端,后端,文档",
    durationWeeks: args.weeks || 6
  };
}

function writeExport(result, format, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  if (format === "json" || format === "all") {
    fs.writeFileSync(path.join(outDir, "projectos-result.json"), resultToJson(result));
  }
  if (format === "csv" || format === "all") {
    fs.writeFileSync(path.join(outDir, "projectos-tasks.csv"), tasksToCsv(result.documents.feishuTableRows));
  }
  if (format === "markdown" || format === "md" || format === "all") {
    fs.writeFileSync(path.join(outDir, "projectos-report.md"), resultToMarkdown(result));
  }
}

async function main() {
  loadEnvFile();
  const args = parseArgs(process.argv);
  const input = loadInput(args);
  const result = await runProjectOSAsync(input, { useLLM: !args["no-llm"] });
  const format = args.format || "markdown";

  // 把运行模式打到 stderr，不污染 stdout 的导出内容。
  console.error(`[ProjectOS AI] 运行模式：${result.meta.mode}${result.meta.llm && result.meta.llm.model ? `（模型 ${result.meta.llm.model}）` : ""}`);

  if (args.export) {
    writeExport(result, format, path.resolve(args.out || "exports"));
    console.log(`已导出 ${format} 到 ${path.resolve(args.out || "exports")}`);
  } else if (format === "json") {
    console.log(resultToJson(result));
  } else if (format === "csv") {
    console.log(tasksToCsv(result.documents.feishuTableRows));
  } else {
    console.log(resultToMarkdown(result));
  }
}

main().catch((error) => {
  console.error(`运行失败：${error.message}`);
  process.exit(1);
});
