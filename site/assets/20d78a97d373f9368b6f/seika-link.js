/**
 * 成果作成（測量管理システムEX）との連携の通信。この PC の中だけ（127.0.0.1:47615）につなぐ。
 * EX が閉じていれば何も起きない（失敗は静かに「つながっていない」）。スマホでは動かさない。
 */
export const SEIKA_URL = 'http://127.0.0.1:47615/v1/';
const STORE_KEY = 'spn-seika-link';

export const isPC = () => {
  try { return globalThis.matchMedia?.('(pointer: fine)').matches === true && !/Android|iPhone|iPad|iPod|Mobile/i.test(globalThis.navigator?.userAgent || ''); }
  catch { return false; }
};

export function createSeikaLink({ onChange = () => {}, getReport = () => null, getKey = () => null, fetchImpl = (...args) => globalThis.fetch(...args), store = globalThis.localStorage, doc = globalThis.document, enabled = isPC, interval = 5000, timeout = 1500, debounce = 2000 } = {}) {
  let connected = false, hello = null, pollTimer = 0, reportTimer = 0, lastKey = null, polling = false, signature = '';
  const read = () => { try { const value = JSON.parse(store?.getItem(STORE_KEY) || '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; } };
  const write = value => { try { store?.setItem(STORE_KEY, JSON.stringify(value)); } catch { /* 覚えられなくても動く */ } };
  const handled = id => Boolean(read().handled?.[id]);
  function mark(id, how, projectId = null) {
    const value = read(), entries = Object.entries({ ...(value.handled || {}), [id]: how }).slice(-50);
    value.handled = Object.fromEntries(entries);
    const at = new Date().toISOString(), ids = [projectId].flat().filter(Boolean);
    if (how === 'applied' && ids.length) value.applied = Object.fromEntries(Object.entries({ ...(value.applied || {}), ...Object.fromEntries(ids.map(item => [item, { id, at }])) }).slice(-100));
    write(value);
  }
  const state = () => ({ connected, app: hello?.app || '', ver: hello?.ver || '', pendingId: connected && hello?.outbox?.id && !handled(hello.outbox.id) ? hello.outbox.id : null });
  const emit = () => { const next = state(), text = JSON.stringify(next); if (text !== signature) { signature = text; onChange(next); } };

  async function request(path, { method = 'GET', body } = {}) {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeout);
    try {
      return await fetchImpl(SEIKA_URL + path, { method, mode: 'cors', cache: 'no-store', credentials: 'omit', signal: controller.signal, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
    } finally { clearTimeout(timer); }
  }
  async function sendReport() {
    if (!connected) return false;
    try {
      const report = getReport();
      if (!report || new TextEncoder().encode(JSON.stringify(report)).length > 1_000_000) return false;
      const response = await request('report', { method: 'POST', body: report });
      return response.ok;
    } catch { return false; }
  }
  async function poll() {
    if (polling) return;
    polling = true;
    try {
      const response = await request('hello'), value = response.ok ? await response.json() : null;
      const ok = Boolean(value && value.protocol === 1);
      const fresh = ok && !connected;
      connected = ok; hello = ok ? value : null;
      if (fresh) { lastKey = getKey(); void sendReport(); } else if (ok) projectChanged(getKey());
    } catch { connected = false; hello = null; }
    finally { polling = false; emit(); }
  }
  function schedule() {
    clearTimeout(pollTimer); pollTimer = 0;
    if (doc?.hidden) return;
    pollTimer = setTimeout(async () => { await poll(); schedule(); }, interval);
  }
  function start() {
    if (!enabled()) return false;
    doc?.addEventListener?.('visibilitychange', () => { if (doc.hidden) { clearTimeout(pollTimer); pollTimer = 0; } else void poll().then(schedule); });
    void poll().then(schedule);
    return true;
  }
  /** 工事が変わったら（id と更新日時で見分ける）2 秒まとめて report を送る。 */
  function projectChanged(changeKey) {
    if (changeKey === lastKey) return;
    lastKey = changeKey;
    if (!connected) return;
    clearTimeout(reportTimer);
    reportTimer = setTimeout(() => { void sendReport(); }, debounce);
  }
  async function fetchOutbox() {
    const response = await request('outbox');
    if (response.status === 204) return null;
    if (!response.ok) throw new Error('成果作成から中身を受け取れませんでした。成果作成が開いているか確かめてください。');
    return response.json();
  }
  async function ack(id, projectId) {
    mark(id, 'applied', projectId); emit();
    try { const response = await request('ack', { method: 'POST', body: { id, applied: true, at: new Date().toISOString() } }); void sendReport(); return response.ok; }
    catch { return false; }
  }
  function dismiss(id) { mark(id, 'dismissed'); emit(); }
  const lastApplied = projectId => (projectId && read().applied?.[projectId]) || null;
  return { start, poll, projectChanged, sendReport, fetchOutbox, ack, dismiss, lastApplied, getState: state };
}
