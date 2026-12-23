import { escapeHTML as esc, button, checkbox, selectField, optionItems, notice } from './components.js';
import { defaultChoice } from '../seika-link-data.js';

let currentPlan = null, prefix = '';
const choiceCell = id => {
  const selected = defaultChoice(id, currentPlan);
  return `<td class="seika-choice">${[['seika', '成果作成'], ['photo', '写真帳']].map(([value, label]) => `<label><input type="radio" name="pick:${esc(prefix + id)}" value="${value}"${selected === value ? ' checked' : ''}> ${label}</label>`).join('')}</td>`;
};
const valueRow = (point, row) => `<tr${row.state === 'differs' ? ' class="seika-differs"' : ''}><td>${esc(point)}</td><td>${esc(row.label)}</td><td>${esc(row.photo || '（空）')}</td><td>${esc(row.seika)}</td>${row.state === 'new' ? '<td class="seika-new">新しく入る</td>' : choiceCell(row.id)}</tr>`;
const table = rows => rows ? `<div class="paste-preview seika-plan"><table><tr><th>点</th><th>項目</th><th>写真帳の値</th><th>成果作成の値</th><th>どちらを使う</th></tr>${rows}</table></div>` : '';

function pointRows(item, label) {
  const rows = [];
  if (item.isNew) rows.push(`<tr><td>${esc(item.seikaName)}</td><td>点名</td><td>（写真帳に無い）</td><td>${esc(item.seikaName)}</td><td class="seika-new">新しく作る</td></tr>`);
  if (item.nameConflict) rows.push(`<tr class="seika-differs"><td>⚠ ${esc(item.photoName)}</td><td>点名は変えない</td><td>${esc(item.photoName)}</td><td>${esc(item.seikaName)}</td><td>写真帳に「${esc(item.nameConflict)}」が別にあるため</td></tr>`);
  if (item.nameDiffers) rows.push(`<tr class="seika-differs seika-name-warning"><td>⚠ ${esc(item.photoName)}</td><td>${item.renumbered ? '番号の振り直し（成果作成）' : '点名が違う'}</td><td>${esc(item.photoName)}</td><td>${esc(item.seikaName)}</td>${choiceCell(`${item.key}:name`)}</tr>`);
  for (const row of item.rows) rows.push(valueRow(item.photoName || item.seikaName || label, row));
  return rows.join('');
}

const bulkButtons = outbox => `<div class="ui-actions seika-bulk">${button('全部 成果作成に', { attrs: { 'data-seika-all': 'seika' } })}${button('全部 写真帳のまま', { attrs: { 'data-seika-all': 'photo' } })}${button('今は入れない', { attrs: { 'data-seika-dismiss': outbox.id } })}</div>`;
/**
 * 送られた中身の確認画面。入れる工事と路線を選び、路線ごとの違いを並べる。
 * places：入れられる工事 [{id,name,routes,open}]、dest：選んだ工事の id か 'new' か ''、routes：路線ごとに選んだ groupId か 'new' か ''。
 */
export function renderLinkBatch({ outbox, places, dest, target, routes, plans, step = null }) {
  const sentAt = outbox.sentAt && Number.isFinite(Date.parse(outbox.sentAt)) ? new Date(outbox.sentAt).toLocaleString('ja-JP') : '', many = outbox.parts.length > 1;
  const intro = `${step ? `<h3 class="seika-route-title">確かめる工事 ${step.index} / ${step.total}：${esc(outbox.project.name)}</h3>` : ''}<p class="hint keep">成果作成${outbox.from.site ? `（${esc(outbox.from.site)}）` : ''}から${sentAt ? ` ${esc(sentAt)} に` : ''}送られたデータです。${many ? `路線 ${outbox.parts.length}本（${esc(outbox.parts.map(part => part.route).join('・'))}）をまとめて入れます。` : ''}</p>`;
  const options = [...(dest ? [] : [['', '入れる工事を選んでください']]), ...places.map(place => [place.id, `${place.open ? '開いている工事' : '待機中の工事'}：${place.name}`]), ['new', `新しい工事を作る：${outbox.project.name || outbox.from.site || '成果作成の工事'}`]];
  const chosen = places.find(place => place.id === dest);
  const note = !dest ? notice(`成果作成の工事「${outbox.project.name}」と同じ名前の工事が、この端末にありません。工事は混ぜないので、入れる先を選んでください。`, { tone: 'warning' })
    : dest === 'new' ? notice(`新しい工事を作ってから入れます。${places.some(place => place.open) ? '今開いている工事は、そのまま待機中に残ります。' : ''}`, { tone: 'info' })
      : !chosen?.open ? notice('待機中の工事に切り替えてから入れます。今開いている工事は、そのまま待機中に残ります。', { tone: 'info' }) : '';
  const place = step ? `<p class="notice">${dest === 'new' ? '新しい工事を作って待機中に入れます。' : `${chosen?.open ? '開いている工事' : '待機中の工事'}「${esc(chosen?.name ?? '')}」へ入れます。`}写真帳の値と違う所があるので、どちらを使うか確かめてください。</p>` : `<div class="dialog-fields seika-place">${selectField('入れる工事', optionItems(options, dest), { name: 'seikaDest', attrs: { required: true } })}</div>${note}`;
  if (!dest) return `${intro}${place}${button('今は入れない', { attrs: { 'data-seika-dismiss': outbox.id } })}`;
  const list = (target?.groups ?? []).filter(group => group.kind === '路線');
  const sections = outbox.parts.map((part, index) => {
    const value = routes[index], plan = plans[index], label = part.route || '（路線名なし）';
    const select = dest === 'new' || !list.length ? '' : `<div class="dialog-fields seika-place">${selectField(`「${label}」を入れる路線`, optionItems([...(value ? [] : [['', '入れる路線を選んでください']]), ...list.map(group => [group.id, group.name]), ['new', `新しい路線を作る：${part.route || '路線'}`]], value), { name: `seikaRoute${index}`, attrs: { required: true } })}</div>${value ? '' : notice(`写真帳に「${label}」と同じ名前の路線がありません。新しい路線にするか、入れる路線を選んでください。`, { tone: 'warning' })}`;
    prefix = `${index}|`;
    const body = plan ? renderLinkPlan(plan, outbox, { batch: true }) : ''; prefix = '';
    return many ? `<section class="seika-route"><h3 class="seika-route-title">路線：${esc(label)}${value === 'new' ? '（新しく作る）' : ''}</h3>${select}${body}</section>` : select + body;
  }).join('');
  return `${intro}${place}${bulkButtons(outbox)}${sections}<p class="dialog-note">空いている欄には成果作成の値が入ります（「新しく入る」）。成果作成で分からない値（空）は、写真帳の値をそのまま残します。</p>`;
}

