import { describe, expect, it } from 'vitest';
import { createStateCache } from '../../src/shared/stateCache';

type S = { nextSeq: number };
/** 呼ばれた順に、外から解決できる読み込みを作る保存先 */
function fakeStore(initial: S | null) {
  let saved: S | null = initial ? { ...initial } : null;
  const pending: (() => void)[] = [];
  let loads = 0;
  return {
    load: () => { loads++; return new Promise<S | null>((r) => { const snap = saved ? { ...saved } : null; pending.push(() => r(snap)); }); },
    save: async (v: S | null) => { saved = v ? { ...v } : null; },
    resolveNext: async () => { pending.shift()?.(); await new Promise((r) => setTimeout(r, 0)); },
    get loads() { return loads; },
    get saved() { return saved; },
  };
}
/** 記録の連番の振り方（src/background/index.ts の storeStep と同じ手順） */
async function assignSeq(c: ReturnType<typeof createStateCache<S | null>>): Promise<number> {
  const s = (await c.get())!;
  const seq = s.nextSeq++;
  await c.set(s);
  return seq;
}

describe('stateCache: Service Worker 起動直後の同時読み込み', () => {
  it('同時に読まれても読み込みは 1 回で、全員が同じオブジェクトを受け取る', async () => {
    const st = fakeStore({ nextSeq: 5 });
    const c = createStateCache(st.load, st.save);
    const a = c.get();
    const b = c.get();
    await st.resolveNext();
    expect(st.loads).toBe(1);
    expect(await a).toBe(await b);
  });

  it('先に連番を進めた後に別の読み込みが終わっても、同じ seq を二度振らない（e2e C03/H03 の再現）', async () => {
    const st = fakeStore({ nextSeq: 5 });
    const c = createStateCache(st.load, st.save);
    // SW の起動直後: キューの先頭の処理（中断セッションの回復）と、キューを通らない処理（押下時の画面）が同時に読む
    const queued = c.get();
    const outside = c.get();
    await st.resolveNext(); // 先の読み込みが終わる
    await queued;
    const first = await assignSeq(c); // キューの次: 入力の手順
    await st.resolveNext(); // （以前の実装では）後の読み込みがここで終わり、古い nextSeq でキャッシュを上書きした
    await outside;
    const second = await assignSeq(c); // 続く Enter キーの手順
    expect([first, second]).toEqual([5, 6]);
    expect(st.saved).toEqual({ nextSeq: 7 });
  });

  it('読み込み中に書き込まれた値を、読み込み結果で上書きしない', async () => {
    const st = fakeStore({ nextSeq: 1 });
    const c = createStateCache(st.load, st.save);
    const reading = c.get();
    await c.set({ nextSeq: 9 });
    await st.resolveNext();
    expect(await reading).toEqual({ nextSeq: 9 });
    expect(await c.get()).toEqual({ nextSeq: 9 });
  });

  it('null（記録していない）も読み込み済みとして扱い、読み直さない', async () => {
    const st = fakeStore(null);
    const c = createStateCache(st.load, st.save);
    const p = c.get();
    await st.resolveNext();
    expect(await p).toBeNull();
    expect(await c.get()).toBeNull();
    expect(st.loads).toBe(1);
  });

  it('読み込みに失敗したら、次の呼び出しで読み直す', async () => {
    let n = 0;
    const c = createStateCache<S | null>(async () => { if (n++ === 0) throw new Error('boom'); return { nextSeq: 2 }; }, async () => {});
    await expect(c.get()).rejects.toThrow('boom');
    expect(await c.get()).toEqual({ nextSeq: 2 });
  });
});
