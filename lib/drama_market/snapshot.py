"""榜单快照 schema（MKT-001）：校验、内容哈希幂等与剧×日轨迹记录模型。

- ``validate_snapshot`` 把一次观测规范化成快照对象：缺失数值记 ``null``、缺失枚举记 ``unknown``，
  不填零、不猜测；``heatUnit`` 与 ``heatValue`` 成对校验，heat / score / reservation 三种口径
  分开存、分开算，禁止混算。缺 ``launchDate`` 时 ``daysSinceLaunch`` 为 ``null``，该点不做同龄比较。
- ``snapshot_hash`` 取规范化 JSON（键升序、紧凑分隔、UTF-8、禁用 NaN）的 SHA-256；``append_snapshot``
  以内容哈希去重，快照列表 append-only：相同内容重复导入零变化，口径变更只影响新行、不改写历史。
- ``build_trajectory`` 按 ``daysSinceLaunch`` 同龄对齐排序，缺日保留空档、不补零、不插值；
  同名异剧按 ``seriesId`` 各自独立建轨迹，禁止按标题合并。

本模块只做纯函数与内存对象：禁止文件写入、UI、网络和真实计费。
"""

import copy
import hashlib
import json
import math
import re
from collections.abc import Iterable, Mapping, Sequence
from datetime import date, datetime
from typing import TypedDict

from lib.drama_market import DramaMarketError

SCHEMA_VERSION = 1

#: 三种计量口径：热度（热搜榜）、推荐分（推荐榜）、预约量（预约榜）。互不混算。
HEAT_UNITS = ("heat", "score", "reservation")
UNKNOWN_HEAT_UNIT = "unknown"
ALL_HEAT_UNITS = (*HEAT_UNITS, UNKNOWN_HEAT_UNIT)

#: 已知榜单对应的口径；未知榜单不做猜测，只校验声明口径自身合法。
CHART_HEAT_UNITS = {"hotSearch": "heat", "shortRank": "score", "reservation": "reservation"}

#: 快照对象的字段集合与固定输出顺序（外加 ``schemaVersion``）。
SNAPSHOT_FIELDS = (
    "source",
    "chart",
    "seriesId",
    "title",
    "observedAt",
    "rank",
    "heatValue",
    "heatUnit",
    "labelVersion",
    "firstSeenAt",
    "lastSeenAt",
    "episodeCount",
    "kind",
    "daysSinceLaunch",
    "tags",
)

#: ``validate_snapshot`` 接受的全部输入键：快照字段加 ``schemaVersion`` 与派生用的 ``launchDate``。
SNAPSHOT_PAYLOAD_FIELDS = frozenset((*SNAPSHOT_FIELDS, "schemaVersion", "launchDate"))

_REQUIRED_FIELDS = ("source", "chart", "seriesId", "title")
_DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")


class SnapshotError(DramaMarketError):
    """快照校验、哈希、追加或轨迹建模的领域错误。"""


class TrajectoryPoint(TypedDict):
    """剧×日轨迹点：与快照同口径，``daysSinceLaunch`` 为 ``null`` 时不做同龄比较。"""

    daysSinceLaunch: int | None
    rank: int | None
    heatValue: int | float | None
    heatUnit: str


class Trajectory(TypedDict):
    """按 ``daysSinceLaunch`` 同龄对齐的轨迹：缺日不补零，未对齐点单列保留。"""

    schemaVersion: int
    seriesId: str | None
    heatUnit: str
    points: list[TrajectoryPoint]
    unalignedPoints: list[TrajectoryPoint]


class SnapshotRecord(TypedDict):
    """规范化快照对象：缺失数值为 ``null``，缺失枚举为 ``unknown``。"""

    schemaVersion: int
    source: str
    chart: str
    seriesId: str
    title: str
    observedAt: str
    rank: int | None
    heatValue: int | float | None
    heatUnit: str
    labelVersion: int | None
    firstSeenAt: str
    lastSeenAt: str
    episodeCount: int | None
    kind: str
    daysSinceLaunch: int | None
    tags: list[str] | None


def _checked_datetime_text(value: object, *, object_id: str | int | None, field_path: str) -> str:
    """校验带 UTC 偏移的 ISO-8601 时间，返回原字符串（保留原句）。"""
    if not isinstance(value, str) or not value.strip():
        raise SnapshotError("时间字段必须是非空 ISO-8601 字符串", object_id=object_id, field_path=field_path)
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError as error:
        raise SnapshotError("时间字段无法按 ISO-8601 解析", object_id=object_id, field_path=field_path) from error
    if parsed.utcoffset() is None:
        raise SnapshotError("时间字段必须带 UTC 偏移，不猜测时区", object_id=object_id, field_path=field_path)
    return value


