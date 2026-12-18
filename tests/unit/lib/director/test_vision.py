"""VISION-001 视觉审片定位、证据校验与人工复核规则的单元测试。"""

import copy
import json

import pytest

from lib.director.vision import DirectorError, sample_frames, validate_review


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "durationMs": 4000,
        "evidenceMs": [0, 2000, 3960],
        "expected": "铜铃在白砚手中",
        "observed": "铜铃在岚手中",
    }
    data.update(extra)
    return data


def _result(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "category": "prop",
        "confidence": 0.92,
        "timeMs": 2000,
        "evidence": [{"timeMs": 2000, "subject": "铜铃"}, {"timeMs": 3960, "subject": "岚"}],
        "expected": "铜铃在白砚手中",
        "observed": "铜铃在岚手中",
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = validate_review(_payload())

    assert result["category"] == "prop"
    assert isinstance(result["category"], str)
    assert result["atMs"] == 2000
    assert isinstance(result["atMs"], int)
    assert result["review"] is True
    assert isinstance(result["review"], bool)
    assert result["rejected"] is False
    assert result["sampledFrames"] == [0, 2000, 3960]
    assert result["modelRequests"] == 0
    assert result["providerCalls"] == 0
    assert result["retrigger"] is False


def test_model_time_beyond_duration_is_rejected_and_sent_to_manual_review() -> None:
    result = validate_review(_payload(result=_result(timeMs=5100)))
    assert result["rejected"] is True
    assert result["rejectedReason"] == "time_out_of_range"
    assert result["review"] is True
    assert "time_out_of_range" in result["manualReviewReasons"]
    assert result["atMs"] == 2000
    assert result["evidence"] == []
    assert result["retrigger"] is False
    assert result["modelRequests"] == 0


def test_fabricated_evidence_frame_or_missing_subject_is_rejected() -> None:
    fabricated = validate_review(_payload(result=_result(evidence=[{"timeMs": 1500, "subject": "铜铃"}])))
    assert fabricated["rejected"] is True
    assert fabricated["rejectedReason"] == "fabricated_evidence_frame"
    assert fabricated["review"] is True
    assert "fabricated_evidence" in fabricated["manualReviewReasons"]

    empty_subject = validate_review(_payload(result=_result(evidence=[{"timeMs": 2000, "subject": " "}])))
    assert empty_subject["rejected"] is True
    assert empty_subject["rejectedReason"] == "missing_evidence_subject"
    assert empty_subject["review"] is True

    no_evidence = validate_review(_payload(result=_result(evidence=[])))
    assert no_evidence["review"] is True
    assert "no_evidence" in no_evidence["manualReviewReasons"]
    assert no_evidence["evidenceSufficient"] is False


def test_low_confidence_042_requires_review_but_never_triggers_retrigger() -> None:
    result = validate_review(_payload(result=_result(confidence=0.42)))
    assert result["rejected"] is False
    assert result["confidence"] == 0.42
    assert result["lowConfidence"] is True
    assert result["review"] is True
    assert "low_confidence" in result["manualReviewReasons"]
    assert result["retrigger"] is False
    assert result["retriggerRequests"] == 0
    assert result["evidenceSufficient"] is True

    confident = validate_review(_payload(result=_result(confidence=0.95)))
    assert confident["review"] is True
    assert confident["retrigger"] is True
    assert confident["retriggerRequests"] == 1
    assert confident["evidence"] == [{"timeMs": 2000, "subject": "铜铃"}, {"timeMs": 3960, "subject": "岚"}]


def test_mismatch_categories_identity_and_action_and_consistent_shot_has_no_review() -> None:
    identity = validate_review(_payload(expected="白砚站在门口", observed="岚站在门口，脸型不同"))
    assert identity["category"] == "identity"
    assert identity["review"] is True

    action = validate_review(_payload(expected="白砚抬手递伞", observed="白砚未做动作"))
    assert action["category"] == "action"

    consistent = validate_review(
        _payload(
            expected="铜铃在白砚手中",
            observed="铜铃在白砚手中",
            result=_result(
                evidence=[{"timeMs": 2000, "subject": "白砚"}],
                expected="铜铃在白砚手中",
                observed="铜铃在白砚手中",
            ),
        )
    )
    assert consistent["review"] is False
    assert consistent["category"] == "none"
    assert consistent["atMs"] is None
    assert consistent["retrigger"] is False


def test_frame_sampling_snaps_to_real_decoded_times_and_handles_missing_frames() -> None:
    assert sample_frames(4000, [0, 1500, 2700], []) == [0, 1500, 2700]
    assert sample_frames(4000, [400, 2100, 3800], [50]) == [400, 2100, 3800]
    assert sample_frames(4000, [], []) == []

    gap = validate_review(_payload(evidenceMs=[], result=_result(evidence=[])))
    assert gap["sampledFrames"] == []
    assert gap["review"] is True
    assert "missing_frames" in gap["manualReviewReasons"]
    assert gap["retrigger"] is False


def test_same_source_reuses_cache_and_adds_zero_model_requests() -> None:
    first = validate_review(_payload(sourceHash="sha-a", referenceVersion="ref1", promptVersion="p1", result=_result()))
    second = validate_review(
        _payload(sourceHash="sha-a", referenceVersion="ref1", promptVersion="p1", result=_result())
    )
    assert first["cacheKey"] == second["cacheKey"]
    assert first["modelRequests"] == 0
    assert second["modelRequests"] == 0
    assert first == second

    changed = validate_review(
        _payload(sourceHash="sha-b", referenceVersion="ref1", promptVersion="p1", result=_result())
    )
    assert changed["cacheKey"] != first["cacheKey"]

    cached = validate_review(_payload(sourceHash="sha-a", cachedResult=first))
    assert cached["cacheHit"] is True
    assert cached["modelRequests"] == 0
    assert cached["review"] is True


def test_missing_fields_duplicates_and_invalid_inputs_raise_without_mutation() -> None:
    original = _payload()
    before = copy.deepcopy(original)
    validate_review(original)
    assert original == before

    with pytest.raises(DirectorError) as missing:
        validate_review({"evidenceMs": [0], "expected": "a", "observed": "b"})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "durationMs"

    with pytest.raises(DirectorError) as duplicate:
        validate_review(_payload(evidenceMs=[0, 2000, 2000]))
    assert duplicate.value.code == "duplicate_frame"
    assert duplicate.value.path == "evidenceMs[2]"
    assert duplicate.value.provider_calls == 0

    with pytest.raises(DirectorError) as out_of_range:
        validate_review(_payload(evidenceMs=[0, 5000]))
    assert out_of_range.value.code == "invalid_field"
    assert out_of_range.value.path == "evidenceMs[1]"

    with pytest.raises(DirectorError) as unsorted:
        validate_review(_payload(evidenceMs=[2000, 0]))
    assert unsorted.value.code == "invalid_field"
    assert unsorted.value.path == "evidenceMs"

    with pytest.raises(DirectorError) as bad_expected:
        validate_review(_payload(observed=" "))
    assert bad_expected.value.code == "invalid_field"
    assert bad_expected.value.path == "observed"

    with pytest.raises(DirectorError) as bad_category:
        validate_review(_payload(category="unknown"))
    assert bad_category.value.code == "invalid_field"
    assert bad_category.value.path == "category"


def test_immutable_deterministic_and_new_object() -> None:
    original = _payload(result=_result(), sourceHash="sha-a")
    before = copy.deepcopy(original)
    first = validate_review(original)
    second = validate_review(original)
    assert original == before
    assert first is not second
    assert first == second
    assert json.dumps(first, sort_keys=True, ensure_ascii=False) == json.dumps(
        second, sort_keys=True, ensure_ascii=False
    )
    first["evidence"].append({"timeMs": 0, "subject": "tampered"})
    first["sampledFrames"].clear()
    assert validate_review(original) == second
    assert original == before
