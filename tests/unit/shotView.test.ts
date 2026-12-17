// 画像の表示と編集: 画面（見る / AIに渡す）を切り替えても、読み込み済みの画像の大きさを保つことを確かめる。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Artifact } from '../../src/shared/types';
import { mkStep } from './fixtures';

const patched: Partial<Artifact>[] = [];
vi.mock('../../src/shared/db', () => ({ patchArtifact: vi.fn(async (_id: string, f: (a: Partial<Artifact>) => void) => { const a: Partial<Artifact> = { masks: [] }; f(a); patched.push(a); }) }));
import { ShotView } from '../../src/review/ShotView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const step = mkStep(1);
const art: Artifact = { id: 'shot_1', scenarioId: 'scn_1', stepId: step.id, type: 'screenshot', capturedAt: '2026-11-16T10:00:01.000Z', phase: 'after-operation', includeInExport: true, blob: new Blob(['x']), masks: [{ x: 1, y: 1, width: 5, height: 5 }], meta: { targetRectAtCapture: { x: 10, y: 10, width: 20, height: 10 }, viewport: { width: 200, height: 100, devicePixelRatio: 1, scrollX: 0, scrollY: 0 } } };

describe('画像の表示と編集', () => {
  let root: Root;
  const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const render = (edit: boolean) => act(async () => { root.render(createElement(ShotView, { step, art, edit, onChanged: () => undefined })); });
  beforeAll(() => {
    URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => undefined;
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById('root')!);
  });
  afterAll(() => act(async () => root.unmount()));

  it('読み込み後に「見る」から「AIに渡す」へ切り替えても、枠と塗りつぶしが残り、新しく塗りつぶせる', async () => {
    await render(false);
    const img = document.querySelector('[data-testid="shot"] img') as HTMLImageElement;
    Object.defineProperties(img, { naturalWidth: { value: 200 }, naturalHeight: { value: 100 } });
    await act(async () => { img.dispatchEvent(new Event('load')); });
    expect(q('highlight')).not.toBeNull();
    await render(true); // 同じ画像なので、load は再び起きない
    expect(q('highlight')).not.toBeNull();
    expect(q('mask')).not.toBeNull();
    await act(async () => { q('btn-mask')!.click(); });
    const shot = q('shot')!;
    shot.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
    const fire = (type: string, x: number, y: number) => act(async () => { shot.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y })); });
    await fire('mousedown', 20, 20); await fire('mousemove', 60, 50); await fire('mouseup', 60, 50);
    expect(patched.at(-1)?.masks).toEqual([{ x: 20, y: 20, width: 40, height: 30, kind: 'fill' }]);
    // 「見る」へ戻ると、編集の途中の状態は残さない
    await render(false); await render(true);
    expect(q('shot')!.className).not.toContain('masking');
  });
});
