// PC とスマホの直接受け渡し（画面は持たない。画面は ui/transfer-view.js）。
// つなぐ相手を知らせる所だけ、登録のいらない公開の試験サーバー（MQTT・2 か所）を使う。
// 知らせの中身は QR の中の鍵で暗号にし、写真や工事のデータは中継なしで端末から端末へ直接送る。
const BLOCK = 4 * 1024 * 1024, WINDOW = 4, CHUNK = 64 * 1024, MAX_BYTES = 1_100_000_000;
const BROKERS = [['A', 'wss://broker.emqx.io:8084/mqtt'], ['B', 'wss://broker.hivemq.com:8884/mqtt']];
const enc = new TextEncoder(), dec = new TextDecoder();
export const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
const hex = u8 => [...u8].map(v => v.toString(16).padStart(2, '0')).join('');
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const sizeLabel = n => n < 1e6 ? `${(n / 1e3).toFixed(1)} KB` : `${(n / 1e6).toFixed(1)} MB`;

/** QR の中身から、つなぐ場所と鍵を取り出す。写真帳の QR でなければ null（開くサイトは見ない＝ほかのサイトへは移らない）。 */
export function parsePairLink(text) {
  const found = /#1\.([0-9a-f]{20})\.([A-Za-z0-9_-]{22})$/.exec(String(text || ''));
  return found ? { room: found[1], secret: found[2] } : null;
}

const mstr = s => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
const mpkt = (head, body) => { const l = []; let n = body.length; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; l.push(d); } while (n); return new Uint8Array([head, ...l, ...body]); };
/** MQTT 3.1.1 のうち、知らせを送る・受けるのに要る分だけ（QoS 0・残さない） */
class Signal {
  constructor([name, url], topicIn, { onReady, onText, onFail }) { Object.assign(this, { name, url, topicIn, onReady, onText, onFail, ready: false, tries: 0, dead: false }); }
  connect() {
    if (this.dead) return; clearTimeout(this.again); let sock; try { sock = this.ws = new WebSocket(this.url, 'mqtt'); } catch { this.retry(); return; }
    let buf = new Uint8Array(0); sock.binaryType = 'arraybuffer'; const slow = setTimeout(() => sock.close(), 15000);
    sock.onopen = () => sock.send(mpkt(0x10, [...mstr('MQTT'), 4, 2, 0, 60, ...mstr(`spn${hex(rnd(8))}`)]));
    sock.onmessage = e => {
      const add = new Uint8Array(e.data), all = new Uint8Array(buf.length + add.length); all.set(buf); all.set(add, buf.length); buf = all;
      for (;;) {
        let len = 0, mulp = 1, p = 1; for (;; p++) { if (p >= buf.length) return; len += (buf[p] & 127) * mulp; mulp *= 128; if (!(buf[p] & 128)) { p++; break; } if (p > 4) { sock.close(); return; } }
        if (len > 65536) { sock.close(); return; } if (buf.length < p + len) return; const type = buf[0] >> 4, body = buf.slice(p, p + len); buf = buf.slice(p + len);
        if (type === 2) { if (body[1] !== 0) { sock.close(); return; } sock.send(mpkt(0x82, [0, 1, ...mstr(this.topicIn), 0])); }
        else if (type === 9) { clearTimeout(slow); this.ready = true; this.tries = 0; clearInterval(this.beat); this.beat = setInterval(() => { if (sock.readyState === 1) sock.send(new Uint8Array([0xc0, 0])); }, 25000); this.onReady(this); }
        else if (type === 3) { const n = body[0] << 8 | body[1]; this.onText(dec.decode(body.subarray(2 + n))); }
      }
    };
    sock.onclose = () => { clearTimeout(slow); clearInterval(this.beat); if (sock !== this.ws || this.dead) return; this.ready = false; this.retry(); };
  }
  retry() { if (this.dead) return; this.tries++; this.onFail(this); clearTimeout(this.again); this.again = setTimeout(() => this.connect(), Math.min(20000, 2000 * this.tries)); }
  send(topic, text) { if (this.ready && this.ws.readyState === 1) this.ws.send(mpkt(0x30, [...mstr(topic), ...enc.encode(text)])); }
  stop() { this.dead = true; clearTimeout(this.again); clearInterval(this.beat); this.ws?.close(); }
}

