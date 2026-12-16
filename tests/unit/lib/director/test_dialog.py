"""DIALOG-001 对白差异、否定/数字关键差异与声画复核的单元测试。"""

import copy
import json

import pytest

from lib.director.dialog import DirectorError, diff_dialogue, invalidate_reviews


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {"expected": "船还没开。", "heard": "船已经开了。", "startMs": 10000}
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = diff_dialogue(_payload())

    assert result["match"] is False
    assert isinstance(result["match"], bool)
    assert result["seekMs"] == 10000
    assert isinstance(result["seekMs"], int)
    assert result["needsHuman"] is True
    assert isinstance(result["needsHuman"], bool)
    assert result["normalizedExpected"] == "船还没开"
    assert result["normalizedHeard"] == "船已经开了"
    assert result["critical"] is True
    assert "negation" in result["criticalChanges"]
    assert result["editCount"] == len(result["edits"]) >= 1
    assert result["modelRequests"] == 0
    assert result["providerCalls"] == 0


def test_punctuation_and_whitespace_are_ignored_and_offsets_are_preserved() -> None:
    same = diff_dialogue({"expected": "船还没开。", "heard": " 船还没开 ", "startMs": 10000})
    assert same["match"] is True
    assert same["needsHuman"] is False
    assert same["edits"] == []
    assert same["punctuationOnly"] is True
    assert same["seekMs"] == 10000

    offset = diff_dialogue({"expected": "船，还没开。", "heard": "船已经开了。", "startMs": 1000})
    assert offset["match"] is False
    for edit in offset["edits"]:
        assert edit["op"] in ("insert", "delete", "replace")
        if edit["expected"] is not None:
            assert enum_char("船，还没开。", edit["expectedOffset"]) == edit["expected"]
        if edit["heard"] is not None:
            assert enum_char("船已经开了。", edit["heardOffset"]) == edit["heard"]


def enum_char(text: str, offset: int) -> str:
    return text[offset]


def test_negation_and_number_differences_are_critical_and_compared_char_by_char() -> None:
    negation = diff_dialogue({"expected": "别开门", "heard": "开门", "startMs": 0})
    assert negation["match"] is False
    assert negation["critical"] is True
    assert "negation" in negation["criticalChanges"]
    assert negation["negations"] == {"expected": ["别"], "heard": []}
    ops = [edit["op"] for edit in negation["edits"]]
    assert "delete" in ops

    number = diff_dialogue({"expected": "拿三把钥匙", "heard": "拿两把钥匙", "startMs": 0})
    assert number["critical"] is True
    assert "number" in number["criticalChanges"]
    assert number["numbers"] == {"expected": ["三"], "heard": ["两"]}

    reordered = diff_dialogue({"expected": "一二三四", "heard": "三四一二", "startMs": 0})
    assert reordered["match"] is False
    assert reordered["critical"] is True
    assert reordered["criticalChanges"][0] == "number_order"


def test_non_critical_wording_difference_still_needs_human_review_and_seeks_scaled_position() -> None:
    result = diff_dialogue(
        {"expected": "白砚推门进来", "heard": "白砚轻轻推门进来", "startMs": 2000, "endMs": 6000, "durationMs": 4000}
    )
    assert result["match"] is False
    assert result["needsHuman"] is True
    assert "dialogue_mismatch" in result["reasons"]
    assert result["edits"][0]["op"] == "insert"
    assert result["targetRange"] == {"startMs": 2000, "endMs": 6000}
    assert 2000 <= result["seekMs"] <= 6000

    early = diff_dialogue({"expected": "甲乙丙丁", "heard": "甲X丙丁", "startMs": 0, "endMs": 4000})
    assert early["seekMs"] == 1000


def test_empty_transcription_no_audio_or_out_of_range_cannot_pass() -> None:
    empty = diff_dialogue(_payload(heard=""))
    assert empty["emptyTranscription"] is True
    assert empty["match"] is False
    assert empty["needsHuman"] is True
    assert "empty_transcription" in empty["reasons"]
    assert empty["edits"] == []

    no_audio = diff_dialogue(_payload(heard="船还没开。", hasAudioTrack=False))
    assert no_audio["match"] is False
    assert no_audio["needsHuman"] is True
    assert "no_audio_track" in no_audio["reasons"]
    assert "manual_transcription_required" in no_audio["reasons"]

    out_of_range = diff_dialogue(
        _payload(heard="船还没开。", startMs=10000, endMs=14000, asrStartMs=9000, asrEndMs=15000)
    )
    assert out_of_range["outOfRange"] is True
    assert out_of_range["match"] is False
    assert out_of_range["needsHuman"] is True
    assert "timestamp_out_of_range" in out_of_range["reasons"]
    assert 10000 <= out_of_range["seekMs"] <= 14000

    inverted = diff_dialogue(_payload(heard="船还没开。", startMs=1000, endMs=3000, asrStartMs=2500, asrEndMs=2000))
    assert inverted["outOfRange"] is True
    assert inverted["match"] is False


