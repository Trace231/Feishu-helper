"use strict";

// 飞书多维表格(Bitable)双向同步：用企业自建应用凭证换 tenant_access_token，
// 自动创建多维表格+任务数据表，把本地任务推上去（创建/更新），并能把表格里改过的状态拉回本地。

const store = require("./store");

const BASE = (process.env.FEISHU_OPEN_BASE || "https://open.feishu.cn").replace(/\/$/, "");
const FIELDS = ["任务ID", "任务", "负责人", "截止", "优先级", "状态"];
const TIMEOUT = 20_000;

let tokenCache = { token: "", exp: 0 };

function getConfig() {
  return {
    appId: String(process.env.FEISHU_APP_ID || "").trim(),
    appSecret: String(process.env.FEISHU_APP_SECRET || "").trim(),
    folderToken: String(process.env.FEISHU_FOLDER_TOKEN || "").trim()
  };
}

function isConfigured() {
  const { appId, appSecret } = getConfig();
  return Boolean(appId && appSecret);
}

async function api(path, { method = "POST", token, body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (data.code !== 0) {
      throw new Error(`飞书接口 ${path} 失败：code=${data.code} ${data.msg || ""}`);
    }
    return data.data;
  } finally {
    clearTimeout(timer);
  }
}

async function getTenantToken() {
  const now = Date.now();
  if (tokenCache.token && now < tokenCache.exp) return tokenCache.token;
  const { appId, appSecret } = getConfig();
  if (!appId || !appSecret) throw new Error("未配置 FEISHU_APP_ID / FEISHU_APP_SECRET。");

  const res = await fetch(`${BASE}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret })
  });
  const data = await res.json().catch(() => ({}));
  if (data.code !== 0 || !data.tenant_access_token) {
    throw new Error(`获取 tenant_access_token 失败：code=${data.code} ${data.msg || ""}`);
  }
  tokenCache = { token: data.tenant_access_token, exp: now + (data.expire - 120) * 1000 };
  return tokenCache.token;
}

function fieldText(v) {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map((x) => (x && x.text) || (typeof x === "string" ? x : "")).join("");
  if (typeof v === "object") return v.text || "";
  return String(v);
}

function fieldsOf(task) {
  return {
    任务ID: task.id,
    任务: task.title || "",
    负责人: task.owner || "",
    截止: task.deadline || "",
    优先级: task.priority || "",
    状态: task.status || ""
  };
}

// 为项目创建多维表格 + 任务数据表，并保存绑定。
async function createBitable(projectId, projectTitle) {
  const token = await getTenantToken();
  const { folderToken } = getConfig();

  const appData = await api("/open-apis/bitable/v1/apps", {
    token,
    body: { name: `ProjectOS·${projectTitle || projectId}`.slice(0, 80), ...(folderToken ? { folder_token: folderToken } : {}) }
  });
  const appToken = appData.app.app_token;
  const url = appData.app.url || `${BASE}/base/${appToken}`;

  const tableData = await api(`/open-apis/bitable/v1/apps/${appToken}/tables`, {
    token,
    body: { table: { name: "任务看板", fields: FIELDS.map((name) => ({ field_name: name, type: 1 })) } }
  });
  const tableId = tableData.table_id;

  store.setBitableBinding(projectId, { appToken, tableId, url });
  return { appToken, tableId, url };
}

async function getOrCreateBinding(projectId, projectTitle) {
  return store.getBitableBinding(projectId) || (await createBitable(projectId, projectTitle));
}

// 推送任务：已映射的更新，未映射的批量新建，并保存 task_id↔record_id。
async function pushTasks(projectId, projectTitle) {
  if (!isConfigured()) throw new Error("未配置飞书应用凭证（FEISHU_APP_ID / FEISHU_APP_SECRET）。");
  const tasks = store.getTasks(projectId);
  if (!tasks.length) throw new Error("该项目暂无任务，请先在「新建分析」保存项目。");

  const token = await getTenantToken();
  const binding = await getOrCreateBinding(projectId, projectTitle);
  const recordMap = store.getRecordMap(projectId);

  const toCreate = tasks.filter((t) => !recordMap[t.id]);
  const toUpdate = tasks.filter((t) => recordMap[t.id]);

  if (toCreate.length) {
    const created = await api(`/open-apis/bitable/v1/apps/${binding.appToken}/tables/${binding.tableId}/records/batch_create`, {
      token,
      body: { records: toCreate.map((t) => ({ fields: fieldsOf(t) })) }
    });
    (created.records || []).forEach((rec, i) => {
      const task = toCreate[i];
      if (task && rec.record_id) store.setRecordId(projectId, task.id, rec.record_id);
    });
  }

  for (const task of toUpdate) {
    await api(`/open-apis/bitable/v1/apps/${binding.appToken}/tables/${binding.tableId}/records/${recordMap[task.id]}`, {
      method: "PUT",
      token,
      body: { fields: fieldsOf(task) }
    });
  }

  return { url: binding.url, created: toCreate.length, updated: toUpdate.length, total: tasks.length };
}

// 拉取：读取表格记录，把「状态」列与本地不一致且合法的写回本地。
async function pullStatuses(projectId) {
  if (!isConfigured()) throw new Error("未配置飞书应用凭证。");
  const binding = store.getBitableBinding(projectId);
  if (!binding) throw new Error("尚未创建多维表格，请先推送。");

  const token = await getTenantToken();
  const localStatus = new Map(store.getTasks(projectId).map((t) => [t.id, t.status]));
  const valid = new Set(store.TASK_STATUSES);

  let pageToken = "";
  const changed = [];
  do {
    const qs = `page_size=100${pageToken ? `&page_token=${pageToken}` : ""}`;
    const data = await api(`/open-apis/bitable/v1/apps/${binding.appToken}/tables/${binding.tableId}/records?${qs}`, { method: "GET", token });
    for (const rec of data.items || []) {
      const id = fieldText(rec.fields["任务ID"]).trim();
      const status = fieldText(rec.fields["状态"]).trim();
      if (id && valid.has(status) && localStatus.has(id) && localStatus.get(id) !== status) {
        store.updateTaskStatus(projectId, id, status);
        changed.push({ taskId: id, from: localStatus.get(id), to: status });
      }
    }
    pageToken = data.has_more ? data.page_token : "";
  } while (pageToken);

  return { changed, progress: store.computeProgress(projectId), url: binding.url };
}

module.exports = { isConfigured, getConfig, getTenantToken, createBitable, pushTasks, pullStatuses };
