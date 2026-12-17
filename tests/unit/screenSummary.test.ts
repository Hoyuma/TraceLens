// 画面ごとのまとめ（出力した DOM から、入力欄・選択肢・ボタン・表の列を一覧にする）。jsdom の DOMParser で検証する。
import { describe, expect, it } from 'vitest';
import { defaultParser, screenUrl, screensMd, summarizeScreens, SCREEN_LIMITS, type ScreenSnapshot } from '../../src/shared/screenSummary';
import { buildExport } from '../../src/shared/export';
import { mkArtifacts, mkProject, mkScenario, mkStep, renderStub } from './fixtures';

const parse = defaultParser()!;
const snap = (seq: number, html: string, over: Partial<ScreenSnapshot> = {}): ScreenSnapshot => ({ stepId: `stp_${seq}`, seq, url: 'https://example.test/app/index.html?d=1#x', title: '工数入力', html, domPath: `dom/step-${seq}.html`, truncated: false, ...over });

const PAGE = (rows: number, steps = '<option value="">--</option>') => `<html><head><title>工数入力</title></head><body>
<h1>工数入力</h1>
<label for="workDate">対象日</label><input id="workDate" type="date" required data-tracelens-ref="r1" data-tracelens-box="1,2,3,4">
<input type="hidden" name="_csrf" value="">
<label><input type="checkbox" name="remote">在宅</label>
<fieldset><legend>区分</legend><label><input type="radio" name="kbn" value="1">通常</label><label><input type="radio" name="kbn" value="2">休日</label></fieldset>
<table id="rows"><thead><tr><th>PJ</th><th>工程</th><th>工数</th></tr></thead><tbody>
${Array.from({ length: rows }, () => `<tr><td><select name="pj"><option value="">--</option><option value="P100">P100 刷新</option></select></td><td><select name="step" disabled>${steps}</select></td><td><input name="hours" value="2.5" maxlength="5"></td></tr>`).join('')}
</tbody></table>
<button id="save" type="button">保存</button><input type="submit" value="送信"><div role="button" aria-label="閉じる"></div>
</body></html>`;

describe('画面ごとのまとめ', () => {
  it('入力欄（ラベル候補・必須・観測した状態・同じ欄の数）、ボタン、表の列、見出しを一覧にする。隠し項目と TraceLens の属性は含めない', () => {
    const [s] = summarizeScreens([snap(3, PAGE(2))], parse);
    expect(s.url).toBe('https://example.test/app/index.html');
    expect(s.headings).toEqual(['工数入力']);
    const by = (n: string) => s.controls.find((c) => c.name === n || c.id === n)!;
    expect(by('workDate')).toMatchObject({ kind: 'input', type: 'date', required: true, labelCandidates: ['対象日'], maxCount: 1 });
    expect(by('remote')).toMatchObject({ kind: 'checkbox', labelCandidates: ['在宅'] });
    expect(by('kbn')).toMatchObject({ kind: 'radio-group', labelCandidates: ['区分'], options: [{ value: '1', label: '通常' }, { value: '2', label: '休日' }], maxCount: 1 });
    expect(by('pj')).toMatchObject({ kind: 'select', labelCandidates: ['PJ'], maxCount: 2, options: [{ value: '', label: '--' }, { value: 'P100', label: 'P100 刷新' }] });
    expect(by('step').observedDisabled).toBe(true);
    expect(by('hours')).toMatchObject({ labelCandidates: ['工数'], maxLength: 5 });
    expect(s.controls.some((c) => c.name === '_csrf')).toBe(false);
    expect(s.buttons.map((b) => b.text)).toEqual(['送信', '保存', '閉じる']);
    expect(s.tables).toEqual([{ columns: ['PJ', '工程', '工数'], maxBodyRows: 2, seenInSteps: [3] }]);
    expect(JSON.stringify(s)).not.toContain('data-tracelens');
  });

  it('入力欄の値は載せない（DOM の value 属性があっても）', () => {
    const [s] = summarizeScreens([snap(1, PAGE(1))], parse);
    expect(JSON.stringify(s)).not.toContain('2.5');
    expect(screensMd([s])).not.toContain('2.5');
  });

  it('同じ画面の複数の DOM をまとめ、後から現れた選択肢と行を足す。クエリと # の違いは同じ画面とみなす', () => {
    const later = PAGE(3, '<option value="">--</option><option value="10">設計</option>');
    const list = summarizeScreens([snap(5, later, { url: 'https://example.test/app/index.html?d=2' }), snap(3, PAGE(1))], parse);
    expect(list).toHaveLength(1);
    const step = list[0].controls.find((c) => c.name === 'step')!;
    expect(step.options).toEqual([{ value: '', label: '--' }, { value: '10', label: '設計' }]);
    expect(step.seenInSteps).toEqual([3, 5]);
    expect(list[0].tables[0].maxBodyRows).toBe(3);
    expect(list[0].steps.map((x) => x.seq)).toEqual([3, 5]);
  });

  it('URL・題名が違えば別の画面。並びは最初に観測した手順の順', () => {
    const list = summarizeScreens([snap(4, PAGE(1)), snap(1, '<html><body><input name="userId" aria-label="ユーザー"></body></html>', { url: 'https://example.test/app/login.html', title: 'ログイン' })], parse);
    expect(list.map((s) => s.title)).toEqual(['ログイン', '工数入力']);
    expect(list[0].controls[0].labelCandidates).toEqual(['ユーザー']);
  });

  it('直列化した open Shadow DOM（入れ子を含む）の入力欄・ボタン・表も一覧にし、ラベルの対応は範囲の中で引く', () => {
    const html = `<html><body><h1>外</h1><x-form><template shadowrootmode="open">
      <label for="code">コード</label><input id="code" name="code" required>
      <x-inner><template shadowrootmode="open"><span id="lb">数量</span><input aria-labelledby="lb" name="qty"><button>確定</button>
        <table><tr><th>品目</th><th>数</th></tr><tr><td>a</td><td>1</td></tr></table></template></x-inner>
    </template></x-form><label for="code">外のラベル</label><template><input name="inert"></template></body></html>`;
    const [s] = summarizeScreens([snap(1, html)], parse);
    expect(s.controls.map((c) => [c.name, c.labelCandidates])).toEqual([['code', ['コード']], ['qty', ['数量']]]);
    expect(s.controls[0].required).toBe(true);
    expect(s.buttons.map((b) => b.text)).toEqual(['確定']);
    expect(s.tables).toEqual([{ columns: ['品目', '数'], maxBodyRows: 1, seenInSteps: [1] }]);
  });

  it('選択肢は整理した形で重複を判定する（長い値・空白の違う値を観測のたびに足さない）', () => {
    const long = 'L'.repeat(SCREEN_LIMITS.text + 20);
    const sel = `<select name="s"><option value="${long}">  長い   選択肢 </option><option value="b">b</option></select>`;
    const [s] = summarizeScreens([snap(1, sel + sel), snap(2, sel)], parse);
    expect(s.controls[0].options).toHaveLength(2);
    expect(s.controls[0].options![0]).toEqual({ value: `${'L'.repeat(SCREEN_LIMITS.text)}…`, label: '長い 選択肢' });
  });

  it('選択肢は上限で打ち切り、打ち切ったことを残す', () => {
    const opts = Array.from({ length: SCREEN_LIMITS.options + 5 }, (_, i) => `<option value="${i}">${i}</option>`).join('');
    const [s] = summarizeScreens([snap(1, `<select name="many">${opts}</select>`)], parse);
    expect(s.controls[0].options).toHaveLength(SCREEN_LIMITS.options);
    expect(s.controls[0].optionsTruncated).toBe(true);
    expect(screensMd([s])).toContain(`${SCREEN_LIMITS.options} 件で打ち切り`);
  });

  it('Markdown は候補・観測であることを明記し、DOM の途中までのものは印を付ける。解析できない環境では理由だけを書く', () => {
    const [s] = summarizeScreens([snap(2, PAGE(1), { truncated: true })], parse);
    const md = screensMd([s]);
    expect(md).toContain('ラベルは簡易推定の候補');
    expect(md).toContain('記録中に観測したもの');
    expect(md).toContain('DOM は途中まで');
    expect(md).toContain('| 対象日 | input[date] | id=workDate | あり |');
    expect(screensUnavailableMd()).toContain('未作成: 解析できない');
    expect(screenUrl('not a url?x=1')).toBe('not a url');
  });
});

