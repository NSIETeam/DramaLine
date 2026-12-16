"""LOOK-001：九视图定妆槽规划、母版摘要失效与去重请求的纯领域规则。"""

import copy
import hashlib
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


SLOTS = ["front", "side", "back", "body", "close", "joy", "anger", "grief", "fear"]
_LABELS = {
    "front": "正面",
    "side": "侧面",
    "back": "背面",
    "body": "全身",
    "close": "近景",
    "joy": "喜",
    "anger": "怒",
    "grief": "哀",
    "fear": "惧",
}


def plan_looks(payload: Any) -> dict[str, Any]:
    """固定九槽顺序，去重 ready，过期母版摘要按缺件处理并计算最小新增请求。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "plan_looks 需要对象输入", path="$")
    _validate_json(payload)
    for field in ("actor", "base", "ready"):
        if field not in payload:
            raise DirectorError("missing_field", f"缺少字段：{field}", path=field)
    actor = payload["actor"]
    if not isinstance(actor, str) or not actor.strip():
        raise DirectorError("invalid_actor", "actor 必须是非空字符串", path="actor")
    base = payload["base"]
    if not isinstance(base, str) or not base.strip():
        raise DirectorError("invalid_base", "base 必须是非空母版版本", path="base")
    ready = payload["ready"]
    if not isinstance(ready, list):
        raise DirectorError("invalid_ready", "ready 必须是数组", path="ready")

    satisfied: dict[str, str] = {}
    stale: list[str] = []
    for index, entry in enumerate(ready):
        path = f"ready[{index}]"
        entry_base: str | None = None
        if isinstance(entry, str):
            slot = entry
        elif isinstance(entry, dict):
            slot = entry.get("slot")
            entry_base = entry.get("base")
            if entry_base is not None and not isinstance(entry_base, str):
                raise DirectorError("invalid_ready", "ready.base 必须是字符串", path=f"{path}.base")
        else:
            raise DirectorError("invalid_ready", "ready 项必须是槽位名或对象", path=path)
        if not isinstance(slot, str) or slot not in SLOTS:
            raise DirectorError("unknown_slot", f"未知定妆槽位：{slot}", path=path)
        if entry_base is not None and entry_base != base:
            if slot not in stale:
                stale.append(slot)
            continue
        satisfied.setdefault(slot, base)

    missing = [slot for slot in SLOTS if slot not in satisfied]
    stale_in_order = [slot for slot in SLOTS if slot in stale]
    fingerprint = hashlib.sha256(f"{actor.strip()}|{base.strip()}".encode()).hexdigest()
    return _clone_json(
        {
            "actor": actor.strip(),
            "base": base.strip(),
            "missing": missing,
            "newCalls": len(missing),
            "stale": stale_in_order,
            "needsReview": bool(stale_in_order),
            "complete": not missing,
            "templateFingerprint": fingerprint,
            "slots": [
                {
                    "slot": slot,
                    "label": _LABELS[slot],
                    "masterDigest": fingerprint,
                    "status": "stale" if slot in stale else ("ready" if slot in satisfied else "missing"),
                }
                for slot in SLOTS
            ],
            "requests": [{"actor": actor.strip(), "base": base.strip(), "slot": slot} for slot in missing],
        }
    )
