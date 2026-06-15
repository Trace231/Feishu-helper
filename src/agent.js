"use strict";

const llm = require("./llm");

const DEFAULT_TEAM = ["项目负责人", "前端同学", "后端同学", "文档同学"];

const PROJECT_TYPES = [
  {
    type: "AI 智能体应用",
    keywords: ["智能体", "agent", "AI", "大模型", "RAG", "问答", "总结"],
    modules: ["需求分析", "智能体工作流", "工具调用", "结果评估", "协同导出"]
  },
  {
    type: "数据分析系统",
    keywords: ["数据", "分析", "问卷", "统计", "图表", "评价"],
    modules: ["数据清洗", "指标统计", "可视化", "报告生成", "异常检测"]
  },
  {
    type: "校园服务平台",
    keywords: ["校园", "学生", "社团", "课程", "教务", "服务"],
    modules: ["场景建模", "流程规则", "信息收集", "状态跟踪", "通知提醒"]
  },
  {
    type: "办公协同工具",
    keywords: ["会议", "周报", "任务", "项目", "进度", "协同", "飞书"],
    modules: ["任务拆解", "进度看板", "风险识别", "文档生成", "飞书同步"]
  }
];

function normalizeInput(input = {}) {
  const title = String(input.title || input.theme || "").trim();
  const requirements = String(input.requirements || "").trim();
  const scenario = String(input.scenario || "").trim();
  const resources = Array.isArray(input.resources)
    ? input.resources.map((item) => String(item).trim()).filter(Boolean)
    : String(input.resources || "")
        .split(/\n{2,}|\r?\n-|\r?\n\d+[.、]/)
        .map((item) => item.trim())
        .filter(Boolean);
  const team = Array.isArray(input.team)
    ? input.team.map((item) => String(item).trim()).filter(Boolean)
    : String(input.team || "")
        .split(/[,，、\s]+/)
        .map((item) => item.trim())
        .filter(Boolean);
  const durationWeeks = Number.parseInt(input.durationWeeks || input.weeks || 6, 10);

  if (!title && !requirements && !scenario) {
    throw new Error("请至少输入项目主题、场景或课程要求。");
  }

  return {
    title: title || "未命名学生项目",
    requirements,
    scenario,
    resources,
    team: team.length ? team : DEFAULT_TEAM,
    durationWeeks: Number.isFinite(durationWeeks) ? Math.max(2, Math.min(durationWeeks, 12)) : 6
  };
}

function scoreProjectType(text, item) {
  return item.keywords.reduce((score, keyword) => {
    const matched = text.toLowerCase().includes(keyword.toLowerCase());
    const weight = ["AI", "agent", "RAG", "智能体", "大模型"].includes(keyword) ? 2 : 1;
    return score + (matched ? weight : 0);
  }, 0);
}

function inferProjectType(input) {
  const text = `${input.title}\n${input.scenario}\n${input.requirements}`;
  if (/(AI|agent|RAG|智能体|大模型)/i.test(text)) {
    return PROJECT_TYPES[0];
  }
  const ranked = PROJECT_TYPES
    .map((item) => ({ ...item, score: scoreProjectType(text, item) }))
    .sort((a, b) => b.score - a.score);
  return ranked[0].score > 0 ? ranked[0] : PROJECT_TYPES[0];
}

function extractKeywords(input) {
  const bank = [
    "RAG",
    "飞书",
    "CLI",
    "测试",
    "文档",
    "知识库",
    "任务拆解",
    "风险识别",
    "进度跟踪",
    "报告生成",
    "数据分析",
    "多智能体",
    "协同",
    "答辩",
    "可视化",
    "导出"
  ];
  const text = `${input.title}\n${input.scenario}\n${input.requirements}\n${input.resources.join("\n")}`;
  const found = bank.filter((keyword) => text.toLowerCase().includes(keyword.toLowerCase()));
  return Array.from(new Set([...found, ...input.title.split(/[^\u4e00-\u9fa5A-Za-z0-9]+/).filter((w) => w.length >= 2)])).slice(0, 10);
}

