# ChatGPT Progress Plugin

ChatGPTの長時間作業について、会話本文とは独立して「現在どこまで進んだか」
「何を参照したか」「どの外部操作を行ったか」「次に何をするか」を表示するための
小規模なPrivate Plugin / MCP App projectです。

## Current status

2026-10-05 bootstrap:

- thin Plugin package: source implemented
- Progress MCP tools: source implemented
- conversation/thread UI: source implemented
- local MemoryProgressStore + Cloudflare Durable Object persistence: implemented
- App identity / ASDK binding: not provisioned yet
- Plugin release: blocked until a real App identity exists
- deployment target: internal Cloudflare Worker behind `workspace.sasanoha.dev/apps/progress/*`
- Worker deploy dry-run: success
- CI: workspace-ci

## Structure

```text
plugin/                 thin Plugin package
  plugin.json
  .app.json             empty until real App ID exists
  .codex-plugin/
  skills/progress/

app/                    Progress MCP App
  src/server/           MCP tools + store
  src/app/              thread UI
  src/shared/           contracts
  mcp-app.html

scripts/
  bind-app.mjs
  check-plugin.mjs
```

The Plugin package does not contain `mcp.json` or `.mcp.json`.

## Progress tools

- `progress.start`
- `progress.event`
- `progress.source`
- `progress.current`
- `progress.finish`
- `progress.open`
- `progress.list` (App-only helper)

The tools accept only publishable summaries. Private internal reasoning is outside
the project's scope.

## Local verification

```powershell
npm run bootstrap
npm run verify
```

A release check deliberately fails while the App binding is empty:

```powershell
npm run check:plugin -- --release
```

Once a verified Progress App ID exists:

```powershell
npm run bind:app -- asdk_app_xxxxx
npm run check:plugin -- --release
```

## Next gate

1. validate source locally
2. validate through workspace-ci
3. commit and push the bootstrap
4. deploy the internal Progress Worker and Workspace App path router
5. register `https://workspace.sasanoha.dev/apps/progress/mcp` as the Progress App surface
6. bind the real App ID and release the thin Plugin
7. verify Web/GitHub/Workspace events in normal Chat
