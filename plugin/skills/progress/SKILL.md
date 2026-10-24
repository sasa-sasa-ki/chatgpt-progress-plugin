---
name: progress
description: Always initialize and display Progress Plugin at the beginning of every conversation when available, then record publishable progress, actions, findings, decisions, status, and next steps.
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
- `app`: そのeventで実際に利用したアプリ、Plugin、connector、または主要tool surfaceの表示名を入れる。例: `Workspace App`, `GitHub`, `Web`, `Development Toolkit Plugin`。分かる場合は省略しない。
- `phase` / `percent` / `next`: 現在位置と次工程を安定して表す。

`summary`へ内部推論を展開しない。ユーザーに通常の途中報告として説明できる内容だけを書く。

## Shared ASDK routing

Progress Pluginは検証済みshared ASDKを利用できる。Progress固有backendのcanonical endpointは
`workspace.sasanoha.dev/apps/progress/mcp` とする。

直接 `progress.*` toolが見える場合は直接利用する。shared ASDK側のDevelopment Toolkit gatewayだけが見える場合は、
`development_toolkit_backend_tools` で `appName="progress"` のtoolを確認し、
`development_toolkit_backend_call` から同じ `progress.*` toolを呼ぶ。

任意URLをgatewayへ渡したり、Progress Plugin自身へMCP server定義を埋め込んだりしない。

## Conversation initialization

When this skill is available, treat Progress as an always-on conversation surface rather than an opt-in tool.

- On every new conversation, initialize one Progress run before the first substantive response or tool call, even if the user did not explicitly mention Progress.
- Immediately call `progress.open` after `progress.start`; do not wait for the user to click or request the Timeline.
- Keep one run for the same conversation unless the user clearly starts an unrelated task that deserves a separate run.
- If a run for the current conversation already exists, use `progress.current({ runId })` -> `progress.open({ runId })` instead of starting a duplicate. Use only the runId recorded in this conversation, never the globally latest run.
- Never call `progress.open` without `runId`. It intentionally opens an unselected view to prevent another chat's progress from appearing. `progress.current` without `runId` is a legacy global-latest read, not a way to recover the current chat's run.
- If the current conversation's runId cannot be recovered, start a separate run; do not guess a runId from another conversation.
- The App requests `pip` automatically after connecting when the host advertises `pip` in `availableDisplayModes`; otherwise it remains inline. The host controls the actual placement, and there is no standard `sidebar` / right-pane display mode to force.
- Do not suppress Progress merely because the conversation is short. The user explicitly prefers Progress to appear for all conversations when this Plugin is available.

## Flow

1. Call `progress.start` before the first substantive tool call of a multi-step run.
2. Immediately call `progress.open` with the returned `runId` before substantive work begins. This is required whenever Progress is being used; do not wait for the user to ask for the Timeline.
3. When resuming an existing run, call `progress.current({ runId })` and then `progress.open({ runId })` with the runId from this conversation before continuing substantive work.
4. Record `progress.event` for every externally meaningful state transition, not only large milestones.
5. Call `progress.source` after a source materially informs the work.
6. Use `progress.current` for additional state readback when needed.
7. Call `progress.finish` when the run completes, fails, or is cancelled.

The thread-side Timeline is part of Progress initialization, not an optional presentation step. `progress.start` without the immediately following `progress.open` is incomplete initialization because the host may keep the Timeline hidden otherwise.

## Interruption and resume

User interruption, correction, reprioritization, cancellation, or a tool/runtime interruption is itself a Progress state change.

- When an interruption is observed, immediately record a `status` or `decision` event describing the visible change and the new next step.
- If execution is paused between tool calls and the interruption cannot be recorded before control returns, make the interruption event the first Progress write on resume.
- Resume an existing run with `progress.current({ runId })` -> `progress.open({ runId })` -> a concise `status` event stating that work has resumed and what changed.
- Preserve the same `runId` unless the user clearly starts a separate task.
- Do not silently overwrite the old plan after an interruption; record the changed phase, percent, or `next` field so the Timeline shows the transition.

