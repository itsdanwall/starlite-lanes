const build = 'b96933f3773495e3', assets = ["index.html","css/style.css","css/study.css","vendor/three.module.min.js","vendor/three.core.min.js","manifest.webmanifest","icon.svg","assets/cover.bin","assets/glove.bin","assets/hand-rig.bin","assets/arm-bones.bin","assets/arm-license.txt","assets/lanes.bin","assets/hand-license.txt","assets/three-license.txt","assets/resin.webp","assets/indirect.bin","assets/maple.webp","assets/oilgrain.webp","assets/kickback.webp","assets/indirect.webp","assets/approach.webp","assets/deck.webp","assets/boulevard-indirect.webp","assets/boulevard-approach.webp","assets/boulevard-deck.webp","assets/melody-indirect.webp","assets/melody-approach.webp","assets/melody-deck.webp","js/lanespec.js","js/rigid.js","js/oil.js","js/balls.js","js/replay.js","js/deck-contacts.js","js/sim.js","js/timing.js","js/scoring.js","js/calls.js","js/coach.js","js/autosave.js","js/league.js","js/match.js","js/stats.js","js/lift.js","js/pad-motion.js","js/release.js","js/study.js","js/hand-motion.js","js/arm-anatomy.js","js/arm-tissue.js","js/approach.js","js/main.js","js/view/venue.js","js/view/alley.js","js/view/panels.js","js/view/audio.js","js/view/replay.js","js/view/hand.js","js/view/study-view.js","js/view/desktop.js","js/view/assets.js","js/view/returns.js","js/view/fixtures.js","js/view/deck-shade.js","js/view/deck-camera.js","js/view/concourse.js","js/view/planar.js","js/view/finish.js","js/view/textures.js","js/view/cover.js","js/view/pit.js","js/view/lighting.js","js/view/merge.js","js/view/sounds.js","js/view/arm.js","js/view/joint-inspector.js","js/view/follow.js","js/view/sleeve.js","js/view/thumb.js","js/view/lens.js","js/view/glove-reflection.js","js/view/grip-light.js","js/view/house-art.js","js/view/anatomy.js","js/view/anatomy-lens.js","js/view/grip-section.js"];
// Keep a complete version together until the last tab using it closes.
const prefix = "starlite:" + self.registration.scope;
const key = prefix + build;
self.addEventListener("install", e => e.waitUntil(caches.open(key).then(cache => {
  // Pages can cache the old files for ten minutes at the same URLs.
  // Revalidate each one before putting it in the new offline copy.
  return cache.addAll(assets.map(file => new Request(file, { cache: "no-cache" })));
})));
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
