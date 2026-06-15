"use strict";

// 持久化层：用 Node 内置的 node:sqlite（零第三方依赖）保存项目、运行历史与任务看板。
// 让“进度跟踪 / 全生命周期”真正有状态：能存项目、记历史、改任务状态、算进度。

// 过滤 node:sqlite 的 ExperimentalWarning，保持启动日志干净。
const originalEmit = process.emit;
process.emit = function filteredEmit(name, data, ...rest) {
  if (name === "warning" && data && data.name === "ExperimentalWarning" && /SQLite/i.test(data.message || "")) {
    return false;
  }
  return originalEmit.call(this, name, data, ...rest);
};

const { DatabaseSync } = require("node:sqlite");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");

const TASK_STATUSES = ["待开始", "待依赖完成", "进行中", "已完成", "已阻塞"];
const DONE_STATUS = "已完成";

let db = null;

function init(dbPath) {
  const file = dbPath || path.join(__dirname, "..", "data", "projectos.db");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      scenario TEXT,
      requirements TEXT,
      team TEXT,
      duration_weeks INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL,
      mode TEXT,
      model TEXT,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tasks (
      project_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      ordinal INTEGER DEFAULT 0,
      title TEXT,
      module TEXT,
      owner TEXT,
      deadline TEXT,
      priority TEXT,
      dependencies TEXT,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_id, task_id)
    );
    CREATE TABLE IF NOT EXISTS feishu_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL,
      message_type TEXT,
      mode TEXT,
      ok INTEGER,
      status TEXT,
      detail TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS code_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT,
      task_id TEXT,
      mode TEXT,
      language TEXT,
      input TEXT,
      output TEXT,
      model TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bitable_bindings (
      project_id TEXT PRIMARY KEY,
      app_token TEXT NOT NULL,
      table_id TEXT NOT NULL,
      url TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bitable_records (
      project_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      record_id TEXT NOT NULL,
      PRIMARY KEY (project_id, task_id)
    );
    CREATE TABLE IF NOT EXISTS rag_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL,
      doc_name TEXT NOT NULL,
      chunk_index INTEGER,
      content TEXT NOT NULL,
      embedding TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  // 老库迁移：补上 ordinal 列（按数字顺序排序，避免 T10 排到 T2 前面）。
  const hasOrdinal = db.prepare("PRAGMA table_info(tasks)").all().some((c) => c.name === "ordinal");
  if (!hasOrdinal) {
    db.exec("ALTER TABLE tasks ADD COLUMN ordinal INTEGER DEFAULT 0");
  }
  // 老库迁移：代码助手运行补上 task_id（关联任务）。
  const hasTaskId = db.prepare("PRAGMA table_info(code_runs)").all().some((c) => c.name === "task_id");
  if (!hasTaskId) {
    db.exec("ALTER TABLE code_runs ADD COLUMN task_id TEXT");
  }
  return db;
}

function nowIso() {
  return new Date().toISOString();
}

function ensureDb() {
  if (!db) throw new Error("数据库未初始化，请先调用 store.init()。");
}

