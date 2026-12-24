/**
 * 成果作成（測量管理システムEX）との連携の中身。画面や通信は持たない（テストできる部分だけ）。
 * 取り決め：成果作成\写真帳連携.md v1。送られた値は一覧で確かめてから、工事のふつうの変更として入れる。
 */
import { addGroup, addTargets, setSlotStatus, validateProject } from './model.js';
import { renameProject, renameGroup, updateTarget, setReportField, setRouteSection } from './workflow.js';
import { STATION_NOTATIONS, constructionSection } from './report-data.js';

const fail = message => { throw new Error(message); };
const object = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const key = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

export const BENCH_FIELDS = Object.freeze([['station', '測点', 'station'], ['position', '位置', 'position'], ['height', '高さ', 'height'], ['remarks', '備考', 'remarks']]);
export const CONTROL_FIELDS = Object.freeze([['x', 'X座標', 'x'], ['y', 'Y座標', 'y'], ['height', '高さ H', 'h'], ['kind', '点の種類', 'kind']]);
export const SECTION_FIELDS = Object.freeze([['start', '起点', 'start'], ['end', '終点', 'end'], ['excluded', '不施工区間長', 'excluded'], ['notation', '測点の書き方', 'notation']]);

/** KBM1・BM1・仮BM1・仮ベンチ1・仮B.M.1・「1」・「No.1」はどれも番号 1。番号が読めなければ null。 */
export function benchNumber(name) {
  const value = String(name ?? '').normalize('NFKC').replace(/\s+/g, '');
  const match = /^(?:K\.?B\.?M\.?|仮B\.?M\.?|B\.?M\.?|仮ベンチ|仮BM|No\.?)?-?0*(\d{1,6})$/i.exec(value);
  return match ? Number(match[1]) : null;
}

/** 数字どうしは数として、ほかは空白・全角半角・大文字小文字を無視して比べる。 */
export function sameValue(a, b) {
  const x = String(a ?? '').normalize('NFKC').trim(), y = String(b ?? '').normalize('NFKC').trim();
  if (/^-?\d+(?:\.\d+)?$/.test(x) && /^-?\d+(?:\.\d+)?$/.test(y)) return Number(x) === Number(y);
  return key(x) === key(y);
}

function str(value, label, max = 300) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) fail(`成果作成から送られた${label}が正しくありません。`);
  return value.trim();
}

/** 送られた中身（outbox）を確かめ、文字列だけの形にそろえる。 */
export function readOutbox(raw) {
  if (!object(raw) || raw.protocol !== 1) fail('成果作成から送られた中身の形式に対応していません。');
  if (typeof raw.id !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(raw.id)) fail('成果作成から送られた中身の番号が正しくありません。');
  const project = object(raw.project) ? raw.project : {}, section = object(project.section) ? project.section : {};
  const list = (value, label) => { if (value === undefined || value === null) return []; if (!Array.isArray(value) || value.length > 2000 || value.some(item => !object(item))) fail(`成果作成から送られた${label}が正しくありません。`); return value; };
  const name = str(project.name, '工事名', 100);
  const readPart = item => ({ route: str(item.route, '路線名'), section: Object.fromEntries(['start', 'end', 'excluded', 'notation', 'length'].map(field => [field, str(object(item.section) ? item.section[field] : '', '施工区間', 30)])),
    benches: list(item.benches, '仮ベンチ').map(item => ({ name: str(item.name, '仮ベンチの点名'), was: str(item.was, '前の点名'), no: Number.isSafeInteger(item.no) && item.no >= 0 ? item.no : null, station: str(item.station, '測点'), position: str(item.position, '位置'), height: str(item.height, '高さ'), remarks: str(item.remarks, '備考') })),
    controls: list(item.controls, '基準点').map(item => ({ name: str(item.name, '基準点の点名'), was: str(item.was, '前の点名'), x: str(item.x, 'X座標'), y: str(item.y, 'Y座標'), h: str(item.h, '高さ'), kind: str(item.kind, '点の種類'), need: item.need !== false, category: ['新設', '検測'].includes(item.category) ? item.category : (item.need === false ? '検測' : '新設') })) });
  // routes があれば、同じ工事の路線を全部まとめて送ったもの。無ければ今までどおり1路線だけ。
  const routes = list(raw.routes, '路線').slice(0, 50), sent = (routes.length ? routes : [{ route: project.route, section, benches: raw.benches, controls: raw.controls }]).map(readPart);
  if (sent.length > 1 && (sent.some(part => !part.route) || new Set(sent.map(part => key(part.route))).size !== sent.length)) fail('成果作成から送られた路線名が空か、重なっています。');
  const parts = sent.map(({ route, section: partSection, benches, controls }) => ({ route, outbox: { id: raw.id, project: { name, route, section: partSection }, benches, controls } }));
  return {
    id: raw.id, sentAt: str(raw.sentAt, '送った日時', 40),
    from: { app: str(raw.from?.app, 'アプリ名', 100), ver: str(raw.from?.ver, '版', 30), site: str(raw.from?.site, '現場名', 300), pj: str(raw.from?.pj, '現場の番号', 80), rt: sent.length === 1 ? str(routes[0]?.rt ?? project.rt, '路線の番号', 80) : '' },
    ...parts[0].outbox, parts,
  };
}

