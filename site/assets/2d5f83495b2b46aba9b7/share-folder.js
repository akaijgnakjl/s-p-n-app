/**
 * 共有フォルダーに工事を保存する（PC の Chrome・Edge だけ）。
 *
 * 選んだフォルダー\写真帳の工事\工事名_路線名\
 *   情報.json                     … 一覧に出す情報と、今の作業ZIPの名前（rev が変わったら、だれかが保存した印）
 *   作業_20261223-143000_1a2b3c4d.zip … 作業ZIP。上書きせず、新しい名前で書き終えてから情報.json を切り替える
 *
 * 途中で切れても、情報.json は前の作業ZIPを指したままなので壊れない。1つ前の作業ZIPも残す。
 */
export const SHARE_ROOT = '写真帳の工事';
export const SHARE_INFO = '情報.json';
const FORMAT = 'spn-share-v1', STORE_KEY = 'spn-share', DB_NAME = 'spn-share-folder', CHUNK = 4 * 1024 * 1024;
const FILE_NAME = /^作業_\d{8}-\d{6}_[a-z0-9]{8}\.zip$/;

const text = (value, max = 300) => typeof value === 'string' ? value.slice(0, max) : '';
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const missing = error => error?.name === 'NotFoundError' || error?.name === 'TypeMismatchError';
const abortIfNeeded = signal => { if (signal?.aborted) throw new DOMException('共有フォルダーの処理を取り消しました。', 'AbortError'); };

/** 情報.json の中身を確かめる。形が違えば null（ほかのファイルが混ざっていても一覧は出す）。 */
export function readShareInfo(value) {
  if (!isObject(value) || value.format !== FORMAT) return null;
  if (typeof value.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value.id) || typeof value.rev !== 'string' || !value.rev || typeof value.file !== 'string' || !FILE_NAME.test(value.file)) return null;
  const previous = isObject(value.previous) && FILE_NAME.test(value.previous.file) ? { file: value.previous.file, savedAt: text(value.previous.savedAt, 40), savedBy: text(value.previous.savedBy, 40) } : null;
  return {
    format: FORMAT, id: value.id, rev: text(value.rev, 80), file: value.file, previous,
    name: text(value.name) || '（工事名なし）', routes: Array.isArray(value.routes) ? value.routes.filter(route => typeof route === 'string').slice(0, 50).map(route => text(route)) : [],
    workDate: text(value.workDate, 20), targets: count(value.targets), photos: count(value.photos), bytes: count(value.bytes), slots: count(value.slots), taken: count(value.taken),
    updatedAt: text(value.updatedAt, 40), savedAt: text(value.savedAt, 40), savedBy: text(value.savedBy, 40),
  };
}

/** フォルダー名に使えない字を直す。 */
export function shareFolderName(name, routes = []) {
  const route = routes.length > 1 ? `${routes[0]}ほか${routes.length - 1}本` : routes[0] || '';
  const value = [name, route].filter(Boolean).join('_').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').slice(0, 80).replace(/[. ]+$/g, '').trim() || '工事';
  return /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(value) ? `_${value}` : value;
}

/** ブラウザーの英語の知らせを、何をすればよいか分かる文に直す。 */
export function shareError(error) {
  if (error?.name === 'AbortError' || error?.share) return error;
  const messages = {
    NotAllowedError: '共有フォルダーを使う許可がありません。「共有フォルダーにつなぐ」を押して許可してください。',
    NoModificationAllowedError: '共有フォルダーに書き込めません。ほかの人が使っているか、書き込みの権限がありません。少し待ってから、もう一度押してください。',
    InvalidStateError: '共有フォルダーの中身が変わりました。もう一度押してください。',
    NotReadableError: '共有フォルダーのファイルを読めません。会社のネットワークにつながっているか確かめてください。',
    NotFoundError: '共有フォルダーが見つかりません。会社のネットワークにつながっているか確かめてください。',
    QuotaExceededError: '共有フォルダーの空きが足りません。',
  };
  const result = new Error(messages[error?.name] || `共有フォルダーを使えませんでした。${error?.message || ''}`, { cause: error }); result.share = true; return result;
}
const guard = async task => { try { return await task(); } catch (error) { throw shareError(error); } };

