"""版本快照与差异：快照保留原句与有意义的数组顺序，diff 按稳定 ID 对齐逐段差异。

- :func:`snapshot` 返回新对象（与输入对象图无共享），重复计算结果一致；
- :func:`diff` 以稳定 ID 对齐，不按位置匹配，因此重编号（displayNumber 变化）
  不会让段落错位或丢失归属；数组顺序属于有意义状态，纯重排以 ``order`` 伪字段呈现；
- 摘要取规范化 JSON 的 SHA-256（键升序、紧凑分隔、UTF-8、禁用 NaN），见 CONTRACTS.md。
"""

import copy
import hashlib
import json
from dataclasses import dataclass
from typing import Any

from lib.writing.model import SCHEMA_VERSION, Episode, Project, Role, Scene, Segment

_LEVEL_FIELDS: dict[str, tuple[str, ...]] = {
    "episode": ("displayNumber", "title"),
    "scene": ("heading",),
    "segment": ("kind", "speakerId", "soundType", "label", "parenthetical", "text"),
    "role": ("name",),
}


@dataclass(frozen=True)
class Snapshot:
    """版本快照：内容副本 + 规范化摘要。"""

    episodes: tuple[Episode, ...]
    roles: tuple[Role, ...]
    digest: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "schemaVersion": SCHEMA_VERSION,
            "digest": self.digest,
            "episodes": [item.to_dict() for item in self.episodes],
            "roles": [item.to_dict() for item in self.roles],
        }


@dataclass(frozen=True)
class DiffEntry:
    """逐段差异条目：按稳定 ID 对齐的 added / removed / changed。"""

    level: str
    object_id: str
    status: str
    changes: dict[str, dict[str, Any]]

    def to_dict(self) -> dict[str, Any]:
        return {"level": self.level, "objectId": self.object_id, "status": self.status, "changes": self.changes}


@dataclass(frozen=True)
class DiffResult:
    """差异结果：条目按层级与文档顺序排列，重复计算结果一致。"""

    entries: tuple[DiffEntry, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {"schemaVersion": SCHEMA_VERSION, "entries": [item.to_dict() for item in self.entries]}


def _canonical_digest(payload: dict[str, Any]) -> str:
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def snapshot(script: Project) -> Snapshot:
    """生成版本快照：保留原句和有意义的数组顺序，返回全新对象。"""
    copied = copy.deepcopy(script)
    payload = {
        "episodes": [item.to_dict() for item in copied.episodes],
        "roles": [item.to_dict() for item in copied.roles],
        "warnings": [item.to_dict() for item in copied.warnings],
    }
    return Snapshot(episodes=copied.episodes, roles=copied.roles, digest=_canonical_digest(payload))


def _episode_fields(item: Episode) -> dict[str, Any]:
    return {"displayNumber": item.display_number, "title": item.title}


def _scene_fields(item: Scene) -> dict[str, Any]:
    return {"heading": item.heading}


def _segment_fields(item: Segment) -> dict[str, Any]:
    return {
        "kind": item.kind,
        "speakerId": item.speaker_id,
        "soundType": item.sound_type,
        "label": item.label,
        "parenthetical": item.parenthetical,
        "text": item.text,
    }


def _role_fields(item: Role) -> dict[str, Any]:
    return {"name": item.name}


def _flatten(snap: Snapshot) -> dict[str, list[dict[str, Any]]]:
    """按层级摊平为 [{id, parent, fields}]，顺序即文档顺序。"""
    levels: dict[str, list[dict[str, Any]]] = {"episode": [], "scene": [], "segment": [], "role": []}
    for episode in snap.episodes:
        levels["episode"].append({"id": episode.episode_id, "parent": None, "fields": _episode_fields(episode)})
        for scene in episode.scenes:
            levels["scene"].append({"id": scene.scene_id, "parent": episode.episode_id, "fields": _scene_fields(scene)})
            for segment in scene.segments:
                levels["segment"].append(
                    {"id": segment.segment_id, "parent": scene.scene_id, "fields": _segment_fields(segment)}
                )
    for role in snap.roles:
        levels["role"].append({"id": role.role_id, "parent": None, "fields": _role_fields(role)})
    return levels


def _order_shifts(items_a: list[dict[str, Any]], items_b: list[dict[str, Any]]) -> dict[str, tuple[int, int]]:
    """纯重排检测：同父级下共同 ID 的相对顺序变化，给出各自的相对位置。"""
    shifts: dict[str, tuple[int, int]] = {}
    parents = {item["parent"] for item in items_a} | {item["parent"] for item in items_b}
    ids_a = {item["id"] for item in items_a}
    ids_b = {item["id"] for item in items_b}
    for parent in parents:
        common_a = [item["id"] for item in items_a if item["parent"] == parent and item["id"] in ids_b]
        common_b = [item["id"] for item in items_b if item["parent"] == parent and item["id"] in ids_a]
        if common_a == common_b:
            continue
        position_a = {object_id: index for index, object_id in enumerate(common_a)}
        position_b = {object_id: index for index, object_id in enumerate(common_b)}
        for object_id in common_a:
            if position_a[object_id] != position_b[object_id]:
                shifts[object_id] = (position_a[object_id], position_b[object_id])
    return shifts


def _diff_level(level: str, items_a: list[dict[str, Any]], items_b: list[dict[str, Any]]) -> list[DiffEntry]:
    fields = _LEVEL_FIELDS[level]
    by_id_a = {item["id"]: item for item in items_a}
    shifts = _order_shifts(items_a, items_b)
    entries: list[DiffEntry] = []
    for item in items_b:
        object_id = item["id"]
        before = by_id_a.get(object_id)
        if before is None:
            changes = {name: {"from": None, "to": item["fields"].get(name)} for name in fields}
            entries.append(DiffEntry(level=level, object_id=object_id, status="added", changes=changes))
            continue
        changes = {
            name: {"from": before["fields"].get(name), "to": item["fields"].get(name)}
            for name in fields
            if before["fields"].get(name) != item["fields"].get(name)
        }
        if object_id in shifts:
            changes["order"] = {"from": shifts[object_id][0], "to": shifts[object_id][1]}
        if changes:
            entries.append(DiffEntry(level=level, object_id=object_id, status="changed", changes=changes))
    for item in items_a:
        if item["id"] not in {other["id"] for other in items_b}:
            changes = {name: {"from": item["fields"].get(name), "to": None} for name in fields}
            entries.append(DiffEntry(level=level, object_id=item["id"], status="removed", changes=changes))
    return entries


def diff(a: Snapshot | Project, b: Snapshot | Project) -> DiffResult:
    """按稳定 ID 对齐逐段差异；相同快照返回空差异，重复计算结果一致。"""
    snap_a = a if isinstance(a, Snapshot) else snapshot(a)
    snap_b = b if isinstance(b, Snapshot) else snapshot(b)
    if snap_a.digest == snap_b.digest:
        return DiffResult(())
    levels_a = _flatten(snap_a)
    levels_b = _flatten(snap_b)
    entries: list[DiffEntry] = []
    for level in ("episode", "scene", "segment", "role"):
        entries.extend(_diff_level(level, levels_a[level], levels_b[level]))
    return DiffResult(tuple(entries))
