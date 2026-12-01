"""照片拍摄时间补写（P19-3）的**无库**契约测试。

`update_photo_time` 里唯一值得测的是"两个时间列怎么推导"——
那是纯数据变换，不需要真数据库。路由层的 200/404/422 由
`test_api_photos.py` 的集成用例守（数据库不可用时自动跳过）。
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.schemas.trip import PhotoTimeUpdate
from app.services.photo_library import update_photo_time

USER_ID = uuid.uuid4()
OTHER_ID = uuid.uuid4()
PHOTO_ID = uuid.uuid4()


class StubSession:
    """只实现 `get` / `flush`：服务函数不需要别的。"""

    def __init__(self, photo: object | None) -> None:
        self.photo = photo
        self.flushed = 0

    async def get(self, model: object, key: object) -> object | None:  # noqa: ARG002
        return self.photo

    async def flush(self) -> None:
        self.flushed += 1


def make_photo(user_id: uuid.UUID = USER_ID) -> SimpleNamespace:
    return SimpleNamespace(
        user_id=user_id,
        taken_at=None,
        taken_at_local=None,
    )


@pytest.mark.asyncio
async def test_aware_time_keeps_wall_clock_and_converts_to_utc() -> None:
    """带 +08:00：`taken_at` 换算成 UTC，`taken_at_local` 保留 09:30 的墙钟。"""
    photo = make_photo()
    session = StubSession(photo)

    result = await update_photo_time(
        session,  # type: ignore[arg-type]
        user_id=USER_ID,
        photo_id=PHOTO_ID,
        taken_at=datetime(2025, 10, 4, 9, 30, tzinfo=timezone(timedelta(hours=8))),
    )

    assert result is photo
    assert photo.taken_at == datetime(2025, 10, 4, 1, 30, tzinfo=UTC)
    assert photo.taken_at_local == datetime(2025, 10, 4, 9, 30)
    assert session.flushed == 1


@pytest.mark.asyncio
async def test_naive_time_degrades_like_photo_import() -> None:
    """无时区：`taken_at` 退化为"同一串数字 + UTC"，`taken_at_local` 同值。"""
    photo = make_photo()
    session = StubSession(photo)

    await update_photo_time(
        session,  # type: ignore[arg-type]
        user_id=USER_ID,
        photo_id=PHOTO_ID,
        taken_at=datetime(2025, 10, 4, 9, 30),
    )

    assert photo.taken_at == datetime(2025, 10, 4, 9, 30, tzinfo=UTC)
    assert photo.taken_at_local == datetime(2025, 10, 4, 9, 30)


@pytest.mark.asyncio
async def test_not_owner_returns_none_and_writes_nothing() -> None:
    photo = make_photo(user_id=OTHER_ID)
    session = StubSession(photo)

    result = await update_photo_time(
        session,  # type: ignore[arg-type]
        user_id=USER_ID,
        photo_id=PHOTO_ID,
        taken_at=datetime(2025, 10, 4, 9, 30, tzinfo=UTC),
    )

    assert result is None
    assert photo.taken_at is None
    assert session.flushed == 0


@pytest.mark.asyncio
async def test_missing_photo_returns_none() -> None:
    session = StubSession(None)
    result = await update_photo_time(
        session,  # type: ignore[arg-type]
        user_id=USER_ID,
        photo_id=PHOTO_ID,
        taken_at=datetime(2025, 10, 4, 9, 30, tzinfo=UTC),
    )
    assert result is None


def test_schema_accepts_iso_with_and_without_offset() -> None:
    aware = PhotoTimeUpdate.model_validate({"taken_at": "2025-10-04T09:30:00+08:00"})
    naive = PhotoTimeUpdate.model_validate({"taken_at": "2025-10-04T09:30:00"})
    assert aware.taken_at.utcoffset() is not None
    assert naive.taken_at.tzinfo is None


def test_schema_rejects_garbage() -> None:
    with pytest.raises(ValidationError):
        PhotoTimeUpdate.model_validate({"taken_at": "not-a-date"})
