// 待機中の工事（端末に何件か入れておいて、押すだけで切り替える）と、受け取った工事をまとめて入れる画面。
import { escapeHTML as esc, button, actions, badge, checkbox, selectField, optionItems, panelHeading } from './components.js';
import { formatBytes } from '../limits.js';
import { STANDBY_LIMIT } from '../storage.js';

const timeLabel = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
export const routesLabel = routes => routes?.length ? `路線${routes.length > 1 ? `${routes.length}本` : ''}：${routes.join('・')}` : '路線なし';
const photoLabel = row => `写真 ${row.photos}枚${row.photos ? `（${formatBytes(row.bytes)}）` : ''}`;

function rowBody(row) {
  const zip = row.trial ? '作業ZIPの保存は不要' : row.zipDirty ? '作業ZIPに未保存の変更あり' : `作業ZIPに保存済み${row.lastExportAt ? `（${timeLabel(row.lastExportAt)}）` : ''}`;
  return `<p>${esc(routesLabel(row.routes))}</p><p>撮影 ${row.taken} / ${row.slots}枠 ・ ${esc(photoLabel(row))}${row.workDate ? ` ・ 作業日 ${esc(row.workDate)}` : ''}</p><p class="${row.zipDirty && !row.trial ? 'standby-unsaved' : ''}">${esc(zip)}${row.drafts ? ` ・ 書きかけ ${row.drafts}件` : ''}</p>`;
}
const card = (row, buttons, className = '') => `<article class="standby-card ${className}"><div class="standby-text"><h4>${esc(row.name)} ${className === 'is-open' ? badge('開いている', { tone: 'success' }) : ''}${row.trial ? badge('お試し', { tone: 'warning' }) : ''}</h4>${rowBody(row)}</div>${buttons ? actions(buttons, { className: 'standby-actions' }) : ''}</article>`;
const standbyCard = row => card(row, button('この工事を開く', { variant: 'primary', attrs: { 'data-standby-open': row.id, 'aria-label': `「${row.name}」を開く` } }) + (row.trial ? '' : button('作業ZIPを保存', { attrs: { 'data-standby-zip': row.id, 'aria-label': `「${row.name}」の作業ZIPを保存` } })) + button('消す', { variant: 'danger', attrs: { 'data-standby-remove': row.id, 'aria-label': `「${row.name}」を消す` } }));

