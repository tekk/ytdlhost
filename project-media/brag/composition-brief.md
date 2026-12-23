# Hyperframes Composition Brief: ytdlhost

## Objective
Create a 20-second, 1920×1080 (30fps) launch-style brag video for `ytdlhost`.

## Output
- Composition directory: `/home/tekk/dev/ytdlhost/project-media/brag/composition/`
- Rendered video: `/home/tekk/dev/ytdlhost/project-media/brag.mp4` (and poster `/home/tekk/dev/ytdlhost/project-media/brag.jpg`)
- Format: landscape — 1920x1080 at 30fps
- Duration: 20s

## Source Material
- Project root: `/home/tekk/dev/ytdlhost`
- Primary files read: `README.md`, `frontend/index.html`, `frontend/src/index.css`, `frontend/src/components/AbrPlayer.tsx`, `frontend/src/components/CaptureSheet.tsx`, `frontend/src/pages/CookiesPage.tsx`, `frontend/public/icons/icon.svg`
- Real app screenshots available to copy into `composition/assets/`:
  - `project-media/screenshot-library-dark.png`
  - `project-media/screenshot-player-subtitles.png`
  - `project-media/screenshot-capture-sheet.png`
  - `project-media/screenshot-cookies-vault.png`
- Product name: `ytdlhost`
- Tagline / strongest claim: `Self-Hosted Media Archive & ABR Streamer`
- Key UI or visual moments to showcase:
  1. Android PWA Share Target (`POST /share-target`) + `Capture Media` ABR ladder (`2160p`–`360p`) & `AES-256-GCM` Cookie Vault auto-match
  2. Real `AbrPlayer` with `ABR TELEMETRY` (`HTTP/3`), fMP4 bitrate switching, and multi-language container-embedded subtitles (`EN`, `SK`, `DE`, `JA`)
- Copy that must appear verbatim (grounded in project):
  - `ytdlhost`
  - `Android PWA Web Share Target`
  - `AES-256-GCM`
  - `1,000+ Providers via yt-dlp + Deno`
  - `Adaptive Bitrate (ABR)`
  - `HTTP/3`
  - `pgvector`
  - `Coolify` · `Synology NAS` · `S3`

## Creative Direction
- Tone preset: `polished`
- Creative direction: Precision dark-room engineering product film
- LOOK: Ground `#09090b`, elevated card `#111114`, border `1.5px solid #27272a`, primary ink `#fafafa`, muted ink `#a1a1aa`, single functional accent `#10b981` (`emerald-500`), display `Inter` 800 (`-0.03em` tracking), telemetry `JetBrains Mono` 600. BANNED: multi-color rainbow gradients, bouncing cartoon springs, generic SaaS slogans ("streamline your workflow"), waveform bars.
- Angle: Turn an Android Share Sheet tap into a private, HTTP/3-accelerated YouTube-grade ABR streaming archive with encrypted cookies and every subtitle language embedded inside the video container.
- Hook (`0.00s–4.39s`): `POST /share-target` badge → `"Share from Android. Stream like YouTube."`
- Outro / punchline (`15.29s–20.00s`): `"Self-hosted. Private. Open source."` + `ytdlhost` mark (`MIT · Coolify · Synology NAS · S3`).

## Visual Identity
- Background: `#09090b`
- Surface Card: `#111114`
- Border: `#27272a`
- Text: `#fafafa` (primary), `#d4d4d8` / `#a1a1aa` (secondary — ensure ≥ 4.5:1 WCAG contrast on `#09090b` and `#111114`!)
- Accent: `#10b981` (and `#34d399` for small text on dark `#09090b`/`#06281e` pills to pass WCAG AA/AAA contrast)
- Display font: `Inter`
- Body / Mono font: `Inter` / `JetBrains Mono`
- Visual references from project: `frontend/public/icons/icon.svg`, real captured app screenshots (`screenshot-capture-sheet.png`, `screenshot-player-subtitles.png`, `screenshot-library-dark.png`).

## Storyboard
Use `/home/tekk/dev/ytdlhost/project-media/brag/brag-plan.md` as the creative contract:
1. `scene-hook` (`0.00s – 4.39s`, dur `4.39s`) — Android PWA Share Target hook, headline `"Share from Android. Stream like YouTube."`, `HTTP/3 · AES-256-GCM · fMP4 ABR` badges.
2. `scene-capture` (`4.39s – 8.74s`, dur `4.35s`) — Capture Media UI + real screenshot frame, `1,000+ Providers (yt-dlp + Deno)`, `AES-256-GCM` cookie auto-match, `2160p–360p` ABR ladder pills lighting up, simulated cursor click on `Download ABR Pack` at `7.64s` (`3.25s` local).
3. `scene-player` (`8.74s – 15.29s`, dur `6.55s`) — Beat-locked entrance at `8.74s`: ABR Theater Player + `ABR TELEMETRY` HUD (`1920×1080 · 4.85 Mbps · HTTP/3`), multi-language container-embedded subtitles switching live at `13.11s` (`4.37s` local, `// beat-locked: 13.11s`).
4. `scene-outro` (`15.29s – 20.00s`, dur `4.71s`) — Architecture triad (`pgvector + Offline PWA`, `Encrypted QR Share Links`, `Coolify · Synology NAS · S3`) and final `ytdlhost` open-source lockup landing at `17.47s` (`2.18s` local, `// beat-locked: 17.47s`) and holding cleanly through `20.00s`.

## Audio
- Audio role: Steady engineering music bed + sparse motion-matched low-HF-risk UI/reveal accents
- Music: `assets/music/happy-beats-business-moves-vol-12-by-ende-dot-app.mp3` (`data-volume="0.34"`, `data-fade-in="0.4"`, `data-fade-out="1.8"`)
- Music cue guidance: Bundled preset `/home/tekk/.agents/skills/brag/assets/music/cues/happy-beats-business-moves-vol-12-by-ende-dot-app.music-cues.json` (`109.96 BPM`; strongCue locks at `8.74s`, `13.11s`, `17.47s`; beat grid `1.64s, 2.19s, 2.73s`, `5.34s, 6.00s, 6.56s, 7.64s`, `15.29s, 16.38s`).
- Audio-reactive treatment: Subtle; extract 30fps 8-band JSON via `extract-audio-data.py` and modulate ambient emerald halo glow intensity by 3–5% at build time.
- SFX files copied into `composition/assets/sfx/`:
  - `impact/impactSoft_medium_001.ogg`
  - `interface/click_003.ogg`
  - `interface/switch_007.ogg`
  - `interface/bong_001.ogg`
  - `impact/impactBell_heavy_000.ogg`
