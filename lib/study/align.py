"""STUDY-001 单集对齐模型：30 秒窗对齐对白段与弹幕条，输出窗口、峰值段与可信度。

毫秒一律从单集起点计。时间对齐窗口是票内写死的 30 秒窗（``windowMs`` 载荷里显式
声明且必须等于 30000），弹幕按窗口计数，窗口内弹幕达到 10 条即为峰值窗（阈值写死），
连续峰值窗合并为一个弹幕峰值段。对白缺说话人记 ``unknown``、不猜名字；可信度取
``confirmed`` / ``inferred`` / ``unknown``；上下文引用缺失用 ``null``、不虚构条目；
弹幕缺失保留缺失（``danmakuMissing``），计数为 0 但不冒充实测采样，不出具峰值段。

输入键名照票内第 4 节样例（对白段 ``segmentId`` / ``speaker`` / ``startMs`` /
``endMs`` / ``text`` / ``confidence``，弹幕条 ``danmakuId`` / ``text`` /
``offsetMs``）；返回新对象，重复计算结果一致，输入对象不被修改。本模块是纯函数，
不做文件写入、UI、网络与计费。
"""

from collections.abc import Mapping
from typing import Any, Literal, TypeGuard

from lib.study import SCHEMA_VERSION, StudyError

UNKNOWN = "unknown"

#: 时间对齐窗口：票内口径固定 30 秒窗，毫秒从单集起点计。
WINDOW_MS = 30_000
#: 弹幕峰值阈值写死：窗口内弹幕条数 >= 10 即该窗口为峰值窗。
PEAK_DANMAKU_THRESHOLD = 10

Confidence = Literal["confirmed", "inferred", "unknown"]
CONFIDENCES: tuple[Confidence, ...] = ("confirmed", "inferred", "unknown")

SEGMENT_KEYS: tuple[str, ...] = ("segmentId", "speaker", "startMs", "endMs", "text", "confidence", "contextRef")
DANMAKU_KEYS: tuple[str, ...] = ("danmakuId", "text", "offsetMs")


class AlignError(StudyError):
    """单集对齐输入校验失败：携带对象 ID 与字段路径。"""


def _is_confidence(value: object) -> TypeGuard[Confidence]:
    return isinstance(value, str) and value in CONFIDENCES


def _require_id(item: Mapping[str, Any], key: str, *, index: int, kind: str) -> str:
    value = item.get(key)
    if not isinstance(value, str) or not value.strip():
        raise AlignError(
            f"{key} 必须是非空字符串",
            object_id=UNKNOWN,
            field_path=f"{kind}[{index}].{key}",
        )
    return value


def _require_ms(item: Mapping[str, Any], key: str, *, object_id: str, field_path: str) -> int:
    value = item.get(key)
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise AlignError(
            f"{key} 必须是毫秒非负整数",
            object_id=object_id,
            field_path=field_path,
        )
    return value


def _parse_segments(raw: Any) -> list[dict[str, Any]]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise AlignError("dialogue 必须是数组", object_id=UNKNOWN, field_path="dialogue")
    segments: list[dict[str, Any]] = []
    seen: dict[str, int] = {}
    for index, item in enumerate(raw):
        if not isinstance(item, Mapping):
            raise AlignError("对白段不是对象", object_id=UNKNOWN, field_path=f"dialogue[{index}]")
        segment_id = _require_id(item, "segmentId", index=index, kind="dialogue")
        if segment_id in seen:
            raise AlignError(
                f"segmentId 与 dialogue[{seen[segment_id]}] 重复",
                object_id=segment_id,
                field_path=f"dialogue[{index}].segmentId",
            )
        seen[segment_id] = index

        speaker = item.get("speaker")
        if speaker is None or (isinstance(speaker, str) and not speaker.strip()):
            speaker = UNKNOWN
        elif not isinstance(speaker, str):
            raise AlignError(
                "speaker 必须是字符串",
                object_id=segment_id,
                field_path=f"dialogue[{index}].speaker",
            )

        start_ms = _require_ms(item, "startMs", object_id=segment_id, field_path=f"dialogue[{index}].startMs")
        end_ms = _require_ms(item, "endMs", object_id=segment_id, field_path=f"dialogue[{index}].endMs")
        if end_ms < start_ms:
            raise AlignError(
                "endMs 不能早于 startMs",
                object_id=segment_id,
                field_path=f"dialogue[{index}].endMs",
            )

        text = item.get("text")
        if not isinstance(text, str) or not text.strip():
            raise AlignError(
                "text 必须是非空字符串",
                object_id=segment_id,
                field_path=f"dialogue[{index}].text",
            )

        confidence = item.get("confidence")
        if confidence is None:
            confidence = UNKNOWN
        elif not _is_confidence(confidence):
            raise AlignError(
                f"confidence 必须取 {CONFIDENCES} 之一",
                object_id=segment_id,
                field_path=f"dialogue[{index}].confidence",
            )

        context_ref = item.get("contextRef")
        if context_ref is None or (isinstance(context_ref, str) and not context_ref.strip()):
            context_ref = None
        elif not isinstance(context_ref, str):
            raise AlignError(
                "contextRef 必须是字符串或 null",
                object_id=segment_id,
                field_path=f"dialogue[{index}].contextRef",
            )

        segment: dict[str, Any] = {
            "segmentId": segment_id,
            "speaker": speaker,
            "startMs": start_ms,
            "endMs": end_ms,
            "text": text,
            "confidence": confidence,
            "contextRef": context_ref,
        }
        for key, value in item.items():
            if key not in segment:
                segment[key] = value
        segments.append(segment)
    return segments