async function directory(parent, name, create = false) {
  try { return await parent.getDirectoryHandle(name, { create }); } catch (error) { if (!create && missing(error)) return null; throw error; }
}
/** 選んだフォルダーの中の「写真帳の工事」。それ自体を選んだ時は、そのまま使う。 */
const rootOf = (folder, create = false) => folder.name === SHARE_ROOT ? folder : directory(folder, SHARE_ROOT, create);
async function infoOf(dir) {
  let file; try { file = await (await dir.getFileHandle(SHARE_INFO)).getFile(); } catch (error) { if (missing(error)) return null; throw error; }
  try { return readShareInfo(JSON.parse(await file.text())); } catch (error) { if (error instanceof SyntaxError) return null; throw error; }
}
async function infoAgain(dir) { try { return await infoOf(dir); } catch { await new Promise(resolve => setTimeout(resolve, 300)); return infoOf(dir); } }
/** strict … 読めない工事があれば止める（保存の時。読めないまま進むと、同じ工事のフォルダーが2つできるため）。 */
async function readRows(root, { strict = false } = {}) {
  if (!root) return [];
  const dirs = []; for await (const [name, handle] of root.entries()) if (handle.kind === 'directory') dirs.push([name, handle]);
  const rows = []; let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, dirs.length) }, async () => {
    while (next < dirs.length) { const [folder, dir] = dirs[next++]; const info = await infoAgain(dir).catch(error => { if (strict) throw error; return null; }); if (info) rows.push({ ...info, folder, dir }); }
  }));
  // 同じ工事のフォルダーが2つある時（手で複写した時など）は、新しい方だけを出す。
  const newest = new Map(); for (const row of rows) { const same = newest.get(row.id); if (!same || row.savedAt > same.savedAt) newest.set(row.id, row); }
  return [...newest.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}
const publicRow = ({ dir, ...row }) => row;

