export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

const ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
  "&lrm;": "",
  "&rlm;": "",
};

export function parseSubtitleTimestamp(raw: string): number | null {
  const cleaned = raw.trim().replace(",", ".");
  const parts = cleaned.split(":");
  if (parts.length < 2 || parts.length > 3) return null;

  let hours = 0;
  let minutes = 0;
  let seconds = 0;

  if (parts.length === 3) {
    hours = Number(parts[0]);
    minutes = Number(parts[1]);
    seconds = Number(parts[2]);
  } else {
    minutes = Number(parts[0]);
    seconds = Number(parts[1]);
  }

  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds)
  ) {
    return null;
  }
  return hours * 3600 + minutes * 60 + seconds;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(
      /&(amp|lt|gt|quot|apos|nbsp|lrm|rlm|#39);/gi,
      (m) => ENTITY_MAP[m.toLowerCase()] ?? m
    )
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

export function cleanCueText(raw: string): string {
  // Strip ASS override tags, WebVTT inline timestamps/classes/voice tags, and HTML markup
  const stripped = raw
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/<\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}>/g, "")
    .replace(/<v(?:\.[^>\s]+)?\s+([^>]+)>/gi, "$1: ")
    .replace(/<\/?[^>]+>/g, "");

  const decoded = decodeHtmlEntities(stripped);
  const lines: string[] = [];
  for (const rawLine of decoded.split("\n")) {
    const trimmed = rawLine.replace(/\s+/g, " ").trim();
    if (!trimmed) continue;
    if (lines[lines.length - 1] !== trimmed) {
      lines.push(trimmed);
    }
  }
  return lines.join("\n");
}

export function parseSubtitles(content: string): SubtitleCue[] {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const cues: SubtitleCue[] = [];

  let i = 0;
  // Skip WEBVTT header line & metadata headers until first blank line if WEBVTT
  if (lines[0]?.trim().toUpperCase().startsWith("WEBVTT")) {
    i = 1;
    while (i < lines.length && lines[i].trim() !== "" && !lines[i].includes("-->")) {
      i++;
    }
  }

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    const upper = line.toUpperCase();
    if (
      upper.startsWith("NOTE") ||
      upper === "STYLE" ||
      upper.startsWith("STYLE ") ||
      upper === "REGION" ||
      upper.startsWith("REGION ")
    ) {
      i++;
      while (i < lines.length && lines[i].trim() !== "") {
        i++;
      }
      continue;
    }

    let timingLine = line;
    if (!timingLine.includes("-->") && i + 1 < lines.length && lines[i + 1].includes("-->")) {
      i++;
      timingLine = lines[i].trim();
    }

    if (!timingLine.includes("-->")) {
      i++;
      continue;
    }

    const [leftRaw, rightWithSettings] = timingLine.split("-->", 2);
    const rightToken = rightWithSettings.trim().split(/\s+/)[0] || "";
    const start = parseSubtitleTimestamp(leftRaw);
    const end = parseSubtitleTimestamp(rightToken);
    i++;

    const textLines: string[] = [];
    while (i < lines.length && lines[i].trim() !== "") {
      textLines.push(lines[i]);
      i++;
    }

    if (start === null || end === null || end <= start) {
      continue;
    }
    // Skip 10ms YouTube auto-caption rollup transition micro-cues
    if (end - start < 0.04 && cues.length > 0) {
      continue;
    }

    const text = cleanCueText(textLines.join("\n"));
    if (!text) continue;

    cues.push({ start, end, text });
  }

  cues.sort((a, b) => a.start - b.start || a.end - b.end);
  return cues;
}

export function findActiveCueLines(cues: SubtitleCue[], timeSec: number): string[] {
  if (!cues.length || !Number.isFinite(timeSec)) return [];
  const activeLines: string[] = [];

  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (c.start > timeSec) break;
    if (timeSec >= c.start && timeSec < c.end) {
      for (const ln of c.text.split("\n")) {
        const trimmed = ln.trim();
        if (trimmed && !activeLines.includes(trimmed)) {
          activeLines.push(trimmed);
        }
      }
    }
  }
  return activeLines.slice(-3);
}