function projectPlanningAgent(input) {
  const projectType = inferProjectType(input);
  const keywords = extractKeywords(input);
  const goals = [
    `面向${input.scenario || "学生团队项目"}建立可运行的 ${projectType.type}`,
    "把选题、资料、任务、进度、文档和协同结果串成完整工作流",
    "通过测试样例和导出结果证明系统稳定性与可复现性"
  ];
  const boundaries = [
    "系统提供辅助分析和生成建议，最终决策由项目成员确认",
    "默认使用本地规则与模板演示，保留接入大模型 API 的扩展点",
    "飞书真实发送需要配置 Webhook，未配置时使用模拟导出"
  ];
  const milestoneNames = ["需求澄清", "原型与数据结构", "智能体工作流", "协同与导出", "测试迭代", "答辩材料"];
  const milestones = milestoneNames.slice(0, Math.min(input.durationWeeks, milestoneNames.length)).map((name, index) => ({
    week: index + 1,
    name,
    deliverable: `${name}阶段产物`,
    acceptance: index < 2 ? "有可展示文档或页面" : "有可运行功能和示例输出"
  }));

  return {
    projectType: projectType.type,
    keywords,
    modules: projectType.modules,
    goals,
    boundaries,
    milestones
  };
}

function researchAgent(input, plan) {
  const sourceSummaries = input.resources.length
    ? input.resources.slice(0, 6).map((resource, index) => {
        const parts = resource.split(/[：:]/);
        const title = parts.length > 1 ? parts[0].trim() : resource.slice(0, 24);
        const summary = parts.length > 1 ? parts.slice(1).join("：").trim() : resource;
        return {
          id: `R${index + 1}`,
          title: title.slice(0, 24),
          summary: summary.length > 90 ? `${summary.slice(0, 90)}...` : summary,
          use: index % 2 === 0 ? "用于需求依据" : "用于测试样例或背景材料"
        };
      })
    : [
        {
          id: "R1",
          title: "课程作业要求",
          summary: "需要覆盖真实场景、智能体工作流、应用界面、飞书协同、CLI 与测试迭代。",
          use: "作为验收标准"
        }
      ];

  const questions = [
    "目标用户是谁，最痛的低效环节是什么？",
    "哪些输入必须结构化保存，哪些输出适合导出到飞书？",
    `如何证明 ${plan.projectType} 的结果不是一次性文本生成？`
  ];

  return {
    sourceCount: sourceSummaries.length,
    sourceSummaries,
    questions,
    answerStrategy: "先检索课程要求和项目资料，再用智能体分步骤生成计划、任务、风险和文档。"
  };
}

function makeTask(id, title, module, owner, week, priority, dependencies = []) {
  return {
    id,
    title,
    module,
    owner,
    deadline: `第 ${week} 周`,
    priority,
    dependencies,
    status: dependencies.length ? "待依赖完成" : "待开始"
  };
}

function taskDecompositionAgent(input, plan) {
  const team = input.team;
  const base = [
    ["T1", "整理课程要求与评分点", "需求分析", 1, "高", []],
    ["T2", "设计项目数据结构与智能体状态", "系统设计", 1, "高", ["T1"]],
    ["T3", "实现项目规划智能体", "智能体工作流", 2, "高", ["T2"]],
    ["T4", "实现资料研究与知识库问答", "资料研究", 3, "中", ["T2"]],
    ["T5", "实现任务拆解与风险识别", "任务管理", 3, "高", ["T3"]],
    ["T6", "实现飞书文档、表格和机器人协同", "飞书协同", 4, "高", ["T5"]],
    ["T7", "完成 Web 工作台与导出功能", "前端界面", 4, "高", ["T3", "T6"]],
    ["T8", "编写测试用例与 CLI 演示脚本", "测试迭代", 5, "中", ["T7"]],
    ["T9", "生成 README、设计文档和答辩材料", "文档展示", 6, "高", ["T8"]]
  ];

  const tasks = base.map((row, index) => {
    const week = Math.min(row[3], input.durationWeeks);
    return makeTask(row[0], row[1], row[2], team[index % team.length], week, row[4], row[5]);
  });

  if (plan.keywords.includes("RAG") || plan.keywords.includes("知识库")) {
    tasks.splice(
      4,
      0,
      makeTask("T4A", "补充 RAG 检索与引用来源展示", "资料研究", team[1 % team.length], "3", "中", ["T4"])
    );
  }

  return buildTaskResult(tasks);
}

