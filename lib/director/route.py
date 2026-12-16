"""ROUTE-001：镜头难度评分、候选生产计划与模型推荐纯规则。

规则：基础 0 分；两人及以上 +1；关键道具交接 +2；复杂运镜 +1；重点情绪 +2。
0~1 分建议 1 条、2~3 分 2 条、4 分及以上 3 条。人工压条数与模型推荐都被保留来源。
所有候选模型均缺少必需控制通道时镜头标记 blocked，禁止静默切换项目模式。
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


FACTORS = ("people", "handover", "cameraMove", "emotionalPeak")
POINTS = {"people": 1, "handover": 2, "cameraMove": 1, "emotionalPeak": 2}
DEFAULT_REQUIRED_CONTROLS = {
    "handover": "firstLastFrame",
    "cameraMove": "trajectory",
    "people": "imageReference",
    "emotionalPeak": "expressiveAudio",
}


def _candidates_for_score(score):
    if score <= 1:
        return 1
    if score <= 3:
        return 2
    return 3


def _parse(payload):
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    if "people" not in payload:
        raise DirectorError("missing_field", "缺少 people", path="people")
    people = payload["people"]
    if not _is_int(people) or people < 0:
        raise DirectorError("invalid_field", "people 必须是非负整数", path="people")

    flags = {}
    for factor in ("handover", "cameraMove", "emotionalPeak"):
        if factor not in payload:
            raise DirectorError("missing_field", f"缺少 {factor}", path=factor)
        value = payload[factor]
        if not isinstance(value, bool):
            raise DirectorError("invalid_field", f"{factor} 必须是布尔值", path=factor)
        flags[factor] = value

    override, present = (
        payload.get("manualCandidates", payload.get("candidateOverride")),
        ("manualCandidates" in payload or "candidateOverride" in payload),
    )
    if (
        "manualCandidates" in payload
        and "candidateOverride" in payload
        and payload["manualCandidates"] != payload["candidateOverride"]
    ):
        raise DirectorError("invalid_field", "manualCandidates 与 candidateOverride 冲突", path="candidateOverride")
    if present and override is not None:
        if not _is_int(override) or override < 1:
            raise DirectorError("invalid_field", "manualCandidates 必须是正整数", path="manualCandidates")
    elif present:
        override = None

    budget_cap = payload.get("candidateCap", payload.get("budgetCap"))
    has_cap = "candidateCap" in payload or "budgetCap" in payload
    if has_cap and budget_cap is not None and (not _is_int(budget_cap) or budget_cap < 1):
        raise DirectorError("invalid_field", "candidateCap 必须是正整数", path="candidateCap")

    controls = payload.get("requiredControls")
    if controls is not None:
        if not isinstance(controls, list) or any(not isinstance(item, str) or not item for item in controls):
            raise DirectorError("invalid_field", "requiredControls 必须是字符串数组", path="requiredControls")
        controls = list(controls)

    models = payload.get("models")
    if models is not None:
        if not isinstance(models, list):
            raise DirectorError("invalid_field", "models 必须是数组", path="models")
        seen = set()
        parsed_models = []
        for index, raw in enumerate(models):
            path = f"models[{index}]"
            if not isinstance(raw, dict):
                raise DirectorError("invalid_field", "模型项必须是对象", path=path)
            model_id = raw.get("id")
            if not isinstance(model_id, str) or not model_id:
                raise DirectorError("missing_field", "模型缺少非空 id", path=f"{path}.id")
            if model_id in seen:
                raise DirectorError(
                    "duplicate_model", f"模型 id 重复：{model_id}", path=f"{path}.id", affected_ids=[model_id]
                )
            seen.add(model_id)
            raw_controls = raw.get("controls")
            if raw_controls is not None and not isinstance(raw_controls, dict):
                raise DirectorError("invalid_capability", "controls 必须是对象", path=f"{path}.controls")
            parsed_models.append((model_id, raw_controls or {}, raw))
        models = parsed_models

    preferred = payload.get("preferredModel", payload.get("selectedModel"))
    if preferred is not None and (not isinstance(preferred, str) or not preferred):
        raise DirectorError("invalid_field", "preferredModel 必须是非空字符串", path="preferredModel")

    project_mode = payload.get("projectMode", "storyboard")
    if not isinstance(project_mode, str) or not project_mode:
        raise DirectorError("invalid_field", "projectMode 必须是非空字符串", path="projectMode")

    return (
        people,
        flags,
        override if present else None,
        budget_cap if has_cap else None,
        controls,
        models,
        preferred,
        project_mode,
    )


def route_shot(payload: dict[str, Any]) -> dict[str, Any]:
    """评估单镜难度，生成候选条数与模型推荐；不派发请求、不写文件、不计费。"""

    snapshot = _clone_json(payload)
    people, flags, override, cap, controls, models, preferred, project_mode = _parse(snapshot)

    contributions = {
        "people": POINTS["people"] if people >= 2 else 0,
        "handover": POINTS["handover"] if flags["handover"] else 0,
        "cameraMove": POINTS["cameraMove"] if flags["cameraMove"] else 0,
        "emotionalPeak": POINTS["emotionalPeak"] if flags["emotionalPeak"] else 0,
    }
    score = sum(contributions.values())
    rule_candidates = _candidates_for_score(score)

    if override is not None:
        candidates = override
        candidate_source = "manual"
        manual_override = True
    else:
        candidates = rule_candidates
        candidate_source = "rule"
        manual_override = False
    candidate_cap = cap
    if (candidate_cap is not None and candidate_source == "rule") or candidate_cap is not None:
        candidates = min(candidates, candidate_cap)

    required = controls if controls is not None else []
    derived: list[str] = []
    if controls is None:
        if people >= 2:
            derived.append(DEFAULT_REQUIRED_CONTROLS["people"])
        if flags["handover"]:
            derived.append(DEFAULT_REQUIRED_CONTROLS["handover"])
        if flags["cameraMove"]:
            derived.append(DEFAULT_REQUIRED_CONTROLS["cameraMove"])
        if flags["emotionalPeak"]:
            derived.append(DEFAULT_REQUIRED_CONTROLS["emotionalPeak"])
        required = derived

    available_models: list[str] = []
    excluded_models: dict[str, str] = {}
    blocked = False
    blocked_reason = None
    recommended = None
    model_source = "rule"
    model_details: dict[str, dict[str, Any]] = {}

    if models is not None:
        for model_id, model_controls, _raw in models:
            missing = [channel for channel in required if model_controls.get(channel) is not True]
            model_details[model_id] = {"missingControls": missing, "eligible": not missing}
            if missing:
                excluded_models[model_id] = f"missing_control:{missing[0]}"
            else:
                available_models.append(model_id)
        if preferred is not None and preferred not in model_details:
            raise DirectorError(
                "model_not_found",
                f"用户指定的模型不在候选列表中：{preferred}",
                path="preferredModel",
                affected_ids=[preferred],
            )
        if preferred is not None and preferred in available_models:
            available_models.remove(preferred)
            available_models.insert(0, preferred)
            recommended = preferred
            model_source = "manual"
        elif preferred is not None:
            model_source = "manual"
            recommended = None
        elif available_models:
            recommended = available_models[0]
        if models and not available_models:
            blocked = True
            blocked_reason = "missing_required_capability"
    elif preferred is not None:
        recommended = preferred
        model_source = "manual"

    return {
        "score": score,
        "candidates": candidates,
        "ruleCandidates": rule_candidates,
        "candidateSource": candidate_source,
        "manualOverride": manual_override,
        "manualCandidates": override,
        "candidateCap": candidate_cap,
        "contributions": contributions,
        "factors": {
            "people": people,
            "twoOrMorePeople": people >= 2,
            "handover": flags["handover"],
            "cameraMove": flags["cameraMove"],
            "emotionalPeak": flags["emotionalPeak"],
        },
        "estimatedShots": candidates,
        "estimatedTakes": candidates,
        "requiredControls": required,
        "availableModels": available_models,
        "recommendedModel": recommended,
        "modelSource": model_source,
        "excludedModels": excluded_models,
        "modelDetails": model_details,
        "blocked": blocked,
        "blockedReason": blocked_reason,
        "projectMode": project_mode,
        "modeChanged": False,
        "projectModeChanges": 0,
        "providerCalls": 0,
    }
