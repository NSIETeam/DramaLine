"""AXIS-001：米制场景白模、开口/锚点、引用闭合与视线冲突的纯领域规则。"""

import copy
import hashlib
import json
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


def _normalize_number(value: int | float) -> int | float:
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _normalize_tree(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: _normalize_tree(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_normalize_tree(item) for item in value]
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return _normalize_number(value)
    return value


def _digest(value: Any) -> str:
    normalized = _normalize_tree(value)
    text = json.dumps(normalized, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _vec3(value: Any, path: str, object_id: str, *, positive: bool = False) -> list[int | float]:
    if not isinstance(value, list) or len(value) != 3:
        raise DirectorError(
            "invalid_vector", f"对象 {object_id} 的坐标必须是 [x,y,z]", path=path, affected_ids=[object_id]
        )
    result: list[int | float] = []
    for index, item in enumerate(value):
        if isinstance(item, bool) or not isinstance(item, (int, float)) or not math.isfinite(item):
            raise DirectorError(
                "invalid_number",
                f"对象 {object_id} 的坐标必须为有限数值",
                path=f"{path}[{index}]",
                affected_ids=[object_id],
            )
        if positive and item <= 0:
            raise DirectorError(
                "invalid_size",
                f"对象 {object_id} 的尺寸必须为正",
                path=f"{path}[{index}]",
                affected_ids=[object_id],
            )
        result.append(_normalize_number(item))
    return result


def _object_id(item: Any, path: str, seen: set[str], kind: str) -> str:
    if not isinstance(item, dict):
        raise DirectorError("invalid_layout", f"{kind} 项必须是对象", path=path)
    object_id = item.get("id")
    if not isinstance(object_id, str) or not object_id.strip():
        raise DirectorError("invalid_layout", f"{kind} 缺少稳定 id", path=f"{path}.id")
    object_id = object_id.strip()
    if object_id in seen:
        raise DirectorError("duplicate_id", f"重复的对象 ID：{object_id}", path=f"{path}.id", affected_ids=[object_id])
    seen.add(object_id)
    return object_id


def _validate_camera_keys(raw: Any, path: str) -> list[dict[str, Any]]:
    if not isinstance(raw, list) or not raw:
        raise DirectorError("invalid_camera", "相机轨迹必须是非空数组", path=path)
    result: list[dict[str, Any]] = []
    last_time = -1
    for index, key in enumerate(raw):
        key_path = f"{path}[{index}]"
        if not isinstance(key, dict):
            raise DirectorError("invalid_camera", "相机关键帧必须是对象", path=key_path)
        time_ms = key.get("timeMs")
        if not isinstance(time_ms, int) or isinstance(time_ms, bool) or time_ms < 0:
            raise DirectorError("invalid_camera", "timeMs 必须是非负整数", path=f"{key_path}.timeMs")
        if time_ms <= last_time:
            raise DirectorError("invalid_camera", "相机 timeMs 必须严格递增", path=f"{key_path}.timeMs")
        last_time = time_ms
        eye = _vec3(key.get("eye"), f"{key_path}.eye", "camera")
        target = _vec3(key.get("target"), f"{key_path}.target", "camera")
        if eye == target:
            raise DirectorError("zero_vector", "相机视线向量不能为零向量", path=f"{key_path}.target")
        fov = key.get("verticalFovDeg")
        if isinstance(fov, bool) or not isinstance(fov, (int, float)) or not math.isfinite(fov) or not 0 < fov < 180:
            raise DirectorError(
                "invalid_camera", "verticalFovDeg 必须在 (0, 180) 内", path=f"{key_path}.verticalFovDeg"
            )
        result.append(
            {
                "timeMs": time_ms,
                "eye": eye,
                "target": target,
                "verticalFovDeg": _normalize_number(fov),
            }
        )
    return result


def _east_door_x(openings: list[dict[str, Any]], room_size: list[int | float]) -> int | float | None:
    half_x = room_size[0] / 2
    for opening in openings:
        if opening["id"] == "east-door" and opening["center"][0] == half_x:
            return _normalize_number(opening["center"][0])
    for opening in openings:
        width, height, depth = opening["size"]
        if width < height and width < depth and opening["center"][0] == half_x:
            return _normalize_number(opening["center"][0])
    return None


def _validate_geometry(layout: dict[str, Any]) -> dict[str, Any]:
    layout_id = layout.get("layoutId")
    if not isinstance(layout_id, str) or not layout_id.strip():
        raise DirectorError("invalid_layout", "layoutId 必须是非空字符串", path="layout.layoutId")
    revision = layout.get("revision")
    if not isinstance(revision, int) or isinstance(revision, bool) or revision < 1:
        raise DirectorError("invalid_layout", "revision 必须是正整数", path="layout.revision")
    axes = layout.get("axes", ["east", "up", "south"])
    if axes != ["east", "up", "south"]:
        raise DirectorError("invalid_axes", "坐标系必须为右手系 [east, up, south]", path="layout.axes")
    if layout.get("unit", "m") != "m":
        raise DirectorError("unsupported_unit", "长度单位仅支持米", path="layout.unit")
    room_size = _vec3(layout.get("size"), "layout.size", layout_id.strip(), positive=True)

    seen: set[str] = set()
    boxes: list[dict[str, Any]] = []
    raw_boxes = layout.get("boxes", [])
    if not isinstance(raw_boxes, list):
        raise DirectorError("invalid_layout", "boxes 必须是数组", path="layout.boxes")
    for index, raw in enumerate(raw_boxes):
        path = f"layout.boxes[{index}]"
        object_id = _object_id(raw, path, seen, "box")
        center = _vec3(raw.get("center"), f"{path}.center", object_id)
        size = _vec3(raw.get("size"), f"{path}.size", object_id, positive=True)
        boxes.append({"id": object_id, "center": center, "size": size})

    openings: list[dict[str, Any]] = []
    raw_openings = layout.get("openings", [])
    if not isinstance(raw_openings, list):
        raise DirectorError("invalid_layout", "openings 必须是数组", path="layout.openings")
    bounds = [room_size[0] / 2, room_size[1], room_size[2] / 2]
    for index, raw in enumerate(raw_openings):
        path = f"layout.openings[{index}]"
        object_id = _object_id(raw, path, seen, "opening")
        center = _vec3(raw.get("center"), f"{path}.center", object_id)
        size = _vec3(raw.get("size"), f"{path}.size", object_id, positive=True)
        for axis, (coordinate, limit) in enumerate(zip(center, bounds, strict=True)):
            low = 0 if axis == 1 else -limit
            if not low <= coordinate <= limit:
                raise DirectorError(
                    "opening_out_of_bounds",
                    f"开口 {object_id} 超出房间边界",
                    path=f"{path}.center[{axis}]",
                    affected_ids=[object_id],
                )
        openings.append({"id": object_id, "center": center, "size": size})

    lights: list[dict[str, Any]] = []
    raw_lights = layout.get("lights", [])
    if not isinstance(raw_lights, list):
        raise DirectorError("invalid_layout", "lights 必须是数组", path="layout.lights")
    for index, raw in enumerate(raw_lights):
        path = f"layout.lights[{index}]"
        object_id = _object_id(raw, path, seen, "light")
        position = _vec3(raw.get("position"), f"{path}.position", object_id)
        lights.append({"id": object_id, "position": position})

    blocking_ids: set[str] = set()
    blocking: list[dict[str, Any]] = []
    raw_blocking = layout.get("blocking", [])
    if not isinstance(raw_blocking, list):
        raise DirectorError("invalid_layout", "blocking 必须是数组", path="layout.blocking")
    for index, raw in enumerate(raw_blocking):
        path = f"layout.blocking[{index}]"
        actor_id = _object_id(raw, path, blocking_ids, "blocking")
        height = raw.get("height")
        radius = raw.get("radius")
        for field_name, value in (("height", height), ("radius", radius)):
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise DirectorError(
                    "invalid_number",
                    f"角色 {actor_id} 的 {field_name} 必须为有限数值",
                    path=f"{path}.{field_name}",
                    affected_ids=[actor_id],
                )
            if value <= 0:
                raise DirectorError(
                    "invalid_size",
                    f"角色 {actor_id} 的 {field_name} 必须为正",
                    path=f"{path}.{field_name}",
                    affected_ids=[actor_id],
                )
        raw_keys = raw.get("keys")
        if not isinstance(raw_keys, list) or not raw_keys:
            raise DirectorError(
                "invalid_keys", f"角色 {actor_id} 缺少 blocking keys", path=f"{path}.keys", affected_ids=[actor_id]
            )
        keys: list[dict[str, Any]] = []
        last_time = -1
        for key_index, key in enumerate(raw_keys):
            key_path = f"{path}.keys[{key_index}]"
            if not isinstance(key, dict):
                raise DirectorError("invalid_keys", "key 必须是对象", path=key_path, affected_ids=[actor_id])
            time_ms = key.get("timeMs")
            if not isinstance(time_ms, int) or isinstance(time_ms, bool) or time_ms < 0:
                raise DirectorError(
                    "invalid_keys", "timeMs 必须是非负整数", path=f"{key_path}.timeMs", affected_ids=[actor_id]
                )
            if time_ms <= last_time:
                raise DirectorError(
                    "invalid_keys", "blocking timeMs 必须严格递增", path=f"{key_path}.timeMs", affected_ids=[actor_id]
                )
            last_time = time_ms
            position = _vec3(key.get("position"), f"{key_path}.position", actor_id)
            gaze = key.get("gazeTargetId")
            if gaze is not None and (not isinstance(gaze, str) or not gaze.strip()):
                raise DirectorError(
                    "invalid_keys",
                    "gazeTargetId 必须是字符串或 null",
                    path=f"{key_path}.gazeTargetId",
                    affected_ids=[actor_id],
                )
            keys.append(
                {
                    "timeMs": time_ms,
                    "position": position,
                    "height": _normalize_number(height),
                    "gazeTargetId": gaze.strip() if isinstance(gaze, str) else None,
                }
            )
        blocking.append(
            {
                "id": actor_id,
                "height": _normalize_number(height),
                "radius": _normalize_number(radius),
                "keys": keys,
            }
        )

    for index, actor in enumerate(blocking):
        for key_index, key in enumerate(actor["keys"]):
            target = key["gazeTargetId"]
            if target is not None and target not in blocking_ids:
                raise DirectorError(
                    "unresolved_reference",
                    f"角色 {actor['id']} 引用了不存在的人物 {target}",
                    path=f"layout.blocking[{index}].keys[{key_index}].gazeTargetId",
                    affected_ids=[target],
                )

    events: list[dict[str, Any]] = []
    raw_events = layout.get("events", [])
    if not isinstance(raw_events, list):
        raise DirectorError("invalid_layout", "events 必须是数组", path="layout.events")
    for index, raw in enumerate(raw_events):
        path = f"layout.events[{index}]"
        if not isinstance(raw, dict):
            raise DirectorError("invalid_layout", "事件必须是对象", path=path)
        event_id = raw.get("eventId")
        if not isinstance(event_id, str) or not event_id.strip():
            raise DirectorError("invalid_layout", "事件缺少 eventId", path=f"{path}.eventId")
        time_ms = raw.get("timeMs")
        if not isinstance(time_ms, int) or isinstance(time_ms, bool) or time_ms < 0:
            raise DirectorError("invalid_events", "事件 timeMs 必须是非负整数", path=f"{path}.timeMs")
        for field_name in ("previousOwner", "owner"):
            holder = raw.get(field_name)
            if holder is not None and holder not in blocking_ids:
                raise DirectorError(
                    "unresolved_reference",
                    f"事件 {event_id} 引用了不存在的人物 {holder}",
                    path=f"{path}.{field_name}",
                    affected_ids=[str(holder)],
                )
        events.append(
            {
                "eventId": event_id.strip(),
                "timeMs": time_ms,
                "previousOwner": raw.get("previousOwner"),
                "owner": raw.get("owner"),
            }
        )

    camera: list[dict[str, Any]] = []
    if "camera" in layout:
        camera = _validate_camera_keys(layout.get("camera"), "layout.camera")
    variants = layout.get("variants", [])
    if variants is not None and not isinstance(variants, list):
        raise DirectorError("invalid_layout", "variants 必须是数组", path="layout.variants")
    for index, variant in enumerate(variants or []):
        if not isinstance(variant, dict) or not isinstance(variant.get("id"), str) or not variant["id"].strip():
            raise DirectorError("invalid_layout", "变体缺少 id", path=f"layout.variants[{index}].id")
        if "camera" in variant:
            _validate_camera_keys(variant.get("camera"), f"layout.variants[{index}].camera")

    return {
        "layoutId": layout_id.strip(),
        "revision": revision,
        "axes": ["east", "up", "south"],
        "size": room_size,
        "boxes": boxes,
        "openings": openings,
        "lights": lights,
        "blocking": blocking,
        "events": events,
        "camera": camera,
    }


def _validate_gazes(payload: dict[str, Any]) -> list[str]:
    pair = payload.get("pair")
    gazes = payload.get("gazes")
    if (
        not isinstance(pair, list)
        or len(pair) < 2
        or any(not isinstance(item, str) or not item.strip() for item in pair)
    ):
        raise DirectorError("invalid_pair", "pair 必须是至少两个镜号", path="pair")
    if not isinstance(gazes, list) or len(gazes) != len(pair):
        raise DirectorError("invalid_gaze", "gazes 必须与 pair 等长", path="gazes")
    allowed = {"左", "右", "上", "下", "neutral"}
    for index, gaze in enumerate(gazes):
        if gaze not in allowed:
            raise DirectorError("invalid_gaze", f"未知视线方向：{gaze}", path=f"gazes[{index}]")
    reverse = payload.get("reverse", False)
    if not isinstance(reverse, bool):
        raise DirectorError("invalid_reverse", "reverse 必须是布尔值", path="reverse")
    offstage = payload.get("offstage", [])
    if not isinstance(offstage, list) or any(not isinstance(item, str) for item in offstage):
        raise DirectorError("invalid_offstage", "offstage 必须是镜号数组", path="offstage")
    issues: list[str] = []
    if len(pair) == 2:
        first, second = pair
        if first in offstage or second in offstage:
            return issues
        if reverse and gazes[0] == gazes[1] and gazes[0] in {"左", "右"}:
            issues.append("gaze_conflict")
    return issues


def validate_layout(payload: Any) -> dict[str, Any]:
    """校验米制白模几何、唯一 ID、引用闭合与相邻镜头视线冲突。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "validate_layout 需要对象输入", path="$")
    layout: dict[str, Any] | None = None
    if isinstance(payload.get("layout"), dict):
        layout = payload["layout"]
    elif "layoutId" in payload and ("boxes" in payload or "size" in payload):
        layout = payload
    if layout is None and "pair" not in payload and "scene" not in payload:
        _validate_json(payload)
        raise DirectorError("missing_field", "缺少 layout 或 pair/scene 分析输入", path="layout")

    issues: list[str] = []
    shots: list[str] = []
    if "pair" in payload or "gazes" in payload:
        issues = _validate_gazes(payload)
        shots = list(payload.get("pair", []))

    if layout is None:
        analysis = {
            "scene": payload.get("scene"),
            "pair": payload.get("pair"),
            "gazes": payload.get("gazes"),
            "reverse": payload.get("reverse", False),
        }
        return _clone_json(
            {
                "valid": True,
                "digest": _digest(analysis),
                "issues": issues,
                "shots": shots,
            }
        )

    geometry_input = dict(layout)
    for key in ("blocking", "events", "camera", "variants"):
        if key not in geometry_input and key in payload:
            geometry_input[key] = payload[key]
    geometry = _validate_geometry(geometry_input)
    geometry["boxCount"] = len(geometry["boxes"])
    geometry["eastDoorCenterX"] = _east_door_x(geometry["openings"], geometry["size"])
    return _clone_json(
        {
            "valid": True,
            "digest": _digest(
                {
                    "layoutId": geometry["layoutId"],
                    "revision": geometry["revision"],
                    "axes": geometry["axes"],
                    "size": geometry["size"],
                    "boxes": sorted(geometry["boxes"], key=lambda item: item["id"]),
                    "openings": sorted(geometry["openings"], key=lambda item: item["id"]),
                    "lights": sorted(geometry["lights"], key=lambda item: item["id"]),
                    "blocking": sorted(
                        (
                            {
                                "id": actor["id"],
                                "height": actor["height"],
                                "radius": actor["radius"],
                                "keys": sorted(actor["keys"], key=lambda key: key["timeMs"]),
                            }
                            for actor in geometry["blocking"]
                        ),
                        key=lambda item: item["id"],
                    ),
                    "events": sorted(geometry["events"], key=lambda item: (item["timeMs"], item["eventId"])),
                    "camera": sorted(geometry["camera"], key=lambda item: item["timeMs"]),
                }
            ),
            "layoutId": geometry["layoutId"],
            "revision": geometry["revision"],
            "size": geometry["size"],
            "axes": geometry["axes"],
            "openings": geometry["openings"],
            "eastDoorCenterX": geometry["eastDoorCenterX"],
            "boxCount": geometry["boxCount"],
            "issues": issues,
            "shots": shots,
        }
    )