/**
 * 何件かの工事をまとめて送られた時の一覧。工事ごとに、入れるかどうかと入れ先を選ぶ。
 * rows：[{ outbox, dest, on, counts }]。counts は路線を合わせた { created, fields, confirm }（入れる路線を選んでもらう時は route: true）。
 */
export function renderLinkMany({ batch, places, rows, room }) {
  const sentAt = batch.sentAt && Number.isFinite(Date.parse(batch.sentAt)) ? new Date(batch.sentAt).toLocaleString('ja-JP') : '', on = rows.filter(row => row.on), added = on.filter(row => row.dest === 'new').length;
  const card = (row, index) => {
    const { created, fields, confirm, route } = row.counts, same = !created && !fields && !confirm && !route, name = row.outbox.project.name, labels = row.outbox.parts.map(part => part.route).filter(Boolean);
    const options = [...places.map(place => [place.id, `${place.open ? '開いている工事' : '待機中の工事'}：${place.name}${place.routes.length ? `（${place.routes.join('・')}）` : ''}`]), ['new', '新しい工事を作る（待機中に入る）']];
    const text = same ? 'もう同じものが入っています。' : [created ? `新しい点 ${created}` : '', fields ? `空いている欄に入る値 ${fields}` : '', route ? '入れる路線を選びます' : '', confirm ? `写真帳と違う所 ${confirm}` : ''].filter(Boolean).join('・');
    return `<article class="standby-card seika-site${row.on ? '' : ' is-off'}"><div class="standby-text">${checkbox(name, { name: `site${index}`, checked: row.on })}<p>${esc(labels.length ? `路線：${labels.join('・')}` : '路線名なし')}</p><p>${esc(text)}</p>${confirm || route ? '<p class="standby-unsaved">このあと1件ずつ確かめます</p>' : ''}</div>${selectField('入れる工事', optionItems(options, row.dest), { name: `siteDest${index}` })}</article>`;
  };
  return `<p class="hint keep">成果作成から${sentAt ? ` ${esc(sentAt)} に` : ''}送られた、工事 ${rows.length}件のデータです。工事ごとに分けて入れます。混ざることはありません。</p>${added > room ? notice(`待機中に入れられるのは、あと ${room}件です。新しく作る工事が ${added}件あるので、チェックを外すか、待機中の工事を減らしてください。`, { tone: 'warning' }) : ''}<div class="standby-list">${rows.map(card).join('')}</div><p class="hint keep">今開いている工事は、開いたままです。チェックを外した工事は入れません（あとで入れる時は、成果作成からもう一度送ってください）。既知点は写真が要らないので入れません。</p><div class="ui-actions">${button('今は入れない', { attrs: { 'data-seika-dismiss': batch.id } })}</div>`;
}

