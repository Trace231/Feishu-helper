"use strict";

let currentResult = null;
let currentProjectId = null;
let currentTasks = [];
let tasksEditable = false;
let taskStatuses = ["待开始", "待依赖完成", "进行中", "已完成", "已阻塞"];
const FEISHU_STORAGE_KEY = "projectos.feishu.config";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const sample = {
  title: "ProjectOS AI：学生项目全生命周期智能协同平台",
  scenario: "学生团队在课程大作业、科研训练或竞赛项目中，需要同时完成选题、调研、任务管理、飞书协同、测试和答辩材料。",
  requirements: "系统需要围绕真实场景构建多智能体工作流，支持项目规划、资料研究、任务拆解、进度风险识别、文档生成、飞书文档/表格/机器人协同、CLI 运行和测试迭代。",
  team: "组长,前端同学,后端同学,文档同学",
  durationWeeks: 6
};

const ROUTES = { analyze: "新建分析", projects: "项目库", kanban: "任务看板", code: "代码助手", rag: "资料问答", feishu: "飞书协同", docs: "项目文档" };
const MODE_LABELS = { generate: "代码生成", explain: "代码解释", fix: "错误修复", optimize: "代码优化", test: "测试用例生成" };

/* ---------- 工具 ---------- */
function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  window.setTimeout(() => el.classList.remove("show"), 2600);
}

function esc(text) {
  return String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function request(method, url, body) {
  const options = { method, headers: {} };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || "请求失败");
  return data;
}
const postJson = (url, body) => request("POST", url, body);

function collectInput() {
  return {
    title: $("#titleInput").value,
    scenario: $("#scenarioInput").value,
    requirements: $("#requirementsInput").value,
    resources: $("#requirementsInput").value.split(/\n+/).map((s) => s.trim()).filter(Boolean),
    team: $("#teamInput").value,
    durationWeeks: $("#weeksInput").value
  };
}

function setInput(data) {
  $("#titleInput").value = data.title || "";
  $("#scenarioInput").value = data.scenario || "";
  $("#requirementsInput").value = data.requirements || "";
  $("#teamInput").value = data.team || "";
  $("#weeksInput").value = data.durationWeeks || 6;
}

/* ---------- 配置 / 飞书凭证 ---------- */
async function loadConfig() {
  try {
    const data = await request("GET", "/api/health");
    if (data.llm) {
      const label = data.llm.enabled ? data.llm.model : "规则引擎";
      $("#modelBadge").textContent = label;
      $("#codeModel").textContent = label;
    }
    if (Array.isArray(data.taskStatuses) && data.taskStatuses.length) taskStatuses = data.taskStatuses;
  } catch {
    // 保留默认。
  }
}

function collectFeishuConfig() {
  return { webhookUrl: $("#webhookInput").value.trim(), secret: $("#secretInput").value.trim() };
}

function maskWebhook(url) {
  return url ? `已配置 ...${url.slice(-8)}` : "未配置";
}

function updateFeishuStatus() {
  const config = collectFeishuConfig();
  const status = $("#feishuStatus");
  status.textContent = maskWebhook(config.webhookUrl);
  status.style.color = config.webhookUrl ? "var(--green)" : "var(--amber)";
  status.style.background = config.webhookUrl ? "var(--green-soft)" : "var(--amber-soft)";
}

function loadFeishuConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(FEISHU_STORAGE_KEY) || "{}");
    if (saved.webhookUrl) $("#webhookInput").value = saved.webhookUrl;
    if (saved.secret) $("#secretInput").value = saved.secret;
  } catch {
    localStorage.removeItem(FEISHU_STORAGE_KEY);
  }
  updateFeishuStatus();
}

function saveFeishuConfig() {
  localStorage.setItem(FEISHU_STORAGE_KEY, JSON.stringify(collectFeishuConfig()));
  updateFeishuStatus();
  toast("飞书配置已保存到本机浏览器");
}

/* ---------- 结果渲染 ---------- */
function renderList(target, items) {
  const el = $(target);
  el.innerHTML = "";
  for (const item of items) {
    const li = document.createElement("li");
    li.textContent = item;
    el.appendChild(li);
  }
}

