import { describe, expect, it } from 'vitest';
import { strFromU8 } from 'fflate';
import { serializeDom } from '../../src/shared/domSerialize';
import { isTokenField, isTokenMeta, looksLikeTokenValue, redactTokensInHtml, TOKEN_REDACTED_ATTR } from '../../src/shared/sensitive';
import { buildExport, type ExportInput } from '../../src/shared/export';
import { composeEdited, drawMarker, type ImageMarker, type RGBAImage } from '../../src/ui/image';
import { CAPTURE_WINDOW_MS, captureWaitMs } from '../../src/shared/captureSlot';
import type { Artifact, Step } from '../../src/shared/types';
import { mkArtifacts, mkProject, mkScenario, mkStep } from './fixtures';

const TOKEN = 'a1b2c3d4-e5f6-7788-99aa-bbccddeeff00';

describe('隠し項目のトークン', () => {
  it('名前か値の形で判定し、画面の理解に必要な隠し項目は残す', () => {
    for (const name of ['_csrf', 'trToken', 'authenticity_token', '__VIEWSTATE', 'JSESSIONID', 'SAMLResponse']) expect(isTokenField({ type: 'hidden', name, value: 'x' })).toBe(true);
    expect(isTokenField({ type: 'hidden', name: 'k', value: TOKEN })).toBe(true);
    for (const [name, value] of [['tableForm[0].date', '08/03(月)'], ['flow', 'apply'], ['rowId', '1700000012345'], ['companyCode', 'F01']]) expect(isTokenField({ type: 'hidden', name, value })).toBe(false);
    // 人が操作する欄は、名前だけでは落とさない
    expect(isTokenField({ type: 'text', name: 'token', value: TOKEN })).toBe(false);
    expect(looksLikeTokenValue('2026-08-01 10:00:00 の記録')).toBe(false);
    expect([isTokenMeta('_csrf'), isTokenMeta('csrf-token'), isTokenMeta('_csrf_header'), isTokenMeta('csrf-param'), isTokenMeta('viewport'), isTokenMeta(null)]).toEqual([true, true, false, false, false, false]);
  });

  it('DOM とフォーム状態のどちらにもトークンの値を保存せず、除いたことを印で残す', () => {
    document.head.innerHTML = `<meta name="_csrf" content="${TOKEN}"><meta name="_csrf_header" content="X-CSRF-TOKEN">`;
    document.body.innerHTML = `<form><input type="hidden" name="_csrf" value="${TOKEN}"><input type="hidden" name="row[0].date" value="08/03(月)"></form>`;
    const r = serializeDom(document);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
    expect(r.html.split(`${TOKEN_REDACTED_ATTR}="token"`).length - 1).toBe(2);
    expect(r.html).toContain('X-CSRF-TOKEN');
    expect(r.html).toContain('value="08/03(月)"');
    expect(r.formState).toEqual([expect.objectContaining({ name: '_csrf', redacted: true }), expect.objectContaining({ name: 'row[0].date', value: '08/03(月)' })]);
    expect(r.formState[0].value).toBeUndefined();
  });

  it('名前と値がトークンらしくなくても、機密の autocomplete が付いた隠し項目は保存しない', () => {
    document.head.innerHTML = '';
    document.body.innerHTML = '<input type="hidden" autocomplete="one-time-code" name="otp" value="123456"><input type="hidden" autocomplete="cc-number" name="n" value="4111">';
    const r = serializeDom(document);
    expect(JSON.stringify(r)).not.toMatch(/123456|4111/);
    expect(r.formState.map((f) => f.redacted)).toEqual([true, true]);
  });

  it('保存済みの HTML から取り除き、属性値の中の > や、対象でない要素を壊さない', () => {
    const html = `<p title="a > b">x</p><input name="memo" type="text" value="${TOKEN}"><input data-x="1 > 0" type="hidden" name="trToken" value="abc" data-tracelens-ref="2"><meta name="csrf-token" content="zz">`;
    const r = redactTokensInHtml(html);
    expect(r.count).toBe(2);
    expect(r.html).toBe(`<p title="a > b">x</p><input name="memo" type="text" value="${TOKEN}"><input data-x="1 > 0" type="hidden" name="trToken" ${TOKEN_REDACTED_ATTR}="token" data-tracelens-ref="2"><meta name="csrf-token" ${TOKEN_REDACTED_ATTR}="token">`);
    expect(redactTokensInHtml(r.html)).toEqual({ html: r.html, count: 0 });
  });
});

