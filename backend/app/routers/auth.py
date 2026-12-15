"""Authentication, active sessions, personal API tokens, and private user management."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_db
from app.dependencies import (
    SESSION_COOKIE_NAME,
    get_current_session,
    get_current_user,
    require_admin,
)
from app.models import ApiToken, User, UserSession
from app.security import (
    generate_token,
    hash_password,
    hash_token,
    parse_device_label,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginPayload(BaseModel):
    username: str
    password: str


class CreateTokenPayload(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    scopes: list[str] = Field(
        default_factory=lambda: ["cookies:write", "downloads:write", "media:read"]
    )


class CreateUserPayload(BaseModel):
    username: str = Field(min_length=2, max_length=64)
    display_name: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=8, max_length=256)
    is_admin: bool = False


class ChangePasswordPayload(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=256)


@router.post("/login")
async def login(
    payload: LoginPayload,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    username = payload.username.strip().lower()
    res = await db.execute(select(User).where(User.username == username))
    user = res.scalar_one_or_none()
    if not user or not user.is_active or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )

    settings = get_settings()
    raw_session = generate_token("sess", 32)
    expires_at = datetime.now(timezone.utc) + timedelta(hours=settings.session_ttl_hours)
    ua = request.headers.get("user-agent")
    sess = UserSession(
        user_id=user.id,
        token_hash=hash_token(raw_session, settings.secret_key),
        user_agent=ua,
        device_label=parse_device_label(ua),
        ip_address=request.client.host if request.client else None,
        expires_at=expires_at,
    )
    db.add(sess)
    await db.commit()

    is_https = (
        request.url.scheme == "https"
        or request.headers.get("x-forwarded-proto") == "https"
    )
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_session,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure and is_https,
        max_age=settings.session_ttl_hours * 3600,
        path="/",
    )

    return {
        "user": {
            "id": str(user.id),
            "username": user.username,
            "display_name": user.display_name,
            "is_admin": user.is_admin,
        }
    }


@router.post("/logout")
async def logout(
    response: Response,
    auth: tuple[User, UserSession | None] = Depends(get_current_session),
    db: AsyncSession = Depends(get_db),
):
    _, sess = auth
    if sess:
        await db.delete(sess)
        await db.commit()
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/me")
async def me(auth: tuple[User, UserSession | None] = Depends(get_current_session)):
    user, sess = auth
    return {
        "id": str(user.id),
        "username": user.username,
        "display_name": user.display_name,
        "is_admin": user.is_admin,
        "session_id": str(sess.id) if sess else None,
        "device_label": sess.device_label if sess else "API Token",
    }


@router.post("/change-password")
async def change_password(
    payload: ChangePasswordPayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect",
        )
    user.password_hash = hash_password(payload.new_password)
    await db.commit()
    return {"ok": True}


@router.get("/sessions")
async def list_sessions(
    auth: tuple[User, UserSession | None] = Depends(get_current_session),
    db: AsyncSession = Depends(get_db),
):
    user, current_sess = auth
    now = datetime.now(timezone.utc)
    res = await db.execute(
        select(UserSession)
        .where(UserSession.user_id == user.id, UserSession.expires_at > now)
        .order_by(UserSession.last_seen_at.desc())
    )
    sessions = res.scalars().all()
    return [
        {
            "id": str(s.id),
            "device_label": s.device_label,
            "ip_address": s.ip_address,
            "last_seen_at": s.last_seen_at.isoformat(),
            "created_at": s.created_at.isoformat(),
            "is_current": current_sess is not None and s.id == current_sess.id,
        }
        for s in sessions
    ]


@router.delete("/sessions/{session_id}")
async def revoke_session(
    session_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    sess = await db.get(UserSession, session_id)
    if not sess or sess.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    await db.delete(sess)
    await db.commit()
    return {"ok": True}


@router.get("/tokens")
async def list_tokens(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(ApiToken)
        .where(ApiToken.user_id == user.id)
        .order_by(ApiToken.created_at.desc())
    )
    tokens = res.scalars().all()
    return [
        {
            "id": str(t.id),
            "name": t.name,
            "token_prefix": t.token_prefix,
            "scopes": t.scopes,
            "last_used_at": t.last_used_at.isoformat() if t.last_used_at else None,
            "created_at": t.created_at.isoformat(),
        }
        for t in tokens
    ]


@router.post("/tokens")
async def create_token(
    payload: CreateTokenPayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    settings = get_settings()
    raw_token = generate_token("ytdl", 28)
    tok = ApiToken(
        user_id=user.id,
        name=payload.name.strip(),
        token_prefix=raw_token[:14],
        token_hash=hash_token(raw_token, settings.secret_key),
        scopes=payload.scopes,
    )
    db.add(tok)
    await db.commit()
    return {
        "id": str(tok.id),
        "name": tok.name,
        "token": raw_token,
        "token_prefix": tok.token_prefix,
        "scopes": tok.scopes,
        "created_at": tok.created_at.isoformat(),
    }


@router.delete("/tokens/{token_id}")
async def delete_token(
    token_id: uuid.UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    tok = await db.get(ApiToken, token_id)
    if not tok or tok.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Token not found")
    await db.delete(tok)
    await db.commit()
    return {"ok": True}


@router.get("/users")
async def list_users(
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(User).order_by(User.created_at.asc()))
    return [
        {
            "id": str(u.id),
            "username": u.username,
            "display_name": u.display_name,
            "is_admin": u.is_admin,
            "is_active": u.is_active,
            "created_at": u.created_at.isoformat(),
        }
        for u in res.scalars().all()
    ]


@router.post("/users")
async def create_user(
    payload: CreateUserPayload,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    username = payload.username.strip().lower()
    existing = await db.execute(select(User).where(User.username == username))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Username already exists")
    user = User(
        username=username,
        display_name=payload.display_name.strip(),
        password_hash=hash_password(payload.password),
        is_admin=payload.is_admin,
        is_active=True,
    )
    db.add(user)
    await db.commit()
    return {
        "id": str(user.id),
        "username": user.username,
        "display_name": user.display_name,
        "is_admin": user.is_admin,
        "is_active": user.is_active,
        "created_at": user.created_at.isoformat(),
    }


@router.delete("/users/{target_user_id}")
async def delete_user(
    target_user_id: uuid.UUID,
    admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    if target_user_id == admin.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot delete your own admin account",
        )
    target = await db.get(User, target_user_id)
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    await db.delete(target)
    await db.commit()
    return {"ok": True}
