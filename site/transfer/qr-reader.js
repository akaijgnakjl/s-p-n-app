// アプリの中でカメラを開き、QR を読む（iPhone のホーム画面のアプリは、ふつうの「カメラ」で開いたページと保存場所が別のため）。
// 読み取りは同梱の jsQR 1.4.0（Apache-2.0・lib/jsqr.js）で、映像は端末の外へ出さない。
let loading = null;
/** jsQR は約250KBあるので、初めて使う時だけ読み込む（圏外の準備には含まれる）。 */
export function loadDecoder() {
  loading ??= import('../lib/jsqr.js').then(module => { const decode = globalThis.jsQR ?? module.default; if (typeof decode !== 'function') throw new Error('QR を読む部品を準備できません。'); return decode; }).catch(error => { loading = null; throw error; });
  return loading;
}
const CAMERA_ERRORS = { NotAllowedError: 'カメラが許可されていません。ブラウザーの設定で、このサイトのカメラを許可してください。', NotFoundError: 'カメラが見つかりません。', NotReadableError: 'カメラをほかのアプリが使っています。閉じてからやり直してください。' };

/**
 * video に映しながら QR を探す。accept(text) が true を返したら読み取り終わり。
 * 戻り値の stop() でカメラを止める（つなぐ知らせを送るまでは止めない：端末のアドレスを相手に伝えるため）。
 */
export async function openReader(video, accept, { side = 800, interval = 120 } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('このブラウザーではカメラを使えません。');
  let stream = null, stopped = false, found = false, timer;
  const stop = () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach(track => track.stop()); if (video.srcObject === stream) video.srcObject = null; };
  try {
    const [decode, media] = await Promise.all([loadDecoder(), navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } } }).then(value => { stream = value; if (stopped) stop(); return value; })]);
    if (stopped) { stop(); return { stop }; }
    video.setAttribute('playsinline', ''); video.muted = true; video.srcObject = media; await video.play();
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d', { willReadFrequently: true });
    const look = () => {
      if (stopped || found) return;
      if (video.videoWidth) {
        const ratio = Math.min(1, side / Math.max(video.videoWidth, video.videoHeight)), w = canvas.width = Math.round(video.videoWidth * ratio), h = canvas.height = Math.round(video.videoHeight * ratio);
        context.drawImage(video, 0, 0, w, h); const hit = decode(context.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
        if (hit?.data && accept(hit.data)) { found = true; return; }
      }
      timer = setTimeout(look, interval);
    };
    look();
  } catch (error) { stop(); throw new Error(CAMERA_ERRORS[error.name] || error.message || 'カメラを開けませんでした。'); }
  return { stop };
}