/** 何件かの工事をまとめて送られた中身（取り決め 2）を、工事ごとの中身（readOutbox と同じ形）に分ける。1件だけの形（取り決め 1）は null。 */
export function readOutboxBatch(raw) {
  if (!object(raw) || raw.protocol !== 2) return null;
  if (!Array.isArray(raw.projects) || !raw.projects.length || raw.projects.length > 30 || raw.projects.some(item => !object(item))) fail('成果作成から送られた工事の一覧が正しくありません。');
  const items = raw.projects.map(item => readOutbox({ protocol: 1, id: raw.id, sentAt: raw.sentAt, from: { ...(object(raw.from) ? raw.from : {}), site: item.name, pj: item.pj }, project: { rt: item.rt, name: item.name, route: item.route, section: item.section }, benches: item.benches, controls: item.controls, routes: item.routes }));
  if (items.some(item => !item.project.name)) fail('成果作成から送られた中に、工事名の無い工事があります。');
  const names = items.map(item => [item.project.name, ...item.parts.map(part => part.route)].map(key).join('|'));
  if (new Set(names).size !== names.length) fail('成果作成から、同じ工事名・路線名の工事が2つ送られています。');
  return { id: items[0].id, sentAt: items[0].sentAt, from: { ...items[0].from, site: str(raw.from?.site, '現場名', 300) }, items };
}
/**
 * まとめて入れる時の、工事ごとの入れ先（工事の id か 'new'）。工事名が同じで、送られた路線があるか、まだ路線の無い工事だけ。
 * 同じ工事名でも路線が違えば別の工事とみなして新しく作る（道路維持のように、工事名が同じで路線だけ違う現場があるため）。同じ入れ先は2回使わない。
 */
export function chooseBatchPlaces(places, items) {
  const used = new Set();
  return items.map(item => {
    const free = places.filter(place => !used.has(place.id) && key(place.name) === key(item.project.name) && (!place.routes.length || item.parts.some(part => part.route ? place.routes.some(route => key(route) === key(part.route)) : place.routes.length === 1)));
    const found = chooseLinkProject(free, item); if (found) used.add(found.id);
    return found?.id ?? 'new';
  });
}
/** 違いの一覧の数。既知点は初めから入れないので数えない。confirm … 選んでもらう違い（0 なら、聞かずに入れてよい）。 */
export function planCounts(plan) {
  const items = [...plan.benches, ...plan.controls.filter(item => !item.known)], skip = plan.controls.filter(item => item.known).map(item => `${item.key}:`);
  return {
    created: items.filter(item => item.isNew).length,
    fields: items.filter(item => !item.isNew).reduce((sum, item) => sum + item.rows.filter(row => row.state === 'new').length, 0) + plan.section.rows.filter(row => row.state === 'new').length,
    confirm: choiceIds(plan).filter(id => !skip.some(head => id.startsWith(head))).length,
    conflicts: items.filter(item => item.nameConflict).map(item => `「${item.photoName}」の点名は変えませんでした（「${item.nameConflict}」が別にあるため）`),
  };
}

