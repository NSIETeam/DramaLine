"""WARD-001：按本集镜序解析造型闭区间、层级优先级与冲突的纯领域规则。"""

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


_PRIORITY = {"scene": 1, "shot": 2}


def _validate_look(look: Any, path: str) -> str:
    if not isinstance(look, str) or not look.strip():
        raise DirectorError("invalid_look", "造型名必须是非空字符串", path=path)
    return look.strip()


def resolve_wardrobe(payload: Any) -> dict[str, Any]:
    """按镜头顺序映射起止镜号到闭区间索引，镜头级覆盖优先于场次，最后回退基础造型。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "resolve_wardrobe 需要对象输入", path="$")
    _validate_json(payload)
    for field in ("role", "shots", "look", "range"):
        if field not in payload:
            raise DirectorError("missing_field", f"缺少字段：{field}", path=field)
    role = payload["role"]
    if not isinstance(role, str) or not role.strip():
        raise DirectorError("invalid_role", "role 必须是非空字符串", path="role")
    shots = payload["shots"]
    if not isinstance(shots, list) or any(not isinstance(shot, str) or not shot.strip() for shot in shots):
        raise DirectorError("invalid_shots", "shots 必须是镜号字符串数组", path="shots")
    if len(set(shots)) != len(shots):
        raise DirectorError("duplicate_shot", "shots 存在重复镜号", path="shots")
    index_by_shot = {shot: index for index, shot in enumerate(shots)}
    base_look = _validate_look(payload.get("baseLook", "雨披"), "baseLook")
    look = _validate_look(payload["look"], "look")

    entries: list[dict[str, Any]] = []

    def resolve_interval(range_value: Any, path: str) -> tuple[int, int]:
        if not isinstance(range_value, list) or len(range_value) != 2:
            raise DirectorError("invalid_range", "range 必须是 [起始镜号, 结束镜号]", path=path)
        start_id, end_id = range_value
        for anchor_id, anchor_path in ((start_id, f"{path}[0]"), (end_id, f"{path}[1]")):
            if not isinstance(anchor_id, str) or anchor_id not in index_by_shot:
                raise DirectorError(
                    "missing_anchor",
                    f"锚点镜头 {anchor_id} 不在当前镜序中，请重新选择",
                    path=anchor_path,
                    affected_ids=[str(anchor_id)],
                )
        start, end = index_by_shot[start_id], index_by_shot[end_id]
        if start > end:
            raise DirectorError(
                "reversed_range",
                "起始镜在结束镜之后，请重新选择范围",
                path=path,
                affected_ids=[start_id, end_id],
            )
        return start, end

    start, end = resolve_interval(payload["range"], "range")
    entries.append({"look": look, "start": start, "end": end, "priority": "scene", "path": "range"})

    for list_field, default_priority in (("ranges", "scene"), ("overrides", "shot")):
        raw_list = payload.get(list_field, [])
        if raw_list is None:
            raw_list = []
        if not isinstance(raw_list, list):
            raise DirectorError("invalid_ranges", f"{list_field} 必须是数组", path=list_field)
        for index, item in enumerate(raw_list):
            path = f"{list_field}[{index}]"
            if not isinstance(item, dict):
                raise DirectorError("invalid_ranges", "范围项必须是对象", path=path)
            item_look = _validate_look(item.get("look"), f"{path}.look")
            priority = item.get("priority", default_priority)
            if priority not in _PRIORITY:
                raise DirectorError("invalid_priority", "priority 只能是 scene 或 shot", path=f"{path}.priority")
            if priority == "scene" and default_priority == "shot":
                priority = "shot"
            if "shotId" in item and "range" not in item:
                shot_id = item["shotId"]
                if not isinstance(shot_id, str) or shot_id not in index_by_shot:
                    raise DirectorError(
                        "missing_anchor",
                        f"锚点镜头 {shot_id} 不在当前镜序中，请重新选择",
                        path=f"{path}.shotId",
                        affected_ids=[str(shot_id)],
                    )
                anchor = index_by_shot[shot_id]
                item_start = item_end = anchor
            else:
                item_start, item_end = resolve_interval(item.get("range"), f"{path}.range")
            entries.append(
                {
                    "look": item_look,
                    "start": item_start,
                    "end": item_end,
                    "priority": priority,
                    "path": path,
                }
            )

    # 同优先级区间重叠且造型不同 → 要求导演裁决，禁止静默选择。
    for left_index, left in enumerate(entries):
        for right in entries[left_index + 1 :]:
            if left["priority"] != right["priority"] or left["look"] == right["look"]:
                continue
            overlap_start = max(left["start"], right["start"])
            overlap_end = min(left["end"], right["end"])
            if overlap_start > overlap_end:
                continue
            conflict_shots = shots[overlap_start : overlap_end + 1]
            raise DirectorError(
                "conflict",
                f"同优先级造型冲突：{left['look']} 与 {right['look']}",
                path=right["path"],
                affected_ids=conflict_shots,
            )

    resolved: list[dict[str, Any]] = []
    looks: list[str] = []
    for index, shot_id in enumerate(shots):
        candidates = [entry for entry in entries if entry["start"] <= index <= entry["end"]]
        if candidates:
            winner = max(candidates, key=lambda entry: (entry["priority"], entry["start"]))
            chosen = winner["look"]
            source = "override" if winner["priority"] == "shot" else "range"
            if winner["priority"] == _PRIORITY["scene"] and winner["path"] == "range":
                source = "range"
        else:
            chosen = base_look
            source = "base"
        looks.append(chosen)
        resolved.append({"shotId": shot_id, "look": chosen, "source": source})

    return _clone_json(
        {
            "role": role.strip(),
            "baseLook": base_look,
            "looks": looks,
            "resolved": resolved,
        }
    )
