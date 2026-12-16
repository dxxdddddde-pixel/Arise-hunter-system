/* ARISE // offline app shell. Works from a GitHub Pages subfolder. */
"use strict";

const CACHE = "altar-reader-v42";
const SCOPE = self.registration.scope;
const abs = (path) => new URL(path, SCOPE).href;

const PRECACHE = [
  "./",
  "./index.html",
  "./styles.css?v=42",
  "./assets/night-gate.svg",
  "./manifest.webmanifest",
  "./firebase-config.js?v=42",
  "./assets/fonts.css?v=42",
  "./assets/fonts/Orbitron-500.woff2",
  "./assets/fonts/Inter-latin.woff2",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/apple-touch-icon.png",
  "./assets/icons/favicon-32.png",
  "./js/scoring.js?v=42",
  "./js/health-model.js?v=42",
  "./js/data.js?v=42",
  "./js/ui.js?v=42",
  "./js/profile.js?v=42",
  "./js/nutrition.js?v=42",
  "./js/coach.js?v=42",
  "./js/score-details.js?v=42",
  "./js/training.js?v=42",
  "./js/body.js?v=42",
  "./js/merge.js?v=42",
  "./js/cloud.js?v=42",
  "./js/app.js?v=42"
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
