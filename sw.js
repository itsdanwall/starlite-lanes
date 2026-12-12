const build = 'e0a12b85f094cabf', assets = ["index.html","css/style.css","vendor/three.module.min.js","vendor/three.core.min.js","manifest.webmanifest","icon.svg","js/lanespec.js","js/rigid.js","js/oil.js","js/balls.js","js/replay.js","js/deck-contacts.js","js/sim.js","js/timing.js","js/scoring.js","js/calls.js","js/coach.js","js/autosave.js","js/league.js","js/match.js","js/stats.js","js/release.js","js/approach.js","js/main.js","js/view/venue.js","js/view/alley.js","js/view/panels.js","js/view/audio.js","js/view/replay.js","js/view/hand.js","js/view/deck-camera.js","js/view/concourse.js","js/view/finish.js","js/view/textures.js","js/view/merge.js","js/view/sounds.js","js/view/house-art.js"];
// Keep a complete version together until the last tab using it closes.
const prefix = "starlite:" + self.registration.scope;
const key = prefix + build;
self.addEventListener("install", e => e.waitUntil(caches.open(key).then(cache => cache.addAll(assets))));
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith(prefix) && name !== key) await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || !url.href.startsWith(self.registration.scope)) return;
  const file = url.pathname.slice(new URL(self.registration.scope).pathname.length) || "index.html";
  if (assets.includes(file)) e.respondWith(caches.open(key).then(async cache => (await cache.match(file)) || fetch(e.request)));
});
