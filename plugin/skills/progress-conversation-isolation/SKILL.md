---
name: progress-conversation-isolation
description: Always preserve a conversation-specific Progress runId when opening, resuming or refreshing the Progress Plugin, and never confuse parallel ChatGPT chats.
---

# Progress のチャット分離（0.2.7）

この skill は既存の `progress` skill を補足し、チャットごとの進捗が混ざらないようにする。

- チャットごとに固有の `runId` を保持する。別チャットの `runId` を流用しない。
- 新規チャットでは `progress.start` で `runId` を取得し、必ず `progress.open({ runId })` でそのチャットを表示する。
- 再開時の `progress.current` と `progress.open` には、そのチャットで既に記録した明示的な `runId` を渡す。
- `progress.current` 引数なしは全チャット横断の最新 run を返す旧仕様であり、現在のチャットの特定には決して利用しない。
- `progress.open` 引数なしは、混線を避けるため未選択画面を開く。開かない場合やチャット側のIDが不明な場合は、他チャットの記録から推測せず、このチャット用の run を作成する。
- 思考要約や判断理由は、公開可能な短い説明に限定する。非公開の内部推論は記録しない。
- 更新イベントはそのチャットの runId に追加する。進捗更新で別チャットのタイムラインを上書きしない。
