import os
import uuid
from pathlib import Path

import httpx
import pytest

from app.config import get_settings
from app.db import get_engine, get_session_factory, init_db, reset_db_globals
from app.main import app
from app.models import Base, MediaItem, MediaTrack, User
from app.services.embeddings import build_media_search_text, compute_local_embedding


@pytest.fixture
async def pg_client(tmp_path: Path, monkeypatch):
    test_db_url = os.environ.get(
        "TEST_DATABASE_URL",
        "postgresql+asyncpg://ytdlhost:ytdlhost_dev@127.0.0.1:5433/ytdlhost",
    )
    media_root = tmp_path / "media"
    temp_root = tmp_path / "tmp"
    media_root.mkdir()
    temp_root.mkdir()

    monkeypatch.setenv("DATABASE_URL", test_db_url)
    monkeypatch.setenv("MEDIA_ROOT", str(media_root))
    monkeypatch.setenv("TEMP_ROOT", str(temp_root))
    monkeypatch.setenv("SECRET_KEY", "integration-test-secret-key-at-least-32-chars")
    monkeypatch.setenv("ENCRYPTION_KEY", "integration-test-encryption-key-32-chars")
    monkeypatch.setenv("COOKIE_SECURE", "false")

    get_settings.cache_clear()
    reset_db_globals()

    engine = get_engine()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await init_db()

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client, media_root

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await engine.dispose()
    reset_db_globals()
    get_settings.cache_clear()


