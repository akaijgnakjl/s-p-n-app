// QR コードを作る（バイト・誤り訂正 M・型番 1〜10）。外の部品やサイトは使わない。
const enc = new TextEncoder();
export function makeQR(text) {
  const data = enc.encode(text), ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26], BLK = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
  const raw = v => { let r = (16 * v + 128) * v + 64; if (v >= 2) { const a = Math.floor(v / 7) + 2; r -= (25 * a - 10) * a - 55; if (v >= 7) r -= 36; } return r; };
  let ver = 1; const cap = v => Math.floor(raw(v) / 8) - ECC[v] * BLK[v];
  while (ver <= 10 && data.length * 8 + 4 + (ver < 10 ? 8 : 16) > cap(ver) * 8) ver++;
  if (ver > 10) throw new Error('QR にするには長すぎます');
  const bits = [], put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push(v >>> i & 1); };
  put(4, 4); put(data.length, ver < 10 ? 8 : 16); for (const b of data) put(b, 8);
  const total = cap(ver) * 8; put(0, Math.min(4, total - bits.length)); while (bits.length % 8) bits.push(0);
  for (let p = 0xec; bits.length < total; p ^= 0xec ^ 0x11) put(p, 8);
  const cw = []; for (let i = 0; i < bits.length; i += 8) cw.push(bits.slice(i, i + 8).reduce((a, b) => a << 1 | b, 0));
  const mul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = z << 1 ^ (z >>> 7) * 0x11d; z ^= (y >>> i & 1) * x; } return z; };
  const deg = ECC[ver], gen = Array(deg).fill(0); gen[deg - 1] = 1;
  for (let i = 0, root = 1; i < deg; i++, root = mul(root, 2)) for (let j = 0; j < deg; j++) { gen[j] = mul(gen[j], root); if (j + 1 < deg) gen[j] ^= gen[j + 1]; }
  const nb = BLK[ver], all = Math.floor(raw(ver) / 8), short = nb - all % nb, len = Math.floor(all / nb), blocks = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const d = cw.slice(k, k + len - deg + (i < short ? 0 : 1)); k += d.length; const rem = Array(deg).fill(0);
    for (const b of d) { const f = b ^ rem.shift(); rem.push(0); gen.forEach((g, j) => { rem[j] ^= mul(g, f); }); }
    if (i < short) d.push(null); blocks.push(d.concat(rem));
  }
  const out = []; for (let i = 0; i < blocks[0].length; i++) for (const b of blocks) if (b[i] !== null) out.push(b[i]);
  const n = ver * 4 + 17, M = Array.from({ length: n }, () => Array(n).fill(0)), F = Array.from({ length: n }, () => Array(n).fill(false));
  const set = (x, y, v) => { M[y][x] = v ? 1 : 0; F[y][x] = true; };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy; if (x >= 0 && x < n && y >= 0 && y < n) set(x, y, d !== 2 && d !== 4); }
  const al = []; if (ver > 1) { const a = Math.floor(ver / 7) + 2, step = Math.ceil((n - 13) / (a * 2 - 2)) * 2; al.push(6); for (let i = a - 2, p = n - 7 - step * (a - 2); i >= 0; i--, p += step) al.push(p); }
  al.forEach((ax, i) => al.forEach((ay, j) => { const e = al.length - 1; if (i === 0 && j === 0 || i === 0 && j === e || i === e && j === 0) return; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }));
  const format = mask => {
    const v = 0 << 3 | mask; let rem = v; for (let i = 0; i < 10; i++) rem = rem << 1 ^ (rem >>> 9) * 0x537; const b = (v << 10 | rem) ^ 0x5412, bit = i => b >>> i & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i)); set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8)); for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i)); for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i)); set(8, n - 8, 1);
  };
  format(0);
  if (ver >= 7) { let rem = ver; for (let i = 0; i < 12; i++) rem = rem << 1 ^ (rem >>> 11) * 0x1f25; const b = ver << 12 | rem; for (let i = 0; i < 18; i++) { const a = n - 11 + i % 3, c = Math.floor(i / 3); set(a, c, b >>> i & 1); set(c, a, b >>> i & 1); } }
  let k = 0;
  for (let right = n - 1; right >= 1; right -= 2) { if (right === 6) right = 5; for (let v = 0; v < n; v++) for (let j = 0; j < 2; j++) { const x = right - j, up = (right + 1 & 2) === 0, y = up ? n - 1 - v : v; if (!F[y][x] && k < out.length * 8) { M[y][x] = out[k >>> 3] >>> 7 - (k & 7) & 1; k++; } } }
  const MASK = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];
  const apply = m => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!F[y][x] && MASK[m](x, y) === 0) M[y][x] ^= 1; };
  const score = () => {
    let s = 0, dark = 0; const lineScore = a => { let r = 0, run = 1; for (let i = 1; i <= n; i++) { if (i < n && a[i] === a[i - 1]) run++; else { if (run >= 5) r += run - 2; run = 1; } } const t = a.join(''); for (const p of ['10111010000', '00001011101']) for (let i = t.indexOf(p); i >= 0; i = t.indexOf(p, i + 1)) r += 40; return r; };
    for (let i = 0; i < n; i++) { s += lineScore(M[i]) + lineScore(M.map(r => r[i])); dark += M[i].reduce((a, b) => a + b, 0); }
    for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) if (M[y][x] === M[y][x + 1] && M[y][x] === M[y + 1][x] && M[y][x] === M[y + 1][x + 1]) s += 3;
    return s + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
  };
  let best = 0, bs = Infinity; for (let m = 0; m < 8; m++) { apply(m); format(m); const s = score(); if (s < bs) { bs = s; best = m; } apply(m); }
  apply(best); format(best); return M;
}
export function drawQR(canvas, text) {
  const M = makeQR(text), q = 4, s = 8, n = M.length + q * 2, g = canvas.getContext('2d'); canvas.width = canvas.height = n * s;
  g.fillStyle = '#fff'; g.fillRect(0, 0, n * s, n * s); g.fillStyle = '#000';
  M.forEach((r, y) => r.forEach((v, x) => { if (v) g.fillRect((x + q) * s, (y + q) * s, s, s); }));
}
