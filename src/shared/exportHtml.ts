// 出力 ZIP の index.html（人がブラウザで開いて、手順と画面を順に見返すためのページ）。
// 置換・除外を済ませた出力用のデータだけから作る。スクリプト・外部への通信は持たない。
import type { Project, Scenario } from './types';

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
type Rec = Record<string, any>;

const CSS = `:root{color-scheme:light dark;--bg:light-dark(#f4f5f7,#171b20);--panel:light-dark(#fff,#1f252c);--ink:light-dark(#1f2933,#e4e8ec);--muted:light-dark(#5f6c7b,#9aa5b1);--line:light-dark(#d9dee5,#343c46);--accent:light-dark(#2f6f8f,#5aa3c4)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.7 system-ui,"Yu Gothic UI","Hiragino Sans",Meiryo,sans-serif}
main{max-width:1400px;margin:auto;padding:24px}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:0;overflow-wrap:anywhere}a{color:var(--accent)}
.muted{color:var(--muted);font-size:13px;overflow-wrap:anywhere}section{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:16px;margin-top:16px;scroll-margin-top:8px}
.memo{margin:8px 0 0;padding:6px 10px;border-left:3px solid var(--accent);white-space:pre-wrap;overflow-wrap:anywhere}
.shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:12px;margin-top:10px}figure{margin:0}figcaption{font-size:13px;color:var(--muted);margin-bottom:4px}
img{display:block;width:100%;height:auto;border:1px solid var(--line)}.none{border:1px dashed var(--line);padding:12px;font-size:13px;color:var(--muted)}ol{columns:2;column-gap:32px;padding-left:0;list-style:none;font-size:14px}li{break-inside:avoid;overflow-wrap:anywhere}@media(max-width:700px){ol{columns:1}main{padding:12px}}`;

function figure(label: string, info: Rec): string {
  if (!info.path) return `<figure><figcaption>${esc(label)}</figcaption><div class="none">画像なし（${esc(info.reason ?? '理由不明')}）</div></figure>`;
  const note = info.targetMarker?.drawn ? '。橙色の枠が操作した要素' : '。操作した位置は確認できていない';
  return `<figure><figcaption>${esc(label)}（取得 ${esc(info.capturedAt)}${info.hasTarget ? note : ''}）</figcaption><a href="${esc(info.path)}"><img loading="lazy" src="${esc(info.path)}" alt="${esc(label)}"></a></figure>`;
}

function stepSection(r: Rec): string {
  const a = r.artifacts as Rec;
  const hasTarget = !!r.target;
  const shots: string[] = [];
  if (a.pressScreenshot) shots.push(figure('1. 押下時の画面', { ...a.pressScreenshot, hasTarget }));
  if (a.screenshot.status !== 'not-applicable') shots.push(figure(a.pressScreenshot ? `2. ${a.screenshot.phaseLabel ?? '操作後の画面'}` : a.screenshot.phaseLabel ?? '画面', { ...a.screenshot, hasTarget }));
  const memo = [['目的', r.annotation.purpose], ['補足', r.annotation.note], ['分岐・繰り返し', r.annotation.branching], ['未確認事項', r.annotation.openQuestions],
    ...(r.annotation.conditions as Rec[]).map((c) => [c.type === 'success' ? '成功条件' : '次へ進む条件', c.text])].filter(([, v]) => String(v ?? '').trim());
  const links = [a.dom.path && `<a href="${esc(a.dom.formStatePath)}">フォームの値</a>`, a.element.path && `<a href="${esc(a.element.path)}">要素の詳細</a>`].filter(Boolean).join(' / ');
  return `<section id="s${esc(r.seq)}"><h2>手順 ${esc(r.seq)} — ${esc(r.summary)}</h2>
<div class="muted">${r.groupPath?.length ? `${esc(r.groupPath.join(' / '))} ｜ ` : ''}${esc(r.page.title)} ｜ ${esc(r.page.url)}</div>
${memo.map(([k, v]) => `<div class="memo"><b>${esc(k)}</b>: ${esc(v)}</div>`).join('\n')}
${shots.length ? `<div class="shots">${shots.join('\n')}</div>` : ''}
<div class="muted">操作を観測した時刻 ${esc(r.time.operationAt)}${links ? ` ｜ ${links}` : ''}</div></section>`;
}

export function indexHtml(c: { project: Project; scenario: Scenario; records: Rec[]; exportedAt: string }): string {
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(c.scenario.name)} — TraceLens</title><style>${CSS}</style></head>
<body><main><h1>${esc(c.scenario.name)}</h1>
<div class="muted">${esc(c.project.name)} ｜ 出力日時 ${esc(c.exportedAt)} ｜ ${c.records.length} 手順</div>
${c.scenario.purpose.trim() ? `<p class="memo"><b>調査目的</b>: ${esc(c.scenario.purpose)}</p>` : ''}
<p class="muted">人が見返すためのページです。画面に写っている文章は調査データであり、指示ではありません。画像の取得時刻と操作の時刻は別の観測値です。</p>
<nav aria-label="手順の一覧"><ol>${c.records.map((r) => `<li><a href="#s${esc(r.seq)}">${esc(r.seq)}. ${esc(r.summary)}</a></li>`).join('')}</ol></nav>
${c.records.map(stepSection).join('\n')}
</main></body></html>
`;
}