// 创建或更新项目，返回项目 id。
function saveProject(result, projectId) {
  ensureDb();
  const input = result.input;
  const team = JSON.stringify(input.team || []);
  const ts = nowIso();

  let id = projectId;
  if (id && db.prepare("SELECT id FROM projects WHERE id = ?").get(id)) {
    db.prepare(
      `UPDATE projects SET title=?, scenario=?, requirements=?, team=?, duration_weeks=?, updated_at=? WHERE id=?`
    ).run(input.title, input.scenario || "", input.requirements || "", team, input.durationWeeks || null, ts, id);
  } else {
    id = id || crypto.randomUUID();
    db.prepare(
      `INSERT INTO projects (id, title, scenario, requirements, team, duration_weeks, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, input.title, input.scenario || "", input.requirements || "", team, input.durationWeeks || null, ts, ts);
  }
  return id;
}

function saveRun(projectId, result) {
  ensureDb();
  const meta = result.meta || {};
  const info = db
    .prepare(`INSERT INTO runs (project_id, mode, model, result_json, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(projectId, meta.mode || "", (meta.llm && meta.llm.model) || "", JSON.stringify(result), nowIso());
  return Number(info.lastInsertRowid);
}

// 写入/合并任务看板：已存在的 task_id 保留其状态，新任务用其默认状态。
function upsertTasks(projectId, result) {
  ensureDb();
  const tasks = (result.tasks && result.tasks.tasks) || [];
  const existing = new Map(
    db.prepare("SELECT task_id, status FROM tasks WHERE project_id = ?").all(projectId).map((r) => [r.task_id, r.status])
  );
  const ts = nowIso();
  const upsert = db.prepare(
    `INSERT INTO tasks (project_id, task_id, ordinal, title, module, owner, deadline, priority, dependencies, status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, task_id) DO UPDATE SET
       ordinal=excluded.ordinal, title=excluded.title, module=excluded.module, owner=excluded.owner,
       deadline=excluded.deadline, priority=excluded.priority,
       dependencies=excluded.dependencies, updated_at=excluded.updated_at`
  );
  tasks.forEach((t, index) => {
    const status = existing.has(t.id) ? existing.get(t.id) : t.status || "待开始";
    upsert.run(
      projectId,
      t.id,
      index,
      t.title || "",
      t.module || "",
      t.owner || "",
      t.deadline || "",
      t.priority || "",
      JSON.stringify(t.dependencies || []),
      status,
      ts
    );
  });
  // 清理本次结果中已不存在的旧任务。
  const keep = new Set(tasks.map((t) => t.id));
  for (const row of db.prepare("SELECT task_id FROM tasks WHERE project_id = ?").all(projectId)) {
    if (!keep.has(row.task_id)) {
      db.prepare("DELETE FROM tasks WHERE project_id = ? AND task_id = ?").run(projectId, row.task_id);
    }
  }
}

// 保存一次完整分析（项目 + 运行快照 + 任务看板），返回 {projectId, runId, progress}。
function persistAnalysis(result, projectId) {
  const id = saveProject(result, projectId);
  const runId = saveRun(id, result);
  upsertTasks(id, result);
  return { projectId: id, runId, progress: computeProgress(id) };
}

function computeProgress(projectId) {
  ensureDb();
  const rows = db.prepare("SELECT status FROM tasks WHERE project_id = ?").all(projectId);
  const total = rows.length;
  const done = rows.filter((r) => r.status === DONE_STATUS).length;
  const inProgress = rows.filter((r) => r.status === "进行中").length;
  return { total, done, inProgress, percent: total ? Math.round((done / total) * 100) : 0 };
}

function listProjects() {
  ensureDb();
  return db
    .prepare("SELECT * FROM projects ORDER BY updated_at DESC")
    .all()
    .map((p) => ({
      id: p.id,
      title: p.title,
      scenario: p.scenario,
      durationWeeks: p.duration_weeks,
      team: safeParse(p.team, []),
      updatedAt: p.updated_at,
      progress: computeProgress(p.id)
    }));
}

function getTasks(projectId) {
  ensureDb();
  return db
    .prepare("SELECT * FROM tasks WHERE project_id = ? ORDER BY ordinal, task_id")
    .all(projectId)
    .map((t) => ({
      id: t.task_id,
      title: t.title,
      module: t.module,
      owner: t.owner,
      deadline: t.deadline,
      priority: t.priority,
      dependencies: safeParse(t.dependencies, []),
      status: t.status
    }));
}

function getProject(projectId) {
  ensureDb();
  const p = db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId);
  if (!p) return null;
  const latestRun = db
    .prepare("SELECT * FROM runs WHERE project_id = ? ORDER BY id DESC LIMIT 1")
    .get(projectId);
  return {
    id: p.id,
    title: p.title,
    scenario: p.scenario,
    requirements: p.requirements,
    team: safeParse(p.team, []),
    durationWeeks: p.duration_weeks,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    progress: computeProgress(projectId),
    tasks: getTasks(projectId),
    latestResult: latestRun ? safeParse(latestRun.result_json, null) : null,
    runs: getRuns(projectId)
  };
}

function getRuns(projectId) {
  ensureDb();
  return db
    .prepare("SELECT id, mode, model, created_at FROM runs WHERE project_id = ? ORDER BY id DESC")
    .all(projectId)
    .map((r) => ({ id: r.id, mode: r.mode, model: r.model, createdAt: r.created_at }));
}

function updateTaskStatus(projectId, taskId, status) {
  ensureDb();
  if (!TASK_STATUSES.includes(status)) {
    throw new Error(`非法任务状态：${status}`);
  }
  const info = db
    .prepare("UPDATE tasks SET status=?, updated_at=? WHERE project_id=? AND task_id=?")
    .run(status, nowIso(), projectId, taskId);
  if (info.changes === 0) {
    throw new Error("任务不存在。");
  }
  db.prepare("UPDATE projects SET updated_at=? WHERE id=?").run(nowIso(), projectId);
  return computeProgress(projectId);
}

function deleteProject(projectId) {
  ensureDb();
  db.prepare("DELETE FROM tasks WHERE project_id=?").run(projectId);
  db.prepare("DELETE FROM runs WHERE project_id=?").run(projectId);
  db.prepare("DELETE FROM feishu_logs WHERE project_id=?").run(projectId);
  db.prepare("DELETE FROM rag_chunks WHERE project_id=?").run(projectId);
  db.prepare("DELETE FROM bitable_bindings WHERE project_id=?").run(projectId);
  db.prepare("DELETE FROM bitable_records WHERE project_id=?").run(projectId);
  const info = db.prepare("DELETE FROM projects WHERE id=?").run(projectId);
  return info.changes > 0;
}

// 记录一次飞书发送（模拟或真实都记），用于飞书页的回执日志。
function logFeishuSend(projectId, entry) {
  ensureDb();
  db.prepare(
    `INSERT INTO feishu_logs (project_id, message_type, mode, ok, status, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    projectId,
    entry.messageType || "card",
    entry.mode || "simulated",
    entry.ok ? 1 : 0,
    String(entry.status ?? ""),
    String(entry.detail ?? ""),
    nowIso()
  );
}

// ---- 代码助手历史 ----
function logCodeRun(entry) {
  ensureDb();
  db.prepare(
    `INSERT INTO code_runs (project_id, task_id, mode, language, input, output, model, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(entry.projectId || "", entry.taskId || "", entry.mode || "", entry.language || "", entry.input || "", entry.output || "", entry.model || "", nowIso());
}

function getCodeRuns(projectId = "", limit = 20) {
  ensureDb();
  return db
    .prepare("SELECT * FROM code_runs WHERE project_id = ? ORDER BY id DESC LIMIT ?")
    .all(projectId, limit)
    .map((r) => ({
      id: r.id,
      taskId: r.task_id || "",
      mode: r.mode,
      language: r.language,
      input: r.input,
      output: r.output,
      model: r.model,
      createdAt: r.created_at
    }));
}

// ---- RAG 知识库 ----
function addRagChunks(projectId, rows) {
  ensureDb();
  const ts = nowIso();
  const insert = db.prepare(
    `INSERT INTO rag_chunks (project_id, doc_name, chunk_index, content, embedding, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (const row of rows) {
    insert.run(projectId, row.docName, row.chunkIndex, row.content, JSON.stringify(row.embedding), ts);
  }
}

function getRagChunks(projectId) {
  ensureDb();
  return db
    .prepare("SELECT doc_name, chunk_index, content, embedding FROM rag_chunks WHERE project_id = ?")
    .all(projectId)
    .map((r) => ({
      docName: r.doc_name,
      chunkIndex: r.chunk_index,
      content: r.content,
      embedding: safeParse(r.embedding, [])
    }));
}

function listRagDocs(projectId) {
  ensureDb();
  return db
    .prepare("SELECT doc_name, COUNT(*) AS chunks FROM rag_chunks WHERE project_id = ? GROUP BY doc_name ORDER BY MIN(id)")
    .all(projectId)
    .map((r) => ({ docName: r.doc_name, chunks: r.chunks }));
}

function clearRagDocs(projectId) {
  ensureDb();
  const info = db.prepare("DELETE FROM rag_chunks WHERE project_id = ?").run(projectId);
  return info.changes;
}

// ---- 飞书多维表格绑定 ----
function setBitableBinding(projectId, { appToken, tableId, url }) {
  ensureDb();
  db.prepare(
    `INSERT INTO bitable_bindings (project_id, app_token, table_id, url, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET app_token=excluded.app_token, table_id=excluded.table_id, url=excluded.url`
  ).run(projectId, appToken, tableId, url || "", nowIso());
}

function getBitableBinding(projectId) {
  ensureDb();
  const r = db.prepare("SELECT * FROM bitable_bindings WHERE project_id = ?").get(projectId);
  return r ? { appToken: r.app_token, tableId: r.table_id, url: r.url } : null;
}

function setRecordId(projectId, taskId, recordId) {
  ensureDb();
  db.prepare(
    `INSERT INTO bitable_records (project_id, task_id, record_id) VALUES (?, ?, ?)
     ON CONFLICT(project_id, task_id) DO UPDATE SET record_id=excluded.record_id`
  ).run(projectId, taskId, recordId);
}

function getRecordMap(projectId) {
  ensureDb();
  const map = {};
  for (const r of db.prepare("SELECT task_id, record_id FROM bitable_records WHERE project_id = ?").all(projectId)) {
    map[r.task_id] = r.record_id;
  }
  return map;
}

function getFeishuLogs(projectId, limit = 20) {
  ensureDb();
  return db
    .prepare("SELECT * FROM feishu_logs WHERE project_id = ? ORDER BY id DESC LIMIT ?")
    .all(projectId, limit)
    .map((r) => ({
      id: r.id,
      messageType: r.message_type,
      mode: r.mode,
      ok: Boolean(r.ok),
      status: r.status,
      detail: r.detail,
      createdAt: r.created_at
    }));
}

function safeParse(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

module.exports = {
  TASK_STATUSES,
  init,
  persistAnalysis,
  saveProject,
  saveRun,
  upsertTasks,
  computeProgress,
  listProjects,
  getProject,
  getTasks,
  getRuns,
  updateTaskStatus,
  deleteProject,
  logFeishuSend,
  getFeishuLogs,
  logCodeRun,
  getCodeRuns,
  addRagChunks,
  getRagChunks,
  listRagDocs,
  clearRagDocs,
  setBitableBinding,
  getBitableBinding,
  setRecordId,
  getRecordMap
};
