"use strict";

const crypto = require("crypto");

function sign(timestamp, secret) {
  const stringToSign = `${timestamp}\n${secret}`;
  return crypto.createHmac("sha256", secret).update(stringToSign).digest("base64");
}

function buildTextMessage(text, options = {}) {
  const payload = {
    msg_type: "text",
    content: {
      text
    }
  };
  if (options.secret) {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    payload.timestamp = timestamp;
    payload.sign = sign(timestamp, options.secret);
  }
  return payload;
}

function buildCardMessage(result, options = {}) {
  const riskText = result.risks.risks.length
    ? result.risks.risks.map((risk) => `**${risk.level}** ${risk.type}：${risk.mitigation}`).join("\n")
    : "暂无明显风险";
  const payload = {
    msg_type: "interactive",
    card: {
      config: {
        wide_screen_mode: true
      },
      header: {
        template: result.risks.health === "可控" ? "green" : "orange",
        title: {
          tag: "plain_text",
          content: `ProjectOS AI：${result.input.title}`
        }
      },
      elements: [
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: `**项目类型**：${result.plan.projectType}\n**健康状态**：${result.risks.health}\n**任务数量**：${result.tasks.tasks.length}`
          }
        },
        {
          tag: "hr"
        },
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: `**风险与建议**\n${riskText}`
          }
        }
      ]
    }
  };
  if (options.secret) {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    payload.timestamp = timestamp;
    payload.sign = sign(timestamp, options.secret);
  }
  return payload;
}

function resolveWebhookConfig(options = {}) {
  const webhookUrl = String(options.webhookUrl || process.env.FEISHU_WEBHOOK_URL || "").trim();
  const secret = String(options.secret || process.env.FEISHU_WEBHOOK_SECRET || "").trim();
  return { webhookUrl, secret };
}

function validateWebhookUrl(webhookUrl) {
  if (!webhookUrl) return;
  let parsed;
  try {
    parsed = new URL(webhookUrl);
  } catch {
    throw new Error("飞书 Webhook URL 格式不正确。");
  }

  const allowedHosts = ["open.feishu.cn", "open.larksuite.com"];
  if (parsed.protocol !== "https:" || !allowedHosts.includes(parsed.hostname)) {
    throw new Error("Webhook 必须是飞书官方 HTTPS 地址。");
  }

  if (!parsed.pathname.includes("/open-apis/bot/")) {
    throw new Error("Webhook 路径不像飞书自定义机器人地址。");
  }
}

async function sendWebhook(payload, webhookUrl) {
  if (!webhookUrl) {
    return {
      ok: false,
      simulated: true,
      message: "未配置 FEISHU_WEBHOOK_URL，已生成模拟飞书消息。"
    };
  }
  validateWebhookUrl(webhookUrl);

  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  const text = await response.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Keep raw text for non-JSON responses.
  }
  return {
    ok: response.ok,
    status: response.status,
    body
  };
}

module.exports = {
  sign,
  buildTextMessage,
  buildCardMessage,
  resolveWebhookConfig,
  validateWebhookUrl,
  sendWebhook
};
