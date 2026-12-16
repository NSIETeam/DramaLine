"""SET-001：地点母版分组、变体编号、锚点校验与参考集的纯领域规则。"""

import copy
import math
from typing import Any


class DirectorError(ValueError):
    """携带错误码、对象 ID 与字段路径的领域错误。"""

    def __init__(self, code, message, *, path=None, affected_ids=None, status=422):
        super().__init__(message)
        self.code = code
        self.message = message
        self.path = path
        self.affected_ids = list(affected_ids or [])
        self.status = status


def _validate_json(value, path="$"):
    if value is None or isinstance(value, (bool, str, int)):
        return
    if isinstance(value, float):
        if not math.isfinite(value):
            raise DirectorError("invalid_json", "数值必须有限", path=path)
        return
    if isinstance(value, list):
        for index, item in enumerate(value):
            _validate_json(item, f"{path}[{index}]")
        return
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise DirectorError("invalid_json", "对象键必须是字符串", path=path)
            _validate_json(item, f"{path}.{key}")
        return
    raise DirectorError("invalid_json", f"不支持的 JSON 类型：{type(value).__name__}", path=path)


def _clone_json(value: Any) -> Any:
    _validate_json(value)
    return copy.deepcopy(value)


_LIGHTING = {"夜": "夜间灯光", "日": "日间自然光", "白天": "日间自然光", "黄昏": "黄昏暖光", "晨": "清晨冷光"}


def _parse_location(raw: Any, path: str) -> tuple[str, str]:
    if not isinstance(raw, str) or not raw.strip():
        raise DirectorError("invalid_location", "地点必须是非空字符串", path=path)
    base, _, time = raw.strip().partition("@")
    base = base.strip()
    time = time.strip() or "默认"
    if not base:
        raise DirectorError("invalid_location", "地点母版名不能为空", path=path)
    return base, time


def _normalize_anchor(raw: Any, index: int) -> dict[str, Any]:
    path = f"anchors[{index}]"
    if isinstance(raw, str):
        if not raw.strip():
            raise DirectorError("invalid_anchor", "锚点名不能为空", path=path)
        return {"id": raw.strip(), "name": raw.strip(), "x": None, "y": None, "evidence": "declared"}
    if not isinstance(raw, dict):
        raise DirectorError("invalid_anchor", "锚点必须是名称或对象", path=path)
    anchor_id = raw.get("id")
    name = raw.get("name")
    if not isinstance(anchor_id, str) or not anchor_id.strip():
        raise DirectorError("invalid_anchor", "锚点缺少唯一 id", path=f"{path}.id")
    if not isinstance(name, str) or not name.strip():
        raise DirectorError("invalid_anchor", "锚点缺少名称", path=f"{path}.name")
    for axis in ("x", "y"):
        value = raw.get(axis)
        if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
            raise DirectorError("invalid_anchor", f"锚点 {axis} 必须是有限数值", path=f"{path}.{axis}")
        if value < 0 or value > 1:
            raise DirectorError("invalid_anchor", f"锚点 {axis} 必须归一化到 0..1", path=f"{path}.{axis}")
    evidence = raw.get("evidence")
    if evidence is None or (isinstance(evidence, str) and not evidence.strip()):
        raise DirectorError("invalid_anchor", "锚点必须携带证据", path=f"{path}.evidence")
    return {
        "id": anchor_id.strip(),
        "name": name.strip(),
        "x": float(raw["x"]),
        "y": float(raw["y"]),
        "evidence": copy.deepcopy(evidence),
    }


