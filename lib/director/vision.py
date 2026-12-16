"""VISION-001：视觉审片定位穿帮、身份变化与动作缺失的纯规则。

按真实可解码时间抽取首、中、尾与动作点帧；校验模型回包的时间范围、证据帧
（必须引用实际采样时间与主体）、置信度与期望回显。越界时间、虚构证据帧、
缺证据或低于 0.8 置信度均进入人工复核；低置信度不触发重拍。
按原片哈希、参考版本、提示版本缓存，同一原片重复审片不新增模型请求。
"""

import copy
import hashlib
import json
import math
import re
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


CATEGORIES = ("prop", "identity", "action")
LOW_CONFIDENCE = 0.8
_PROP_RE = re.compile(r"手中|道具|持有|握着|拿着|铜铃|在.{0,12}手")
_ACTION_WORDS = ("动作", "未做", "没有", "缺失", "少了", "未出现", "漏", "抬手", "转身", "递过去", "拿起")
_IDENTITY_WORDS = ("身份", "变成", "换脸", "长相", "脸", "服饰", "衣服", "发型", "替身", "不是同一人")


def _derive_category(expected, observed):
    if expected == observed:
        return "none"
    for text in (expected, observed):
        if _PROP_RE.search(text):
            return "prop"
    for text in (expected, observed):
        if any(word in text for word in _ACTION_WORDS):
            return "action"
    if any(word in expected + observed for word in _IDENTITY_WORDS):
        return "identity"
    return "identity"


