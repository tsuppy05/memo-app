// Sync and image storage for the memo app.
// Notes live in Firestore (users/{uid}/notes), images in users/{uid}/images as base64.
// Firestore keeps its own offline copy, so writes made offline are sent later by itself.
// Images are also kept in IndexedDB on this device, so they show without a connection
// and can be taken before signing in.
import {initializeApp} from 'firebase/app';
import {initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, browserPopupRedirectResolver, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut as fbSignOut} from 'firebase/auth';
import {initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, setDoc, deleteDoc, getDoc, onSnapshot} from 'firebase/firestore';

/* ---------- images on this device ---------- */
const idb = (() => {
  let p = null;
  const open = () => p ??= new Promise((res, rej) => {
    const r = indexedDB.open('memo-images', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('img'); r.result.createObjectStore('pending'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const run = async (store, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode), s = t.objectStore(store);
      const q = fn(s);
      t.oncomplete = () => res(q?.result);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    get: (s, k) => run(s, 'readonly', st => st.get(k)),
    put: (s, k, v) => run(s, 'readwrite', st => st.put(v, k)),
    del: (s, k) => run(s, 'readwrite', st => st.delete(k)),
    keys: s => run(s, 'readonly', st => st.getAllKeys()),
  };
})();

const toB64 = blob => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1]);
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});
const fromB64 = (b64, type) => {
  const bin = atob(b64), a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return new Blob([a], {type: type || 'image/webp'});
};
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const okId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(id);

/* ---------- firebase ---------- */
const cfg = window.FIREBASE_CONFIG;
let auth = null, fs = null, user = null;
const authCbs = [];
if (cfg && cfg.apiKey) {
  try {
    const app = initializeApp(cfg);
    auth = initializeAuth(app, {persistence: [indexedDBLocalPersistence, browserLocalPersistence], popupRedirectResolver: browserPopupRedirectResolver});
    fs = initializeFirestore(app, {localCache: persistentLocalCache({tabManager: persistentMultipleTabManager()})});
    onAuthStateChanged(auth, u => {
      user = u ? {uid: u.uid, email: u.email || '', name: u.displayName || '', photo: u.photoURL || ''} : null;
      authCbs.forEach(f => f(user));
      if (user) uploadPending().catch(() => {});
    });
    // after a sign-in that left the page, report a failure to the page
    getRedirectResult(auth).catch(e => setTimeout(() => window.dispatchEvent(new CustomEvent('memo-auth-error', {detail: e?.code || String(e)})), 500));
  } catch (e) { console.error(e); auth = fs = null; }
}

async function uploadPending() {
  if (!user || !fs) return;
  for (const id of await idb.keys('pending')) {
    const blob = await idb.get('img', id);
    if (blob) await putRemote(id, blob);
    await idb.del('pending', id);
  }
}
async function putRemote(id, blob) {
  const data = await toB64(blob);
  // Firestore documents hold at most 1 MiB
  if (data.length > 1000000) throw new Error('画像が大きすぎます');
  await setDoc(doc(fs, 'users', user.uid, 'images', id), {data, type: blob.type || 'image/webp', created: Date.now()});
}

const urls = new Map();
const loading = new Map();

window.memoBackend = {
  configured: !!auth,
  get user() { return user; },
  onAuth(f) { authCbs.push(f); if (!auth) f(null); },
  // popup first; redirect when asked for or when a popup cannot be used here
  async signIn(redirect) {
    const p = new GoogleAuthProvider();
    p.setCustomParameters({prompt: 'select_account'});
    if (redirect) return signInWithRedirect(auth, p);
    try { await signInWithPopup(auth, p); }
    catch (e) {
      if (e?.code === 'auth/popup-blocked' || e?.code === 'auth/operation-not-supported-in-this-environment') return signInWithRedirect(auth, p);
      throw e;
    }
  },
  signOut() { return fbSignOut(auth); },
  // the small interface the page already uses: doc(id).set/delete and onSnapshot
  collection() {
    const c = collection(fs, 'users', user.uid, 'notes');
    return {
      doc: id => ({
        // the write is kept on this device at once and sent when online: don't wait for the server
        set: async d => { setDoc(doc(c, id), d).catch(e => console.error('save', id, e)); },
        delete: async () => { deleteDoc(doc(c, id)).catch(e => console.error('delete', id, e)); },
      }),
      onSnapshot: (f, err) => onSnapshot(c, {includeMetadataChanges: true}, s => f({
        metadata: {fromCache: s.metadata.fromCache, hasPendingWrites: s.metadata.hasPendingWrites},
        docs: s.docs.map(d => ({data: () => d.data()})),
      }), err),
    };
  },
  images: {
    async put(blob, wantId) {
      const id = okId(wantId) ? wantId : newId();
      await idb.put('img', id, blob);
      if (user && fs) {
        try { await putRemote(id, blob); }
        catch (e) { if (e?.message === '画像が大きすぎます') { await idb.del('img', id); throw e; } await idb.put('pending', id, 1); }
      } else await idb.put('pending', id, 1);
      return id;
    },
    cached: id => urls.get(id),
    url(id) {
      if (urls.has(id)) return Promise.resolve(urls.get(id));
      if (loading.has(id)) return loading.get(id);
      const p = (async () => {
        let blob = await idb.get('img', id).catch(() => null);
        if (!blob && user && fs && okId(id)) {
          const s = await getDoc(doc(fs, 'users', user.uid, 'images', id));
          if (s.exists()) { const d = s.data(); blob = fromB64(d.data, d.type); idb.put('img', id, blob).catch(() => {}); }
        }
        if (!blob) return null;
        const u = URL.createObjectURL(blob);
        urls.set(id, u);
        return u;
      })().finally(() => loading.delete(id));
      loading.set(id, p);
      return p;
    },
    async blob(id) { await this.url(id); return idb.get('img', id); },
    async remove(id) {
      await idb.del('img', id).catch(() => {});
      await idb.del('pending', id).catch(() => {});
      if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); }
      if (user && fs && okId(id)) deleteDoc(doc(fs, 'users', user.uid, 'images', id)).catch(() => {});
    },
  },
};
window.dispatchEvent(new Event('memo-backend'));
