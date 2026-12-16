"""BOARD-001：分镜重排、前缀和起始时间与锚点冲突检测的纯领域规则。"""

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


def reorder_board(payload: Any) -> dict[str, Any]:
    """按镜号记录移动分镜并计算 startsMs，独立于成片时间线修订。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "reorder_board 需要对象输入", path="$")
    _validate_json(payload)
    for field in ("order", "move", "before", "lengthMs"):
        if field not in payload:
            raise DirectorError("missing_field", f"缺少字段：{field}", path=field)
    order = payload["order"]
    lengths = payload["lengthMs"]
    if not isinstance(order, list) or not order or any(not isinstance(item, str) or not item.strip() for item in order):
        raise DirectorError("invalid_order", "order 必须是非空镜号数组", path="order")
    if len(set(order)) != len(order):
        raise DirectorError("duplicate_shot", "order 存在重复镜号", path="order")
    if not isinstance(lengths, list) or len(lengths) != len(order):
        raise DirectorError("invalid_lengths", "lengthMs 必须与 order 等长", path="lengthMs")
    for index, value in enumerate(lengths):
        if not isinstance(value, int) or isinstance(value, bool) or value <= 0:
            raise DirectorError("invalid_lengths", "镜头长度必须是正整数毫秒", path=f"lengthMs[{index}]")

    move = payload["move"]
    anchor = payload["before"]
    if not isinstance(move, str) or move not in order:
        raise DirectorError(
            "missing_anchor", f"待移动镜号 {move} 不在当前镜序中", path="move", affected_ids=[str(move)]
        )
    if not isinstance(anchor, str) or anchor not in order:
        raise DirectorError(
            "missing_anchor", f"锚点镜头 {anchor} 不在当前镜序中", path="before", affected_ids=[str(anchor)]
        )
    if move == anchor:
        raise DirectorError("invalid_move", "移动目标与锚点不能相同", path="move", affected_ids=[move])

    current = payload.get("currentOrder")
    if current is not None:
        if not isinstance(current, list) or any(not isinstance(item, str) for item in current):
            raise DirectorError("invalid_order", "currentOrder 必须是镜号数组", path="currentOrder")
        if set(current) != set(order):
            changed = sorted(set(current) ^ set(order))
            raise DirectorError(
                "conflict",
                "服务端镜序已变化（锚点可能已被删除），请保留本地草稿并刷新",
                status=409,
                path="currentOrder",
                affected_ids=changed,
            )

    lengths_by_shot = dict(zip(order, lengths, strict=True))
    remaining = [shot_id for shot_id in order if shot_id != move]
    anchor_index = remaining.index(anchor)
    new_order = [*remaining[:anchor_index], move, *remaining[anchor_index:]]

    starts: list[int] = []
    cursor = 0
    for shot_id in new_order:
        starts.append(cursor)
        cursor += lengths_by_shot[shot_id]
    total_ms = cursor

    revision = payload.get("revision", 0)
    if not isinstance(revision, int) or isinstance(revision, bool) or revision < 0:
        raise DirectorError("invalid_revision", "revision 必须是非负整数", path="revision")
    timeline_revision = payload.get("timelineRevision", 0)
    if not isinstance(timeline_revision, int) or isinstance(timeline_revision, bool) or timeline_revision < 0:
        raise DirectorError("invalid_revision", "timelineRevision 必须是非负整数", path="timelineRevision")
    changed = new_order != order
    board_revision = revision + (1 if changed else 0)

    return _clone_json(
        {
            "order": new_order,
            "startsMs": starts,
            "totalMs": total_ms,
            "lengthsMs": [lengths_by_shot[shot_id] for shot_id in new_order],
            "changed": changed,
            "boardRevision": board_revision,
            "timelineRevision": timeline_revision,
            "timelineUntouched": True,
            "previewDraft": {"order": new_order, "startsMs": starts, "totalMs": total_ms},
            "videoRequests": 0,
        }
    )
