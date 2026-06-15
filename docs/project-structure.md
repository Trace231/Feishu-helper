# 项目目录说明

```text
projectos-ai/
├── README.md                  # 项目总说明（权威文档）
├── package.json               # 元信息与 npm scripts；运行时零第三方依赖
├── .env.example               # 环境变量样例（Qwen / 飞书凭证），不含真实密钥
├── server.js                  # Node HTTP 服务：静态页面 + 全部 API 路由
├── cli.js                     # 命令行入口：分析、导出、--no-llm 规则模式
├── test.js                    # Node 内置测试（node:test）
├── data/
│   ├── sample-project.json    # 演示用项目输入
│   └── projectos.db           # 运行时生成的 SQLite 库（已 gitignore）
├── docs/                      # 设计 / 工作流 / 飞书 / 评分对应 / 答辩 / 反思
├── exports/                   # CLI 导出的报告 / JSON / CSV 示例
├── public/
│   ├── index.html             # 单页外壳 + 左侧边栏 + 多页面
│   ├── styles.css             # Windows 10 风格设计系统
│   └── app.js                 # 前端逻辑 + hash 路由
└── src/
    ├── agent.js               # 多智能体工作流（规划/研究/拆解/风险/文档）+ 规则降级
    ├── llm.js                 # 通义千问 Qwen 客户端：对话 + 向量化（embeddings）
    ├── store.js               # SQLite 持久化：项目/运行/任务/日志/RAG/多维表格绑定
    ├── rag.js                 # RAG：切块 → 向量检索 → 带引用作答
    ├── code.js                # 代码助手：生成/解释/修复/优化/测试
    ├── bitable.js             # 飞书多维表格双向同步（tenant token + 建表 + 推/拉）
    ├── feishu.js              # 飞书机器人：文本/卡片消息、签名、Webhook 发送
    └── exporters.js           # Markdown / CSV / JSON 导出
```

## 目录设计思路

- `src/` 按能力单一职责拆分模块，便于单测与复用；模型能力（`llm.js`）与业务编排（`agent.js`）分离。
- `public/` 是可演示的多页面 Web 工作台，hash 路由零依赖。
- `data/` 放输入样例与运行时数据库（库文件不入库）。
- `exports/` 放输出样例，证明系统产出可落地的交付物。
- `docs/` 放课程提交材料。

## 关键文件说明

| 文件 | 作用 |
| --- | --- |
| `src/agent.js` | 编排规划/研究/拆解/风险/文档五个环节；每环节优先调用 Qwen，失败降级到规则引擎 |
| `src/llm.js` | 封装 DashScope OpenAI 兼容接口：`chat` / `chatJson`（关闭思考）/ `embed`（向量化） |
| `src/store.js` | 用内置 `node:sqlite` 管理项目、运行历史、任务看板、飞书日志、RAG 向量、多维表格映射 |
| `src/rag.js` | 段落切块 → DashScope 向量化 → 余弦检索 Top-K → 让 Qwen 基于命中片段带引用作答 |
| `src/bitable.js` | 换取 tenant_access_token，自动创建多维表格并双向同步任务与状态 |
| `server.js` | 暴露分析、导出、项目持久化、任务状态、代码助手、RAG、飞书机器人与多维表格等 API |
| `test.js` | 验证核心工作流、导出格式、飞书消息与 Webhook 校验 |
