// 部分再生・スキップ・待機（要素が押せる状態・指定した時間）・停止位置。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateWait, executeAction, isEnabledElement, waitFor } from '../../src/replay/core';
import { shouldBreak } from '../../src/background/replayLogic';
import { DEFAULT_REPLAY_TIMEOUT_MS, buildReplayPlan, delayOf, type ResolvedReplayAction } from '../../src/shared/replay';
import { waitLabel } from '../../src/shared/describe';
import { buildExport } from '../../src/shared/export';
import { FULL_RANGE, cleanReplayConfig, rangeFromStep, replayPlanFor, validateWaitCondition, type ReplayRange } from '../../src/review/logic';
import { mkArtifacts, mkProject, mkScenario, mkStep, renderStub } from './fixtures';

const SC = { id: 'scn_1' };
afterEach(() => { document.body.innerHTML = ''; vi.useRealTimers(); });

describe('再生計画: 停止位置・指定した時間の待機', () => {
  it('停止位置（pauseBefore）を計画に持ち、再生しない手順（skip）は計画に入れない', () => {
    const steps = [mkStep(1, { kind: 'click' }), mkStep(2, { kind: 'click', replay: { pauseBefore: true } }), mkStep(3, { kind: 'click', replay: { skip: true, pauseBefore: true } })];
    const plan = buildReplayPlan(SC, steps);
    expect(plan.map((a) => a.seq)).toEqual([1, 2]);
    expect(plan[0].pauseBefore).toBeUndefined();
    expect(plan[1].pauseBefore).toBe(true);
  });

  it('指定した時間の待機は、対象要素を探す上限時間に足さない（計画の timeoutMs は設定のまま）', () => {
    const steps = [mkStep(1, { kind: 'click', replay: { wait: { kind: 'delay', delayMs: 3000 } } }), mkStep(2, { kind: 'click', replay: { wait: { kind: 'delay', delayMs: 2000 }, timeoutMs: 5000 } })];
    const plan = buildReplayPlan(SC, steps);
    expect(plan[0].timeoutMs).toBe(DEFAULT_REPLAY_TIMEOUT_MS);
    expect(plan[1].timeoutMs).toBe(5000);
    expect(delayOf({ kind: 'delay' })).toBe(0);
    expect(delayOf({ kind: 'dom-quiet', delayMs: 100 })).toBe(0);
  });
});

describe('ページ側: 指定した時間の待機と上限時間', () => {
  const css = (selector: string) => ({ language: 'css' as const, selector, source: 'recorded' as const, scope: 'document' as const, recordedMatchCount: 1, stability: 'unverified' as const });
  const act = (over: Partial<ResolvedReplayAction>): ResolvedReplayAction => ({ stepId: 'stp_1', seq: 1, index: 0, kind: 'click', stepKind: 'click', label: '', selectors: [css('#go')], frame: [], frameUrl: 'http://x/', shadowPath: [], wait: { kind: 'none' }, onFail: 'stop', timeoutMs: 150, ...over });
  it('上限時間を過ぎてから現れた要素は、待つ時間が長くても操作しない', async () => {
    setTimeout(() => { document.body.innerHTML = '<button id="go">go</button>'; }, 400);
    const r = await executeAction(act({ wait: { kind: 'delay', delayMs: 1000 } }), { doc: document, win: window });
    expect(r.status).toBe('failed');
  });
  it('要素があれば操作し、上限時間より長い指定の時間を待ってから ok を返す', async () => {
    document.body.innerHTML = '<button id="go">go</button>';
    let clicked = 0;
    document.getElementById('go')!.addEventListener('click', () => { clicked++; });
    const t0 = Date.now();
    const r = await executeAction(act({ wait: { kind: 'delay', delayMs: 400 } }), { doc: document, win: window });
    expect(r.status).toBe('ok');
    expect(clicked).toBe(1);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(390);
    expect(r.waitOutcome).toMatchObject({ kind: 'delay', status: 'observed' });
  });
});

