"""DIALOG-001：对白听写差异、否定/数字关键差异与声画同步复核的纯规则。

只忽略标点与空白，保留原字偏移；用最小编辑序列标注增删替换并保留旁白/台词
原字符位置。否定词与数字逐字比较，变化标记关键差异。空转写、无声轨、时间戳
越界、发声身份或口型不符都进入人工复核，不能视为通过。
另提供 ``invalidate_reviews`` 模拟同镜替换录音仅使该镜交付复核过期。
"""

import copy
import math
import unicodedata
from typing import Any


class DirectorError(ValueError):
    """携带错误码、对象 ID 与字段路径的领域错误。"""

    def __init__(self, code, message, *, path=None, affected_ids=None, status=422, provider_calls=0):
        super().__init__(message)
        self.code = code
        self.message = message
        self.path = path
        self.affected_ids = list(affected_ids or [])
        self.status = status
        self.provider_calls = provider_calls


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


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


NEGATION_CHARS = set("不没未别莫勿非无")
DIGIT_CHARS = set("零一二三四五六七八九十百千万两0123456789")


def _is_ignored(char):
    if char.isspace():
        return True
    category = unicodedata.category(char)
    return category.startswith("P") or category.startswith("Z")


def _normalize(text):
    chars = []
    offsets = []
    ignored = False
    for index, char in enumerate(text):
        if _is_ignored(char):
            ignored = True
            continue
        chars.append(char)
        offsets.append(index)
    return chars, offsets, ignored


def _minimal_edits(expected_chars, expected_offsets, heard_chars, heard_offsets):
    m, n = len(expected_chars), len(heard_chars)
    dp = [[0] * (n + 1) for _ in range(m + 1)]
    for i in range(m + 1):
        dp[i][0] = i
    for j in range(n + 1):
        dp[0][j] = j
    for i in range(1, m + 1):
        for j in range(1, n + 1):
            cost = 0 if expected_chars[i - 1] == heard_chars[j - 1] else 1
            dp[i][j] = min(dp[i - 1][j - 1] + cost, dp[i - 1][j] + 1, dp[i][j - 1] + 1)

    edits = []
    i, j = m, n
    while i > 0 or j > 0:
        if i > 0 and j > 0 and expected_chars[i - 1] == heard_chars[j - 1] and dp[i][j] == dp[i - 1][j - 1]:
            i -= 1
            j -= 1
            continue
        if i > 0 and j > 0 and dp[i][j] == dp[i - 1][j - 1] + 1:
            edits.append(
                {
                    "op": "replace",
                    "expected": expected_chars[i - 1],
                    "heard": heard_chars[j - 1],
                    "expectedOffset": expected_offsets[i - 1],
                    "heardOffset": heard_offsets[j - 1],
                    "position": j - 1,
                }
            )
            i -= 1
            j -= 1
        elif i > 0 and dp[i][j] == dp[i - 1][j] + 1:
            edits.append(
                {
                    "op": "delete",
                    "expected": expected_chars[i - 1],
                    "heard": None,
                    "expectedOffset": expected_offsets[i - 1],
                    "heardOffset": None,
                    "position": j,
                }
            )
            i -= 1
        else:
            edits.append(
                {
                    "op": "insert",
                    "expected": None,
                    "heard": heard_chars[j - 1],
                    "expectedOffset": None,
                    "heardOffset": heard_offsets[j - 1],
                    "position": j - 1,
                }
            )
            j -= 1
    edits.reverse()
    return edits


def _negation_tokens(chars):
    text = "".join(chars)
    tokens = []
    index = 0
    while index < len(text):
        if text[index : index + 2] in ("没有", "不是", "不能", "不会", "不要", "不用", "别"):
            tokens.append(text[index : index + 2])
            index += 2
        elif text[index] in NEGATION_CHARS:
            tokens.append(text[index])
            index += 1
        else:
            index += 1
    return tokens


def _number_tokens(chars):
    """数字逐字比较：返回按出现顺序排列的每个数字字符。"""
    return [char for char in chars if char.isdigit() or char in "零一二三四五六七八九十百千万两"]


