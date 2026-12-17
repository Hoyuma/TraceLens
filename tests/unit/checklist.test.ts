// 調査の確認リスト: 状態の保存（項目ごと）、出力（scenario.md・steps.json・実装依頼・README）、画面での操作。
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { CHECKLIST_ITEMS, CHECKLIST_NOTE_MAX, checklistCounts, checklistJson, setChecklistEntry } from '../../src/shared/checklist';
import { buildExport } from '../../src/shared/export';
import { getScenario, patchScenario, putScenario } from '../../src/shared/db';
import { mkArtifacts, mkProject, mkScenario, mkStep, renderStub } from './fixtures';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const listeners = new Set<(m: unknown) => void>();
(globalThis as { chrome?: unknown }).chrome = {
  runtime: { onMessage: { addListener: (f: (m: unknown) => void) => { listeners.add(f); }, removeListener: (f: (m: unknown) => void) => { listeners.delete(f); } }, sendMessage: vi.fn(async () => undefined), getManifest: () => ({ version: '0.1.0' }) },
  storage: { session: { get: async () => ({}) }, onChanged: { addListener: () => undefined, removeListener: () => undefined } },
};

describe('状態の保存', () => {
  it('未確認でメモもない項目は持たない。メモは上限で切る。ほかの項目は残す', () => {
    let c = setChecklistEntry(undefined, 'success', { status: 'recorded' });
    c = setChecklistEntry(c, 'failure', { status: 'unverifiable', note: 'テスト環境では失敗を起こせない' });
    expect(c).toEqual({ success: { status: 'recorded' }, failure: { status: 'unverifiable', note: 'テスト環境では失敗を起こせない' } });
    c = setChecklistEntry(c, 'success', { status: 'unchecked' });
    expect(c).toEqual({ failure: { status: 'unverifiable', note: 'テスト環境では失敗を起こせない' } });
    c = setChecklistEntry(c, 'undo', { note: 'x'.repeat(CHECKLIST_NOTE_MAX + 10) });
    expect(c?.undo).toEqual({ status: 'unchecked', note: 'x'.repeat(CHECKLIST_NOTE_MAX) });
    expect(setChecklistEntry({ undo: { status: 'unchecked', note: 'a' } }, 'undo', { note: ' ' })).toBeUndefined();
  });
  it('数は全項目を数え、未設定は未確認', () => {
    expect(checklistCounts({ checklist: { success: { status: 'recorded' }, many: { status: 'not-applicable' } } })).toEqual({ unchecked: CHECKLIST_ITEMS.length - 2, recorded: 1, 'not-applicable': 1, unverifiable: 0 });
    expect(checklistJson({}).every((x) => x.status === 'unchecked' && x.statusLabel === '未確認' && x.note === null)).toBe(true);
  });
});