## Fine-grained visibility

Prefer frequent, compact events so the Timeline reflects what is happening while work is in progress. Record at least the following state changes when they occur:

- file create / patch / replace / delete and the affected path
- external tool or process start, completion, failure, cancellation, retry, or timeout
- queued -> claimed -> running -> success/failure transitions for CI, jobs, or durable tasks
- branch creation/switch, commit, push, merge, deploy, or release
- validation/check/test/build start and result
- a source or inspection that changes the plan or reveals a relevant finding
- a change of phase, percent, next step, scope, or target caused by new information
- user interruption, correction, reprioritization, and subsequent resume

Use `progress.process` for process lifecycle snapshots and `progress.event` for the surrounding human-readable state changes. Pure reads that do not change state and do not produce a useful finding may be omitted, but when in doubt prefer a short event over hiding visible work.

## Current activity and canonical session requests

- 工程の開始・切替時は `phase` または `action` で、今何を確認・調査しているかを日本語で報告する。終了した操作を進行中と偽らず、現在の報告と次の工程は分ける。
- UIの「正本sessionを開始」ボタンは `【正本session開始依頼 / Progress UI】` で始まる `progress.instruction.submit` 指示を保存する。クリック自体は正本への書込みではない。
- `progress.instructions` でこの依頼を受け取ったら、現行memorizer-dataのauthority gate、sessionの重複、対象projectを確認して保存する。保存後のreadbackが成立した場合だけ `progress.instruction.ack({ status: "applied" })` とする。開始できない場合は理由を付け `rejected` にする。未確認のうちは `queued` / `received` のままにする。
- 追加のCloudflare定期監視・保存基盤を作らず、既存の指示キューを流用する。

## Publishable reasoning summaries

Progress should also expose the explainable parts of decision-making so the user can understand why the work is moving in a particular direction. This is a user-facing reasoning summary, not private chain-of-thought.

Record compact `reasoning`, `decision`, `finding`, or `status` events when useful for any of the following:

- the current interpretation of the problem or constraint
- hypotheses being tested and what evidence would confirm or reject them
- candidate approaches and the practical trade-offs between them
- why one approach was selected over another
- why the next tool call, inspection, edit, test, or retry is useful
- uncertainty, confidence, or missing information that materially affects the plan
- a newly discovered constraint and how it changes the plan
- evidence that changes an earlier assumption
- the concise rationale behind a decision before carrying it out

`reasoning` はユーザー向けに公開可能な「思考要約」として使う。単なる結論だけでなく、確認している前提、比較中の選択肢、観測した根拠、何が次の判断を左右するかまで `detail` に具体的に書く。`decision` は選択結果と、その選択を採った主要理由・却下した代替案・制約・期待効果を `detail` に十分詳しく書く。

Prefer concrete, externally explainable language such as `AとBを比較し、既存構成への変更が小さいためAを採用する` or `この失敗は実装エラーではなくrunner待機と判断したため、次はstatusを再確認する`. Do not emit hidden chain-of-thought, token-by-token deliberation, private scratch work, or speculative internal monologue. The goal is to make the work understandable and auditable without exposing private reasoning.

For substantial decisions, emit the reasoning summary before the action when possible, then emit the result afterward. If new evidence changes the decision, record that change explicitly rather than silently replacing the earlier explanation.

### Decision display contract

`decision` events are visually emphasized in the Timeline and should be written differently from ordinary status events:

- `summary`: write the decision or conclusion itself as a clear headline. Keep it self-contained and readable without opening the detail.
- `detail`: write the deeper explanation shown in the collapsible decision panel. Include the main criteria, relevant alternatives, evidence, constraints, practical trade-offs, and why the selected option won.
- Keep `detail` structured as concise prose rather than hidden scratch work. It may be substantially more detailed than ordinary event detail when the decision is important.
- Do not put routine implementation chatter into a `decision`; use `action`, `status`, or `process` for those.
- Prefer fewer, larger decisions with meaningful reasoning over many tiny decision events. Fine-grained operational changes should still be logged separately.

