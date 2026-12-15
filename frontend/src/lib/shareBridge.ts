export interface SharedFilePayload {
  name: string;
  type: string;
  content: string;
}

export interface StagedSharePayload {
  id: string;
  title: string;
  text: string;
  url: string;
  files: SharedFilePayload[];
  createdAt: number;
}

const SHARE_DB_NAME = "ytdlhost-share-handoff";
const SHARE_STORE_NAME = "pending_shares";

function openDb(): Promise<IDBDatabase> {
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

export async function consumeStagedShare(
  shareId: string
): Promise<StagedSharePayload | null> {
  if (!("indexedDB" in window) || !shareId) return null;
  const db = await openDb();
  return new Promise((resolve) => {
    const tx = db.transaction(SHARE_STORE_NAME, "readwrite");
    const store = tx.objectStore(SHARE_STORE_NAME);
    const getReq = store.get(shareId);
    getReq.onsuccess = () => {
      const payload = (getReq.result as StagedSharePayload) || null;
      if (payload) {
        store.delete(shareId);
      }
      resolve(payload);
    };
    getReq.onerror = () => resolve(null);
  });
}

export function extractFirstUrl(input: string): string {
  const match = String(input || "").match(/https?:\/\/[^\s<>"')]+/i);
  return match ? match[0] : "";
}

export function looksLikeCookiePayload(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.includes("# Netscape HTTP Cookie File") || trimmed.includes("#HttpOnly_")) {
    return true;
  }
  if (trimmed.startsWith("[") && trimmed.includes('"domain"') && trimmed.includes('"name"')) {
    return true;
  }
  const lines = trimmed.split(/\r?\n/);
  const tabLines = lines.filter((l) => l.split("\t").length >= 7);
  return tabLines.length > 0;
}
