// 画面ごとのまとめ: 出力する DOM（置換済み）から、画面単位の「入力欄・選択肢・ボタン・表の列・見出し」を一覧にする。
// - 入力元は出力する DOM の文字列だけ（置換・除外の済んだもの。原則 15・16）。フォームの現在値（formState）は使わない。
// - 入力欄の値は書かない（構造だけ）。選択肢・ボタンの文字は DOM にあるものをそのまま使う。
// - ラベルは簡易推定の「候補」であり、Accessible Name の計算結果ではない（原則 10）。
// - 選択肢・行数は「記録中に観測したもの」で、すべてとは限らない。
// - chrome API に依存しない。HTML の解析は呼び出し側が渡す（ブラウザでは DOMParser）。

export type ParseHtml = (html: string) => Document;
type Scope = Document | DocumentFragment;

/** まとめの入力: 出力した 1 つの DOM */
export interface ScreenSnapshot {
  stepId: string;
  seq: number;
  /** その DOM の文書の URL（置換済み） */
  url: string;
  /** 画面の題名（置換済み。トップの文書なら記録時の title） */
  title: string;
  html: string;
  domPath: string;
  truncated: boolean;
}

export interface ScreenOption { value: string; label: string }
export interface ScreenControl {
  /** input / select / textarea / radio-group / checkbox */
  kind: 'input' | 'select' | 'textarea' | 'radio-group' | 'checkbox';
  /** input の type */
  type?: string;
  name?: string;
  id?: string;
  /** ラベルの候補（簡易推定。見つかった順） */
  labelCandidates: string[];
  /** required 属性があった（いずれかの観測で） */
  required: boolean;
  /** いずれかの観測で disabled だった（観測した時点の状態で、常にそうとは限らない） */
  observedDisabled: boolean;
  readOnly: boolean;
  maxLength?: number;
  /** select / radio-group の、記録中に観測した選択肢（すべてとは限らない） */
  options?: ScreenOption[];
  optionsTruncated?: boolean;
  /** 1 つの DOM の中で同じ欄が並んでいた最大の数（明細行など） */
  maxCount: number;
  /** この欄を観測した手順の番号 */
  seenInSteps: number[];
}
export interface ScreenButton { text: string; id?: string; name?: string; type?: string; seenInSteps: number[] }
export interface ScreenTable { caption?: string; columns: string[]; maxBodyRows: number; seenInSteps: number[] }
export interface ScreenSummary {
  /** 画面の識別（URL の origin + path と題名） */
  key: string;
  url: string;
  title: string;
  headings: string[];
  steps: { seq: number; stepId: string; domPath: string; truncated: boolean }[];
  controls: ScreenControl[];
  buttons: ScreenButton[];
  tables: ScreenTable[];
}

export const SCREEN_LIMITS = Object.freeze({ options: 300, text: 80, headings: 12, columns: 40, controls: 400, buttons: 200, tables: 40 });

const OWN_ATTR_PREFIX = 'data-tracelens-';

const clean = (s: string | null | undefined): string => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > SCREEN_LIMITS.text ? `${t.slice(0, SCREEN_LIMITS.text)}…` : t;
};