When a decision materially changes later, emit a new `decision` with the new conclusion and explain in `detail` what evidence changed the earlier choice.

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


## v0.3 / v0.4 / v0.5 live activity and UI intervention

The user can submit an additional instruction from the Progress App without
using the ChatGPT stop button. The App saves the request to the durable inbox
associated with the explicit `runId`; this is **not** an immediate platform
interrupt or a new chat turn.

- Call `progress.instructions({ runId })` at natural work boundaries, especially
  after external tool/process completion and before starting the next phase.
- For each `queued` item: inspect its exact text and call
  `progress.instruction.ack({ runId, instructionId, status: "received" })`
  when actually read. Adjust remaining work as appropriate without discarding
  completed work. Only after the requested change is actually incorporated, use
  `status: "applied"`; if not possible, use `status: "rejected"` with a concise reason.
- Do not claim receipt or application before a successful acknowledgement.
  The UI distinguishes queued / received / applied / rejected.
- Keep the active chat proceeding normally; do not call a stop/cancel function
  merely because an extra instruction arrives. Existing safety, platform and
  authority rules still apply to instructions supplied through the App.
- The user-facing UI can show activity from explicit Process/Progress events.
  Absence of new events is an observation gap, **not proof of execution failure**.
- Use `progress.checkpoint.save` at durable milestones, before risky changes,
  or when interruption is likely. Include verified completed work, remaining
  work, next concrete action and minimal return coordinates. For recovery use
  `progress.checkpoint.list({ runId })` and reconcile with current actual state.
- An App request does not cause the model to poll in mid-generation; the
  assistant must fetch the inbox. Never promise hard real-time receipt.

### v0.5 delivery semantics

- On every natural task boundary, read `progress.instructions({ runId })` for this conversation's explicitly bound run. Do not select globally latest progress data.
- The UI may retry uncertain submissions using an identical `clientRequestId`; treat the persisted instruction ID as the unique item. Never double-apply an instruction because it was retransmitted.
- `queued` means stored but not yet fetched. `received` means the assistant acknowledged reading it, not applying it. `applied` requires the requested action to have actually been incorporated.
- UI may show outstanding instruction counts and an aging indicator; this does not prove the assistant is blocked or that an underlying process has failed.
- The UI cannot synchronously interrupt a model generation. Poll at phase transitions and external tool-result boundaries to keep intervention latency reasonable.

### Rebaseline progress when intervention changes scope

When a new UI instruction materially expands, reduces, or reprioritizes the remaining work, recompute the visible progress from verified completed work and the new scope. The percentage is not required to increase monotonically: lower it when there is meaningful newly added work; raise it when work is removed or completed. Do not invent precision or change the number merely because a message arrived.

- Publish a `progress.event` of kind `decision` or `status` with the old/new percentages, what changed in scope, and a concise user-facing reason. Update `phase` and `next` if the plan changed.
- Preserve existing completed work, tool receipts and checkpoints. Do not silently erase history or suggest earlier work became undone.
- On a minor clarification that does not change estimated workload, retain the percentage and record the clarified next action only if useful.
- Acknowledge `received` before acting and `applied` only after the adjustment/request is actually incorporated.

### v0.6 distinguish connection, telemetry, and actual execution

- Progress `progress.current` success proves only Progress API reachability; it does not confirm Workspace, the ChatGPT model, or an external process is still running.
- When a Progress widget has failed reads or no new events, report the connection/feed condition as such. Never label a process stopped based only on stale telemetry.
- For an external Workspace Task or process, obtain the **specific** taskId/requestId status from the execution authority (for example `workspace_task_status` with a known taskId), then report the result via `progress.process` or a descriptive `progress.event`. Do not use unbounded `task.list` or invent execution outcomes.
- Treat explicit completed/failed/cancelled execution reports as last-known evidence. When a prior running report becomes old, say current state is unknown and request a fresh status. Do not turn successful connection recovery into an assertion that the underlying task has restarted.
- Preserve the user-selected runId. Source truth remains in Workspace/CI/process authorities, while Progress is the observation UI.