def group_sets(payload: Any) -> dict[str, Any]:
    """按规范地点 ID 分组并编号时间/灯光变体，校验锚点与反打机位。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "group_sets 需要对象输入", path="$")
    _validate_json(payload)
    for field in ("locations", "anchors"):
        if field not in payload:
            raise DirectorError("missing_field", f"缺少字段：{field}", path=field)
    raw_locations = payload["locations"]
    if not isinstance(raw_locations, list) or not raw_locations:
        raise DirectorError("invalid_locations", "locations 必须是非空数组", path="locations")
    raw_anchors = payload["anchors"]
    if not isinstance(raw_anchors, list):
        raise DirectorError("invalid_anchors", "anchors 必须是数组", path="anchors")
    if len(raw_anchors) < 2:
        raise DirectorError("insufficient_anchors", "主视图至少需要两个固定锚点", path="anchors")

    parsed: list[tuple[int, str, str]] = []
    seen_variants: set[tuple[str, str]] = set()
    for index, raw in enumerate(raw_locations):
        base, time = _parse_location(raw, f"locations[{index}]")
        key = (base, time)
        if key in seen_variants:
            continue
        seen_variants.add(key)
        parsed.append((index, base, time))

    bases: list[str] = []
    for _, base, _ in parsed:
        if base not in bases:
            bases.append(base)

    variant_details: list[dict[str, Any]] = []
    same_base: list[int] = []
    base_groups: dict[str, list[int]] = {}
    for index, base, time in parsed:
        base_groups.setdefault(base, []).append(index)
        variant_details.append(
            {
                "location": f"{base}@{time}" if time != "默认" else base,
                "base": base,
                "time": time,
                "lighting": _LIGHTING.get(time, f"{time}照明"),
                "replaces": "lighting" if len(base_groups[base]) >= 1 and base_groups[base][0] != index else "none",
            }
        )
    for base in bases:
        group = base_groups[base]
        if len(group) > 1:
            same_base.extend(group)

    anchors: list[dict[str, Any]] = []
    seen_anchor_ids: set[str] = set()
    for index, raw in enumerate(raw_anchors):
        anchor = _normalize_anchor(raw, index)
        if anchor["id"] in seen_anchor_ids:
            raise DirectorError(
                "duplicate_anchor",
                f"锚点 ID 重复：{anchor['id']}",
                path=f"anchors[{index}].id",
                affected_ids=[anchor["id"]],
            )
        seen_anchor_ids.add(anchor["id"])
        anchors.append(anchor)
    anchor_lookup = {anchor["name"]: anchor["id"] for anchor in anchors}
    anchor_lookup.update({anchor["id"]: anchor["id"] for anchor in anchors})

    views: list[dict[str, Any]] = []
    raw_shots = payload.get("shots", [])
    if raw_shots is None:
        raw_shots = []
    if not isinstance(raw_shots, list):
        raise DirectorError("invalid_shots", "shots 必须是数组", path="shots")
    for index, shot in enumerate(raw_shots):
        path = f"shots[{index}]"
        if not isinstance(shot, dict):
            raise DirectorError("invalid_shots", "镜头必须是对象", path=path)
        shot_id = shot.get("shotId")
        camera = shot.get("camera", "wide")
        if not isinstance(shot_id, str) or not shot_id.strip():
            raise DirectorError("invalid_shots", "镜头缺少 shotId", path=f"{path}.shotId")
        if not isinstance(camera, str) or not camera.strip():
            raise DirectorError("invalid_shots", "camera 必须是非空字符串", path=f"{path}.camera")
        required_raw = shot.get("requiredAnchors", [])
        if not isinstance(required_raw, list):
            raise DirectorError("invalid_shots", "requiredAnchors 必须是数组", path=f"{path}.requiredAnchors")
        missing: list[str] = []
        for anchor_name in required_raw:
            if not isinstance(anchor_name, str) or anchor_name not in anchor_lookup:
                missing.append(str(anchor_name))
        status = "ok" if not missing else "needs_review"
        views.append(
            {
                "shotId": shot_id.strip(),
                "camera": camera.strip(),
                "status": status,
                "missingAnchors": missing,
                "preserveLocked": bool(shot.get("locked", False)) and status == "needs_review",
                "anchorIds": [anchor_lookup[name] for name in required_raw if name in anchor_lookup],
            }
        )

    references = payload.get("references", [])
    if not isinstance(references, list) or any(not isinstance(item, str) for item in references):
        raise DirectorError("invalid_references", "references 必须是字符串数组", path="references")
    filtered_refs = list(references)
    if payload.get("outdoor"):
        filtered_refs = [item for item in filtered_refs if not item.startswith("灯铺")]

    return _clone_json(
        {
            "baseCount": len(bases),
            "variants": len(parsed),
            "sameBase": same_base,
            "bases": bases,
            "variantDetails": variant_details,
            "anchors": anchors,
            "views": views,
            "references": filtered_refs,
        }
    )
