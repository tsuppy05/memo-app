// Offline support and the Android share target.
const V = 'memo-v3';
const CORE = ['./', 'index.html', 'backend.js', 'firebase-config.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
const FONTS = 'memo-fonts';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== V && k !== FONTS && k !== 'memo-share').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function share(req) {
  const fd = await req.formData();
  const c = await caches.open('memo-share');
  const files = fd.getAll('images').filter(f => f && typeof f !== 'string' && f.size);
  for (let i = 0; i < files.length; i++) {
    await c.put('share/file/' + i, new Response(files[i], {headers: {'content-type': files[i].type || 'image/jpeg'}}));
  }
  await c.put('share/data', new Response(JSON.stringify({
    title: fd.get('title') || '', text: fd.get('text') || '', url: fd.get('url') || '', files: files.length,
  }), {headers: {'content-type': 'application/json'}}));
  return Response.redirect(new URL('./?share=1', self.registration.scope).href, 303);
}

// this app's own files: the network first, so updates arrive at once; the saved copy when offline
async function own(req) {
  const c = await caches.open(V);
  try {
    // no-cache: always ask the server whether the file changed (GitHub Pages lets browsers keep files 10 minutes)
    const r = await Promise.race([fetch(req, {cache: 'no-cache'}), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]);
    if (r.ok) c.put(req, r.clone());
    return r;
  } catch (e) {
    return (await c.match(req, {ignoreSearch: true})) || (req.mode === 'navigate' ? c.match('./') : Response.error());
  }
}
async function font(req) {
  const c = await caches.open(FONTS);
  const hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type === 'opaque') c.put(req, r.clone());
  return r;
}

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) { e.respondWith(share(req)); return; }
  if (req.method !== 'GET') return;
  if (url.origin === location.origin) { e.respondWith(own(req)); return; }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') e.respondWith(font(req));
});
