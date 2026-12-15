"""FastAPI authentication and setup state dependencies."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import Cookie, Depends, Header, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_db
from app.models import ApiToken, SystemSetting, User, UserSession
from app.security import hash_token, parse_basic_auth_token

SESSION_COOKIE_NAME = "ytdlhost_session"


async def is_setup_completed(db: AsyncSession) -> bool:
    setting = await db.get(SystemSetting, "setup_completed")
    if setting and isinstance(setting.value, dict) and setting.value.get("completed") is True:
        return True
    count_res = await db.execute(select(func.count(User.id)))
    return (count_res.scalar_one() or 0) > 0


async def _resolve_user_from_credentials(
    db: AsyncSession,
    session_cookie: str | None,
    authorization: str | None,
    query_token: str | None,
) -> tuple[User | None, UserSession | None, ApiToken | None]:
    settings = get_settings()
    now = datetime.now(timezone.utc)

    # 1. Check Bearer API token or ?token=... (useful for Android Tasker, curl, HLS/media players)
    scheme, bearer = parse_basic_auth_token(authorization)
    raw_token = bearer if scheme == "bearer" and bearer else query_token
    if raw_token:
        thash = hash_token(raw_token, settings.secret_key)
        res = await db.execute(
            select(ApiToken, User)
            .join(User, User.id == ApiToken.user_id)
            .where(ApiToken.token_hash == thash, User.is_active.is_(True))
        )
        row = res.first()
        if row:
            api_token, user = row
            api_token.last_used_at = now
            await db.commit()
            return user, None, api_token

        # Also allow session token via Bearer/query if needed
        sess_res = await db.execute(
            select(UserSession, User)
            .join(User, User.id == UserSession.user_id)
            .where(
                UserSession.token_hash == thash,
                UserSession.expires_at > now,
                User.is_active.is_(True),
            )
        )
        srow = sess_res.first()
        if srow:
            sess, user = srow
            sess.last_seen_at = now
            await db.commit()
            return user, sess, None

    # 2. Check HttpOnly session cookie
    if session_cookie:
        shash = hash_token(session_cookie, settings.secret_key)
        res = await db.execute(
            select(UserSession, User)
            .join(User, User.id == UserSession.user_id)
            .where(
                UserSession.token_hash == shash,
                UserSession.expires_at > now,
                User.is_active.is_(True),
            )
        )
        row = res.first()
        if row:
            sess, user = row
            # Throttle DB write for last_seen_at to once per 60s
            if (now - sess.last_seen_at).total_seconds() > 60:
                sess.last_seen_at = now
                await db.commit()
            return user, sess, None

    return None, None, None


async def get_optional_user(
    db: AsyncSession = Depends(get_db),
    session_cookie: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
) -> User | None:
    user, _, _ = await _resolve_user_from_credentials(db, session_cookie, authorization, token)
    return user


async def get_current_user(
    db: AsyncSession = Depends(get_db),
    session_cookie: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
) -> User:
    user, _, _ = await _resolve_user_from_credentials(db, session_cookie, authorization, token)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )
    return user


async def get_current_session(
    db: AsyncSession = Depends(get_db),
    session_cookie: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    authorization: str | None = Header(default=None),
) -> tuple[User, UserSession | None]:
    user, sess, _ = await _resolve_user_from_credentials(db, session_cookie, authorization, None)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )
    return user, sess


async def require_admin(user: User = Depends(get_current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access required",
        )
    return user