describe('出力', () => {
  it('scenario.md に全項目を出し、未設定は「未確認」、メモのないものは「（未記入）」。メモにも置換を適用する。実装依頼には未確認・確かめられない項目を載せる', async () => {
    const scenario = mkScenario('scn_1', { checklist: { success: { status: 'recorded', note: '手順 12（山田）' }, failure: { status: 'unverifiable', note: '山田の環境では起こせない' }, many: { status: 'not-applicable' } } });
    const s1 = mkStep(1);
    const r = await buildExport({ project: mkProject(), scenario, steps: [s1], artifacts: mkArtifacts(s1), rules: [{ id: 'r1', find: '山田', replaceWith: '〔氏名〕', enabled: true }], exportedAt: 'x', toolVersion: '0', renderImage: renderStub });
    const text = (p: string) => r.files.find((f) => f.path === p)!.text!;
    const md = text('scenario.md');
    expect(md).toContain('## 調査の確認リスト');
    expect(md).toContain('| 保存・登録が終わったときの表示 | 記録した | 手順 12（〔氏名〕） |');
    expect(md).toContain('| 保存・登録ができなかったときの表示（重複・通信の失敗など） | 確かめられない | 〔氏名〕の環境では起こせない |');
    expect(md).toContain('| 件数が多いとき（明細の追加・ページ送り） | 該当しない | （未記入） |');
    expect(md).toContain('| 初めて開いたとき（入力する前）の画面 | 未確認 | （未記入） |');
    const req = text('implementation-request.md');
    expect(req).toContain('- 保存・登録ができなかったときの表示（重複・通信の失敗など）: 確かめられない（〔氏名〕の環境では起こせない）');
    expect(req).toContain('- 初めて開いたとき（入力する前）の画面: 未確認');
    expect(req).not.toContain('保存・登録が終わったときの表示: ');
    expect(['既存実装を確認してから変更する', 'ハードコードしない', '状態条件で待機', '開発指示とは扱わない', '推測で確定しない', '重複登録を防ぐ'].every((k) => req.includes(k))).toBe(true);
    const sj = JSON.parse(text('steps.json'));
    expect(sj.checklist.find((x: { id: string }) => x.id === 'failure')).toMatchObject({ status: 'unverifiable', statusLabel: '確かめられない', note: '〔氏名〕の環境では起こせない' });
    expect(text('README.md')).toContain(`調査の確認リスト: 未確認 ${CHECKLIST_ITEMS.length - 3} 件 / 確かめられない 1 件 / 記録した 1 件 / 該当しない 1 件`);
    expect(r.files.filter((f) => f.text).map((f) => f.text).join('\n')).not.toContain('山田');
  });
});