function renderResult(result) {
  currentResult = result;
  $("#healthStatus").textContent = result.risks.health;
  $("#healthStatus").style.color = result.risks.health === "可控" ? "var(--green)" : "var(--amber)";
  if (result.meta && result.meta.llm) $("#modelBadge").textContent = result.meta.llm.model || "规则引擎";
  $("#planSummary").textContent = `${result.plan.projectType}，${result.plan.modules.join(" / ")}`;
  $("#researchSummary").textContent = `${result.research.sourceCount} 条资料，策略：${result.research.answerStrategy}`;
  $("#taskSummary").textContent = `${result.tasks.tasks.length} 个任务，${Object.keys(result.tasks.workload).length} 名成员参与`;
  $("#riskSummary").textContent = `${result.risks.risks.length} 个风险，评分 ${result.risks.score}`;
  $("#riskScore").textContent = result.risks.score;
  renderList("#goalsList", [...result.plan.goals, ...result.plan.boundaries]);
  renderList("#milestoneList", result.plan.milestones.map((m) => `第 ${m.week} 周：${m.name} - ${m.acceptance}`));

  const riskList = $("#riskList");
  riskList.innerHTML = "";
  const risks = result.risks.risks.length ? result.risks.risks : [{ level: "低", type: "暂无明显风险", mitigation: "持续测试与复盘。" }];
  for (const risk of risks) {
    const item = document.createElement("article");
    item.className = `risk-item ${risk.level === "高" ? "high" : risk.level === "低" ? "low" : ""}`;
    item.innerHTML = `<strong>${esc(risk.level)} · ${esc(risk.type)}</strong><p>${esc(risk.mitigation)}</p>`;
    riskList.appendChild(item);
  }

  $("#docPreview").textContent = result.documents.report;
}

function statusClass(status) {
  if (status === "已完成") return "done";
  if (status === "进行中") return "active";
  if (status === "已阻塞") return "blocked";
  return "";
}

function setTasks(tasks, editable) {
  currentTasks = tasks || [];
  tasksEditable = Boolean(editable);
  renderTasks(currentTasks, tasksEditable);
  renderKanban(currentTasks, tasksEditable);
  refreshCodeTaskOptions();
}

function refreshCodeTaskOptions() {
  const sel = $("#codeTask");
  const prev = sel.value;
  sel.innerHTML = '<option value="">（不关联）</option>';
  for (const t of currentTasks) {
    const opt = document.createElement("option");
    opt.value = t.id;
    opt.textContent = `${t.id} · ${t.title.slice(0, 20)}`;
    sel.appendChild(opt);
  }
  sel.value = prev;
}

function renderTasks(tasks, editable) {
  const tbody = $("#taskTable");
  tbody.innerHTML = "";
  for (const task of tasks) {
    const tr = document.createElement("tr");
    for (const field of ["id", "title", "owner", "deadline", "priority"]) {
      const td = document.createElement("td");
      td.textContent = task[field];
      tr.appendChild(td);
    }
    const statusTd = document.createElement("td");
    if (editable && currentProjectId) {
      statusTd.appendChild(buildStatusSelect(task));
    } else {
      statusTd.textContent = task.status;
    }
    tr.appendChild(statusTd);
    tbody.appendChild(tr);
  }
}

function buildStatusSelect(task) {
  const select = document.createElement("select");
  select.className = `status-select ${statusClass(task.status)}`;
  const options = taskStatuses.includes(task.status) ? taskStatuses : [task.status, ...taskStatuses];
  for (const status of options) {
    const opt = document.createElement("option");
    opt.value = status;
    opt.textContent = status;
    if (status === task.status) opt.selected = true;
    select.appendChild(opt);
  }
  select.addEventListener("change", () => changeTaskStatus(task.id, select.value));
  return select;
}

