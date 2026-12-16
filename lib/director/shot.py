"""SHOT-001：分镜草案意图、发声者归属与原文行对齐的纯领域规则。"""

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


_SPEAKER = re.compile(r"^([\u4e00-\u9fffA-Za-z0-9·]{1,8})[：:]\s*(.+)$")


def _classify(line: str, seen_dialogue: bool) -> tuple[str, str | None, str]:
    text = line.strip()
    match = _SPEAKER.match(text)
    if match:
        return "发言", match.group(1).strip(), match.group(2).strip()
    if not seen_dialogue:
        return "动作", None, text
    return "反应", None, text


def validate_shots(payload: Any) -> dict[str, Any]:
    """逐镜对齐 sourceLines，校验每句对白唯一归属与发声者，阻止错误回填。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "validate_shots 需要对象输入", path="$")
    _validate_json(payload)
    for field in ("beat", "lines"):
        if field not in payload:
            raise DirectorError("missing_field", f"缺少字段：{field}", path=field)
    beat = payload["beat"]
    if not isinstance(beat, str) or not beat.strip():
        raise DirectorError("invalid_beat", "beat 必须是非空字符串", path="beat")
    lines = payload["lines"]
    if not isinstance(lines, list) or not lines:
        raise DirectorError("invalid_lines", "lines 必须是非空字符串数组", path="lines")
    for index, line in enumerate(lines):
        if not isinstance(line, str) or not line.strip():
            raise DirectorError("invalid_lines", "line 必须是非空字符串", path=f"lines[{index}]")

    line_info: list[dict[str, Any]] = []
    seen_dialogue = False
    for index, line in enumerate(lines):
        intent, speaker, text = _classify(line, seen_dialogue)
        if intent == "发言":
            seen_dialogue = True
        line_info.append({"line": index + 1, "intent": intent, "speaker": speaker, "text": text})

    base_result = {
        "beat": beat.strip(),
        "intent": [info["intent"] for info in line_info],
        "speakers": [info["speaker"] for info in line_info],
    }

    raw_shots = payload.get("shots")
    if raw_shots is None:
        shots: list[dict[str, Any]] = []
        ownership_map: dict[str, dict[str, Any]] = {}
        for info in line_info:
            shot_id = f"s{info['line']}"
            shots.append(
                {
                    "shotId": shot_id,
                    "beatId": beat.strip(),
                    "sourceLines": [info["line"]],
                    "intent": info["intent"],
                    "speaker": info["speaker"],
                    "dialogueText": info["text"] if info["intent"] == "发言" else None,
                    "performanceHint": None,
                }
            )
            if info["intent"] == "发言":
                ownership_map[info["text"]] = {"line": info["line"], "speaker": info["speaker"], "shotId": shot_id}
        total_dialogue_lines = sum(1 for info in line_info if info["intent"] == "发言")
        result = dict(base_result)
        result.update(
            {
                "shots": shots,
                "dialogueOwnership": ownership_map,
                "ownership": ownership_map,
                "dialogueLineCount": total_dialogue_lines,
                "ownedDialogueCount": len(ownership_map),
            }
        )
        return _clone_json(result)

    if not isinstance(raw_shots, list):
        raise DirectorError("invalid_shots", "shots 必须是数组", path="shots")
    line_by_number = {info["line"]: info for info in line_info}
    seen_shot_ids: set[str] = set()
    claimed_lines: dict[int, str] = {}
    normalized: list[dict[str, Any]] = []
    ownership: dict[str, dict[str, Any]] = {}
    dialogue_lines_count = 0

    for index, raw in enumerate(raw_shots):
        path = f"shots[{index}]"
        if not isinstance(raw, dict):
            raise DirectorError("invalid_shots", "镜头必须是对象", path=path)
        shot_id = raw.get("shotId")
        if not isinstance(shot_id, str) or not shot_id.strip():
            raise DirectorError("invalid_shots", "镜头缺少 shotId", path=f"{path}.shotId")
        shot_id = shot_id.strip()
        if shot_id in seen_shot_ids:
            raise DirectorError("duplicate_shot", f"重复的 shotId：{shot_id}", path=f"{path}.shotId")
        seen_shot_ids.add(shot_id)
        source_lines = raw.get("sourceLines")
        if (
            not isinstance(source_lines, list)
            or not source_lines
            or any(
                not isinstance(number, int) or isinstance(number, bool) or number < 1 or number > len(lines)
                for number in source_lines
            )
        ):
            raise DirectorError("invalid_source_lines", "sourceLines 必须引用存在的原文行", path=f"{path}.sourceLines")
        if len(set(source_lines)) != len(source_lines):
            raise DirectorError("duplicate_source_line", "sourceLines 内存在重复行号", path=f"{path}.sourceLines")
        for number in source_lines:
            if number in claimed_lines:
                raise DirectorError(
                    "duplicate_source_line",
                    f"原文行 {number} 已被镜头 {claimed_lines[number]} 占用",
                    path=f"{path}.sourceLines",
                    affected_ids=[f"line:{number}"],
                )
            claimed_lines[number] = shot_id

        derived_intents = [line_by_number[number]["intent"] for number in source_lines]
        proposed_intent = raw.get("intent")
        if proposed_intent is not None:
            if isinstance(proposed_intent, str):
                proposed_list = [proposed_intent]
            elif isinstance(proposed_intent, list) and all(isinstance(item, str) for item in proposed_intent):
                proposed_list = proposed_intent
            else:
                raise DirectorError("invalid_intent", "intent 必须是字符串或字符串数组", path=f"{path}.intent")
            if len(proposed_list) == len(derived_intents) and proposed_list != derived_intents:
                raise DirectorError(
                    "intent_mismatch",
                    f"镜头意图与原文分类不符：应为 {derived_intents}",
                    path=f"{path}.intent",
                    affected_ids=[f"line:{number}" for number in source_lines],
                )

        dialogue_lines = [
            line_by_number[number] for number in source_lines if line_by_number[number]["intent"] == "发言"
        ]
        derived_speaker = dialogue_lines[0]["speaker"] if len(dialogue_lines) == 1 else None
        if len(dialogue_lines) > 1 and len({item["speaker"] for item in dialogue_lines}) > 1:
            raise DirectorError(
                "multiple_speakers",
                "同一镜头覆盖了多位发声者的对白，请拆分镜头",
                path=path,
                affected_ids=[f"line:{item['line']}" for item in dialogue_lines],
            )
        claimed_speaker = raw.get("speaker")
        if claimed_speaker is not None and not isinstance(claimed_speaker, str):
            raise DirectorError("invalid_speaker", "speaker 必须是字符串或 null", path=f"{path}.speaker")
        if claimed_speaker is not None and claimed_speaker.strip():
            claimed_speaker = claimed_speaker.strip()
            if dialogue_lines:
                expected_speaker = dialogue_lines[0]["speaker"]
                if claimed_speaker != expected_speaker:
                    reference_line = dialogue_lines[0]["line"]
                    raise DirectorError(
                        "speaker_mismatch",
                        f"原文行 {reference_line} 的发声者是 {expected_speaker}，不能回填为 {claimed_speaker}",
                        path=f"{path}.speaker",
                        affected_ids=[f"line:{reference_line}", claimed_speaker],
                    )
            else:
                first_line = source_lines[0]
                info = line_by_number[first_line]
                raise DirectorError(
                    "speaker_mismatch",
                    f"原文行 {first_line} 是{info['intent']}，不应填写发声者 {claimed_speaker}",
                    path=f"{path}.speaker",
                    affected_ids=[f"line:{first_line}", claimed_speaker],
                )
        else:
            claimed_speaker = derived_speaker

        for pose_field in ("actionStart", "actionEnd", "startPose", "endPose"):
            value = raw.get(pose_field)
            if value is not None and (not isinstance(value, str) or not value.strip()):
                raise DirectorError("invalid_pose", f"{pose_field} 必须是非空字符串", path=f"{path}.{pose_field}")
        if (
            raw.get("actionStart") is not None
            and raw.get("actionEnd") is None
            and raw.get("endPose") is None
            and not any(line_by_number[number]["intent"] == "反应" for number in source_lines)
        ):
            raise DirectorError(
                "missing_action_end",
                "动作镜头缺少结束状态",
                path=f"{path}.actionEnd",
                affected_ids=[shot_id],
            )

        dialogue_text = None
        if len(dialogue_lines) == 1:
            dialogue_text = dialogue_lines[0]["text"]
            dialogue_lines_count += 1
            if dialogue_text in ownership and ownership[dialogue_text]["line"] != dialogue_lines[0]["line"]:
                raise DirectorError(
                    "duplicate_dialogue",
                    "同一句对白被多个镜头重复归属",
                    path=f"{path}.sourceLines",
                    affected_ids=[f"line:{dialogue_lines[0]['line']}"],
                )
            ownership[dialogue_text] = {
                "line": dialogue_lines[0]["line"],
                "speaker": dialogue_lines[0]["speaker"],
                "shotId": shot_id,
            }
        performance_hint = raw.get("performanceHint")
        if performance_hint is not None and not isinstance(performance_hint, str):
            raise DirectorError("invalid_hint", "performanceHint 必须是字符串", path=f"{path}.performanceHint")
        normalized.append(
            {
                "shotId": shot_id,
                "beatId": raw.get("beatId", beat.strip()),
                "sourceLines": list(source_lines),
                "intent": derived_intents[0] if len(set(derived_intents)) == 1 else list(derived_intents),
                "speaker": claimed_speaker if dialogue_lines else None,
                "dialogueText": dialogue_text,
                "performanceHint": performance_hint,
            }
        )

    total_dialogue_lines = sum(1 for info in line_info if info["intent"] == "发言")
    result = dict(base_result)
    result.update(
        {
            "shots": normalized,
            "dialogueOwnership": ownership,
            "ownership": ownership,
            "dialogueLineCount": total_dialogue_lines,
            "ownedDialogueCount": dialogue_lines_count,
        }
    )
    return _clone_json(result)