/**
 * 入れる先の工事を選ぶ。places は [{id, name, routes:[路線名], open}]。工事名が同じもののうち、送られた路線を多く持つ方。
 * 同じなら開いている工事。工事名が合うものが無ければ null（選んでもらう）。送られた工事名が空なら、開いている工事。
 */
export function chooseLinkProject(places, outbox) {
  const wanted = key(outbox.project.name), open = places.find(place => place.open) ?? null;
  if (!wanted) return open;
  const score = place => outbox.parts.filter(part => part.route && place.routes.some(route => key(route) === key(part.route))).length + (place.open ? 0.5 : 0);
  return places.filter(place => key(place.name) === wanted).sort((a, b) => score(b) - score(a))[0] ?? null;
}
/** 入れる先の路線：同じ名前の路線の id。路線がまだ無ければ 'new'。違う名前しか無ければ ''（黙って別の路線へ入れず、選んでもらう）。 */
export function chooseLinkRoute(project, routeName, activeGroupId = null) {
  const routes = (project?.groups || []).filter(group => group.kind === '路線');
  if (!routes.length) return 'new';
  if (!routeName) return (routes.find(group => group.id === activeGroupId) || (routes.length === 1 ? routes[0] : null))?.id ?? '';
  return routes.find(group => key(group.name) === key(routeName))?.id ?? '';
}

/** 入れる先の路線：成果作成と同じ名前の路線 → 表示中の路線 → 最初の路線。無ければ null（入れるときに作る）。 */
export function routeGroupFor(project, routeName = '', activeGroupId = null) {
  const routes = (project?.groups || []).filter(group => group.kind === '路線');
  return routes.find(group => routeName && key(group.name) === key(routeName)) || routes.find(group => group.id === activeGroupId) || routes[0] || null;
}

function fieldsOf(target) { return target?.records?.[0]?.reportFields || {}; }

function matchTargets(project, useCase, items, groupId, useNumber, scoped) {
  // 路線が2本以上ある時は、ほかの路線の同じ番号の点（A線の KBM1 と B線の KBM1）を取り違えない。
  const all = (project?.targets || []).filter(target => target.useCase === useCase && (!scoped || target.groupId === groupId || target.groupId === null)), used = new Set();
  const inGroup = all.filter(target => target.groupId === groupId);
  const pick = (list, test) => list.find(target => !used.has(target.id) && test(target));
  // 成果作成で番号を振り直した点（was＝前に送った名前）は、先に前の名前で合わせる（KBM2→KBM3 のとき、写真帳の KBM2 を KBM3 にする）
  const out = items.map(item => { const was = key(item.was); if (!was || was === key(item.name)) return undefined; const found = pick(inGroup, t => key(t.name) === was) || pick(all, t => key(t.name) === was) || null; if (found) used.add(found.id); return found ?? undefined; });
  return items.map((item, index) => {
    if (out[index]) return out[index];
    const name = key(item.name), number = useNumber ? item.no ?? benchNumber(item.name) : null;
    const found = (name && (pick(inGroup, t => key(t.name) === name) || pick(all, t => key(t.name) === name)))
      || (number !== null && (pick(inGroup, t => benchNumber(t.name) === number) || pick(all, t => benchNumber(t.name) === number))) || null;
    if (found) used.add(found.id);
    return found;
  });
}

