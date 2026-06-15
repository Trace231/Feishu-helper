# 智能体工作流说明

## 处理步骤

1. 用户输入项目主题、应用场景、课程要求、团队成员和周期。
2. **项目规划智能体**（Qwen）识别项目类型，输出目标、边界和里程碑。
3. **资料研究智能体**（Qwen）整理资料摘要、关键追问与回答策略。
4. **任务拆解智能体**（Qwen）依据项目动态生成任务表与负责人；随后由代码做依赖图 DAG 去环、负责人与周次合法性校验。
5. **风险识别智能体**（Qwen）按资料、范围、人员、集成、进度等维度分级。
6. **文档生成智能体**（Qwen）生成报告、周报、答辩提纲与飞书通知。
7. 结果持久化到 SQLite，并可导出 Markdown/CSV/JSON。
8. 飞书模块预览/发送机器人消息，或与多维表格双向同步。

> 每个模型环节用 `safeStage` 包裹：调用失败即单环节降级到规则实现。运行结果的 `meta.mode` 标明 `qwen-llm-agent` 或 `local-rule-agent`，`meta.llm.trace` 记录各环节是否用到大模型。

## 工作流图

```mermaid
flowchart LR
    A["用户输入"] --> B["规划"]
    B --> C["研究"]
    C --> D["任务（DAG 校验）"]
    D --> E["风险"]
    E --> F["文档"]
    F --> G["飞书 / 多维表格"]
    F --> H["导出"]
    F --> P["SQLite 持久化"]
```

## 数据流

```mermaid
flowchart TD
    A["Input"] --> B["Plan (Qwen)"]
    B --> C["Research (Qwen)"]
    B --> D["Tasks (Qwen + 校验)"]
    C --> E["Risks (Qwen)"]
    D --> E
    E --> F["Documents (Qwen)"]
    F --> G["Markdown / CSV / JSON"]
    F --> H["Feishu Message / Bitable"]
    D --> S[("SQLite")]
```

## 已落地的迭代

- ✅ `src/agent.js` 的规则函数已升级为 Qwen 调用，并保留规则降级。
- ✅ 资料研究已扩展为真 RAG（`src/rag.js`：向量化 + 余弦检索 + 引用）。
- ✅ 任务状态已持久化到 SQLite，并可与飞书多维表格双向同步。

## 后续可迭代点

- 模型调用并行化与流式输出，降低端到端延迟。
- 引入质量评分器，对报告完整性、任务可执行性与风险覆盖率打分。
- 飞书多维表格事件订阅，实现近实时同步。
