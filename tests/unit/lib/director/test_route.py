"""ROUTE-001 镜头难度评分、候选条数与模型推荐的单元测试。"""

import copy
import json

import pytest

from lib.director.route import DirectorError, route_shot


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "people": 2,
        "handover": True,
        "cameraMove": True,
        "emotionalPeak": False,
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = route_shot(_payload())

    assert result["score"] == 4
    assert isinstance(result["score"], int)
    assert result["candidates"] == 3
    assert isinstance(result["candidates"], int)
    assert result["contributions"] == {"people": 1, "handover": 2, "cameraMove": 1, "emotionalPeak": 0}
    assert result["candidateSource"] == "rule"
    assert result["blocked"] is False
    assert result["modeChanged"] is False
    assert result["projectModeChanges"] == 0
    assert result["providerCalls"] == 0


def test_score_thresholds_and_candidate_mapping() -> None:
    empty = route_shot({"people": 0, "handover": False, "cameraMove": False, "emotionalPeak": False})
    assert empty["score"] == 0
    assert empty["candidates"] == 1
    assert empty["estimatedShots"] == 1

    one = route_shot({"people": 1, "handover": False, "cameraMove": False, "emotionalPeak": False})
    assert one["score"] == 0
    assert one["candidates"] == 1

    handover = route_shot({"people": 1, "handover": True, "cameraMove": False, "emotionalPeak": False})
    assert handover["score"] == 2
    assert handover["candidates"] == 2
    assert handover["contributions"]["handover"] == 2

    two = route_shot({"people": 2, "handover": False, "cameraMove": False, "emotionalPeak": False})
    assert two["score"] == 1
    assert two["candidates"] == 1

    peak = route_shot({"people": 1, "handover": False, "cameraMove": False, "emotionalPeak": True})
    assert peak["score"] == 2
    assert peak["candidates"] == 2
    assert peak["contributions"]["emotionalPeak"] == 2

    top = route_shot({"people": 3, "handover": True, "cameraMove": True, "emotionalPeak": True})
    assert top["score"] == 6
    assert top["candidates"] == 3


def test_manual_override_persists_across_refresh_and_keeps_source() -> None:
    first = route_shot(_payload(manualCandidates=1, projectMode="storyboard"))
    assert first["candidates"] == 1
    assert first["ruleCandidates"] == 3
    assert first["candidateSource"] == "manual"
    assert first["manualOverride"] is True

    refreshed = route_shot(_payload(manualCandidates=first["candidates"], projectMode="storyboard"))
    assert refreshed["candidates"] == 1
    assert refreshed["candidateSource"] == "manual"
    assert refreshed["manualOverride"] is True
    assert refreshed == first


def test_budget_cap_limits_generated_candidates_only_not_manual_override() -> None:
    result = route_shot({"people": 3, "handover": True, "cameraMove": True, "emotionalPeak": True, "candidateCap": 2})
    assert result["ruleCandidates"] == 3
    assert result["candidates"] == 2
    assert result["candidateCap"] == 2
    assert result["candidateSource"] == "rule"

    manual = route_shot(
        {
            "people": 3,
            "handover": True,
            "cameraMove": True,
            "emotionalPeak": True,
            "candidateCap": 2,
            "manualCandidates": 1,
        }
    )
    assert manual["candidates"] == 1
    assert manual["candidateSource"] == "manual"


def test_all_models_missing_required_controls_marks_blocked_without_mode_switch() -> None:
    result = route_shot(
        _payload(
            projectMode="character_consistency",
            requiredControls=["firstLastFrame", "trajectory"],
            models=[
                {"id": "a", "controls": {"firstLastFrame": True, "trajectory": False}},
                {"id": "b", "controls": {"firstLastFrame": True}},
            ],
        )
    )

    assert result["blocked"] is True
    assert result["blockedReason"] == "missing_required_capability"
    assert result["availableModels"] == []
    assert result["recommendedModel"] is None
    assert result["excludedModels"] == {
        "a": "missing_control:trajectory",
        "b": "missing_control:trajectory",
    }
    assert result["projectMode"] == "character_consistency"
    assert result["modeChanged"] is False
    assert result["projectModeChanges"] == 0
    assert result["providerCalls"] == 0


def test_only_available_models_are_selected_and_user_preference_preserved() -> None:
    models = [
        {"id": "a", "controls": {"firstLastFrame": True, "trajectory": True}},
        {"id": "b", "controls": {"firstLastFrame": True, "trajectory": True}},
        {"id": "c", "controls": {"firstLastFrame": False, "trajectory": True}},
    ]
    result = route_shot(_payload(requiredControls=["firstLastFrame", "trajectory"], models=models, preferredModel="b"))
    assert result["availableModels"] == ["b", "a"]
    assert result["recommendedModel"] == "b"
    assert result["modelSource"] == "manual"
    assert result["excludedModels"] == {"c": "missing_control:firstLastFrame"}
    assert result["blocked"] is False

    auto = route_shot(_payload(requiredControls=["firstLastFrame", "trajectory"], models=models))
    assert auto["availableModels"] == ["a", "b"]
    assert auto["recommendedModel"] == "a"
    assert auto["modelSource"] == "rule"

    derived = route_shot(
        _payload(
            models=[
                {"id": "plain", "controls": {}},
                {"id": "full", "controls": {"imageReference": True, "firstLastFrame": True, "trajectory": True}},
            ]
        )
    )
    assert derived["requiredControls"] == ["imageReference", "firstLastFrame", "trajectory"]
    assert derived["recommendedModel"] == "full"
    assert derived["excludedModels"]["plain"].startswith("missing_control:")


def test_missing_fields_duplicates_and_invalid_values_raise_without_mutation() -> None:
    original = _payload(models=[{"id": "a", "controls": {"trajectory": True}}])
    before = copy.deepcopy(original)
    route_shot(original)
    assert original == before

    with pytest.raises(DirectorError) as missing:
        route_shot({"people": 1, "handover": False, "cameraMove": False})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "emotionalPeak"

    with pytest.raises(DirectorError) as invalid:
        route_shot(_payload(cameraMove="yes"))
    assert invalid.value.code == "invalid_field"
    assert invalid.value.path == "cameraMove"

    with pytest.raises(DirectorError) as duplicate:
        route_shot(_payload(models=[{"id": "a"}, {"id": "a"}]))
    assert duplicate.value.code == "duplicate_model"
    assert duplicate.value.path == "models[1].id"
    assert duplicate.value.affected_ids == ["a"]
    assert duplicate.value.provider_calls == 0

    with pytest.raises(DirectorError) as bad_override:
        route_shot(_payload(manualCandidates=0))
    assert bad_override.value.code == "invalid_field"
    assert bad_override.value.path == "manualCandidates"

    with pytest.raises(DirectorError) as missing_model:
        route_shot(_payload(models=[{"id": "a"}], preferredModel="zzz"))
    assert missing_model.value.code == "model_not_found"
    assert missing_model.value.affected_ids == ["zzz"]


def test_immutable_deterministic_and_new_object() -> None:
    original = _payload(requiredControls=["trajectory"], models=[{"id": "a", "controls": {"trajectory": True}}])
    before = copy.deepcopy(original)
    first = route_shot(original)
    second = route_shot(original)

    assert original == before
    assert first is not second
    assert first == second
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)
    first["availableModels"].append("tampered")
    first["contributions"]["people"] = 99
    assert route_shot(original) == second
    assert original == before