def _parse_danmaku(raw: Any) -> list[dict[str, Any]]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise AlignError("danmaku 必须是数组", object_id=UNKNOWN, field_path="danmaku")
    items: list[dict[str, Any]] = []
    seen: dict[str, int] = {}
    for index, item in enumerate(raw):
        if not isinstance(item, Mapping):
            raise AlignError("弹幕条不是对象", object_id=UNKNOWN, field_path=f"danmaku[{index}]")
        danmaku_id = _require_id(item, "danmakuId", index=index, kind="danmaku")
        if danmaku_id in seen:
            raise AlignError(
                f"danmakuId 与 danmaku[{seen[danmaku_id]}] 重复",
                object_id=danmaku_id,
                field_path=f"danmaku[{index}].danmakuId",
            )
        seen[danmaku_id] = index

        text = item.get("text")
        if not isinstance(text, str) or not text.strip():
            raise AlignError(
                "text 必须是非空字符串",
                object_id=danmaku_id,
                field_path=f"danmaku[{index}].text",
            )
        offset_ms = _require_ms(item, "offsetMs", object_id=danmaku_id, field_path=f"danmaku[{index}].offsetMs")

        entry: dict[str, Any] = {"danmakuId": danmaku_id, "text": text, "offsetMs": offset_ms}
        for key, value in item.items():
            if key not in entry:
                entry[key] = value
        items.append(entry)
    return items


def align_episode(payload: object) -> dict[str, Any]:
    """以 30 秒窗对齐对白段与弹幕条，返回新对象：窗口、弹幕峰值段与可信度。

    返回键固定为 ``schemaVersion``、``segments``（含 ``confidence`` 与 ``contextRef``
    的对白段）、``windows``（``windowIndex`` / ``startMs`` / ``endMs`` /
    ``danmakuCount`` / ``isPeak``）、``peaks``（峰值段，连续峰值窗合并，带
    ``windowIndexes``）、``peakCount``、``danmakuCount`` 与 ``danmakuMissing``。
    """
    if not isinstance(payload, Mapping):
        raise AlignError("载荷不是对象", object_id=UNKNOWN, field_path="payload")
    version = payload.get("schemaVersion")
    if version is not None and version != SCHEMA_VERSION:
        raise AlignError(
            f"schemaVersion 只支持 {SCHEMA_VERSION}",
            object_id=UNKNOWN,
            field_path="schemaVersion",
        )

    window_ms = payload.get("windowMs")
    if isinstance(window_ms, bool) or not isinstance(window_ms, int) or window_ms != WINDOW_MS:
        raise AlignError(
            f"windowMs 必须是 {WINDOW_MS}（30 秒窗）",
            object_id=UNKNOWN,
            field_path="windowMs",
        )

    segments = _parse_segments(payload.get("dialogue"))
    danmaku = _parse_danmaku(payload.get("danmaku"))

    counts: dict[int, int] = {}
    last_index = -1
    for item in danmaku:
        item_index = item["offsetMs"] // window_ms
        counts[item_index] = counts.get(item_index, 0) + 1
        last_index = max(last_index, item_index)
    for segment in segments:
        start_ms = segment["startMs"]
        end_ms = segment["endMs"]
        segment_last = (end_ms - 1) // window_ms if end_ms > start_ms else start_ms // window_ms
        last_index = max(last_index, segment_last)

    windows: list[dict[str, Any]] = []
    for index in range(last_index + 1):
        danmaku_count = counts.get(index, 0)
        window: dict[str, Any] = {
            "windowIndex": index,
            "startMs": index * window_ms,
            "endMs": (index + 1) * window_ms,
            "danmakuCount": danmaku_count,
            "isPeak": danmaku_count >= PEAK_DANMAKU_THRESHOLD,
        }
        windows.append(window)

    peaks: list[dict[str, Any]] = []
    run_start: int | None = None
    for index, window in enumerate(windows):
        if window["isPeak"]:
            if run_start is None:
                run_start = index
        elif run_start is not None:
            peaks.append(_peak_segment(len(peaks), run_start, index - 1, window_ms))
            run_start = None
    if run_start is not None:
        peaks.append(_peak_segment(len(peaks), run_start, last_index, window_ms))

    return {
        "schemaVersion": SCHEMA_VERSION,
        "segments": segments,
        "windows": windows,
        "peaks": peaks,
        "peakCount": len(peaks),
        "danmakuCount": len(danmaku),
        "danmakuMissing": not danmaku,
    }


def _peak_segment(peak_index: int, first_window: int, last_window: int, window_ms: int) -> dict[str, Any]:
    """把连续峰值窗 [first_window, last_window] 合并成一个弹幕峰值段。"""
    return {
        "peakIndex": peak_index,
        "startMs": first_window * window_ms,
        "endMs": (last_window + 1) * window_ms,
        "windowIndexes": list(range(first_window, last_window + 1)),
    }