function renderKanban(tasks, editable) {
  const board = $("#kanbanBoard");
  board.innerHTML = "";
  if (!tasks || !tasks.length) {
    board.innerHTML = '<p class="empty">暂无任务。请到「新建分析」运行并保存项目。</p>';
    return;
  }
  for (const status of taskStatuses) {
    const items = tasks.filter((t) => t.status === status);
    const col = document.createElement("div");
    col.className = "kanban-col";
    col.dataset.status = status;
    col.innerHTML = `<div class="kanban-col-head ${statusClass(status)}">${status}<span>${items.length}</span></div>`;
    const body = document.createElement("div");
    body.className = "kanban-col-body";
    for (const task of items) {
      const card = document.createElement("div");
      card.className = `kanban-card ${statusClass(task.status)}`;
      card.draggable = editable && Boolean(currentProjectId);
      card.dataset.taskId = task.id;
      card.innerHTML = `<div class="kc-id">${esc(task.id)} · ${esc(task.priority)}</div><div class="kc-title">${esc(task.title)}</div><div class="kc-owner">${esc(task.owner)} · ${esc(task.deadline)}</div>`;
      if (card.draggable) {
        card.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", task.id); card.classList.add("dragging"); });
        card.addEventListener("dragend", () => card.classList.remove("dragging"));
      }
      body.appendChild(card);
    }
    if (editable && currentProjectId) {
      col.addEventListener("dragover", (e) => { e.preventDefault(); col.classList.add("drop"); });
      col.addEventListener("dragleave", () => col.classList.remove("drop"));
      col.addEventListener("drop", (e) => {
        e.preventDefault();
        col.classList.remove("drop");
        const id = e.dataTransfer.getData("text/plain");
        if (id) changeTaskStatus(id, status);
      });
    }
    col.appendChild(body);
    board.appendChild(col);
  }
}

/* ---------- 进度 / 当前项目 ---------- */
function updateProgress(progress) {
  const wrap = $("#progressWrap");
  const badge = $("#progressBadge");
  const kp = $("#kanbanProgress");
  if (!progress) {
    wrap.hidden = true;
    badge.hidden = true;
    kp.hidden = true;
    return;
  }
  wrap.hidden = false;
  $("#progressFill").style.width = `${progress.percent}%`;
  $("#progressText").textContent = `${progress.percent}%`;
  $("#progressNote").textContent = `已完成 ${progress.done} / ${progress.total} · 进行中 ${progress.inProgress}`;
  badge.hidden = false;
  badge.textContent = `进度 ${progress.percent}%`;
  badge.style.color = progress.percent === 100 ? "var(--green)" : "var(--accent-ink)";
  kp.hidden = false;
  kp.textContent = `${progress.percent}%`;
}

function markUnsaved() {
  $("#progressWrap").hidden = true;
  const badge = $("#progressBadge");
  badge.hidden = false;
  badge.textContent = "未保存";
  badge.style.color = "var(--amber)";
  $("#kanbanProgress").hidden = true;
}

function setCurrentProject(name) {
  $("#sidebarProject").textContent = name || "未载入项目";
  $("#kanbanProject").textContent = name ? `· ${name}` : "";
}

async function changeTaskStatus(taskId, status) {
  if (!currentProjectId) {
    toast("请先保存项目再修改任务状态");
    return;
  }
  try {
    const data = await request("PATCH", `/api/projects/${encodeURIComponent(currentProjectId)}/tasks/${encodeURIComponent(taskId)}`, { status });
    setTasks(data.tasks, true);
    updateProgress(data.progress);
    toast(`已更新 ${taskId} → ${status}`);
  } catch (error) {
    toast(error.message);
  }
}

/* ---------- 项目库 ---------- */
async function loadProjectList() {
  try {
    const data = await request("GET", "/api/projects");
    renderProjectsGrid(data.projects);
  } catch {
    // 静默。
  }
}

function renderProjectsGrid(projects) {
  const grid = $("#projectsGrid");
  if (!projects.length) {
    grid.innerHTML = '<p class="empty">还没有保存的项目。去「新建分析」运行并点「保存项目」。</p>';
    return;
  }
  grid.innerHTML = "";
  for (const p of projects) {
    const card = document.createElement("div");
    card.className = `project-card${p.id === currentProjectId ? " current" : ""}`;
    card.innerHTML = `
      <div class="pc-title">${esc(p.title)}</div>
      <div class="pc-meta">${p.team.length} 人 · ${p.durationWeeks || "-"} 周 · ${(p.updatedAt || "").slice(0, 10)}</div>
      <div class="progress-track"><div class="progress-fill" style="width:${p.progress.percent}%"></div></div>
      <div class="pc-foot">
        <span>${p.progress.percent}% · ${p.progress.done}/${p.progress.total}</span>
        <span class="pc-actions">
          <button class="ghost sm" data-load="${p.id}">载入</button>
          <button class="ghost sm" data-del="${p.id}">删除</button>
        </span>
      </div>`;
    grid.appendChild(card);
  }
  grid.querySelectorAll("[data-load]").forEach((b) => b.addEventListener("click", () => { loadProject(b.dataset.load); location.hash = "#/analyze"; }));
  grid.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => deleteProject(b.dataset.del)));
}

