"""PROP-001：道具持有/位置状态折叠、事件幂等与冲突检测的纯领域规则。"""

import copy
import math
import re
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


_SHOT_ID = re.compile(r"^E(\d+)S(\d+)$")
_KINDS = {"give", "pick", "place", "drop", "damage"}


def _state(owner: str | None, location: str | None, last_holder: str | None, damaged: bool) -> dict[str, Any]:
    return {"owner": owner, "location": location, "lastHolder": last_holder, "damaged": damaged}


def fold_props(payload: Any) -> dict[str, Any]:
    """按集序、镜序与镜内顺序折叠道具事件；重复 eventId 幂等，非法转移停在冲突前。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "fold_props 需要对象输入", path="$")
    _validate_json(payload)
    for field in ("item", "events"):
        if field not in payload:
            raise DirectorError("missing_field", f"缺少字段：{field}", path=field)
    item = payload["item"]
    if not isinstance(item, str) or not item.strip():
        raise DirectorError("invalid_item", "item 必须是非空字符串", path="item")
    raw_events = payload["events"]
    if not isinstance(raw_events, list):
        raise DirectorError("invalid_events", "events 必须是数组", path="events")

    owner = payload.get("owner")
    location = payload.get("location")
    last_holder = payload.get("lastHolder", owner)
    for field, value in (("owner", owner), ("location", location), ("lastHolder", last_holder)):
        if value is not None and (not isinstance(value, str) or not value.strip()):
            raise DirectorError("invalid_initial", f"{field} 必须是非空字符串或 null", path=field)
    damaged = bool(payload.get("damaged", False))

    shot_order = payload.get("shotOrder")
    order_index: dict[str, int] = {}
    if shot_order is not None:
        if not isinstance(shot_order, list) or any(not isinstance(item_id, str) for item_id in shot_order):
            raise DirectorError("invalid_shot_order", "shotOrder 必须是镜号数组", path="shotOrder")
        order_index = {shot_id: index for index, shot_id in enumerate(shot_order)}

    parsed: list[dict[str, Any]] = []
    for index, raw in enumerate(raw_events):
        path = f"events[{index}]"
        if isinstance(raw, (list, tuple)):
            if len(raw) < 3:
                raise DirectorError("invalid_event", "事件数组至少需要 [shotId, kind, target]", path=path)
            shot_id, kind, target = raw[0], raw[1], raw[2]
            options = raw[3] if len(raw) > 3 and isinstance(raw[3], dict) else {}
        elif isinstance(raw, dict):
            shot_id = raw.get("shotId")
            kind = raw.get("kind")
            target = raw.get("target", raw.get("to", raw.get("location")))
            if target is None and kind == "pick":
                target = raw.get("actor", raw.get("from"))
            options = raw
        else:
            raise DirectorError("invalid_event", "事件必须是数组或对象", path=path)
        if not isinstance(shot_id, str) or not shot_id.strip():
            raise DirectorError("invalid_event", "缺少 shotId", path=f"{path}.shotId")
        if not isinstance(kind, str) or kind not in _KINDS:
            raise DirectorError("unknown_event", f"未知道具事件类型：{kind}", path=f"{path}.kind")
        if kind != "damage" and (not isinstance(target, str) or not target.strip()):
            raise DirectorError("invalid_event", "事件缺少目标", path=f"{path}.target")
        if kind == "damage" and not isinstance(target, str):
            target = (options or {}).get("status", "damaged")
            if not isinstance(target, str):
                target = "damaged"
        t_ms = (options or {}).get("tMs", 0)
        if not isinstance(t_ms, int) or isinstance(t_ms, bool) or t_ms < 0:
            raise DirectorError("invalid_event", "tMs 必须是非负整数", path=f"{path}.tMs")
        actor = (options or {}).get("actor", (options or {}).get("from"))
        if actor is not None and (not isinstance(actor, str) or not actor.strip()):
            raise DirectorError("invalid_event", "actor 必须是非空字符串", path=f"{path}.actor")
        event_id = (options or {}).get("eventId")
        if event_id is not None and (not isinstance(event_id, str) or not event_id.strip()):
            raise DirectorError("invalid_event", "eventId 必须是非空字符串", path=f"{path}.eventId")
        if shot_id in order_index:
            shot_position = order_index[shot_id]
        else:
            match = _SHOT_ID.match(shot_id)
            if not match:
                raise DirectorError("invalid_event", f"无法解析镜号：{shot_id}", path=f"{path}.shotId")
            shot_position = int(match.group(1)) * 1_000_000 + int(match.group(2))
        if event_id is None:
            event_id = f"{shot_id}:{kind}:{target}:{t_ms}"
        parsed.append(
            {
                "index": index,
                "path": path,
                "eventId": event_id,
                "shotId": shot_id,
                "kind": kind,
                "target": target.strip() if isinstance(target, str) else target,
                "actor": actor.strip() if isinstance(actor, str) else None,
                "tMs": t_ms,
                "shotPosition": shot_position,
            }
        )

    parsed.sort(key=lambda event: (event["shotPosition"], event["tMs"], event["index"]))

    seen_ids: set[str] = set()
    history: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []
    applied = 0
    previous_event_id: str | None = None

    for event in parsed:
        if event["eventId"] in seen_ids:
            continue
        before = _state(owner, location, last_holder, damaged)
        conflict: dict[str, Any] | None = None
        kind = event["kind"]
        target = event["target"]
        if kind == "give":
            if owner is None:
                conflict = {
                    "reason": "missing_holder",
                    "detail": "道具当前无人持有，不能递交",
                    "expectedHolder": None,
                    "actualHolder": event["actor"],
                }
            elif event["actor"] is not None and event["actor"] != owner:
                conflict = {
                    "reason": "holder_conflict",
                    "detail": f"当前持有人为 {owner}，不能由 {event['actor']} 递交",
                    "expectedHolder": owner,
                    "actualHolder": event["actor"],
                }
            else:
                owner = target
                last_holder = target
                location = None
        elif kind == "pick":
            holder = event["actor"] or target
            if owner is not None and owner != holder:
                conflict = {
                    "reason": "holder_conflict",
                    "detail": f"未归还：当前持有人为 {owner}，不能再次出现在 {holder} 手中",
                    "expectedHolder": owner,
                    "actualHolder": holder,
                }
            elif owner is None and location is None:
                conflict = {
                    "reason": "no_evidence",
                    "detail": "没有可拾取的位置或持有人证据",
                    "expectedHolder": None,
                    "actualHolder": holder,
                }
            else:
                owner = holder
                last_holder = holder
                location = None
        elif kind in {"place", "drop"}:
            last_holder = owner if owner is not None else last_holder
            owner = None
            location = target
        elif kind == "damage":
            damaged = True

        if conflict is not None:
            conflicts.append(
                {
                    "index": event["index"],
                    "eventId": event["eventId"],
                    "shotId": event["shotId"],
                    "kind": kind,
                    "path": event["path"],
                    **conflict,
                    "afterEvent": previous_event_id,
                    "state": _state(owner, location, last_holder, damaged),
                }
            )
            break

        seen_ids.add(event["eventId"])
        previous_event_id = event["eventId"]
        applied += 1
        history.append(
            {
                "eventId": event["eventId"],
                "shotId": event["shotId"],
                "kind": kind,
                "tMs": event["tMs"],
                "before": before,
                "after": _state(owner, location, last_holder, damaged),
            }
        )

    duplicates = len(parsed) - len({event["eventId"] for event in parsed})
    return _clone_json(
        {
            "item": item.strip(),
            "owner": owner,
            "location": location,
            "lastHolder": last_holder,
            "damaged": damaged,
            "itemCount": 1,
            "applied": applied,
            "history": history,
            "conflicts": conflicts,
            "duplicateEvents": duplicates,
        }
    )
