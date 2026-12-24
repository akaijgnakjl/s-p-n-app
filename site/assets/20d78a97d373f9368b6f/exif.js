// 縮小した写真に、元の写真の撮影情報（EXIF：撮影日時・機種・位置など）を引き継ぐ。
// 向きは画素に反映済みなので「回転なし」に、寸法は縮小後に直し、古い見本画像（サムネイル）は外す。

/** JPEG の先頭から EXIF の区画（0xFFE1〜）を写し取る。なければ null。 */
export function readExif(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1]; if (marker === 0xff) { at++; continue; } if (marker === 0xda || marker === 0xd9) return null;
    const length = bytes[at + 2] << 8 | bytes[at + 3], end = at + 2 + length; if (length < 2 || end > bytes.length) return null;
    if (marker === 0xe1 && length >= 16 && String.fromCharCode(...bytes.subarray(at + 4, at + 10)) === 'Exif\0\0') return bytes.slice(at, end);
    at = end;
  }
  return null;
}

/** 向き・寸法・見本画像の項目だけを直した写しを返す。読めない形なら null（壊れた情報は付けない）。 */
export function adjustExif(segment, { width, height }) {
  const copy = segment.slice(), view = new DataView(copy.buffer, copy.byteOffset + 10, copy.byteLength - 10);
  try {
    const order = view.getUint16(0); if (order !== 0x4949 && order !== 0x4d4d) return null;
    const little = order === 0x4949; if (view.getUint16(2, little) !== 42) return null;
    const each = (offset, visit) => { const count = view.getUint16(offset, little); for (let i = 0; i < count; i++) visit(offset + 2 + i * 12); return offset + 2 + count * 12; };
    const put = (at, value) => { if (view.getUint16(at + 2, little) === 3) view.setUint16(at + 8, value, little); else view.setUint32(at + 8, value, little); };
    let detail = 0;
    const next = each(view.getUint32(4, little), at => { const tag = view.getUint16(at, little); if (tag === 0x0112) put(at, 1); if (tag === 0x0100) put(at, width); if (tag === 0x0101) put(at, height); if (tag === 0x8769) detail = view.getUint32(at + 8, little); });
    view.setUint32(next, 0, little);
    if (detail) each(detail, at => { const tag = view.getUint16(at, little); if (tag === 0xa002) put(at, width); if (tag === 0xa003) put(at, height); });
    return copy;
  } catch { return null; }
}

/** 縮小後の JPEG に、元の写真の EXIF を付ける。元が JPEG でない・EXIF がない時はそのまま返す。 */
export async function copyExif(original, resized, size) {
  const segment = readExif(new Uint8Array(await original.slice(0, 256 * 1024).arrayBuffer())), adjusted = segment && adjustExif(segment, size);
  return adjusted ? new Blob([resized.slice(0, 2), adjusted, resized.slice(2)], { type: 'image/jpeg' }) : resized;
}