async def test_full_end_to_end_api_flow(pg_client):
    client, media_root = pg_client

    # 1. Setup incomplete initially
    st = await client.get("/api/system/status")
    assert st.status_code == 200
    assert st.json()["setup_completed"] is False

    # 2. Test storage check during setup
    tst = await client.post("/api/setup/test-storage", json={"backend": "local"})
    assert tst.status_code == 200 and tst.json()["ok"] is True

    # 3. Complete setup wizard
    comp = await client.post(
        "/api/setup/complete",
        json={
            "username": "tekk",
            "display_name": "Tekk Admin",
            "password": "StrongPassword123!",
            "site_name": "TestVault",
        },
    )
    assert comp.status_code == 200
    assert comp.json()["user"]["username"] == "tekk"

    # Setup endpoint permanently locks once completed
    replay = await client.post(
        "/api/setup/complete",
        json={
            "username": "evil",
            "display_name": "Evil",
            "password": "StrongPassword123!",
        },
    )
    assert replay.status_code == 409

    # 4. Verify authenticated session, sessions list, and API token creation
    me = await client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["is_admin"] is True

    sessions_res = await client.get("/api/auth/sessions")
    assert sessions_res.status_code == 200 and len(sessions_res.json()) == 1

    tok_res = await client.post("/api/auth/tokens", json={"name": "Tasker Android"})
    assert tok_res.status_code == 200
    raw_token = tok_res.json()["token"]
    assert raw_token.startswith("ytdl_")

    # 5. Push Android cookies via Bearer API token (idempotent upsert)
    netscape_ck = "# Netscape HTTP Cookie File\n#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSAPISID\tval1\n"
    push1 = await client.post(
        "/api/cookies/push",
        headers={"Authorization": f"Bearer {raw_token}"},
        json={"raw_content": netscape_ck, "label": "Phone YT"},
    )
    assert push1.status_code == 200
    assert push1.json()["primary_domain"] == "youtube.com"
    assert push1.json()["has_auth_cookies"] is True

    # Upsert same label + domain
    push2 = await client.post(
        "/api/cookies/push",
        headers={"Authorization": f"Bearer {raw_token}"},
        json={"raw_content": netscape_ck, "label": "Phone YT"},
    )
    assert push2.status_code == 200
    assert push2.json()["id"] == push1.json()["id"]

    # 6. Seed a real ABR media item + files and verify pgvector semantic search, HLS & byte-range streaming
    media_id = uuid.uuid4()
    rel_dir = f"2026/12/{media_id}"
    full_dir = media_root / rel_dir
    (full_dir / "abr" / "v720").mkdir(parents=True)
    (full_dir / "abr" / "master.m3u8").write_text(
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,CODECS="avc1.6400-63,mp4a.40.2"\nv720/index.m3u8\n',
        encoding="utf-8",
    )
    (full_dir / "abr" / "v720" / "index.m3u8").write_text(
        '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4.0,\nseg_0000.m4s\n#EXT-X-ENDLIST\n',
        encoding="utf-8",
    )
    (full_dir / "abr" / "v720" / "init.mp4").write_bytes(b"FAKEINITMP4")
    (full_dir / "abr" / "v720" / "seg_0000.m4s").write_bytes(b"FAKEFMP4DATA0123456789")
    (full_dir / "video.mp4").write_bytes(b"0123456789ABCDEFGHIJ")

    factory = get_session_factory()
    async with factory() as db:
        from sqlalchemy import select
        u = (await db.execute(select(User).where(User.username == "tekk"))).scalar_one()
        stext = build_media_search_text(
            title="Synology NAS Docker HTTP3 Guide",
            uploader="HomeLab",
            extractor="youtube",
            description="Self hosting with Caddy and pgvector",
        )
        m = MediaItem(
            id=media_id,
            user_id=u.id,
            title="Synology NAS Docker HTTP3 Guide",
            description="Self hosting with Caddy and pgvector",
            uploader="HomeLab",
            source_url="https://youtube.com/watch?v=demo123",
            webpage_url="https://youtube.com/watch?v=demo123",
            extractor="youtube",
            provider_badge="YT",
            media_type="abr",
            duration_sec=120.0,
            width=1280,
            height=720,
            fps=30.0,
            vcodec="h264",
            acodec="aac",
            total_size_bytes=200,
            storage_backend="local",
            storage_dir=rel_dir,
            primary_file="abr/master.m3u8",
            download_file="video.mp4",
            abr_master_file="abr/master.m3u8",
            search_text=stext,
            embedding=compute_local_embedding(stext),
        )
        db.add(m)
        await db.flush()
        db.add(
            MediaTrack(
                media_id=m.id,
                track_type="abr_variant",
                label="720p",
                height=720,
                width=1280,
                fps=30.0,
                bitrate_kbps=2000,
                vcodec="h264",
                acodec="aac",
                file_path="abr/v720/index.m3u8",
                size_bytes=100,
            )
        )
        await db.commit()

    # Semantic search query
    search_res = await client.get("/api/media", params={"q": "Caddy Synology self hosting"})
    assert search_res.status_code == 200
    assert len(search_res.json()["items"]) == 1
    assert search_res.json()["items"][0]["id"] == str(media_id)

    # ABR master.m3u8 + segment byte-range streaming (verifies negative avc1 level sanitization too)
    abr_res = await client.get(f"/api/media/{media_id}/abr/master.m3u8")
    assert abr_res.status_code == 200
    assert "v720/index.m3u8" in abr_res.text
    assert "avc1.640028,mp4a.40.2" in abr_res.text
    assert "avc1.6400-63" not in abr_res.text

    range_res = await client.get(
        f"/api/media/{media_id}/stream",
        headers={"Range": "bytes=4-9"},
    )
    assert range_res.status_code == 206
    assert range_res.content == b"456789"
    assert range_res.headers["content-range"] == "bytes 4-9/20"

    # 7. Playlists CRUD
    pl = await client.post("/api/playlists", json={"name": "NAS Guides"})
    assert pl.status_code == 200
    pl_id = pl.json()["id"]
    add_pl = await client.post(
        f"/api/playlists/{pl_id}/items", json={"media_id": str(media_id)}
    )
    assert add_pl.status_code == 200

    # 8. Password-protected share link flow (without user auth)
    sh = await client.post(
        "/api/shares",
        json={
            "media_id": str(media_id),
            "custom_slug": "nas-demo",
            "password": "sharepass99",
            "allow_download": True,
        },
    )
    assert sh.status_code == 200

    # Fresh unauthenticated client simulating external recipient
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as anon:
        locked = await anon.get("/api/public/shares/nas-demo")
        assert locked.status_code == 200
        assert locked.json()["locked"] is True

        blocked = await anon.get("/api/public/shares/nas-demo/stream")
        assert blocked.status_code == 401

        unlocked = await anon.post(
            "/api/public/shares/nas-demo/unlock", json={"password": "sharepass99"}
        )
        assert unlocked.status_code == 200
        assert unlocked.json()["locked"] is False
        stoken = unlocked.json()["token"]

        pub_m3u8 = await anon.get(
            "/api/public/shares/nas-demo/abr/master.m3u8", params={"st": stoken}
        )
        assert pub_m3u8.status_code == 200
        assert f"v720/index.m3u8?st={stoken}" in pub_m3u8.text
        assert "avc1.640028,mp4a.40.2" in pub_m3u8.text
        assert "avc1.6400-63" not in pub_m3u8.text

        pub_child = await anon.get(
            "/api/public/shares/nas-demo/abr/v720/index.m3u8", params={"st": stoken}
        )
        assert pub_child.status_code == 200
        assert f'URI="init.mp4?st={stoken}"' in pub_child.text
        assert f"seg_0000.m4s?st={stoken}" in pub_child.text

        pub_init = await anon.get(
            "/api/public/shares/nas-demo/abr/v720/init.mp4", params={"st": stoken}
        )
        assert pub_init.status_code == 200
        assert pub_init.content == b"FAKEINITMP4"

        # Share-target POST server fallback
        redir = await anon.post(
            "/share-target",
            data={"url": "https://youtube.com/watch?v=test", "title": "Shared Clip"},
            follow_redirects=False,
        )
        assert redir.status_code == 303
        assert "shared" in redir.headers["location"] or "url=" in redir.headers["location"]

    # 9. Multi-user isolation & @admin separate "others" media view
    alice_res = await client.post(
        "/api/auth/users",
        json={
            "username": "alice",
            "display_name": "Alice Member",
            "password": "AlicePassword123!",
            "is_admin": False,
        },
    )
    assert alice_res.status_code == 200
    alice_id = uuid.UUID(alice_res.json()["id"])

    alice_media_id = uuid.uuid4()
    alice_rel_dir = f"2026/12/{alice_media_id}"
    alice_full_dir = media_root / alice_rel_dir
    alice_full_dir.mkdir(parents=True)
    (alice_full_dir / "clip.mp4").write_bytes(b"ALICEVIDEOBYTES")

    async with factory() as db:
        alice_stext = build_media_search_text(
            title="Alice Private Mountain Vlog",
            uploader="AliceCam",
            extractor="tiktok",
        )
        db.add(
            MediaItem(
                id=alice_media_id,
                user_id=alice_id,
                title="Alice Private Mountain Vlog",
                uploader="AliceCam",
                source_url="https://tiktok.com/@alice/video/1",
                webpage_url="https://tiktok.com/@alice/video/1",
                extractor="tiktok",
                provider_badge="TT",
                media_type="video",
                duration_sec=30.0,
                width=1080,
                height=1920,
                fps=30.0,
                vcodec="h264",
                acodec="aac",
                total_size_bytes=15,
                storage_backend="local",
                storage_dir=alice_rel_dir,
                primary_file="clip.mp4",
                download_file="clip.mp4",
                search_text=alice_stext,
                embedding=compute_local_embedding(alice_stext),
            )
        )
        await db.commit()

    # Admin's default own library does NOT mix Alice's video in, while reporting other_users_total=1
    own_res = await client.get("/api/media")
    assert own_res.status_code == 200
    own_json = own_res.json()
    assert [m["id"] for m in own_json["items"]] == [str(media_id)]
    assert own_json["other_users_total"] == 1
    assert len(own_json["owners"]) == 1
    assert own_json["owners"][0]["username"] == "alice"

    # Admin's separate "others" scope shows ONLY Alice's video with owner metadata and stream access
    others_res = await client.get("/api/media", params={"scope": "others"})
    assert others_res.status_code == 200
    others_items = others_res.json()["items"]
    assert len(others_items) == 1
    assert others_items[0]["id"] == str(alice_media_id)
    assert others_items[0]["owner_username"] == "alice"
    assert others_items[0]["is_own"] is False

    # Admin can stream, inspect, and update Alice's video directly
    alice_stream = await client.get(f"/api/media/{alice_media_id}/stream")
    assert alice_stream.status_code == 200
    assert alice_stream.content == b"ALICEVIDEOBYTES"

    alice_patch = await client.patch(
        f"/api/media/{alice_media_id}", json={"is_favorite": True}
    )
    assert alice_patch.status_code == 200
    assert alice_patch.json()["owner_username"] == "alice"
    assert alice_patch.json()["is_favorite"] is True

    # Non-admin Alice is strictly blocked from scope=others and from admin's media
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as alice_client:
        login_alice = await alice_client.post(
            "/api/auth/login",
            json={"username": "alice", "password": "AlicePassword123!"},
        )
        assert login_alice.status_code == 200

        alice_own = await alice_client.get("/api/media")
        assert alice_own.status_code == 200
        assert [m["id"] for m in alice_own.json()["items"]] == [str(alice_media_id)]

        alice_forbidden = await alice_client.get("/api/media", params={"scope": "others"})
        assert alice_forbidden.status_code == 403

        alice_blocked_stream = await alice_client.get(f"/api/media/{media_id}/stream")
        assert alice_blocked_stream.status_code == 404