const gathered = p => new Promise(r => { if (p.iceGatheringState === 'complete') return r(); const t = setTimeout(r, 2500); p.addEventListener('icegatheringstatechange', () => { if (p.iceGatheringState === 'complete') { clearTimeout(t); r(); } }); });
const kinds = sdp => { const c = [...String(sdp).matchAll(/a=candidate:\S+ \d+ (\S+) \d+ (\S+) \d+ typ (\S+)/g)]; return `${c.length}件（${c.some(x => x[2].endsWith('.local')) ? '名前だけ' : c.length ? 'アドレスあり' : 'なし'}）`; };
const digest = async buf => b64(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)));
export const transferSupported = () => Boolean(globalThis.RTCPeerConnection && globalThis.WebSocket && globalThis.crypto?.subtle);

/**
 * onChange：表示を直す時。onFile(file, id)：受け取り終わった時。onOffered：つなぐ知らせを送った時（カメラを止めてよい）。
 * onOpened(id)：送った工事を相手が開き終えた時。
 */
export function createTransfer({ onChange = () => {}, onFile = () => {}, onOpened = () => {}, onOffered = () => {}, baseURL = () => `${location.origin}${location.pathname}` } = {}) {
  const state = { role: null, text: '', kind: '', linked: false, help: false, url: '', jobs: [], log: [] };
  let t0 = Date.now(), key, room = '', partner = '', sigs = [], pc = null, dc = null, session = 0;
  let offerNo = '', nowNo = '', offerTimer, offering = false, offerCount = 0;
  let out = null, inc = null, rx = Promise.resolve(), wake = null, openedLater = [];
  const queue = [];
  const changed = () => onChange(state);
  function log(text) { state.log.push(`${((Date.now() - t0) / 1000).toFixed(1)}秒 ${text}`); if (state.log.length > 200) state.log.splice(5, 1); }
  function setState(text, kind = '') { state.text = text; state.kind = kind; changed(); }
  const linked = () => dc?.readyState === 'open';
  const busy = () => Boolean(out && !out.done || inc && !inc.done || queue.length);

  // ── 相手への知らせ（中身は鍵で暗号にする） ──
  async function seal(o) { const iv = rnd(12), c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(o)))); return `${b64(iv)}.${b64(c)}`; }
  async function unseal(s) { const [a, b] = String(s).split('.'); return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(a) }, key, unb64(b)))); }
  const topicOf = host => `survey-photo-note/${room}/${host ? 'pc' : 'phone'}`;
  const isHost = () => state.role === 'host';
  const signalReady = () => sigs.some(s => s.ready);
  function connectSignal() {
    sigs.forEach(s => s.stop()); const mine = session;
    sigs = BROKERS.map(b => new Signal(b, topicOf(isHost()), {
      onReady: s => { if (mine !== session) return; log(`橋渡し${s.name} につながった`); onSignalReady(); },
      onText: text => { if (mine === session) void onSignal(text); },
      onFail: s => {
        if (mine !== session) return; if (s.tries === 1 || s.tries === 5) log(`橋渡し${s.name} につながらない（${s.tries}回目）`);
        if (!linked() && sigs.length && sigs.every(x => !x.ready && x.tries >= 2)) { state.help = true; setState('橋渡しのサーバーにつながりません。電波がないか、会社のネットワークで止められているかもしれません。つなぎ直しています…', 'bad'); }
      },
    }));
    sigs.forEach(s => s.connect());
  }
  function onSignalReady() { if (linked()) return; if (isHost()) { if (!pc || pc.connectionState !== 'connecting') setState('スマホが QR を読むのを待っています…'); } else if (!offerNo) void startOffer(); }
  async function onSignal(text) {
    let p; try { p = await unseal(text); } catch { log('鍵の合わない知らせを捨てた'); return; }
    if (isHost() && p.k === 'offer') void onOffer(p); if (state.role === 'guest' && p.k === 'answer') void onAnswer(p);
  }
  async function tell(o) { const topic = topicOf(!isHost()), e = await seal(o); sigs.forEach(s => s.send(topic, e)); }

  // ── 端末から端末への直接のつながり（中継サーバーは使わない） ──
  function dropPeer() {
    if (dc) dc.onclose = dc.onopen = dc.onmessage = null;
    if (pc) { pc.onconnectionstatechange = null; pc.ondatachannel = null; pc.close(); }
    pc = null; dc = null; state.linked = false;
  }
  function newPeer() {
    dropPeer(); const p = pc = new RTCPeerConnection({ iceServers: [] });
    p.onconnectionstatechange = () => { if (p !== pc) return; log(`つながりの状態：${p.connectionState}`); if (p.connectionState === 'failed') lost(); };
    return p;
  }
  function useChannel(ch) {
    dc = ch; ch.binaryType = 'arraybuffer'; ch.bufferedAmountLowThreshold = 512 * 1024;
    ch.onopen = () => {
      if (ch !== dc) return; clearTimeout(offerTimer); offerCount = 0; state.help = false; state.linked = true;
      log(`直接つながった（1回の大きさの上限 ${pc.sctp?.maxMessageSize ?? '不明'}）`); setState('つながりました（同じネットワークの中で直接）', 'ok');
      const later = openedLater; openedLater = []; later.forEach(id => say({ t: 'opened', id }));
      if (out && !out.done) offerFile(); nextOut();
    };
    ch.onmessage = e => { rx = rx.then(() => onData(ch, e.data)).catch(error => log(`受け取りの失敗：${error.message}`)); };
    ch.onclose = () => { if (ch === dc) lost(); };
  }
  function lost() {
    state.linked = false; if (out) out.gen++; if (!state.role) return;
    if (isHost()) { state.help = true; setState('つながりが切れました。スマホの画面を開くと、つなぎ直します…', 'bad'); }
    else { setState('つながりが切れました。つなぎ直しています…', 'bad'); clearTimeout(offerTimer); offerTimer = setTimeout(startOffer, 1500); }
  }
  async function startOffer() {
    if (state.role !== 'guest' || linked() || offering || !signalReady()) return; offering = true; clearTimeout(offerTimer); const mine = session;
    try {
      offerCount++; setState('相手の端末につないでいます…'); const p = newPeer(); useChannel(p.createDataChannel('spn', { ordered: true }));
      await p.setLocalDescription(await p.createOffer()); await gathered(p); if (p !== pc || mine !== session) return;
      offerNo = hex(rnd(6)); log(`つなぐ知らせを送る（${offerCount}回目・候補 ${kinds(p.localDescription.sdp)}）`);
      await tell({ k: 'offer', n: offerNo, c: partner, sdp: p.localDescription.sdp }); onOffered();
      offerTimer = setTimeout(() => {
        if (linked() || mine !== session) return; state.help = true;
        if (offerCount % 8 === 0) { setState('つながりませんでした。下を確かめてから「もう一度つなぐ」を押してください。', 'bad'); return; }
        setState('まだつながりません。つなぎ直しています…', 'bad'); void startOffer();
      }, 12000);
    } catch (error) { if (mine === session) { log(`つなぐ準備の失敗：${error.message}`); offerTimer = setTimeout(startOffer, 4000); } }
    finally { offering = false; }
  }
  async function onOffer(m) {
    if (partner && m.c !== partner) { log('別の端末からの知らせを断った'); void tell({ k: 'answer', n: m.n, busy: true }); return; }
    if (nowNo === m.n) return; // 2 か所の橋渡しから同じ知らせが届く
    nowNo = m.n; partner = m.c; setState('スマホとつないでいます…'); log(`相手から知らせが来た（候補 ${kinds(m.sdp)}）`);
    const p = newPeer(); p.ondatachannel = e => useChannel(e.channel);
    try { await p.setRemoteDescription({ type: 'offer', sdp: m.sdp }); await p.setLocalDescription(await p.createAnswer()); await gathered(p); if (p !== pc) return; log(`返事を送る（候補 ${kinds(p.localDescription.sdp)}）`); await tell({ k: 'answer', n: m.n, sdp: p.localDescription.sdp }); }
    catch (error) { log(`返事の失敗：${error.message}`); }
  }
  async function onAnswer(m) {
    if (m.n !== offerNo || !pc || pc.signalingState !== 'have-local-offer') return;
    if (m.busy) { clearTimeout(offerTimer); setState('この QR は、もう別の端末が使っています。QR を出した側で「QR を作り直す」を押してください。', 'bad'); return; }
    log(`返事が来た（候補 ${kinds(m.sdp)}）`); try { await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }); } catch (error) { log(`返事の読み取り失敗：${error.message}`); }
  }

  // ── 工事データの受け渡し（4MB ごとに照合・途中で切れたら続きから） ──
  const say = o => { if (linked()) dc.send(JSON.stringify(o)); };
  async function keepAwake(on) { try { if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } else if (!on && wake) { await wake.release(); wake = null; } } catch { wake = null; } }
  function newJob(id, dir, name, size) { const job = { id, dir, name, size, done: 0, rate: 0, state: 'waiting', text: '相手の準備を待っています…' }; state.jobs.unshift(job); if (state.jobs.length > 40) state.jobs.pop(); changed(); return job; }
  function moved(job, bytes, since, base) { const s = (Date.now() - since) / 1000; job.done = Math.min(bytes, job.size); job.state = 'moving'; job.rate = s > 0.5 ? (job.done - base) / s : 0; job.text = `${sizeLabel(job.done)} / ${sizeLabel(job.size)}${job.rate ? `　毎秒 ${sizeLabel(job.rate)}` : ''}`; changed(); }
  function ended(job, ok, text) { if (ok) job.done = job.size; job.state = ok ? 'done' : 'failed'; job.text = text; void keepAwake(busy()); changed(); }
  function nextOut() { if ((!out || out.done) && queue.length && linked()) { const { id, blob, name } = queue.shift(); out = { id, file: blob, name, n: Math.ceil(blob.size / BLOCK), acked: 0, gen: 0, done: false, start: 0, job: state.jobs.find(j => j.id === id) }; offerFile(); } }
  function offerFile() { void keepAwake(true); say({ t: 'file', id: out.id, name: out.name, size: out.file.size, type: out.file.type, bs: BLOCK }); }
  async function pump(from, g) {
    const o = out, gen = ++o.gen, ch = dc, since = Date.now(), base = from * BLOCK; o.acked = from;
    if (!o.start) { o.start = Date.now(); log(`送り始め：${sizeLabel(o.file.size)}`); } else log(`続きから送る（${from}/${o.n}）`);
    const alive = () => o.gen === gen && !o.done && ch === dc && ch.readyState === 'open';
    o.tick = () => moved(o.job, o.acked * BLOCK, since, base); o.tick(); say({ t: 'from', id: o.id, i: from, g });
    try {
      for (let i = from; i < o.n; i++) {
        while (alive() && i - o.acked >= WINDOW) await sleep(15); if (!alive()) return;
        const buf = await o.file.slice(i * BLOCK, (i + 1) * BLOCK).arrayBuffer(), h = await digest(buf), size = Math.min(CHUNK, pc?.sctp?.maxMessageSize || CHUNK);
        for (let k = 0; k < buf.byteLength; k += size) { while (alive() && ch.bufferedAmount > 2 * 1024 * 1024) await Promise.race([new Promise(r => ch.addEventListener('bufferedamountlow', r, { once: true })), sleep(200)]); if (!alive()) return; ch.send(new Uint8Array(buf, k, Math.min(size, buf.byteLength - k))); }
        if (!alive()) return; say({ t: 'block', id: o.id, i, h });
      }
    } catch (error) { if (!alive()) return; log(`送りの失敗：${error.name} ${error.message}`); o.done = true; say({ t: 'stop', id: o.id }); ended(o.job, false, `送れませんでした：写真を読めません（${error.name}）。もう一度「送る」を押してください。`); nextOut(); }
  }
  async function onData(ch, data) {
    if (ch !== dc) return;
    if (typeof data !== 'string') { if (inc?.live) { inc.parts.push(data); inc.got += data.byteLength; if (inc.got > inc.bs) { log('大きすぎる塊を捨てた'); ask(); } } return; }
    const m = JSON.parse(data);
    if (m.t === 'file') {
      if (!inc || inc.id !== m.id) {
        const id = String(m.id || ''), size = Number(m.size), bs = Number(m.bs), name = String(m.name || '作業データ.zip').slice(0, 200);
        if (!/^[0-9a-f]{12}$/.test(id) || !Number.isSafeInteger(size) || size < 1 || size > MAX_BYTES || !Number.isSafeInteger(bs) || bs < 65536 || bs > 16 * 1024 * 1024) { log('受け取れない大きさの知らせを断った'); say({ t: 'fail', id: m.id }); return; }
        if (inc && !inc.done) { inc.done = true; inc.live = false; ended(inc.job, false, '相手が送り直したので、途中のものはやめました'); }
        inc = { id, name, size, type: 'application/zip', bs, n: Math.ceil(size / bs), blocks: [], parts: [], got: 0, live: false, g: 0, bad: 0, done: false, ok: false, start: Date.now(), job: newJob(id, 'receive', name, size) }; log(`受け取り始め：${sizeLabel(size)}`);
      }
      if (inc.done) { say({ t: inc.ok ? 'done' : 'fail', id: inc.id }); return; } void keepAwake(true); ask(); return;
    }
    if (m.t === 'ready' && out?.id === m.id && !out.done) { void pump(Math.max(0, Math.min(out.n, Number(m.have) || 0)), m.g); return; }
    if (m.t === 'from' && inc?.id === m.id) { inc.live = m.g === inc.g; inc.parts = []; inc.got = 0; inc.since = Date.now(); inc.base = inc.blocks.length * inc.bs; return; }
    if (m.t === 'block' && inc?.id === m.id && inc.live) {
      const blob = new Blob(inc.parts), buf = await blob.arrayBuffer(); inc.parts = []; inc.got = 0;
      if (m.i !== inc.blocks.length || await digest(buf) !== m.h) { inc.bad++; log(`照合が合わないので送り直してもらう（${m.i}）`); if (inc.bad > 5) { inc.live = false; inc.done = true; say({ t: 'fail', id: inc.id }); ended(inc.job, false, '受け取れませんでした（照合が合いません）'); return; } ask(); return; }
      inc.blocks.push(blob); say({ t: 'ack', id: inc.id, i: m.i }); moved(inc.job, inc.blocks.length * inc.bs, inc.since, inc.base); if (inc.blocks.length === inc.n) finish(); return;
    }
    if (m.t === 'ack' && out?.id === m.id && !out.done) { out.acked = m.i + 1; out.tick?.(); return; }
    if ((m.t === 'done' || m.t === 'fail') && out?.id === m.id && !out.done) {
      out.done = true; out.gen++; const s = (Date.now() - out.start) / 1000, size = out.file.size; out.file = null;
      if (m.t === 'done') { log(`送り終わり：${sizeLabel(size)}・${s.toFixed(1)}秒`); ended(out.job, true, `送り終わりました（${sizeLabel(size)}・${s.toFixed(1)}秒）。相手の画面に「この工事を開く」が出たら、押してください。`); }
      else { log('送りの失敗：相手が受け取れなかった'); ended(out.job, false, '送れませんでした。もう一度「送る」を押してください。'); }
      nextOut(); return;
    }
    if (m.t === 'stop' && inc?.id === m.id && !inc.done) { inc.live = false; inc.done = true; inc.blocks = []; ended(inc.job, false, '相手がやめました'); return; }
    if (m.t === 'opened') { const job = state.jobs.find(j => j.id === m.id && j.dir === 'send'); if (job && !job.opened) { job.opened = true; job.text = '相手の端末で開きました。'; log('相手が開いた'); changed(); onOpened(job.id); } }
  }
  function ask() { inc.live = false; inc.g++; inc.parts = []; inc.got = 0; say({ t: 'ready', id: inc.id, have: inc.blocks.length, g: inc.g }); }
  function finish() {
    const r = inc, s = (Date.now() - r.start) / 1000, blob = new Blob(r.blocks, { type: r.type }); r.done = true; r.live = false; r.blocks = [];
    if (blob.size !== r.size) { say({ t: 'fail', id: r.id }); ended(r.job, false, '受け取れませんでした（大きさが違います）'); return; }
    r.ok = true; say({ t: 'done', id: r.id }); log(`受け取り終わり：${sizeLabel(r.size)}・${s.toFixed(1)}秒・照合OK`);
    ended(r.job, true, `受け取りました（${sizeLabel(r.size)}・${s.toFixed(1)}秒・中身の照合 OK）`); onFile(new File([blob], r.name, { type: r.type }), r.id);
  }

  // ── 始める・やめる ──
  function reset() {
    session++; clearTimeout(offerTimer); sigs.forEach(s => s.stop()); sigs = []; dropPeer();
    if (out && !out.done) { out.done = true; out.gen++; ended(out.job, false, 'やめました'); } if (inc && !inc.done) { inc.done = true; inc.live = false; ended(inc.job, false, 'やめました'); }
    for (const item of queue.splice(0)) { const job = state.jobs.find(j => j.id === item.id); if (job) ended(job, false, 'やめました'); }
    out = inc = null; offerNo = nowNo = partner = ''; offerCount = 0; Object.assign(state, { role: null, text: '', kind: '', linked: false, help: false, url: '' }); void keepAwake(false);
  }
  const importKey = secret => crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt', 'decrypt']);
  async function host() {
    if (!transferSupported()) throw new Error('このブラウザーでは「スマホとつなぐ」を使えません。');
    reset(); const mine = session, secret = rnd(16), k = await importKey(secret); if (mine !== session) return; t0 = Date.now(); key = k; room = hex(rnd(10)); state.role = 'host'; state.url = `${baseURL()}#1.${room}.${b64(secret)}`;
    log(`QR を出した側　${navigator.userAgent}`); setState('準備しています…'); connectSignal();
  }
  async function join(text) {
    const link = parsePairLink(text); if (!link) throw new Error('測量フォトノートの QR ではありません。相手の画面の「スマホとつなぐ」で出した QR を読んでください。');
    if (!transferSupported()) throw new Error('このブラウザーでは「スマホとつなぐ」を使えません。');
    reset(); const mine = session, k = await importKey(unb64(link.secret)); if (mine !== session) return; t0 = Date.now(); key = k; room = link.room; partner = hex(rnd(8)); state.role = 'guest';
    log(`QR を読んだ側　${navigator.userAgent}`); setState('相手の端末につないでいます…'); connectSignal();
  }
  function send(blob, name) {
    if (!linked()) throw new Error('まだつながっていません。つながってから送ってください。'); if (!blob?.size) throw new Error('空のデータは送れません。');
    const id = hex(rnd(6)); newJob(id, 'send', name, blob.size); queue.push({ id, blob, name }); nextOut(); return id;
  }
  function onVisible() {
    if (!state.role || document.hidden) return; if (busy()) void keepAwake(true);
    sigs.forEach(s => { if (!s.ready && s.ws?.readyState > 1) s.connect(); }); if (state.role === 'guest' && !linked()) { clearTimeout(offerTimer); void startOffer(); }
  }
  globalThis.document?.addEventListener('visibilitychange', onVisible);
  return {
    state, host, join, send, retry() { if (state.role !== 'guest' || linked()) return; clearTimeout(offerTimer); if (signalReady()) void startOffer(); else connectSignal(); },
    tellOpened(id) { if (linked()) say({ t: 'opened', id }); else openedLater.push(id); },
    close() { reset(); changed(); }, get linked() { return linked(); }, get busy() { return busy(); }, get receiving() { return Boolean(inc && !inc.done); }, drop() { dc?.close(); },
  };
}
