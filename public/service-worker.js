const CACHE_NAME = "stairway-city-adventure-missions-20261207-v12";
const SHELL = [
  "./",
  "./manifest.webmanifest",
  "./icons/app-icon-192.png",
  "./icons/app-icon-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith("stairway-city-") && key !== CACHE_NAME)
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) caches.open(CACHE_NAME).then((cache) => cache.put("./", response.clone()));
      return response;
    }).catch(() => caches.match("./")));
    return;
  }

  if (url.pathname.endsWith("/game-load-manifest.json")) {
    event.respondWith(fetch(new Request(request, { cache: "no-store" })).then((response) => {
      if (response.ok) caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone()));
      return response;
    }).catch(() => caches.match(request)));
    return;
  }

  // Stable public scripts and styles must refresh after a deployment. Vite's
  // fingerprinted /assets files remain cache-first because their names change
  // whenever their contents change.
  const isStableCodeAsset = (request.destination === "script" || request.destination === "style")
    && !/\/assets\//i.test(url.pathname);
  if (isStableCodeAsset) {
    event.respondWith(fetch(new Request(request, { cache: "no-cache" })).then((response) => {
      if (response.ok) caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone()));
      return response;
    }).catch(() => caches.match(request)));
    return;
  }

  event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
    if (response.ok) caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone()));
    return response;
  })));
});