describe('停止位置で止めるか', () => {
  const plan = buildReplayPlan(SC, [mkStep(1, { kind: 'click', replay: { pauseBefore: true } }), mkStep(2, { kind: 'click', replay: { pauseBefore: true } }), mkStep(3, { kind: 'click' })]);
  it('計画の先頭では止めない（開始した直後に止まらない）', () => {
    expect(shouldBreak({ plan, position: 0 })).toBe(false);
  });
  it('停止位置の手順の前で止め、人が続行を指示した位置では止めない', () => {
    expect(shouldBreak({ plan, position: 1 })).toBe(true);
    expect(shouldBreak({ plan, position: 1, breakPassed: 1 })).toBe(false);
    expect(shouldBreak({ plan, position: 1, breakPassed: 0 })).toBe(true);
    expect(shouldBreak({ plan, position: 2 })).toBe(false);
    expect(shouldBreak({ plan, position: 3 })).toBe(false);
  });
});

describe('待機条件: 要素が押せる状態になる', () => {
  it('無効（disabled / aria-disabled、無効な fieldset の中）の要素だけなら満たさず、有効な要素が 1 つでもあれば満たす', () => {
    document.body.innerHTML = '<button class="go" disabled>登録</button><div aria-disabled="true"><button class="go2">登録</button></div><fieldset disabled><button class="go3">登録</button></fieldset>';
    expect(evaluateWait({ kind: 'element-enabled', value: '.go' }, document, '')).toEqual({ met: false });
    expect(evaluateWait({ kind: 'element-enabled', value: '.go2' }, document, '')).toEqual({ met: false });
    expect(evaluateWait({ kind: 'element-enabled', value: '.go3' }, document, '')).toEqual({ met: false });
    expect(evaluateWait({ kind: 'element-enabled', value: '.none' }, document, '')).toEqual({ met: false });
    document.querySelector('.go')!.removeAttribute('disabled');
    expect(evaluateWait({ kind: 'element-enabled', value: '.go' }, document, '')).toEqual({ met: true });
    expect(isEnabledElement(document.querySelector('.go2')!)).toBe(false);
  });
  it('セレクターが空・不正なら評価できない（失敗の理由を返す）', () => {
    expect(evaluateWait({ kind: 'element-enabled', value: '' }, document, '')).toHaveProperty('error');
    expect(evaluateWait({ kind: 'element-enabled', value: '[[' }, document, '')).toHaveProperty('error');
  });
  it('後から有効になったら観測する', async () => {
    document.body.innerHTML = '<button id="b" disabled>登録</button>';
    setTimeout(() => document.getElementById('b')!.removeAttribute('disabled'), 30);
    const wo = await waitFor({ kind: 'element-enabled', value: '#b' }, { doc: document, win: window }, Date.now() + 1000);
    expect(wo.status).toBe('observed');
  });
});

describe('待機条件: 指定した時間', () => {
  it('指定した時間だけ待ち、画面の状態は確かめていないことを結果に書く', async () => {
    vi.useFakeTimers();
    let done = false;
    const p = waitFor({ kind: 'delay', delayMs: 1500 }, { doc: document, win: window }, Date.now() + 10).then((wo) => { done = true; return wo; });
    await vi.advanceTimersByTimeAsync(1400);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    const wo = await p;
    expect(wo).toMatchObject({ kind: 'delay', status: 'observed' });
    expect(wo.detail).toContain('画面の状態は確かめていない');
  });
  it('表示名に時間と「画面の状態は確かめない」を出す', () => {
    expect(waitLabel({ kind: 'delay', delayMs: 2000 })).toBe('指定した時間（2000ms。画面の状態は確かめない）');
    expect(waitLabel({ kind: 'element-enabled', value: '#save' })).toBe('要素が押せる状態になる: 「#save」');
  });
  it('検査: 0 以下・未入力・上限超えは不可。保存時は他の種別の時間を落とす', () => {
    expect(validateWaitCondition({ kind: 'delay' })).toHaveLength(1);
    expect(validateWaitCondition({ kind: 'delay', delayMs: 0 })).toHaveLength(1);
    expect(validateWaitCondition({ kind: 'delay', delayMs: 700_000 })).toHaveLength(1);
    expect(validateWaitCondition({ kind: 'delay', delayMs: 1500 })).toEqual([]);
    expect(validateWaitCondition({ kind: 'element-enabled', value: '' })).toHaveLength(1);
    expect(cleanReplayConfig({ wait: { kind: 'delay', delayMs: 1500, value: 'x' } })).toEqual({ wait: { kind: 'delay', delayMs: 1500 } });
    expect(cleanReplayConfig({ wait: { kind: 'element-enabled', value: '#a', delayMs: 3 } })).toEqual({ wait: { kind: 'element-enabled', value: '#a' } });
    expect(cleanReplayConfig({ pauseBefore: true })).toEqual({ pauseBefore: true });
    expect(cleanReplayConfig({ pauseBefore: false, skip: false })).toBeUndefined();
  });
});

