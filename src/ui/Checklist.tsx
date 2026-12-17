import { useCallback, useEffect, useRef, useState } from 'react';
import { getScenario, patchScenario } from '../shared/db';
import { CHECKLIST_ITEMS, CHECKLIST_NOTE_MAX, checklistCounts, checklistEntry, setChecklistEntry } from '../shared/checklist';
import type { ChecklistId, ChecklistStatus, Scenario } from '../shared/types';
import { t } from './i18n';
import { useChanged } from './common';
import { Help } from './Help';

const STATUSES: ChecklistStatus[] = ['unchecked', 'recorded', 'not-applicable', 'unverifiable'];

/**
 * 調査の確認リスト。記録パネル（記録を終えた直後）とレビュー画面（AIに渡す）で同じものを使う。
 * 状態はその場で保存し、メモは入力が止まってから保存する。保存は項目ごと（ほかの画面で付けた項目を消さない）。
 */
export function Checklist({ scenarioId, open = true, onChanged }: { scenarioId: string; open?: boolean; onChanged?: () => void }) {
  const [sc, setSc] = useState<Scenario | null>(null);
  const [notes, setNotes] = useState<Partial<Record<ChecklistId, string>>>({});
  const timers = useRef<Partial<Record<ChecklistId, number>>>({});
  const load = useCallback(() => { void getScenario(scenarioId).then((s) => setSc(s ?? null)); }, [scenarioId]);
  useEffect(() => { setNotes({}); load(); }, [load]);
  useChanged(load);
  useEffect(() => () => { for (const x of Object.values(timers.current)) clearTimeout(x); }, []);
  if (!sc) return null;

  const save = async (id: ChecklistId, p: { status?: ChecklistStatus; note?: string }) => {
    const next = await patchScenario(scenarioId, (s) => { s.checklist = setChecklistEntry(s.checklist, id, p); });
    if (next) setSc(next);
    onChanged?.();
  };
  const setNote = (id: ChecklistId, v: string) => {
    setNotes((n) => ({ ...n, [id]: v }));
    clearTimeout(timers.current[id]);
    timers.current[id] = window.setTimeout(() => void save(id, { note: v }), 400);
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
