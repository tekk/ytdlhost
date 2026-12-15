import type { MediaItem } from "../types/api";

const OFFLINE_MEDIA_CACHE = "ytdlhost-offline-media-v1";
const META_DB_NAME = "ytdlhost-offline-meta";
const META_STORE_NAME = "items";

export interface OfflineCachedEntry {
  mediaId: string;
  item: MediaItem;
  qualityLabel: string;
  cachedBytes: number;
  cachedUrls: string[];
  savedAt: number;
}

function openMetaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(META_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(META_STORE_NAME)) {
        db.createObjectStore(META_STORE_NAME, { keyPath: "mediaId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listOfflineItems(): Promise<OfflineCachedEntry[]> {
  if (!("indexedDB" in window)) return [];
  const db = await openMetaDb();
  return new Promise((resolve) => {
    const tx = db.transaction(META_STORE_NAME, "readonly");
    const req = tx.objectStore(META_STORE_NAME).getAll();
    req.onsuccess = () => {
      const list = (req.result as OfflineCachedEntry[]) || [];
      list.sort((a, b) => b.savedAt - a.savedAt);
      resolve(list);
    };
    req.onerror = () => resolve([]);
  });
}

async function putOfflineMeta(entry: OfflineCachedEntry): Promise<void> {
  const db = await openMetaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE_NAME, "readwrite");
    tx.objectStore(META_STORE_NAME).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getOfflineMeta(mediaId: string): Promise<OfflineCachedEntry | null> {
  const db = await openMetaDb();
  return new Promise((resolve) => {
    const tx = db.transaction(META_STORE_NAME, "readonly");
    const req = tx.objectStore(META_STORE_NAME).get(mediaId);
    req.onsuccess = () => resolve((req.result as OfflineCachedEntry) || null);
    req.onerror = () => resolve(null);
  });
}

async function deleteOfflineMeta(mediaId: string): Promise<void> {
  const db = await openMetaDb();
  return new Promise((resolve) => {
    const tx = db.transaction(META_STORE_NAME, "readwrite");
    tx.objectStore(META_STORE_NAME).delete(mediaId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function cacheUrl(cache: Cache, url: string): Promise<number> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(`Failed caching ${url} (${res.status})`);
  const clone = res.clone();
  const buf = await clone.arrayBuffer();
  await cache.put(
    url,
    new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": res.headers.get("Content-Type") || "application/octet-stream",
        "Content-Length": String(buf.byteLength),
      },
    })
  );
  return buf.byteLength;
}

function parseM3u8Lines(text: string): { uris: string[]; mediaUris: string[] } {
  const uris: string[] = [];
  const mediaUris: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXT-X-MAP:")) {
      const m = /URI="([^"]+)"/.exec(line);
      if (m) uris.push(m[1]);
    } else if (line.startsWith("#EXT-X-MEDIA:")) {
      const m = /URI="([^"]+)"/.exec(line);
      if (m) mediaUris.push(m[1]);
    } else if (!line.startsWith("#")) {
      uris.push(line);
    }
  }
  return { uris, mediaUris };
}

