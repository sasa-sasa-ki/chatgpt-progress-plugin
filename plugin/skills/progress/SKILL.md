---
name: progress
description: Plan, display, checkpoint and resume publishable work across chats with explicit Progress run identity, instruction delivery and Memorizer sessions.
---

# Progress 2.0
作業状態は chat ではなく明示的な runId で識別する。進捗表示・復元は現在の依頼に沿う。内部推論、会話原文、資格情報、不要な個人情報は保存しない。Progress は実行環境の代わりではない。

## 入口
- Progress だけの指定、案件のない再開依頼: progress.restore.list。複数候補なら選択画面または短い案件名リストを提示。別チャットの最新 run を勝手に選ばない。
- 案件名を含む継続依頼: restore.list(query) で照合。一意なら同じターンで restore(runId) -> 正本・実状態照合 -> step resume -> open(runId) -> 続行。曖昧なら選択を求める。
- 新しい作業: plan.start に一意の UUID、目的、重み付き工程表。即 open(runId)。利用可能な場合は正本の current authority と既存 session を確認し、検証済み sessionRef を結び付ける。
- 直接 progress.* がない場合は Development Toolkit の backend_tools(appName="progress") で現行 tool schema を確認し backend_call で実行。旧 tool しかなければ後述の互換運用を明示する。

## 工程境界
plan.start / step / sync の戻り値の workflow.revision, lease, instructions を保持。lease は作業者内のみで扱い、チャット表示や正本へ保存しない。
1. 各外部操作前に step begin (active stageId, nextAction, requestId UUID, revision, lease)。checkpoint を確定させる。
2. tool の実行・結果確認。長い処理は小粒の durable Task に分け、実 taskId/requestId を step record(process) で保存。必要なら sync で追加指示を確認。
3. instructions が queued なら step ack(received)。実際に適用/拒否した後に根拠を付けて ack(applied/rejected)。未処理の指示がある間は工程移行をしない。
4. step complete は実測 evidence 必須。未確定の外部処理は receipt と Git 状態を照合。次の工程は自動算出。計画変更は step replan (未開始工程のみ, 理由)。
5. 中断・利用枠接近・タイムアウトでは step pause(nextAction, context)。保存済みか読戻しを確認。状態が不明なら二重書込みをせず sync/restore。
6. 途中で表示を更新する。追加指示の即時割込は保証しない。旧 chat の lease が失効したら、本人の新しい引継ぎ指示なしに takeover しない。

## 正本 session
長い作業は開始・実装/検証・引継ぎの節目で Memorizer の現行憲章と session route を確認。既存 session を再利用し、session_checkpoint を現行 HEAD/Revision 付きで行い、remote_status の verified を確認する。検証済み session path/context ID のみ step record(sessionRef) に結び付ける。自動的に session を探して保存することを通常手順とし、常時バックグラウンド書込みや無条件の正本上書きをしない。失敗時は Progress checkpoint と未完了理由を保持し報告。

## 復元
restore は情報取得のみ。旧チャットの中断やツールタイムアウトだけで外部処理の失敗を推定しない。新チャットでは正本 current gate、session、repo/branch/HEAD、外部 Task receipt、現在の指示を照合。step resume に最新 revision、evidence、nextAction を渡し、新しい lease で再開。古い lease や requestId は再利用しない。未知の外部操作を自動再送しない。
旧 run は restore で文脈を取得し、必要なら同一 sessionRef で v2 follow-up を明示的に開始する。旧 run の計画を推定で確定しない。

## 互換運用
旧 tool のみの場合は progress.start(next 必須として扱う) -> open(明示 runId) -> event(next を毎回明示) -> instructions/ack -> checkpoint.save -> finish。現在の runId を保持し、引数なし current でチャットを特定しない。右側 thread tray は host が対応する配置を利用し、表示成功を捏造しない。記録は公開可能な事実、短い作業要約、参照、判断結果、次の操作のみ。
