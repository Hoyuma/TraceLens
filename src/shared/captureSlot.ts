// 画面取得の枠の判定（純粋関数）。captureVisibleTab は毎秒 2 回まで（MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND）。
// 押下時の画面は待てない（待つと押下時の画面ではなくなる）。一方、操作後の最初の 1 枚を待たせると、
// 次の操作やページ遷移で取得できなくなる。そこで、画面変化のたびの撮り直しだけを後回しにする。
//  - press:  枠が空いていればすぐ取得する。空いていなければ取得しない（呼び出し側で理由を残す）
//  - shot:   手順の最初の 1 枚。続けて取得するときの間隔だけを空ける
//  - retake: 取得済みの手順の撮り直し。前の取得から枠の時間を空け、次の押下のために 1 枠を残す
//  - scan:   ページ全体の取得。間隔は shot と同じ

export type CaptureKind = 'press' | 'shot' | 'retake' | 'scan';
export interface CaptureRecord { atMs: number; kind: CaptureKind }

/** 毎秒 2 回の上限を数える長さ。1 秒に余裕を足す */
export const CAPTURE_WINDOW_MS = 1_100;
export const CAPTURE_MAX_IN_WINDOW = 2;
/** 押下時以外の取得を続けるときの間隔 */
export const CAPTURE_INTERVAL_MS = 600;

/** 取得できるまでの時間(ms)。0 なら今すぐ取得できる。 */
export function captureWaitMs(kind: CaptureKind, history: readonly CaptureRecord[], nowMs: number): number {
  const recent = history.filter((h) => h.atMs + CAPTURE_WINDOW_MS > nowMs).sort((a, b) => a.atMs - b.atMs);
  let until = nowMs;
  if (recent.length >= CAPTURE_MAX_IN_WINDOW) until = recent[recent.length - CAPTURE_MAX_IN_WINDOW].atMs + CAPTURE_WINDOW_MS;
  if (kind !== 'press') {
    const gap = kind === 'retake' ? CAPTURE_WINDOW_MS : CAPTURE_INTERVAL_MS;
    for (const h of recent) if (h.kind !== 'press') until = Math.max(until, h.atMs + gap);
  }
  return Math.max(0, until - nowMs);
}
