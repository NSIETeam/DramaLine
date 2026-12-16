"""MODEL-001：按已配置候选模型能力解析资格、排除理由与待核实项的纯领域规则。

只做本地能力比较：不查询供应商、不写文件、不发起任何付费请求。
能力缺失与能力为 false 必须区分：前者进入 ``pending`` 待核实，后者给出明确的
``unsupported_*`` 排除理由。
"""

import copy
import math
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


def _snake(name):
    out = []
    for index, char in enumerate(name):
        if char.isupper() and index > 0:
            out.append("_")
        out.append(char.lower())
    return "".join(out)


def _model_field(model, keys, default: Any = None) -> tuple[Any, bool]:
    for key in keys:
        if key in model:
            return model[key], True
    for key in keys:
        if key in model:
            return model[key], True
    return default, False


def _require_dict(payload):
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    return payload


def _parse_request(payload):
    root = _require_dict(payload)
    request: dict[str, Any] = {}

    if "ratio" not in root:
        raise DirectorError("missing_field", "缺少目标画幅 ratio", path="ratio")
    ratio = root["ratio"]
    if not isinstance(ratio, str) or not ratio:
        raise DirectorError("invalid_field", "ratio 必须是非空字符串", path="ratio")
    parts = ratio.split(":")
    if len(parts) != 2 or not all(part.isdigit() and int(part) > 0 for part in parts):
        raise DirectorError("invalid_field", "ratio 必须形如 W:H", path="ratio")
    request["ratio"] = ratio

    duration, present = _model_field(root, ("durationSeconds", "duration"))
    if present and duration is not None:
        if not _is_int(duration) or duration <= 0:
            raise DirectorError("invalid_field", "durationSeconds 必须是正整数", path="durationSeconds")
        request["durationSeconds"] = duration
    elif present:
        request["durationSeconds"] = None
    if "duration" in root and "durationSeconds" in root and root["duration"] != root["durationSeconds"]:
        raise DirectorError("invalid_field", "duration 与 durationSeconds 冲突", path="duration")

    refs, present = _model_field(root, ("refs", "referenceCount"))
    if not present:
        refs = 0
    if not isinstance(refs, int) or isinstance(refs, bool) or refs < 0:
        raise DirectorError("invalid_field", "refs 必须是非负整数", path="refs")
    request["refs"] = refs

    audio, present = _model_field(root, ("needsAudio", "audio"))
    if present and not isinstance(audio, bool):
        raise DirectorError("invalid_field", "needsAudio 必须是布尔值", path="needsAudio")
    request["needsAudio"] = bool(audio) if present else False

    controls = root.get("requiredControls", [])
    if not isinstance(controls, list) or any(not isinstance(item, str) or not item for item in controls):
        raise DirectorError("invalid_field", "requiredControls 必须是字符串数组", path="requiredControls")
    request["requiredControls"] = list(controls)

    preferred, present = _model_field(root, ("preferredModel", "selectedModel", "userModel"))
    if present and preferred is not None and (not isinstance(preferred, str) or not preferred):
        raise DirectorError("invalid_field", "preferredModel 必须是非空字符串", path="preferredModel")
    request["preferredModel"] = preferred if present else None

    return root, request


def _parse_models(root):
    if "models" not in root:
        raise DirectorError("missing_field", "缺少 models 列表", path="models")
    raw_models = root["models"]
    if not isinstance(raw_models, list):
        raise DirectorError("invalid_field", "models 必须是数组", path="models")
    models = []
    seen = set()
    for index, raw in enumerate(raw_models):
        path = f"models[{index}]"
        if not isinstance(raw, dict):
            raise DirectorError("invalid_field", "模型项必须是对象", path=path)
        model_id = raw.get("id")
        if not isinstance(model_id, str) or not model_id:
            raise DirectorError("missing_field", "模型缺少非空 id", path=f"{path}.id")
        if model_id in seen:
            raise DirectorError(
                "duplicate_model",
                f"模型 id 重复：{model_id}",
                path=f"{path}.id",
                affected_ids=[model_id],
            )
        seen.add(model_id)
        models.append((model_id, raw, path))
    return models


def _list_of(value, path, kind):
    if value is None:
        return None
    if not isinstance(value, list):
        raise DirectorError("invalid_capability", f"{path} 必须是数组", path=path)
    for item in value:
        if kind == "ratio" and (not isinstance(item, str) or not item):
            raise DirectorError("invalid_capability", f"{path} 必须是非空字符串数组", path=path)
        if kind == "duration" and (not isinstance(item, int) or isinstance(item, bool) or item <= 0):
            raise DirectorError("invalid_capability", f"{path} 必须是正整数数组", path=path)
    return list(value)


def _model_capabilities(model_id, raw, path):
    """抽取单个模型能力；返回值中 ``None`` 表示未知（未收录），不猜测默认值。"""

    ratios, present = _model_field(raw, ("ratios", "aspectRatios", "supportedRatios"))
    ratios = _list_of(ratios, f"{path}.ratios", "ratio") if present else None

    durations, present = _model_field(raw, ("durations", "supportedDurations"))
    durations = _list_of(durations, f"{path}.durations", "duration") if present else None

    max_refs, present = _model_field(raw, ("maxRefs", "maxReferenceImages"))
    if present and max_refs is not None and (not _is_int(max_refs) or max_refs < 0):
        raise DirectorError("invalid_capability", "maxRefs 必须是非负整数", path=f"{path}.maxRefs")
    if not present:
        max_refs = None

    audio, present = _model_field(raw, ("audio", "supportsAudio", "generateAudio"))
    if present and audio is not None and not isinstance(audio, bool):
        raise DirectorError("invalid_capability", "audio 必须是布尔值", path=f"{path}.audio")
    if not present:
        audio = None

    top_level: dict[str, Any] = {}
    for key in ("firstFrame", "textToVideo", "depth", "pose", "trajectory"):
        if key in raw:
            value = raw[key]
            if value is not None and not isinstance(value, bool):
                raise DirectorError("invalid_capability", f"{key} 必须是布尔值", path=f"{path}.{key}")
            top_level[key] = value

    raw_controls = raw.get("controls")
    if raw_controls is not None:
        if not isinstance(raw_controls, dict):
            raise DirectorError("invalid_capability", "controls 必须是对象", path=f"{path}.controls")
        for key, value in raw_controls.items():
            if value is not None and not isinstance(value, bool):
                raise DirectorError("invalid_capability", f"controls.{key} 必须是布尔值", path=f"{path}.controls.{key}")

    return {
        "maxRefs": max_refs,
        "ratios": ratios,
        "durations": durations,
        "audio": audio,
        "controls": dict(raw_controls) if isinstance(raw_controls, dict) else None,
        "topLevel": top_level,
    }