// 由任务数组装配统一的拆解结果（含负载与依赖图），供规则与 LLM 两条路径复用。
function buildTaskResult(tasks) {
  return {
    tasks,
    workload: tasks.reduce((acc, task) => {
      acc[task.owner] = (acc[task.owner] || 0) + 1;
      return acc;
    }, {}),
    dependencyGraph: tasks.map((task) => ({
      id: task.id,
      dependsOn: task.dependencies
    }))
  };
}

function riskAgent(input, plan, tasks) {
  const risks = [];
  if (input.resources.length < 2) {
    risks.push({
      level: "中",
      type: "资料不足",
      description: "项目资料偏少，RAG 或文档生成可能缺少依据。",
      mitigation: "补充课程要求、项目背景、样例数据和参考链接。"
    });
  }
  if (input.team.length < 3) {
    risks.push({
      level: "中",
      type: "人员分工",
      description: "成员数量较少，前端、后端、文档和测试容易挤在一起。",
      mitigation: "把任务按里程碑滚动推进，优先完成可演示闭环。"
    });
  }
  if (tasks.tasks.length > input.durationWeeks * 2) {
    risks.push({
      level: "高",
      type: "范围过大",
      description: "任务数量相对周期偏多，容易出现功能半成品。",
      mitigation: "先完成创建项目、任务拆解、飞书导出、测试和文档五个主路径。"
    });
  }
  if (plan.keywords.includes("飞书")) {
    risks.push({
      level: "低",
      type: "外部集成",
      description: "真实飞书 Webhook 依赖群机器人配置和网络环境。",
      mitigation: "默认保留模拟导出；配置 FEISHU_WEBHOOK_URL 后再发送真实通知。"
    });
  }

  return {
    score: Math.min(95, 35 + risks.length * 15),
    risks,
    health: risks.some((risk) => risk.level === "高") ? "需要收敛范围" : "可控"
  };
}

function docAgent(input, plan, research, taskResult, riskResult) {
  const topTasks = taskResult.tasks.slice(0, 5).map((task) => `- ${task.id} ${task.title}（${task.owner}，${task.deadline}）`).join("\n");
  const riskLines = riskResult.risks.map((risk) => `- [${risk.level}] ${risk.type}：${risk.mitigation}`).join("\n") || "- 暂无明显风险";
  const report = `# ${input.title}\n\n## 项目定位\n${plan.goals.join("\n")}\n\n## 工作流\n1. 项目规划智能体生成目标、边界和里程碑。\n2. 资料研究智能体整理依据、问题和回答策略。\n3. 任务拆解智能体生成负责人、截止时间和依赖关系。\n4. 风险智能体识别范围、资料、人员和飞书集成风险。\n5. 文档智能体导出 README、周报、飞书通知和答辩材料。\n\n## 近期任务\n${topTasks}\n\n## 风险与应对\n${riskLines}\n`;

  const weekly = `本周围绕「${input.title}」完成了项目定位、智能体工作流设计和任务拆解。当前健康状态为：${riskResult.health}。下周重点是完成 Web 工作台、飞书协同导出和测试样例。`;

  const defenseOutline = [
    "1. 真实场景与痛点",
    "2. 系统总体架构",
    "3. 多智能体工作流演示",
    "4. 飞书协同与导出结果",
    "5. CLI 测试与迭代记录",
    "6. 项目反思与后续优化"
  ];

  const feishuText = [
    `【ProjectOS AI 项目同步】${input.title}`,
    `类型：${plan.projectType}`,
    `状态：${riskResult.health}`,
    `任务数：${taskResult.tasks.length}`,
    `风险数：${riskResult.risks.length}`,
    "下一步：完成可演示闭环并补齐测试与文档。"
  ].join("\n");

  return {
    report,
    weekly,
    defenseOutline,
    feishuText,
    feishuTableRows: taskResult.tasks.map((task) => ({
      task_id: task.id,
      title: task.title,
      owner: task.owner,
      deadline: task.deadline,
      priority: task.priority,
      status: task.status
    })),
    researchQuestions: research.questions
  };
}