def test_speaker_identity_and_lip_sync_mismatch_need_manual_confirmation() -> None:
    result = diff_dialogue(
        _payload(
            heard="船还没开。",
            speakerId="voice-2",
            expectedSpeakerId="voice-1",
            lipSyncOffsetMs=300,
            syncToleranceMs=120,
        )
    )
    assert result["match"] is True
    assert result["speakerMismatch"] is True
    assert result["desync"] is True
    assert result["needsHuman"] is True
    assert "speaker_mismatch" in result["reasons"]
    assert "audio_video_desync" in result["reasons"]
    assert result["speakerConfirmation"] == "manual_required"
    assert result["lipSyncConfirmation"] == "manual_required"

    synced = diff_dialogue(_payload(heard="船还没开。", lipSyncOffsetMs=80, syncToleranceMs=120))
    assert synced["desync"] is False
    assert synced["needsHuman"] is False


def test_replacement_recording_only_expires_matching_shot_review() -> None:
    reviews = [
        {"shotId": "E1S1", "takeId": "t1", "status": "passed"},
        {"shotId": "E1S2", "takeId": "t2", "status": "passed"},
        {"shotId": "E1S3", "takeId": "t3", "status": "needs_review"},
    ]
    result = invalidate_reviews({"reviews": reviews, "replacedShotId": "E1S2", "replacedTakeId": "t2"})
    assert result["expiredCount"] == 1
    assert result["preservedCount"] == 2
    assert result["reviews"][0] == {"shotId": "E1S1", "takeId": "t1", "status": "passed"}
    assert result["reviews"][1]["status"] == "expired"
    assert result["reviews"][1]["expiredBy"] == {"shotId": "E1S2", "takeId": "t2"}
    assert result["reviews"][2]["status"] == "needs_review"
    assert result["otherShotsPreserved"] is True
    assert reviews[1]["status"] == "passed"


def test_missing_fields_duplicates_and_invalid_inputs_raise_without_mutation() -> None:
    original = _payload()
    before = copy.deepcopy(original)
    diff_dialogue(original)
    assert original == before

    with pytest.raises(DirectorError) as missing:
        diff_dialogue({"expected": "a", "startMs": 0})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "heard"

    with pytest.raises(DirectorError) as bad_expected:
        diff_dialogue({"expected": " ", "heard": "a", "startMs": 0})
    assert bad_expected.value.code == "invalid_field"
    assert bad_expected.value.path == "expected"

    with pytest.raises(DirectorError) as bad_start:
        diff_dialogue(_payload(startMs=-1))
    assert bad_start.value.code == "invalid_field"
    assert bad_start.value.path == "startMs"

    with pytest.raises(DirectorError) as conflicting:
        diff_dialogue(_payload(startMs=1000, endMs=5000, durationMs=3000))
    assert conflicting.value.code == "invalid_field"
    assert conflicting.value.path == "durationMs"

    with pytest.raises(DirectorError) as duplicate_review:
        invalidate_reviews(
            {
                "reviews": [{"shotId": "E1S1"}, {"shotId": "E1S1"}],
                "replacedShotId": "E1S2",
            }
        )
    assert duplicate_review.value.code == "duplicate_review"
    assert duplicate_review.value.path == "reviews[1].shotId"
    assert duplicate_review.value.affected_ids == ["E1S1"]
    assert duplicate_review.value.provider_calls == 0

    with pytest.raises(DirectorError) as missing_replaced:
        invalidate_reviews({"reviews": []})
    assert missing_replaced.value.code == "missing_field"
    assert missing_replaced.value.path == "replacedShotId"


def test_immutable_deterministic_and_new_object() -> None:
    original = _payload()
    before = copy.deepcopy(original)
    first = diff_dialogue(original)
    second = diff_dialogue(original)
    assert original == before
    assert first is not second
    assert first == second
    assert json.dumps(first, sort_keys=True, ensure_ascii=False) == json.dumps(
        second, sort_keys=True, ensure_ascii=False
    )
    first["edits"].append({"op": "insert"})
    first["reasons"].clear()
    assert diff_dialogue(original) == second
    assert original == before