def _control_capability(caps, channel):
    controls = caps["controls"]
    if controls is not None and channel in controls:
        return controls[channel]
    if channel in caps["topLevel"]:
        return caps["topLevel"][channel]
    return None


def _evaluate_model(model_id, caps, request):
    pending: list[str] = []
    failures: list[tuple[str, str | None]] = []

    ratio = request["ratio"]
    # 画幅清单未收录时视为不限制（最小样例仅声明 maxRefs 仍可入选）；
    # 一旦声明了清单，缺失目标画幅即明确不支持。
    if caps["ratios"] is not None and ratio not in caps["ratios"]:
        failures.append(("unsupported_ratio", None))

    duration = request.get("durationSeconds")
    if duration is not None:
        if caps["durations"] is None:
            pending.append("duration")
            failures.append(("unknown_duration", None))
        elif duration not in caps["durations"]:
            failures.append(("unsupported_duration", None))

    refs = request["refs"]
    if caps["maxRefs"] is None:
        pending.append("maxRefs")
        if refs > 0:
            failures.append(("unknown_max_refs", None))
    elif refs > caps["maxRefs"]:
        failures.append(("too_many_refs", None))

    if request["needsAudio"]:
        if caps["audio"] is None:
            pending.append("audio")
            failures.append(("unknown_audio", None))
        elif caps["audio"] is False:
            failures.append(("unsupported_audio", None))

    for channel in request["requiredControls"]:
        value = _control_capability(caps, channel)
        token = _snake(channel)
        if value is None:
            pending.append(f"control.{token}")
            failures.append((f"unknown_control_{token}", None))
        elif value is False:
            failures.append((f"unsupported_control_{token}", None))

    reasons = [code for code, _ in failures]
    return pending, reasons


def filter_models(payload: dict[str, Any]) -> dict[str, Any]:
    """按请求条件筛选候选模型，返回资格列表、排除理由与待核实能力。"""

    snapshot = _clone_json(payload)
    root, request = _parse_request(snapshot)
    models = _parse_models(root)

    if not models:
        return {
            "eligible": [],
            "excluded": {},
            "pending": {},
            "reasons": {},
            "selected": None,
            "selectedReason": "video_provider_not_configured",
            "preferredModel": request["preferredModel"],
            "configurationRequired": True,
            "action": "configure_video_model",
            "providerCalls": 0,
            "paidRequests": {"image": 0, "video": 0, "audio": 0},
            "details": {},
        }

    eligible: list[str] = []
    excluded: dict[str, str] = {}
    pending: dict[str, list[str]] = {}
    reasons: dict[str, list[str]] = {}
    details: dict[str, dict[str, Any]] = {}

    for model_id, raw, path in models:
        caps = _model_capabilities(model_id, raw, path)
        model_pending, model_reasons = _evaluate_model(model_id, caps, request)
        details[model_id] = {
            "status": "excluded" if model_reasons else "eligible",
            "maxRefs": caps["maxRefs"],
            "ratios": list(caps["ratios"]) if caps["ratios"] is not None else None,
            "durations": list(caps["durations"]) if caps["durations"] is not None else None,
            "audio": caps["audio"],
            "textToVideo": caps["topLevel"].get("textToVideo"),
            "firstFrame": caps["topLevel"].get("firstFrame"),
            "controls": {
                _snake(channel): _control_capability(caps, channel) for channel in request["requiredControls"]
            },
        }
        if model_pending:
            pending[model_id] = model_pending
        if model_reasons:
            excluded[model_id] = model_reasons[0]
            reasons[model_id] = model_reasons
            details[model_id]["needsReview"] = bool(model_pending)
        else:
            eligible.append(model_id)

    preferred = request["preferredModel"]
    if preferred is not None and preferred not in details:
        raise DirectorError(
            "model_not_found",
            f"用户指定的模型不在候选列表中：{preferred}",
            path="preferredModel",
            affected_ids=[preferred],
        )

    if preferred is not None and preferred in eligible:
        eligible.remove(preferred)
        eligible.insert(0, preferred)
        selected = preferred
        selected_reason = None
    elif preferred is not None:
        selected = None
        selected_reason = excluded[preferred]
    else:
        selected = eligible[0] if eligible else None
        if selected is not None:
            selected_reason = None
        elif excluded:
            selected_reason = next(iter(excluded.values()))
        else:
            selected_reason = "no_eligible_model"

    return {
        "eligible": eligible,
        "excluded": excluded,
        "pending": pending,
        "reasons": reasons,
        "selected": selected,
        "selectedReason": selected_reason,
        "preferredModel": preferred,
        "configurationRequired": False,
        "action": None,
        "providerCalls": 0,
        "paidRequests": {"image": 0, "video": 0, "audio": 0},
        "details": details,
    }