def _checked_int(value: object, *, object_id: str | int | None, field_path: str, minimum: int | None) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise SnapshotError("整数字段必须是整数，缺失记 null", object_id=object_id, field_path=field_path)
    if minimum is not None and value < minimum:
        raise SnapshotError(f"整数字段必须 >= {minimum}", object_id=object_id, field_path=field_path)
    return value


def _checked_heat_value(value: object, *, object_id: str | int | None, field_path: str) -> int | float | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise SnapshotError("heatValue 必须是有限数值，缺失记 null", object_id=object_id, field_path=field_path)
    if isinstance(value, float) and not math.isfinite(value):
        raise SnapshotError("heatValue 必须是有限数值，禁用 NaN/Inf", object_id=object_id, field_path=field_path)
    if value < 0:
        raise SnapshotError("heatValue 不接受负数", object_id=object_id, field_path=field_path)
    return value


def _checked_str(value: object, *, object_id: str | int | None, field_path: str, default: str | None = None) -> str:
    if value is None and default is not None:
        return default
    if not isinstance(value, str) or not value.strip():
        raise SnapshotError("字段必须是非空字符串", object_id=object_id, field_path=field_path)
    return value


def _normalize_heat(
    value: object, unit: object, *, object_id: str | int | None, path: str
) -> tuple[int | float | None, str]:
    """成对校验 ``heatValue`` 与 ``heatUnit``：口径缺失即 ``unknown``，禁止成对猜测。"""
    value_path = f"{path}heatValue"
    unit_path = f"{path}heatUnit"
    if unit is None:
        normalized_unit = UNKNOWN_HEAT_UNIT
    elif not isinstance(unit, str) or unit not in ALL_HEAT_UNITS:
        raise SnapshotError(f"heatUnit 只允许 {', '.join(ALL_HEAT_UNITS)}", object_id=object_id, field_path=unit_path)
    else:
        normalized_unit = unit
    heat_value = _checked_heat_value(value, object_id=object_id, field_path=value_path)
    if normalized_unit == UNKNOWN_HEAT_UNIT and heat_value is not None:
        raise SnapshotError(
            "heatUnit 为 unknown 时 heatValue 必须为 null，禁止猜测单位", object_id=object_id, field_path=unit_path
        )
    if normalized_unit in HEAT_UNITS and heat_value is None:
        raise SnapshotError(
            "声明口径时 heatValue 不可缺失，缺失口径置 unknown", object_id=object_id, field_path=value_path
        )
    return heat_value, normalized_unit


