"""MIX-001：保留背景声、局部替换对白与等长分轨导出的纯领域规则。

时间线按微秒边界一次转换为 48 kHz 样本索引，轨长 = 终点样本 - 起点样本；
输出等长 PCM 分轨（短轨补静音，不截断过长录音）。按镜支持保留、补无声、
提取背景后换人声、整轨替换，录音优先于 TTS；原片背景与新增 BGM 分开计。
缺少分离器要求显式选择保留或整轨替换；分离失败回退保留原声与上一次成片。
纯函数：不写盘、不调用 FFmpeg/网络、不计费。
"""

import copy
import math
from decimal import ROUND_HALF_UP, Decimal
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


SAMPLE_RATE = 48000
TRACK_KINDS = {
    "dialogue": "dialogue",
    "voice": "dialogue",
    "background": "background",
    "ambient": "background",
    "music": "music",
    "bgm": "music",
}
STRATEGIES = {
    "preserve": "preserve",
    "silence": "silence",
    "extract_background_replace_voice": "extract_background_replace_voice",
    "extract_background": "extract_background_replace_voice",
    "replace": "replace",
    "replace_all": "replace",
    "replace_track": "replace",
}


def us_to_samples(microseconds: int) -> int:
    """微秒边界一次转换为 48 kHz 样本索引（四舍五入，全程整数运算）。"""

    if not _is_int(microseconds) or microseconds < 0:
        raise DirectorError("invalid_field", "微秒边界必须是非负整数", path="startUs")
    return (microseconds * SAMPLE_RATE + 500_000) // 1_000_000


def _duration_field(raw, name, path, take_id):
    candidates: list[tuple[str, int]] = []
    us_key, ms_key = f"{name}Us", f"{name}Ms"
    if us_key in raw and raw[us_key] is not None:
        value = raw[us_key]
        if not _is_int(value) or value < 0:
            raise DirectorError(
                "invalid_field", f"{us_key} 必须是非负整数微秒", path=f"{path}.{us_key}", affected_ids=[take_id]
            )
        candidates.append((us_key, value))
    if ms_key in raw and raw[ms_key] is not None:
        value = raw[ms_key]
        if not _is_int(value) or value < 0:
            raise DirectorError(
                "invalid_field", f"{ms_key} 必须是非负整数毫秒", path=f"{path}.{ms_key}", affected_ids=[take_id]
            )
        candidates.append((ms_key, value * 1000))
    nested = raw.get(name)
    if nested is not None:
        if not isinstance(nested, dict):
            raise DirectorError("invalid_field", f"{name} 必须是对象", path=f"{path}.{name}", affected_ids=[take_id])
        if "durationUs" in nested:
            value = nested["durationUs"]
            if not _is_int(value) or value < 0:
                raise DirectorError(
                    "invalid_field",
                    "durationUs 必须是非负整数",
                    path=f"{path}.{name}.durationUs",
                    affected_ids=[take_id],
                )
            candidates.append((f"{name}.durationUs", value))
        if "durationMs" in nested:
            value = nested["durationMs"]
            if not _is_int(value) or value < 0:
                raise DirectorError(
                    "invalid_field",
                    "durationMs 必须是非负整数",
                    path=f"{path}.{name}.durationMs",
                    affected_ids=[take_id],
                )
            candidates.append((f"{name}.durationMs", value * 1000))
    if not candidates:
        return None
    first_key, first_value = candidates[0]
    for other_key, other_value in candidates[1:]:
        if other_value != first_value:
            raise DirectorError(
                "invalid_field",
                f"{first_key} 与 {other_key} 冲突",
                path=f"{path}.{name}",
                affected_ids=[take_id],
            )
    return first_value


