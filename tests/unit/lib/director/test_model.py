"""MODEL-001 候选模型能力筛选与排除理由的单元测试。"""

import copy
import json

import pytest

from lib.director.model import DirectorError, filter_models


def _sample(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "ratio": "16:9",
        "refs": 3,
        "models": [
            {"id": "a", "maxRefs": 2},
            {"id": "b", "maxRefs": 4},
        ],
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = filter_models(_sample())

    assert result["eligible"] == ["b"]
    assert result["excluded"] == {"a": "too_many_refs"}
    assert result["pending"] == {}
    assert result["reasons"] == {"a": ["too_many_refs"]}
    assert result["selected"] == "b"
    assert result["selectedReason"] is None
    assert result["configurationRequired"] is False
    assert result["action"] is None
    assert result["providerCalls"] == 0
    assert result["paidRequests"] == {"image": 0, "video": 0, "audio": 0}


def test_unconfigured_provider_keeps_configuration_entry_without_paid_requests() -> None:
    result = filter_models({"ratio": "9:16", "refs": 1, "models": []})

    assert result["eligible"] == []
    assert result["excluded"] == {}
    assert result["selected"] is None
    assert result["configurationRequired"] is True
    assert result["action"] == "configure_video_model"
    assert result["selectedReason"] == "video_provider_not_configured"
    assert result["providerCalls"] == 0
    assert result["paidRequests"] == {"image": 0, "video": 0, "audio": 0}


def test_unknown_capability_is_distinguished_from_explicit_false() -> None:
    result = filter_models(
        {
            "ratio": "16:9",
            "refs": 1,
            "durationSeconds": 8,
            "needsAudio": True,
            "requiredControls": ["depth", "firstFrame", "trajectory"],
            "models": [
                {
                    "id": "known-false",
                    "maxRefs": 4,
                    "ratios": ["16:9"],
                    "durations": [8],
                    "audio": False,
                    "controls": {"depth": False, "firstFrame": True, "trajectory": True},
                },
                {"id": "missing", "ratios": ["16:9"], "maxRefs": 4},
                {
                    "id": "all-known",
                    "maxRefs": 4,
                    "ratios": ["16:9"],
                    "durations": [8],
                    "audio": True,
                    "controls": {"depth": True, "firstFrame": True, "trajectory": True},
                },
            ],
        }
    )

    assert result["eligible"] == ["all-known"]
    assert result["excluded"]["known-false"] == "unsupported_audio"
    assert result["reasons"]["known-false"] == ["unsupported_audio", "unsupported_control_depth"]
    assert result["excluded"]["missing"] == "unknown_duration"
    assert result["reasons"]["missing"] == [
        "unknown_duration",
        "unknown_audio",
        "unknown_control_depth",
        "unknown_control_first_frame",
        "unknown_control_trajectory",
    ]
    assert result["pending"]["missing"] == [
        "duration",
        "audio",
        "control.depth",
        "control.first_frame",
        "control.trajectory",
    ]
    assert "known-false" not in result["pending"]
    assert result["details"]["known-false"]["controls"] == {
        "depth": False,
        "first_frame": True,
        "trajectory": True,
    }
    assert result["details"]["known-false"]["audio"] is False


def test_each_dimension_has_stable_exclusion_reason() -> None:
    base = {
        "maxRefs": 4,
        "ratios": ["16:9"],
        "durations": [8],
        "audio": True,
        "controls": {"depth": True, "firstFrame": True, "textToVideo": True},
    }
    models = [
        {"id": "ratio", **base, "ratios": ["9:16"]},
        {"id": "duration", **base, "durations": [4]},
        {"id": "refs", **base, "maxRefs": 1},
        {"id": "audio", **base, "audio": False},
        {"id": "depth", **base, "controls": {"depth": False, "firstFrame": True, "textToVideo": True}},
        {"id": "first", **base, "controls": {"depth": True, "firstFrame": False, "textToVideo": True}},
        {"id": "text", **base, "controls": {"depth": True, "firstFrame": True, "textToVideo": False}},
    ]
    result = filter_models(
        {
            "ratio": "16:9",
            "refs": 2,
            "durationSeconds": 8,
            "needsAudio": True,
            "requiredControls": ["depth", "firstFrame", "textToVideo"],
            "models": models,
        }
    )

    assert result["eligible"] == []
    assert result["excluded"] == {
        "ratio": "unsupported_ratio",
        "duration": "unsupported_duration",
        "refs": "too_many_refs",
        "audio": "unsupported_audio",
        "depth": "unsupported_control_depth",
        "first": "unsupported_control_first_frame",
        "text": "unsupported_control_text_to_video",
    }
    assert result["excluded"]["ratio"] == "unsupported_ratio"
    assert result["selected"] is None
    assert result["selectedReason"] == "unsupported_ratio"


def test_unknown_max_refs_is_pending_but_not_blocking_without_reference_requests() -> None:
    result = filter_models(
        {
            "ratio": "16:9",
            "refs": 0,
            "models": [
                {"id": "unknown-cap", "ratios": ["16:9"]},
                {"id": "known", "ratios": ["16:9"], "maxRefs": 0},
            ],
        }
    )

    assert result["eligible"] == ["unknown-cap", "known"]
    assert result["pending"] == {"unknown-cap": ["maxRefs"]}
    assert result["excluded"] == {}
    assert result["selected"] == "unknown-cap"

    with_refs = filter_models(
        {
            "ratio": "16:9",
            "refs": 2,
            "models": [{"id": "unknown-cap", "ratios": ["16:9"]}],
        }
    )
    assert with_refs["eligible"] == []
    assert with_refs["excluded"] == {"unknown-cap": "unknown_max_refs"}
    assert with_refs["pending"] == {"unknown-cap": ["maxRefs"]}
    assert with_refs["details"]["unknown-cap"]["needsReview"] is True


def test_preferred_model_is_prioritized_and_exclusion_reason_preserved() -> None:
    result = filter_models(
        _sample(
            preferredModel="b",
            models=[
                {"id": "a", "maxRefs": 4},
                {"id": "b", "maxRefs": 4},
            ],
        )
    )
    assert result["eligible"] == ["b", "a"]
    assert result["selected"] == "b"
    assert result["selectedReason"] is None

    blocked = filter_models(_sample(preferredModel="a"))
    assert blocked["selected"] is None
    assert blocked["selectedReason"] == "too_many_refs"
    assert blocked["preferredModel"] == "a"
    assert blocked["excluded"] == {"a": "too_many_refs"}

    with pytest.raises(DirectorError) as caught:
        filter_models(_sample(preferredModel="nope"))
    assert caught.value.code == "model_not_found"
    assert caught.value.path == "preferredModel"
    assert caught.value.affected_ids == ["nope"]
    assert caught.value.provider_calls == 0


def test_missing_fields_and_duplicate_models_raise_without_mutation() -> None:
    original = _sample()
    before = copy.deepcopy(original)
    filter_models(original)
    assert original == before

    with pytest.raises(DirectorError) as missing_ratio:
        filter_models({"models": [{"id": "a"}]})
    assert missing_ratio.value.code == "missing_field"
    assert missing_ratio.value.path == "ratio"

    with pytest.raises(DirectorError) as missing_id:
        filter_models({"ratio": "16:9", "models": [{"maxRefs": 2}]})
    assert missing_id.value.code == "missing_field"
    assert missing_id.value.path == "models[0].id"

    with pytest.raises(DirectorError) as duplicate:
        filter_models({"ratio": "16:9", "models": [{"id": "a"}, {"id": "a"}]})
    assert duplicate.value.code == "duplicate_model"
    assert duplicate.value.path == "models[1].id"
    assert duplicate.value.affected_ids == ["a"]
    assert duplicate.value.provider_calls == 0

    with pytest.raises(DirectorError) as bad_refs:
        filter_models({"ratio": "16:9", "refs": -1, "models": []})
    assert bad_refs.value.code == "invalid_field"
    assert bad_refs.value.path == "refs"

    with pytest.raises(DirectorError) as bad_ratio:
        filter_models({"ratio": "wide", "models": []})
    assert bad_ratio.value.code == "invalid_field"
    assert bad_ratio.value.path == "ratio"


def test_immutable_deterministic_and_new_object() -> None:
    original = _sample(
        durationSeconds=8,
        requiredControls=["depth"],
        models=[
            {"id": "a", "maxRefs": 2, "ratios": ["9:16"], "controls": {"depth": None}},
            {"id": "b", "maxRefs": 4, "ratios": ["16:9", "9:16"], "durations": [4, 8], "controls": {"depth": True}},
        ],
    )
    before = copy.deepcopy(original)
    first = filter_models(original)
    second = filter_models(original)

    assert original == before
    assert first is not second
    assert first == second
    assert json.dumps(first, sort_keys=True, ensure_ascii=False) == json.dumps(
        second, sort_keys=True, ensure_ascii=False
    )
    first["eligible"].append("tampered")
    first["details"]["b"]["ratios"].append("1:1")
    assert filter_models(original) == second
    assert original == before