def validate_snapshot(payload: object) -> SnapshotRecord:
    """把一次观测规范化成快照对象；输入不被修改，未知键一律拒绝。

    必填字段为 source、chart、seriesId、title、observedAt；其余字段缺失时按契约记 ``null``
    或 ``unknown``，不填零。``launchDate`` 与 ``observedAt`` 同时存在时派生 ``daysSinceLaunch``。
    """
    if not isinstance(payload, Mapping):
        raise SnapshotError("快照输入必须是对象", field_path="")
    raw_series_id = payload.get("seriesId")
    object_id: str | int | None = raw_series_id if isinstance(raw_series_id, str) else None
    for key in payload:
        if key not in SNAPSHOT_PAYLOAD_FIELDS:
            raise SnapshotError("未知字段拒绝静默放行", object_id=object_id, field_path=str(key))
    schema_version = payload.get("schemaVersion", SCHEMA_VERSION)
    if isinstance(schema_version, bool) or not isinstance(schema_version, int) or schema_version != SCHEMA_VERSION:
        raise SnapshotError("schemaVersion 只允许 1", object_id=object_id, field_path="schemaVersion")
    source = _checked_str(payload.get("source"), object_id=object_id, field_path="source")
    chart = _checked_str(payload.get("chart"), object_id=object_id, field_path="chart")
    series_id = _checked_str(payload.get("seriesId"), object_id=object_id, field_path="seriesId")
    title = _checked_str(payload.get("title"), object_id=object_id, field_path="title")
    observed_at = _checked_datetime_text(payload.get("observedAt"), object_id=object_id, field_path="observedAt")

    rank = _checked_int(payload.get("rank"), object_id=object_id, field_path="rank", minimum=1)
    episode_count = _checked_int(payload.get("episodeCount"), object_id=object_id, field_path="episodeCount", minimum=0)
    label_version = _checked_int(payload.get("labelVersion"), object_id=object_id, field_path="labelVersion", minimum=1)
    heat_value, heat_unit = _normalize_heat(
        payload.get("heatValue"), payload.get("heatUnit"), object_id=object_id, path=""
    )
    if heat_unit in HEAT_UNITS:
        expected_unit = CHART_HEAT_UNITS.get(chart)
        if expected_unit is not None and expected_unit != heat_unit:
            raise SnapshotError(
                f"榜单 {chart} 的口径是 {expected_unit}，禁止混算为 {heat_unit}",
                object_id=object_id,
                field_path="heatUnit",
            )

    kind = _checked_str(payload.get("kind"), object_id=object_id, field_path="kind", default="unknown")
    tags_value = payload.get("tags")
    tags: list[str] | None
    if tags_value is None:
        tags = None
    elif not isinstance(tags_value, list):
        raise SnapshotError("tags 必须是字符串数组或 null", object_id=object_id, field_path="tags")
    else:
        tags = [
            _checked_str(tag, object_id=object_id, field_path=f"tags[{index}]") for index, tag in enumerate(tags_value)
        ]

    first_seen_raw = payload.get("firstSeenAt")
    last_seen_raw = payload.get("lastSeenAt")
    first_seen_at = (
        observed_at
        if first_seen_raw is None
        else _checked_datetime_text(first_seen_raw, object_id=object_id, field_path="firstSeenAt")
    )
    last_seen_at = (
        observed_at
        if last_seen_raw is None
        else _checked_datetime_text(last_seen_raw, object_id=object_id, field_path="lastSeenAt")
    )
    if datetime.fromisoformat(first_seen_at) > datetime.fromisoformat(last_seen_at):
        raise SnapshotError("firstSeenAt 不得晚于 lastSeenAt", object_id=object_id, field_path="lastSeenAt")

    days_since_launch = _checked_int(
        payload.get("daysSinceLaunch"), object_id=object_id, field_path="daysSinceLaunch", minimum=None
    )
    launch_date = payload.get("launchDate")
    if launch_date is not None:
        if not isinstance(launch_date, str) or not _DATE_RE.fullmatch(launch_date):
            raise SnapshotError("launchDate 必须是 YYYY-MM-DD 日期字符串", object_id=object_id, field_path="launchDate")
        try:
            parsed_launch = date.fromisoformat(launch_date)
        except ValueError as error:
            raise SnapshotError("launchDate 无法解析", object_id=object_id, field_path="launchDate") from error
        derived = (datetime.fromisoformat(observed_at).date() - parsed_launch).days
        if days_since_launch is not None and days_since_launch != derived:
            raise SnapshotError(
                "daysSinceLaunch 与 launchDate、observedAt 派生结果不一致",
                object_id=object_id,
                field_path="daysSinceLaunch",
            )
        days_since_launch = derived

    return SnapshotRecord(
        schemaVersion=SCHEMA_VERSION,
        source=source,
        chart=chart,
        seriesId=series_id,
        title=title,
        observedAt=observed_at,
        rank=rank,
        heatValue=heat_value,
        heatUnit=heat_unit,
        labelVersion=label_version,
        firstSeenAt=first_seen_at,
        lastSeenAt=last_seen_at,
        episodeCount=episode_count,
        kind=kind,
        daysSinceLaunch=days_since_launch,
        tags=tags,
    )


def snapshot_hash(snapshot: object) -> str:
    """快照内容摘要：规范化 JSON（键升序、紧凑分隔、UTF-8、禁用 NaN）的 SHA-256。"""
    if not isinstance(snapshot, Mapping):
        raise SnapshotError("快照必须是对象", field_path="")
    try:
        canonical = json.dumps(snapshot, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError) as error:
        raise SnapshotError("快照无法规范化为有限数值 JSON", field_path="") from error
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def append_snapshot(snapshots: Sequence[object], snapshot: object) -> tuple[list[dict[str, object]], bool]:
    """append-only 追加快照：返回（新列表, 是否有变化）。

    内容哈希相同的重复导入返回 ``False`` 且列表零变化；已有行永不被改写，口径变更只影响新行。
    """
    normalized: list[Mapping[str, object]] = []
    for index, item in enumerate(snapshots):
        if not isinstance(item, Mapping):
            raise SnapshotError("快照必须是对象", object_id=index, field_path=f"snapshots[{index}]")
        normalized.append(item)
    if not isinstance(snapshot, Mapping):
        raise SnapshotError("快照必须是对象", field_path="snapshot")
    digest = snapshot_hash(snapshot)
    kept = copy.deepcopy([dict(item) for item in normalized])
    for item in normalized:
        if snapshot_hash(item) == digest:
            return kept, False
    kept.append(copy.deepcopy(dict(snapshot)))
    return kept, True


