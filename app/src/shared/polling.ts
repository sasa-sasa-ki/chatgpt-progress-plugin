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
}: {
  visible: boolean;
  selected: boolean;
  running: boolean;
  unchangedMs: number;
  failures: number;
}): number | null => {
  if (!visible || !selected || !running) return null;

  // 失敗中は連続アクセスを避ける（15秒→30秒→60秒）。
  if (failures > 0) return Math.min(60_000, 15_000 * 2 ** Math.min(failures - 1, 2));

  // 更新直後は体感速度を維持し、変化のない画面は段階的に間引く。
  if (unchangedMs < 60_000) return 5_000;
  if (unchangedMs < 5 * 60_000) return 15_000;
  return 60_000;
};
