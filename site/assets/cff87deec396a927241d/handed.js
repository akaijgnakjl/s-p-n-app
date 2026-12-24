// 「スマホとつなぐ」で相手に渡し終えた工事の印（工事の id:最後に直した時刻）。直すと時刻が変わるので、印は自然に外れる。
const STORE_KEY = 'spn-handed', MAX = 60;
export function createHandedStore(store = globalThis.localStorage) {
  const read = () => { try { const value = JSON.parse(store?.getItem(STORE_KEY) || '[]'); return Array.isArray(value) ? value.filter(key => typeof key === 'string').slice(-MAX) : []; } catch { return []; } };
  const memory = new Set(read());
  return {
    has: key => memory.has(key),
    add(key) { memory.delete(key); memory.add(key); try { store?.setItem(STORE_KEY, JSON.stringify([...memory].slice(-MAX))); } catch { /* 覚えられなくても、開いている間は使える */ } },
  };
}
