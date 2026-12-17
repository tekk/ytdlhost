import { useEffect, useState } from "react";

function normalizeHopProtocol(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const val = raw.trim().toLowerCase();
  if (!val) return null;
  if (val === "h3" || val.startsWith("h3-")) return "HTTP/3";
  if (val === "h2" || val === "h2c") return "HTTP/2";
  if (val === "http/1.1") return "HTTP/1.1";
  if (val === "http/1.0") return "HTTP/1.0";
  return val.toUpperCase();
}

export function readClientProtocol(): string | null {
  if (typeof performance === "undefined") return null;

  // Prefer recent same-origin /api/ resource entries (accurate even when SW handles navigation or Alt-Svc upgrades mid-session)
  try {
    const resources = performance.getEntriesByType(
      "resource"
    ) as PerformanceResourceTiming[];
    for (let i = resources.length - 1; i >= 0; i--) {
      const r = resources[i];
      if (r.name.includes("/api/") && r.nextHopProtocol) {
        const mapped = normalizeHopProtocol(r.nextHopProtocol);
        if (mapped) return mapped;
      }
    }
  } catch {}

  try {
    const navs = performance.getEntriesByType(
      "navigation"
    ) as PerformanceNavigationTiming[];
    if (navs.length > 0 && navs[0].nextHopProtocol) {
      return normalizeHopProtocol(navs[0].nextHopProtocol);
    }
  } catch {}

  return null;
}

export function useNegotiatedProtocol(serverProtocol?: string): string {
  const [clientProto, setClientProto] = useState<string | null>(() =>
    readClientProtocol()
  );

  useEffect(() => {
    const initial = readClientProtocol();
    if (initial) setClientProto(initial);

    if (typeof PerformanceObserver === "undefined") return;
    let observer: PerformanceObserver | null = null;
    try {
      observer = new PerformanceObserver((list) => {
        const entries = list.getEntries() as PerformanceResourceTiming[];
        for (let i = entries.length - 1; i >= 0; i--) {
          const e = entries[i];
          if (e.name.includes("/api/") && e.nextHopProtocol) {
            const mapped = normalizeHopProtocol(e.nextHopProtocol);
            if (mapped) {
              setClientProto(mapped);
              break;
            }
          }
        }
      });
      observer.observe({ type: "resource", buffered: true });
    } catch {}

    return () => {
      observer?.disconnect();
    };
  }, []);

  // If standalone Caddy already reported HTTP/3 from server header, keep it; otherwise prefer browser's real edge protocol
  if (serverProtocol && serverProtocol.includes("3")) {
    return "HTTP/3";
  }
  return clientProto || serverProtocol || "HTTPS";
}