function runProjectOS(rawInput) {
  const input = normalizeInput(rawInput);
  const plan = projectPlanningAgent(input);
  const research = researchAgent(input, plan);
  const tasks = taskDecompositionAgent(input, plan);
  const risks = riskAgent(input, plan, tasks);
  const documents = docAgent(input, plan, research, tasks, risks);

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      version: "0.1.0",
      mode: "local-rule-agent"
    },
    input,
    plan,
    research,
    tasks,
    risks,
    documents
  };
}

// ---------------------------------------------------------------------------
// Qwen 大模型增强环节
// 下面这些函数让“理解 / 总结 / 分类 / 生成”由通义千问完成；任意环节调用失败
// 都会单独降级回上面的规则结果，保证整条工作流始终能产出完整结果。
// ---------------------------------------------------------------------------

const LLM_SYSTEM = "你是 ProjectOS AI 的项目协同智能体，服务于学生团队的课程/科研/竞赛项目。请基于输入做务实、具体、可执行的分析，不要空话套话。只输出要求的 JSON，不要输出多余文字。";

function asStringArray(value, fallback) {
  if (!Array.isArray(value)) return fallback;
  const cleaned = value.map((item) => String(item).trim()).filter(Boolean);
  return cleaned.length ? cleaned : fallback;
}

async function planWithLLM(input, rulePlan) {
  const prompt = `项目主题：${input.title}
应用场景：${input.scenario || "（未填写）"}
课程/项目要求：${input.requirements || "（未填写）"}
团队成员：${input.team.join("、")}
周期：${input.durationWeeks} 周

请判断这是什么类型的项目，并给出目标与边界。严格按以下 JSON 返回：
{
  "projectType": "一句话项目类型，如 AI 智能体应用 / 数据分析系统 / 校园服务平台 / 办公协同工具",
  "keywords": ["3-8 个关键词"],
  "goals": ["3 条具体、可衡量的项目目标"],
  "boundaries": ["3 条项目边界/不做的事/前提假设"]
}`;
  const data = await llm.chatJson(LLM_SYSTEM, prompt, { maxTokens: 900 });
  return {
    ...rulePlan,
    projectType: typeof data.projectType === "string" && data.projectType.trim() ? data.projectType.trim() : rulePlan.projectType,
    keywords: asStringArray(data.keywords, rulePlan.keywords),
    goals: asStringArray(data.goals, rulePlan.goals),
    boundaries: asStringArray(data.boundaries, rulePlan.boundaries)
  };
}

async function researchWithLLM(input, plan, ruleResearch) {
  const resourceText = input.resources.length ? input.resources.map((r, i) => `${i + 1}. ${r}`).join("\n") : "（用户未提供资料）";
  const prompt = `项目类型：${plan.projectType}
项目主题：${input.title}
课程要求：${input.requirements || "（未填写）"}
已有资料：
${resourceText}

请对资料做研究性整理，并提出关键追问。严格按以下 JSON 返回：
{
  "sourceSummaries": [{"id":"R1","title":"资料标题","summary":"一句话摘要","use":"该资料的用途"}],
  "questions": ["3 条最该先澄清的关键问题"],
  "answerStrategy": "一句话说明智能体如何分步骤利用这些资料产出结果"
}`;
  const data = await llm.chatJson(LLM_SYSTEM, prompt, { maxTokens: 1200 });
  const sourceSummaries = Array.isArray(data.sourceSummaries) && data.sourceSummaries.length
    ? data.sourceSummaries.map((s, i) => ({
        id: String(s.id || `R${i + 1}`),
        title: String(s.title || `资料 ${i + 1}`).slice(0, 40),
        summary: String(s.summary || "").slice(0, 160),
        use: String(s.use || "用于需求依据")
      }))
    : ruleResearch.sourceSummaries;
  return {
    sourceCount: sourceSummaries.length,
    sourceSummaries,
    questions: asStringArray(data.questions, ruleResearch.questions),
    answerStrategy: typeof data.answerStrategy === "string" && data.answerStrategy.trim() ? data.answerStrategy.trim() : ruleResearch.answerStrategy
  };
}

