// 共有フォルダーの工事（PC だけ）。ホームの一覧・「工事を切り替える」からの小窓・保存がぶつかった時の画面。
import { escapeHTML as esc, button, actions, badge, checkbox, selectField, optionItems, panelHeading, textField, notice } from './components.js';
import { formatBytes } from '../limits.js';
import { routesLabel } from './standby-view.js';
import { SHARE_ROOT } from '../share-folder.js';

const timeLabel = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '不明';
export const shareSavedLabel = row => `${timeLabel(row.savedAt)}${row.savedBy ? `・${row.savedBy}` : ''}`;
const LOCAL = { same: 'この端末と同じ中身です', newer: '共有の方が新しいです', changed: 'この端末に、共有へ保存していない変更があります', both: '共有とこの端末の、両方に変更があります' };

function card(row) {
  const place = row.place === 'open' ? '開いている' : row.place === 'standby' ? '待機中にもある' : '';
  const openable = row.place !== 'open' || row.local === 'newer' || row.local === 'both';
  const search = [row.name, ...row.routes, row.savedBy].join(' ').normalize('NFKC').toLowerCase();
  return `<article class="standby-card${row.place === 'open' ? ' is-open' : ''}" data-share-name="${esc(search)}"><div class="standby-text"><h4>${esc(row.name)} ${place ? badge(place, { tone: row.place === 'open' ? 'success' : 'muted' }) : ''}</h4><p>${esc(routesLabel(row.routes))}</p><p>撮影 ${row.taken} / ${row.slots}枠 ・ 写真 ${row.photos}枚${row.photos ? `（${esc(formatBytes(row.bytes))}）` : ''}${row.workDate ? ` ・ 作業日 ${esc(row.workDate)}` : ''}</p><p>共有に保存：${esc(shareSavedLabel(row))}</p>${row.local ? `<p class="${row.local === 'same' ? '' : 'standby-unsaved'}">${LOCAL[row.local]}</p>` : ''}</div>${openable ? actions(button(row.place === 'open' ? '共有の方を開き直す' : 'この工事を開く', { variant: 'primary', attrs: { 'data-share-open': row.id, 'aria-label': `共有の「${row.name}」を開く` } }), { className: 'standby-actions' }) : ''}</article>`;
}

/** 共有の一覧の中身。state：{ status:'none'|'prompt'|'ready'|'error', folder, rows, loading, message, query } */
export function renderShareBody({ status, folder = '', rows = [], loading = false, message = '', query = '' }) {
  if (status === 'none') return `<p class="hint keep">社内の共有フォルダーを1回選ぶと、工事を写真ごと保存でき、ほかの PC からも続きを開けます。データは選んだフォルダーの中だけに置き、外には出ません。</p>${actions(button('共有フォルダーを選ぶ', { variant: 'primary', attrs: { 'data-share-action': 'setup' } }))}`;
  if (status === 'prompt') return `<p class="hint keep">「${esc(folder)}」を使う許可が要ります。ボタンを押すとブラウザーが聞くので、許可してください。「アクセスするたびに許可する」が出たら、それを選ぶと次から聞かれません。</p>${actions(button('共有フォルダーにつなぐ', { variant: 'primary', attrs: { 'data-share-action': 'connect' } }) + button('フォルダーを変える', { attrs: { 'data-share-action': 'setup' } }))}`;
  const tools = actions(button('新しくする', { attrs: { 'data-share-action': 'refresh', title: 'ほかの人が保存した工事を、一覧に出し直します' } }) + button('フォルダー・名前を変える', { variant: 'subtle', attrs: { 'data-share-action': 'setup' } }), { className: 'share-tools' });
  const search = rows.length > 6 ? `<input type="search" class="share-search" data-share-search placeholder="工事名・路線名・保存した人で探す" aria-label="共有の工事を探す" value="${esc(query)}">` : '';
  const empty = loading || status === 'error' ? '' : '<p class="hint keep">共有の工事はまだありません。工事を開いて「共有に保存」を押すと、ここに出ます。</p>';
  const list = rows.length ? `<div class="standby-list share-list">${rows.map(card).join('')}</div><p class="hint keep" data-share-empty hidden>合う工事がありません。</p>` : empty;
  return `${status === 'error' ? notice(message, { tone: 'warning' }) : ''}${loading ? '<p class="hint keep" role="status">共有の工事を調べています…</p>' : ''}${search}${list}${tools}`;
}
/** ホーム（何も開いていない最初の画面）に出す欄。 */
export const renderShareHome = state => `<section class="panel standby-home share-home">${panelHeading(`共有の工事${state.rows.length ? `（${state.rows.length}件）` : ''}`, { description: state.folder ? `共有フォルダー：${state.folder}` : '' })}<div data-share-body>${renderShareBody(state)}</div></section>`;

/** フォルダーと名前を決める小窓。 */
export function renderShareSetup({ by = '', folder = '' } = {}) {
  return `<div class="dialog-fields">${textField('保存する人の名前（ほかの人に、だれが保存したかを出します）', { name: 'by', value: by, max: 20, required: true })}${folder ? `<p class="hint keep">今のフォルダー：${esc(folder)}</p>` : ''}<p class="hint keep">「フォルダーを選ぶ」を押すと、フォルダーを選ぶ窓が出ます。会社の共有フォルダーの、みんなが書き込める場所を選んでください。みんなで<strong>同じフォルダー</strong>を選ぶと、同じ一覧になります。</p><p class="hint keep">選んだフォルダーの中に「${SHARE_ROOT}」を作り、その中だけに保存します。ほかのファイルには触りません。</p></div>`;
}
const compare = (mine, theirs) => `<table class="standby-compare"><tr><th></th><th>写真</th><th>撮影</th><th>最後の変更</th></tr>${[['この端末の方', mine], ['共有の方', theirs]].map(([label, side]) => `<tr><td>${label}</td><td>${side.photos}枚</td><td>${side.taken} / ${side.slots}枠</td><td>${esc(timeLabel(side.updatedAt))}</td></tr>`).join('')}</table>`;
/** 保存しようとしたら、共有の方がほかの人に直されていた。 */
export function renderShareConflict({ mine, theirs }) {
  return `<p class="dialog-note"><strong>共有の「${esc(theirs.name)}」は、先に別の保存で変わっています。まだ何も書いていません。</strong><br>共有に保存：${esc(shareSavedLabel(theirs))}</p>${compare(mine, theirs)}<div class="dialog-fields">${selectField('どうしますか', optionItems([['', '選んでください'], ['mine', 'この端末の方で上書きする（共有の方は「1つ前」として残る）'], ['theirs', '共有の方を開く（この端末の変更は消える）']], ''), { name: 'choice', attrs: { required: true } })}${checkbox('2つの中身は1つにまとまらないことを確認しました', { name: 'confirmed', required: true })}</div><p class="hint keep">決められない時は「キャンセル」を押し、保存した人に確かめてください。両方を残したい時は、先に「作業ZIPを保存」で今の分を取っておけます。</p>`;
}
/** 共有の方を開くと、この端末の変更が消える時の確認。 */
export function renderShareReplace({ mine, theirs, place }) {
  return `<p class="dialog-note"><strong>${place === 'open' ? '今開いている' : '待機中の'}「${esc(theirs.name)}」に、共有へ保存していない変更があります。</strong>共有の方を開くと、この端末の変更は消えます。</p>${compare(mine, theirs)}<p class="hint keep">共有に保存：${esc(shareSavedLabel(theirs))}</p><div class="dialog-fields">${checkbox('この端末の変更が消えることを確認しました', { name: 'confirmed', required: true })}</div>`;
}
