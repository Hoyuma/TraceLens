import { useCallback, useEffect, useRef, useState } from 'react';
import { getScenario, patchScenario } from '../shared/db';
import { EVT_CHANGED } from '../shared/messages';
import { CHECKLIST_ITEMS, CHECKLIST_NOTE_MAX, checklistCounts, checklistEntry, setChecklistEntry } from '../shared/checklist';
import type { ChecklistId, ChecklistStatus, Scenario } from '../shared/types';
import { t } from './i18n';
import { useChanged } from './common';
import { Help } from './Help';

const STATUSES: ChecklistStatus[] = ['unchecked', 'recorded', 'not-applicable', 'unverifiable'];

/**
 * 調査の確認リスト。記録パネル（記録を終えた直後）とレビュー画面（AIに渡す）で同じものを使う。
 * 状態はその場で保存し、メモは入力が止まってから保存する。保存は項目ごと（ほかの画面で付けた項目を消さない）。
 * 保存したら、開いているほかの画面（パネル・レビュー画面）へ変更を知らせる（出力が古い内容にならないように）。
 * 画面を閉じる・シナリオを切り替えるときは、保存待ちのメモを元のシナリオへ書いてから外す。
 * ページ自体を閉じるとき（タブ・パネルを閉じる）は React の後始末が呼ばれないため、ページが隠れた時点で書く
 * （閉じる直前の書き込みが最後まで終わる保証はない。docs/decisions.md 判断 67）。
 * 保存が済んだメモの下書きは外し、ほかの画面で書かれた新しい内容が見えるようにする（保存の間に書き足した分は残す）。
 */
export function Checklist({ scenarioId, open = true, onChanged }: { scenarioId: string; open?: boolean; onChanged?: () => void }) {
  const [sc, setSc] = useState<Scenario | null>(null);
  const [notes, setNotes] = useState<Partial<Record<ChecklistId, string>>>({});
  const timers = useRef<Partial<Record<ChecklistId, number>>>({});
  /** 保存待ちのメモ（どのシナリオのものか） */
  const pending = useRef<{ scenarioId: string; notes: Partial<Record<ChecklistId, string>> }>({ scenarioId, notes: {} });
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const load = useCallback(() => { void getScenario(scenarioId).then((s) => setSc(s ?? null)); }, [scenarioId]);
  useChanged(load);

  const write = useCallback(async (sid: string, id: ChecklistId, p: { status?: ChecklistStatus; note?: string }) => {
    const next = await patchScenario(sid, (s) => { s.checklist = setChecklistEntry(s.checklist, id, p); });
    chrome.runtime.sendMessage({ t: EVT_CHANGED }).catch(() => {});
    onChangedRef.current?.();
    return next;
  }, []);
  /** 保存が済んだ下書きを外す（保存の間に書き足していたら残す） */
  const settle = useCallback((sid: string, id: ChecklistId, v: string) => {
    if (pending.current.scenarioId !== sid) return;
    setNotes((n) => { if (n[id] !== v) return n; const { [id]: _done, ...rest } = n; return rest; });
  }, []);
  /** 保存待ちのメモをすべて書く（タイマーは止める） */
  const flush = useCallback(() => {
    const pd = pending.current;
    for (const x of Object.values(timers.current)) clearTimeout(x);
    timers.current = {};
    pending.current = { scenarioId: pd.scenarioId, notes: {} };
    for (const [id, note] of Object.entries(pd.notes)) void write(pd.scenarioId, id as ChecklistId, { note }).then(() => settle(pd.scenarioId, id as ChecklistId, note as string));
  }, [write, settle]);

  // ページを閉じる・隠すときにも書く（タブやパネルを閉じても React の後始末は呼ばれない）
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', onHide); };
  }, [flush]);

  // シナリオを切り替える前・画面を閉じる前に、保存待ちのメモを元のシナリオへ書く
  useEffect(() => {
    pending.current = { scenarioId, notes: {} };
    setNotes({});
    load();
    return flush;
  }, [scenarioId, load, flush]);
  if (!sc) return null;

  const save = async (id: ChecklistId, p: { status?: ChecklistStatus; note?: string }) => {
    const next = await write(scenarioId, id, p);
    if (next && next.id === scenarioId) setSc(next);
  };
  const setNote = (id: ChecklistId, v: string) => {
    setNotes((n) => ({ ...n, [id]: v }));
    pending.current.notes[id] = v;
    clearTimeout(timers.current[id]);
    timers.current[id] = window.setTimeout(() => { delete pending.current.notes[id]; delete timers.current[id]; void save(id, { note: v }).then(() => settle(scenarioId, id, v)); }, 400);
  };
  const c = checklistCounts(sc);

  return (
    <details className="plain checklist" data-testid="checklist" open={open}>
      <summary>{t('chk.title')} <span className="small muted" data-testid="checklist-counts">{t('chk.counts', { u: c.unchecked, r: c.recorded, n: c['not-applicable'], x: c.unverifiable })}</span> <Help topic="checklist" /></summary>
      <div className="small muted" style={{ margin: '2px 0 6px' }}>{t('chk.lead')}</div>
      <ul className="chk">
        {CHECKLIST_ITEMS.map((it) => {
          const e = checklistEntry(sc, it.id);
          return (
            <li key={it.id} data-testid="checklist-item" data-id={it.id} data-status={e.status}>
              <div className="small">{t(`chk.${it.id}` as const)}</div>
              <div className="row" style={{ gap: 4 }}>
                <select data-testid="checklist-status" style={{ width: 'auto' }} value={e.status} aria-label={t('chk.statusAria')} onChange={(ev) => void save(it.id, { status: ev.target.value as ChecklistStatus })}>
                  {STATUSES.map((s) => <option key={s} value={s}>{t(`chk.s.${s}` as const)}</option>)}
                </select>
                <input data-testid="checklist-note" className="grow" maxLength={CHECKLIST_NOTE_MAX} value={notes[it.id] ?? e.note ?? ''} placeholder={t('chk.notePh')} onChange={(ev) => setNote(it.id, ev.target.value)} />
              </div>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
