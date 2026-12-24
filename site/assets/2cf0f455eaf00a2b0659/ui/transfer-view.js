// 「スマホとつなぐ」の画面。QR を出す側（PC）と読む側（スマホ）を、同じ小窓で切り替える。
import { escapeHTML as esc, button, actions, checkbox, disclosure, dialogHeading } from './components.js';
import { createTransfer, transferSupported } from '../transfer/link.js';
import { drawQR } from '../transfer/qr.js';
import { openReader } from '../transfer/qr-reader.js';

export function transferDialogFrame() {
  return `<dialog id="transferDialog" class="ui-dialog transfer-dialog" aria-labelledby="transferTitle">${dialogHeading('スマホとつなぐ', { titleId: 'transferTitle', closeId: 'transferClose' })}
  <div class="transfer-body">
    <p id="transferState" class="transfer-state" role="status" hidden></p>
    <section id="transferHost" hidden><canvas id="transferQR" role="img" aria-label="スマホで読み取るQRコード"></canvas>
      <ol class="transfer-steps"><li>渡す側と受け取る側（PC とスマホ・スマホどうし）を、同じ Wi-Fi（ネットワーク）につなぎます。</li><li>もう片方のスマホの測量フォトノートで「スマホとつなぐ」→「QR を読む」を押し、この QR を写します。</li></ol>
      <p class="hint keep">QR には、つなぐための鍵が入っています。ほかの人に送らないでください。</p></section>
    <section id="transferGuest" hidden><p id="transferGuestText" class="hint keep">PC の測量フォトノートで「スマホとつなぐ」を押すと、QR が出ます。それを読みます。スマホどうしで渡す時は、片方で「この端末で QR を出す」を押し、もう片方で読みます。</p><video id="transferVideo" playsinline muted hidden></video>
      ${actions(button('QR を読む', { id: 'transferScan', variant: 'primary' }) + button('カメラを閉じる', { id: 'transferScanStop', attrs: { hidden: true } }))}<p id="transferScanError" class="field-error" role="alert" hidden></p></section>
    <section id="transferHelp" class="transfer-help" hidden><strong>つながらないとき</strong><ul><li>スマホが Wi-Fi につながっているか（モバイル通信ではつながりません）。</li><li>来客用の Wi-Fi ではないか（端末どうしの通信を止めていることがあります）。</li><li>両方の画面を開いたままにしているか。</li></ul></section>
    <section id="transferSendBox" hidden><label id="transferFindBox" class="transfer-find" hidden><span class="ui-field-label">送る工事を探す</span><input type="search" id="transferFind" placeholder="工事名など"></label><div id="transferPick" class="transfer-pick"></div><p id="transferPickNone" class="hint keep" hidden>これから撮影する工事はありません。</p>${button('ほかの工事も出す', { id: 'transferMore', variant: 'subtle', attrs: { hidden: true } })}<label id="transferDoneBox" class="checkbox" hidden><input type="checkbox" id="transferDone"><span id="transferDoneText"></span></label>${actions(button('この工事を送る', { id: 'transferSend', variant: 'primary' }))}<p id="transferSendText" class="hint keep"></p></section>
    <div id="transferAll" class="transfer-all" hidden>${actions(button('受け取った工事をまとめて入れる', { id: 'transferOpenAll', variant: 'primary' }))}<p class="hint keep">この端末に無い工事は待機中に入ります。同じ工事がある時だけ、どちらを使うかを聞きます。</p></div>
    <div id="transferJobs" class="transfer-jobs"></div>
    ${disclosure('つながりの記録', '<p class="hint keep">うまくいかなかったときは、この内容を写して知らせてください（工事名・写真名は入りません）。</p><pre id="transferLog"></pre>', { id: 'transferLogBox', kind: 'compact' })}
  </div>
  ${actions(button('QR を作り直す', { id: 'transferRenew', attrs: { hidden: true } }) + button('もう一度つなぐ', { id: 'transferRetry', attrs: { hidden: true } }) + button('この端末で QR を出す', { id: 'transferShowQR', variant: 'subtle', attrs: { hidden: true } }) + button('QR を読む側にする', { id: 'transferToGuest', variant: 'subtle', attrs: { hidden: true } }) + button('つながりを切る', { id: 'transferCut', attrs: { hidden: true } }), { className: 'dialog-actions transfer-actions' })}</dialog>`;
}
/** 受け渡しの入口。ZIP受け渡しと最初の画面で同じボタンを使う。 */
export const transferButton = ({ variant = 'primary', className = '' } = {}) => button('スマホとつなぐ', { variant, className, attrs: { 'data-action': 'open-transfer', title: 'PC とスマホを QR でつなぎ、工事を直接送ります（ギガファイル便やドライブは使いません）' } });