function rowsFor(prefix, fields, photoValues, seikaValues) {
  const rows = [];
  for (const [field, label, source] of fields) {
    const photo = String(photoValues[field] ?? '').trim(), seika = String(seikaValues[source] ?? '').trim();
    // 成果作成で分からない値（空）は、写真帳の値をそのまま残す。
    if (!seika || sameValue(photo, seika)) continue;
    rows.push({ id: `${prefix}:${field}`, field, label, photo, seika, state: photo ? 'differs' : 'new' });
  }
  return rows;
}

/** 写真帳の今の工事と、送られた中身の違いを一覧にする。project が null なら全部「新しく入る」。 */
export function buildLinkPlan(project, outbox, { activeGroupId = null, groupId: chosen } = {}) {
  // groupId を渡した時はその路線へ（null は新しい路線を作る）。渡さない時は名前・表示中の路線から決める。
  const sent = outbox, group = chosen === undefined ? routeGroupFor(project, sent.project.route, activeGroupId) : chosen === null ? null : project.groups.find(item => item.id === chosen) ?? fail('入れる先の路線が見つかりません。'), groupId = group?.id ?? null;
  const scoped = (project?.groups || []).filter(item => item.kind === '路線').length > 1 || (chosen === null && Boolean(project?.groups.length));
  const name = { photo: project?.name ?? '', seika: sent.project.name }, route = { photo: group?.name ?? '', seika: sent.project.route };
  name.differs = Boolean(project && name.seika && !sameValue(name.photo, name.seika));
  route.differs = Boolean(group && route.seika && !sameValue(route.photo, route.seika));
  const benchTargets = matchTargets(project, '仮BM', sent.benches, groupId, true, scoped);
  const benches = sent.benches.map((item, index) => {
    const target = benchTargets[index], newName = item.name || (item.no !== null ? `KBM${item.no}` : `KBM${index + 1}`);
    return { key: `b${index}`, sent: item, targetId: target?.id ?? null, photoName: target?.name ?? '', seikaName: newName, isNew: !target,
      nameDiffers: Boolean(target && !sameValue(target.name, newName)), renumbered: Boolean(target && item.was && sameValue(target.name, item.was)), rows: rowsFor(`b${index}`, BENCH_FIELDS, fieldsOf(target), item) };
  });
  const controlTargets = matchTargets(project, '基準点', sent.controls.filter(item => item.name), groupId, false, scoped);
  let position = 0;
  const controls = sent.controls.map((item, index) => {
    if (!item.name) return null;
    const target = controlTargets[position++];
    return { key: `c${index}`, sent: item, known: item.need === false, category: item.category, targetId: target?.id ?? null, photoName: target?.name ?? '', seikaName: item.name, isNew: !target,
      nameDiffers: Boolean(target && item.was && sameValue(target.name, item.was) && !sameValue(target.name, item.name)), renumbered: Boolean(target && item.was && sameValue(target.name, item.was)), rows: rowsFor(`c${index}`, CONTROL_FIELDS, fieldsOf(target), item) };
  }).filter(Boolean);
  // 変える先の名前を、送られていない写真帳の点（現地で足した点など）がもう使っていたら、名前は変えない
  const matched = new Set([...benches, ...controls].map(item => item.targetId).filter(Boolean));
  for (const [items, useCase] of [[benches, '仮BM'], [controls, '基準点']]) for (const item of items) {
    if (!item.nameDiffers) continue;
    const other = (project?.targets || []).find(t => t.useCase === useCase && !matched.has(t.id) && (!scoped || t.groupId === groupId) && key(t.name) === key(item.seikaName));
    if (other) { item.nameDiffers = false; item.nameConflict = other.name; }
  }
  const current = group?.reportSection ?? null, section = { ...sent.project.section };
  if (section.notation && !STATION_NOTATIONS.includes(section.notation)) section.notation = '';
  const sectionRows = rowsFor('s', SECTION_FIELDS, current ?? {}, section);
  const seikaNames = [...benches, ...controls].filter(item => item.renumbered && item.nameDiffers).map(item => `${item.key}:name`);
  return { outboxId: sent.id, newProject: !project, newRoute: Boolean(project) && !group, groupId, name, route, benches, controls, seikaNames, section: { current, rows: sectionRows } };
}

