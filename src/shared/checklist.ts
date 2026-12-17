// 調査の確認リスト: 記録した操作だけでは抜けやすい画面の状態を、人が「記録した / 該当しない / 確かめられない」で確かめる。
// - 項目は業務に依らない一般的なもの（原則 1）。業務固有の項目は持たない。
// - 状態は人が付ける。TraceLens は記録から自動で判定しない（推測で埋めない。原則 18）。未設定は「未確認」。
// - 出力の文言は言語設定で変えない（ここの日本語を使う）。画面の文言は辞書（chk.*）にある。
import type { ChecklistEntry, ChecklistId, ChecklistStatus, Scenario } from './types';

export const CHECKLIST_ITEMS: readonly { id: ChecklistId; label: string }[] = [
  { id: 'initial', label: '初めて開いたとき（入力する前）の画面' },
  { id: 'existing', label: '入力済み・登録済みのデータがあるときの画面' },
  { id: 'validation', label: '入力に誤りがあるとき（未入力・形式の違い）の表示' },
  { id: 'success', label: '保存・登録が終わったときの表示' },
  { id: 'failure', label: '保存・登録ができなかったときの表示（重複・通信の失敗など）' },
  { id: 'undo', label: '取消・削除・やり直しの操作' },
  { id: 'dependent', label: 'ほかの入力によって選択肢や表示が変わる箇所' },
  { id: 'many', label: '件数が多いとき（明細の追加・ページ送り）' },
];

export const CHECKLIST_STATUS_LABEL: Record<ChecklistStatus, string> = {
  unchecked: '未確認', recorded: '記録した', 'not-applicable': '該当しない', unverifiable: '確かめられない',
};

export const CHECKLIST_NOTE_MAX = 500;

/** 項目の状態（未設定は未確認） */
export function checklistEntry(s: Pick<Scenario, 'checklist'>, id: ChecklistId): ChecklistEntry {
  return s.checklist?.[id] ?? { status: 'unchecked' };
}

/** 項目ごとの数 */
export function checklistCounts(s: Pick<Scenario, 'checklist'>): Record<ChecklistStatus, number> {
  const out: Record<ChecklistStatus, number> = { unchecked: 0, recorded: 0, 'not-applicable': 0, unverifiable: 0 };
  for (const it of CHECKLIST_ITEMS) out[checklistEntry(s, it.id).status]++;
  return out;
}

/** 状態とメモを変えた checklist を返す（未確認でメモもない項目は持たない） */
export function setChecklistEntry(cur: Scenario['checklist'], id: ChecklistId, p: Partial<ChecklistEntry>): Scenario['checklist'] {
  const prev = cur?.[id] ?? { status: 'unchecked' as const };
  const next: ChecklistEntry = { ...prev, ...p };
  const note = (next.note ?? '').slice(0, CHECKLIST_NOTE_MAX);
  const out = { ...(cur ?? {}) };
  if (next.status === 'unchecked' && !note.trim()) delete out[id];
  else out[id] = { status: next.status, ...(note.trim() ? { note } : {}) };
  return Object.keys(out).length ? out : undefined;
}

/** 出力用の行（Markdown） */
export function checklistMd(s: Pick<Scenario, 'checklist'>): string[] {
  const L = ['| 項目 | 状態 | メモ |', '|---|---|---|'];
  const cell = (x: string) => x.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  for (const it of CHECKLIST_ITEMS) {
    const e = checklistEntry(s, it.id);
    L.push(`| ${it.label} | ${CHECKLIST_STATUS_LABEL[e.status]} | ${e.note?.trim() ? cell(e.note) : '（未記入）'} |`);
  }
  return L;
}

/** 出力用の構造（steps.json） */
export function checklistJson(s: Pick<Scenario, 'checklist'>) {
  return CHECKLIST_ITEMS.map((it) => { const e = checklistEntry(s, it.id); return { id: it.id, label: it.label, status: e.status, statusLabel: CHECKLIST_STATUS_LABEL[e.status], note: e.note ?? null }; });
}
