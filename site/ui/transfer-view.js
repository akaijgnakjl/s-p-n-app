// 「スマホとつなぐ」の画面。QR を出す側（PC）と読む側（スマホ）を、同じ小窓で切り替える。
import { escapeHTML as esc, button, actions, disclosure, dialogHeading } from './components.js';
import { createTransfer, transferSupported } from '../transfer/link.js';
import { drawQR } from '../transfer/qr.js';
import { openReader } from '../transfer/qr-reader.js';

export function transferDialogFrame() {
  return `<dialog id="transferDialog" class="ui-dialog transfer-dialog" aria-labelledby="transferTitle">${dialogHeading('スマホとつなぐ', { titleId: 'transferTitle', closeId: 'transferClose' })}
  <div class="transfer-body">
    <p id="transferState" class="transfer-state" role="status" hidden></p>
    <section id="transferHost" hidden><canvas id="transferQR" role="img" aria-label="スマホで読み取るQRコード"></canvas>
      <ol class="transfer-steps"><li>PC とスマホを、同じ Wi-Fi（ネットワーク）につなぎます。</li><li>スマホの測量フォトノートで「スマホとつなぐ」→「QR を読む」を押し、この QR を写します。</li></ol>
      <p class="hint keep">QR には、つなぐための鍵が入っています。ほかの人に送らないでください。</p></section>
    <section id="transferGuest" hidden><p id="transferGuestText" class="hint keep">PC の測量フォトノートで「スマホとつなぐ」を押すと、QR が出ます。それを読みます。</p><video id="transferVideo" playsinline muted hidden></video>
      ${actions(button('QR を読む', { id: 'transferScan', variant: 'primary' }) + button('カメラを閉じる', { id: 'transferScanStop', attrs: { hidden: true } }))}<p id="transferScanError" class="field-error" role="alert" hidden></p></section>
    <section id="transferHelp" class="transfer-help" hidden><strong>つながらないとき</strong><ul><li>スマホが Wi-Fi につながっているか（モバイル通信ではつながりません）。</li><li>来客用の Wi-Fi ではないか（端末どうしの通信を止めていることがあります）。</li><li>両方の画面を開いたままにしているか。</li></ul></section>
    <section id="transferSendBox" hidden>${actions(button('この工事を送る', { id: 'transferSend', variant: 'primary' }))}<p id="transferSendText" class="hint keep"></p></section>
    <div id="transferJobs" class="transfer-jobs"></div>
    ${disclosure('つながりの記録', '<p class="hint keep">うまくいかなかったときは、この内容を写して知らせてください（工事名・写真名は入りません）。</p><pre id="transferLog"></pre>', { id: 'transferLogBox', kind: 'compact' })}
  </div>
  ${actions(button('QR を作り直す', { id: 'transferRenew', attrs: { hidden: true } }) + button('もう一度つなぐ', { id: 'transferRetry', attrs: { hidden: true } }) + button('この端末で QR を出す', { id: 'transferShowQR', variant: 'subtle', attrs: { hidden: true } }) + button('QR を読む側にする', { id: 'transferToGuest', variant: 'subtle', attrs: { hidden: true } }) + button('つながりを切る', { id: 'transferCut', attrs: { hidden: true } }), { className: 'dialog-actions transfer-actions' })}</dialog>`;
}
/** 受け渡しの入口。ZIP受け渡しと最初の画面で同じボタンを使う。 */
export const transferButton = ({ variant = 'primary', className = '' } = {}) => button('スマホとつなぐ', { variant, className, attrs: { 'data-action': 'open-transfer', title: 'PC とスマホを QR でつなぎ、工事を直接送ります（ギガファイル便やドライブは使いません）' } });

/**
 * getProject()：今の工事 {name, photos, bytes, trial} か null。build()：送る作業ZIP {blob, filename} を作る（失敗は例外）。
 * openReceived(file, id)：受け取った作業ZIPを確かめて「読み込む作業の確認」を出す（今の工事を黙って置き換えない）。
 */
