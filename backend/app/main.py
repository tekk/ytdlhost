"""FastAPI entrypoint, lifecycle hooks, OpenGraph share cards, and static PWA serving."""

from __future__ import annotations

import html
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from urllib.parse import urlencode

from app.config import get_settings
from app.db import get_db, init_db
from app.models import ShareLink
from app.routers import auth, cookies, downloads, media, playlists, shares, system
from app.services.jobs import job_manager


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    settings.media_root.mkdir(parents=True, exist_ok=True)
    settings.temp_root.mkdir(parents=True, exist_ok=True)
    await init_db()
    await job_manager.start()
    try:
        yield
    finally:
        await job_manager.stop()


app = FastAPI(
    title="ytdlhost",
    version="0.1.0",
    lifespan=lifespan,
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
)

app.include_router(system.router)
app.include_router(auth.router)
app.include_router(cookies.router)
app.include_router(downloads.router)
app.include_router(media.router)
app.include_router(playlists.router)
app.include_router(shares.router)


def _get_index_html() -> str | None:
    static_dir = get_settings().static_dir
    index_path = static_dir / "index.html"
    if index_path.is_file():
        return index_path.read_text(encoding="utf-8")
    return None


@app.get("/s/{slug}")
async def serve_share_page_with_og(
    slug: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Serve SPA index.html injected with OpenGraph metadata for rich share previews."""
    index_html = _get_index_html()
    if not index_html:
        return HTMLResponse("<h1>ytdlhost frontend not built</h1>", status_code=200)

    res = await db.execute(select(ShareLink).where(ShareLink.slug == slug))
    share = res.scalar_one_or_none()
    if share and share.is_active:
        await db.refresh(share, ["media"])
        media_obj = share.media
        if media_obj and not share.password_hash:
            base = str(request.base_url).rstrip("/")
            title = html.escape(share.title_override or media_obj.title)
            desc = html.escape((media_obj.description or media_obj.uploader or "Shared via ytdlhost")[:200])
            og_tags = (
                f'<meta property="og:title" content="{title}" />'
                f'<meta property="og:description" content="{desc}" />'
                f'<meta property="og:type" content="video.other" />'
                f'<meta property="og:url" content="{base}/s/{html.escape(slug)}" />'
            )
            if media_obj.thumbnail_file:
                og_tags += f'<meta property="og:image" content="{base}/api/public/shares/{html.escape(slug)}/thumbnail" />'
            index_html = index_html.replace("</head>", f"{og_tags}\n</head>", 1)

    return HTMLResponse(index_html)


@app.post("/share-target")
async def share_target_server_fallback(request: Request):
    """Server fallback if Android Share Target hits backend before SW interception."""
    form = await request.form()
    params = {}
    for k in ("url", "text", "title"):
        val = form.get(k)
        if isinstance(val, str) and val.strip():
            params[k] = val.strip()[:2048]
    qs = urlencode(params)
    return RedirectResponse(url=f"/?{qs}" if qs else "/", status_code=303)


@app.get("/{full_path:path}")
async def serve_spa(full_path: str):
    clean = full_path.lstrip("/")
    if clean == "api" or clean.startswith("api/"):
        raise HTTPException(status_code=404, detail="Not found")

    settings = get_settings()
    static_dir = settings.static_dir
    if not static_dir.exists():
        return {"service": "ytdlhost-api", "docs": "/api/docs"}

    if clean:
        candidate = (static_dir / clean).resolve()
        if static_dir.resolve() in candidate.parents and candidate.is_file():
            headers = (
                {"Cache-Control": "no-cache, no-store, must-revalidate"}
                if clean in {"sw.js", "manifest.webmanifest"}
                else {}
            )
            return FileResponse(candidate, headers=headers)

    index_path = static_dir / "index.html"
    if index_path.is_file():
        return FileResponse(index_path, headers={"Cache-Control": "no-cache"})
    return {"service": "ytdlhost-api", "docs": "/api/docs"}
