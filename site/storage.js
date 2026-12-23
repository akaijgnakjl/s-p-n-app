import { LIMITS } from './definitions.js';

const DATABASE_NAME = 'field-photo-handoff';
// 版3：待機中の工事（standby＝一覧用の情報、standbyData＝工事と下書き）。原本は originals のまま動かさない。
// 古い版の画面は待機中の原本を知らないため、版を上げて同時に開けないようにする。
const DATABASE_VERSION = 3;
/** 待機に入れておける工事の数（開いている工事は含めない）。 */
export const STANDBY_LIMIT = 10;
const CURRENT = 'current';
const SESSION_CURRENT = 'session-current';
const UNINITIALIZED = Symbol('uninitialized revision');
const revisionOf = metadata => metadata?.revision ?? metadata?.savedAt ?? null;
const ALL_STORES = ['metadata', 'originals', 'viewState', 'drafts', 'standby', 'standbyData'];
const SESSION_STORES = ['metadata', 'viewState', 'drafts'];
export const SESSION_MAX_BYTES = 2 * 1024 * 1024;
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const plainObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)));
const aborted = () => new DOMException('端末内の一時保存を取り消しました。', 'AbortError');
const abortIfNeeded = signal => { if (signal?.aborted) throw aborted(); };

function conflict(message = '別のタブで更新されました。作業ZIPを保存してから再読み込みしてください。') {
  const error = new Error(message); error.name = 'StorageConflictError'; return error;
}
function sessionToken(marker) {
  if (marker === undefined || marker === null) return null;
  // Invalid auxiliary records can be replaced after a successful load without
  // silently authorizing a write over a different tab's newer valid session.
  try { return JSON.stringify(marker); } catch { return 'invalid-session-marker'; }
}
function sessionSnapshot(session) {
  if (!plainObject(session) || Object.keys(session).some(key => !['view', 'drafts'].includes(key)) || !Object.hasOwn(session, 'view') || !Object.hasOwn(session, 'drafts') || ![session.view, session.drafts].every(value => value === null || plainObject(value))) {
    throw new Error('画面状態と下書きの保存形式が正しくありません。');
  }
  let nodes = 0;
  const ancestors = new Set();
  function check(value, depth) {
    if (++nodes > 100000 || depth > 64) throw new Error('画面状態と下書きが複雑すぎて保存できません。');
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return;
    if (typeof value !== 'object' || !Array.isArray(value) && !plainObject(value) || ancestors.has(value)) throw new Error('画面状態と下書きにはJSONで保存できる値を指定してください。');
    if (Array.isArray(value) && (Object.keys(value).length !== value.length || Object.keys(value).some(key => !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length))) throw new Error('画面状態と下書きの形式が正しくありません。');
    ancestors.add(value);
    for (const key of Reflect.ownKeys(value)) {
      if (Array.isArray(value) && key === 'length') continue;
      const property = Object.getOwnPropertyDescriptor(value, key);
      if (typeof key !== 'string' || !property.enumerable || !Object.hasOwn(property, 'value')) throw new Error('画面状態と下書きの形式が正しくありません。');
      check(property.value, depth + 1);
    }
    ancestors.delete(value);
  }
  check(session, 0);
  const json = JSON.stringify(session);
  if (new TextEncoder().encode(json).length > SESSION_MAX_BYTES) throw new Error('画面状態と下書きの合計は2MiB以内にしてください。');
  return JSON.parse(json);
}