export async function saveMediaOffline(
  item: MediaItem,
  options: { variantPath?: string; qualityLabel?: string } = {},
  onProgress?: (pct: number, detail: string) => void
): Promise<OfflineCachedEntry> {
  if (!("caches" in window)) {
    throw new Error("Offline Cache API is unavailable in this browser context (HTTPS required)");
  }
  const cache = await caches.open(OFFLINE_MEDIA_CACHE);
  const cachedUrls: string[] = [];
  let totalBytes = 0;

  if (item.thumbnail_url) {
    try {
      totalBytes += await cacheUrl(cache, item.thumbnail_url);
      cachedUrls.push(item.thumbnail_url);
    } catch {}
  }

  for (const sub of item.subtitles || []) {
    const filename = sub.file.split("/").pop();
    if (filename) {
      const subUrl = `/api/media/${item.id}/subtitles/${filename}`;
      try {
        totalBytes += await cacheUrl(cache, subUrl);
        cachedUrls.push(subUrl);
      } catch {}
    }
  }

  const chosenVariant =
    options.variantPath ||
    (item.has_abr
      ? item.tracks?.find((t) => t.track_type === "abr_variant" && (t.height || 0) <= 720)?.file_path ||
        item.tracks?.find((t) => t.track_type === "abr_variant")?.file_path
      : undefined);

  // If ABR HLS and a variantPath (or auto-selected ABR variant) is chosen, cache that HLS playlist + segments + audio
  if (item.has_abr && item.abr_url && chosenVariant && chosenVariant !== "flat") {
    onProgress?.(5, "Fetching ABR manifest");
    const masterRes = await fetch(item.abr_url, { credentials: "include" });
    if (!masterRes.ok) throw new Error("Failed to fetch ABR master playlist");
    const masterText = await masterRes.text();

    // Filter master.m3u8 down to ONLY the chosen variant + audio so offline playback never misses uncached rungs
    const relVariant = chosenVariant.replace(/^abr\//, "");
    const masterLines = masterText.split(/\r?\n/);
    const filteredMaster: string[] = [];
    let audioUri: string | null = null;

    for (let i = 0; i < masterLines.length; i++) {
      const line = masterLines[i];
      if (line.startsWith("#EXT-X-MEDIA:")) {
        const m = /URI="([^"]+)"/.exec(line);
        if (m) audioUri = m[1];
        filteredMaster.push(line);
      } else if (line.startsWith("#EXT-X-STREAM-INF:")) {
        const nextLine = masterLines[i + 1] || "";
        if (nextLine.trim() === relVariant) {
          filteredMaster.push(line, nextLine);
        }
        i++;
      } else {
        filteredMaster.push(line);
      }
    }

    const filteredBody = filteredMaster.join("\n") + "\n";
    await cache.put(
      item.abr_url,
      new Response(filteredBody, {
        status: 200,
        headers: { "Content-Type": "application/vnd.apple.mpegurl" },
      })
    );
    cachedUrls.push(item.abr_url);

    const playlistsToCache = [relVariant];
    if (audioUri) playlistsToCache.push(audioUri);

    const segmentUrls: string[] = [];
    for (const plRel of playlistsToCache) {
      const plUrl = `/api/media/${item.id}/abr/${plRel}`;
      const plRes = await fetch(plUrl, { credentials: "include" });
      if (!plRes.ok) throw new Error(`Failed fetching playlist ${plRel}`);
      const plText = await plRes.text();
      await cache.put(
        plUrl,
        new Response(plText, {
          status: 200,
          headers: { "Content-Type": "application/vnd.apple.mpegurl" },
        })
      );
      cachedUrls.push(plUrl);
      totalBytes += plText.length;

      const baseDir = plRel.includes("/") ? plRel.slice(0, plRel.lastIndexOf("/") + 1) : "";
      const { uris } = parseM3u8Lines(plText);
      for (const seg of uris) {
        segmentUrls.push(`/api/media/${item.id}/abr/${baseDir}${seg}`);
      }
    }

    for (let idx = 0; idx < segmentUrls.length; idx++) {
      const segUrl = segmentUrls[idx];
      totalBytes += await cacheUrl(cache, segUrl);
      cachedUrls.push(segUrl);
      const pct = 10 + Math.round(((idx + 1) / segmentUrls.length) * 90);
      onProgress?.(pct, `Caching segment ${idx + 1}/${segmentUrls.length}`);
    }
  } else {
    onProgress?.(25, "Downloading media file to device storage");
    totalBytes += await cacheUrl(cache, item.stream_url);
    cachedUrls.push(item.stream_url);
    onProgress?.(100, "Saved offline");
  }

  const entry: OfflineCachedEntry = {
    mediaId: item.id,
    item,
    qualityLabel: options.qualityLabel || (item.height ? `${item.height}p` : item.media_type.toUpperCase()),
    cachedBytes: totalBytes,
    cachedUrls,
    savedAt: Date.now(),
  };
  await putOfflineMeta(entry);
  return entry;
}

export async function removeMediaOffline(mediaId: string): Promise<void> {
  const entry = await getOfflineMeta(mediaId);
  if (entry && "caches" in window) {
    const cache = await caches.open(OFFLINE_MEDIA_CACHE);
    await Promise.all(entry.cachedUrls.map((u) => cache.delete(u)));
  }
  await deleteOfflineMeta(mediaId);
}

export async function getStorageQuota(): Promise<{ usage: number; quota: number } | null> {
  if (!navigator.storage?.estimate) return null;
  const est = await navigator.storage.estimate();
  return {
    usage: est.usage || 0,
    quota: est.quota || 0,
  };
}
