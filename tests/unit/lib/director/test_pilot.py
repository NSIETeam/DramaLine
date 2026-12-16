"""PILOT-001 每集试拍选镜、人工替换与放行规则的单元测试。"""

import copy
import json

import pytest

from lib.director.pilot import DirectorError, select_pilot


def _shots(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "shots": [
            {"id": "s1", "kinds": ["close", "speech"]},
            {"id": "s2", "kinds": ["action"]},
            {"id": "s3", "kinds": ["close"]},
        ]
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = select_pilot(_shots())

    assert result["pilot"] == ["s1", "s2"]
    assert isinstance(result["pilot"], list)
    assert result["remaining"] == ["s3"]
    assert isinstance(result["remaining"], list)
    assert result["source"] == "rule"
    assert result["missing"] == {}
    assert result["maxShots"] == 3
    assert result["providerCalls"] == 0


def test_spatial_risk_and_priority_are_preferred_with_original_order_ties() -> None:
    payload = {
        "shots": [
            {"id": "a", "kinds": ["close"]},
            {"id": "b", "kinds": ["close", "speech"], "spatialRisk": True},
            {"id": "c", "kinds": ["action"], "risk": "high"},
            {"id": "d", "kinds": ["action"]},
            {"id": "e", "kinds": ["speech"]},
        ]
    }
    result = select_pilot(payload)
    assert result["pilot"] == ["b", "c"]
    assert result["remaining"] == ["a", "d", "e"]
    assert result["missing"] == {}

    ties = select_pilot(
        {
            "shots": [
                {"id": "a", "kinds": ["close"], "spatialRisk": True},
                {"id": "b", "kinds": ["close"], "spatialRisk": True},
            ]
        }
    )
    assert ties["pilot"] == ["a"]
    assert ties["missing"] == {"speech": "no_shot_with_kind", "action": "no_shot_with_kind"}

    prioritized = select_pilot(
        {
            "shots": [
                {"id": "a", "kinds": ["close"]},
                {"id": "b", "kinds": ["close"]},
            ],
            "priorityShots": ["b"],
        }
    )
    assert prioritized["pilot"] == ["b"]


def test_missing_categories_report_reasons_and_manual_replacement_keeps_source() -> None:
    result = select_pilot({"shots": [{"id": "only", "kinds": ["close"]}]})
    assert result["pilot"] == ["only"]
    assert result["missing"] == {"speech": "no_shot_with_kind", "action": "no_shot_with_kind"}
    assert result["missingReasons"]["speech"] == "no_shot_with_kind"

    manual = select_pilot(_shots(manualPilot=["s3"]))
    assert manual["pilot"] == ["s3"]
    assert manual["remaining"] == ["s1", "s2"]
    assert manual["source"] == "manual"
    assert manual["manualPilot"] == ["s3"]
    assert manual["rulePilot"] == ["s1", "s2"]
    assert manual["missing"] == {"speech": "uncovered_by_manual", "action": "uncovered_by_manual"}

    with pytest.raises(DirectorError) as too_many:
        select_pilot(_shots(manualPilot=["s1", "s2", "s3", "s1"]))
    assert too_many.value.code == "duplicate_manual_pilot"
    assert too_many.value.path == "manualPilot"


def test_submission_requires_storyboard_confirmation_and_budget_reservation() -> None:
    blocked = select_pilot(_shots())
    assert blocked["ready"] is False
    assert blocked["canSubmit"] is False
    assert blocked["requirements"]["missing"] == ["storyboard_unconfirmed", "budget_unreserved"]
    assert blocked["status"] == "blocked"
    assert blocked["statusReason"] == "storyboard_unconfirmed"

    ready = select_pilot(_shots(storyboardConfirmed=True, budgetReserved=True))
    assert ready["ready"] is True
    assert ready["canSubmit"] is True
    assert ready["requirements"]["missing"] == []

    stale = select_pilot(
        _shots(storyboardConfirmed=True, budgetReserved=True, spatialRevision="r2", confirmedSpatialRevision="r1")
    )
    assert stale["ready"] is False
    assert stale["requirements"]["missing"] == ["spatial_revision_unconfirmed"]


def test_failed_pilot_blocks_episode_approval_and_retries_only_failed_shot() -> None:
    result = select_pilot(
        _shots(
            storyboardConfirmed=True,
            budgetReserved=True,
            pilotResults={"s1": "passed", "s2": "failed"},
        )
    )
    assert result["pilot"] == ["s1", "s2"]
    assert result["failures"] == ["s2"]
    assert result["retryOnly"] == ["s2"]
    assert result["retryShots"] == ["s2"]
    assert result["allPilotPassed"] is False
    assert result["canApproveWholeEpisode"] is False
    assert result["status"] == "blocked"
    assert result["statusReason"] == "pilot_failed:s2"

    attempted = select_pilot(
        _shots(
            storyboardConfirmed=True,
            budgetReserved=True,
            pilotResults={"s1": "passed", "s2": "failed"},
            approve=True,
        )
    )
    assert attempted["approved"] is False
    assert attempted["pendingSubmission"] == []
    assert attempted["submissionScope"] is None


def test_approval_submits_only_remaining_shots_and_is_scoped_to_one_episode() -> None:
    approved = select_pilot(
        _shots(
            episode=1,
            storyboardConfirmed=True,
            budgetReserved=True,
            pilotResults={"s1": "passed", "s2": "passed"},
            approve=True,
        )
    )
    assert approved["canApproveWholeEpisode"] is True
    assert approved["approved"] is True
    assert approved["status"] == "approved"
    assert approved["pendingSubmission"] == ["s3"]
    assert approved["submissionScope"] == {"episode": 1, "shots": ["s3"]}
    assert approved["approvedEpisodes"] == [1]
    assert approved["autoApprovesOtherEpisodes"] is False

    episode_two = select_pilot(
        _shots(
            episode=2,
            storyboardConfirmed=True,
            budgetReserved=True,
            pilotResults={"s1": "passed", "s2": "passed"},
            approvedEpisodes=approved["approvedEpisodes"],
        )
    )
    assert episode_two["approved"] is False
    assert episode_two["status"] == "awaiting_approval"
    assert episode_two["approvedEpisodes"] == [1]
    assert episode_two["pendingSubmission"] == []
    assert episode_two["postApprovalPending"] == ["s3"]


def test_changed_assets_ratio_or_model_requires_reconfirmation() -> None:
    result = select_pilot(
        _shots(
            storyboardConfirmed=True,
            budgetReserved=True,
            confirmedPilot={
                "assetsFingerprint": "f1",
                "aspectRatio": "9:16",
                "modelId": "m1",
                "spatialRevision": "r1",
            },
            currentPilot={
                "assetsFingerprint": "f1",
                "aspectRatio": "16:9",
                "modelId": "m2",
                "spatialRevision": "r1",
            },
        )
    )
    assert result["requirements"]["reconfirmRequired"] is True
    assert result["requirements"]["reconfirmReasons"] == ["aspectRatio", "modelId"]
    assert result["ready"] is False
    assert result["requirements"]["missing"] == ["reconfirm:aspectRatio", "reconfirm:modelId"]

    unchanged = select_pilot(
        _shots(
            storyboardConfirmed=True,
            budgetReserved=True,
            confirmedPilot={"assetsFingerprint": "f1", "aspectRatio": "16:9", "modelId": "m2"},
            currentPilot={"assetsFingerprint": "f1", "aspectRatio": "16:9", "modelId": "m2"},
        )
    )
    assert unchanged["requirements"]["reconfirmRequired"] is False
    assert unchanged["ready"] is True


def test_missing_fields_duplicates_and_invalid_inputs_raise_without_mutation() -> None:
    original = _shots()
    before = copy.deepcopy(original)
    select_pilot(original)
    assert original == before

    with pytest.raises(DirectorError) as missing_shots:
        select_pilot({"episode": 1})
    assert missing_shots.value.code == "missing_field"
    assert missing_shots.value.path == "shots"

    with pytest.raises(DirectorError) as missing_kinds:
        select_pilot({"shots": [{"id": "a"}]})
    assert missing_kinds.value.code == "missing_field"
    assert missing_kinds.value.path == "shots[0].kinds"

    with pytest.raises(DirectorError) as duplicate:
        select_pilot({"shots": [{"id": "a", "kinds": ["close"]}, {"id": "a", "kinds": ["speech"]}]})
    assert duplicate.value.code == "duplicate_shot"
    assert duplicate.value.path == "shots[1].id"
    assert duplicate.value.affected_ids == ["a"]
    assert duplicate.value.provider_calls == 0

    with pytest.raises(DirectorError) as bad_kind:
        select_pilot({"shots": [{"id": "a", "kinds": ["unknown"]}]})
    assert bad_kind.value.code == "invalid_kind"
    assert bad_kind.value.affected_ids == ["a"]

    with pytest.raises(DirectorError) as bad_result:
        select_pilot(_shots(pilotResults={"zzz": "passed"}))
    assert bad_result.value.code == "unknown_shot"
    assert bad_result.value.affected_ids == ["zzz"]

    with pytest.raises(DirectorError) as bad_manual:
        select_pilot(_shots(manualPilot=["ghost"]))
    assert bad_manual.value.code == "invalid_field"
    assert bad_manual.value.path == "manualPilot"


def test_immutable_deterministic_and_new_object() -> None:
    original = _shots(storyboardConfirmed=True, budgetReserved=True, pilotResults={"s1": "passed", "s2": "passed"})
    before = copy.deepcopy(original)
    first = select_pilot(original)
    second = select_pilot(original)
    assert original == before
    assert first is not second
    assert first == second
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)
    first["pilot"].append("tampered")
    first["remaining"].clear()
    assert select_pilot(original) == second
    assert original == before
