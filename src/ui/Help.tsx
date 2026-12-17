import { useEffect, useId, useRef, useState } from 'react';
import { t, type TKey } from './i18n';

/** 説明がある項目。文言は辞書の help.<topic>（改行区切りで「できること・使う場面・例」の 3 行） */
export type HelpTopic = { [K in TKey]: K extends `help.${infer T}` ? (T extends `_${string}` ? never : T) : never }[TKey];
const HEADS = ['help._what', 'help._when', 'help._ex'] as const;
const WIDTH = 300;

/** 「？」ボタン。押すと説明を出す。スクロールする枠の中でも切れないよう、画面に対して位置を決める。 */
export function Help({ topic }: { topic: HelpTopic }) {
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const out = (e: Event) => { if (!wrap.current?.contains(e.target as Node)) close(); };
    window.addEventListener('keydown', key, true); window.addEventListener('mousedown', out); window.addEventListener('scroll', out, true); window.addEventListener('resize', close);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('mousedown', out); window.removeEventListener('scroll', out, true); window.removeEventListener('resize', close); };
  }, [pos]);
  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault(); e.stopPropagation(); // label・summary の中に置いても、その操作を起こさない
    if (pos) { setPos(null); return; }
    const r = e.currentTarget.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, innerWidth - WIDTH - 8));
    setPos(r.bottom > innerHeight * 0.6 ? { left, bottom: innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
  };
  const lines = t(`help.${topic}` as TKey).split('\n');
  return (
    <span className="help" ref={wrap}>
      <button type="button" className="help-btn" data-testid={`help-${topic}`} aria-label={t('help._open')} aria-expanded={!!pos} aria-describedby={pos ? id : undefined} onClick={toggle}>?</button>
      {pos && <span className="help-pop" role="note" id={id} data-testid="help-pop" style={{ ...pos, width: WIDTH }} onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
        {lines.map((l, i) => <span key={i}><b>{t(HEADS[i])}</b>{l}</span>)}
      </span>}
    </span>
  );
}
