"""PACE-001：口播时长与模型时长档匹配、拆句建议与整集范围校验的纯领域规则。"""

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


def _clone_json(value):
    _validate_json(value)
    return copy.deepcopy(value)


def _positive_int(value: Any, path: str, *, allow_zero: bool = False) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or value < (0 if allow_zero else 1):
        raise DirectorError("invalid_duration", "时长必须是整数毫秒", path=path)
    return value


def _split_clauses(text: str) -> list[str]:
    clauses: list[str] = []
    current = ""
    for char in text:
        current += char
        if char in "。！？；!?;":
            clauses.append(current)
            current = ""
    if current:
        clauses.append(current)
    return [clause for clause in clauses if clause.strip()]


def fit_duration(payload: dict[str, Any]) -> dict[str, Any]:
    """speechMs + pauseMs 向上匹配允许时长档；无可用档返回需拆句且视频调用为 0。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "fit_duration 需要对象输入", path="$")
    _validate_json(payload)
    for field in ("speechMs", "allowedMs"):
        if field not in payload:
            raise DirectorError("missing_field", f"缺少字段：{field}", path=field)
    speech_ms = _positive_int(payload["speechMs"], "speechMs", allow_zero=True)
    pause_ms = _positive_int(payload.get("pauseMs", 0), "pauseMs", allow_zero=True)
    raw_allowed = payload["allowedMs"]
    if not isinstance(raw_allowed, list) or not raw_allowed:
        raise DirectorError("invalid_allowed", "allowedMs 必须是非空正整数档位数组", path="allowedMs")
    allowed: set[int] = set()
    for index, item in enumerate(raw_allowed):
        allowed.add(_positive_int(item, f"allowedMs[{index}]"))
    tiers = sorted(allowed)

    min_ms = speech_ms + pause_ms
    request_ms: int | None = None
    for tier in tiers:
        if tier >= min_ms:
            request_ms = tier
            break
    needs_split = request_ms is None
    result: dict[str, Any] = {
        "minMs": min_ms,
        "requestMs": request_ms,
        "needsSplit": needs_split,
        "allowedMs": tiers,
        "videoCalls": 0 if needs_split else 1,
        "shortfallMs": (min_ms - tiers[-1]) if needs_split else 0,
        "exactMatch": request_ms == min_ms,
    }
    text = payload.get("sentence")
    if text is not None:
        if not isinstance(text, str):
            raise DirectorError("invalid_sentence", "sentence 必须是字符串", path="sentence")
        result["sentence"] = text
        if needs_split:
            result["splitSuggestion"] = _split_clauses(text) if text.strip() else []
        else:
            result["splitSuggestion"] = [text] if text.strip() else []
    else:
        result["splitSuggestion"] = []
    return _clone_json(result)


def fit_episode(payload: dict[str, Any]) -> dict[str, Any]:
    """对整集各镜求最短可行总时长；超限时保留分镜并标明差额。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "fit_episode 需要对象输入", path="$")
    _validate_json(payload)
    for field in ("targetMs", "shots"):
        if field not in payload:
            raise DirectorError("missing_field", f"缺少字段：{field}", path=field)
    target_ms = _positive_int(payload["targetMs"], "targetMs")
    shots = payload["shots"]
    if not isinstance(shots, list) or not shots:
        raise DirectorError("invalid_shots", "shots 必须是非空数组", path="shots")
    fitted: list[dict[str, Any]] = []
    total_ms = 0
    any_split = False
    for index, shot in enumerate(shots):
        if not isinstance(shot, dict):
            raise DirectorError("invalid_shots", "镜头必须是对象", path=f"shots[{index}]")
        try:
            fit = fit_duration(shot)
        except DirectorError as error:
            error.path = f"shots[{index}].{error.path}" if error.path else f"shots[{index}]"
            raise
        fitted.append({"index": index, **fit})
        if fit["requestMs"] is None:
            any_split = True
            total_ms += fit["minMs"]
        else:
            total_ms += fit["requestMs"]
    shortfall = max(0, total_ms - target_ms)
    return _clone_json(
        {
            "targetMs": target_ms,
            "totalMs": total_ms,
            "shortfallMs": shortfall,
            "fits": shortfall == 0 and not any_split,
            "keptShots": True,
            "needsSplit": any_split,
            "shots": fitted,
        }
    )
