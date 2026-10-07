---
name: progress
description: Use Progress Plugin to record and display publishable work progress, sources, actions, findings, decision summaries, status, and next steps during long or tool-heavy ChatGPT work.
---

# Progress Plugin

Use this skill when an independent progress surface is useful, especially during
long research, Web browsing, GitHub implementation, Workspace work, file work,
or other multi-step tool use.

## Record

Record only information appropriate to show to the user:

- current phase and percentage
- concise work summary
- Web source URL/title or other source reference
- GitHub repository/path/action summary
- Workspace operation summary
- finding or result
- decision summary with an externally explainable reason
- status and next step

Never send private chain-of-thought, hidden reasoning, credentials, cookies,
tokens, secrets, or unnecessary private data to Progress.

## Event payload convention

ProgressのJSONは、機械可読な状態とユーザー向けの短い発話を同じeventに保持する。

- `summary`: Timelineへそのまま表示できる短い自然文。原則1〜2文で、日本語の普通の途中報告として書く。
- `detail`: 必要な場合だけ付ける簡潔な技術補足。ファイル、対象、検証結果などを入れ、長いログは入れない。
- `source` / `process`: URL、requestId、command、statusなど機械的に再利用する構造化情報を保持する。
- `phase` / `percent` / `next`: 現在位置と次工程を安定して表す。

`summary`へ内部推論を展開しない。ユーザーに通常の途中報告として説明できる内容だけを書く。

## Shared ASDK routing

Progress Pluginは検証済みshared ASDKを利用できる。Progress固有backendのcanonical endpointは
`workspace.sasanoha.dev/apps/progress/mcp` とする。

直接 `progress.*` toolが見える場合は直接利用する。shared ASDK側のDevelopment Toolkit gatewayだけが見える場合は、
`development_toolkit_backend_tools` で `appName="progress"` のtoolを確認し、
`development_toolkit_backend_call` から同じ `progress.*` toolを呼ぶ。

任意URLをgatewayへ渡したり、Progress Plugin自身へMCP server定義を埋め込んだりしない。

## Flow

1. Call `progress.start` near the start of a multi-step run.
2. Call `progress.event` at meaningful milestones.
3. Call `progress.source` after a source materially informs the work.
4. Use `progress.current` when current state is requested.
5. Call `progress.finish` when the run completes, fails, or is cancelled.
6. Open `progress.open` when the user wants the thread-side timeline.

Do not log every trivial tool call. Prefer semantic milestones.

## Process integration

Workspace App / Development Toolkit で外部 process を扱う場合は、process を別系統の進捗として扱わず同じ Progress run に接続する。

- `process.exec` / `workspace_process_execute` / `workspace_node_execute` / `workspace_powershell_execute` には明示的な `requestId` を付ける。
- 実行開始・状態確認・完了・失敗・cancel の各時点で `progress.process` を同じ `requestId` で記録する。
- durable Task がある場合は `taskId` も併記する。
- 実行中の確認には `process.status` / `workspace_process_status`、列挙には `process.list`、停止には `process.cancel` または `task.cancel` を使う。
- Node.js と PowerShell の引数配列は省略・再解釈せず、そのまま process event の `args` に記録する。
- `stdout` / `stderr` / `exitCode` / `signal` は取得できた場合、その process event に保存する。

これにより、Progress Plugin は process 実行の proxy にはならず、Workspace backend と共有した識別子による observability surface として機能する。

## External tools

Progress cannot assume passive observation of Web, GitHub, Workspace, or another
Plugin. After meaningful external work, explicitly report a compact event.

Progress is an observability side-channel, not a proxy. If it is unavailable,
continue the user's primary task normally.