/** 一覧の違い（選べる行）の id。まとめて選ぶボタンと、選ばれていないときの基本値に使う。 */
export function choiceIds(plan) {
  return [...(plan.name.differs ? ['name'] : []), ...(plan.route.differs ? ['route'] : []),
    ...plan.benches.flatMap(item => [...(item.nameDiffers ? [`${item.key}:name`] : []), ...item.rows.filter(row => row.state === 'differs').map(row => row.id)]),
    ...plan.controls.flatMap(item => [...(item.nameDiffers ? [`${item.key}:name`] : []), ...item.rows.filter(row => row.state === 'differs').map(row => row.id)]),
    ...plan.section.rows.filter(row => row.state === 'differs').map(row => row.id)];
}
/** 選ばれていないときの基本：名前は写真帳のまま、値は成果作成。成果作成で番号を振り直した点の名前は成果作成。 */
export function defaultChoice(id, plan = null) { if (plan?.seikaNames?.includes(id)) return 'seika'; return id === 'name' || id === 'route' || id.endsWith(':name') ? 'photo' : 'seika'; }

/**
 * 選んだとおりに工事へ入れる（project をその場で変える）。どの変更も工事のふつうの検証を通す。
 * choices.pick[id] = 'seika' | 'photo'、choices.include[c0] = true/false（基準点を入れるか。決めていなければ新点は入れる・既知点は入れない）。
 */
export function applyLinkPlan(project, plan, { pick = {}, include = {} } = {}) {
  validateProject(project);
  const use = id => (pick[id] ?? defaultChoice(id, plan)) === 'seika', result = { created: 0, renamed: 0, fields: 0, section: false, notes: [] };
  if (plan.name.differs && use('name')) { renameProject(project, plan.name.seika); result.renamed++; }
  let groupId = plan.groupId;
  if (groupId !== null && !project.groups.some(group => group.id === groupId)) fail('入れる先の路線が見つかりません。もう一度「確かめる」からやり直してください。');
  if (plan.route.differs && use('route')) { renameGroup(project, groupId, plan.route.seika); result.renamed++; }
  const ensureGroup = () => { if (groupId === null) { groupId = addGroup(project, { kind: '路線', name: plan.route.seika || '路線' }).id; result.created++; } return groupId; };
  const setFields = (target, rows) => {
    for (const row of rows) {
      if (row.state === 'differs' && !use(row.id)) continue;
      for (const record of target.records) setReportField(project, record.id, row.field, row.seika);
      result.fields++;
    }
  };
  const place = (item, useCase, fields, nameId) => {
    let target;
    if (item.isNew) {
      const values = Object.fromEntries(fields.map(([field, , source]) => [field, item.sent[source]]).filter(([, value]) => value));
      // 作業段階：仮BM は新設、基準点は新点＝新設・既知点＝検測（成果作成から）
      [target] = addTargets(project, { useCase, groupId: ensureGroup(), names: [item.seikaName], category: useCase === '基準点' ? item.category || '新設' : undefined }); result.created++;
      for (const record of target.records) for (const [field, value] of Object.entries(values)) setReportField(project, record.id, field, value);
      // 既知点は写真が要らない：撮影不要として入れる（あとで撮るときは枠を戻せる）
      if (item.known) { for (const record of target.records) for (const slot of record.slots) setSlotStatus(project, record.id, slot.name, 'unnecessary', '既知点のため写真は不要（成果作成から）'); result.notNeeded = (result.notNeeded || 0) + 1; }
      result.fields += Object.keys(values).length;
      return;
    }
    target = project.targets.find(entry => entry.id === item.targetId) || fail(`「${item.photoName}」が見つかりません。もう一度「確かめる」からやり直してください。`);
    setFields(target, item.rows);
  };
  const usedControls = plan.controls.filter(item => include[item.key] ?? !item.known);
  // 名前を変える点は、先にまとめて変える（KBM2→KBM3・KBM3→KBM4 のように入れ替わっても重ならないよう、いったん仮の名前に）
  const renames = [...plan.benches, ...usedControls].filter(item => !item.isNew && item.nameDiffers && use(`${item.key}:name`));
  renames.forEach((item, index) => { project.targets.find(entry => entry.id === item.targetId) || fail(`「${item.photoName}」が見つかりません。もう一度「確かめる」からやり直してください。`); updateTarget(project, item.targetId, { name: `${item.seikaName}（名前の入れ替え中${index + 1}）` }); });
  renames.forEach(item => { updateTarget(project, item.targetId, { name: item.seikaName }); result.renamed++; });
  for (const item of plan.benches) place(item, '仮BM', BENCH_FIELDS, `${item.key}:name`);
  for (const item of usedControls) place(item, '基準点', CONTROL_FIELDS, null);
  const sectionRows = plan.section.rows.filter(row => row.state === 'new' || use(row.id));
  if (sectionRows.length) {
    const next = { start: '', end: '', excluded: '', notation: 'SP', ...(plan.section.current || {}) };
    for (const row of sectionRows) next[row.field] = row.seika;
    if (next.notation !== '自由入力') delete next.custom;
    try { setRouteSection(project, ensureGroup(), next); result.section = true; }
    catch (error) { result.notes.push(`施工区間は入れませんでした（${error.message}）`); }
  }
  return result;
}