async function riskWithLLM(input, plan, taskResult, ruleRisk) {
  const prompt = `项目主题：${input.title}
项目类型：${plan.projectType}
周期：${input.durationWeeks} 周
团队人数：${input.team.length}
资料条数：${input.resources.length}
任务数量：${taskResult.tasks.length}

请识别该学生项目最现实的风险（资料、范围、人员分工、外部集成、进度等）。严格按以下 JSON 返回：
{
  "risks": [{"level":"高/中/低","type":"风险类型","description":"风险描述","mitigation":"应对措施"}],
  "health": "可控 或 需要收敛范围"
}`;
  const data = await llm.chatJson(LLM_SYSTEM, prompt, { maxTokens: 1100 });
  const risks = Array.isArray(data.risks) && data.risks.length
    ? data.risks.map((r) => ({
        level: ["高", "中", "低"].includes(String(r.level).trim()) ? String(r.level).trim() : "中",
        type: String(r.type || "项目风险"),
        description: String(r.description || ""),
        mitigation: String(r.mitigation || "")
      }))
    : ruleRisk.risks;
  const health = data.health === "需要收敛范围" || risks.some((r) => r.level === "高") ? (data.health || "需要收敛范围") : "可控";
  return {
    score: Math.min(95, 35 + risks.length * 15),
    risks,
    health
  };
}

async function docWithLLM(input, plan, research, taskResult, riskResult, ruleDocs) {
  const topTasks = taskResult.tasks.slice(0, 6).map((t) => `${t.id} ${t.title}（${t.owner}，${t.deadline}）`).join("；");
  const riskBrief = riskResult.risks.map((r) => `[${r.level}]${r.type}`).join("、") || "暂无明显风险";
  const prompt = `请基于以下项目信息撰写交付文档。
项目主题：${input.title}
项目类型：${plan.projectType}
项目目标：${plan.goals.join("；")}
近期任务：${topTasks}
风险概要：${riskBrief}
健康状态：${riskResult.health}

严格按以下 JSON 返回（report 用 Markdown，包含 项目定位/工作流/近期任务/风险与应对 等小节）：
{
  "report": "完整 Markdown 项目报告字符串",
  "weekly": "一段周报文字",
  "defenseOutline": ["6 条答辩提纲要点"],
  "feishuText": "一段适合发到飞书群的项目同步通知（含项目名、类型、状态、任务数、下一步）"
}`;
  const data = await llm.chatJson(LLM_SYSTEM, prompt, { maxTokens: 2200, timeoutMs: 90_000 });
  return {
    report: typeof data.report === "string" && data.report.trim() ? data.report.trim() : ruleDocs.report,
    weekly: typeof data.weekly === "string" && data.weekly.trim() ? data.weekly.trim() : ruleDocs.weekly,
    defenseOutline: asStringArray(data.defenseOutline, ruleDocs.defenseOutline),
    feishuText: typeof data.feishuText === "string" && data.feishuText.trim() ? data.feishuText.trim() : ruleDocs.feishuText,
    feishuTableRows: ruleDocs.feishuTableRows,
    researchQuestions: research.questions
  };
}

