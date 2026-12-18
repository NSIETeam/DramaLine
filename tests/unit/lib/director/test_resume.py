"""RESUME-001 断线恢复、未知接单核账与重复付费保护的单元测试。"""

import copy
import json

import pytest

from lib.director.resume import DirectorError, resume_batch


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {"shots": 5, "failed": [3], "retry": [3], "restart": True}
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = resume_batch(_payload())

    assert result["submits"] == [1, 1, 2, 1, 1]
    assert isinstance(result["submits"], list)
    assert all(isinstance(item, int) for item in result["submits"])
    assert result["completed"] == 5
    assert isinstance(result["completed"], int)
    assert result["newSubmits"] == 1
    assert result["totalSubmits"] == 6
    assert result["actions"]["3"] == "retry"
    assert result["restart"] is True
    assert result["providerCalls"] == 0
    assert result["paidRequests"] == {"image": 0, "video": 0, "audio": 0}


def test_failed_without_explicit_retry_is_blocked_for_retry() -> None:
    result = resume_batch(_payload(retry=[]))
    assert result["submits"] == [1, 1, 1, 1, 1]
    assert result["completed"] == 4
    assert result["newSubmits"] == 0
    assert result["retryRequired"] == [3]
    assert result["actions"]["3"] == "explicit_retry_required"

    with pytest.raises(DirectorError) as caught:
        resume_batch(_payload(failed=[2], retry=[3]))
    assert caught.value.code == "retry_not_failed"
    assert caught.value.path == "retry"
    assert caught.value.affected_ids == [3]
    assert caught.value.provider_calls == 0


def test_accepted_unknown_is_reconciled_without_new_submission_and_keeps_job_id() -> None:
    result = resume_batch(
        {
            "shots": [
                {"id": "s1", "status": "accepted_unknown", "attempts": 1, "providerJobId": "job-old"},
                {"id": "s2", "status": "accepted", "attempts": 1, "providerJobId": "job-2"},
            ],
            "restart": True,
        }
    )
    assert result["submits"] == [1, 1]
    assert result["newSubmits"] == 0
    assert result["reconcile"] == ["s1"]
    assert result["actions"]["s1"] == "reconcile"
    assert result["details"][0]["providerJobId"] == "job-old"
    assert result["details"][0]["completed"] is False
    assert result["details"][1]["action"] == "fetch_result"
    assert result["completed"] == 1

    int_form = resume_batch({"shots": 3, "unknown": [2], "restart": True})
    assert int_form["reconcile"] == [2]
    assert int_form["newSubmits"] == 0
    assert int_form["submits"] == [1, 1, 1]


def test_download_timeout_only_redownloads_existing_job_without_new_submit() -> None:
    result = resume_batch(
        {
            "shots": [
                {"id": "s1", "status": "download_failed", "attempts": 1, "providerJobId": "job-old"},
                {"id": "s2", "status": "result_pending", "attempts": 1, "providerJobId": "job-2"},
            ],
            "downloadFailed": ["s1"],
            "restart": True,
        }
    )
    assert result["submits"] == [1, 1]
    assert result["newSubmits"] == 0
    assert result["redownload"] == ["s1"]
    assert result["actions"]["s1"] == "redownload"
    assert result["details"][0]["providerJobId"] == "job-old"
    assert result["details"][1]["action"] == "fetch_result"
    assert result["completed"] == 2
    assert result["reconcile"] == []


def test_pending_shots_submit_once_and_repeated_refresh_is_idempotent() -> None:
    payload = {
        "shots": [
            {"id": "p1", "status": "pending"},
            {"id": "p2", "status": "succeeded", "attempts": 1, "providerJobId": "job-2"},
        ]
    }
    result = resume_batch(payload)
    assert result["submits"] == [1, 1]
    assert result["newSubmits"] == 1
    assert result["actions"]["p1"] == "submit"
    assert result["details"][0]["attempts"] == 1
    assert result["completed"] == 2

    # 同一用户重复点击刷新：重试已消费，不再新建任务
    refreshed = resume_batch(_payload(retry=[3], retried=[3]))
    assert refreshed["newSubmits"] == 0
    assert refreshed["submits"] == [1, 1, 1, 1, 1]
    assert refreshed["actions"]["3"] == "await_retry_result"
    assert refreshed["reconcile"] == [3]
    assert refreshed["completed"] == 4


def test_retry_creates_new_attempt_and_preserves_previous_job_id() -> None:
    result = resume_batch(
        {
            "shots": [{"id": "s1", "status": "failed", "attempts": 1, "providerJobId": "job-old"}],
            "failed": ["s1"],
            "retry": ["s1"],
        }
    )
    assert result["submits"] == [2]
    assert result["newSubmits"] == 1
    assert result["details"][0]["providerJobId"] is None
    assert result["details"][0]["previousJobId"] == "job-old"
    assert result["completed"] == 1
    assert result["retryRequired"] == []


def test_missing_fields_duplicates_and_conflicts_raise_without_mutation() -> None:
    original = _payload()
    before = copy.deepcopy(original)
    resume_batch(original)
    assert original == before

    with pytest.raises(DirectorError) as missing_shots:
        resume_batch({"failed": [1]})
    assert missing_shots.value.code == "missing_field"
    assert missing_shots.value.path == "shots"

    with pytest.raises(DirectorError) as missing_status:
        resume_batch({"shots": [{"id": "s1"}]})
    assert missing_status.value.code == "missing_field"
    assert missing_status.value.path == "shots[0].status"

    with pytest.raises(DirectorError) as duplicate_shots:
        resume_batch({"shots": [{"id": "s1", "status": "succeeded"}, {"id": "s1", "status": "failed"}]})
    assert duplicate_shots.value.code == "duplicate_shot"
    assert duplicate_shots.value.path == "shots[1].id"
    assert duplicate_shots.value.affected_ids == ["s1"]

    with pytest.raises(DirectorError) as duplicate_retry:
        resume_batch(_payload(retry=[3, 3]))
    assert duplicate_retry.value.code == "duplicate_id"
    assert duplicate_retry.value.path == "retry[1]"
    assert duplicate_retry.value.affected_ids == [3]

    with pytest.raises(DirectorError) as unknown_shot:
        resume_batch(_payload(failed=[9], retry=[9]))
    assert unknown_shot.value.code == "unknown_shot"
    assert unknown_shot.value.path == "failed[0]"
    assert unknown_shot.value.affected_ids == [9]

    with pytest.raises(DirectorError) as bad_restart:
        resume_batch(_payload(restart="yes"))
    assert bad_restart.value.code == "invalid_field"
    assert bad_restart.value.path == "restart"

    with pytest.raises(DirectorError) as conflict:
        resume_batch({"shots": [{"id": "s1", "status": "succeeded"}], "failed": ["s1"]})
    assert conflict.value.code == "status_conflict"
    assert conflict.value.affected_ids == ["s1"]


def test_immutable_deterministic_and_new_object() -> None:
    original = _payload()
    before = copy.deepcopy(original)
    first = resume_batch(original)
    second = resume_batch(original)
    assert original == before
    assert first is not second
    assert first == second
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)
    first["submits"].append(9)
    first["details"][0]["action"] = "tampered"
    assert resume_batch(original) == second
    assert original == before


def test_empty_batch_and_zero_shots_are_stable() -> None:
    result = resume_batch({"shots": 0})
    assert result["submits"] == []
    assert result["completed"] == 0
    assert result["newSubmits"] == 0
    assert result["actions"] == {}
    assert result["details"] == []