export function createTransferView({ getProject, build, openReceived, saveFile, notify, isBusy, onOpened = () => {} }) {
  const $ = id => document.getElementById(id), dialog = $('transferDialog');
  const phone = () => matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) < 820;
  const received = new Map(); let reader = null, reading = 0, shownURL = '', frame = 0, building = false, wasLinked = false, side = 'guest';
  const transfer = createTransfer({
    onChange: schedule, onOffered: stopReading,
    onFile(file, id) { received.set(id, file); notify('工事のデータを受け取りました。'); if (!isBusy() && !document.querySelector('#editorDialog[open]')) open(id); schedule(); },
    onOpened(id) { onOpened(id); notify('送った工事を、相手の端末で開きました。'); },
  });
  const { state } = transfer;

  function schedule() { if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); }); }
  const show = (id, on) => { $(id).hidden = !on; };
  function render() {
    if (state.linked && !wasLinked) { stopReading(); notify('つながりました。「この工事を送る」で送れます。'); } wasLinked = state.linked;
    const pill = $('transferStatus'); if (pill) { pill.hidden = !state.role || dialog.open; pill.textContent = transfer.busy ? '受け渡し中' : state.linked ? 'つながり中' : 'つながり待ち'; }
    if (!dialog.open) return;
    const project = getProject(), role = state.role, text = $('transferState');
    text.hidden = !role; text.textContent = `${state.kind === 'ok' ? '✓ ' : ''}${state.text}`; text.className = `transfer-state ${state.kind}`;
    show('transferHost', role === 'host' && !state.linked); show('transferGuest', !role && side === 'guest'); show('transferHelp', state.help && !state.linked);
    if (role === 'host' && state.url !== shownURL) { shownURL = state.url; drawQR($('transferQR'), state.url); }
    show('transferSendBox', state.linked); const send = $('transferSend'), off = !project || project.trial || building || transfer.busy;
    send.toggleAttribute('data-unavailable', off); if (off) send.dataset.unavailable = 'true'; send.disabled = off || isBusy(); send.textContent = building ? '送る準備をしています…' : 'この工事を送る';
    $('transferSendText').textContent = !project ? 'この端末には開いている工事がありません。相手の端末から送ってください。' : project.trial ? 'お試しのままでは送れません。「本番の工事にする」を押してから送ってください。' : `「${project.name}」（写真 ${project.photos}枚・${project.size}）を送ります。送り終わるまで、両方の画面を開いたままにしてください。途中で切れても、続きから送ります。`;
    renderJobs(); $('transferLog').textContent = state.log.join('\n');
    show('transferRenew', role === 'host' && !state.linked); show('transferRetry', role === 'guest' && !state.linked && state.help); show('transferCut', Boolean(role) && (state.linked || role === 'guest'));
    show('transferShowQR', !role && side === 'guest'); show('transferToGuest', role === 'host' && !state.linked);
  }
  // 進み具合だけを書き換える（毎回作り直すと、「開く」を押せない瞬間ができるため）。
  function renderJobs() {
    const box = $('transferJobs'); for (const el of [...box.children]) if (!state.jobs.some(job => job.id === el.dataset.job)) el.remove();
    state.jobs.forEach((job, index) => {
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
  $('transferSend').onclick = async () => {
    if (building || transfer.busy) return; building = true; render();
    try { const made = await build(); if (made) { const id = transfer.send(made.blob, made.filename); made.onSent?.(id); } } catch (problem) { notify(problem.message, true); } finally { building = false; render(); }
  };
  $('transferJobs').onclick = event => { const target = event.target.closest('button'); if (!target) return; if (target.dataset.transferOpen) open(target.dataset.transferOpen); if (target.dataset.transferSave) { const file = received.get(target.dataset.transferSave); if (file) saveFile(file, file.name); } };

  return {
    state, transfer,
    /** 小窓を開く。PC はすぐ QR を出し、スマホは読む側から始める。 */
    show() { if (!transferSupported()) { notify('このブラウザーでは「スマホとつなぐ」を使えません。', true); return; } if (!dialog.open) dialog.showModal(); if (!state.role) { side = phone() ? 'guest' : 'host'; if (side === 'host') void host(); } render(); },
    /** ふつうの「カメラ」で QR を読み、このページが開いた時。 */
    joinFromLink(text) { if (!dialog.open) dialog.showModal(); side = 'guest'; render(); void join(text); },
    hide() { if (dialog.open) dialog.close(); },
    /** お試しで開いた時：相手には「開いた」と知らせない（相手が工事を消さないように）。 */
    keep(id) { received.delete(id); document.querySelector(`[data-job="${CSS.escape(id)}"] .ui-actions`)?.remove(); },
    opened(id) { received.delete(id); document.querySelector(`[data-job="${CSS.escape(id)}"] .ui-actions`)?.remove(); transfer.tellOpened(id); },
    refresh: schedule, get busy() { return transfer.busy || received.size > 0; },
  };
}