async function writeFile(dir, name, blob, { onProgress, signal } = {}) {
  const handle = await dir.getFileHandle(name, { create: true }), writer = await handle.createWritable();
  try {
    for (let at = 0; at < blob.size; at += CHUNK) { abortIfNeeded(signal); await writer.write(blob.slice(at, at + CHUNK)); onProgress?.(Math.min(at + CHUNK, blob.size), blob.size); }
    abortIfNeeded(signal); await writer.close();
  } catch (error) { await writer.abort?.().catch(() => {}); throw error; }
  if ((await handle.getFile()).size !== blob.size) throw new Error('書き込んだ大きさが合いません。もう一度保存してください。');
}
const stampOf = date => { const pad = value => String(value).padStart(2, '0'); return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`; };

/** 共有にある工事の一覧。新しく保存した順。 */
export const listShared = folder => guard(async () => {
  const root = await rootOf(folder);
  // まだ何も保存していないのか、選んだフォルダー自体につながらないのかを分ける（つながらなければここで止まる）。
  if (!root) { await folder.entries().next(); return []; }
  return (await readRows(root)).map(publicRow);
});

/**
 * 工事を保存する。baseRev は、この端末が最後に保存した・開いた時の rev。
 * 共有の方が別の rev に変わっていれば、書かずに { conflict } を返す。overRev にその rev を渡した時だけ上書きする。
 */
export const saveShared = (folder, { info, blob, by = '', baseRev = '', overRev = '', onProgress, signal, now = new Date() }) => guard(async () => {
  const root = await rootOf(folder, true), found = (await readRows(root, { strict: true })).find(row => row.id === info.id) ?? null;
  const allowed = row => !row || row.rev === baseRev || row.rev === overRev || row.updatedAt === info.updatedAt;
  if (!allowed(found)) return { conflict: publicRow(found) };
  let dir = found?.dir, folderName = found?.folder;
  if (!dir) {
    const base = shareFolderName(info.name, info.routes);
    for (let index = 1; !dir; index++) { folderName = index === 1 ? base : `${base}_${index}`; if (!await directory(root, folderName).catch(error => { if (missing(error)) return true; throw error; })) dir = await directory(root, folderName, true); }
  }
  const rev = crypto.randomUUID(), file = `作業_${stampOf(now)}_${rev.replace(/-/g, '').slice(0, 8).toLowerCase()}.zip`;
  const discard = async () => { await dir.removeEntry(file).catch(() => {}); if (!found) await root.removeEntry(folderName).catch(() => {}); };
  try {
    await writeFile(dir, file, blob, { onProgress, signal });
    // 書いている間に、ほかの人が保存していないかをもう一度見る。
    const latest = await infoOf(dir); if (latest && latest.rev !== found?.rev) { await discard(); return { conflict: { ...latest, folder: folderName } }; }
    const next = readShareInfo({ ...info, format: FORMAT, rev, file, savedAt: now.toISOString(), savedBy: by, previous: found ? { file: found.file, savedAt: found.savedAt, savedBy: found.savedBy } : null });
    if (!next) throw new Error('保存する工事の情報が正しくありません。');
    await writeFile(dir, SHARE_INFO, new Blob([JSON.stringify(next, null, 2)], { type: 'application/json' }), { signal });
    // 2つ前より古い作業ZIPだけを片付ける（このアプリが付けた名前のものだけ。消せなくても次の保存でまた試す）。
    try { const old = []; for await (const [name, handle] of dir.entries()) if (handle.kind === 'file' && FILE_NAME.test(name) && name !== file && name !== next.previous?.file) old.push(name); for (const name of old) await dir.removeEntry(name).catch(() => {}); } catch { /* 片付けは次でよい */ }
    return { info: { ...next, folder: folderName } };
  } catch (error) {
    // 情報.json がもう新しい作業ZIPを指していれば、消さずに残す。
    const current = await infoOf(dir).catch(() => ({ rev })); if (current?.rev !== rev) await discard();
    throw error;
  }
});

/** 共有の作業ZIPを、この端末に写してから返す（開いた後に共有の方が変わっても困らないように）。 */
export const readShared = (folder, id, { onProgress, signal } = {}) => guard(async () => {
  const found = (await readRows(await rootOf(folder))).find(row => row.id === id);
  if (!found) throw Object.assign(new Error('共有にこの工事がありません。一覧を新しくしてください。'), { share: true });
  const file = await (await found.dir.getFileHandle(found.file)).getFile(), parts = [];
  for (let at = 0; at < file.size; at += CHUNK) { abortIfNeeded(signal); parts.push(new Blob([await file.slice(at, at + CHUNK).arrayBuffer()])); onProgress?.(Math.min(at + CHUNK, file.size), file.size); }
  return { info: publicRow(found), file: new File(parts, found.file, { type: 'application/zip' }) };
});

// ── この端末で覚えること：選んだフォルダー（IndexedDB）、保存する人の名前と、工事ごとの最後の rev（localStorage） ──
function openDatabase() {
  return new Promise((resolve, reject) => { const request = indexedDB.open(DB_NAME, 1); request.onupgradeneeded = () => request.result.createObjectStore('handles'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
async function handles(modeName, work) {
  const db = await openDatabase();
  try { return await new Promise((resolve, reject) => { const tx = db.transaction('handles', modeName), request = work(tx.objectStore('handles')); tx.oncomplete = () => resolve(request.result); tx.onerror = tx.onabort = () => reject(tx.error); }); } finally { db.close(); }
}
export const loadFolder = () => handles('readonly', store => store.get('folder'));
export const saveFolder = folder => handles('readwrite', store => store.put(folder, 'folder'));

export function createShareMemory(store = globalThis.localStorage) {
  const read = () => { try { const value = JSON.parse(store?.getItem(STORE_KEY) || '{}'); return isObject(value) ? value : {}; } catch { return {}; } };
  const write = value => { try { store?.setItem(STORE_KEY, JSON.stringify(value)); } catch { /* 覚えられなくても、次の保存の時に確かめるだけ */ } };
  return {
    get by() { return text(read().by, 40); }, set by(value) { write({ ...read(), by: text(value, 40).trim() }); },
    base: id => { const value = read().base?.[id]; return isObject(value) ? value : null; },
    setBase(id, { rev, updatedAt, savedAt }) { const value = read(), { [id]: _, ...rest } = isObject(value.base) ? value.base : {}; write({ ...value, base: Object.fromEntries(Object.entries({ ...rest, [id]: { rev, updatedAt, savedAt } }).slice(-300)) }); },
  };
}