/**
 * 工事の準備の具合。ready は、まとめて送る時に初めからチェックを付けるもの：
 * 点の登録が済んだ撮影前（PC → スマホ）と、全部撮り終えたもの（スマホ → PC）。途中・点なし・お試し・渡し済みは付けない。
 */
export function transferReadiness({ trial, handed, targets, slots, taken, auto = true }) {
  const rest = slots - taken, label = !targets ? '点がまだありません' : !rest ? '撮影済み' : !taken ? `撮影前（${targets}点）` : `撮影の途中・残り${rest}枠`;
  return { label, ready: auto && !trial && !handed && targets > 0 && (!rest || !taken) };
}

/**
 * getProjects()：開いている工事と待機中の工事 [{id, open, name, routes, photos, size, trial, drafts, handed}]。
 * build(id)：その工事の作業ZIP {blob, filename} を作る（失敗は例外）。openMany([[id, file]])：受け取った何件かをまとめて入れる。
 * openReceived(file, id)：受け取った作業ZIPを確かめて「読み込む作業の確認」を出す（今の工事を黙って置き換えない）。
 */
export function createTransferView({ getProjects, build, openReceived, openMany, saveFile, notify, isBusy, onOpened = () => {}, onLinked = () => {}, baseURL, autoReceive = false }) {
  const $ = id => document.getElementById(id), dialog = $('transferDialog');
  const phone = () => matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) < 820;
  const received = new Map(); let reader = null, reading = 0, shownURL = '', frame = 0, building = false, wasLinked = false, side = 'guest';
  const FEW = 8, SHOW = 5, MORE = 20, KEEP = 5000; // 工事が FEW 件より多い時は、選んだものと初めの SHOW 件だけを出す
  const hidden = new Set(), leaving = new Set(), tried = new Set(); let limit = SHOW; // 終わった履歴は KEEP ミリ秒で消す
  const picks = new Map(); let waiting = null, pickKey = '', holdOpen = 0; // picks：送る・送らない（選んだ時だけ入る）
  const transfer = createTransfer({ baseURL,
    onChange: schedule, onOffered: stopReading,
    onFile(file, id) { received.set(id, file); notify('工事のデータを受け取りました。');
      // 1件だけならすぐ確認を出す。続けて届く時は、そろってから「まとめて入れる」を押してもらう。
      clearTimeout(holdOpen); holdOpen = setTimeout(autoReceive ? takeAll : () => { if (received.size === 1 && received.has(id) && !transfer.receiving && !isBusy() && !document.querySelector('#editorDialog[open]')) open(id); schedule(); }, 2500); schedule(); },
    onOpened(id) { onOpened(id); notify('送った工事を、相手の端末で開きました。'); },
  });
  const { state } = transfer;
  /** 会社の PC：届いた工事を、そろい次第まとめて入れる（1つにつき1回だけ。入れられなければボタンが残る）。 */
  function takeAll() {
    const fresh = [...received].filter(([id]) => !tried.has(id)); if (!fresh.length) return;
    if (transfer.receiving || isBusy() || document.querySelector('#editorDialog[open]')) { clearTimeout(holdOpen); holdOpen = setTimeout(takeAll, 1500); return; }
    for (const [id] of fresh) tried.add(id); void openMany(fresh);
  }

  function schedule() { if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); }); }
  const show = (id, on) => { $(id).hidden = !on; };
  function render() {
    if (state.linked !== wasLinked) onLinked(state.linked);
    if (state.linked && !wasLinked) { stopReading(); notify('つながりました。送る側の端末で「送る」を押してください。'); } wasLinked = state.linked;
    const pill = $('transferStatus'); if (pill) { pill.hidden = !state.role || dialog.open; pill.textContent = transfer.busy ? '受け渡し中' : state.linked ? 'つながり中' : 'つながり待ち'; }
    if (!dialog.open) return;
    const role = state.role, text = $('transferState');
    text.hidden = !role; text.textContent = `${state.kind === 'ok' ? '✓ ' : ''}${state.text}`; text.className = `transfer-state ${state.kind}`;
    show('transferHost', role === 'host' && !state.linked); show('transferGuest', !role && side === 'guest'); show('transferHelp', state.help && !state.linked);
    if (role === 'host' && state.url !== shownURL) { shownURL = state.url; drawQR($('transferQR'), state.url); }
    show('transferSendBox', state.linked); renderSend();
    show('transferAll', received.size > 1 && !transfer.busy); $('transferOpenAll').textContent = `受け取った工事をまとめて入れる（${received.size}件）`; $('transferOpenAll').disabled = isBusy();
    renderJobs(); $('transferLog').textContent = state.log.join('\n');
    show('transferRenew', role === 'host' && !state.linked); show('transferRetry', role === 'guest' && !state.linked && state.help); show('transferCut', Boolean(role) && (state.linked || role === 'guest'));
    show('transferShowQR', !role && side === 'guest'); show('transferToGuest', role === 'host' && !state.linked);
  }
  // 送る工事を選ぶ欄。初めは、準備ができている工事にチェックが入っている（お試しは送れない）。
  const pickable = project => !project.trial;
  const picked = project => pickable(project) && (picks.get(project.id) ?? transferReadiness(project).ready);
  const lineOf = project => `${project.routes > 1 ? `路線 ${project.routes}本・` : ''}写真 ${project.photos}枚・${project.size}`;
  function renderSend() {
    const projects = getProjects(), chosen = projects.filter(picked), send = $('transferSend'), working = building || transfer.busy, only = projects.length === 1 && !projects[0].finished ? projects[0] : null;
    const off = !(only ? pickable(only) : chosen.length) || working;
    send.toggleAttribute('data-unavailable', off); if (off) send.dataset.unavailable = 'true'; send.disabled = off || isBusy();
    send.textContent = building ? '送る準備をしています…' : only ? 'この工事を送る' : `チェックした工事を送る（${chosen.length}件）`;
    $('transferSendText').textContent = !projects.length ? 'この端末には工事がありません。相手の端末から送ってください。' : only?.trial ? 'お試しのままでは送れません。「本番の工事にする」を押してから送ってください。' : `${only ? `「${only.name}」（${lineOf(only)}）を送ります。` : (projects.some(project => project.auto === false) ? '送る工事にチェックを付けてください。' : '準備ができている工事（撮影前・撮影済み）に、初めからチェックが付いています。') + '工事ごとに分けたまま、順番に送ります。'}送り終わるまで、両方の画面を開いたままにしてください。途中で切れても、続きから送ります。`;
    // 工事が多い時：選んだものは必ず上に出し、残りは探すか「ほかの工事も出す」で出す。
    // 撮影が終わった工事（finished）は、撮り直しの時だけ出す。選んである分は隠さない。
    const finished = projects.filter(project => project.finished && !picked(project)), shown = projects.filter(project => !project.finished || picked(project) || $('transferDone').checked);
    show('transferDoneBox', finished.length > 0 || $('transferDone').checked); $('transferDoneText').textContent = `撮影が終わった工事も出す（撮り直し用・${finished.length}件）`; show('transferPickNone', projects.length > 0 && !shown.length);
    const many = shown.length > FEW, words = many ? $('transferFind').value.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean) : [];
    const others = shown.filter(project => !picked(project)).filter(project => { const hay = (project.search || project.name).normalize('NFKC').toLowerCase(); return words.every(word => hay.includes(word)); });
    if (many) others.sort((a, b) => Number(Boolean(b.open)) - Number(Boolean(a.open)) || Number(Boolean(b.mine)) - Number(Boolean(a.mine)));
    const room = !many ? Infinity : words.length ? Math.max(limit, MORE) : limit, list = many ? [...chosen, ...others.slice(0, room)] : shown, rest = many ? Math.max(0, others.length - room) : 0;
    show('transferFindBox', many); show('transferMore', rest > 0); $('transferMore').textContent = `ほかの工事も出す（あと ${rest}件）`;
    const box = $('transferPick'), key = JSON.stringify([only ? [] : list.map(project => [project, picked(project)]), working]); if (key === pickKey) return; pickKey = key;
    box.innerHTML = only || !projects.length ? '' : list.map(project => checkbox(`${project.name}（${project.open ? '開いている' : project.place || '待機中'}）`, { checked: picked(project), attrs: { 'data-transfer-pick': project.id, disabled: working || !pickable(project) }, description: project.trial ? 'お試しのままでは送れません' : `${transferReadiness(project).label}・${lineOf(project)}${project.handed ? '・渡し済み' : ''}${project.drafts ? `・書きかけ ${project.drafts}件は入りません（開くと送れます）` : ''}` })).join('');
  }
  // 進み具合だけを書き換える（毎回作り直すと、「開く」を押せない瞬間ができるため）。
  function renderJobs() {
    // 終わったもの（受け取った工事は、入れ終わったもの）は5秒で消す。失敗とまだ入れていないものは残す。
    for (const job of state.jobs) if (job.state === 'done' && !(job.dir === 'receive' && received.has(job.id)) && !leaving.has(job.id)) { leaving.add(job.id); setTimeout(() => { hidden.add(job.id); schedule(); }, KEEP); }
    const jobs = state.jobs.filter(job => !hidden.has(job.id));
    const box = $('transferJobs'); for (const el of [...box.children]) if (!jobs.some(job => job.id === el.dataset.job)) el.remove();
    jobs.forEach((job, index) => {
      let el = [...box.children].find(item => item.dataset.job === job.id);
      if (!el) { el = document.createElement('div'); el.className = 'transfer-job'; el.dataset.job = job.id; el.innerHTML = `<strong>${esc(`${job.dir === 'send' ? '送る' : '受け取る'}：${job.name}`)}</strong><progress max="${job.size}" value="0"></progress><p></p>`; box.insertBefore(el, box.children[index] || null); }
      el.querySelector('progress').value = job.done; const line = el.querySelector('p'); line.textContent = `${job.state === 'done' ? '✓ ' : ''}${job.text}`; el.className = `transfer-job is-${job.state}`;
      if (job.dir === 'receive' && received.has(job.id) && !el.querySelector('[data-transfer-open]')) el.insertAdjacentHTML('beforeend', actions(button('この工事を開く', { variant: 'primary', attrs: { 'data-transfer-open': job.id } }) + button('作業ZIPとして保存', { attrs: { 'data-transfer-save': job.id } })));
    });
  }
  function open(id) { const file = received.get(id); if (!file) return; if (isBusy()) { notify('ほかの処理が終わってから「この工事を開く」を押してください。', true); return; } void openReceived(file, id); }
  function stopReading() { reading++; reader?.stop(); reader = null; $('transferVideo').hidden = true; $('transferScanStop').hidden = true; $('transferScan').hidden = false; }
  async function scan() {
    stopReading(); const mine = reading, error = $('transferScanError'); error.hidden = true; $('transferScan').hidden = true; $('transferScanStop').hidden = false; $('transferVideo').hidden = false;
    try {
      const opened = await openReader($('transferVideo'), text => { if (!/#1\.[0-9a-f]{20}\./.test(text)) { error.textContent = '測量フォトノートの QR ではありません。'; error.hidden = false; return false; } error.hidden = true; void join(text); return true; });
      if (mine !== reading) opened.stop(); else reader = opened;
    } catch (problem) { if (mine !== reading) return; stopReading(); error.textContent = problem.message; error.hidden = false; }
  }
  async function join(text) { try { await transfer.join(text); } catch (problem) { stopReading(); notify(problem.message, true); } }
  async function host() { stopReading(); side = 'host'; try { await transfer.host(); } catch (problem) { side = 'guest'; notify(problem.message, true); schedule(); } }
  function confirmStop() { return !transfer.busy || confirm('送っている途中です。やめますか？（工事のデータは消えません）'); }

  $('transferClose').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { stopReading(); if (!state.linked && !transfer.busy) transfer.close(); render(); });
  $('transferScan').onclick = scan; $('transferScanStop').onclick = stopReading; $('transferShowQR').onclick = host;
  $('transferRenew').onclick = () => { if (confirmStop()) void host(); };
  $('transferToGuest').onclick = () => { side = 'guest'; transfer.close(); render(); };
  $('transferRetry').onclick = () => transfer.retry();
  $('transferCut').onclick = () => { if (!confirmStop()) return; side = phone() ? 'guest' : 'host'; transfer.close(); dialog.close(); notify('つながりを切りました。'); };
  $('transferPick').onchange = event => { const id = event.target.dataset?.transferPick; if (!id) return; picks.set(id, event.target.checked); renderSend(); };
  $('transferFind').oninput = () => { limit = SHOW; renderSend(); };
  $('transferDone').onchange = () => { limit = SHOW; renderSend(); };
  $('transferMore').onclick = () => { limit += MORE; renderSend(); };
  // 1件ずつ作って送る（全部を一度に作ると、スマホの記憶が足りなくなるため）。
  const finished = job => job.state === 'done' || job.state === 'failed';
  const ended = id => new Promise(resolve => { const look = () => { const job = state.jobs.find(item => item.id === id); if (!job || finished(job)) resolve(job?.state === 'done'); else waiting = setTimeout(look, 250); }; look(); });
  $('transferSend').onclick = async () => {
    if (building || transfer.busy) return; const projects = getProjects(), list = projects.length === 1 && !projects[0].finished ? projects.filter(pickable) : projects.filter(picked); if (!list.length) return;
    building = true; render(); let sent = 0;
    try {
      for (const [index, project] of list.entries()) {
        if (list.length > 1) notify(`${index + 1} / ${list.length}件目「${project.name}」を送ります。`);
        const made = await build(project.id); if (!made) throw new Error(`「${project.name}」を送る準備ができませんでした。`);
        const id = transfer.send(made.blob, made.filename); made.onSent?.(id); made.blob = null; render();
        if (list.length > 1) { if (!await ended(id)) throw new Error(`「${project.name}」を送れませんでした。${sent ? `${sent}件は送り終わっています。` : ''}もう一度「送る」を押してください。`); sent++; }
        if (projects.length > 1) picks.set(project.id, false);
      }
      if (sent) notify(`${sent}件の工事を送り終わりました。相手の画面に「まとめて入れる」が出たら、押してください。`);
    } catch (problem) { notify(problem.message, true); } finally { building = false; render(); }
  };
  $('transferOpenAll').onclick = () => { if (isBusy()) { notify('ほかの処理が終わってから押してください。', true); return; } void openMany([...received]); };
  $('transferJobs').onclick = event => { const target = event.target.closest('button'); if (!target) return; if (target.dataset.transferOpen) open(target.dataset.transferOpen); if (target.dataset.transferSave) { const file = received.get(target.dataset.transferSave); if (file) saveFile(file, file.name); } };

  return {
    state, transfer,
    /** 小窓を開く。PC はすぐ QR を出し、スマホは読む側から始める。 */
    show() { if (!transferSupported()) { notify('このブラウザーでは「スマホとつなぐ」を使えません。', true); return; } if (!dialog.open) dialog.showModal(); if (!state.role) { side = phone() ? 'guest' : 'host'; if (side === 'host') void host(); } render(); },
    /** ふつうの「カメラ」で QR を読み、このページが開いた時。 */
    joinFromLink(text) { if (!dialog.open) dialog.showModal(); side = 'guest'; render(); void join(text); },
    hide() { if (dialog.open) dialog.close(); },
    /** この工事だけにチェックを付ける（現場の一覧で選んでから開く時）。 */
    pickOnly(ids) { for (const project of getProjects()) picks.set(project.id, ids.includes(project.id)); limit = SHOW; $('transferFind').value = ''; schedule(); },
    /** お試しで開いた時：相手には「開いた」と知らせない（相手が工事を消さないように）。 */
    keep(id) { received.delete(id); schedule(); document.querySelector(`[data-job="${CSS.escape(id)}"] .ui-actions`)?.remove(); },
    opened(id) { received.delete(id); schedule(); document.querySelector(`[data-job="${CSS.escape(id)}"] .ui-actions`)?.remove(); transfer.tellOpened(id); },
    /** 受け渡しをやめて片付ける（閉じる時）。 */
    stop() { received.clear(); transfer.close(); },
    refresh: schedule, get sending() { return building || transfer.busy; }, get busy() { return building || transfer.busy || received.size > 0; },
  };
}
