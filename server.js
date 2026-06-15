"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { runProjectOSAsync } = require("./src/agent");
const { tasksToCsv, resultToMarkdown, resultToJson } = require("./src/exporters");
const { buildTextMessage, buildCardMessage, resolveWebhookConfig, sendWebhook } = require("./src/feishu");
const llm = require("./src/llm");
const store = require("./src/store");
const code = require("./src/code");
const rag = require("./src/rag");
const bitable = require("./src/bitable");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const PORT = Number.parseInt(process.env.PORT || "5173", 10);

function loadEnvFile() {
  const envPath = path.join(ROOT, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const [key, ...rest] = trimmed.split("=");
    if (!process.env[key]) {
      process.env[key] = rest.join("=").trim();
    }
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(JSON.stringify(data, null, 2));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 2_000_000) {
        reject(new Error("请求内容过大。"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(new Error(`JSON 解析失败：${error.message}`));
      }
    });
    req.on("error", reject);
  });
}

function mimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml"
  }[ext] || "application/octet-stream";
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const safePath = path.normalize(requested).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": mimeType(filePath) });
    res.end(content);
  });
}

async function handleApi(req, res) {
  if (req.method === "OPTIONS") {
    sendJson(res, 204, {});
    return;
  }

  try {
    if (req.method === "GET" && req.url === "/api/health") {
      const llmConfig = llm.getConfig();
      sendJson(res, 200, {
        ok: true,
        service: "projectos-ai",
        taskStatuses: store.TASK_STATUSES,
        llm: {
          enabled: llm.isEnabled(),
          model: llm.isEnabled() ? llmConfig.model : null,
          mode: llm.isEnabled() ? "qwen-llm-agent" : "local-rule-agent"
        }
      });
      return;
    }

    if (req.method === "GET" && req.url === "/api/feishu/status") {
      sendJson(res, 200, {
        configured: Boolean(process.env.FEISHU_WEBHOOK_URL),
        hasSecret: Boolean(process.env.FEISHU_WEBHOOK_SECRET),
        mode: process.env.FEISHU_WEBHOOK_URL ? "env-webhook" : "browser-config-or-simulated"
      });
      return;
    }

    if (req.method === "POST" && req.url === "/api/code") {
      if (!llm.isEnabled()) {
        sendJson(res, 400, { error: "未配置大模型（DASHSCOPE_API_KEY），代码助手不可用。" });
        return;
      }
      const body = await readBody(req);
      const result = await code.runCodeAssist(body);
      try {
        store.logCodeRun({ projectId: body.projectId, taskId: body.taskId, mode: result.mode, language: result.language, input: body.input, output: result.output, model: result.model });
      } catch {
        // 历史记录失败不影响主流程。
      }
      sendJson(res, 200, result);
      return;
    }

    if (req.method === "GET" && req.url.startsWith("/api/code/history")) {
      const codeUrl = new URL(req.url, `http://${req.headers.host}`);
      sendJson(res, 200, { runs: store.getCodeRuns(codeUrl.searchParams.get("projectId") || "") });
      return;
    }

    // ---- 飞书多维表格双向同步 ----
    if (req.url.startsWith("/api/feishu/bitable/status")) {
      const bUrl = new URL(req.url, `http://${req.headers.host}`);
      const pid = bUrl.searchParams.get("projectId") || "";
      sendJson(res, 200, { configured: bitable.isConfigured(), binding: pid ? store.getBitableBinding(pid) : null });
      return;
    }

    if (req.method === "POST" && req.url === "/api/feishu/bitable/push") {
      const body = await readBody(req);
      if (!body.projectId) {
        sendJson(res, 400, { error: "请先保存项目后再同步。" });
        return;
      }
      const result = await bitable.pushTasks(body.projectId, body.projectTitle || "");
      sendJson(res, 200, result);
      return;
    }

    if (req.method === "POST" && req.url === "/api/feishu/bitable/pull") {
      const body = await readBody(req);
      if (!body.projectId) {
        sendJson(res, 400, { error: "请先保存项目后再同步。" });
        return;
      }
      const result = await bitable.pullStatuses(body.projectId);
      sendJson(res, 200, result);
      return;
    }

    // ---- RAG 知识库 ----
    if (req.method === "POST" && req.url === "/api/rag/ingest") {
      if (!llm.isEnabled()) {
        sendJson(res, 400, { error: "未配置大模型，RAG 不可用。" });
        return;
      }
      const body = await readBody(req);
      const result = await rag.ingest(body.projectId || "scratch", String(body.docName || "未命名资料"), body.text);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === "POST" && req.url === "/api/rag/query") {
      if (!llm.isEnabled()) {
        sendJson(res, 400, { error: "未配置大模型，RAG 不可用。" });
        return;
      }
      const body = await readBody(req);
      const result = await rag.query(body.projectId || "scratch", body.query);
      sendJson(res, 200, result);
      return;
    }

    if (req.url.startsWith("/api/rag/docs")) {
      const ragUrl = new URL(req.url, `http://${req.headers.host}`);
      const ragProject = ragUrl.searchParams.get("projectId") || "scratch";
      if (req.method === "GET") {
        sendJson(res, 200, { docs: store.listRagDocs(ragProject) });
        return;
      }
      if (req.method === "DELETE") {
        sendJson(res, 200, { cleared: store.clearRagDocs(ragProject) });
        return;
      }
    }

    if (req.method === "POST" && req.url === "/api/projects/analyze") {
      const body = await readBody(req);
      const result = await runProjectOSAsync(body);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === "POST" && req.url === "/api/export") {
      const body = await readBody(req);
      const result = body.result || (await runProjectOSAsync(body));
      const format = body.format || "markdown";
      if (format === "csv") {
        sendJson(res, 200, { filename: "projectos-tasks.csv", content: tasksToCsv(result.documents.feishuTableRows) });
      } else if (format === "json") {
        sendJson(res, 200, { filename: "projectos-result.json", content: resultToJson(result) });
      } else {
        sendJson(res, 200, { filename: "projectos-report.md", content: resultToMarkdown(result) });
      }
      return;
    }

    if (req.method === "POST" && req.url === "/api/feishu/preview") {
      const body = await readBody(req);
      const result = body.result || (await runProjectOSAsync(body));
      sendJson(res, 200, {
        textMessage: buildTextMessage(result.documents.feishuText),
        cardMessage: buildCardMessage(result),
        csv: tasksToCsv(result.documents.feishuTableRows),
        markdown: resultToMarkdown(result)
      });
      return;
    }

    if (req.method === "POST" && req.url === "/api/feishu/send") {
      const body = await readBody(req);
      const result = body.result || (await runProjectOSAsync(body));
      const config = resolveWebhookConfig(body.feishu || {});
      const payload = body.messageType === "text"
        ? buildTextMessage(result.documents.feishuText, { secret: config.secret })
        : buildCardMessage(result, { secret: config.secret });
      const sendResult = await sendWebhook(payload, config.webhookUrl);
      // 有 projectId 时记录回执日志（模拟/真实都记），供飞书页历史展示。
      if (body.projectId) {
        try {
          store.logFeishuSend(body.projectId, {
            messageType: body.messageType === "text" ? "text" : "card",
            mode: sendResult.simulated ? "simulated" : "real",
            ok: sendResult.ok !== false && !sendResult.simulated ? true : Boolean(sendResult.ok),
            status: sendResult.status ?? (sendResult.simulated ? "simulated" : ""),
            detail: sendResult.message || (sendResult.body ? JSON.stringify(sendResult.body).slice(0, 300) : "")
          });
        } catch {
          // 日志失败不影响发送主流程。
        }
      }
      sendJson(res, 200, {
        payload,
        sendResult,
        feishu: {
          configured: Boolean(config.webhookUrl),
          hasSecret: Boolean(config.secret),
          source: body.feishu && body.feishu.webhookUrl ? "browser" : process.env.FEISHU_WEBHOOK_URL ? "env" : "none"
        }
      });
      return;
    }

    // ---- 持久化：项目库、任务看板、运行历史（Phase 0.2）----
    const pathname = new URL(req.url, `http://${req.headers.host}`).pathname;
    const segments = pathname.split("/").filter(Boolean); // ["api","projects",...]

    // 保存一次分析（项目 + 运行快照 + 任务看板）
    if (req.method === "POST" && pathname === "/api/projects") {
      const body = await readBody(req);
      const result = body.result || (await runProjectOSAsync(body));
      const saved = store.persistAnalysis(result, body.projectId);
      sendJson(res, 200, saved);
      return;
    }

    // 项目列表（含进度）
    if (req.method === "GET" && pathname === "/api/projects") {
      sendJson(res, 200, { projects: store.listProjects() });
      return;
    }

    if (segments[0] === "api" && segments[1] === "projects" && segments[2]) {
      const projectId = decodeURIComponent(segments[2]);

      // 项目详情（项目 + 任务 + 进度 + 最近一次结果 + 运行历史）
      if (req.method === "GET" && segments.length === 3) {
        const project = store.getProject(projectId);
        if (!project) {
          sendJson(res, 404, { error: "项目不存在。" });
          return;
        }
        sendJson(res, 200, project);
        return;
      }

      // 删除项目
      if (req.method === "DELETE" && segments.length === 3) {
        sendJson(res, 200, { deleted: store.deleteProject(projectId) });
        return;
      }

      // 运行历史
      if (req.method === "GET" && segments[3] === "runs" && segments.length === 4) {
        sendJson(res, 200, { runs: store.getRuns(projectId) });
        return;
      }

      // 飞书发送回执历史
      if (req.method === "GET" && segments[3] === "feishu-logs" && segments.length === 4) {
        sendJson(res, 200, { logs: store.getFeishuLogs(projectId) });
        return;
      }

      // 更新单个任务状态
      if (req.method === "PATCH" && segments[3] === "tasks" && segments[4]) {
        const body = await readBody(req);
        const progress = store.updateTaskStatus(projectId, decodeURIComponent(segments[4]), body.status);
        sendJson(res, 200, { progress, tasks: store.getTasks(projectId) });
        return;
      }
    }

    sendJson(res, 404, { error: "API 不存在。" });
  } catch (error) {
    sendJson(res, 400, { error: error.message });
  }
}

loadEnvFile();
store.init();

const server = http.createServer((req, res) => {
  if (req.url.startsWith("/api/")) {
    handleApi(req, res);
  } else {
    serveStatic(req, res);
  }
});

server.listen(PORT, () => {
  console.log(`ProjectOS AI running at http://localhost:${PORT}`);
});
