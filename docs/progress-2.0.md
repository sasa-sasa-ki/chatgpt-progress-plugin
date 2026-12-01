# Progress 2.0 — 作業記憶と復元
## Authority
Progress は短期作業状態の authority。正本 (memorizer-data) は長期記録、Workspace の実状態・receipt は実行結果の authority。Progress は未確認の外部処理を完了・失敗と断定せず、実行エンジンや推論への割込機構ではない。認可済み Private App の既存境界を維持する。保存するのは公開可能な作業報告・再開座標のみ。会話原文、資格情報、非公開推論、不要な第三者情報は保存しない。
## Contract
- 新規作業: progress.plan.start(runId UUID, title, goal, ordered plan[id,title,weight], optional sessionRef)。同じ ID の再送は同一 plan の場合だけ受理。progress.open(runId) で右側 UI を選択する。
- progress.step: requestId UUID、expected revision、owner lease、action。begin は先頭未完了工程のみ・次の具体的操作必須。complete は実証済みの結果を要求し、未反映指示・未確定委任があると拒否。進捗率は完了工程の重み/総重み。最後の工程の完了が終端。replan は理由付きで未開始工程のみ置換し、既完了/実行中は保持する。
- 指示は queued -> received -> applied/rejected。UI は clientRequestId を保持して再送、サーバー保存を読み戻す。受領と適用は別。新しい指示は revision を進める。sync で受信し、step ack で記録、未処理の間は新工程を開始・完了できない。外部処理中の強制割込は保証しない。
- pause は次の操作を必須とし、境界ごとに checkpoint を保存。restore.list(query) は明示的な横断検索、restore(runId) は read-only。候補が複数なら選択してから復元。旧案件は read-only の引継ぎ材料として参照し、必要に応じ明示的な v2 follow-up を開始。
- resume は実環境の照合結果、最新 revision、次の操作を要求し、新 lease を発行する。古い lease や古い owner の再送を拒否。公開 UI/current/restore に lease を露出しない。所有権は協調上の契約であり ChatGPT の chat identity や外部プロセスを強制停止するものではない。実際の書き込みの重複排除は Workspace Task ID/receipt を使用する。
- sessionRef は既存正本の検証済み session path または context ID。新規作業/復元の際は Memorizer で正本憲章・既存 session を確認し、節目で session_checkpoint により追記、remote_status を確認してリンクする。Progress が正本を無条件に上書きすることはない。正本保存の失敗時も短期 checkpoint を保持する。
- 初期上限: 30 stages, 400 operation receipts, 100 instructions/processes, D1 JSON 1.8 MB/run。上限超過は黙って削除せず拒否。長期案件は同一 sessionRef の後続 run を作る。旧 schema のイベントは既存互換性を保持。
## Storage and migration
旧実装は global DO の snapshot 全体を保存する。D1 では各 run を独立した row に格納し、SQL の revision 条件付き UPDATE の影響行数で競合を検出する。読取のみでは書込ゼロ。再送が既に確定していれば書込ゼロ。D1 の 2 MB row limit を超えないよう 1.8 MB を明示上限とし、容量超過の旧 run があれば無言の切捨てをせず切替を停止する。
1. 旧 Worker/DO を稼働させたまま、専用 D1 を作成し migrations/0001_progress.sql を適用。DB ID と binding PROGRESS_DB を確認。まだ設定しない。
2. 本番切替前に旧 snapshot の件数・容量・復元手順と課金計測を確認し、旧デプロイメント/DO を保持する。候補環境で import・競合・復元の試験を実行する。
3. 明示的に PROGRESS_BACKEND=migrate で deploy。最初の MCP call で既存 global DO に内部専用 POST を送る。旧 writer を凍結、run を既存 ID のまま挿入して逐次 readback、全件数照合、最後に readiness marker を書く。途中失敗なら 503/エラーとして止め、ready を発行しない。複数の移行要求は DO が直列化する。
4. ready 後は直接 D1 で MCP 処理。DO を経由しない。旧 DO binding/class は復元資料として残し、物理削除はしない。確認後 PROGRESS_BACKEND=d1 を選択できる。
5. D1 に書込みが開始された後に旧 DO に戻すことは split-brain になるため禁止。復旧時は D1 を正とした前進修正、または書込みを停止したうえで検証済みの逆移行を設計する。移行失敗時も凍結を自動解除せず、partial D1 と旧 snapshot を照合する。
## UI/費用
右側 thread tray の既存 resource URI を保ち、新旧 URI を配信。候補一覧は明示的なクリックで host へ user message を送る。host 未対応なら ID の手動指定を表示。未選択/非表示/完了/中断の自動ポーリングを停止。既存 economy 15/60/180 秒と backoff を維持し、コンパクト表示は 180 秒以上。UI は revision が古い結果を表示しない。D1 row read/write と Workers request を Analytics で検証し、課金ゼロは実測前に約束しない。
## Release gates
- npm run verify (plugin check, TypeScript, unit/MCP/SQLite adapter test, build)、workspace-ci の独立実行。
- 実 Cloudflare D1/Workers を使用した staging import、全件照合、rollback rehearsal、Cloudflare Analytics。
- Plugin/Development Toolkit の direct tool inventory を更新し、USER/PRIVATE と shared ASDK binding を維持。新規チャットで候補一覧/選択/ワンターン復元/旧チャットの更新拒否/途中指示を実際に確認。
- 本番の DB provision・migration・release はこの設計の検証とは別の gate。コードのテスト成功だけで本番反映済みとはしない。

## 2026-12-01 migration hardening
- Dedicated D1 binding in wrangler config; default d1, initial deployment explicitly overrides legacy and then migrate. Once ready, never deploy a pre-migration worker.
- Migration reads raw durable snapshot (not pruned view), preserves the original DO, verifies each row and count, stores migration_report with source count/active/SHA-256 before readiness.
- If and only if readiness absent, an explicit legacy-recovery deployment can unfreeze the old writer. Reconcile partial D1 rows before any new migration; do not overwrite them. Never use recovery after ready.
- Local workerd rehearsal: npm run build:ui in app or npm run build, then node scripts/rehearse-d1-cutover.mjs; isolated synthetic 50 runs, failure/recovery, exact digest, no-DO restart. No production data in test.
