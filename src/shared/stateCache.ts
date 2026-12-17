// Service Worker の進行中の状態（chrome.storage.session に置くもの）をメモリに持つための入れ物（chrome API 非依存・テスト対象）。
//
// SW の起動直後は、複数のイベント（キューを通るものと通らないもの）が同時に状態を読みに来る。
// 読み込みを呼び出しごとに行い、await の後でキャッシュに代入すると、後から終わった読み込みが、
// その間に別の処理が書き換えたキャッシュ（例: 手順の連番 nextSeq を進めた状態）を古い保存内容で上書きし、
// 同じ seq が二度振られる（e2e の C03/H03 が稀に失敗した原因。docs/verification.md 参照）。
// ここでは読み込みを 1 回にまとめ、読み込み中に書き込まれた値を読み込み結果で上書きしない。

export interface StateCache<T> {
  /** メモリ上の値を返す。未読み込みなら保存先から 1 回だけ読む（同時の呼び出しは同じ読み込みを待ち、同じオブジェクトを受け取る） */
  get(): Promise<T>;
  /** メモリ上の値を置き換えてから保存する */
  set(v: T): Promise<void>;
}

export function createStateCache<T>(load: () => Promise<T>, save: (v: T) => Promise<void>): StateCache<T> {
  let cache: { v: T } | undefined;
  let loading: Promise<T> | undefined;
  return {
    get() {
      if (cache) return Promise.resolve(cache.v);
      loading ??= load().then(
        (v) => { cache ??= { v }; loading = undefined; return cache.v; },
        (e) => { loading = undefined; throw e; },
      );
      return loading;
    },
    async set(v) {
      cache = { v };
      await save(v);
    },
  };
}
