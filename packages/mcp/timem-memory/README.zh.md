# @deepseek-ai/dsh-timem-memory

[English](README.md) | 中文

TiMEM 长期记忆集成。一条插件条目同时挂载 TiMEM MCP 桥（通过 [`@deepseek-ai/dsh-mcp-client`](../mcp-client/README.zh.md)）并在 `ctx.skills` 上注册五个内置记忆 skill，让模型在桥工具可见时自动执行「每回合先搜记忆、再写记忆」的工作流。

## 用法

在 `cordis.yml` 中配置一条实例：

```yaml
- id: timem-memory
  name: '@deepseek-ai/dsh-timem-memory'
```

凭证在激活时从 `ctx.credentials` 解析，不写入任何配置文件：引用 `TiMEM_API_KEY` 解析出 TiMEM API 密钥，`TiMEM_USER_ID` 解析出 TiMEM 用户 id（两者均来自 TiMEM 控制台）。凭证提交变更后桥会自动重挂。

桥把 TiMEM 工具注册为 `mcp__timem__*`（`search_memories`、`create_memory`、规则学习集合、知识库集合），内置 skill 教模型何时调用它们。

## 配置项

| 字段 | 默认值 | 说明 |
|---|---|---|
| `serverName` | `timem` | 模型可见工具名的命名空间；`[A-Za-z0-9_-]{1,32}` |
| `url` | `https://api.timem.cloud/mcp` | TiMEM MCP 端点 |
| `apiKeyRef` | `TiMEM_API_KEY` | API 密钥的 `ctx.credentials` 引用 |
| `userIdRef` | `TiMEM_USER_ID` | 用户 id 的 `ctx.credentials` 引用 |
| `enableSkills` | `true` | 在 `ctx.skills` 上注册内置记忆 skill |
| `toolCallTimeoutMs` | `60000` | 透传给桥 |
| `failOnStartupError` | `false` | 透传给桥 |

## 行为

激活时插件解析两个凭证引用；API 密钥缺失时记录错误日志并跳过桥接，skill 保持注册。桥以 streamable HTTP 挂载，携带 `X-API-Key` 与 `X-TiMEM-User-Id` 请求头，随后执行一次性的 MCP `initialize` 握手并在日志中输出状态行（`self-check OK` 或 `self-check failed`），不阻塞激活。任一引用触发 `credentials/updated` 事件时，插件释放当前桥并按新凭证重新挂载。

## 消费的服务

| 服务 | 用途 |
|---|---|
| `ctx.credentials` | 解析 API 密钥与用户 id 引用 |
| `ctx.skills` | 注册五个内置 skill（runtime 层） |

## 模型体验

### 内置 skill

五个 runtime skill 进入模型可见目录：`timem-coding-memory`、`timem-general-memory`、`timem-writing-memory`、`timem-rule-learning`、`timem-knowledge`。每份正文自带可用性检查，缺少桥工具的主机会被提示跳过该工作流而不是猜测工具名。

### 桥工具

挂载的桥暴露与任何 `dsh-mcp-client` 实例相同的工具面；工具命名、token 开销与 KV 缓存行为见该包文档。

## 已知限制与待办

- **自检仅作提示** — 握手失败只记录警告、不拒绝激活，因此凭证配置错误表现为工具缺失而非启动失败。
- **skill 以内嵌常量发布** — 修改内置 skill 需要重新构建本包；注册表的 runtime 层允许同名的项目级或用户级文件按 rank 覆盖，因此本地副本会替换内置正文。
- **桥重挂会重跑发现** — 凭证变更替换桥实例，旧实例上正在进行的工具调用会失败而不是完成。
