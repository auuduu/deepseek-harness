# Agent Note：TiMEM 长期记忆集成

Status: implemented

[English](2026-08-18-timem-memory.md) | 中文

## 问题

harness 持久化了会话内状态，但没有跨会话、跨项目的记忆：持久化的项目决策、约定和偏好无法延续到之后的会话。TiMEM 通过 MCP 提供托管记忆服务，而 harness 已有 MCP 客户端桥（`dsh-mcp-client`）和 skill 注册表（`dsh-skill`）。缺的是一个把这两块积木组装成一个可安装单元的集成：凭证绝不进入配置文件的 TiMEM 桥，加上让模型在正确的回合调用记忆工具的工作流指引。

## 决策

交付一个命名空间插件 `@deepseek-ai/dsh-timem-memory`，承担两项职责。

凭证在激活时从 `ctx.credentials` 解析。插件按名称引用 `TiMEM_API_KEY` 与 `TiMEM_USER_ID`，把解析出的值作为 streamable-HTTP 请求头传给挂载的桥。因此配置只携带引用而非密钥，凭证提交变更会通过 `credentials/updated` 事件重挂桥。一次性的 MCP `initialize` 握手在不阻塞激活的前提下输出安装期状态行（`self-check OK` / `self-check failed`），使凭证错误可以从启动日志中诊断。

五个内置 skill 以内嵌 TypeScript 常量形式注册到 `ctx.skills` 的 runtime 层（rank 250）。每份正文自带对 `mcp__timem__*` 工具的可用性检查，缺少桥的主机会跳过工作流而不是猜测工具名。以常量内嵌避免了构建与 npm 包里的资源搬运。

包位于 `packages/mcp/`，与其挂载的桥相邻。它不属于任何发布默认 bundle；宿主用一条 `cordis.yml` 条目选择加入。

## 放弃的东西

凭证引用有配置字段（`apiKeyRef` / `userIdRef`），但没有逐 skill 的选择列表：`enableSkills` 是全有或全无。只想要部分工作流的宿主可以注册自己的 runtime skill（按 rank 胜过内置的），或者禁用整组并复制所需内容。

凭证变更时的桥重挂会替换实例，因此旧实例上正在进行的工具调用会失败而不是完成。这与桥自身的 HMR 语义一致；为了一个仅在换密钥时触发的事件而做排队或排空工具调用，被判定为不值得。

自检不校验 TiMEM 用户 id 与 API 密钥的对应关系：握手证明传输与密钥可用，错误的用户 id 会以服务器侧的单工具授权错误显现。
