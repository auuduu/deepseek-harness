# Agent Note: TiMEM long-term memory integration

Status: implemented

English | [中文](2026-08-18-timem-memory.zh.md)

## Problem

The harness persists per-session state but has no cross-session, cross-project memory: durable project decisions, conventions, and preferences do not survive into later sessions. TiMEM provides a hosted memory service over MCP, and the harness already owns an MCP client bridge (`dsh-mcp-client`) and a skill registry (`dsh-skill`). The missing piece is an integration that turns those two building blocks into one installable unit: a TiMEM bridge whose credentials never appear in configuration, plus the workflow guidance that makes the model call the memory tools on the right turns.

## Decision

Ship one namespace plugin, `@deepseek-ai/dsh-timem-memory`, with two responsibilities.

Credentials resolve from `ctx.credentials` at activation. The plugin references `TiMEM_API_KEY` and `TiMEM_USER_ID` by name and passes the resolved values as streamable-HTTP headers to the mounted bridge. Configuration therefore carries references, not secrets, and a committed credential change re-mounts the bridge through the `credentials/updated` event. A one-shot MCP `initialize` handshake logs an install-time status line (`self-check OK` / `self-check failed`) without blocking activation, so a broken credential is diagnosable from the boot log.

The five bundled skills are embedded TypeScript constants registered on `ctx.skills` in the runtime layer (rank 250). Each body carries an availability check for the `mcp__timem__*` tools, so a host without the bridge skips the workflow instead of guessing tool names. Embedding as constants avoids asset plumbing in the build and the package tarball.

The package lives under `packages/mcp/` beside the bridge it mounts. It is not part of any shipped default bundle; hosts opt in with one `cordis.yml` entry.

## What we gave up

A config field for the credential references exists (`apiKeyRef` / `userIdRef`), but there is no per-skill opt-out list: `enableSkills` is all-or-nothing. A host that wants only some workflows can register its own runtime skills, which win over the bundled ones by rank, or disable the set and copy what it needs.

The bridge re-mount on credential change replaces the instance, so an in-flight tool call from the previous instance fails instead of completing. This matches the bridge's own HMR semantics and was accepted over queueing or draining tool calls for one event that fires on key rotation only.

The plugin does not verify the TiMEM user id against the API key during the self-check: the handshake proves transport and key, while an incorrect user id surfaces as per-tool authorization errors from the server.
