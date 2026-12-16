"""PILOT-001：每集自动选试拍镜、缺类原因、人工替换与导演放行规则。

按 close（角色特写）、speech（对白）、action（交互）顺序各取首个未覆盖镜头；
同类优先选择带空间风险的镜头，风险相同按原始顺序；单镜可覆盖多类，最多 3 镜。
纯函数：不写盘、不联网、不提交任务、不计费。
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


CATEGORIES = ("close", "speech", "action")
MAX_SHOTS = 3
SUMMARY_KEYS = ("assetsFingerprint", "aspectRatio", "modelId", "spatialRevision")
PASS_VALUES = (True, "passed", "pass", "ok", "succeeded")
FAIL_VALUES = (False, "failed", "fail", "error")


def _parse_shots(payload):
    if "shots" not in payload:
        raise DirectorError("missing_field", "缺少 shots", path="shots")
    raw_shots = payload["shots"]
    if not isinstance(raw_shots, list):
        raise DirectorError("invalid_field", "shots 必须是数组", path="shots")
    shots = []
    seen = set()
    for index, raw in enumerate(raw_shots):
        path = f"shots[{index}]"
        if not isinstance(raw, dict):
            raise DirectorError("invalid_field", "镜头项必须是对象", path=path)
        shot_id = raw.get("id")
        if not isinstance(shot_id, str) or not shot_id:
            raise DirectorError("missing_field", "镜头缺少非空 id", path=f"{path}.id")
        if shot_id in seen:
            raise DirectorError("duplicate_shot", f"镜头 id 重复：{shot_id}", path=f"{path}.id", affected_ids=[shot_id])
        seen.add(shot_id)
        kinds = raw.get("kinds")
        if kinds is None:
            raise DirectorError("missing_field", "镜头缺少 kinds", path=f"{path}.kinds")
        if not isinstance(kinds, list) or any(not isinstance(kind, str) or not kind for kind in kinds):
            raise DirectorError("invalid_field", "kinds 必须是非空字符串数组", path=f"{path}.kinds")
        for kind in kinds:
            if kind not in CATEGORIES:
                raise DirectorError(
                    "invalid_kind",
                    f"未知镜头类别：{kind}",
                    path=f"{path}.kinds",
                    affected_ids=[shot_id],
                )
        spatial_risk = raw.get("spatialRisk", False)
        if not isinstance(spatial_risk, bool):
            raise DirectorError("invalid_field", "spatialRisk 必须是布尔值", path=f"{path}.spatialRisk")
        risk_level = raw.get("risk", "high" if spatial_risk else "normal")
        if not isinstance(risk_level, str) or risk_level not in ("high", "normal", "low"):
            raise DirectorError("invalid_field", "risk 必须是 high/normal/low", path=f"{path}.risk")
        high_risk = spatial_risk or risk_level == "high"
        shots.append({"id": shot_id, "kinds": tuple(dict.fromkeys(kinds)), "highRisk": high_risk, "index": index})
    return shots


def _rule_select(shots, priority):
    selected: list[dict[str, Any]] = []
    covered: set[str] = set()
    missing: dict[str, str] = {}
    missing_reasons: dict[str, str] = {}
    for category in CATEGORIES:
        if category in covered:
            continue
        if len(selected) >= MAX_SHOTS:
            missing[category] = "limit_reached"
            continue
        candidates = [shot for shot in shots if category in shot["kinds"] and shot not in selected]
        if not candidates:
            if any(category in shot["kinds"] for shot in shots):
                missing[category] = "no_unselected_candidate"
            else:
                missing[category] = "no_shot_with_kind"
            continue
        ordered = sorted(candidates, key=lambda shot: (0 if shot["highRisk"] else 1, shot["index"]))
        if priority:
            lookup = {shot_id: rank for rank, shot_id in enumerate(priority)}
            ordered = sorted(
                candidates,
                key=lambda shot: (
                    lookup.get(shot["id"], len(lookup)),
                    0 if shot["highRisk"] else 1,
                    shot["index"],
                ),
            )
        chosen = ordered[0]
        selected.append(chosen)
        covered.update(chosen["kinds"])
    for category, reason in missing.items():
        missing_reasons[category] = reason
    return selected, missing, missing_reasons


def _parse_summary(raw, path):
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise DirectorError("invalid_field", "摘要必须是对象", path=path)
    summary = {}
    for key in SUMMARY_KEYS:
        if key in raw and raw[key] is not None:
            value = raw[key]
            if not isinstance(value, (str, int)) or isinstance(value, bool):
                raise DirectorError("invalid_field", f"{key} 必须是字符串或整数", path=f"{path}.{key}")
            summary[key] = value
    return summary


def select_pilot(payload: dict[str, Any]) -> dict[str, Any]:
    """选择试拍镜并给出放行/补拍/待提交结果。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    shots = _parse_shots(snapshot)
    shot_ids = [shot["id"] for shot in shots]
    by_id = {shot["id"]: shot for shot in shots}

    episode = snapshot.get("episode", 1)
    if not _is_int(episode) or episode < 1:
        raise DirectorError("invalid_field", "episode 必须是正整数", path="episode")

    priority = snapshot.get("priorityShots")
    if priority is not None:
        if not isinstance(priority, list) or any(item not in by_id for item in priority):
            raise DirectorError("invalid_field", "priorityShots 必须是已存在镜头 ID 数组", path="priorityShots")
        if len(set(priority)) != len(priority):
            raise DirectorError("duplicate_priority", "priorityShots 不能重复", path="priorityShots")

    rule_selected, rule_missing, rule_missing_reasons = _rule_select(shots, priority)
    rule_pilot = [shot["id"] for shot in rule_selected]
    rule_remaining = [shot_id for shot_id in shot_ids if shot_id not in rule_pilot]

    manual = snapshot.get("manualPilot", snapshot.get("pilotOverride"))
    if "manualPilot" in snapshot and "pilotOverride" in snapshot:
        if snapshot["manualPilot"] != snapshot["pilotOverride"]:
            raise DirectorError("invalid_field", "manualPilot 与 pilotOverride 冲突", path="pilotOverride")
    if manual is not None:
        if not isinstance(manual, list) or any(not isinstance(item, str) or item not in by_id for item in manual):
            raise DirectorError("invalid_field", "manualPilot 必须是已存在镜头 ID 数组", path="manualPilot")
        if len(set(manual)) != len(manual):
            raise DirectorError("duplicate_manual_pilot", "manualPilot 不能重复选择镜头", path="manualPilot")
        if len(manual) > MAX_SHOTS:
            raise DirectorError("pilot_limit_exceeded", "试拍最多 3 镜", path="manualPilot", affected_ids=list(manual))
        pilot = list(manual)
        remaining = [shot_id for shot_id in shot_ids if shot_id not in pilot]
        covered = {kind for shot_id in pilot for kind in by_id[shot_id]["kinds"]}
        missing = {}
        missing_reasons = {}
        for category in CATEGORIES:
            if category in covered:
                continue
            if any(category in shot["kinds"] for shot in shots):
                missing[category] = "uncovered_by_manual"
            else:
                missing[category] = "no_shot_with_kind"
        source = "manual"
    else:
        pilot = rule_pilot
        remaining = rule_remaining
        missing = rule_missing
        missing_reasons = rule_missing_reasons
        source = "rule"

    storyboard_confirmed = snapshot.get("storyboardConfirmed", False)
    if not isinstance(storyboard_confirmed, bool):
        raise DirectorError("invalid_field", "storyboardConfirmed 必须是布尔值", path="storyboardConfirmed")
    budget_reserved = snapshot.get("budgetReserved", False)
    if not isinstance(budget_reserved, bool):
        raise DirectorError("invalid_field", "budgetReserved 必须是布尔值", path="budgetReserved")

    spatial_revision = snapshot.get("spatialRevision")
    confirmed_revision = snapshot.get("confirmedSpatialRevision", snapshot.get("spatialRevision"))
    if spatial_revision is not None and confirmed_revision != spatial_revision:
        spatial_revision_confirmed = False
    else:
        spatial_revision_confirmed = True

    confirmed_summary = _parse_summary(snapshot.get("confirmedPilot"), "confirmedPilot")
    current_summary = _parse_summary(snapshot.get("currentPilot"), "currentPilot")
    reconfirm_reasons: list[str] = []
    if confirmed_summary is not None and current_summary is not None:
        for key in SUMMARY_KEYS:
            if confirmed_summary.get(key) != current_summary.get(key):
                reconfirm_reasons.append(key)
    reconfirm_required = bool(reconfirm_reasons)

    missing_requirements: list[str] = []
    if not storyboard_confirmed:
        missing_requirements.append("storyboard_unconfirmed")
    if not budget_reserved:
        missing_requirements.append("budget_unreserved")
    if not spatial_revision_confirmed:
        missing_requirements.append("spatial_revision_unconfirmed")
    if reconfirm_required:
        missing_requirements.extend(f"reconfirm:{key}" for key in reconfirm_reasons)
    ready = not missing_requirements

    pilot_results = snapshot.get("pilotResults")
    passed: list[str] = []
    failures: list[str] = []
    unresolved: list[str] = []
    if pilot_results is not None:
        if not isinstance(pilot_results, dict):
            raise DirectorError("invalid_field", "pilotResults 必须是对象", path="pilotResults")
        for key, value in pilot_results.items():
            if key not in by_id:
                raise DirectorError(
                    "unknown_shot",
                    f"pilotResults 包含未知镜头：{key}",
                    path=f"pilotResults.{key}",
                    affected_ids=[key],
                )
            if isinstance(value, dict):
                value = value.get("status")
            if value in PASS_VALUES:
                continue
            if value in FAIL_VALUES:
                continue
            if value in ("pending", None, "skipped"):
                continue
            raise DirectorError("invalid_field", "试拍结果必须是 passed/failed/pending", path=f"pilotResults.{key}")
        for shot_id in pilot:
            result = pilot_results.get(shot_id)
            if isinstance(result, dict):
                result = result.get("status")
            if result in PASS_VALUES:
                passed.append(shot_id)
            elif result in FAIL_VALUES:
                failures.append(shot_id)
            else:
                unresolved.append(shot_id)
    else:
        unresolved = list(pilot)

    results_complete = pilot_results is not None and not unresolved
    all_pilot_passed = bool(pilot) and results_complete and not failures

    approved_input = snapshot.get("approve", False)
    if not isinstance(approved_input, bool):
        raise DirectorError("invalid_field", "approve 必须是布尔值", path="approve")
    approved_episodes = snapshot.get("approvedEpisodes", [])
    if not isinstance(approved_episodes, list) or any(not _is_int(item) or item < 1 for item in approved_episodes):
        raise DirectorError("invalid_field", "approvedEpisodes 必须是正整数数组", path="approvedEpisodes")
    approved_episodes = sorted(set(approved_episodes))

    can_approve = ready and all_pilot_passed
    approved = bool(approved_input and can_approve)
    if approved and episode not in approved_episodes:
        approved_episodes = sorted([*approved_episodes, episode])

    if not pilot:
        status = "blocked"
        status_reason = "no_pilot_shots"
    elif not ready:
        status = "blocked"
        status_reason = missing_requirements[0]
    elif failures:
        status = "blocked"
        status_reason = f"pilot_failed:{failures[0]}"
    elif not results_complete:
        status = "blocked"
        status_reason = "pilot_results_incomplete"
    elif not approved:
        status = "awaiting_approval"
        status_reason = None
    else:
        status = "approved"
        status_reason = None

    if approved:
        pending_submission = list(remaining)
    elif not ready or failures or not results_complete or not pilot:
        pending_submission = []
    else:
        pending_submission = []
    post_approval_pending = list(remaining)

    return {
        "pilot": pilot,
        "remaining": remaining,
        "missing": missing,
        "missingReasons": missing_reasons,
        "source": source,
        "rulePilot": rule_pilot,
        "ruleRemaining": rule_remaining,
        "ruleMissing": rule_missing,
        "manualPilot": list(manual) if manual is not None else None,
        "maxShots": MAX_SHOTS,
        "episode": episode,
        "requirements": {
            "storyboardConfirmed": storyboard_confirmed,
            "budgetReserved": budget_reserved,
            "spatialRevisionConfirmed": spatial_revision_confirmed,
            "reconfirmRequired": reconfirm_required,
            "reconfirmReasons": reconfirm_reasons,
            "missing": missing_requirements,
        },
        "ready": ready,
        "canSubmit": ready and bool(pilot),
        "pilotResults": {
            "provided": pilot_results is not None,
            "passed": passed,
            "failed": failures,
            "unresolved": unresolved,
            "complete": results_complete,
        },
        "allPilotPassed": all_pilot_passed,
        "failures": failures,
        "unresolved": unresolved,
        "retryOnly": failures,
        "retryShots": failures,
        "canApproveWholeEpisode": can_approve,
        "approved": approved,
        "approvedEpisodes": approved_episodes,
        "approvalScope": {"episode": episode} if approved else None,
        "autoApprovesOtherEpisodes": False,
        "status": status,
        "statusReason": status_reason,
        "pendingSubmission": pending_submission,
        "postApprovalPending": post_approval_pending,
        "submissionScope": {"episode": episode, "shots": list(remaining)} if approved else None,
        "providerCalls": 0,
        "paidRequests": {"image": 0, "video": 0, "audio": 0},
    }