const exp = (steps: Step[], artifacts: Artifact[], over: Partial<ExportInput> = {}) => buildExport({ project: mkProject(), scenario: mkScenario(), steps, artifacts, rules: [], exportedAt: '2026-11-16T12:00:00.000Z', toolVersion: '0.1.0', renderImage: async () => new TextEncoder().encode('R'), ...over });

describe('出力: 以前の記録に残ったトークン', () => {
  it('HTML・フォーム状態・要素の周辺 HTML のどこにも出さず、件数を書き、元のデータは変えない', async () => {
    const s = mkStep(1);
    const hidden = `<input type="hidden" name="_csrf" value="${TOKEN}">`;
    if (s.target) s.target.surroundingHtml = `<form>${hidden}</form>`;
    const arts = mkArtifacts(s).map((a) => (a.type === 'dom' ? { ...a, html: `<html><body>${hidden}</body></html>`, formState: [{ ref: 1, tag: 'input', type: 'hidden', name: '_csrf', value: TOKEN }] } : a));
    const before = JSON.stringify([s, arts]);
    const r = await exp([s], arts);
    expect(r.files.map((f) => f.text ?? strFromU8(f.bytes!)).join('\n')).not.toContain(TOKEN);
    expect(JSON.parse(r.files.find((f) => f.path === 'manifest.json')!.text!).redaction.hiddenTokenValuesRemovedAtExport).toBe(1);
    expect(r.files.find((f) => f.path === 'README.md')!.text).toContain('出力時に取り除いた値: 1 件');
    expect(JSON.stringify([s, arts])).toBe(before);
  });
});

describe('操作位置の印', () => {
  const white = (w: number, h: number): RGBAImage => ({ data: new Uint8ClampedArray(w * h * 4).fill(255), width: w, height: h });
  const px = (i: RGBAImage, x: number, y: number) => [...i.data.slice((y * i.width + x) * 4, (y * i.width + x) * 4 + 3)];
  const MARK = [226, 87, 43];
  const marker: ImageMarker = { targetRect: { x: 20, y: 20, width: 20, height: 10 }, viewport: { width: 50, height: 50 }, label: '12' };

  it('対象の外側にだけ描き、対象の中の画素は変えない。倍率の違う画像にも合わせる', () => {
    const out = composeEdited(white(100, 100), [], null, marker); // 2 倍の画像: 対象は (40,40)-(80,60)
    expect(px(out, 60, 37)).toEqual(MARK);
    for (let y = 40; y < 60; y++) for (let x = 40; x < 80; x++) expect(px(out, x, y)).toEqual([255, 255, 255]);
  });

  it('塗りつぶした範囲には重ねない。切り抜きの外なら描かない', () => {
    const masked = composeEdited(white(100, 100), [{ x: 30, y: 30, width: 60, height: 40 }], null, marker);
    for (let y = 30; y < 70; y++) for (let x = 30; x < 90; x++) expect(px(masked, x, y)).toEqual([0, 0, 0]);
    const cropped = composeEdited(white(100, 100), [], { x: 0, y: 70, width: 100, height: 30 }, marker);
    expect([...cropped.data].every((v) => v === 255)).toBe(true);
  });

  it('画像の端にはみ出す対象でも範囲外に書かない', () => {
    const i = white(30, 30);
    drawMarker(i, { x: -5, y: -5, width: 60, height: 20 }, '3');
    expect(i.data.length).toBe(30 * 30 * 4);
    expect(px(i, 10, 17)).toEqual(MARK);
  });

  it('取得時に位置を確認できた画像だけに印を渡し、描いたかどうかを steps.json に残す', async () => {
    const s = mkStep(7), n = mkStep(8);
    const vp = { width: 100, height: 100, devicePixelRatio: 1, scrollX: 0, scrollY: 0 };
    const rect = { x: 1, y: 2, width: 3, height: 4 };
    const arts = [...mkArtifacts(s).map((a) => (a.type === 'screenshot' ? { ...a, meta: { targetRectAtCapture: rect, viewport: vp } } : a)), ...mkArtifacts(n)];
    const seen: unknown[] = [];
    const r = await exp([s, n], arts, { renderImage: async (_b, _m, _c, m) => { seen.push(m ?? null); return new TextEncoder().encode('R'); } });
    expect(seen).toEqual([{ targetRect: rect, viewport: vp, label: '7' }, null]);
    const sj = JSON.parse(r.files.find((f) => f.path === 'steps.json')!.text!);
    expect(sj.steps.map((x: any) => x.artifacts.screenshot.targetMarker.drawn)).toEqual([true, false]);
  });
});