def _parse_boundaries(snapshot):
    has_start = "startUs" in snapshot and snapshot["startUs"] is not None
    has_end = "endUs" in snapshot and snapshot["endUs"] is not None
    seconds = snapshot.get("seconds", snapshot.get("durationSeconds"))
    if has_start or has_end:
        if not (has_start and has_end):
            raise DirectorError(
                "missing_field", "startUs 与 endUs 必须同时提供", path="endUs" if has_start else "startUs"
            )
        start_us, end_us = snapshot["startUs"], snapshot["endUs"]
        if not _is_int(start_us) or start_us < 0:
            raise DirectorError("invalid_field", "startUs 必须是非负整数微秒", path="startUs")
        if not _is_int(end_us) or end_us <= start_us:
            raise DirectorError("invalid_field", "endUs 必须大于 startUs", path="endUs")
        if seconds is not None:
            if isinstance(seconds, bool) or not isinstance(seconds, (int, float)) or not math.isfinite(float(seconds)):
                raise DirectorError("invalid_field", "seconds 必须是数值", path="seconds")
            computed = int((Decimal(str(seconds)) * Decimal(1_000_000)).to_integral_value(rounding=ROUND_HALF_UP))
            if computed != end_us - start_us:
                raise DirectorError("invalid_field", "seconds 与 startUs/endUs 冲突", path="seconds")
        return start_us, end_us

    if "durationUs" in snapshot and snapshot["durationUs"] is not None:
        duration_us = snapshot["durationUs"]
        if not _is_int(duration_us) or duration_us <= 0:
            raise DirectorError("invalid_field", "durationUs 必须是正整数微秒", path="durationUs")
        return 0, duration_us

    if seconds is None:
        raise DirectorError("missing_field", "缺少 seconds 或 startUs/endUs", path="seconds")
    if (
        isinstance(seconds, bool)
        or not isinstance(seconds, (int, float))
        or not math.isfinite(float(seconds))
        or float(seconds) <= 0
    ):
        raise DirectorError("invalid_field", "seconds 必须是正数", path="seconds")
    duration_us = int((Decimal(str(seconds)) * Decimal(1_000_000)).to_integral_value(rounding=ROUND_HALF_UP))
    return 0, duration_us


def _parse_track(raw, index, start_us, end_us):
    path = f"tracks[{index}]"
    if isinstance(raw, str):
        kind = TRACK_KINDS.get(raw)
        if kind is None:
            raise DirectorError("invalid_track_kind", f"未知轨道类型：{raw}", path=path, affected_ids=[raw])
        return {
            "kind": kind,
            "strategy": "preserve",
            "startUs": start_us,
            "endUs": end_us,
            "recordingUs": None,
            "ttsUs": None,
            "replacementUs": None,
            "path": path,
        }
    if not isinstance(raw, dict):
        raise DirectorError("invalid_field", "轨道必须是字符串或对象", path=path)
    raw_kind = raw.get("kind", raw.get("type"))
    if not isinstance(raw_kind, str) or not raw_kind:
        raise DirectorError("missing_field", "轨道缺少 kind", path=f"{path}.kind")
    kind = TRACK_KINDS.get(raw_kind)
    if kind is None:
        raise DirectorError("invalid_track_kind", f"未知轨道类型：{raw_kind}", path=path, affected_ids=[raw_kind])
    raw_strategy = raw.get("strategy", raw.get("mode", "preserve"))
    if not isinstance(raw_strategy, str) or raw_strategy not in STRATEGIES:
        raise DirectorError(
            "invalid_strategy",
            f"未知轨道策略：{raw_strategy}",
            path=f"{path}.strategy",
            affected_ids=[kind],
        )
    strategy = STRATEGIES[raw_strategy]
    if strategy == "extract_background_replace_voice" and kind != "dialogue":
        raise DirectorError(
            "invalid_strategy",
            "提取背景后换人声仅适用于对白轨",
            path=f"{path}.strategy",
            affected_ids=[kind],
        )
    track_start = start_us
    track_end = end_us
    if "startUs" in raw or "endUs" in raw:
        if "startUs" not in raw or "endUs" not in raw:
            raise DirectorError("missing_field", "轨道 startUs/endUs 必须同时提供", path=path, affected_ids=[kind])
        track_start, track_end = raw["startUs"], raw["endUs"]
        if not _is_int(track_start) or track_start < 0:
            raise DirectorError(
                "invalid_field", "轨道 startUs 必须是非负整数", path=f"{path}.startUs", affected_ids=[kind]
            )
        if not _is_int(track_end) or track_end <= track_start:
            raise DirectorError(
                "invalid_field", "轨道 endUs 必须大于 startUs", path=f"{path}.endUs", affected_ids=[kind]
            )
    return {
        "kind": kind,
        "strategy": strategy,
        "startUs": track_start,
        "endUs": track_end,
        "recordingUs": _duration_field(raw, "recording", path, kind),
        "ttsUs": _duration_field(raw, "tts", path, kind),
        "replacementUs": _duration_field(raw, "replacement", path, kind),
        "path": path,
    }