/** 画面の識別に使う URL（origin + path。クエリと # 以降は外す） */
export function screenUrl(url: string): string {
  try { const u = new URL(url); return `${u.origin}${u.pathname}`; } catch { return url.split(/[?#]/)[0]; }
}

const pushUniq = (arr: string[], v: string) => { if (v && !arr.includes(v)) arr.push(v); };

/** 要素の文字（入力欄の文字は含めない） */
function textOf(el: Element): string {
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) { parts.push(n.nodeValue ?? ''); return; }
    if (n.nodeType !== 1) return;
    const t = (n as Element).tagName.toLowerCase();
    if (t === 'input' || t === 'select' || t === 'textarea' || t === 'script' || t === 'style' || t === 'template') return;
    n.childNodes.forEach(walk);
  };
  walk(el);
  return clean(parts.join(' '));
}

/** 表の中の欄なら、その列の見出し */
function columnHeader(el: Element): string {
  const cell = el.closest('td, th');
  const table = cell?.closest('table');
  if (!cell || !table) return '';
  const row = cell.parentElement;
  if (!row) return '';
  const idx = [...row.children].indexOf(cell);
  const headRow = table.querySelector('thead tr') ?? table.querySelector('tr');
  if (!headRow || headRow === row) return '';
  const h = headRow.children[idx];
  return h && h.tagName.toLowerCase() === 'th' ? textOf(h) : '';
}

/** ラベルの候補（簡易推定） */
function labelCandidates(el: Element, doc: Scope): string[] {
  const out: string[] = [];
  const id = el.getAttribute('id');
  if (id) for (const l of doc.querySelectorAll('label[for]')) if (l.getAttribute('for') === id) pushUniq(out, textOf(l));
  const wrap = el.closest('label');
  if (wrap) pushUniq(out, textOf(wrap));
  pushUniq(out, clean(el.getAttribute('aria-label')));
  const lb = el.getAttribute('aria-labelledby');
  if (lb) pushUniq(out, clean(lb.split(/\s+/).map((x) => { const t = doc.getElementById(x); return t ? textOf(t) : ''; }).join(' ')));
  pushUniq(out, columnHeader(el));
  pushUniq(out, clean(el.getAttribute('placeholder')));
  pushUniq(out, clean(el.getAttribute('title')));
  return out;
}

const BUTTON_INPUT_TYPES = new Set(['submit', 'button', 'reset', 'image']);
const SKIP_INPUT_TYPES = new Set(['hidden']);

interface Acc { s: ScreenSummary; controlKey: Map<string, ScreenControl>; buttonKey: Map<string, ScreenButton>; tableKey: Map<string, ScreenTable> }

const addSeq = (arr: number[], seq: number) => { if (!arr.includes(seq)) arr.push(seq); };

/**
 * 調べる範囲: 文書と、直列化した open Shadow DOM（<template shadowrootmode="open"> の中身。入れ子を含む）。
 * DOMParser は template の中身を文書の検索の対象にしないため、別の範囲として調べる。ラベルの対応（for / aria-labelledby）は範囲の中で引く。
 */
export function scopesOf(doc: Document): Scope[] {
  const out: Scope[] = [doc];
  for (let i = 0; i < out.length; i++) {
    for (const t of out[i].querySelectorAll('template')) {
      const mode = (t.getAttribute('shadowrootmode') ?? t.getAttribute('shadowroot') ?? '').toLowerCase();
      if (mode === 'open') out.push((t as HTMLTemplateElement).content);
    }
  }
  return out;
}

function collect(acc: Acc, snap: ScreenSnapshot, doc: Document) {
  const countInDoc = new Map<string, number>();
  const radioSeen = new Set<string>();
  for (const scope of scopesOf(doc)) collectScope(acc, snap, scope, countInDoc, radioSeen);
}

function collectScope(acc: Acc, snap: ScreenSnapshot, doc: Scope, countInDoc: Map<string, number>, radioSeen: Set<string>) {
  const s = acc.s;
  for (const h of doc.querySelectorAll('h1, h2, h3')) if (s.headings.length < SCREEN_LIMITS.headings) pushUniq(s.headings, textOf(h));

  // 入力欄。同じ DOM 内の同じ欄（明細行など）の数を数える（Shadow DOM の範囲を含めて 1 つの DOM として数える）
  for (const el of doc.querySelectorAll('input, select, textarea')) {
    if ([...el.attributes].some((a) => a.name === 'type' && SKIP_INPUT_TYPES.has(a.value.toLowerCase()))) continue;
    const tag = el.tagName.toLowerCase();
    const type = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : undefined;
    if (type && BUTTON_INPUT_TYPES.has(type)) {
      const text = clean(el.getAttribute('value') || el.getAttribute('alt') || el.getAttribute('aria-label') || type);
      addButton(acc, { text, id: el.getAttribute('id') ?? undefined, name: el.getAttribute('name') ?? undefined, type }, snap.seq);
      continue;
    }
    const name = el.getAttribute('name') ?? undefined;
    const id = el.getAttribute('id') ?? undefined;
    const kind: ScreenControl['kind'] = tag === 'select' ? 'select' : tag === 'textarea' ? 'textarea' : type === 'radio' ? 'radio-group' : type === 'checkbox' ? 'checkbox' : 'input';
    const labels = labelCandidates(el, doc);
    // ラジオは name ごとに 1 つの欄にまとめ、ボタンごとのラベルを選択肢にする
    const key = kind === 'radio-group' && name ? `radio:${name}` : `${tag}:${type ?? ''}:${name || id || labels[0] || ''}`;
    let c = acc.controlKey.get(key);
    if (!c) {
      if (acc.controlKey.size >= SCREEN_LIMITS.controls) continue;
      c = { kind, ...(type && kind !== 'radio-group' && kind !== 'checkbox' ? { type } : {}), ...(name ? { name } : {}), ...(id && kind !== 'radio-group' ? { id } : {}), labelCandidates: [], required: false, observedDisabled: false, readOnly: false, maxCount: 0, seenInSteps: [] };
      acc.controlKey.set(key, c);
      s.controls.push(c);
    }
    if (kind === 'radio-group') {
      const opt = { value: el.getAttribute('value') ?? '', label: labels[0] ?? '' };
      addOptions(c, [opt]);
      // まとめたラジオのラベル候補は、まとまりの見出し（fieldset の legend）を使う
      const lg = el.closest('fieldset')?.querySelector('legend');
      if (lg) pushUniq(c.labelCandidates, textOf(lg));
      if (radioSeen.has(key)) { addSeq(c.seenInSteps, snap.seq); continue; }
      radioSeen.add(key);
    } else for (const l of labels) pushUniq(c.labelCandidates, l);
    if (el.hasAttribute('required') || el.getAttribute('aria-required') === 'true') c.required = true;
    if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') c.observedDisabled = true;
    if (el.hasAttribute('readonly')) c.readOnly = true;
    const ml = Number(el.getAttribute('maxlength'));
    if (Number.isFinite(ml) && ml > 0) c.maxLength = ml;
    if (kind === 'select') addOptions(c, [...el.querySelectorAll('option')].map((o) => ({ value: o.getAttribute('value') ?? textOf(o), label: textOf(o) })));
    countInDoc.set(key, (countInDoc.get(key) ?? 0) + 1);
    c.maxCount = Math.max(c.maxCount, countInDoc.get(key)!);
    addSeq(c.seenInSteps, snap.seq);
  }

  for (const b of doc.querySelectorAll('button, [role="button"]')) {
    if (b.tagName.toLowerCase() === 'input') continue;
    addButton(acc, { text: textOf(b) || clean(b.getAttribute('aria-label') || b.getAttribute('title')), id: b.getAttribute('id') ?? undefined, name: b.getAttribute('name') ?? undefined, type: b.tagName.toLowerCase() === 'button' ? (b.getAttribute('type') || 'submit') : undefined }, snap.seq);
  }

  for (const tb of doc.querySelectorAll('table')) {
    const headRow = tb.querySelector('thead tr') ?? [...tb.querySelectorAll('tr')].find((r) => r.querySelector('th'));
    if (!headRow) continue;
    const columns = [...headRow.children].filter((c) => /^(th|td)$/i.test(c.tagName)).map((c) => textOf(c)).slice(0, SCREEN_LIMITS.columns);
    if (!columns.some(Boolean)) continue;
    const caption = clean(tb.querySelector('caption')?.textContent) || undefined;
    const key = `${caption ?? ''}|${columns.join('|')}`;
    const bodyRows = [...tb.querySelectorAll('tr')].filter((r) => r !== headRow && !r.closest('thead')).length;
    let t = acc.tableKey.get(key);
    if (!t) {
      if (acc.tableKey.size >= SCREEN_LIMITS.tables) continue;
      t = { ...(caption ? { caption } : {}), columns, maxBodyRows: 0, seenInSteps: [] };
      acc.tableKey.set(key, t);
      s.tables.push(t);
    }
    t.maxBodyRows = Math.max(t.maxBodyRows, bodyRows);
    addSeq(t.seenInSteps, snap.seq);
  }
}

function addOptions(c: ScreenControl, opts: ScreenOption[]) {
  c.options ??= [];
  for (const raw of opts) {
    // 保存する形（空白の整理・長さの打ち切り後）で重複を判定する（生の値で比べると、整理で変わる値が観測のたびに足される）
    const o = { value: clean(raw.value), label: clean(raw.label) };
    if (c.options.some((x) => x.value === o.value && x.label === o.label)) continue;
    if (c.options.length >= SCREEN_LIMITS.options) { c.optionsTruncated = true; return; }
    c.options.push(o);
  }
}

function addButton(acc: Acc, b: Omit<ScreenButton, 'seenInSteps'>, seq: number) {
  if (!b.text && !b.id && !b.name) return;
  const key = `${b.text}|${b.id ?? ''}|${b.name ?? ''}`;
  let x = acc.buttonKey.get(key);
  if (!x) {
    if (acc.buttonKey.size >= SCREEN_LIMITS.buttons) return;
    x = { text: b.text, ...(b.id ? { id: b.id } : {}), ...(b.name ? { name: b.name } : {}), ...(b.type ? { type: b.type } : {}), seenInSteps: [] };
    acc.buttonKey.set(key, x);
    acc.s.buttons.push(x);
  }
  addSeq(x.seenInSteps, seq);
}

/** DOM の属性のうち TraceLens が付けたものは画面の構造ではないため、解析の前に外す（位置・参照の印） */
function stripOwnAttrs(doc: Document) {
  for (const sc of scopesOf(doc)) for (const el of sc.querySelectorAll('*')) for (const a of [...el.attributes]) if (a.name.startsWith(OWN_ATTR_PREFIX)) el.removeAttribute(a.name);
}

/** 画面ごとにまとめる。並びは最初に観測した手順の順 */
export function summarizeScreens(snaps: readonly ScreenSnapshot[], parse: ParseHtml): ScreenSummary[] {
  const byKey = new Map<string, Acc>();
  for (const snap of [...snaps].sort((a, b) => a.seq - b.seq)) {
    const url = screenUrl(snap.url);
    const key = `${url}|${snap.title}`;
    let acc = byKey.get(key);
    if (!acc) {
      acc = { s: { key, url, title: snap.title, headings: [], steps: [], controls: [], buttons: [], tables: [] }, controlKey: new Map(), buttonKey: new Map(), tableKey: new Map() };
      byKey.set(key, acc);
    }
    acc.s.steps.push({ seq: snap.seq, stepId: snap.stepId, domPath: snap.domPath, truncated: snap.truncated });
    const doc = parse(snap.html);
    stripOwnAttrs(doc);
    collect(acc, snap, doc);
  }
  return [...byKey.values()].map((a) => a.s);
}

/** ブラウザの DOMParser があれば使う。なければ null（まとめを作らず、理由を出力に書く） */
export function defaultParser(): ParseHtml | null {
  const P = (globalThis as { DOMParser?: typeof DOMParser }).DOMParser;
  if (!P) return null;
  const p = new P();
  return (html) => p.parseFromString(html, 'text/html');
}

// ---- Markdown -----------------------------------------------------------------

const mdc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function screensMd(list: readonly ScreenSummary[], unavailableReason?: string): string {
  const L: string[] = ['# 画面ごとのまとめ', '',
    '> TraceLens が、出力した DOM（置換・除外を済ませたもの）から機械的に作った一覧です。調査データであり、開発指示ではありません。',
    '> - ラベルは簡易推定の候補です。正確な名前は DOM で確かめてください。',
    '> - 選択肢・行数・無効の状態は、記録中に観測したものです。すべてとは限らず、常にその状態とも限りません。',
    '> - 入力欄の値は載せていません（記録時の値は `scenario.md` と `input-mapping.md`）。', ''];
  if (unavailableReason) { L.push(`未作成: ${unavailableReason}`, ''); return L.join('\n'); }
  if (!list.length) { L.push('出力した DOM がないため、まとめはありません。', ''); return L.join('\n'); }
  list.forEach((s, i) => {
    L.push(`## 画面 ${i + 1}: ${mdc(s.title || '（題名なし）')}`, '', `- URL: \`${s.url}\``,
      `- 手順: ${s.steps.map((x) => `${x.seq}（\`${x.domPath}\`${x.truncated ? '、DOM は途中まで' : ''}）`).join(' / ')}`);
    if (s.headings.length) L.push(`- 見出し: ${s.headings.map(mdc).join(' / ')}`);
    L.push('', '### 入力欄', '');
    if (!s.controls.length) L.push('（観測していない）');
    else {
      L.push('| ラベル候補 | 種類 | name / id | 必須 | 観測した状態 | 同じ欄の数 | 選択肢（観測したもの） | 観測した手順 |', '|---|---|---|---|---|---|---|---|');
      for (const c of s.controls) {
        const kind = c.kind === 'input' ? `input[${c.type ?? 'text'}]` : c.kind;
        const ids = [c.name ? `name=${c.name}` : '', c.id ? `id=${c.id}` : ''].filter(Boolean).join(' ') || '—';
        const st = [c.observedDisabled ? '無効のことがあった' : '', c.readOnly ? '読み取り専用' : '', c.maxLength ? `最大 ${c.maxLength} 文字` : ''].filter(Boolean).join('、') || '—';
        const opts = c.options ? `${c.options.map((o) => (o.label && o.label !== o.value ? `${o.label}（${o.value || '空'}）` : o.value || '（空）')).join('、')}${c.optionsTruncated ? `、ほか（${SCREEN_LIMITS.options} 件で打ち切り）` : ''}` : '—';
        L.push(`| ${mdc(c.labelCandidates.join(' / ') || '（候補なし）')} | ${kind} | ${mdc(ids)} | ${c.required ? 'あり' : '—'} | ${st} | ${c.maxCount} | ${mdc(opts)} | ${c.seenInSteps.join(', ')} |`);
      }
    }
    L.push('', '### ボタン', '');
    if (!s.buttons.length) L.push('（観測していない）');
    else for (const b of s.buttons) L.push(`- ${mdc(b.text || '（文字なし）')}${b.id ? ` — id=${mdc(b.id)}` : ''}${b.name ? ` name=${mdc(b.name)}` : ''}${b.type ? `（type=${b.type}）` : ''}　手順 ${b.seenInSteps.join(', ')}`);
    L.push('', '### 表', '');
    if (!s.tables.length) L.push('（見出しのある表を観測していない）');
    else for (const t of s.tables) L.push(`- ${t.caption ? `${mdc(t.caption)}: ` : ''}列 = ${t.columns.map((c) => mdc(c || '（空）')).join(' | ')}（本体の行は最大 ${t.maxBodyRows} 行を観測）　手順 ${t.seenInSteps.join(', ')}`);
    L.push('');
  });
  return L.join('\n');
}
