/* ARISE // offline app shell. Works from a GitHub Pages subfolder. */
"use strict";

const CACHE = "altar-reader-v45";
const SCOPE = self.registration.scope;
const abs = (path) => new URL(path, SCOPE).href;

const PRECACHE = [
  "./",
  "./index.html",
  "./styles.css?v=45",
  "./assets/night-gate.svg",
  "./manifest.webmanifest",
  "./firebase-config.js?v=43",
  "./assets/fonts.css?v=43",
  "./assets/fonts/Orbitron-500.woff2",
  "./assets/fonts/Inter-latin.woff2",
  "./assets/icons/altar-star-stream.png",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/apple-touch-icon.png",
  "./assets/icons/favicon-32.png",
  "./js/scoring.js?v=43",
  "./js/health-model.js?v=43",
  "./js/data.js?v=43",
  "./js/ui.js?v=43",
  "./js/profile.js?v=43",
  "./js/score-details.js?v=43",
  "./js/lean.js?v=45",
  "./js/training.js?v=45",
  "./js/body.js?v=43",
  "./js/merge.js?v=43",
  "./js/cloud.js?v=44",
  "./js/app.js?v=43"
].map(abs);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => (key.startsWith("arise-hunter-v") || key.startsWith("altar-reader-v")) && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  if (url.origin === "https://www.gstatic.com" && url.pathname.indexOf("/firebasejs/") === 0) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const network = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              const copy = response.clone();
              event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
            }
            return response;
          })
          .catch(() => cached || Response.error());
        if (cached) {
          event.waitUntil(network);
          return cached;
        }
        return network;
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  const indexUrl = abs("./index.html");

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE).then((cache) => cache.put(indexUrl, copy)));
          }
          return response;
        })
        .catch(() => caches.match(indexUrl).then((cached) => cached || Response.error()))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
          }
          return response;
        })
        .catch(() => cached || Response.error());

      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      return network;
    })
  );
});
