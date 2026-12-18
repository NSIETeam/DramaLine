"""REPAIR-001 修复路径、重拍次数与费用控制的单元测试。"""

import copy
import json

import pytest

from lib.director.repair import DirectorError, plan_repair


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {"issue": "prop", "verified": True, "attempts": 2, "limit": 2, "budget": 3000}
    data.update(extra)
    return data


def _happy(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "issue": "prop",
        "verified": True,
        "attempts": 0,
        "limit": 1,
        "budget": 3000,
        "estimatedCost": 1200,
        "shotId": "E1S2",
        "targetVersion": 3,
        "evidenceId": "ev-1",
        "approvalActive": True,
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = plan_repair(_payload())

    assert result["action"] == "manual"
    assert isinstance(result["action"], str)
    assert result["newCalls"] == 0
    assert isinstance(result["newCalls"], int)
    assert result["manualReason"] == "attempt_limit_reached"
    assert result["manual"] is True
    assert result["effectiveLimit"] == 2
    assert result["taskCount"] == 0
    assert result["preservedCandidate"] is True
    assert result["providerCalls"] == 0


def test_default_limit_zero_disables_auto_repair_and_user_limit_is_capped_at_two() -> None:
    disabled = plan_repair({"issue": "prop", "verified": True, "attempts": 0, "budget": 3000, "estimatedCost": 1000})
    assert disabled["effectiveLimit"] == 0
    assert disabled["action"] == "manual"
    assert disabled["manualReason"] == "auto_repair_disabled"
    assert disabled["newCalls"] == 0

    capped = plan_repair(_happy(limit=9))
    assert capped["userLimit"] == 9
    assert capped["effectiveLimit"] == 2
    assert capped["action"] == "reshoot"

    second = plan_repair(_happy(limit=2, attempts=1))
    assert second["action"] == "reshoot"
    assert second["attemptsAfter"] == 2

    exhausted = plan_repair(_happy(limit=9, attempts=2))
    assert exhausted["action"] == "manual"
    assert exhausted["manualReason"] == "attempt_limit_reached"
    assert exhausted["newCalls"] == 0


def test_unverified_defect_never_triggers_paid_repair() -> None:
    unverified = plan_repair(_happy(verified=False))
    assert unverified["action"] == "manual"
    assert unverified["manualReason"] == "unverified_issue"
    assert unverified["newCalls"] == 0
    assert unverified["videoRequests"] == 0

    unverified_subtitle = plan_repair(_happy(issue="subtitle", verified=False))
    assert unverified_subtitle["action"] == "manual"
    assert unverified_subtitle["newCalls"] == 0


def test_subtitle_and_audio_go_local_with_zero_video_tasks() -> None:
    subtitle = plan_repair(_happy(issue="subtitle"))
    assert subtitle["action"] == "local_subtitle_fix"
    assert subtitle["route"] == "subtitle"
    assert subtitle["newCalls"] == 0
    assert subtitle["newVideoCalls"] == 0
    assert subtitle["videoRequests"] == 0
    assert subtitle["taskCount"] == 0

    audio = plan_repair(_happy(issue="voice"))
    assert audio["action"] == "local_audio_fix"
    assert audio["route"] == "audio"
    assert audio["newVideoCalls"] == 0
    assert audio["videoRequests"] == 0

    caption = plan_repair(_happy(issue="caption", attempts=5))
    assert caption["route"] == "subtitle"
    assert caption["videoRequests"] == 0


def test_reshoot_requires_budget_and_version_consistency() -> None:
    ok = plan_repair(_happy())
    assert ok["action"] == "reshoot"
    assert ok["route"] == "video"
    assert ok["newCalls"] == 1
    assert ok["taskCount"] == 1
    assert ok["attemptsAfter"] == 1
    assert ok["budgetRemaining"] == 1800
    assert ok["manual"] is False

    over_budget = plan_repair(_happy(estimatedCost=3001))
    assert over_budget["action"] == "manual"
    assert over_budget["manualReason"] == "insufficient_budget"
    assert over_budget["newCalls"] == 0

    unknown_cost = plan_repair(_happy(estimatedCost=None))
    assert unknown_cost["manualReason"] == "budget_unverified"
    assert unknown_cost["newCalls"] == 0

    stale_version = plan_repair(_happy(targetVersion=3, currentVersion=4))
    assert stale_version["action"] == "manual"
    assert stale_version["manualReason"] == "version_mismatch"
    assert stale_version["newCalls"] == 0


def test_invalid_approval_rejects_reshoot_and_lists_required_confirmations() -> None:
    expired = plan_repair(_happy(approvalActive=False))
    assert expired["action"] == "awaiting_approval"
    assert expired["newCalls"] == 0
    assert expired["taskCount"] == 0
    assert expired["manual"] is True
    assert expired["manualReason"] == "approval_invalid"
    assert expired["requiredConfirmations"] == ["repair_approval", "budget_reservation"]
    assert expired["effectiveLimit"] == 1

    approval_expired = plan_repair(_happy(approvalExpired=True))
    assert approval_expired["action"] == "awaiting_approval"
    assert approval_expired["newCalls"] == 0
    assert approval_expired["requiredConfirmations"]


def test_same_evidence_same_attempt_is_idempotent_and_concurrent_requests_create_one_task() -> None:
    first = plan_repair(_happy())
    assert first["action"] == "reshoot"
    assert first["newCalls"] == 1
    assert first["duplicate"] is False
    assert len(first["repairKey"]) == 64

    concurrent = plan_repair(_happy(submittedKeys=[first["repairKey"]]))
    assert concurrent["action"] == "duplicate"
    assert concurrent["duplicate"] is True
    assert concurrent["newCalls"] == 0
    assert concurrent["taskCount"] == 0
    assert concurrent["repairKey"] == first["repairKey"]

    task_count = 1 + concurrent["taskCount"]
    assert task_count == 1

    # 不同证据或下一 attempt 生成不同修复键
    other_evidence = plan_repair(_happy(evidenceId="ev-2", submittedKeys=[first["repairKey"]]))
    assert other_evidence["action"] == "reshoot"
    assert other_evidence["repairKey"] != first["repairKey"]

    next_attempt = plan_repair(_happy(attempts=1, limit=2, submittedKeys=[first["repairKey"]]))
    assert next_attempt["action"] == "reshoot"
    assert next_attempt["repairKey"] != first["repairKey"]


def test_missing_fields_invalid_types_and_unknown_issue_raise_without_mutation() -> None:
    original = _payload()
    before = copy.deepcopy(original)
    plan_repair(original)
    assert original == before

    with pytest.raises(DirectorError) as missing:
        plan_repair({"issue": "prop", "verified": True, "budget": 100})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "attempts"

    with pytest.raises(DirectorError) as bad_verified:
        plan_repair(_payload(verified="yes"))
    assert bad_verified.value.code == "invalid_field"
    assert bad_verified.value.path == "verified"

    with pytest.raises(DirectorError) as negative:
        plan_repair(_payload(attempts=-1))
    assert negative.value.code == "invalid_field"
    assert negative.value.path == "attempts"

    with pytest.raises(DirectorError) as bad_limit:
        plan_repair(_payload(limit=1.5))
    assert bad_limit.value.code == "invalid_field"
    assert bad_limit.value.path == "limit"

    with pytest.raises(DirectorError) as unknown:
        plan_repair(_payload(issue="mystery"))
    assert unknown.value.code == "invalid_issue"
    assert unknown.value.path == "issue"
    assert unknown.value.affected_ids == ["mystery"]
    assert unknown.value.provider_calls == 0

    with pytest.raises(DirectorError) as bad_keys:
        plan_repair(_happy(submittedKeys="abc"))
    assert bad_keys.value.code == "invalid_field"
    assert bad_keys.value.path == "submittedKeys"

    with pytest.raises(DirectorError) as bad_approval:
        plan_repair(_happy(approvalActive="no"))
    assert bad_approval.value.code == "invalid_field"
    assert bad_approval.value.path == "approvalActive"


def test_immutable_deterministic_and_new_object() -> None:
    original = _happy()
    before = copy.deepcopy(original)
    first = plan_repair(original)
    second = plan_repair(original)
    assert original == before
    assert first is not second
    assert first == second
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)
    first["requiredConfirmations"].append("tampered")
    first["attemptsAfter"] = 99
    assert plan_repair(original) == second
    assert original == before
