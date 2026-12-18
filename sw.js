/* GRO Monitor Territorial MT - Service Worker */

const CACHE_NAME = "gro-monitor-mt-v5";

const APP_FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.webmanifest",
  "./icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // Armazena os arquivos individualmente para evitar
    // que uma falha em um arquivo impeça os demais.
    for (const file of APP_FILES) {
      try {
        const response = await fetch(file, { cache: "no-cache" });

        if (response.ok) {
          await cache.put(file, response);
        }
      } catch (error) {
        console.warn("Não foi possível armazenar:", file, error);
      }
    }

    // Armazena a biblioteca Leaflet para uso offline.
    const external = [
      "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
      "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"
    ];

    for (const url of external) {
      try {
        const response = await fetch(url);

        if (response.ok) {
          await cache.put(url, response);
        }
      } catch (error) {
        console.warn("Leaflet não foi armazenado:", error);
      }
    }

    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();

    await Promise.all(
      keys
        .filter((key) =>
          key.startsWith("gro-monitor-") &&
          key !== CACHE_NAME
        )
        .map((key) => caches.delete(key))
    );

    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;

  if (request.method !== "GET") return;

  const url = new URL(request.url);

  if (
    url.origin === self.location.origin ||
    url.hostname === "unpkg.com"
  ) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);

      if (cached) return cached;

      try {
        const response = await fetch(request);

        if (response.ok) {
          await cache.put(request, response.clone());
        }

        return response;
      } catch (error) {
        return Response.error();
      }
    })());
  }
});