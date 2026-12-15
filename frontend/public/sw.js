/* ytdlhost Service Worker:
   - Handles Android Web Share Target POST /share-target (URLs, text, and cookie files)
   - Stages shared payloads in IndexedDB and redirects cleanly to GET /?share_id=...
   - Caches app shell & explicitly saved offline media/HLS segments in Cache Storage
*/

const SHELL_CACHE = "ytdlhost-shell-v1";
const OFFLINE_MEDIA_CACHE = "ytdlhost-offline-media-v1";
const SHARE_DB_NAME = "ytdlhost-share-handoff";
const SHARE_STORE_NAME = "pending_shares";

function openShareDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_STORE_NAME)) {
        db.createObjectStore(SHARE_STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveSharePayload(payload) {
  const db = await openShareDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SHARE_STORE_NAME, "readwrite");
    tx.objectStore(SHARE_STORE_NAME).put(payload);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function extractFirstUrl(input) {
  if (!input) return "";
  const match = String(input).match(/https?:\/\/[^\s<>"')]+/i);
  return match ? match[0] : "";
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      cache.addAll(["/", "/manifest.webmanifest", "/icons/icon.svg", "/icons/icon-192.png"]).catch(() => {})
    )
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== OFFLINE_MEDIA_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // 1. Android Web Share Target (POST /share-target)
  if (url.pathname === "/share-target" && req.method === "POST") {
    event.respondWith(
      (async () => {
        try {
          const formData = await req.formData();
          const title = String(formData.get("title") || "");
          const text = String(formData.get("text") || "");
          const rawUrl = String(formData.get("url") || "");
          const resolvedUrl = extractFirstUrl(rawUrl) || extractFirstUrl(text) || "";

          const files = formData.getAll("cookie_files");
          const filePayloads = [];
          for (const f of files) {
            if (f && typeof f.text === "function") {
              const content = await f.text();
              if (content.trim()) {
                filePayloads.push({
                  name: f.name || "cookies.txt",
                  type: f.type || "text/plain",
                  content: content.slice(0, 2000000),
                });
              }
            }
          }

          const shareId =
            (self.crypto && self.crypto.randomUUID && self.crypto.randomUUID()) ||
            String(Date.now()) + "-" + Math.random().toString(16).slice(2);

          await saveSharePayload({
            id: shareId,
            title,
            text,
            url: resolvedUrl,
            files: filePayloads,
            createdAt: Date.now(),
          });

          return Response.redirect(`/?share_id=${encodeURIComponent(shareId)}`, 303);
        } catch (err) {
          return Response.redirect("/", 303);
        }
      })()
    );
    return;
  }

  // Handle GET /share-target fallback
  if (url.pathname === "/share-target" && req.method === "GET") {
    const title = url.searchParams.get("title") || "";
    const text = url.searchParams.get("text") || "";
    const rawUrl = url.searchParams.get("url") || "";
    const resolved = extractFirstUrl(rawUrl) || extractFirstUrl(text);
    const params = new URLSearchParams();
    if (resolved) params.set("shared_url", resolved);
    if (title) params.set("shared_title", title);
    event.respondWith(Response.redirect(`/?${params.toString()}`, 303));
    return;
  }

  // Only handle same-origin GETs from here
  if (req.method !== "GET" || url.origin !== self.location.origin) {
    return;
  }

  // 2. Serve explicitly saved offline media / ABR HLS segments from OFFLINE_MEDIA_CACHE
  if (url.pathname.startsWith("/api/media/") && (url.pathname.includes("/abr/") || url.pathname.endsWith("/stream") || url.pathname.endsWith("/thumbnail") || url.pathname.includes("/subtitles/"))) {
    event.respondWith(
      (async () => {
        const offlineCache = await caches.open(OFFLINE_MEDIA_CACHE);
        const cached = await offlineCache.match(url.pathname);
        if (cached) {
          // Support Range requests against cached Response!
          const rangeHeader = req.headers.get("range");
          if (rangeHeader && cached.status === 200) {
            const buf = await cached.clone().arrayBuffer();
            const match = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
            if (match) {
              const start = Number(match[1]);
              const end = match[2] ? Math.min(Number(match[2]), buf.byteLength - 1) : buf.byteLength - 1;
              if (start < buf.byteLength && start <= end) {
                const slice = buf.slice(start, end + 1);
                return new Response(slice, {
                  status: 206,
                  statusText: "Partial Content",
                  headers: {
                    "Content-Type": cached.headers.get("Content-Type") || "application/octet-stream",
                    "Content-Range": `bytes ${start}-${end}/${buf.byteLength}`,
                    "Content-Length": String(slice.byteLength),
                    "Accept-Ranges": "bytes",
                  },
                });
              }
            }
          }
          return cached;
        }
        return fetch(req);
      })()
    );
    return;
  }

  // Never intercept SSE or other API calls
  if (url.pathname.startsWith("/api/")) {
    return;
  }

  // 3. App shell & navigation network-first with offline fallback
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && !url.pathname.startsWith("/s/")) {
            const clone = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put("/", clone)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match("/");
          return cached || new Response("Offline", { status: 503 });
        })
    );
    return;
  }

  // 4. Static assets stale-while-revalidate
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const netPromise = fetch(req)
          .then((res) => {
            if (res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || netPromise;
      })
    );
  }
});