def sample_frames(duration_ms, evidence_ms, action_ms=()):
    """把首、中、尾与动作点锚定到最接近的真实可解码时间。"""

    if not evidence_ms:
        return []
    anchors = [0, duration_ms // 2, duration_ms]
    for action in action_ms:
        anchors.append(max(0, min(duration_ms, action)))
    snapshots = []
    for anchor in anchors:
        nearest = min(evidence_ms, key=lambda frame: (abs(frame - anchor), frame))
        if nearest not in snapshots:
            snapshots.append(nearest)
    return snapshots


def _nearest(evidence_ms, target):
    if not evidence_ms:
        return None
    return min(evidence_ms, key=lambda frame: (abs(frame - target), frame))


def _parse_evidence_item(item, valid_times):
    if isinstance(item, str):
        match = re.match(r"^\s*(\d+)\s*(?:ms)?\s*[:：]\s*(.+?)\s*$", item)
        if not match:
            return None, "invalid_evidence_item"
        time_ms = int(match.group(1))
        subject = match.group(2)
    elif isinstance(item, dict):
        time_ms = item.get("timeMs", item.get("ms"))
        subject = item.get("subject")
    else:
        return None, "invalid_evidence_item"
    if not _is_int(time_ms) or time_ms not in valid_times:
        return None, "fabricated_evidence_frame"
    if not isinstance(subject, str) or not subject.strip():
        return None, "missing_evidence_subject"
    return {"timeMs": time_ms, "subject": subject.strip()}, None


def validate_review(payload: dict[str, Any]) -> dict[str, Any]:
    """校验审片输入与模型回包，输出可定位的复核结论；纯函数无模型请求。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    for key in ("durationMs", "evidenceMs", "expected", "observed"):
        if key not in snapshot:
            raise DirectorError("missing_field", f"缺少 {key}", path=key)
    duration_ms = snapshot["durationMs"]
    if not _is_int(duration_ms) or duration_ms <= 0:
        raise DirectorError("invalid_field", "durationMs 必须是正整数", path="durationMs")
    evidence_ms = snapshot["evidenceMs"]
    if not isinstance(evidence_ms, list):
        raise DirectorError("invalid_field", "evidenceMs 必须是数组", path="evidenceMs")
    seen = set()
    sorted_times = []
    for index, item in enumerate(evidence_ms):
        path = f"evidenceMs[{index}]"
        if not _is_int(item):
            raise DirectorError("invalid_field", "采样时间必须是整数毫秒", path=path)
        if item < 0 or item > duration_ms:
            raise DirectorError("invalid_field", "采样时间必须在片长范围内", path=path)
        if item in seen:
            raise DirectorError("duplicate_frame", f"采样时间重复：{item}", path=path)
        seen.add(item)
        sorted_times.append(item)
    if sorted_times != sorted(sorted_times):
        raise DirectorError("invalid_field", "evidenceMs 必须按时间递增", path="evidenceMs")
    expected_text = snapshot["expected"]
    observed_text = snapshot["observed"]
    for key, value in (("expected", expected_text), ("observed", observed_text)):
        if not isinstance(value, str) or not value.strip():
            raise DirectorError("invalid_field", f"{key} 必须是非空字符串", path=key)

    action_ms = snapshot.get("actionMs", [])
    if not isinstance(action_ms, list) or any(not _is_int(item) or item < 0 for item in action_ms):
        raise DirectorError("invalid_field", "actionMs 必须是非负整数数组", path="actionMs")
    neighbor_tail = snapshot.get("neighborTailMs")
    if neighbor_tail is not None and (not _is_int(neighbor_tail) or neighbor_tail < -1):
        raise DirectorError("invalid_field", "neighborTailMs 必须是整数毫秒", path="neighborTailMs")
    if neighbor_tail is not None and neighbor_tail >= 0 and neighbor_tail not in seen:
        # 相邻镜尾帧只作为上下文，不混入本镜可引用证据
        neighbor_valid = True
    else:
        neighbor_valid = False

    category_hint = snapshot.get("category")
    if category_hint is not None and category_hint not in CATEGORIES:
        raise DirectorError("invalid_field", f"未知审片类别：{category_hint}", path="category")

    valid_times = set(sorted_times)
    sampled = sample_frames(duration_ms, sorted_times, action_ms)
    derived_category = category_hint or _derive_category(expected_text.strip(), observed_text.strip())
    mismatch = expected_text.strip() != observed_text.strip()
    middle = _nearest(sorted_times, duration_ms // 2)

    result = snapshot.get("result", snapshot.get("response"))
    manual_reasons: list[str] = []
    rejected = False
    rejected_reason = None
    category = derived_category
    at_ms = middle
    confidence = None
    evidence: list[dict[str, Any]] = []
    evidence_sufficient = False

    if not sorted_times:
        manual_reasons.append("missing_frames")

    if result is not None:
        if not isinstance(result, dict):
            rejected = True
            rejected_reason = "invalid_result"
        else:
            raw_confidence = result.get("confidence")
            if (
                isinstance(raw_confidence, bool)
                or not isinstance(raw_confidence, (int, float))
                or not math.isfinite(float(raw_confidence))
                or not 0.0 <= float(raw_confidence) <= 1.0
            ):
                rejected = True
                rejected_reason = "invalid_confidence"
            else:
                confidence = float(raw_confidence)

            raw_category = result.get("category")
            result_category = None
            if isinstance(raw_category, str) and raw_category in (*CATEGORIES, "none"):
                result_category = raw_category
            elif raw_category is not None:
                rejected = True
                rejected_reason = rejected_reason or "invalid_category"

            raw_time = result.get("atMs", result.get("timeMs"))
            result_time = None
            if raw_time is not None:
                if not _is_int(raw_time) or raw_time < 0 or raw_time > duration_ms:
                    rejected = True
                    rejected_reason = rejected_reason or "time_out_of_range"
                else:
                    result_time = raw_time

            for echo_key in ("expected", "observed"):
                if echo_key in result and result[echo_key] != snapshot[echo_key]:
                    rejected = True
                    rejected_reason = rejected_reason or "expected_mismatch"

            raw_evidence = result.get("evidence")
            if not isinstance(raw_evidence, list) or not raw_evidence:
                manual_reasons.append("no_evidence")
            else:
                parsed_evidence = []
                for index, item in enumerate(raw_evidence):
                    parsed, error = _parse_evidence_item(item, valid_times)
                    if error is not None:
                        rejected = True
                        rejected_reason = rejected_reason or error
                        break
                    parsed_evidence.append(parsed)
                if not rejected:
                    evidence = parsed_evidence
                    evidence_sufficient = True

            if result_category is not None and not rejected:
                category = result_category
            if result_time is not None and not rejected:
                at_ms = result_time
            if not rejected and confidence is not None and confidence < LOW_CONFIDENCE:
                manual_reasons.append("low_confidence")
            if rejected:
                # 拒收回包：不采用不可信字段，保留可推导的定位线索并交人工复核
                evidence = []
                evidence_sufficient = False
                if "time_out_of_range" in str(rejected_reason):
                    manual_reasons.append("time_out_of_range")
                elif rejected_reason in ("fabricated_evidence_frame", "invalid_evidence_item"):
                    manual_reasons.append("fabricated_evidence")
                category = derived_category
                at_ms = middle
    else:
        manual_reasons.append("no_model_evidence")

    if mismatch and not rejected:
        manual_reasons.append("mismatch_detected")
    if not evidence_sufficient and "no_evidence" not in manual_reasons and "fabricated_evidence" not in manual_reasons:
        if result is None:
            manual_reasons.append("no_evidence")

    review = bool(
        mismatch
        or rejected
        or confidence is None
        or confidence < LOW_CONFIDENCE
        or not evidence_sufficient
        or not sorted_times
    )
    if not review and expected_text.strip() == observed_text.strip():
        category = "none"
        at_ms = None

    retrigger = bool(
        review
        and not rejected
        and confidence is not None
        and confidence >= LOW_CONFIDENCE
        and evidence_sufficient
        and mismatch
    )
    if review and confidence is not None and confidence < LOW_CONFIDENCE:
        retrigger = False

    cache_basis = {
        "sourceHash": snapshot.get("sourceHash"),
        "referenceVersion": snapshot.get("referenceVersion"),
        "promptVersion": snapshot.get("promptVersion"),
        "durationMs": duration_ms,
        "evidenceMs": sorted_times,
        "expected": expected_text,
        "observed": observed_text,
    }
    cache_key = hashlib.sha256(json.dumps(cache_basis, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    cached = snapshot.get("cachedResult")
    cache_hit = isinstance(cached, dict)
    if cache_hit:
        merged = copy.deepcopy(cached)
        merged["cacheHit"] = True
        merged["modelRequests"] = 0
        return merged

    return {
        "category": category,
        "atMs": at_ms,
        "review": review,
        "rejected": rejected,
        "rejectedReason": rejected_reason,
        "confidence": confidence,
        "evidence": evidence,
        "evidenceSufficient": evidence_sufficient,
        "sampledFrames": sampled,
        "evidenceFrames": sorted_times,
        "neighborTailMs": neighbor_tail if neighbor_valid else None,
        "manualReviewReasons": manual_reasons,
        "lowConfidence": bool(confidence is not None and confidence < LOW_CONFIDENCE),
        "retrigger": retrigger,
        "retriggerRequests": 1 if retrigger else 0,
        "cacheKey": cache_key,
        "cacheHit": False,
        "modelRequests": 0,
        "providerCalls": 0,
        "paidRequests": {"image": 0, "video": 0, "audio": 0},
    }
