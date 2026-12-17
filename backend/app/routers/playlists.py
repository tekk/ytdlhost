"""Playlists / collections endpoints."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.dependencies import get_current_user
from app.models import MediaItem, Playlist, PlaylistItem, User

router = APIRouter(prefix="/api/playlists", tags=["playlists"])


class PlaylistPayload(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = ""


class PlaylistItemAddPayload(BaseModel):
    media_id: uuid.UUID


@router.get("")
async def list_playlists(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(Playlist, func.count(PlaylistItem.media_id))
        .outerjoin(PlaylistItem, PlaylistItem.playlist_id == Playlist.id)
        .where(Playlist.user_id == user.id)
        .group_by(Playlist.id)
        .order_by(Playlist.updated_at.desc())
    )
    return [
        {
            "id": str(pl.id),
            "name": pl.name,
            "description": pl.description,
            "item_count": count,
            "created_at": pl.created_at.isoformat(),
            "updated_at": pl.updated_at.isoformat(),
        }
        for pl, count in res.all()
    ]


@router.post("")
async def create_playlist(
    payload: PlaylistPayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    pl = Playlist(
        user_id=user.id,
        name=payload.name.strip(),
        description=payload.description.strip(),
    )
    db.add(pl)
    await db.commit()
    await db.refresh(pl)
    return {
        "id": str(pl.id),
        "name": pl.name,
        "description": pl.description,
        "item_count": 0,
        "created_at": pl.created_at.isoformat(),
        "updated_at": pl.updated_at.isoformat(),
    }


@router.patch("/{playlist_id}")
async def update_playlist(
    playlist_id: uuid.UUID,
    payload: PlaylistPayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    pl = await db.get(Playlist, playlist_id)
    if not pl or pl.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Playlist not found")
    pl.name = payload.name.strip()
    pl.description = payload.description.strip()
    await db.commit()
    await db.refresh(pl)
    return {
        "id": str(pl.id),
        "name": pl.name,
        "description": pl.description,
        "updated_at": pl.updated_at.isoformat(),
    }


@router.delete("/{playlist_id}")
async def delete_playlist(
    playlist_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    pl = await db.get(Playlist, playlist_id)
    if not pl or pl.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Playlist not found")
    await db.delete(pl)
    await db.commit()
    return {"ok": True}


@router.post("/{playlist_id}/items")
async def add_playlist_item(
    playlist_id: uuid.UUID,
    payload: PlaylistItemAddPayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    pl = await db.get(Playlist, playlist_id)
    media = await db.get(MediaItem, payload.media_id)
    if (
        not pl
        or pl.user_id != user.id
        or not media
        or (media.user_id != user.id and not user.is_admin)
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Playlist or media not found")

    existing = await db.get(PlaylistItem, (playlist_id, payload.media_id))
    if existing:
        return {"ok": True, "already_present": True}

    pos_res = await db.execute(
        select(func.coalesce(func.max(PlaylistItem.position), 0)).where(
            PlaylistItem.playlist_id == playlist_id
        )
    )
    next_pos = int(pos_res.scalar_one()) + 1
    db.add(PlaylistItem(playlist_id=playlist_id, media_id=payload.media_id, position=next_pos))
    await db.commit()
    return {"ok": True}


@router.delete("/{playlist_id}/items/{media_id}")
async def remove_playlist_item(
    playlist_id: uuid.UUID,
    media_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    pl = await db.get(Playlist, playlist_id)
    if not pl or pl.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Playlist not found")
    item = await db.get(PlaylistItem, (playlist_id, media_id))
    if item:
        await db.delete(item)
        await db.commit()
    return {"ok": True}