describe('一覧で選んだ手順から範囲を作る', () => {
  const steps = [1, 2, 3, 4, 5].map((n) => mkStep(n, { kind: 'click' }));
  const ids = steps.map((s) => s.id);
  const seqs = (r: ReplayRange, sel: string | null = null) => { const x = replayPlanFor(SC, steps, r, sel).planRes; return 'plan' in x ? x.plan.map((a) => a.seq) : x.error; };

  it('ここから / ここまでは、もう一方の端を保つ', () => {
    let r = rangeFromStep(FULL_RANGE, ids[1], 'from');
    expect(seqs(r)).toEqual([2, 3, 4, 5]);
    r = rangeFromStep(r, ids[3], 'to');
    expect(seqs(r)).toEqual([2, 3, 4]);
    r = rangeFromStep(r, ids[2], 'from');
    expect(seqs(r)).toEqual([3, 4]);
    expect(seqs(rangeFromStep(FULL_RANGE, ids[2], 'to'))).toEqual([1, 2, 3]);
  });
  it('この手順だけは、その手順に固定する（あとで別の手順を選んでも変わらない）', () => {
    const r = rangeFromStep(FULL_RANGE, ids[2], 'only');
    expect(seqs(r, ids[0])).toEqual([3]);
    expect(replayPlanFor(SC, steps, r, ids[0]).optsRes).toMatchObject({ mode: 'range' });
  });
  it('始まりが終わりより後になっても、入れ替えて計画を作る', () => {
    const r = rangeFromStep(rangeFromStep(FULL_RANGE, ids[1], 'to'), ids[3], 'from');
    expect(seqs(r)).toEqual([2, 3, 4]);
  });
  it('範囲の中の「再生しない」手順は計画に入れない', () => {
    const s2 = steps.map((s) => (s.seq === 3 ? { ...s, replay: { skip: true } } : s));
    const x = replayPlanFor(SC, s2, rangeFromStep(FULL_RANGE, ids[1], 'from'), null).planRes;
    expect('plan' in x && x.plan.map((a) => a.seq)).toEqual([2, 4, 5]);
  });
});

describe('出力', () => {
  it('停止位置と指定した時間の待機を scenario.md・steps.json に出す', async () => {
    const scenario = mkScenario();
    const s1 = mkStep(1, { kind: 'click', replay: { pauseBefore: true, wait: { kind: 'delay', delayMs: 2000 } } });
    const r = await buildExport({ project: mkProject(), scenario, steps: [s1], artifacts: mkArtifacts(s1), rules: [], exportedAt: 'x', toolVersion: '0', renderImage: renderStub });
    const md = r.files.find((f) => f.path === 'scenario.md')!.text!;
    expect(md).toContain('停止位置: 再生はこの手順の前で一時停止する');
    expect(md).toContain('指定した時間（2000ms。画面の状態は確かめない）');
    const sj = JSON.parse(r.files.find((f) => f.path === 'steps.json')!.text!);
    expect(sj.steps[0].replay).toEqual({ pauseBefore: true, wait: { kind: 'delay', delayMs: 2000 } });
  });
});
