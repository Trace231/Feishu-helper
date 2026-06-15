# ProjectOS AI

> 面向学生团队的**项目全生命周期智能协同平台**。把课程大作业、科研训练或竞赛项目中的选题、资料研究、任务拆解、风险识别、文档生成、代码辅助与飞书协同，串成一条可运行、可追踪、可复现的多智能体工作流。

运行时**零第三方依赖**（仅 Node.js 内置能力），大模型使用通义千问 **Qwen（qwen3.7-plus）**，向量化使用 **text-embedding-v4**。

---

## 目录

- [1. 背景与问题定义](#1-背景与问题定义)
- [2. 系统总览](#2-系统总览)
- [3. 多智能体工作流](#3-多智能体工作流)
- [4. 模型任务 vs 工具任务](#4-模型任务-vs-工具任务)
- [5. 功能模块](#5-功能模块)
- [6. 技术栈与设计原则](#6-技术栈与设计原则)
- [7. 目录结构](#7-目录结构)
- [8. 快速开始](#8-快速开始)
- [9. 环境变量](#9-环境变量)
- [10. API 参考](#10-api-参考)
- [11. 数据模型](#11-数据模型)
- [12. RAG 资料问答设计](#12-rag-资料问答设计)
- [13. 飞书集成](#13-飞书集成)
- [14. 稳定性与降级策略](#14-稳定性与降级策略)
- [15. 测试](#15-测试)
- [16. 已知限制与设计取舍](#16-已知限制与设计取舍)
- [17. 后续工作](#17-后续工作)

---

## 1. 背景与问题定义

| 维度 | 说明 |
| --- | --- |
| **服务对象** | 学生项目组、课程小组、社团或竞赛项目负责人 |
| **痛点** | 资料分散、任务拆解粗糙、进度与风险不透明、文档与飞书同步靠人工整理 |
| **输入** | 项目主题、场景、课程要求、参考资料、团队成员、项目周期 |
| **输出** | 项目计划、里程碑、任务表与依赖、风险清单、周报、答辩提纲、飞书消息/表格、Markdown/CSV/JSON 交付物 |

## 2. 系统总览

```mermaid
flowchart LR
    subgraph 前端["前端 · 多页面 Web 工作台"]
        UI["新建分析 / 项目库 / 任务看板\n代码助手 / 资料问答 / 飞书协同 / 项目文档"]
    end
    subgraph 后端["后端 · Node 零依赖 HTTP 服务"]
        AG["agent.js 工作流编排"]
        LLM["llm.js · Qwen 对话/向量"]
        RAG["rag.js · 检索增强"]
        CODE["code.js · 代码助手"]
        BT["bitable.js · 多维表格同步"]
        FS["feishu.js · 机器人消息"]
        ST["store.js · SQLite 持久化"]
    end
    subgraph 外部["外部服务"]
        DS["阿里云百炼 DashScope\nQwen + Embedding"]
        FK["飞书开放平台\n机器人 + 多维表格"]
    end
    UI <-->|HTTP/JSON| AG & RAG & CODE & BT & FS
    AG --> LLM --> DS
    RAG --> LLM
    BT --> FK
    FS --> FK
    AG & RAG & CODE & BT --> ST
```

## 3. 多智能体工作流

输入经过五个环节顺序处理；每个环节优先由 Qwen 完成，失败则**单环节降级**回规则引擎，整条链路始终产出完整结果。

```mermaid
flowchart TD
    A["项目输入"] --> B["① 项目规划智能体\n类型 / 目标 / 边界 / 里程碑"]
    B --> C["② 资料研究智能体\n摘要 / 关键追问 / 策略"]
    C --> D["③ 任务拆解智能体\n任务 / 负责人 / 依赖图（DAG 校验）"]
    D --> E["④ 风险识别智能体\n分级 / 描述 / 应对"]
    E --> F["⑤ 文档生成智能体\n报告 / 周报 / 答辩提纲 / 飞书通知"]
    F --> G["持久化 + 协同导出"]
```

运行结果的 `meta.mode` 标明本次为 `qwen-llm-agent` 还是 `local-rule-agent`，`meta.llm.trace` 记录每个环节是否真正用到大模型，便于审计与复现。

## 4. 模型任务 vs 工具任务

系统明确区分「由大模型完成的认知任务」与「由确定性代码完成的工具任务」，这是其可靠性与可解释性的基础。

| 类别 | 承担方 | 具体内容 |
| --- | --- | --- |
| **模型任务** | Qwen | 项目类型判断、目标与边界生成、资料摘要与追问、**任务动态拆解**、风险分级、文档撰写、代码生成/解释/修复/优化/测试、RAG 带引用作答 |
| **工具任务** | 确定性代码 | 依赖图 DAG 校验与去环、负责人/周次合法性校验、进度计算、向量余弦检索、CSV/Markdown/JSON 导出、飞书签名与消息构造、SQLite 读写、多维表格记录映射 |

> 设计要点：任务拆解的「创意」部分交给模型，而**结构正确性**（依赖不成环、负责人在团队内、周次在周期内）由代码强制校验，模型输出不合法时回退到模板。

## 5. 功能模块

| 页面 / 模块 | 输入 | 输出 | 异常处理 |
| --- | --- | --- | --- |
| **新建分析** | 主题/场景/要求/成员/周期 | 计划、目标、里程碑、任务表、风险 | 输入为空时提示补充；模型不可用时降级规则引擎 |
| **项目库** | — | 已存项目卡片 + 进度 | 空库给出引导 |
| **任务看板** | 拖拽 / 状态选择 | 五状态泳道 + 实时进度 | 未保存项目时只读 |
| **代码助手** | 模式 + 语言 + 需求/代码 | 代码与说明（可关联任务、存历史） | 未配置大模型时明确报错 |
| **资料问答（RAG）** | 上传文本 + 问题 | 带 `[n]` 引用的答案 + 来源片段 | 知识库为空时提示先入库；资料外内容不编造 |
| **飞书协同** | Webhook / 应用凭证 | 消息预览、发送回执、表格双向同步 | 未配置时走模拟发送，不阻塞演示 |
| **项目文档** | — | 报告预览 + MD/CSV/JSON 导出 | 未运行时给出占位提示 |

## 6. 技术栈与设计原则

- **运行时零第三方依赖**：仅用 Node.js 内置 `http` / `node:sqlite` / 全局 `fetch` / `crypto`，免安装、易复现、易审计。
- **大模型**：阿里云百炼 DashScope 的 OpenAI 兼容接口；对话模型 `qwen3.7-plus`（深度思考模型，默认关闭思考以走快速结构化输出），向量模型 `text-embedding-v4`（1024 维）。
- **认知与确定性分离**：见 [§4](#4-模型任务-vs-工具任务)。
- **优雅降级**：任一模型环节失败均回退确定性逻辑，保证可用性。
- **前端零构建**：原生 ES + hash 路由，无打包器。

## 7. 目录结构

详见 [docs/project-structure.md](docs/project-structure.md)。核心：

```text
src/   agent.js  llm.js  store.js  rag.js  code.js  bitable.js  feishu.js  exporters.js
public/ index.html  app.js  styles.css
server.js  cli.js  test.js  data/  docs/  exports/
```

## 8. 快速开始

**环境要求**：Node.js **≥ 22.5.0**（使用内置 `node:sqlite` 与 `fetch`）。

```bash
# 1. 配置（可选：不配大模型则自动以规则引擎运行）
cp .env.example .env        # 填入 DASHSCOPE_API_KEY 等

# 2. 启动 Web 服务
node server.js              # http://localhost:5173

# 3. 命令行
node cli.js --sample                          # 用样例跑一遍
node cli.js --sample --export --format all     # 导出 md/csv/json 到 exports/
node cli.js --sample --no-llm                  # 强制规则引擎（不调大模型）

# 4. 测试
node test.js
```

## 9. 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `PORT` | 否 | Web 服务端口，默认 `5173` |
| `DASHSCOPE_API_KEY` | 否¹ | 百炼 API Key；未配置时全程降级为规则引擎 |
| `DASHSCOPE_BASE_URL` | 否 | 默认 `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| `QWEN_MODEL` | 否 | 对话模型，默认 `qwen3.7-plus` |
| `QWEN_EMBED_MODEL` | 否 | 向量模型，默认 `text-embedding-v4` |
| `FEISHU_WEBHOOK_URL` | 否 | 飞书自定义机器人 Webhook；未配置走模拟发送 |
| `FEISHU_WEBHOOK_SECRET` | 否 | 机器人签名密钥（开启签名校验时） |
| `FEISHU_APP_ID` / `FEISHU_APP_SECRET` | 否² | 飞书企业自建应用凭证，用于多维表格双向同步 |
| `FEISHU_FOLDER_TOKEN` | 否 | 多维表格创建到的文件夹 token |

¹ 代码助手与 RAG 为纯模型功能，未配置 Key 时不可用。
² 需在飞书开放平台开通 `bitable:app` 权限并发布应用版本。

> **安全**：`.env` 已被 `.gitignore` 忽略；请勿将任何密钥提交到仓库或粘贴到公开渠道。

## 10. API 参考

**分析与导出**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/projects/analyze` | 运行多智能体工作流 |
| `POST` | `/api/export` | 导出 Markdown / CSV / JSON |
| `GET` | `/api/health` | 服务与模型状态、任务状态枚举 |

**项目持久化与进度**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/projects` | 保存项目 + 运行快照 + 任务看板 |
| `GET` | `/api/projects` | 项目列表（含进度） |
| `GET` | `/api/projects/:id` | 项目详情（任务/进度/历史/最近结果） |
| `PATCH` | `/api/projects/:id/tasks/:taskId` | 更新任务状态，重算进度 |
| `GET` | `/api/projects/:id/runs` | 运行历史 |
| `DELETE` | `/api/projects/:id` | 删除项目及关联数据 |

**代码助手 / RAG**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/code` | 代码生成/解释/修复/优化/测试（`{mode, language, input, projectId?, taskId?}`） |
| `GET` | `/api/code/history?projectId=` | 代码助手历史（按项目） |
| `POST` | `/api/rag/ingest` | 资料切块 + 向量化入库 |
| `POST` | `/api/rag/query` | 向量检索 + 带引用作答 |
| `GET`/`DELETE` | `/api/rag/docs?projectId=` | 查看 / 清空知识库 |

**飞书协同**

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/feishu/preview` | 预览文本消息 / 卡片 / 表格 |
| `POST` | `/api/feishu/send` | 发送机器人消息（含回执日志） |
| `GET` | `/api/feishu/bitable/status?projectId=` | 多维表格配置/绑定状态 |
| `POST` | `/api/feishu/bitable/push` | 推送任务到多维表格（首次自动建表） |
| `POST` | `/api/feishu/bitable/pull` | 从多维表格拉取状态回本地 |

## 11. 数据模型

使用 Node 内置 `node:sqlite`，库文件 `data/projectos.db`（已 gitignore）。

| 表 | 用途 |
| --- | --- |
| `projects` | 项目基本信息 |
| `runs` | 每次分析的结果快照（历史） |
| `tasks` | 任务看板（含 `ordinal` 数字序、`status`） |
| `feishu_logs` | 飞书发送回执 |
| `code_runs` | 代码助手历史（含关联 `task_id`） |
| `rag_chunks` | RAG 文本块与向量（JSON 存储） |
| `bitable_bindings` / `bitable_records` | 多维表格绑定与 `task_id ↔ record_id` 映射 |

## 12. RAG 资料问答设计

```mermaid
flowchart LR
    DOC["上传文本"] --> CH["段落切块\n~400 字 / 重叠 80"]
    CH --> EM["DashScope 向量化\ntext-embedding-v4 · 1024 维"]
    EM --> DB[("rag_chunks\nSQLite")]
    Q["用户问题"] --> QE["问题向量化"]
    QE --> SIM["余弦相似度\nTop-K = 4"]
    DB --> SIM
    SIM --> CTX["命中片段拼接为上下文"]
    CTX --> ANS["Qwen 基于片段作答\n标注 [n] 引用"]
```

约束：仅依据命中资料作答，资料未覆盖的内容明确回答「资料中未提及」，不编造；答案返回引用编号与来源片段及相似度。

## 13. 飞书集成

**两种协同方式**：

1. **自定义机器人（Webhook）** — 单向推送项目同步消息（文本 / 交互卡片），支持 HMAC-SHA256 签名校验，并限制只发往飞书官方域名。
2. **多维表格（应用凭证）** — 任务双向同步：

```mermaid
sequenceDiagram
    participant L as 本地任务看板
    participant S as ProjectOS 服务
    participant F as 飞书多维表格
    L->>S: 推送
    S->>F: 自动建表 + 批量写入/更新记录
    Note over F: 成员在飞书表格中修改「状态」
    L->>S: 拉取
    S->>F: 读取记录
    F-->>S: 返回状态
    S->>L: 写回变更并重算进度
```

## 14. 稳定性与降级策略

- **模型环节降级**：`agent.js` 中每个环节用 `safeStage` 包裹，单点失败不影响整体；全部失败则 `meta.mode = local-rule-agent`。
- **飞书未配置**：机器人发送返回模拟结果，演示不中断。
- **超时控制**：所有外部调用带 `AbortController` 超时；文档生成与 embedding 等较重调用单独放宽超时。
- **输入校验**：请求体大小上限、JSON 解析容错、任务状态白名单、Webhook 域名白名单。

## 15. 测试

```bash
node test.js
```

覆盖：完整工作流产出、空输入异常、CSV/Markdown 导出字段、飞书文本/卡片消息、签名稳定性、Webhook 官方域名校验。

## 16. 已知限制与设计取舍

- **RAG 仅支持纯文本 / `.txt` / `.md`**，不解析 PDF / Word（保持零依赖的取舍）。
- **单机单库**：无登录、多用户与权限控制，定位为个人或单团队使用 / 演示。
- **飞书多维表格同步为手动触发**（按钮），非实时事件订阅；拉取以表格「状态」列为权威。
- **延迟**：完整分析为五次串行模型调用，约 40–60 秒（`qwen3.7-plus`）；可改用 `qwen-plus` 提速。
- **`node:sqlite` 为实验性 API**（Node 22.5+），启动会有一次性警告（已静默处理）。
- **API 默认无鉴权**，仅建议本地运行；公网部署需自行加鉴权与限流。

## 17. 后续工作

- 资料问答支持 PDF / Word 解析（需引入解析库）。
- 模型调用并行化与流式输出，降低端到端延迟。
- 飞书多维表格事件订阅，实现近实时双向同步。
- 登录与多团队协作。

---

## 许可证

MIT
