// 機密入力欄の判定。該当する欄の値は、イベント・DOM・状態データのいずれにも保存しない。

const everSensitive = new WeakSet<Element>();
const SENSITIVE_AUTOCOMPLETE = /(password|one-time-code|cc-number|cc-csc|cc-exp)/i;

// ---- 隠し項目のトークン -----------------------------------------------------------
// ログイン中の通信を守る値（CSRF トークンなど）は、人には見えないまま input[type=hidden] や meta に入っている。
// 隠し項目をすべて落とすと、行の日付や ID など画面構造の理解に必要な値も失われるため、
// 名前か値がトークンらしいものだけを保存しない（推定であり、すべてを検出できる保証はない）。

/** 保存しなかった値の位置に付ける印（値そのものは残さない） */
export const TOKEN_REDACTED_ATTR = 'data-tracelens-redacted';
const TOKEN_NAME = /csrf|xsrf|token|nonce|authenticity|__viewstate|__eventvalidation|session[-_]?(?:id|key)|^j?sid$|phpsessid|saml(?:request|response)|relaystate|assertion|secret|credential|api[-_]?key/i;
/** 値ではなく、トークンの項目名・ヘッダー名を入れる meta（例: csrf-param, _csrf_header） */
const TOKEN_META_LABEL = /(?:param|parameter|header)(?:[-_]?name)?$/i;

/** 値の形がトークンらしいか（空白なし・20 文字以上で英字と数字が混ざる。日付・短い ID・文章・URL・パスは含めない） */
export function looksLikeTokenValue(v: string): boolean {
  return v.length >= 20 && /^[A-Za-z0-9+/_=.~-]+$/.test(v) && /[A-Za-z]/.test(v) && /\d/.test(v) && !/^[./]/.test(v);
}

/** 隠し項目がトークンか（名前・ID・値の形による推定） */
export function isTokenField(f: { type?: string | null; name?: string | null; id?: string | null; value?: string | null }): boolean {
  if ((f.type ?? '').toLowerCase() !== 'hidden') return false;
  return TOKEN_NAME.test(f.name ?? '') || TOKEN_NAME.test(f.id ?? '') || looksLikeTokenValue(f.value ?? '');
}

/** meta の content がトークンか（名前による推定） */
export function isTokenMeta(name: string | null | undefined): boolean {
  return !!name && TOKEN_NAME.test(name) && !TOKEN_META_LABEL.test(name);
}

const attrOf = (tag: string, name: string): string | null => new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(tag)?.[1] ?? null;

/**
 * 保存済みの HTML（domSerialize の出力。属性は必ず二重引用符）から、トークンの値を取り除く。
 * この判定を入れる前に記録したデータと、取り込んだデータを出力するときに使う。
 */
export function redactTokensInHtml(html: string): { html: string; count: number } {
  let count = 0;
  const out = html.replace(/<(input|meta)\b(?:[^>"]|"[^"]*")*>/gi, (tag, kind: string) => {
    const isInput = kind.toLowerCase() === 'input';
    const attr = isInput ? 'value' : 'content';
    const value = attrOf(tag, attr);
    if (!value) return tag;
    const token = isInput ? isTokenField({ type: attrOf(tag, 'type'), name: attrOf(tag, 'name'), id: attrOf(tag, 'id'), value }) : isTokenMeta(attrOf(tag, 'name'));
    if (!token) return tag;
    count++;
    return tag.replace(new RegExp(`\\s${attr}="[^"]*"`, 'i'), ` ${TOKEN_REDACTED_ATTR}="token"`);
  });
  return { html: out, count };
}

export const REDACTED_NOTE = 'パスワード等の機密欄のため値を保存しない';

export function isSensitiveField(el: Element | null | undefined): boolean {
  if (!el) return false;
  if (everSensitive.has(el)) return true;
  const tag = el.tagName.toLowerCase();
  if (tag !== 'input' && tag !== 'textarea') return false;
  const type = (el.getAttribute('type') || '').toLowerCase();
  const ac = el.getAttribute('autocomplete') || '';
  // 隠し項目のトークンの判定は、type・autocomplete の判定に加えるもので、置き換えるものではない
  const token = tag === 'input' && type === 'hidden' && isTokenField({ type, name: el.getAttribute('name'), id: el.getAttribute('id'), value: (el as HTMLInputElement).value || el.getAttribute('value') });
  if (type === 'password' || SENSITIVE_AUTOCOMPLETE.test(ac) || token) {
    // 「パスワードを表示」で type=text に切り替わった後も機密として扱い続ける
    everSensitive.add(el);
    return true;
  }
  return false;
}

/** ドキュメント内の機密欄を事前に印付けする（type 切替前に観測しておくため） */
export function markSensitiveFields(root: ParentNode): void {
  root.querySelectorAll('input[type="password" i], input[autocomplete], textarea[autocomplete]').forEach((el) => { isSensitiveField(el); });
}

// ---- 値の有無・自動入力の状態（値の内容は返さない） ---------------------------------
// 機密欄でも読めるよう、ここでは値の「有無」と「初期値との違い」だけを真偽値で返す。値そのものを返す関数を足さない。

function isValueField(el: Element): el is HTMLInputElement | HTMLTextAreaElement {
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea';
}

/** 入力欄に値が入っているか（値の内容は返さない） */
export function fieldHasValue(el: Element): boolean {
  if (!isValueField(el)) return false;
  try { return el.value !== ''; } catch { return false; }
}

/** 入力欄の値が、HTML の初期値（value 属性・textarea の中身）と違うか（値の内容は返さない） */
export function valueDiffersFromDefault(el: Element): boolean {
  if (!isValueField(el)) return false;
  try { return el.value !== el.defaultValue; } catch { return false; }
}

/**
 * ブラウザの自動入力の表示（:autofill / :-webkit-autofill）に一致するか。
 * 判定できない（擬似クラスに未対応など）場合は false。一致しないことは、自動入力でないことを意味しない。
 */
export function isAutofilled(el: Element): boolean {
  for (const sel of [':autofill', ':-webkit-autofill']) {
    try { if (el.matches(sel)) return true; } catch { /* 未対応の擬似クラス */ }
  }
  return false;
}

/**
 * 自動入力の表示はあるが、値がページに渡っていない欄か。
 * Chromium は、パスワードの自動入力の値を、人がページを操作する（クリック・キー入力）まで
 * ページのスクリプトにもフォームの送信にも渡さないことがある。再生のイベント（isTrusted=false）ではこの操作にならない。
 */
export function autofillPending(el: Element): boolean {
  return isAutofilled(el) && !fieldHasValue(el);
}
