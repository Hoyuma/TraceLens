// レビュー画面（再生）: 一覧の「再生する」「停止位置」、手順から範囲を作るボタン、手順の再生設定の保存が、その場の切り替えを上書きしないこと。
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { addStep, getStep, putProject, putScenario } from '../../src/shared/db';
import { mkProject, mkScenario, mkStep } from './fixtures';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { chrome?: unknown }).chrome = {
  runtime: { onMessage: { addListener: () => undefined, removeListener: () => undefined }, sendMessage: vi.fn(async () => undefined), getManifest: () => ({ version: '0.1.0' }) },
  storage: { session: { get: async () => ({}) }, onChanged: { addListener: () => undefined, removeListener: () => undefined } },
  permissions: { request: vi.fn(async () => true) },
  tabs: { query: async () => [] },
};

const flush = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 15)); }); };
const steps = [1, 2, 3, 4].map((n) => mkStep(n, { kind: 'click' }));

describe('レビュー画面: 部分再生・スキップ・停止位置', () => {
  beforeAll(async () => {
    await putProject(mkProject());
    await putScenario(mkScenario('scn_1'));
    for (const s of steps) await addStep(s);
    document.body.innerHTML = '<div id="root"></div>';
    location.hash = '#scenario=scn_1';
    await import('../../src/review/main');
    await flush();
    const b = document.querySelector('[data-testid="btn-replay"]') as HTMLElement;
    await act(async () => { b.click(); });
    await flush();
  });
  afterAll(() => { document.body.innerHTML = ''; });

  const q = (id: string, root: ParentNode = document) => root.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const row = (seq: number) => document.querySelector(`[data-testid="step-row"][data-seq="${seq}"]`) as HTMLElement;
  const planned = () => [1, 2, 3, 4].filter((n) => row(n).dataset.planned === 'true');
  const click = async (el: HTMLElement | null) => { expect(el).not.toBeNull(); await act(async () => { el!.click(); }); await flush(); };

  it('はじめは全体が再生の対象で、一覧に「再生する」と停止位置の印がある', () => {
    expect(planned()).toEqual([1, 2, 3, 4]);
    expect(q('step-run', row(1))).not.toBeNull();
    expect(q('step-break', row(1))).not.toBeNull();
  });

  it('一覧のチェックを外すと、その場で「再生しない」を保存し、計画から外す', async () => {
    await click(q('step-run', row(2)));
    expect((await getStep(steps[1].id))?.replay?.skip).toBe(true);
    expect(planned()).toEqual([1, 3, 4]);
    expect(q('flag-replay-skip', row(2))).not.toBeNull();
  });

  it('●で停止位置を付け外しでき、印が出る', async () => {
    await click(q('step-break', row(3)));
    expect((await getStep(steps[2].id))?.replay?.pauseBefore).toBe(true);
    expect(q('flag-break', row(3))).not.toBeNull();
    expect(row(3).querySelector('[data-testid="step-break"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('手順を選んで「ここから」「ここまで」「この手順だけ」で範囲を作り、範囲外を薄く表示する。「全体に戻す」で戻る', async () => {
    await click(row(3));
    await click(q('range-from-here'));
    expect(planned()).toEqual([3, 4]);
    expect(q('flag-range-from', row(3))).not.toBeNull();
    await click(row(1));
    await click(q('range-to-here'));
    expect(planned()).toEqual([1, 3]); // 2 は「再生しない」
    await click(row(4));
    await click(q('range-only'));
    await click(row(1)); // 別の手順を選んでも「この手順だけ」の範囲は変わらない
    expect(planned()).toEqual([4]);
    expect(q('flag-range-from', row(4))?.textContent).toBe('この手順だけ');
    await click(q('replay-range-reset'));
    expect(planned()).toEqual([1, 3, 4]);
  });

  it('手順の再生設定を保存しても、その場で切り替えた「再生しない」「停止位置」を上書きしない', async () => {
    await click(row(3));
    const editor = q('replay-editor')!;
    // 画面を開いたあとで、一覧から切り替える（エディターの下書きは古いまま）
    await click(q('step-run', row(3)));
    expect((await getStep(steps[2].id))?.replay?.skip).toBe(true);
    const timeout = q('replay-timeout', editor) as HTMLInputElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(timeout, '5000');
      timeout.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    await click(q('replay-save', editor));
    const s3 = await getStep(steps[2].id);
    expect(s3?.replay).toMatchObject({ skip: true, pauseBefore: true, timeoutMs: 5000 });
  });
});
