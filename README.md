# ChatGPT Progress Plugin

ChatGPTの長時間作業について、会話本文とは独立して「現在どこまで進んだか」
「何を参照したか」「どの外部操作を行ったか」「次に何をするか」を表示するための
小規模なPrivate Plugin / MCP App projectです。

## Current status

2026-10-07 implementation state:

- thin Plugin package: implemented
- Progress MCP tools: implemented, including `progress.process`
- event model: structured JSON + short user-facing `summary` + optional technical `detail`
- conversation/thread UI: implemented
- local MemoryProgressStore + Cloudflare Durable Object persistence: implemented
- shared ASDK binding: configured with the verified Development Toolkit shared App
- Progress backend target: `workspace.sasanoha.dev/apps/progress/mcp`
- Workspace App path router + `PROGRESS_APP` service binding: implemented in source
- Development Toolkit shared-ASDK gateway: implemented in the concurrent Workspace App source; deployment/E2E remains a release gate
- CI authority: workspace-ci, run once after implementation is complete

## Structure

```text
plugin/                 thin Plugin package
  plugin.json
  .app.json             verified shared ASDK dependency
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
- `progress.process`
- `progress.current`
- `progress.finish`
- `progress.open`
- `progress.list` (App-only helper)

The tools accept only publishable information. `summary` is written as a short
natural sentence for direct display, while `detail`, `source`, and `process` keep
concise technical or structured context. Private internal reasoning is outside the
project's scope.

## Local verification

```powershell
npm run bootstrap
npm run verify
```

The Plugin is bound to the verified shared ASDK dependency used by the
Development Toolkit Plugin factory. Release validation is therefore expected to pass
once the package and gateway contract are valid:

```powershell
npm run check:plugin -- --release
```

A separate Progress-specific ASDK identity is not required for the ordinary private
Plugin workflow.

## v0.5 UI intervention reliability

- Verified server instruction IDs and saved-state readback before confirming UI submission.
- Retry uncertain submissions with the same clientRequestId, preserving typed text.
- Separate queued/received counters and distinguish a stale observation from an execution failure.
- Prevent duplicate UI submit while in-flight; Ctrl+Enter / Cmd+Enter sends.
- See [v0.5 notes](docs/v0.5.md) for verification and limitations.

## Next gate

1. validate the merged Progress source locally
2. deploy/update the internal Progress Worker
3. allow the concurrent Workspace App 0.7.x work to settle, then verify its Development Toolkit gateway reaches `progress`
4. run one explicit workspace-ci validation against the completed Progress head
5. commit and push the Progress implementation
6. create/update the USER / PRIVATE Plugin through Plugin Creator
7. verify Web/GitHub/Workspace/process events and Timeline behavior in a fresh normal Chat
