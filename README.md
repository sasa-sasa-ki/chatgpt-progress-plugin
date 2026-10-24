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

## v0.6.1 — 会話右側Trayと省通信

Visual Inspector v0.3.7で実機成功したThread方式に合わせ、`progress.open`のUI resourceを`ui://progress/tray-v0.6.1.html`へ更新し、`fullscreen`専用を宣言。右側への実際の配置はChatGPTホスト依存で、Progressの実機試験は別途必要。

Developer mode/狭いパネルのレイアウトを補強し、既定の自動更新は省通信（15秒/60秒/180秒）に変更。必要時だけ「高応答」（5秒/15秒/60秒）へ切替可能。追加指示・手動更新・checkpointは維持し、DO既存データ構造や保存条件は不変更。詳細：[v0.6.1設計・回帰](docs/v0.6.1.md)。

## v0.6.2 — コンパクト表示・古い順のタイムライン・正本session依頼

初期表示を進捗バーと最新の作業要約だけに縮小。詳細表示では「進捗バー → 追加指示 → 時系列の詳細タイムライン」を優先し、診断・参照・チェックポイントを折りたたみへ移動。タイムラインは個別に開閉可能です。

正本session開始はチェックポイントと独立した専用ボタンで、既存の指示キューに開始依頼を保存します。正本への実保存と混同せず、AIが正本を確認し反映完了した後だけ適用済みとなります。コンパクト表示中は自動照会を最低180秒間隔に抑え、Cloudflareの既存DO保存形式とnamespaceを維持します。

ChatGPTの入力欄下への常時固定はホスト側のレイアウト仕様によるため未対応です。詳細: [v0.6.2設計・費用](docs/v0.6.2.md)。
