"""REPAIR-001：按缺陷类型控制局部修复、重拍次数与费用的纯规则。

默认自动重拍额度为 0；显式开启后每镜最多 2 次且受用户更低上限控制。
错字幕交剪辑、错声音交混音（均不产生视频任务）；仅已核实且预算内的画面缺陷
才走重拍。审批失效时拒绝重拍并返回所需确认项。同一证据同次只提交一次
（以修复键幂等），成功前保留旧候选。纯函数：不写盘、不联网、不发起真实任务。
"""

import copy
import hashlib
import json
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


VIDEO_ISSUES = ("prop", "identity", "action", "picture", "visual", "continuity", "shot")
SUBTITLE_ISSUES = ("subtitle", "caption", "text", "subtitles")
AUDIO_ISSUES = ("audio", "voice", "sound", "mix", "mixing")
MAX_AUTO_ATTEMPTS = 2


def _repair_key(shot_id, target_version, issue, evidence_id, attempt):
    basis = {
        "shotId": shot_id,
        "targetVersion": target_version,
        "issue": issue,
        "evidenceId": evidence_id,
        "attempt": attempt,
    }
    return hashlib.sha256(json.dumps(basis, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def plan_repair(payload: dict[str, Any]) -> dict[str, Any]:
    """判定修复路径：重拍、局部字幕/混音、人工返工或等待确认。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    for key in ("issue", "verified", "attempts"):
        if key not in snapshot:
            raise DirectorError("missing_field", f"缺少 {key}", path=key)
    issue = snapshot["issue"]
    if not isinstance(issue, str) or not issue:
        raise DirectorError("invalid_field", "issue 必须是非空字符串", path="issue")
    if issue in SUBTITLE_ISSUES:
        category = "subtitle"
    elif issue in AUDIO_ISSUES:
        category = "audio"
    elif issue in VIDEO_ISSUES:
        category = "video"
    else:
        raise DirectorError("invalid_issue", f"未知缺陷类别：{issue}", path="issue", affected_ids=[issue])

    verified = snapshot["verified"]
    if not isinstance(verified, bool):
        raise DirectorError("invalid_field", "verified 必须是布尔值", path="verified")
    attempts = snapshot["attempts"]
    if not _is_int(attempts) or attempts < 0:
        raise DirectorError("invalid_field", "attempts 必须是非负整数", path="attempts")

    raw_limit = snapshot.get("limit")
    if raw_limit is not None and (not _is_int(raw_limit) or raw_limit < 0):
        raise DirectorError("invalid_field", "limit 必须是非负整数", path="limit")
    user_limit = raw_limit if raw_limit is not None else 0
    effective_limit = min(user_limit, MAX_AUTO_ATTEMPTS)

    budget = snapshot.get("budget")
    if budget is not None and (not _is_int(budget) or budget < 0):
        raise DirectorError("invalid_field", "budget 必须是非负整数", path="budget")
    estimated_cost = snapshot.get("estimatedCost", snapshot.get("cost"))
    if estimated_cost is not None and (not _is_int(estimated_cost) or estimated_cost < 0):
        raise DirectorError("invalid_field", "estimatedCost 必须是非负整数", path="estimatedCost")

    target_version = snapshot.get("targetVersion")
    current_version = snapshot.get("currentVersion")
    for key, value in (("targetVersion", target_version), ("currentVersion", current_version)):
        if (value is not None and not isinstance(value, (str, int))) or isinstance(value, bool):
            raise DirectorError("invalid_field", f"{key} 必须是字符串或整数", path=key)

    approval_active = snapshot.get("approvalActive", True)
    if not isinstance(approval_active, bool):
        raise DirectorError("invalid_field", "approvalActive 必须是布尔值", path="approvalActive")
    approval_expired = snapshot.get("approvalExpired", False)
    if not isinstance(approval_expired, bool):
        raise DirectorError("invalid_field", "approvalExpired 必须是布尔值", path="approvalExpired")
    approval_valid = approval_active and not approval_expired

    shot_id = snapshot.get("shotId")
    if shot_id is not None and (not isinstance(shot_id, str) or not shot_id):
        raise DirectorError("invalid_field", "shotId 必须是非空字符串", path="shotId")
    evidence_id = snapshot.get("evidenceId")
    if evidence_id is not None and (not isinstance(evidence_id, str) or not evidence_id):
        raise DirectorError("invalid_field", "evidenceId 必须是非空字符串", path="evidenceId")
    submitted_keys = snapshot.get("submittedKeys", [])
    if not isinstance(submitted_keys, list) or any(not isinstance(item, str) or not item for item in submitted_keys):
        raise DirectorError("invalid_field", "submittedKeys 必须是字符串数组", path="submittedKeys")

    attempt_number = attempts + 1
    repair_key = _repair_key(shot_id, target_version, issue, evidence_id, attempt_number)

    def _result(action, route, *, new_calls=0, task_count=0, reason=None, confirmations=None, duplicate=False):
        remaining = budget
        if action == "reshoot" and estimated_cost is not None and budget is not None:
            remaining = budget - estimated_cost
        return {
            "action": action,
            "route": route,
            "newCalls": new_calls,
            "newVideoCalls": 1 if action == "reshoot" else 0,
            "taskCount": task_count,
            "videoRequests": 1 if action == "reshoot" else 0,
            "repairKey": repair_key,
            "attempts": attempts,
            "attemptsAfter": attempts + 1 if action == "reshoot" else attempts,
            "effectiveLimit": effective_limit,
            "userLimit": user_limit,
            "maxAutoAttempts": MAX_AUTO_ATTEMPTS,
            "manual": action in ("manual", "awaiting_approval"),
            "manualReason": reason,
            "requiredConfirmations": list(confirmations or []),
            "duplicate": duplicate,
            "preservedCandidate": True,
            "formalVersionModified": False,
            "budget": budget,
            "estimatedCost": estimated_cost,
            "budgetRemaining": remaining,
            "providerCalls": 0,
            "paidRequests": {"image": 0, "video": 0, "audio": 0},
        }

    # 1. 未核实缺陷不得触发任何付费修复
    if not verified:
        return _result("manual", "manual", reason="unverified_issue")
    # 2. 字幕与声音走各自局部路径，不产生视频任务
    if category == "subtitle":
        return _result("local_subtitle_fix", "subtitle", new_calls=0, task_count=0)
    if category == "audio":
        return _result("local_audio_fix", "audio", new_calls=0, task_count=0)
    # 3. 目标版本一致性
    if target_version is not None and current_version is not None and target_version != current_version:
        return _result("manual", "manual", reason="version_mismatch")
    # 4. 自动重拍额度与次数
    if effective_limit == 0:
        return _result("manual", "manual", reason="auto_repair_disabled")
    if attempts >= effective_limit:
        return _result("manual", "manual", reason="attempt_limit_reached")
    # 5. 预算
    if budget is not None and estimated_cost is not None and estimated_cost > budget:
        return _result("manual", "manual", reason="insufficient_budget")
    if budget is None or estimated_cost is None:
        return _result("manual", "manual", reason="budget_unverified")
    # 6. 审批有效性
    if not approval_valid:
        return _result(
            "awaiting_approval",
            "video",
            reason="approval_invalid",
            confirmations=["repair_approval", "budget_reservation"],
        )
    # 7. 同一证据同次幂等
    if repair_key in submitted_keys:
        return _result("duplicate", "video", duplicate=True)
    return _result("reshoot", "video", new_calls=1, task_count=1)