const slotCounts = target => {
  const slots = target.records.flatMap(record => record.slots);
  return { need: slots.filter(slot => slot.status !== 'unnecessary').length, done: slots.filter(slot => slot.status === 'taken').length };
};

/** 成果作成へ送る、今の工事の中身（チェック用）。 */
export function buildReport(project, { appVersion = '', groupId = null, lastApplied = null, at = new Date().toISOString() } = {}) {
  const report = { protocol: 1, at, appVersion, project: null, benches: [], controls: [], lastApplied: lastApplied || null };
  if (!project) return report;
  const group = routeGroupFor(project, '', groupId), routes = project.groups.filter(item => item.kind === '路線'), shown = routeReport(project, group);
  report.project = { id: project.id, name: project.name, route: shown.route, section: shown.section };
  Object.assign(report, { benches: shown.benches, controls: shown.controls });
  // 路線が2本以上ある工事は全部の路線も送る（成果作成は、開いている路線と同じ名前のものを比べる）。
  if (routes.length > 1) report.routes = routes.map(item => item === group ? shown : routeReport(project, item));
  return report;
}
function routeReport(project, group) {
  const report = { route: group?.name ?? '', section: null, benches: [], controls: [] }, section = group?.reportSection ?? null;
  if (section) report.section = { start: section.start, end: section.end, excluded: section.excluded ?? '', notation: section.notation, length: constructionSection(section.start, section.end, section.excluded).length };
  for (const target of project.targets.filter(item => !group || item.groupId === group.id)) {
    const fields = fieldsOf(target);
    if (target.useCase === '仮BM') report.benches.push({ name: target.name, station: fields.station ?? '', position: fields.position ?? '', height: fields.height ?? '', remarks: fields.remarks ?? '', photos: slotCounts(target) });
    else if (target.useCase === '基準点') report.controls.push({ name: target.name, x: fields.x ?? '', y: fields.y ?? '', h: fields.height ?? '', kind: fields.kind ?? '', photos: slotCounts(target) });
  }
  return report;
}