async function loadProject(id) {
  try {
    const detail = await request("GET", `/api/projects/${encodeURIComponent(id)}`);
    currentProjectId = detail.id;
    setInput({ title: detail.title, scenario: detail.scenario, requirements: detail.requirements, team: detail.team.join(","), durationWeeks: detail.durationWeeks });
    if (detail.latestResult) renderResult(detail.latestResult);
    setTasks(detail.tasks, true);
    updateProgress(detail.progress);
    setCurrentProject(detail.title);
    await loadFeishuLogs();
    toast(`已载入项目：${detail.title}`);
  } catch (error) {
    toast(error.message);
  }
}

async function saveProject() {
  if (!currentResult) {
    toast("请先运行智能体");
    return;
  }
  try {
    const data = await request("POST", "/api/projects", { result: currentResult, projectId: currentProjectId });
    currentProjectId = data.projectId;
    await loadProject(currentProjectId);
    toast("项目已保存");
  } catch (error) {
    toast(error.message);
  }
}

async function deleteProject(id) {
  if (!window.confirm("确认删除该项目及其历史与任务？")) return;
  try {
    await request("DELETE", `/api/projects/${encodeURIComponent(id)}`);
    if (id === currentProjectId) {
      currentProjectId = null;
      updateProgress(null);
      setCurrentProject(null);
      setTasks(currentResult ? currentResult.tasks.tasks : [], false);
    }
    await loadProjectList();
    toast("项目已删除");
  } catch (error) {
    toast(error.message);
  }
}