def derive_series_id(batch_id: object, row_number: object) -> str:
    """来源没有稳定 ID 时，按导入批次与行号生成独立 seriesId；标题不参与，同名异剧不合并。"""
    if not isinstance(batch_id, str) or not batch_id.strip():
        raise SnapshotError("batch_id 必须是非空字符串", field_path="batchId")
    if isinstance(row_number, bool) or not isinstance(row_number, int) or row_number < 1:
        raise SnapshotError("row_number 必须是从 1 开始的整数", field_path="rowNumber")
    return f"{batch_id}:row{row_number}"


def _point_sort_key(point: TrajectoryPoint) -> tuple[int, int, int, int | float]:
    rank = point["rank"]
    heat_value = point["heatValue"]
    return (
        0 if rank is not None else 1,
        rank if rank is not None else 0,
        0 if heat_value is not None else 1,
        heat_value if heat_value is not None else 0,
    )


def build_trajectory(points: Iterable[object]) -> Trajectory:
    """按 ``daysSinceLaunch`` 同龄对齐排序建轨迹；缺日不补零，返回新对象、重复计算结果一致。

    输入点可以是完整快照对象（只取轨迹字段）。``seriesId`` 不一致的点拒绝合并（同名异剧不合并），
    heat / score / reservation 三种口径混用拒绝；``daysSinceLaunch`` 为 ``null`` 的点不做同龄比较。
    """
    normalized: list[tuple[TrajectoryPoint, bool]] = []
    series_ids: list[str] = []
    for index, point in enumerate(points):
        path = f"points[{index}]"
        if not isinstance(point, Mapping):
            raise SnapshotError("轨迹点必须是对象", object_id=index, field_path=path)
        series_id = point.get("seriesId")
        if series_id is not None:
            if not isinstance(series_id, str) or not series_id.strip():
                raise SnapshotError("seriesId 必须是非空字符串", object_id=index, field_path=f"{path}.seriesId")
            if series_id not in series_ids:
                series_ids.append(series_id)
        days = _checked_int(
            point.get("daysSinceLaunch"), object_id=index, field_path=f"{path}.daysSinceLaunch", minimum=None
        )
        rank = _checked_int(point.get("rank"), object_id=index, field_path=f"{path}.rank", minimum=1)
        heat_value, heat_unit = _normalize_heat(
            point.get("heatValue"), point.get("heatUnit"), object_id=index, path=f"{path}."
        )
        normalized.append(
            (
                TrajectoryPoint(daysSinceLaunch=days, rank=rank, heatValue=heat_value, heatUnit=heat_unit),
                days is not None,
            )
        )
    if len(series_ids) > 1:
        raise SnapshotError(
            f"同名异剧不合并，轨迹只属于一个 seriesId：{', '.join(sorted(series_ids))}",
            object_id=sorted(series_ids)[0],
            field_path="points[].seriesId",
        )
    calibers = sorted({point["heatUnit"] for point, _ in normalized if point["heatUnit"] != UNKNOWN_HEAT_UNIT})
    if len(calibers) > 1:
        raise SnapshotError(
            f"三种口径禁止混算：{', '.join(calibers)}",
            object_id=series_ids[0] if series_ids else None,
            field_path="points[].heatUnit",
        )
    aligned = [point for point, is_aligned in normalized if is_aligned]
    aligned.sort(
        key=lambda point: (
            point["daysSinceLaunch"] if point["daysSinceLaunch"] is not None else 0,
            *_point_sort_key(point),
        )
    )
    unaligned = [point for point, is_aligned in normalized if not is_aligned]
    unaligned.sort(key=_point_sort_key)
    return Trajectory(
        schemaVersion=SCHEMA_VERSION,
        seriesId=series_ids[0] if series_ids else None,
        heatUnit=calibers[0] if calibers else UNKNOWN_HEAT_UNIT,
        points=aligned,
        unalignedPoints=unaligned,
    )