const screensUnavailableMd = () => screensMd([], '解析できない');

describe('出力 ZIP', () => {
  it('screens.md / screens.json を、置換済みの DOM から作る（置換前の値を含めない）。除外した手順の DOM は使わない', async () => {
    const s1 = mkStep(1, { page: { url: 'https://example.test/app', title: '社員 山田' } });
    const s2 = mkStep(2, { includeInExport: false });
    const html1 = '<html><body><label for="u">山田の番号</label><input id="u" name="u"><button>山田に送る</button></body></html>';
    const html2 = '<html><body><input name="secretField"></body></html>';
    const r = await buildExport({
      project: mkProject(), scenario: mkScenario(), steps: [s1, s2], artifacts: [...mkArtifacts(s1, html1), ...mkArtifacts(s2, html2)],
      rules: [{ id: 'r1', find: '山田', replaceWith: '〔氏名〕', enabled: true }], exportedAt: 'x', toolVersion: '0', renderImage: renderStub,
    });
    const md = r.files.find((f) => f.path === 'screens.md')!.text!;
    const js = JSON.parse(r.files.find((f) => f.path === 'screens.json')!.text!);
    expect(js.status).toBe('created');
    expect(md).toContain('〔氏名〕の番号');
    expect(md).toContain('〔氏名〕に送る');
    expect(md + JSON.stringify(js)).not.toContain('山田');
    expect(md).not.toContain('secretField');
    expect(js.screens[0].steps[0].domPath).toBe(r.files.find((f) => f.path.startsWith('dom/') && f.path.endsWith('.html'))!.path);
    expect(r.brokenReferences).toEqual([]);
    expect(r.files.find((f) => f.path === 'README.md')!.text).toContain('screens.md');
  });

  it('HTML を解析できない環境では、まとめを作らず理由を書く（空の成功にしない）', async () => {
    const s1 = mkStep(1);
    const r = await buildExport({ project: mkProject(), scenario: mkScenario(), steps: [s1], artifacts: mkArtifacts(s1), rules: [], exportedAt: 'x', toolVersion: '0', renderImage: renderStub, parseHtml: null });
    const js = JSON.parse(r.files.find((f) => f.path === 'screens.json')!.text!);
    expect(js).toMatchObject({ status: 'unavailable', screens: [] });
    expect(js.reason).toContain('解析できない');
    expect(r.warnings.join()).toContain('画面ごとのまとめ');
  });
});
