"""BEAT-001：场次节拍、事实揭示下界与证据行校验的纯领域规则。"""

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

    def to_detail(self):
        detail = {"code": self.code, "message": self.message}
        if self.path is not None:
            detail["path"] = self.path
        if self.affected_ids:
            detail["affectedIds"] = list(self.affected_ids)
        return detail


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
    """校验后深拷贝，保持纯函数返回新对象。"""
    _validate_json(value)
    return copy.deepcopy(value)


def _payload_object(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "sequence_beats 需要对象输入", path="$")
    _validate_json(payload)
    for field in ("lines", "fact"):
        if field not in payload:
            raise DirectorError("missing_field", f"缺少字段：{field}", path=field)
    lines = payload["lines"]
    if not isinstance(lines, list):
        raise DirectorError("invalid_lines", "lines 必须是字符串数组", path="lines")
    for index, line in enumerate(lines):
        if not isinstance(line, str):
            raise DirectorError("invalid_lines", "lines 项必须是字符串", path=f"lines[{index}]")
    fact = payload["fact"]
    if not isinstance(fact, str) or not fact.strip():
        raise DirectorError("invalid_fact", "fact 必须是非空字符串", path="fact")
    return payload


def _first_visible(lines: list[str], fact: str) -> int | None:
    for index, line in enumerate(lines):
        if fact in line:
            return index + 1
    return None


def sequence_beats(payload: dict[str, Any]) -> dict[str, Any]:
    """按源文行号定位事实首次揭示点，并校验每个节拍引用的事实与行号。"""
    data = _payload_object(payload)
    lines: list[str] = data["lines"]
    primary_fact = data["fact"].strip()

    extra_facts = data.get("facts", [])
    if not isinstance(extra_facts, list) or any(not isinstance(item, str) or not item.strip() for item in extra_facts):
        raise DirectorError("invalid_facts", "facts 必须是非空字符串数组", path="facts")
    ordered_facts: list[str] = []
    for item in [primary_fact, *[value.strip() for value in extra_facts]]:
        if item not in ordered_facts:
            ordered_facts.append(item)

    facts: dict[str, dict[str, Any]] = {}
    for fact in ordered_facts:
        reveal = _first_visible(lines, fact)
        if reveal is None:
            raise DirectorError(
                "fact_not_found",
                f"原文中找不到事实证据：{fact}",
                path="fact" if fact == primary_fact else "facts",
                affected_ids=[fact],
            )
        facts[fact] = {"revealLine": reveal, "hiddenBefore": list(range(1, reveal))}

    reveal_line = facts[primary_fact]["revealLine"]
    hidden_before = list(facts[primary_fact]["hiddenBefore"])

    raw_beats = data.get("beats", [])
    if not isinstance(raw_beats, list):
        raise DirectorError("invalid_beats", "beats 必须是数组", path="beats")

    beats: list[dict[str, Any]] = []
    premature: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for index, raw in enumerate(raw_beats):
        path = f"beats[{index}]"
        if not isinstance(raw, dict):
            raise DirectorError("invalid_beats", "节拍必须是对象", path=path)
        beat_id = raw.get("beatId")
        if not isinstance(beat_id, str) or not beat_id.strip():
            raise DirectorError("invalid_beats", "beatId 必须是非空字符串", path=f"{path}.beatId")
        if beat_id in seen_ids:
            raise DirectorError("duplicate_beat", f"重复的 beatId：{beat_id}", path=f"{path}.beatId")
        seen_ids.add(beat_id)
        source_lines = raw.get("sourceLines")
        if (
            not isinstance(source_lines, list)
            or not source_lines
            or any(
                not isinstance(line, int) or isinstance(line, bool) or line < 1 or line > len(lines)
                for line in source_lines
            )
        ):
            raise DirectorError("invalid_source_lines", "sourceLines 必须引用存在的原文行", path=f"{path}.sourceLines")
        beat_facts = raw.get("facts", [])
        if not isinstance(beat_facts, list) or any(not isinstance(fact, str) for fact in beat_facts):
            raise DirectorError("invalid_facts", "节拍 facts 必须是字符串数组", path=f"{path}.facts")
        normalized_facts: list[str] = []
        for fact in beat_facts:
            if fact not in facts:
                raise DirectorError("unknown_fact", f"未知事实：{fact}", path=f"{path}.facts")
            if fact not in normalized_facts:
                normalized_facts.append(fact)
        earliest = min(source_lines)
        for fact in normalized_facts:
            evidence_line = facts[fact]["revealLine"]
            if earliest < evidence_line and evidence_line not in source_lines:
                premature.append(
                    {
                        "beatId": beat_id,
                        "fact": fact,
                        "beatLine": earliest,
                        "evidenceLine": evidence_line,
                        "sourceLines": list(source_lines),
                    }
                )
        beats.append(
            {
                "beatId": beat_id,
                "sourceLines": list(source_lines),
                "facts": normalized_facts,
                "emotion": {
                    "from": raw.get("emotionFrom", "neutral"),
                    "to": raw.get("emotionTo", "neutral"),
                },
                "goal": raw.get("goal"),
                "pace": raw.get("pace", "normal"),
            }
        )

    if not raw_beats:
        for index, line in enumerate(lines):
            if not line.strip():
                continue
            beats.append(
                {
                    "beatId": f"b{index + 1}",
                    "sourceLines": [index + 1],
                    "facts": [primary_fact] if index + 1 == reveal_line else [],
                    "emotion": {"from": "neutral", "to": "neutral"},
                    "goal": None,
                    "pace": "normal",
                }
            )

    result = {
        "revealLine": reveal_line,
        "hiddenBefore": hidden_before,
        "evidenceLine": reveal_line,
        "facts": facts,
        "beats": beats,
        "prematureReveals": premature,
        "needsReview": bool(premature),
    }
    return _clone_json(result)
