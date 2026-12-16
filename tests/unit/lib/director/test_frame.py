"""FRAME-001 画幅切换、能力校验与取消恢复的单元测试。"""

import copy

import pytest

from lib.director.frame import DirectorError, output_profile_for_aspect_ratio, plan_frame


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {"from": "9:16", "to": "16:9", "media": ["portrait", "shot", "video"]}
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = plan_frame(_payload())

    assert result["reuse"] == ["portrait"]
    assert result["review"] == ["shot", "video"]
    assert result["landscape"] is True
    assert isinstance(result["landscape"], bool)
    assert result["changed"] is True
    assert result["versionIncrement"] == 1
    assert result["mediaSubmissions"] == 2
    assert result["profile"] == {"width": 1920, "height": 1080, "orientation": "landscape", "landscape": True}


def test_same_ratio_reuses_all_media_and_does_not_increment_version() -> None:
    result = plan_frame(_payload(to="9:16", revision=4, history=[{"ratio": "9:16", "revision": 4}]))

    assert result["reuse"] == ["portrait", "shot", "video"]
    assert result["review"] == []
    assert result["landscape"] is False
    assert result["changed"] is False
    assert result["versionIncrement"] == 0
    assert result["revision"] == 4
    assert result["mediaSubmissions"] == 0
    assert result["history"] == [{"ratio": "9:16", "revision": 4}]


def test_vertical_only_model_rejects_landscape_before_any_media_submission() -> None:
    with pytest.raises(DirectorError) as caught:
        plan_frame(_payload(modelAspectRatios=["9:16"]))

    error = caught.value
    assert error.code == "unsupported_aspect_ratio"
    assert error.path == "to"
    assert error.affected_ids == ["16:9"]
    assert error.media_submissions == 0
    assert "横屏" in error.message
    assert "16:9" in error.message


def test_capabilities_object_and_missing_capability_entry() -> None:
    allowed = plan_frame(_payload(capabilities={"aspectRatios": ["9:16", "16:9"]}))
    assert allowed["review"] == ["shot", "video"]

    with pytest.raises(DirectorError) as missing:
        plan_frame(_payload(capabilities={"aspectRatios": ["9:16"]}))
    assert missing.value.code == "unsupported_aspect_ratio"

    with pytest.raises(DirectorError) as invalid:
        plan_frame(_payload(supportedAspectRatios=["4:3"]))
    assert invalid.value.code == "invalid_capability"
    assert invalid.value.path == "supportedAspectRatios"


def test_cancelling_switch_restores_original_plan_and_keeps_history() -> None:
    history = [{"ratio": "9:16", "revision": 2, "downloadable": True}]
    result = plan_frame(_payload(cancel=True, revision=2, history=history))

    assert result["to"] == "9:16"
    assert result["from"] == "9:16"
    assert result["changed"] is False
    assert result["versionIncrement"] == 0
    assert result["revision"] == 2
    assert result["mediaSubmissions"] == 0
    assert result["landscape"] is False
    assert result["restored"] is True
    assert result["history"] == history


def test_invalid_ratios_media_and_duplicates_report_paths() -> None:
    with pytest.raises(DirectorError) as bad_to:
        plan_frame(_payload(to="4:3"))
    assert bad_to.value.code == "invalid_aspect_ratio"
    assert bad_to.value.path == "to"

    with pytest.raises(DirectorError) as bad_from:
        plan_frame(_payload(**{"from": "1:1"}))
    assert bad_from.value.code == "invalid_aspect_ratio"
    assert bad_from.value.path == "from"

    with pytest.raises(DirectorError) as bad_media:
        plan_frame(_payload(media=["portrait", "subtitle"]))
    assert bad_media.value.code == "invalid_media"
    assert bad_media.value.path == "media"

    with pytest.raises(DirectorError) as duplicate:
        plan_frame(_payload(media=["portrait", "portrait"]))
    assert duplicate.value.code == "duplicate_media"
    assert duplicate.value.path == "media"

    with pytest.raises(DirectorError) as missing:
        plan_frame({"from": "9:16", "to": "16:9"})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "media"


def test_profile_helper_and_immutability_determinism() -> None:
    with pytest.raises(DirectorError):
        output_profile_for_aspect_ratio("21:9")

    payload = _payload()
    snapshot = copy.deepcopy(payload)
    first = plan_frame(payload)
    second = plan_frame(payload)
    assert payload == snapshot
    assert first == second
    assert len(first["planDigest"]) == 64
    first["reuse"].append("tampered")
    assert plan_frame(payload)["reuse"] == ["portrait"]