/** 1つの路線の違いの一覧。batch の時は、共通の説明とまとめて選ぶボタンを出さない。 */
export function renderLinkPlan(plan, outbox, { projectName = '', batch = false } = {}) {
  currentPlan = plan;
  const sentAt = outbox.sentAt && Number.isFinite(Date.parse(outbox.sentAt)) ? new Date(outbox.sentAt).toLocaleString('ja-JP') : '';
  const intro = `<p class="hint keep">成果作成${outbox.from.site ? `（${esc(outbox.from.site)}）` : ''}から${sentAt ? ` ${esc(sentAt)} に` : ''}送られたデータです。${plan.newProject ? '' : `今開いている工事「${esc(projectName)}」へ入れます。`}</p>`;
  const created = plan.newProject ? `<p class="notice warning">工事を開いていません。「入れる」を押すと、工事名「${esc(plan.name.seika || '成果作成の工事')}」・路線名「${esc(plan.route.seika || '路線')}」で新しい工事を自動で作ってから入れます。</p>` : '';
  const heads = [];
  if (plan.name.differs) heads.push(`<tr class="seika-differs"><td>⚠ 工事名が違う</td><td>${esc(plan.name.photo)}</td><td>${esc(plan.name.seika)}</td>${choiceCell('name')}</tr>`);
  if (plan.route.differs) heads.push(`<tr class="seika-differs"><td>⚠ 路線名が違う</td><td>${esc(plan.route.photo)}</td><td>${esc(plan.route.seika)}</td>${choiceCell('route')}</tr>`);
  const names = heads.length ? `<h3>工事名・路線名</h3><p class="notice warning">工事名・路線名が成果作成と違います。どちらを使うか選んでください。</p><div class="paste-preview seika-plan"><table><tr><th>項目</th><th>写真帳</th><th>成果作成</th><th>どちらを使う</th></tr>${heads.join('')}</table></div>` : '';
  const benchWarnings = plan.benches.some(item => item.nameDiffers && !item.renumbered) ? '<p class="notice warning">点名が成果作成と違う仮ベンチがあります（⚠ の行）。どちらの名前にするか選んでください。</p>' : '';
  const renumberNote = [...plan.benches, ...plan.controls].some(item => item.renumbered && item.nameDiffers) ? '<p class="notice">成果作成で点を足して番号を振り直した点があります（「番号の振り直し」の行）。初めは成果作成の名前に変えます。写真はそのまま付いていきます。</p>' : '';
  const benchRows = plan.benches.map(item => pointRows(item, '仮ベンチ')).join('');
  const benches = plan.benches.length ? `<h3>仮ベンチ → 仮BM（${plan.benches.length}点・作業段階：新設）</h3>${benchWarnings}${benchRows ? table(benchRows) : '<p class="hint keep">違いはありません。</p>'}` : '';
  const controlItem = item => `<div class="seika-control">${checkbox(`${item.seikaName}${item.sent.kind ? `（${item.sent.kind}）` : ''}${item.isNew ? (item.known ? ' 写真帳に無い・検測／撮影不要で作る' : ' 写真帳に無い・新設で作る') : item.rows.length ? ` 違い ${item.rows.length}件` : ' 違いなし'}`, { name: `inc:${prefix}${item.key}`, checked: !item.known })}${item.nameDiffers || item.nameConflict || item.rows.length ? table([item.nameConflict ? `<tr class="seika-differs"><td>⚠ ${esc(item.photoName)}</td><td>点名は変えない</td><td>${esc(item.photoName)}</td><td>${esc(item.seikaName)}</td><td>写真帳に「${esc(item.nameConflict)}」が別にあるため</td></tr>` : '', item.nameDiffers ? `<tr class="seika-differs seika-name-warning"><td>⚠ ${esc(item.photoName)}</td><td>${item.renumbered ? '番号の振り直し（成果作成）' : '点名が違う'}</td><td>${esc(item.photoName)}</td><td>${esc(item.seikaName)}</td>${choiceCell(`${item.key}:name`)}</tr>` : '', ...item.rows.map(row => valueRow(item.photoName || item.seikaName, row))].join('')) : ''}</div>`;
  const newPts = plan.controls.filter(item => !item.known), knownPts = plan.controls.filter(item => item.known);
  const controls = plan.controls.length ? `<h3>基準点（${plan.controls.length}点）</h3><p class="hint keep">入れる点にチェックを付けてください。</p>${newPts.length ? `<h4>新点（作業段階：新設）</h4><div class="seika-controls">${newPts.map(controlItem).join('')}</div>` : ''}${knownPts.length ? `<h4>既知点（作業段階：検測・写真は要らない）</h4><p class="hint keep">既知点は写真が要らない点として送られています。初めはチェックなし（写真帳に入れません）。入れるときだけチェックを付けてください（写真帳に無い点は「撮影不要」で作ります）。</p><div class="seika-controls">${knownPts.map(controlItem).join('')}</div>` : ''}` : '';
  const sectionRows = plan.section.rows.map(row => valueRow('施工区間', row)).join('');
  const section = sectionRows ? `<h3>施工区間</h3>${table(sectionRows)}` : '';
  const bulk = bulkButtons(outbox);
  const nothing = !names && !benchRows && !plan.controls.length && !sectionRows ? '<p class="hint keep">写真帳との違いはありません。「入れる」を押すと、受け取ったことを成果作成へ知らせます。</p>' : '';
  if (batch) return `${renumberNote}${names}${benches}${controls}${section}${nothing}`;
  return `${intro}${created}${bulk}${renumberNote}${names}${benches}${controls}${section}${nothing}<p class="dialog-note">空いている欄には成果作成の値が入ります（「新しく入る」）。成果作成で分からない値（空）は、写真帳の値をそのまま残します。</p>`;
}