describe('画面', () => {
  let root: ReturnType<typeof createRoot>;
  const flush = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const q = (sel: string) => document.querySelector(sel) as HTMLElement;
  beforeAll(async () => {
    await putScenario(mkScenario('scn_c'));
    document.body.innerHTML = '<div id="r"></div>';
    const { Checklist } = await import('../../src/ui/Checklist');
    root = createRoot(document.getElementById('r')!);
    await act(async () => { root.render(createElement(Checklist, { scenarioId: 'scn_c' })); });
    await flush();
  });
  afterAll(() => { root.unmount(); document.body.innerHTML = ''; });

  it('全項目を未確認で表示し、状態を選ぶとその場で保存する', async () => {
    expect(document.querySelectorAll('[data-testid="checklist-item"]')).toHaveLength(CHECKLIST_ITEMS.length);
    const sel = q('[data-id="success"] [data-testid="checklist-status"]') as HTMLSelectElement;
    await act(async () => { sel.value = 'recorded'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    expect((await getScenario('scn_c'))?.checklist).toEqual({ success: { status: 'recorded' } });
    expect(q('[data-testid="checklist-counts"]').textContent).toContain(`未確認 ${CHECKLIST_ITEMS.length - 1}`);
  });

  it('メモは入力が止まってから保存し、ほかの画面で付けた項目を消さない', async () => {
    // ほかの画面（記録パネル）で別の項目を付けた
    await patchScenario('scn_c', (s) => { s.checklist = setChecklistEntry(s.checklist, 'many', { status: 'not-applicable' }); });
    const note = q('[data-id="failure"] [data-testid="checklist-note"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(note, '起こせない');
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect((await getScenario('scn_c'))?.checklist?.failure).toBeUndefined();
    await flush(600);
    expect((await getScenario('scn_c'))?.checklist).toEqual({ success: { status: 'recorded' }, many: { status: 'not-applicable' }, failure: { status: 'unchecked', note: '起こせない' } });
  });
});

describe('画面: 保存待ちのメモと、ほかの画面への知らせ', () => {
  const flush = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const typeNote = async (id: string, v: string) => {
    const el = document.querySelector(`[data-id="${id}"] [data-testid="checklist-note"]`) as HTMLInputElement;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); });
  };

  it('メモを書いてすぐ画面を閉じても、元のシナリオに保存する', async () => {
    await putScenario(mkScenario('scn_u'));
    document.body.innerHTML = '<div id="r2"></div>';
    const { Checklist } = await import('../../src/ui/Checklist');
    const root = createRoot(document.getElementById('r2')!);
    await act(async () => { root.render(createElement(Checklist, { scenarioId: 'scn_u' })); });
    await flush();
    await typeNote('undo', '閉じる直前');
    await act(async () => { root.unmount(); });
    await flush(50);
    expect((await getScenario('scn_u'))?.checklist?.undo).toEqual({ status: 'unchecked', note: '閉じる直前' });
  });

  it('シナリオを切り替えても、保存待ちのメモは元のシナリオに保存し、切り替え先には書かない', async () => {
    await putScenario(mkScenario('scn_a')); await putScenario(mkScenario('scn_b'));
    document.body.innerHTML = '<div id="r3"></div>';
    const { Checklist } = await import('../../src/ui/Checklist');
    const root = createRoot(document.getElementById('r3')!);
    await act(async () => { root.render(createElement(Checklist, { scenarioId: 'scn_a' })); });
    await flush();
    await typeNote('many', 'A のメモ');
    await act(async () => { root.render(createElement(Checklist, { scenarioId: 'scn_b' })); });
    await flush(600);
    expect((await getScenario('scn_a'))?.checklist?.many?.note).toBe('A のメモ');
    expect((await getScenario('scn_b'))?.checklist).toBeUndefined();
    await act(async () => { root.unmount(); });
  });

  it('保存したら、ほかの画面へ変更を知らせる', async () => {
    await putScenario(mkScenario('scn_n'));
    document.body.innerHTML = '<div id="r4"></div>';
    const { Checklist } = await import('../../src/ui/Checklist');
    const root = createRoot(document.getElementById('r4')!);
    await act(async () => { root.render(createElement(Checklist, { scenarioId: 'scn_n' })); });
    await flush();
    const send = chrome.runtime.sendMessage as unknown as ReturnType<typeof vi.fn>;
    send.mockClear();
    const sel = document.querySelector('[data-id="initial"] [data-testid="checklist-status"]') as HTMLSelectElement;
    await act(async () => { sel.value = 'recorded'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
    expect(send).toHaveBeenCalledWith({ t: 'evt:changed' });
    await act(async () => { root.unmount(); });
  });
});

describe('画面: ページを閉じるときと、ほかの画面で書かれたメモ', () => {
  const flush = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const noteEl = (id: string) => document.querySelector(`[data-id="${id}"] [data-testid="checklist-note"]`) as HTMLInputElement;
  const typeNote = async (id: string, v: string) => {
    const el = noteEl(id);
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); });
  };

  it('ページを閉じる（pagehide）ときに、保存待ちのメモを書く（React の後始末は呼ばれない）', async () => {
    await putScenario(mkScenario('scn_p'));
    document.body.innerHTML = '<div id="r5"></div>';
    const { Checklist } = await import('../../src/ui/Checklist');
    const root = createRoot(document.getElementById('r5')!);
    await act(async () => { root.render(createElement(Checklist, { scenarioId: 'scn_p' })); });
    await flush();
    await typeNote('validation', '閉じる直前のメモ');
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    await flush(50);
    expect((await getScenario('scn_p'))?.checklist?.validation?.note).toBe('閉じる直前のメモ');
    await act(async () => { root.unmount(); });
  });

  it('保存が済んだメモは、ほかの画面で書き換えられたら新しい内容を表示する', async () => {
    await putScenario(mkScenario('scn_m'));
    document.body.innerHTML = '<div id="r6"></div>';
    const { Checklist } = await import('../../src/ui/Checklist');
    const root = createRoot(document.getElementById('r6')!);
    await act(async () => { root.render(createElement(Checklist, { scenarioId: 'scn_m' })); });
    await flush();
    await typeNote('dependent', 'こちらのメモ');
    await flush(600);
    expect((await getScenario('scn_m'))?.checklist?.dependent?.note).toBe('こちらのメモ');
    // ほかの画面で書き換えられ、変更の知らせが届いた
    await patchScenario('scn_m', (s) => { s.checklist = setChecklistEntry(s.checklist, 'dependent', { note: 'あちらのメモ' }); });
    await act(async () => { for (const f of listeners) f({ t: 'evt:changed' }); });
    await flush(300);
    expect(noteEl('dependent').value).toBe('あちらのメモ');
    await act(async () => { root.unmount(); });
  });
});
