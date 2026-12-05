# OpenDesign Go 接入配置指南

本指南面向使用 `chinese-novelist-skill` 的 Agent Harness 用户（如 Codex CLI、OpenCode、Aider 及其他 OpenAI 兼容客户端），提供 [OpenDesign Go](https://go.open-design.ai/) 的最小化接入配置。

## 基础参数

| 配置项 | 填写值 |
| --- | --- |
| Provider 名称 | `OpenDesign Go` |
| Base URL | `https://amr-link.open-design.ai/v1` |
| 推荐模型 | `deepseek-v4.1-flash` |
| 获取 API Key | [OpenDesign Cloud Dashboard](https://open-design.ai/cloud/dashboard) |
| 官方文档 | [OpenDesign Cloud API 文档](https://open-design.ai/help/cloud-api/) |

---

## 1. 通用环境变量（OpenAI 兼容客户端 / Aider）

支持标准 OpenAI 环境变量的客户端可直接配置：

```bash
export OPENAI_BASE_URL="https://amr-link.open-design.ai/v1"
export OPENAI_API_KEY="YOUR_OPENDESIGN_GO_API_KEY"
export OPENAI_MODEL="deepseek-v4.1-flash"
```

---

## 2. Codex CLI (`~/.codex/config.toml`)

```toml
model_provider = "opendesign-go"
model = "deepseek-v4.1-flash"

[model_providers.opendesign-go]
name = "OpenDesign Go"
base_url = "https://amr-link.open-design.ai/v1"
env_key = "OPENDESIGN_GO_API_KEY"
wire_api = "chat"
```

使用前在终端导出密钥：

```bash
export OPENDESIGN_GO_API_KEY="YOUR_OPENDESIGN_GO_API_KEY"
```

---

## 3. OpenCode (`opencode.json`)

```json
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "opendesign-go": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "OpenDesign Go",
      "options": {
        "baseURL": "https://amr-link.open-design.ai/v1",
        "apiKey": "{env:OPENDESIGN_GO_API_KEY}"
      },
      "models": {
        "deepseek-v4.1-flash": {
          "name": "DeepSeek V4.1 Flash"
        }
      }
    }
  },
  "model": "opendesign-go/deepseek-v4.1-flash"
}
```

---

## 4. 连通性自检

配置完成后，可用以下命令确认模型列表与对话接口可达：

```bash
# 查询可用模型
curl -sS https://amr-link.open-design.ai/v1/models \
  -H "Authorization: Bearer ${OPENDESIGN_GO_API_KEY}"

# 测试对话补全
curl -sS https://amr-link.open-design.ai/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ${OPENDESIGN_GO_API_KEY}" \
  -d '{
    "model": "deepseek-v4.1-flash",
    "messages": [{"role": "user", "content": "回复 OK"}],
    "max_tokens": 16
  }'
```

更多模型列表与接口参数详见 [OpenDesign Cloud API 文档](https://open-design.ai/help/cloud-api/)。
