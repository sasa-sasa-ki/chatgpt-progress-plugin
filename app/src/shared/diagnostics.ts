import type { ProgressEvent, ProgressRun } from "./types.js";

export type ConnectionState = "checking" | "connected" | "reconnecting" | "disconnected" | "offline" | "unknown";
export type ActivityState = "unselected" | "recent" | "stale" | "terminal";
export type ProcessEvidence = "reported-running" | "unverified-running" | "completed" | "failed" | "cancelled";

export type DiagnosticInput = {
  run: ProgressRun | null;
  browserOnline: boolean;
  consecutiveFailures: number;
  lastProgressReadAt?: number;
  /** 省通信モードの意図的な待機は切断と誤判定しない。 */
  connectionStaleAfterMs?: number;
  now: number;
};

export type ProcessDiagnostic = {
  requestId: string;
  command: string;
  evidence: ProcessEvidence;
  label: string;
  observedAt: string;
  ageMs: number;
};

export type ProgressDiagnostic = {
  connection: { state: ConnectionState; label: string; detail: string };
  activity: { state: ActivityState; label: string; detail: string; lastEventAt?: string };
  processes: ProcessDiagnostic[];
};

// A successful Progress read proves only that Progress was reachable.
// It does not establish whether ChatGPT, Workspace, or a child process is running.
export const diagnoseProgress = ({
  run, browserOnline, consecutiveFailures, lastProgressReadAt, connectionStaleAfterMs = 15_000, now,
}: DiagnosticInput): ProgressDiagnostic => {
  const freshnessMs = 90_000;
  const progressReadAgeMs = lastProgressReadAt === undefined ? Infinity : Math.max(0, now - lastProgressReadAt);
  const connection: ProgressDiagnostic["connection"] = !browserOnline
    ? { state: "offline", label: "端末のネットワークがオフライン", detail: "ブラウザ側の接続を確認できません。外部処理が停止した証拠ではありません。" }
    : consecutiveFailures >= 3
      ? { state: "disconnected", label: "Progressに接続できません", detail: "Progressの読み取りが連続して失敗しています。実行基盤の状態は不明です。" }
      : consecutiveFailures > 0
        ? { state: "reconnecting", label: "Progress再接続中", detail: "一時的な読み取り失敗が発生しています。実行基盤の停止とは区別します。" }
        : lastProgressReadAt === undefined
          ? { state: "checking", label: "Progress接続確認中", detail: "このチャットのrunを取得してから状態を判断します。" }
          : progressReadAgeMs > connectionStaleAfterMs
            ? { state: "unknown", label: "Progress接続状態が不明", detail: "予定された更新間隔を超えてProgressの応答を確認できていません。実行基盤の停止とは区別します。" }
            : { state: "connected", label: "Progressの接続を確認", detail: "Progress APIの読み取りに成功しています。WorkspaceやChatGPTの動作は別途確認が必要です。" };

  const relevantEvents = (run?.events ?? []).filter((event) => event.app !== "Progress Plugin");
  const latestActivity = relevantEvents.at(-1);
  const latestActivityAt = latestActivity?.timestamp ?? run?.startedAt;
  const activityAgeMs = latestActivityAt === undefined ? Infinity : now - Date.parse(latestActivityAt);
  const activity: ProgressDiagnostic["activity"] = !run
    ? { state: "unselected", label: "作業が未選択です", detail: "progress.openでこのチャットのrunを選択してください。" }
    : run.status !== "running"
      ? { state: "terminal", label: `作業記録: ${run.status}`, detail: "Progressに記録された終了状態です。個別の外部処理は下の最終報告を確認してください。", lastEventAt: latestActivityAt }
      : activityAgeMs >= freshnessMs || !Number.isFinite(activityAgeMs)
        ? { state: "stale", label: "活動報告が途絶えています", detail: "90秒以上新しい作業報告がありません。接続が正常でも処理停止の証拠にはなりません。", lastEventAt: latestActivityAt }
        : { state: "recent", label: "最近の活動報告があります", detail: "作業イベントが最近記録されました。実際の実行継続は別途検証が必要です。", lastEventAt: latestActivityAt };

  const latestByRequest = new Map<string, ProgressEvent>();
  for (const event of run?.events ?? []) {
    if (event.process) latestByRequest.set(event.process.requestId, event);
  }
  const processes = [...latestByRequest.values()].reverse().map((event): ProcessDiagnostic => {
    const process = event.process!;
    const ageMs = Math.max(0, now - Date.parse(event.timestamp));
    if (process.status === "running") {
      const old = ageMs >= freshnessMs || !Number.isFinite(ageMs);
      return {
        requestId: process.requestId,
        command: process.command,
        evidence: old ? "unverified-running" : "reported-running",
        label: old ? "実行中との最終報告・現在は未確認" : "実行中との直近報告",
        observedAt: event.timestamp,
        ageMs,
      };
    }
    const label = process.status === "completed" ? "完了の報告あり"
      : process.status === "failed" ? "失敗の報告あり"
        : "キャンセルの報告あり";
    return {
      requestId: process.requestId,
      command: process.command,
      evidence: process.status,
      label,
      observedAt: event.timestamp,
      ageMs,
    };
  });

  return { connection, activity, processes };
};