function restoredSession(metadata, marker, view, drafts, readError) {
  if (readError) return { session: null, sessionIssue: `画面状態と下書きを読み込めませんでした。${readError}` };
  if (marker === undefined && view === undefined && drafts === undefined) return { session: null, sessionIssue: null };
  try {
    const projectId = metadata.project.id, businessRevision = revisionOf(metadata);
    if (!plainObject(marker) || marker.projectId !== projectId || marker.businessRevision !== businessRevision || !validId(marker.revision) || typeof marker.hasSession !== 'boolean' || typeof marker.savedAt !== 'string' || !Number.isFinite(Date.parse(marker.savedAt))) throw new Error('工事と画面状態の版が一致しません。');
    if (!marker.hasSession) {
      if (view !== undefined || drafts !== undefined) throw new Error('削除済みの下書きが残っています。');
      return { session: null, sessionIssue: null };
    }
    for (const row of [view, drafts]) if (!plainObject(row) || row.projectId !== projectId || row.businessRevision !== businessRevision || row.sessionRevision !== marker.revision || !Object.hasOwn(row, 'value')) throw new Error('画面状態と下書きが工事と一致しません。');
    return { session: sessionSnapshot({ view: view.value, drafts: drafts.value }), sessionIssue: null };
  } catch (error) {
    return { session: null, sessionIssue: `画面状態と下書きに不整合があるため復元しませんでした。${error.message}` };
  }
}

function databaseError(error) {
  if (error?.name === 'AbortError') return error;
  if (error?.name === 'QuotaExceededError') return new Error('端末の空き容量が足りません。作業ZIPを保存し、空きを増やしてください。');
  return error instanceof Error ? error : new Error('端末に保存できませんでした。作業ZIPを保存してからやり直してください。');
}

/** 待機中の一覧に出す情報。写真そのものは読まない。 */
function standbyRow(metadata, session) {
  const project = metadata.project, view = session?.view, drafts = session?.drafts;
  const slots = (project.targets ?? []).flatMap(target => (target.records ?? []).flatMap(record => record.slots ?? []));
  const count = value => Array.isArray(value) ? value.length : 0;
  return {
    id: project.id, name: project.name, trial: project.trial === true, workDate: project.workDate?.value ?? '',
    routes: (project.groups ?? []).filter(group => group.kind === '路線').map(group => group.name),
    targets: (project.targets ?? []).length, photos: project.photos.length, bytes: project.photos.reduce((sum, photo) => sum + photo.size, 0),
    slots: slots.filter(slot => slot.status !== 'unnecessary').length, taken: slots.filter(slot => slot.status === 'taken').length,
    zipDirty: view?.zipDirty !== false, lastExportAt: typeof view?.lastExportAt === 'string' ? view.lastExportAt : null,
    drafts: count(drafts?.names) + count(drafts?.reports) + count(drafts?.boards) + (drafts?.pendingPaste ? 1 : 0),
    updatedAt: project.updatedAt ?? null, parkedAt: new Date().toISOString(), photoIds: project.photos.map(photo => photo.id),
  };
}
const publicRow = ({ photoIds, ...row }) => row;

function snapshot(project, originals) {
  if (!project || typeof project !== 'object' || !Array.isArray(project.photos) || !(originals instanceof Map)) {
    throw new Error('保存する工事データと写真の形式が正しくありません。');
  }
  if (project.photos.length > LIMITS.photos) throw new Error(`保存する原本は履歴を含め${LIMITS.photos}枚以内にしてください。`);
  const copy = typeof structuredClone === 'function' ? structuredClone(project) : JSON.parse(JSON.stringify(project));
  if (!validId(copy.id)) throw new Error('保存する工事のデータが正しくありません。');
  const files = new Map(originals);
  const ids = new Set();
  let bytes = 0;
  for (const photo of copy.photos) {
    if (!photo || !validId(photo.id) || ids.has(photo.id) || !(files.get(photo.id) instanceof Blob)) {
      throw new Error('原本と写真の情報が一致しません。');
    }
    const blob = files.get(photo.id);
    if (!Number.isSafeInteger(photo.size) || photo.size < 1 || photo.size > LIMITS.imageBytes || photo.size !== blob.size || photo.type !== blob.type) throw new Error('原本の容量・形式が一致しないか、1枚の上限を超えています。');
    bytes += photo.size;
    if (bytes > LIMITS.totalBytes) throw new Error(`保存する原本の合計は${LIMITS.totalBytes.toLocaleString('ja-JP')}bytes以内にしてください。`);
    ids.add(photo.id);
  }
  if (ids.size !== files.size) throw new Error('原本と写真の情報の数が一致しません。');
  for (const [id, blob] of files) {
    if (typeof id !== 'string' || !(blob instanceof Blob) || blob.size < 1) throw new Error('保存する写真の原本が正しくありません。');
  }
  return { project: copy, originals: files };
}