async function taskDecompositionWithLLM(input, plan) {
  const prompt = `请把下面这个学生团队项目拆解成一份可执行的任务清单。要贴合项目本身，不要套用通用模板。
项目主题：${input.title}
项目类型：${plan.projectType}
应用场景：${input.scenario || "（未填写）"}
项目目标：${plan.goals.join("；")}
核心模块：${plan.modules.join("、")}
里程碑：${plan.milestones.map((m) => `第${m.week}周 ${m.name}`).join("；")}
团队成员：${input.team.join("、")}
周期：${input.durationWeeks} 周

要求：
- 任务数量与周期、团队规模匹配（一般 ${Math.max(6, input.durationWeeks)}~${input.durationWeeks * 2} 个）。
- 负责人只能从团队成员里选；按里程碑由前到后排列任务。
- dependencies 只能引用排在它前面的任务 id，禁止互相依赖。
严格按以下 JSON 返回：
{
  "tasks": [
    {"id":"T1","title":"具体任务","module":"所属模块","owner":"团队成员之一","week":1,"priority":"高/中/低","dependencies":[]}
  ]
}`;
  const data = await llm.chatJson(LLM_SYSTEM, prompt, { maxTokens: 1800 });
  if (!Array.isArray(data.tasks) || !data.tasks.length) {
    throw new Error("Qwen 未返回有效的任务数组。");
  }

  const team = input.team;
  const maxWeek = input.durationWeeks;
  // 第一遍：规整 id 与基本字段，并建立 id 映射（按返回顺序重排为 T1..Tn，保证依赖只能后向引用）。
  const idMap = new Map();
  const normalized = data.tasks.slice(0, 40).map((raw, index) => {
    const newId = `T${index + 1}`;
    if (raw && raw.id) idMap.set(String(raw.id).trim(), newId);
    return { raw: raw || {}, newId, index };
  });

  const tasks = normalized.map(({ raw, newId, index }) => {
    const title = String(raw.title || `任务 ${index + 1}`).trim().slice(0, 80);
    const module = String(raw.module || plan.modules[index % plan.modules.length] || "项目任务").trim();
    const owner = team.includes(String(raw.owner).trim()) ? String(raw.owner).trim() : team[index % team.length];
    const weekNum = Number.parseInt(raw.week, 10);
    const week = Number.isFinite(weekNum) ? Math.max(1, Math.min(weekNum, maxWeek)) : Math.min(index + 1, maxWeek);
    const priority = ["高", "中", "低"].includes(String(raw.priority).trim()) ? String(raw.priority).trim() : "中";
    // 依赖去环：映射到新 id，且只保留指向更靠前任务的依赖，确保结果是 DAG。
    const deps = Array.isArray(raw.dependencies)
      ? Array.from(new Set(
          raw.dependencies
            .map((d) => idMap.get(String(d).trim()))
            .filter((mapped) => mapped && Number.parseInt(mapped.slice(1), 10) < index + 1)
        ))
      : [];
    return makeTask(newId, title, module, owner, week, priority, deps);
  });

  return buildTaskResult(tasks);
}

// 单个环节安全调用 LLM：成功返回 {value, usedLLM:true}，失败降级返回 {value:fallback, usedLLM:false, error}。
async function safeStage(name, fallback, runner, trace) {
  try {
    const value = await runner();
    trace.push({ stage: name, usedLLM: true });
    return value;
  } catch (error) {
    trace.push({ stage: name, usedLLM: false, error: error.message });
    return fallback;
  }
}

// 异步主流程：默认使用 Qwen 增强，未配置 Key 时整条退回规则引擎。
async function runProjectOSAsync(rawInput, options = {}) {
  const useLLM = options.useLLM !== false && llm.isEnabled();

  if (!useLLM) {
    const ruleResult = runProjectOS(rawInput);
    ruleResult.meta.llm = { enabled: false, model: null, trace: [] };
    return ruleResult;
  }

  const input = normalizeInput(rawInput);
  const trace = [];

  const rulePlan = projectPlanningAgent(input);
  const plan = await safeStage("plan", rulePlan, () => planWithLLM(input, rulePlan), trace);

  const ruleResearch = researchAgent(input, plan);
  const research = await safeStage("research", ruleResearch, () => researchWithLLM(input, plan, ruleResearch), trace);

  // 任务拆解由 Qwen 依据项目动态生成；失败时降级回规则模板。依赖图、负载等结构化校验始终由代码兜底。
  const ruleTasks = taskDecompositionAgent(input, plan);
  const tasks = await safeStage("tasks", ruleTasks, () => taskDecompositionWithLLM(input, plan), trace);

  const ruleRisk = riskAgent(input, plan, tasks);
  const risks = await safeStage("risk", ruleRisk, () => riskWithLLM(input, plan, tasks, ruleRisk), trace);

  const ruleDocs = docAgent(input, plan, research, tasks, risks);
  const documents = await safeStage("documents", ruleDocs, () => docWithLLM(input, plan, research, tasks, risks, ruleDocs), trace);

  const llmStages = trace.filter((t) => t.usedLLM).length;
  const { model } = llm.getConfig();

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      version: "0.1.0",
      mode: llmStages > 0 ? "qwen-llm-agent" : "local-rule-agent",
      llm: { enabled: true, model, stagesUsingLLM: llmStages, trace }
    },
    input,
    plan,
    research,
    tasks,
    risks,
    documents
  };
}

module.exports = {
  runProjectOS,
  runProjectOSAsync,
  normalizeInput,
  projectPlanningAgent,
  researchAgent,
  taskDecompositionAgent,
  riskAgent,
  docAgent
};
