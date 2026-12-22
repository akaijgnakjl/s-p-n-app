// 写真の大きさ（CALS）。国土交通省「デジタル写真管理情報基準（令和5年3月）」7 有効画素数：
// 100～300万画素程度（1,200×900程度～2,000×1,500程度）、黒板の文字が確認できることを指標とする。
// 同じ基準の 6 で「写真編集は認めない」。撮影後の縮小の可否は書かれていないため、画面で発注者への確認を促す。
export const CALS_SIZES = Object.freeze([
  Object.freeze({ id: '300', long: 2000, short: 1500, label: '2,000 × 1,500（約300万画素）' }),
  Object.freeze({ id: '190', long: 1600, short: 1200, label: '1,600 × 1,200（約190万画素）' }),
  Object.freeze({ id: '120', long: 1280, short: 960, label: '1,280 × 960（約120万画素）' }),
]);
export const calsSize = id => CALS_SIZES.find(size => size.id === id) || null;
const SCREENSHOT = 'スマホスクリーンショット';

/** 縮小後の寸法（縦横比はそのまま・縦向きも同じ）。すでに収まっている写真は null（拡大はしない）。 */
export function calsTarget(width, height, size) {
  const ratio = Math.min(size.long / Math.max(width, height), size.short / Math.min(width, height));
  return ratio < 1 ? { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) } : null;
}
/** スクリーンショットは文字の読み取りに使うので対象にしない。 */
export const calsApplies = (photo, size) => photo.slot !== SCREENSHOT && Boolean(calsTarget(photo.width, photo.height, size));
export const calsPhotos = (project, size) => (project?.photos || []).filter(photo => calsApplies(photo, size));

/** 縮小した写真の情報に置き換える（元の寸法と容量は記録に残す。所属・黒板・作業日は変えない）。 */
export function applyResize(photo, resized, at = new Date().toISOString()) {
  const from = photo.resized || { fromWidth: photo.width, fromHeight: photo.height, fromSize: photo.size };
  if (photo.type !== 'image/jpeg') { photo.originalName = `${photo.originalName.replace(/\.[^.]*$/, '')}.jpg`; photo.originalPath = `originals/${photo.id}.jpg`; }
  Object.assign(photo, { type: 'image/jpeg', size: resized.blob.size, width: resized.width, height: resized.height, resized: { fromWidth: from.fromWidth, fromHeight: from.fromHeight, fromSize: from.fromSize, at } });
}

const KEY = 'spn-cals-size';
/** これから入れる写真も小さくするか（この端末だけの設定。初めは「元のまま」）。 */
export function readCalsSetting(store = globalThis.localStorage) { try { return calsSize(store.getItem(KEY)); } catch { return null; } }
export function saveCalsSetting(id, store = globalThis.localStorage) { try { if (calsSize(id)) store.setItem(KEY, id); else store.removeItem(KEY); return true; } catch { return false; } }
