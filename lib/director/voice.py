"""VOICE-001：对白说话人/发声模式拆分、声线归属与试听请求去重的纯领域规则。"""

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


_LINE = re.compile(r"^([^：:（()）\s]+?)(?:[（(]([^）)]+)[）)])?[：:]\s*(.*)$")
_MODES = {
    None: ("onscreen", True),
    "": ("onscreen", True),
    "画外": ("offstage", False),
    "OS": ("offstage", False),
    "电话": ("phone", False),
    "phone": ("phone", False),
    "旁白": ("narration", False),
    "narration": ("narration", False),
}
_NARRATION_SPEAKERS = {"旁白", "narration", "narrator"}


def resolve_voice(payload: Any) -> dict[str, Any]:
    """拆出 speakerId、mode 与原句，按角色身份分配声线，旁白独立分配。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "resolve_voice 需要对象输入", path="$")
    _validate_json(payload)
    for field in ("role", "voice", "lines"):
        if field not in payload:
            raise DirectorError("missing_field", f"缺少字段：{field}", path=field)
    role = payload["role"]
    voice = payload["voice"]
    if not isinstance(role, str) or not role.strip():
        raise DirectorError("invalid_role", "role 必须是非空字符串", path="role")
    if not isinstance(voice, str) or not voice.strip():
        raise DirectorError("invalid_voice", "voice 必须是非空声线版本", path="voice")
    lines = payload["lines"]
    if not isinstance(lines, list):
        raise DirectorError("invalid_lines", "lines 必须是数组", path="lines")
    role = role.strip()
    voice = voice.strip()

    other_voices = payload.get("otherVoices", {})
    if not isinstance(other_voices, dict):
        raise DirectorError("invalid_other_voices", "otherVoices 必须是对象", path="otherVoices")
    narration_voice = payload.get("narrationVoice")
    if narration_voice is not None and (not isinstance(narration_voice, str) or not narration_voice.strip()):
        raise DirectorError("invalid_narration_voice", "narrationVoice 必须是非空字符串", path="narrationVoice")

    parsed_lines: list[dict[str, Any]] = []
    voices: list[str | None] = []
    on_screen: list[bool] = []
    unassigned: list[dict[str, Any]] = []
    for index, raw in enumerate(lines):
        path = f"lines[{index}]"
        if not isinstance(raw, str):
            raise DirectorError("invalid_lines", "line 必须是字符串", path=path)
        match = _LINE.match(raw.strip())
        if not match or not match.group(3).strip():
            raise DirectorError("invalid_line", "无法拆分说话人、模式与原句", path=path)
        speaker = match.group(1).strip()
        suffix = match.group(2)
        if suffix is not None:
            suffix = suffix.strip()
        if suffix not in _MODES:
            raise DirectorError("invalid_mode", f"未知发声模式：{suffix}", path=f"{path}.mode")
        mode, visible = _MODES[suffix]
        text = match.group(3).strip()
        assigned: str | None
        if mode == "narration" or speaker in _NARRATION_SPEAKERS:
            if narration_voice is not None:
                assigned = narration_voice.strip()
            elif speaker in other_voices and isinstance(other_voices[speaker], str):
                assigned = other_voices[speaker]
            else:
                assigned = None
                unassigned.append(
                    {
                        "line": index + 1,
                        "speaker": speaker,
                        "mode": mode,
                        "reason": "narration_identity_unconfirmed",
                    }
                )
        elif speaker == role:
            assigned = voice
        else:
            candidate = other_voices.get(speaker)
            if isinstance(candidate, str) and candidate.strip():
                assigned = candidate
            else:
                assigned = None
                unassigned.append(
                    {
                        "line": index + 1,
                        "speaker": speaker,
                        "mode": mode,
                        "reason": "unknown_speaker",
                    }
                )
        voices.append(assigned)
        on_screen.append(visible)
        parsed_lines.append(
            {
                "line": index + 1,
                "speaker": speaker,
                "mode": mode,
                "onScreen": visible,
                "offScreenReference": not visible,
                "text": text,
                "voice": assigned,
            }
        )

    cached = payload.get("cachedSamples", [])
    if not isinstance(cached, list):
        raise DirectorError("invalid_cache", "cachedSamples 必须是数组", path="cachedSamples")
    requests: list[dict[str, Any]] = []
    first_line = next((line for line in parsed_lines if line["voice"] is not None), None)
    if first_line is not None:
        cache_key = f"{role}|{first_line['voice']}|{first_line['text']}"
        cached_keys: set[str] = set()
        for entry in cached:
            if isinstance(entry, dict):
                raw_key = entry.get("key")
                if raw_key is not None:
                    cached_keys.add(str(raw_key))
                else:
                    cached_keys.add(f"{entry.get('role')}|{entry.get('voice')}|{entry.get('text')}")
            elif isinstance(entry, str):
                cached_keys.add(entry)
        if cache_key not in cached_keys:
            requests.append(
                {
                    "role": role,
                    "speaker": first_line["speaker"],
                    "voice": first_line["voice"],
                    "text": first_line["text"],
                    "sampleId": payload.get("sampleId"),
                    "cacheKey": cache_key,
                }
            )

    return _clone_json(
        {
            "role": role,
            "voice": voice,
            "voices": voices,
            "onScreen": on_screen,
            "lines": parsed_lines,
            "unassigned": unassigned,
            "requests": requests,
            "sampleRef": {"role": role, "voice": voice, "sampleId": payload.get("sampleId")},
        }
    )
