/**
 * 進捗UIの自動照会間隔。画面が閉じられたり、作業が完了した後は照会しない。
 * 途中介入・手動更新・MCPツール結果はポーリングとは独立して即時反映する。
 */
export const progressPollDelayMs = ({
  visible,
  selected,
  running,
  unchangedMs,
  failures,
  mode = "economy",
}: {
  visible: boolean;
  selected: boolean;
  running: boolean;
  unchangedMs: number;
  failures: number;
  mode?: "economy" | "responsive";
}): number | null => {
  if (!visible || !selected || !running) return null;

  // 通信失敗中の追加アクセスを抑制する。
  if (failures > 0) return Math.min(180_000, 30_000 * 2 ** Math.min(failures - 1, 3));

  // 省通信が標準。必要な場合だけ利用者が高応答モードを選ぶ。
  // 手動更新・途中介入・MCPツール結果は待機せず即時反映する。
  if (mode === "responsive") {
    if (unchangedMs < 60_000) return 5_000;
    if (unchangedMs < 5 * 60_000) return 15_000;
    return 60_000;
  }
  if (unchangedMs < 60_000) return 15_000;
  if (unchangedMs < 5 * 60_000) return 60_000;
  return 180_000;
};