def diff_dialogue(payload: dict[str, Any]) -> dict[str, Any]:
    """对比预期与听写文本，定位差异、关键变化与人工复核标记。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    for key in ("expected", "heard", "startMs"):
        if key not in snapshot:
            raise DirectorError("missing_field", f"缺少 {key}", path=key)
    expected = snapshot["expected"]
    if not isinstance(expected, str) or not expected.strip():
        raise DirectorError("invalid_field", "expected 必须是非空字符串", path="expected")
    heard = snapshot["heard"]
    if not isinstance(heard, str):
        raise DirectorError("invalid_field", "heard 必须是字符串", path="heard")
    start_ms = snapshot["startMs"]
    if not _is_int(start_ms) or start_ms < 0:
        raise DirectorError("invalid_field", "startMs 必须是非负整数", path="startMs")

    end_ms = snapshot.get("endMs")
    duration_ms = snapshot.get("durationMs")
    if end_ms is not None and not _is_int(end_ms):
        raise DirectorError("invalid_field", "endMs 必须是整数", path="endMs")
    if duration_ms is not None and (not _is_int(duration_ms) or duration_ms <= 0):
        raise DirectorError("invalid_field", "durationMs 必须是正整数", path="durationMs")
    if end_ms is not None and end_ms <= start_ms:
        raise DirectorError("invalid_field", "endMs 必须大于 startMs", path="endMs")
    if end_ms is not None and duration_ms is not None and start_ms + duration_ms != end_ms:
        raise DirectorError("invalid_field", "durationMs 与 endMs 冲突", path="durationMs")
    interval_end = end_ms if end_ms is not None else (start_ms + duration_ms if duration_ms is not None else None)

    has_audio = snapshot.get("hasAudioTrack", True)
    if not isinstance(has_audio, bool):
        raise DirectorError("invalid_field", "hasAudioTrack 必须是布尔值", path="hasAudioTrack")

    asr_start = snapshot.get("asrStartMs")
    asr_end = snapshot.get("asrEndMs")
    for key, value in (("asrStartMs", asr_start), ("asrEndMs", asr_end)):
        if value is not None and not _is_int(value):
            raise DirectorError("invalid_field", f"{key} 必须是整数", path=key)

    speaker_id = snapshot.get("speakerId")
    expected_speaker = snapshot.get("expectedSpeakerId")
    for key, value in (("speakerId", speaker_id), ("expectedSpeakerId", expected_speaker)):
        if value is not None and (not isinstance(value, str) or not value):
            raise DirectorError("invalid_field", f"{key} 必须是非空字符串", path=key)

    lip_offset = snapshot.get("lipSyncOffsetMs")
    if lip_offset is not None and (not _is_int(lip_offset)):
        raise DirectorError("invalid_field", "lipSyncOffsetMs 必须是整数", path="lipSyncOffsetMs")
    tolerance = snapshot.get("syncToleranceMs", 120)
    if not _is_int(tolerance) or tolerance < 0:
        raise DirectorError("invalid_field", "syncToleranceMs 必须是非负整数", path="syncToleranceMs")

    expected_chars, expected_offsets, ignored_expected = _normalize(expected)
    heard_chars, heard_offsets, ignored_heard = _normalize(heard)
    empty_transcription = not heard_chars
    edits = [] if empty_transcription else _minimal_edits(expected_chars, expected_offsets, heard_chars, heard_offsets)

    negations_expected = _negation_tokens(expected_chars)
    negations_heard = _negation_tokens(heard_chars)
    numbers_expected = _number_tokens(expected_chars)
    numbers_heard = _number_tokens(heard_chars)

    critical_changes = []
    if negations_expected != negations_heard:
        critical_changes.append("negation")
    if numbers_expected != numbers_heard:
        if sorted(numbers_expected) == sorted(numbers_heard):
            critical_changes.append("number_order")
        else:
            critical_changes.append("number")
    for edit in edits:
        for char in (edit["expected"], edit["heard"]):
            if char is not None and char in NEGATION_CHARS and "negation" not in critical_changes:
                critical_changes.append("negation")
            if (
                char is not None
                and char in DIGIT_CHARS
                and "number" not in critical_changes
                and "number_order" not in critical_changes
            ):
                critical_changes.append("number")
    critical = bool(critical_changes)

    normalized_expected = "".join(expected_chars)
    normalized_heard = "".join(heard_chars)
    text_match = bool(normalized_expected == normalized_heard and not empty_transcription)

    out_of_range = False
    if interval_end is not None:
        if asr_start is not None and (asr_start < start_ms or asr_start > interval_end):
            out_of_range = True
        if asr_end is not None and (asr_end < start_ms or asr_end > interval_end):
            out_of_range = True
    if asr_start is not None and asr_end is not None and asr_start > asr_end:
        out_of_range = True

    speaker_mismatch = bool(speaker_id and expected_speaker and speaker_id != expected_speaker)
    desync = bool(lip_offset is not None and abs(lip_offset) > tolerance)

    # seekMs 定位到首个差异处并按比例映射到目标区间，最后夹紧在 [startMs, intervalEnd]
    if empty_transcription or not has_audio:
        seek = start_ms
    elif edits:
        first_position = edits[0]["position"]
        if interval_end is not None and expected_chars:
            ratio = min(1.0, max(0.0, first_position / len(expected_chars)))
            seek = start_ms + int(round(ratio * (interval_end - start_ms)))
        else:
            seek = start_ms
    else:
        seek = start_ms
    if interval_end is not None:
        seek = max(start_ms, min(interval_end, seek))
    else:
        seek = max(start_ms, seek)

    reasons: list[str] = []
    if empty_transcription:
        reasons.append("empty_transcription")
    if not has_audio:
        reasons.append("no_audio_track")
    if out_of_range:
        reasons.append("timestamp_out_of_range")
    if not has_audio or empty_transcription:
        match = False
    else:
        match = text_match and not out_of_range
    if not match and not (not has_audio or empty_transcription or out_of_range):
        reasons.append("dialogue_mismatch")
    if critical:
        reasons.append(f"critical_{critical_changes[0]}_change")
    if speaker_mismatch:
        reasons.append("speaker_mismatch")
    if desync:
        reasons.append("audio_video_desync")
    if not has_audio:
        reasons.append("manual_transcription_required")

    needs_human = bool(reasons)
    punctuation_only = bool(match and edits == [] and (ignored_expected or ignored_heard) and expected != heard)

    return {
        "match": match,
        "seekMs": seek,
        "needsHuman": needs_human,
        "edits": edits,
        "editCount": len(edits),
        "critical": critical,
        "criticalChanges": critical_changes,
        "reasons": reasons,
        "normalizedExpected": normalized_expected,
        "normalizedHeard": normalized_heard,
        "negations": {"expected": negations_expected, "heard": negations_heard},
        "numbers": {"expected": numbers_expected, "heard": numbers_heard},
        "emptyTranscription": empty_transcription,
        "hasAudioTrack": has_audio,
        "outOfRange": out_of_range,
        "punctuationOnly": punctuation_only,
        "speakerMismatch": speaker_mismatch,
        "speakerConfirmation": "manual_required",
        "lipSyncConfirmation": "manual_required",
        "desync": desync,
        "lipSyncOffsetMs": lip_offset,
        "syncToleranceMs": tolerance,
        "targetRange": {"startMs": start_ms, "endMs": interval_end},
        "modelRequests": 0,
        "providerCalls": 0,
        "paidRequests": {"image": 0, "video": 0, "audio": 0},
    }


def invalidate_reviews(payload: dict[str, Any]) -> dict[str, Any]:
    """同镜替换录音：仅该镜交付复核过期，其他原片结论保持。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    if "reviews" not in snapshot:
        raise DirectorError("missing_field", "缺少 reviews", path="reviews")
    reviews = snapshot["reviews"]
    if not isinstance(reviews, list):
        raise DirectorError("invalid_field", "reviews 必须是数组", path="reviews")
    replaced_shot = snapshot.get("replacedShotId")
    replaced_take = snapshot.get("replacedTakeId")
    if not isinstance(replaced_shot, str) or not replaced_shot:
        raise DirectorError("missing_field", "缺少 replacedShotId", path="replacedShotId")
    if replaced_take is not None and (not isinstance(replaced_take, str) or not replaced_take):
        raise DirectorError("invalid_field", "replacedTakeId 必须是非空字符串", path="replacedTakeId")

    seen = set()
    updated = []
    expired = 0
    preserved = 0
    for index, review in enumerate(reviews):
        path = f"reviews[{index}]"
        if not isinstance(review, dict):
            raise DirectorError("invalid_field", "复核项必须是对象", path=path)
        shot_id = review.get("shotId")
        if not isinstance(shot_id, str) or not shot_id:
            raise DirectorError("missing_field", "复核项缺少 shotId", path=f"{path}.shotId")
        if shot_id in seen:
            raise DirectorError(
                "duplicate_review",
                f"复核项重复：{shot_id}",
                path=f"{path}.shotId",
                affected_ids=[shot_id],
            )
        seen.add(shot_id)
        item = copy.deepcopy(review)
        matches_shot = shot_id == replaced_shot
        matches_take = replaced_take is None or item.get("takeId") is None or item.get("takeId") == replaced_take
        if matches_shot and matches_take:
            item["status"] = "expired"
            item["expiredBy"] = {"shotId": replaced_shot, "takeId": replaced_take}
            expired += 1
        else:
            preserved += 1
        updated.append(item)

    return {
        "reviews": updated,
        "expiredCount": expired,
        "preservedCount": preserved,
        "replacedShotId": replaced_shot,
        "replacedTakeId": replaced_take,
        "otherShotsPreserved": preserved > 0,
        "providerCalls": 0,
    }
