---
name: progress-conversation-isolation
description: Explicit run identity and lease across ChatGPT conversations; no accidental cross-chat takeover.
---

# Progress の作業分離
- 新規作業は新しい runId。継続は利用者の指示に従い restore.list/restore で明示選択した runId に限定。
- restore は read-only、resume は正本・実状態の照合後に最新 revision で新 lease を取得する。古い owner は停止し、利用者の新しい指示なしに再取得しない。
- progress.open は明示 ID、progress.current も明示 ID。引数なし current の global-latest は復元手段ではない。
- 旧チャットの外部 Task を無条件に再送しない。既存 receipt / 実 Git 状態を照合する。
- 旧 Progress のみ見える場合は既存 ID を明示的に扱い、v2 契約を実行したと主張しない。