/** 渡し終えた工事が残っている時だけ出す。 */
export const handedButton = count => count ? button(`渡し終えた工事をまとめて消す（${count}件）`, { variant: 'danger', attrs: { 'data-action': 'remove-handed', title: '相手の端末に入ったことを確かめた工事だけを、この端末から消します。押すと、消す前に確かめます' } }) : '';
/** 渡し終えた工事を消す前の確認。 */
export function renderHandedRemove(rows, { asked = false, rest = 0 } = {}) {
  return `<p class="dialog-note"><strong>${rows.length}件の工事が、相手の端末に入ったことを確認しました。</strong>この端末からは消してもよい工事です。</p><div class="standby-list">${rows.map(row => `<article class="standby-card"><div class="standby-text"><h4>${esc(row.name)} ${badge('渡し済み', { tone: 'success' })}</h4><p>${esc(routesLabel(row.routes))}</p><p>撮影 ${row.taken} / ${row.slots}枠 ・ ${esc(photoLabel(row))}</p></div></article>`).join('')}</div>${rest ? `<p class="hint keep">まだ渡していない工事 ${rest}件は、消えずに残ります。</p>` : ''}<p class="hint keep">${asked ? '不安な時は「残しておく」を押してください。あとで、最初の画面の「渡し終えた工事をまとめて消す」から、1回で消せます。' : '消した内容は元に戻せません。先に、渡した相手（PC の一覧など）で写真の枚数を確かめてください。'}</p>`;
}
/** 「工事を切り替える」の小窓。open は開いている工事（無ければ null）。 */
export function renderStandbyDialog({ open = null, rows = [], handed = 0 } = {}) {
  const list = rows.length ? rows.map(standbyCard).join('') : '<p class="hint keep">待機中の工事はありません。「＋ 別の工事を始める」か「作業ZIPを開く」で次の工事を入れると、今の工事は待機中に残ります。</p>';
  return `<div class="standby-panel">${open ? `<h3>開いている工事</h3>${card(open, '', 'is-open')}` : ''}<h3>待機中の工事（${rows.length} / ${STANDBY_LIMIT}件）</h3><div class="standby-list">${list}</div>${actions(button('＋ 別の工事を始める', { attrs: { 'data-standby-new': 'true' } }) + button('作業ZIPを開く', { attrs: { 'data-standby-zip-open': 'true' } }) + handedButton(handed))}<p class="hint keep">切り替えても、撮った写真・黒板・書きかけの入力はそのまま残ります。どの工事もこの端末の中だけにあるので、作業の区切りで作業ZIPも保存してください。</p></div>`;
}
/** 何も開いていない最初の画面に出す一覧。 */
export function renderStandbyPanel(rows = [], { handed = 0 } = {}) {
  if (!rows.length) return '';
  return `<section class="panel standby-home">${panelHeading(`待機中の工事（${rows.length}件）`, { description: '「この工事を開く」で、前の続きから始めます。', actions: button('＋ 新しい工事を作る', { variant: 'primary', attrs: { 'data-action': 'home-new-project' } }) })}${handed ? actions(handedButton(handed)) : ''}<div class="standby-list">${rows.map(standbyCard).join('')}</div></section>`;
}
/** 待機中の工事を消す前の確認。 */
export function renderStandbyRemove(row, { handed = false, shared = false } = {}) {
  const keep = row.trial ? 'お試しの工事です。作業ZIPには保存されていません。' : shared ? '共有に保存済みです。現場の一覧からまた開けます。' : handed ? 'この工事は「スマホとつなぐ」で送り、相手の端末で開いたことを確認済みです。' : row.zipDirty ? '<strong>作業ZIPに保存していない変更があります。</strong>残す時は、先に作業ZIPを保存してください。' : '作業ZIPに保存済みです。保存先にファイルがあるか確かめてください。';
  return `<p class="dialog-note"><strong>${esc(row.name)}</strong>（${esc(routesLabel(row.routes))}・対象${row.targets}件・原本${row.photos}枚）をこの端末から消します。消した内容は元に戻せません。</p><p class="hint keep">${keep}${row.drafts ? ` 書きかけの入力 ${row.drafts}件は作業ZIPに入りません。残す時は、一度開いて保存してください。` : ''}</p><div class="dialog-fields">${row.trial ? '' : actions(button('作業ZIPを保存', { id: 'standbyBackup' }))}${checkbox(row.trial || !row.zipDirty || handed || shared ? 'この工事を端末から消すことを確認しました' : '作業ZIPを保存した（または、この工事は不要）ことを確認しました', { name: 'confirmed', required: true })}</div>`;
}

const compare = item => `<table class="standby-compare"><tr><th></th><th>写真</th><th>最後の変更</th></tr>${[['今この端末にある方', item.existing], ['受け取った方', item.incoming]].map(([label, side]) => `<tr><td>${label}</td><td>${side.photos}枚</td><td>${esc(timeLabel(side.updatedAt) || '不明')}${side.newer ? ' ・ 新しい' : ''}</td></tr>`).join('')}</table>`;
/** まとめて受け取った時、同じ工事が既にあったものだけを工事ごとに選ぶ。 */
export function renderReceiveConflicts(items) {
  return `<p class="hint keep">受け取った工事のうち、同じ工事がこの端末にもうあるものです。中身は混ぜません。工事ごとに、どちらを使うかを選んでください。</p><div class="standby-list">${items.map((item, index) => `<article class="standby-card"><div class="standby-text"><h4>${esc(item.name)}${item.open ? ` ${badge('開いている', { tone: 'success' })}` : ''}</h4>${compare(item)}</div>${selectField('使う方', optionItems([['', '選んでください'], ['keep', '今ある方を残す（受け取った方は入れない）'], ['replace', '受け取った方に置き換える（今ある方は消える）']], ''), { name: `receive${index}`, attrs: { required: true } })}</article>`).join('')}</div>`;
}
