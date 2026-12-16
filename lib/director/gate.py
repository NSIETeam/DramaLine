"""GATE-001：全剧与逐集审批顺序、摘要失效与最早缺项的纯领域规则。"""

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


STAGES = ("cast", "boards", "pilot", "batch")


def _load_cast(raw: Any) -> dict[str, Any]:
    if isinstance(raw, bool):
        return {"approved": raw, "digest": None}
    if isinstance(raw, dict):
        approved = raw.get("approved", True)
        if not isinstance(approved, bool):
            raise DirectorError("invalid_approval", "cast.approved 必须是布尔值", path="cast.approved")
        digest = raw.get("digest")
        if digest is not None and not isinstance(digest, str):
            raise DirectorError("invalid_approval", "cast.digest 必须是字符串", path="cast.digest")
        return {"approved": approved, "digest": digest}
    raise DirectorError("invalid_approval", "cast 必须是布尔值或审批对象", path="cast")


def _load_episode_events(raw: Any, field: str) -> dict[int, dict[str, Any]]:
    if not isinstance(raw, list):
        raise DirectorError("invalid_approval", f"{field} 必须是数组", path=field)
    active: dict[int, dict[str, Any]] = {}
    for index, item in enumerate(raw):
        path = f"{field}[{index}]"
        if isinstance(item, int) and not isinstance(item, bool):
            episode, approved, digest = item, True, None
        elif isinstance(item, dict):
            episode = item.get("episode")
            approved = item.get("approved", True)
            digest = item.get("digest")
            if not isinstance(approved, bool):
                raise DirectorError("invalid_approval", "approved 必须是布尔值", path=f"{path}.approved")
            if digest is not None and not isinstance(digest, str):
                raise DirectorError("invalid_approval", "digest 必须是字符串", path=f"{path}.digest")
            if "approved" not in item and item.get("revoked") is True:
                approved = False
        else:
            raise DirectorError("invalid_approval", f"{field} 项必须是集号或审批对象", path=path)
        if not isinstance(episode, int) or isinstance(episode, bool) or episode < 1:
            raise DirectorError(
                "invalid_epoch", "集号必须是正整数", path=f"{path}.episode" if isinstance(item, dict) else path
            )
        if approved:
            active[episode] = {"approved": True, "digest": digest}
        else:
            active.pop(episode, None)
    return active


def _current_digest(digests: dict[str, Any] | None, stage: str, episode: int | None) -> str | None:
    if not digests:
        return None
    if stage == "cast":
        value = digests.get("cast")
    else:
        table = digests.get(stage)
        if isinstance(table, dict):
            value = table.get(str(episode), table.get(episode))
        else:
            value = None
    return value if isinstance(value, str) else None


def resolve_gate(payload: Any) -> dict[str, Any]:
    """按 cast → boards[集] → pilot[集] → batch[集] 返回最早缺项或失效项。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "resolve_gate 需要对象输入", path="$")
    _validate_json(payload)
    for field in ("cast", "boards", "pilot", "episode"):
        if field not in payload:
            raise DirectorError("missing_field", f"缺少字段：{field}", path=field)
    episode = payload["episode"]
    if not isinstance(episode, int) or isinstance(episode, bool) or episode < 1:
        raise DirectorError("invalid_episode", "episode 必须是正整数", path="episode")
    requested = payload.get("requested", "batch")
    if requested not in STAGES:
        raise DirectorError("unknown_stage", f"未知审批阶段：{requested}", path="requested")

    cast = _load_cast(payload["cast"])
    boards = _load_episode_events(payload["boards"], "boards")
    pilots = _load_episode_events(payload["pilot"], "pilot")
    digests = payload.get("currentDigests")
    if digests is not None and not isinstance(digests, dict):
        raise DirectorError("invalid_digests", "currentDigests 必须是对象", path="currentDigests")

    missing: list[str] = []
    stale: list[dict[str, Any]] = []
    expired: list[dict[str, Any]] = []
    next_stage: str | None = None
    code: str | None = None

    if not cast["approved"]:
        missing.append("cast")
        next_stage = "cast"
        code = "approval_missing"
    else:
        current_cast = _current_digest(digests, "cast", None)
        if current_cast is not None and cast["digest"] is not None and cast["digest"] != current_cast:
            stale.append({"stage": "cast", "episode": None})
            expired.append({"stage": "cast", "episode": None})
            if next_stage is None:
                next_stage = "cast"
                code = "approval_stale"

    for stage, table in (("boards", boards), ("pilot", pilots)):
        approval = table.get(episode)
        if approval is None:
            missing.append(stage)
            if next_stage is None:
                next_stage = stage
                code = "approval_missing"
            continue
        current = _current_digest(digests, stage, episode)
        if current is not None and approval["digest"] is not None and approval["digest"] != current:
            stale.append({"stage": stage, "episode": episode})
            expired.append({"stage": stage, "episode": episode})
            if next_stage is None:
                next_stage = stage
                code = "approval_stale"

    allowed = next_stage is None
    return _clone_json(
        {
            "allowed": allowed,
            "next": next_stage,
            "episode": episode,
            "requested": requested,
            "missing": missing,
            "stale": stale,
            "expired": expired,
            "code": code,
            "approvals": {
                "cast": cast["approved"],
                "boards": sorted(boards),
                "pilot": sorted(pilots),
            },
            "providerCalls": 0,
        }
    )