/* ---------- 分析 ---------- */
async function analyze() {
  const btn = $("#analyzeBtn");
  btn.disabled = true;
  btn.textContent = "运行中…";
  try {
    const result = await postJson("/api/projects/analyze", collectInput());
    renderResult(result);
    setTasks(result.tasks.tasks, false);
    markUnsaved();
    setCurrentProject(`${$("#titleInput").value}（未保存）`);
    toast("分析完成，点「保存项目」可入库并跟踪进度");
  } catch (error) {
    toast(error.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "运行智能体";
  }
}

async function exportFile(format) {
  if (!currentResult) {
    toast("请先运行智能体");
    return;
  }
  const data = await postJson("/api/export", { result: currentResult, format });
  const blob = new Blob([data.content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = data.filename;
  link.click();
  URL.revokeObjectURL(url);
}

/* ---------- 飞书 ---------- */
function mdToHtml(text) {
  return esc(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>");
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = "";
  let quoted = false;
  const s = String(text || "");
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cur += '"'; i += 1; } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cur); cur = ""; }
    else if (ch === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
    else if (ch !== "\r") cur += ch;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

function renderFeishuPreview(data) {
  $("#feishuText").textContent = (data.textMessage && data.textMessage.content && data.textMessage.content.text) || "—";

  const card = data.cardMessage && data.cardMessage.card;
  const el = $("#feishuCard");
  if (card) {
    const tmpl = card.header && card.header.template;
    const title = (card.header && card.header.title && card.header.title.content) || "通知";
    const body = (card.elements || []).map((e) => (e.tag === "hr" ? "<hr>" : `<div class="fc-line">${mdToHtml((e.text && e.text.content) || "")}</div>`)).join("");
    el.className = `feishu-card ${tmpl === "green" ? "ok" : "warn"}`;
    el.innerHTML = `<div class="fc-header">${esc(title)}</div><div class="fc-body">${body}</div>`;
  } else {
    el.className = "feishu-card-empty";
    el.textContent = "—";
  }

  const rows = parseCsv(data.csv);
  const tableEl = $("#feishuTable");
  if (rows.length) {
    const head = rows[0];
    const bodyRows = rows.slice(1);
    tableEl.innerHTML = `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${bodyRows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  } else {
    tableEl.innerHTML = "";
  }
}

async function generateFeishuPreview() {
  if (!currentResult) {
    toast("请先在「新建分析」运行智能体");
    return;
  }
  try {
    const data = await postJson("/api/feishu/preview", { result: currentResult });
    renderFeishuPreview(data);
    toast("已生成飞书预览");
  } catch (error) {
    toast(error.message);
  }
}

function logRow(l) {
  const type = l.messageType === "text" ? "文本" : "卡片";
  const mode = l.mode === "real" ? "真实" : "模拟";
  const state = l.mode === "real" ? (l.ok ? "成功" : "失败") : "已模拟";
  const cls = l.mode === "real" ? (l.ok ? "ok" : "err") : "sim";
  return `<div class="log-item ${cls}"><span class="log-time">${esc(l.createdAt || "")}</span><span class="log-tag">${type} / ${mode}</span><span class="log-state">${state}</span><span class="log-detail">${esc(l.detail || l.status || "")}</span></div>`;
}

function renderFeishuLogs(logs) {
  const el = $("#feishuLog");
  el.innerHTML = logs && logs.length ? logs.map(logRow).join("") : '<p class="hint">暂无发送记录。</p>';
}

async function loadFeishuLogs() {
  if (!currentProjectId) return;
  try {
    const data = await request("GET", `/api/projects/${encodeURIComponent(currentProjectId)}/feishu-logs`);
    renderFeishuLogs(data.logs);
  } catch {
    // 静默。
  }
}

async function sendFeishu(messageType) {
  if (!currentResult) {
    toast("请先运行智能体");
    return;
  }
  try {
    const data = await postJson("/api/feishu/send", {
      result: currentResult,
      feishu: collectFeishuConfig(),
      messageType,
      projectId: currentProjectId || undefined
    });
    toast(data.sendResult.simulated ? "未配置 Webhook，已模拟发送" : "已请求飞书机器人发送");
    if (currentProjectId) {
      await loadFeishuLogs();
    } else {
      const el = $("#feishuLog");
      if (el.querySelector(".hint")) el.innerHTML = "";
      el.insertAdjacentHTML("afterbegin", logRow({
        createdAt: new Date().toLocaleString(),
        messageType: messageType === "text" ? "text" : "card",
        mode: data.sendResult.simulated ? "simulated" : "real",
        ok: !data.sendResult.simulated,
        detail: data.sendResult.message || ""
      }));
    }
  } catch (error) {
    toast(error.message);
  }
}

/* ---------- 代码助手 ---------- */
async function runCode() {
  const mode = $("#codeMode").value;
  const language = $("#codeLang").value.trim() || "JavaScript";
  const input = $("#codeInput").value.trim();
  const taskId = $("#codeTask").value || undefined;
  if (!input) {
    toast("请输入需求或代码");
    return;
  }
  const btn = $("#codeRunBtn");
  btn.disabled = true;
  btn.textContent = "生成中…";
  $("#codeOutput").textContent = "正在生成…";
  try {
    const data = await postJson("/api/code", { mode, language, input, projectId: currentProjectId || undefined, taskId });
    $("#codeOutput").textContent = data.output;
    loadCodeHistory();
    toast("代码已生成");
  } catch (error) {
    $("#codeOutput").textContent = `出错：${error.message}`;
    toast(error.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "生成";
  }
}

async function copyCode() {
  const text = $("#codeOutput").textContent;
  try {
    await navigator.clipboard.writeText(text);
    toast("已复制到剪贴板");
  } catch {
    toast("复制失败，请手动选择");
  }
}

let codeHistoryCache = [];
async function loadCodeHistory() {
  try {
    const data = await request("GET", `/api/code/history?projectId=${encodeURIComponent(currentProjectId || "")}`);
    codeHistoryCache = data.runs || [];
    renderCodeHistory(codeHistoryCache);
  } catch {
    // 静默。
  }
}

function renderCodeHistory(runs) {
  const el = $("#codeHistory");
  if (!runs.length) {
    el.innerHTML = '<p class="hint">暂无历史记录。</p>';
    return;
  }
  el.innerHTML = "";
  runs.forEach((r, i) => {
    const item = document.createElement("div");
    item.className = "history-item";
    const preview = (r.input || "").replace(/\n/g, " ").slice(0, 44);
    const taskTag = r.taskId ? `<span class="hi-task">${esc(r.taskId)}</span>` : "";
    item.innerHTML = `${taskTag}<span class="hi-tag">${MODE_LABELS[r.mode] || r.mode} · ${esc(r.language)}</span><span class="hi-preview">${esc(preview)}</span><span class="hi-time">${esc((r.createdAt || "").slice(0, 19).replace("T", " "))}</span>`;
    item.addEventListener("click", () => {
      $("#codeMode").value = r.mode;
      $("#codeLang").value = r.language;
      $("#codeInput").value = r.input;
      if (r.taskId) $("#codeTask").value = r.taskId;
      $("#codeOutput").textContent = r.output;
      toast("已载入历史记录");
    });
    el.appendChild(item);
  });
}

/* ---------- 资料问答 (RAG) ---------- */
function ragProjectId() {
  return currentProjectId || "scratch";
}

async function loadRagDocs() {
  try {
    const data = await request("GET", `/api/rag/docs?projectId=${encodeURIComponent(ragProjectId())}`);
    const el = $("#ragDocs");
    el.innerHTML = data.docs.length
      ? data.docs.map((d) => `<div class="rag-doc"><span>${esc(d.docName)}</span><span class="hint">${d.chunks} 块</span></div>`).join("")
      : '<p class="hint">知识库为空。</p>';
  } catch {
    // 静默。
  }
}

async function ragIngest() {
  const docName = $("#ragDocName").value.trim() || "未命名资料";
  const text = $("#ragText").value.trim();
  if (!text) {
    toast("请粘贴资料内容");
    return;
  }
  const btn = $("#ragIngestBtn");
  btn.disabled = true;
  btn.textContent = "入库中…";
  try {
    const data = await postJson("/api/rag/ingest", { projectId: ragProjectId(), docName, text });
    toast(`已入库「${data.docName}」，切分 ${data.chunks} 块`);
    $("#ragText").value = "";
    $("#ragDocName").value = "";
    await loadRagDocs();
  } catch (error) {
    toast(error.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "添加到知识库";
  }
}

async function ragClear() {
  if (!window.confirm("确认清空当前知识库？")) return;
  try {
    await request("DELETE", `/api/rag/docs?projectId=${encodeURIComponent(ragProjectId())}`);
    await loadRagDocs();
    toast("知识库已清空");
  } catch (error) {
    toast(error.message);
  }
}

async function ragAsk() {
  const query = $("#ragQuery").value.trim();
  if (!query) {
    toast("请输入问题");
    return;
  }
  const btn = $("#ragAskBtn");
  btn.disabled = true;
  btn.textContent = "检索中…";
  $("#ragAnswer").textContent = "正在检索资料并作答…";
  $("#ragSources").innerHTML = "";
  try {
    const data = await postJson("/api/rag/query", { projectId: ragProjectId(), query });
    $("#ragAnswer").textContent = data.answer;
    $("#ragSources").innerHTML = data.sources.length
      ? data.sources.map((s) => `<div class="rag-source"><span class="rs-ref">[${s.ref}]</span><span class="rs-doc">${esc(s.docName)}#${s.chunkIndex} · 相似度 ${s.score}</span><p>${esc(s.snippet)}</p></div>`).join("")
      : '<p class="hint">无命中来源。</p>';
  } catch (error) {
    $("#ragAnswer").textContent = `出错：${error.message}`;
    toast(error.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "提问";
  }
}

function bindRagFile() {
  $("#ragFileBtn").addEventListener("click", () => $("#ragFile").click());
  $("#ragFile").addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      $("#ragText").value = reader.result;
      if (!$("#ragDocName").value.trim()) $("#ragDocName").value = file.name;
      toast(`已读取 ${file.name}`);
    };
    reader.readAsText(file);
  });
}

/* ---------- 飞书多维表格双向同步 ---------- */
async function loadBitableStatus() {
  try {
    const data = await request("GET", `/api/feishu/bitable/status?projectId=${encodeURIComponent(currentProjectId || "")}`);
    const el = $("#bitableStatus");
    if (!data.configured) {
      el.textContent = "未配置凭证";
      el.style.color = "var(--amber)";
      el.style.background = "var(--amber-soft)";
    } else if (data.binding) {
      el.textContent = "已绑定表格";
      el.style.color = "var(--green)";
      el.style.background = "var(--green-soft)";
    } else {
      el.textContent = "已配置·未创建";
      el.style.color = "var(--accent-ink)";
      el.style.background = "var(--accent-soft)";
    }
  } catch {
    // 静默。
  }
}

function bitableLink(url) {
  return url ? `<a href="${url}" target="_blank" rel="noopener">${esc(url)}</a>` : "";
}

async function bitablePush() {
  if (!currentProjectId) {
    toast("请先在「新建分析」保存项目");
    return;
  }
  const btn = $("#bitablePushBtn");
  btn.disabled = true;
  btn.textContent = "推送中…";
  $("#bitableResult").innerHTML = '<p class="hint">正在创建/更新飞书表格…</p>';
  try {
    const data = await postJson("/api/feishu/bitable/push", { projectId: currentProjectId, projectTitle: $("#titleInput").value });
    $("#bitableResult").innerHTML = `<p>已推送：新建 ${data.created}、更新 ${data.updated}，共 ${data.total} 条。</p><p>表格：${bitableLink(data.url)}</p>`;
    toast("已推送到飞书多维表格");
    loadBitableStatus();
  } catch (error) {
    $("#bitableResult").innerHTML = `<p class="bitable-err">出错：${esc(error.message)}</p>`;
    toast(error.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "推送到多维表格";
  }
}

async function bitablePull() {
  if (!currentProjectId) {
    toast("请先在「新建分析」保存项目");
    return;
  }
  const btn = $("#bitablePullBtn");
  btn.disabled = true;
  btn.textContent = "拉取中…";
  try {
    const data = await postJson("/api/feishu/bitable/pull", { projectId: currentProjectId });
    if (data.changed.length) {
      $("#bitableResult").innerHTML = `<p>已从表格同步 ${data.changed.length} 项状态：</p>` +
        data.changed.map((c) => `<p class="bitable-change">${esc(c.taskId)}：${esc(c.from)} → ${esc(c.to)}</p>`).join("");
      // 同步回本地后刷新任务/进度。
      await loadProject(currentProjectId);
    } else {
      $("#bitableResult").innerHTML = '<p class="hint">表格状态与本地一致，无变更。</p>';
    }
    toast(`拉取完成，变更 ${data.changed.length} 项`);
  } catch (error) {
    $("#bitableResult").innerHTML = `<p class="bitable-err">出错：${esc(error.message)}</p>`;
    toast(error.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "拉取状态";
  }
}

/* ---------- 路由 ---------- */
function router() {
  let route = (location.hash || "#/analyze").replace(/^#\//, "");
  if (!ROUTES[route]) route = "analyze";
  $$(".page").forEach((p) => p.classList.toggle("active", p.dataset.page === route));
  $$(".nav-item").forEach((a) => a.classList.toggle("active", a.dataset.route === route));
  $("#pageTitle").textContent = ROUTES[route];
  if (route === "projects") loadProjectList();
  if (route === "kanban") renderKanban(currentTasks, tasksEditable);
  if (route === "code") loadCodeHistory();
  if (route === "rag") loadRagDocs();
  if (route === "feishu") { loadFeishuLogs(); loadBitableStatus(); }
}

/* ---------- 事件绑定 + 初始化 ---------- */
$("#loadSampleBtn").addEventListener("click", () => { setInput(sample); toast("已填入样例项目"); });
$("#analyzeBtn").addEventListener("click", analyze);
$("#saveProjectBtn").addEventListener("click", saveProject);
$("#refreshProjectsBtn").addEventListener("click", loadProjectList);
$("#codeRunBtn").addEventListener("click", runCode);
$("#codeCopyBtn").addEventListener("click", copyCode);
$("#codeHistoryRefreshBtn").addEventListener("click", loadCodeHistory);
$("#ragIngestBtn").addEventListener("click", ragIngest);
$("#ragClearBtn").addEventListener("click", ragClear);
$("#ragAskBtn").addEventListener("click", ragAsk);
bindRagFile();
$("#saveFeishuBtn").addEventListener("click", saveFeishuConfig);
$("#feishuPreviewBtn").addEventListener("click", generateFeishuPreview);
$("#sendFeishuBtn").addEventListener("click", () => sendFeishu("card"));
$("#sendFeishuTextBtn").addEventListener("click", () => sendFeishu("text"));
$("#bitablePushBtn").addEventListener("click", bitablePush);
$("#bitablePullBtn").addEventListener("click", bitablePull);
$("#webhookInput").addEventListener("input", updateFeishuStatus);
$("#secretInput").addEventListener("input", updateFeishuStatus);
$$("[data-export]").forEach((b) => b.addEventListener("click", () => exportFile(b.dataset.export)));
window.addEventListener("hashchange", router);

async function init() {
  loadFeishuConfig();
  await loadConfig();
  router();
  await analyze();
}

init();