def plan_stems(payload: dict[str, Any]) -> dict[str, Any]:
    """生成 48 kHz 等长分轨计划与局部替换/失败回退标记。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    if "sampleRate" not in snapshot:
        raise DirectorError("missing_field", "缺少 sampleRate", path="sampleRate")
    sample_rate = snapshot["sampleRate"]
    if sample_rate != SAMPLE_RATE:
        raise DirectorError(
            "invalid_sample_rate",
            "仅支持 48000 Hz PCM 输出",
            path="sampleRate",
            affected_ids=[str(sample_rate)],
        )
    start_us, end_us = _parse_boundaries(snapshot)
    global_start_sample = us_to_samples(start_us)
    global_end_sample = us_to_samples(end_us)
    samples_per_channel = global_end_sample - global_start_sample

    if "tracks" not in snapshot:
        raise DirectorError("missing_field", "缺少 tracks", path="tracks")
    raw_tracks = snapshot["tracks"]
    if not isinstance(raw_tracks, list):
        raise DirectorError("invalid_field", "tracks 必须是数组", path="tracks")
    tracks = []
    seen_kinds = set()
    for index, raw in enumerate(raw_tracks):
        track = _parse_track(raw, index, start_us, end_us)
        if track["kind"] in seen_kinds:
            raise DirectorError(
                "duplicate_track",
                f"同一轨道类型重复：{track['kind']}",
                path=f"tracks[{index}]",
                affected_ids=[track["kind"]],
            )
        seen_kinds.add(track["kind"])
        tracks.append(track)

    separator_available = snapshot.get("separatorAvailable", True)
    if not isinstance(separator_available, bool):
        raise DirectorError("invalid_field", "separatorAvailable 必须是布尔值", path="separatorAvailable")
    separation_failed = snapshot.get("separationFailed", False)
    if not isinstance(separation_failed, bool):
        raise DirectorError("invalid_field", "separationFailed 必须是布尔值", path="separationFailed")
    previous_render = snapshot.get("previousRender")
    if previous_render is not None and not isinstance(previous_render, (str, dict)):
        raise DirectorError("invalid_field", "previousRender 必须是标识或对象", path="previousRender")

    needs_extraction = any(track["strategy"] == "extract_background_replace_voice" for track in tracks)
    blocked_missing_separator = bool(needs_extraction and not separator_available)
    fallback_preserve = bool(needs_extraction and separator_available and separation_failed)

    status = "ok"
    action = "mix"
    warnings: list[str] = []
    if blocked_missing_separator:
        status = "blocked_missing_separator"
        action = "choose_preserve_or_replace"
        warnings.append("separator_unavailable")
    elif fallback_preserve:
        status = "separation_failed_fallback"
        action = "preserve_original"
        warnings.append("separation_failed")

    stems: list[dict[str, Any]] = []
    adjustment_reason = None
    overrun_us = 0
    required_samples = None
    available_samples_for_overrun = None
    current_track_id = None

    for track in tracks:
        kind = track["kind"]
        path = track["path"]
        track_start_us, track_end_us = track["startUs"], track["endUs"]
        track_start_sample = us_to_samples(track_start_us)
        track_end_sample = us_to_samples(track_end_us)
        length_samples = track_end_sample - track_start_sample
        strategy = track["strategy"]
        effective_strategy = strategy
        if strategy == "extract_background_replace_voice" and (blocked_missing_separator or fallback_preserve):
            effective_strategy = "preserve"

        source = "original"
        voice_source = None
        content_samples = length_samples
        padding_samples = 0
        padded = False
        extracted_background = False
        recording_used = False
        replacement_used = False

        if effective_strategy == "preserve":
            source = "original"
            content_samples = length_samples
        elif effective_strategy == "silence":
            source = "silence"
            content_samples = 0
            padding_samples = length_samples
            padded = True
        else:
            if effective_strategy == "extract_background_replace_voice":
                if track["recordingUs"] is None and track["ttsUs"] is None:
                    raise DirectorError(
                        "missing_field",
                        "提取背景换人声需要 recording 或 tts 时长",
                        path=f"{path}.recording",
                        affected_ids=[kind],
                    )
                extracted_background = True
                chosen_us = track["recordingUs"] if track["recordingUs"] is not None else track["ttsUs"]
                if track["recordingUs"] is not None:
                    source = "recording"
                    voice_source = "recording"
                    recording_used = True
                else:
                    source = "tts"
                    voice_source = "tts"
            else:  # replace
                if kind == "dialogue":
                    if track["recordingUs"] is not None:
                        chosen_us = track["recordingUs"]
                        source = "recording"
                        voice_source = "recording"
                        recording_used = True
                    elif track["ttsUs"] is not None:
                        chosen_us = track["ttsUs"]
                        source = "tts"
                        voice_source = "tts"
                    elif track["replacementUs"] is not None:
                        chosen_us = track["replacementUs"]
                        source = "replacement"
                        voice_source = "replacement"
                        replacement_used = True
                    else:
                        raise DirectorError(
                            "missing_field",
                            "整轨替换需要 recording/tts/replacement 时长",
                            path=f"{path}.replacement",
                            affected_ids=[kind],
                        )
                else:
                    if track["replacementUs"] is None:
                        raise DirectorError(
                            "missing_field",
                            "整轨替换需要 replacement 时长",
                            path=f"{path}.replacement",
                            affected_ids=[kind],
                        )
                    chosen_us = track["replacementUs"]
                    source = "replacement"
                    replacement_used = True

            chosen_samples = us_to_samples(chosen_us)
            if chosen_us > track_end_us - track_start_us:
                adjustment_reason = (
                    "recording_longer_than_available"
                    if source == "recording"
                    else (
                        "dialogue_longer_than_available"
                        if kind == "dialogue" and source == "tts"
                        else "replacement_longer_than_available"
                    )
                )
                current_track_id = kind
                overrun_us = chosen_us - (track_end_us - track_start_us)
                required_samples = chosen_samples
                available_samples_for_overrun = length_samples
                break
            content_samples = chosen_samples
            if content_samples < length_samples:
                padding_samples = length_samples - content_samples
                padded = True

        stem = {
            "kind": kind,
            "strategy": effective_strategy,
            "requestedStrategy": strategy,
            "source": source,
            "voiceSource": voice_source,
            "startUs": track_start_us,
            "endUs": track_end_us,
            "startSample": track_start_sample,
            "endSample": track_end_sample,
            "lengthSamples": length_samples,
            "contentSamples": content_samples,
            "paddingSamples": padding_samples,
            "padded": padded,
            "outputLengthSamples": samples_per_channel,
            "recordingPreferred": recording_used,
            "replacementUsed": replacement_used,
            "preservedOriginal": source == "original",
        }
        stems.append(stem)
        if extracted_background and effective_strategy == "extract_background_replace_voice":
            stems.append(
                {
                    "kind": "background",
                    "strategy": "extract_background",
                    "requestedStrategy": strategy,
                    "source": "extracted_background",
                    "voiceSource": None,
                    "startUs": track_start_us,
                    "endUs": track_end_us,
                    "startSample": track_start_sample,
                    "endSample": track_end_sample,
                    "lengthSamples": length_samples,
                    "contentSamples": length_samples,
                    "paddingSamples": 0,
                    "padded": False,
                    "outputLengthSamples": samples_per_channel,
                    "recordingPreferred": False,
                    "replacementUsed": False,
                    "preservedOriginal": True,
                }
            )

    if adjustment_reason is not None:
        return {
            "status": "needs_edit_adjustment",
            "action": "adjust_clip",
            "samplesPerChannel": samples_per_channel,
            "sampleRate": SAMPLE_RATE,
            "stems": [],
            "stemCounts": {},
            "needsEditAdjustment": True,
            "adjustmentReason": adjustment_reason,
            "truncated": False,
            "overrunUs": overrun_us,
            "overrunSamples": max(0, (required_samples or 0) - (available_samples_for_overrun or 0)),
            "requiredSamples": required_samples,
            "availableSamples": available_samples_for_overrun,
            "affectedTrack": current_track_id,
            "newVideoCalls": 0,
            "newAudioCalls": 0,
            "preservedOriginal": True,
            "previousRenderPreserved": True,
            "mixVersionSwitched": False,
            "warnings": ["edit_adjustment_required"],
            "providerCalls": 0,
            "paidRequests": {"image": 0, "video": 0, "audio": 0},
        }

    stem_counts: dict[str, int] = {}
    for stem in stems:
        key = f"{stem['kind']}:{stem['source']}"
        stem_counts[key] = stem_counts.get(key, 0) + 1
    background_stems = [stem for stem in stems if stem["kind"] == "background"]
    if any(stem["source"] == "extracted_background" for stem in background_stems):
        background_source = "extracted"
    elif background_stems:
        background_source = background_stems[0]["source"]
    else:
        background_source = None
    music_stems = [stem for stem in stems if stem["kind"] == "music"]
    music_source = music_stems[0]["source"] if music_stems else None

    return {
        "status": status,
        "action": action,
        "samplesPerChannel": samples_per_channel,
        "sampleRate": SAMPLE_RATE,
        "durationUs": end_us - start_us,
        "startSample": global_start_sample,
        "endSample": global_end_sample,
        "stems": stems,
        "stemCounts": stem_counts,
        "stemCount": len(stems),
        "allStemsEqualLength": True,
        "equalLengthSamples": samples_per_channel,
        "backgroundSource": background_source,
        "musicSource": music_source,
        "backgroundAndBgmSeparate": True,
        "originalBackgroundPreserved": bool(background_source is not None),
        "originalMusicPreserved": music_source == "original",
        "needsEditAdjustment": False,
        "truncated": False,
        "preservedOriginal": True,
        "separationFailed": fallback_preserve,
        "separatorRequired": bool(needs_extraction and not separator_available),
        "requiredChoices": ["preserve", "replace"] if blocked_missing_separator else [],
        "previousRenderPreserved": True,
        "previousRender": copy.deepcopy(previous_render),
        "mixVersionSwitched": False,
        "newVideoCalls": 0,
        "newAudioCalls": 0,
        "warnings": warnings,
        "providerCalls": 0,
        "paidRequests": {"image": 0, "video": 0, "audio": 0},
    }