/** One active work package and up to STANDBY_LIMIT parked ones; originals are immutable and stored separately from editable metadata. */
export async function openStorage() {
  if (!globalThis.indexedDB) throw new Error('このブラウザーでは端末に保存できません。');
  const db = await new Promise((resolve, reject) => {
    let request;
    try { request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION); }
    catch (error) { reject(databaseError(error)); return; }
    let settled = false;
    request.onupgradeneeded = () => {
      const result = request.result;
      if (!result.objectStoreNames.contains('metadata')) result.createObjectStore('metadata');
      if (!result.objectStoreNames.contains('originals')) result.createObjectStore('originals');
      if (!result.objectStoreNames.contains('viewState')) result.createObjectStore('viewState');
      if (!result.objectStoreNames.contains('drafts')) result.createObjectStore('drafts');
      if (!result.objectStoreNames.contains('standby')) result.createObjectStore('standby');
      if (!result.objectStoreNames.contains('standbyData')) result.createObjectStore('standbyData');
    };
    request.onsuccess = () => {
      if (settled) { request.result.close(); return; }
      settled = true;
      resolve(request.result);
    };
    request.onerror = () => { if (!settled) { settled = true; reject(databaseError(request.error)); } };
    request.onblocked = () => {
      if (!settled) {
        settled = true;
        reject(new Error('別のタブで使用中です。他のタブを閉じて再読み込みしてください。'));
      }
    };
  });
  let available = true;
  let tail = Promise.resolve();
  let expectedRevision = UNINITIALIZED;
  let expectedSessionRevision = UNINITIALIZED;
  db.onversionchange = () => { available = false; db.close(); };
  db.onclose = () => { available = false; };

  // Queue our own operations, but recover the queue after a failed transaction.
  function enqueue(operation, { signal } = {}) {
    const result = tail.then(() => {
      abortIfNeeded(signal);
      if (!available) throw new Error('端末への保存が中断されました。作業ZIPを保存して再読み込みしてください。');
      return operation();
    });
    // A fulfilled load() contains every Blob reference. The serialization tail
    // must retain only completion, not that potentially 1GB result snapshot.
    tail = result.then(() => undefined, () => undefined);
    return result;
  }

  function transaction(mode, work, stores = ALL_STORES, { signal } = {}) {
    return new Promise((resolve, reject) => {
      let tx;
      try { abortIfNeeded(signal); tx = db.transaction(stores, mode); }
      catch (error) { reject(databaseError(error)); return; }
      let value;
      let workError;
      const detach = () => signal?.removeEventListener('abort', onSignalAbort);
      const onSignalAbort = () => {
        workError = aborted();
        // If commit already won, oncomplete reports success; do not claim that
        // a committed write was canceled merely because abort() is now too late.
        try { tx.abort(); } catch { /* A completed transaction cannot be aborted. */ }
      };
      signal?.addEventListener('abort', onSignalAbort, { once: true });
      tx.oncomplete = () => { detach(); resolve(value); };
      tx.onabort = () => { detach(); reject(databaseError(workError || tx.error)); };
      tx.onerror = () => { /* The abort event reports the final transaction error. */ };
      try {
        work(tx, result => { value = result; }, error => {
          workError = error;
          try { tx.abort(); } catch { reject(databaseError(error)); }
        });
      } catch (error) {
        workError = error;
        try { tx.abort(); } catch { reject(databaseError(error)); }
      }
    });
  }

  function checkRevision(metadata) {
    if (expectedRevision !== UNINITIALIZED && expectedRevision !== revisionOf(metadata)) {
      throw conflict();
    }
  }
  function checkSessionRevision(marker) {
    if (expectedSessionRevision !== UNINITIALIZED && expectedSessionRevision !== sessionToken(marker)) throw conflict('別のタブで下書きが更新されました。編集内容を控えてから再読み込みしてください。');
  }
  function writeSession(tx, projectId, businessRevision, session, { clear = false } = {}) {
    const marker = { projectId, businessRevision, revision: crypto.randomUUID(), savedAt: new Date().toISOString(), hasSession: session !== null };
    const viewStore = tx.objectStore('viewState'), draftStore = tx.objectStore('drafts');
    if (clear || session === null) { viewStore.clear(); draftStore.clear(); }
    if (session !== null) {
      const reference = { projectId, businessRevision, sessionRevision: marker.revision };
      viewStore.put({ ...reference, value: session.view }, projectId);
      draftStore.put({ ...reference, value: session.drafts }, projectId);
    }
    tx.objectStore('metadata').put(marker, SESSION_CURRENT);
    return sessionToken(marker);
  }

  const photoIdsOf = metadata => (Array.isArray(metadata?.project?.photos) ? metadata.project.photos : []).map(photo => photo.id);
  /** 同じ transaction の中で、いくつかの読み取りがそろってから続ける。 */
  function readAll(requests, done, fail) {
    let left = requests.length;
    for (const request of requests) request.onsuccess = () => { if (--left) return; try { done(requests.map(item => item.result)); } catch (error) { fail(error); } };
  }
  function readStandbyRows(tx, done, fail) {
    const rows = new Map(), cursor = tx.objectStore('standby').openCursor();
    cursor.onsuccess = () => {
      const item = cursor.result;
      if (item) { rows.set(item.key, item.value); item.continue(); return; }
      try { done(rows); } catch (error) { fail(error); }
    };
  }
  /** 開いている工事を待機へ。原本は originals に置いたまま、持ち主の記録だけを移す。 */
  function putStandby(tx, metadata, session) {
    const id = metadata.project.id;
    tx.objectStore('standby').put(standbyRow(metadata, session), id);
    tx.objectStore('standbyData').put({ project: metadata.project, bundleId: metadata.bundleId ?? null, savedAt: metadata.savedAt ?? new Date().toISOString(), session }, id);
  }
  function checkStandbyRoom(rows, adding) {
    if (rows.size + adding > STANDBY_LIMIT) throw new Error(`待機に入れておける工事は${STANDBY_LIMIT}件までです。待機中の工事を開いて作業を終了するか、「消す」で減らしてください。`);
  }

  function saveSnapshot(data, replace, bundleId, session, options) {
    return transaction('readwrite', (tx, setResult, fail) => {
      const metadata = tx.objectStore('metadata');
      const files = tx.objectStore('originals');
      const write = previous => {
        const revision = crypto.randomUUID();
        metadata.put({ project: data.project, bundleId: replace ? bundleId : (previous?.bundleId ?? null), savedAt: new Date().toISOString(), revision }, CURRENT);
        const sessionRevision = writeSession(tx, data.project.id, revision, session, { clear: true });
        setResult({ revision, sessionRevision });
      };
      readAll([metadata.get(CURRENT), metadata.get(SESSION_CURRENT)], ([previous, oldSession]) => {
        // The read and comparison share the write transaction. Do not clear or
        // schedule any mutation until this instance's loaded snapshot is current.
        checkRevision(previous);
        checkSessionRevision(oldSession);
        if (replace) {
          readStandbyRows(tx, rows => {
            const id = data.project.id, sameOpen = previous?.project?.id === id;
            const park = Boolean(options.park) && Boolean(previous) && !sameOpen, keep = new Map();
            // 同じ工事が待機中にあれば、その分は今から開く方に置き換わる。
            const others = new Map([...rows].filter(([key]) => key !== id));
            if (park) checkStandbyRoom(others, 1);
            for (const row of others.values()) for (const photoId of row.photoIds) keep.set(photoId, row.name);
            if (park) for (const photoId of photoIdsOf(previous)) keep.set(photoId, previous.project.name);
            const clash = [...data.originals.keys()].find(photoId => keep.has(photoId));
            if (clash) throw new Error(`待機に入れた工事「${keep.get(clash)}」と同じ写真が入っています。そちらを開いて作業を終了してから、もう一度開いてください。`);
            if (rows.has(id)) { tx.objectStore('standby').delete(id); tx.objectStore('standbyData').delete(id); }
            if (park) putStandby(tx, previous, options.park.session ?? null);
            const keys = files.getAllKeys();
            keys.onsuccess = () => {
              try {
                for (const key of keys.result) if (!keep.has(key) && !data.originals.has(key)) files.delete(key);
                for (const [photoId, blob] of data.originals) files.put(blob, photoId);
              } catch (error) { fail(error); }
            };
            write(previous);
          }, fail);
          return;
        }
        // ほかの工事の上に書かない（切り替えの途中で古い画面が保存しようとした時など）。
        if (previous && previous.project?.id !== data.project.id) throw conflict('開いている工事が変わりました。再読み込みしてください。');
        const keys = files.getAllKeys();
        keys.onsuccess = () => {
          try {
            const existing = new Set(keys.result);
            // 待機中の工事の原本もここにあるため、消すのは「この工事にあって、なくなった写真」だけ。
            for (const photoId of photoIdsOf(previous)) if (!data.originals.has(photoId)) files.delete(photoId);
            // Editing a board or assignment never rewrites unchanged original blobs.
            // Only an explicit resize (options.rewrite) replaces a stored photo, in this same transaction.
            for (const [id, blob] of data.originals) if (!existing.has(id) || options.rewrite?.has(id)) files.put(blob, id);
          } catch (error) { fail(error); }
        };
        write(previous);
      }, fail);
    }, ALL_STORES, options).then(({ revision, sessionRevision }) => { expectedRevision = revision; expectedSessionRevision = sessionRevision; });
  }

  /** 開いている工事を待機に入れ、nextId の工事を開いた状態にする。nextId が null なら待機に入れるだけ。写真は動かさない。 */
  function exchange(nextId, session, options) {
    return transaction('readwrite', (tx, setResult, fail) => {
      const metadata = tx.objectStore('metadata');
      readAll([metadata.get(CURRENT), metadata.get(SESSION_CURRENT)], ([previous, oldSession]) => {
        if (expectedRevision === UNINITIALIZED) throw conflict('保存済みの作業を読み込んでから切り替えてください。');
        checkRevision(previous); checkSessionRevision(oldSession);
        const go = next => readStandbyRows(tx, rows => {
          if (nextId !== null && (!next || !rows.has(nextId))) throw new Error('待機中の工事が見つかりません。別のタブで開いたか消した可能性があります。');
          if (previous) checkStandbyRoom(rows, nextId === null ? 1 : 0);
          if (nextId !== null) { tx.objectStore('standby').delete(nextId); tx.objectStore('standbyData').delete(nextId); }
          if (previous) putStandby(tx, previous, session);
          if (nextId === null) {
            metadata.delete(CURRENT); metadata.delete(SESSION_CURRENT); tx.objectStore('viewState').clear(); tx.objectStore('drafts').clear();
            setResult({ revision: null, sessionRevision: null }); return;
          }
          const revision = crypto.randomUUID();
          metadata.put({ project: next.project, bundleId: next.bundleId ?? null, savedAt: next.savedAt ?? new Date().toISOString(), revision }, CURRENT);
          setResult({ revision, sessionRevision: writeSession(tx, nextId, revision, next.session ?? null, { clear: true }) });
        }, fail);
        if (nextId === null) go(null);
        else readAll([tx.objectStore('standbyData').get(nextId)], ([next]) => go(next), fail);
      }, fail);
    }, ALL_STORES, options).then(({ revision, sessionRevision }) => { expectedRevision = revision; expectedSessionRevision = sessionRevision; });
  }

  return {
    get available() { return available; },
    load(options = {}) {
      return enqueue(() => transaction('readonly', (tx, setResult, fail) => {
        const originals = new Map();
        let metadata, keys, rows;
        let filesDone = false;
        let metadataDone = false;
        let marker, markerDone = false, view, drafts, viewDone = false, draftsDone = false, sessionReadError = '';
        const auxiliary = (request, assign) => {
          request.onsuccess = () => { assign(request.result); finish(); };
          request.onerror = event => {
            event.preventDefault(); event.stopPropagation();
            sessionReadError = request.error?.message || '原因不明のエラーです。';
            assign(undefined); finish();
          };
        };
        const readAuxiliary = (store, key, assign) => {
          try { auxiliary(tx.objectStore(store).get(key), assign); }
          catch (error) { sessionReadError = error.message; assign(undefined); finish(); }
        };
        readAuxiliary('metadata', SESSION_CURRENT, value => { marker = value; markerDone = true; });
        const request = tx.objectStore('metadata').get(CURRENT);
        request.onsuccess = () => {
          metadata = request.result; metadataDone = true;
          if (validId(metadata?.project?.id)) {
            readAuxiliary('viewState', metadata.project.id, value => { view = value; viewDone = true; });
            readAuxiliary('drafts', metadata.project.id, value => { drafts = value; draftsDone = true; });
          } else { viewDone = draftsDone = true; }
          readFiles(); finish();
        };
        const keyRequest = tx.objectStore('originals').getAllKeys();
        keyRequest.onsuccess = () => { keys = keyRequest.result; readFiles(); };
        readStandbyRows(tx, value => { rows = value; readFiles(); }, fail);
        // 待機中の工事の原本は読まない。どの工事のものでもない原本があれば、今までどおり不一致として止める。
        function readFiles() {
          if (!metadataDone || !keys || !rows) return;
          const parked = new Set([...rows.values()].flatMap(row => row.photoIds)), wanted = keys.filter(key => !parked.has(key));
          let left = wanted.length;
          if (!left) { filesDone = true; finish(); return; }
          for (const key of wanted) {
            const file = tx.objectStore('originals').get(key);
            file.onsuccess = () => { originals.set(key, file.result); if (!--left) { filesDone = true; finish(); } };
          }
        }
        function finish() {
          if (!filesDone || !metadataDone || !markerDone || !viewDone || !draftsDone) return;
          if (!metadata) {
            if (originals.size) fail(new Error('端末内の写真に対応する工事データがありません。作業ZIPを読み込んでください。'));
            else setResult({ data: null, revision: null, sessionRevision: sessionToken(marker) });
            return;
          }
          try {
            const data = snapshot(metadata.project, originals);
            const session = restoredSession(metadata, marker, view, drafts, sessionReadError);
            setResult({ data: { ...data, bundleId: metadata.bundleId ?? null, ...session }, revision: revisionOf(metadata), sessionRevision: sessionToken(marker) });
          } catch (error) { fail(error); }
        }
      }, ALL_STORES, options).then(result => {
        // A failed read/validation must never authorize overwriting a newer tab.
        expectedRevision = result.revision;
        expectedSessionRevision = result.sessionRevision;
        return result.data;
      }), options);
    },
    /** 待機中の工事の一覧（写真は読まない）。待機に入れた順の新しいものから。 */
    listStandby(options = {}) {
      return enqueue(() => transaction('readonly', (tx, setResult, fail) => {
        readStandbyRows(tx, rows => setResult([...rows.values()].map(publicRow).sort((a, b) => String(b.parkedAt).localeCompare(String(a.parkedAt)))), fail);
      }, ['standby'], options), options);
    },
    /** 待機中の工事の中身。切り替える前の確認と、作業ZIPの保存に使う。 */
    readStandby(id, options = {}) {
      if (!validId(id)) return Promise.reject(new Error('待機中の工事の指定が正しくありません。'));
      return enqueue(() => transaction('readonly', (tx, setResult, fail) => {
        const originals = new Map();
        readAll([tx.objectStore('standbyData').get(id)], ([row]) => {
          if (!row) throw new Error('待機中の工事が見つかりません。別のタブで開いたか消した可能性があります。');
          const finish = () => { const session = plainObject(row.session) ? sessionSnapshot(row.session) : null; setResult({ ...snapshot(row.project, originals), bundleId: row.bundleId ?? null, session, sessionIssue: null }); };
          const ids = photoIdsOf(row); if (!ids.length) { finish(); return; }
          const requests = ids.map(photoId => { const request = tx.objectStore('originals').get(photoId); return request; });
          readAll(requests, values => { values.forEach((value, index) => originals.set(ids[index], value)); finish(); }, fail);
        }, fail);
      }, ['standbyData', 'originals'], options), options);
    },
    /** 開いている工事（session は今の画面と下書き）を待機に入れ、待機中の工事 id を開いた状態にする。 */
    switchTo(id, session = null, options = {}) {
      let data;
      try { if (!validId(id)) throw new Error('待機中の工事の指定が正しくありません。'); data = session === null ? null : sessionSnapshot(session); } catch (error) { return Promise.reject(error); }
      return enqueue(() => exchange(id, data, options), options);
    },
    /** 開いている工事を待機に入れて、何も開いていない状態にする。 */
    park(session = null, options = {}) {
      let data;
      try { data = session === null ? null : sessionSnapshot(session); } catch (error) { return Promise.reject(error); }
      return enqueue(() => exchange(null, data, options), options);
    },
    /** 受け取った工事・開いた作業ZIPを、開いている工事はそのままで待機中に入れる。同じ工事が待機中にある時は replace: true の時だけ置き換える。 */
    addStandby(project, originals, bundleId = null, session = null, options = {}) {
      let data, sessionData;
      try { abortIfNeeded(options.signal); data = snapshot(project, originals); sessionData = session === null ? null : sessionSnapshot(session); } catch (error) { return Promise.reject(error); }
      return enqueue(() => transaction('readwrite', (tx, setResult, fail) => {
        const files = tx.objectStore('originals'), id = data.project.id;
        readAll([tx.objectStore('metadata').get(CURRENT)], ([current]) => {
          if (current?.project?.id === id) throw new Error('同じ工事を開いています。待機中には入れられません。');
          readStandbyRows(tx, rows => {
            const same = rows.get(id);
            if (same && !options.replace) throw new Error(`同じ工事「${same.name}」が待機中にあります。`);
            checkStandbyRoom(rows, same ? 0 : 1);
            const keep = new Map(photoIdsOf(current).map(photoId => [photoId, current.project.name]));
            for (const row of rows.values()) if (row.id !== id) for (const photoId of row.photoIds) keep.set(photoId, row.name);
            const clash = [...data.originals.keys()].find(photoId => keep.has(photoId));
            if (clash) throw new Error(`工事「${keep.get(clash)}」と同じ写真が入っています。そちらの作業を終了してから、もう一度入れてください。`);
            for (const photoId of same?.photoIds ?? []) if (!data.originals.has(photoId)) files.delete(photoId);
            for (const [photoId, blob] of data.originals) files.put(blob, photoId);
            putStandby(tx, { project: data.project, bundleId }, sessionData); setResult(null);
          }, fail);
        }, fail);
      }, ['metadata', 'originals', 'standby', 'standbyData'], options), options).finally(() => data.originals.clear());
    },
    /** 待機中の工事の作業ZIPを保存した印を付ける。 */
    markStandbyExported(id, lastExportAt, options = {}) {
      return enqueue(() => transaction('readwrite', (tx, setResult, fail) => {
        readAll([tx.objectStore('standby').get(id), tx.objectStore('standbyData').get(id)], ([row, data]) => {
          if (!row || !data) throw new Error('待機中の工事が見つかりません。');
          if (plainObject(data.session?.view)) { data.session.view.zipDirty = row.drafts > 0; data.session.view.lastExportAt = lastExportAt; tx.objectStore('standbyData').put(data, id); }
          tx.objectStore('standby').put({ ...row, zipDirty: row.drafts > 0, lastExportAt }, id); setResult(null);
        }, fail);
      }, ['standby', 'standbyData'], options), options);
    },
    /** 待機中の工事を1件、原本ごと消す。 */
    removeStandby(id, options = {}) {
      return enqueue(() => transaction('readwrite', (tx, setResult, fail) => {
        readAll([tx.objectStore('standby').get(id)], ([row]) => {
          if (!row) throw new Error('待機中の工事が見つかりません。別のタブで開いたか消した可能性があります。');
          for (const photoId of row.photoIds) tx.objectStore('originals').delete(photoId);
          tx.objectStore('standby').delete(id); tx.objectStore('standbyData').delete(id); setResult(null);
        }, fail);
      }, ['standby', 'standbyData', 'originals'], options), options);
    },
    save(project, originals, session, options = {}) {
      let data, sessionData;
      try { abortIfNeeded(options.signal); data = snapshot(project, originals); sessionData = session === undefined || session === null ? null : sessionSnapshot(session); } catch (error) { return Promise.reject(error); }
      return enqueue(() => saveSnapshot(data, false, null, sessionData, options), options).finally(() => data.originals.clear());
    },
    replace(project, originals, bundleId = null, session, options = {}) {
      let data, sessionData;
      try {
        abortIfNeeded(options.signal);
        data = snapshot(project, originals);
        sessionData = session === undefined || session === null ? null : sessionSnapshot(session);
        if (bundleId !== null && (typeof bundleId !== 'string' || !bundleId)) throw new Error('作業ZIPの情報が正しくありません。');
      } catch (error) { return Promise.reject(error); }
      return enqueue(() => saveSnapshot(data, true, bundleId, sessionData, options), options).finally(() => data.originals.clear());
    },
    saveSession(projectId, session, options = {}) {
      let data;
      try {
        abortIfNeeded(options.signal);
        if (!validId(projectId)) throw new Error('画面状態を保存する工事のIDが不正です。');
        data = sessionSnapshot(session);
      } catch (error) { return Promise.reject(error); }
      return enqueue(() => transaction('readwrite', (tx, setResult, fail) => {
        const metadata = tx.objectStore('metadata'), current = metadata.get(CURRENT), previousSession = metadata.get(SESSION_CURRENT);
        let projectDone = false, sessionDone = false;
        current.onsuccess = () => { projectDone = true; finish(); };
        previousSession.onsuccess = () => { sessionDone = true; finish(); };
        function finish() {
          if (!projectDone || !sessionDone) return;
          try {
            if (!current.result || current.result.project?.id !== projectId) throw conflict('開いている工事が変わりました。再読み込みしてください。');
            if (expectedRevision === UNINITIALIZED || expectedSessionRevision === UNINITIALIZED) throw conflict('保存済みの作業を読み込んでから画面状態を保存してください。');
            checkRevision(current.result); checkSessionRevision(previousSession.result);
            setResult(writeSession(tx, projectId, revisionOf(current.result), data));
          } catch (error) { fail(error); }
        }
      }, SESSION_STORES, options).then(revision => { expectedSessionRevision = revision; }), options);
    },
    /** 開いている工事だけを消す。待機中の工事と原本は残す。 */
    clear(options = {}) {
      return enqueue(() => transaction('readwrite', (tx, setResult, fail) => {
        const metadata = tx.objectStore('metadata'), files = tx.objectStore('originals');
        readAll([metadata.get(CURRENT), metadata.get(SESSION_CURRENT)], ([current, currentSession]) => {
          checkRevision(current);
          checkSessionRevision(currentSession);
          for (const photoId of photoIdsOf(current)) files.delete(photoId);
          metadata.clear();
          tx.objectStore('viewState').clear(); tx.objectStore('drafts').clear();
          setResult(null);
        }, fail);
      }, ALL_STORES, options).then(revision => { expectedRevision = revision; expectedSessionRevision = null; }), options);
    },
  };
}
