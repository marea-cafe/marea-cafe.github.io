// Service worker de MAREA POS: guarda la app en el celular para que abra y funcione sin internet.
// Al publicar cambios, sube VERSION: el celular descarga la versión nueva y la app ofrece «Actualizar».
const VERSION = "marea-pos-v1.1.6";
const ARCHIVOS = [
  "./", "./index.html", "./manifest.webmanifest",
  "./css/app.css", "./fonts/fuentes.css",
  "./js/app.js", "./js/db.js", "./js/datos.js", "./js/vigia.js",
  "./img/icono.webp", "./img/logo.webp", "./img/taza.webp", "./img/brownie.webp",
  "./img/icon-192.png", "./img/icon-512.png", "./img/icon-maskable-512.png", "./img/apple-touch-icon.png",
  "./fonts/Allura-400.woff2", "./fonts/Figtree-400-800.woff2", "./fonts/IBMPlexMono-400.woff2", "./fonts/IBMPlexMono-500.woff2", "./fonts/IBMPlexMono-600.woff2", "./fonts/Oswald-400-600.woff2",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS.map((u) => new Request(u, { cache: "reload" })))));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("marea-pos-") && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// La app decide cuándo activar la versión nueva (nunca en medio de un cobro)
self.addEventListener("message", (e) => { if (e.data === "activar") self.skipWaiting(); });

// Primero lo guardado en el celular; la red solo para lo que no esté guardado
self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  // La guía de uso (/guia/) es una página aparte: va siempre por internet y nunca se reemplaza por la app
  if (url.pathname.startsWith(new URL("./guia/", self.registration.scope).pathname)) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((guardado) => {
      if (guardado) return guardado;
      if (req.mode === "navigate") return caches.match("./index.html").then((r) => r || fetch(req));
      return fetch(req);
    }),
  );
});