describe('index.html', () => {
  it('押下時・操作後の順に並べ、記録した文字列を HTML として解釈せず、参照が壊れない', async () => {
    const s = mkStep(1, { page: { url: 'https://example.test/', title: '<script>alert(1)</script>' }, pressScreenshot: { status: 'captured', artifactId: 'press_a', capturedAt: '2026-11-16T10:00:00.990Z' } });
    s.annotation = { ...s.annotation, purpose: '一覧を "開く"' };
    const miss = mkStep(2, { screenshot: { status: 'skipped', reason: '上限のため' } });
    const press: Artifact = { id: 'press_a', scenarioId: 'scn_1', stepId: s.id, type: 'screenshot', capturedAt: '2026-11-16T10:00:00.990Z', phase: 'at-press', includeInExport: true, blob: new Blob(['x']), masks: [], meta: { targetRectAtCapture: null } };
    const r = await exp([s, miss], [...mkArtifacts(s), ...mkArtifacts(miss), press]);
    const h = r.files.find((f) => f.path === 'index.html')!.text!;
    expect(h).not.toContain('<script');
    expect(h).toContain("default-src 'none'");
    const doc = new DOMParser().parseFromString(h, 'text/html');
    expect([...doc.querySelectorAll('#s1 img')].map((i) => i.getAttribute('src'))).toEqual([`screenshots/step-0001-${s.id}.1-press.png`, `screenshots/step-0001-${s.id}.2-after.png`]);
    expect(doc.querySelector('#s1 .memo')!.textContent).toBe('目的: 一覧を "開く"');
    expect(doc.querySelector('#s2 .none')!.textContent).toContain('上限のため');
    expect(r.brokenReferences).toEqual([]);
  });
});

describe('画面取得の枠', () => {
  it('直前が操作後の 1 枚だけなら押下時を取得でき、撮り直しは次の押下のために枠を譲る', () => {
    const shot = (atMs: number) => ({ atMs, kind: 'shot' as const }), press = (atMs: number) => ({ atMs, kind: 'press' as const });
    expect(captureWaitMs('press', [shot(0)], 100)).toBe(0); // 以前は間隔の制限で取得できなかった
    expect(captureWaitMs('shot', [press(0)], 400)).toBe(0);
    expect(captureWaitMs('shot', [shot(0)], 600)).toBe(0); // 手順の最初の 1 枚は待たせない
    expect(captureWaitMs('retake', [shot(0)], 600)).toBe(CAPTURE_WINDOW_MS - 600);
    expect(captureWaitMs('press', [press(0), shot(400)], 700)).toBe(CAPTURE_WINDOW_MS - 700); // 上限は守る
  });

  it('どの順で取得しても、1 秒間に 2 回を超えない', () => {
    const h: { atMs: number; kind: 'press' | 'shot' | 'retake' | 'scan' }[] = [];
    const kinds = ['press', 'shot', 'scan', 'press', 'retake', 'shot'] as const;
    for (let now = 0; now < 20000; now += 37) { const k = kinds[(now / 37) % kinds.length]; if (captureWaitMs(k, h, now) <= 0) h.push({ atMs: now, kind: k }); }
    expect(h.length).toBeGreaterThan(20);
    for (const a of h) expect(h.filter((b) => b.atMs >= a.atMs && b.atMs < a.atMs + 1000).length).toBeLessThanOrEqual(2);
  });
});
