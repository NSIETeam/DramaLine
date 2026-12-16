"""SHOT-001 分镜意图、对白归属与错误回填拦截的单元测试。"""

import copy

import pytest

from lib.director.shot import DirectorError, validate_shots


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "beat": "迟疑",
        "lines": ["岚按住铜铃。", "岚：还没开。", "白砚停下。"],
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = validate_shots(_payload())

    assert result["intent"] == ["动作", "发言", "反应"]
    assert result["speakers"] == [None, "岚", None]
    assert result["beat"] == "迟疑"
    assert result["dialogueOwnership"] == {"还没开。": {"line": 2, "speaker": "岚", "shotId": "s2"}}
    assert [shot["shotId"] for shot in result["shots"]] == ["s1", "s2", "s3"]
    assert result["shots"][1]["dialogueText"] == "还没开。"
    assert result["dialogueLineCount"] == 1
    assert result["ownedDialogueCount"] == 1


def test_third_shot_claiming_other_speaker_is_rejected_with_line_two_evidence() -> None:
    payload = _payload(
        shots=[
            {"shotId": "s1", "sourceLines": [1]},
            {"shotId": "s2", "sourceLines": [3]},
            {"shotId": "s3", "sourceLines": [2], "speaker": "白砚"},
        ]
    )
    snapshot = copy.deepcopy(payload)

    with pytest.raises(DirectorError) as caught:
        validate_shots(payload)

    error = caught.value
    assert error.code == "speaker_mismatch"
    assert error.path == "shots[2].speaker"
    assert "line:2" in error.affected_ids
    assert "白砚" in error.affected_ids
    assert "原文行 2" in error.message
    assert payload == snapshot


def test_speaker_on_action_line_is_rejected() -> None:
    with pytest.raises(DirectorError) as caught:
        validate_shots(_payload(shots=[{"shotId": "s1", "sourceLines": [1], "speaker": "岚"}]))

    assert caught.value.code == "speaker_mismatch"
    assert "line:1" in caught.value.affected_ids
    assert caught.value.path == "shots[0].speaker"


def test_correct_speaker_and_performance_hint_are_preserved() -> None:
    result = validate_shots(
        _payload(
            shots=[
                {"shotId": "s1", "sourceLines": [1], "performanceHint": "手指停在铃上"},
                {"shotId": "s2", "sourceLines": [2], "speaker": "岚"},
                {"shotId": "s3", "sourceLines": [3]},
            ]
        )
    )

    assert result["shots"][0]["performanceHint"] == "手指停在铃上"
    assert result["shots"][1]["speaker"] == "岚"
    assert result["shots"][2]["speaker"] is None
    assert result["shots"][1]["intent"] == "发言"
    assert list(result["dialogueOwnership"]) == ["还没开。"]
    assert result["ownedDialogueCount"] == 1


def test_multiple_speakers_and_duplicate_line_ownership_are_rejected() -> None:
    with pytest.raises(DirectorError) as caught:
        validate_shots(
            _payload(lines=["岚：还没开。", "白砚：灯还亮着。"], shots=[{"shotId": "s1", "sourceLines": [1, 2]}])
        )
    assert caught.value.code == "multiple_speakers"
    assert caught.value.affected_ids == ["line:1", "line:2"]

    with pytest.raises(DirectorError) as duplicate:
        validate_shots(
            _payload(
                shots=[
                    {"shotId": "s1", "sourceLines": [2]},
                    {"shotId": "s2", "sourceLines": [2]},
                ]
            )
        )
    assert duplicate.value.code == "duplicate_source_line"
    assert duplicate.value.path == "shots[1].sourceLines"
    assert duplicate.value.affected_ids == ["line:2"]


def test_intent_mismatch_and_missing_action_end_are_rejected() -> None:
    with pytest.raises(DirectorError) as intent_error:
        validate_shots(_payload(shots=[{"shotId": "s1", "sourceLines": [1], "intent": "反应"}]))
    assert intent_error.value.code == "intent_mismatch"
    assert intent_error.value.path == "shots[0].intent"
    assert intent_error.value.affected_ids == ["line:1"]

    with pytest.raises(DirectorError) as missing_end:
        validate_shots(_payload(shots=[{"shotId": "s1", "sourceLines": [1], "actionStart": "抬手"}]))
    assert missing_end.value.code == "missing_action_end"
    assert missing_end.value.path == "shots[0].actionEnd"


def test_missing_fields_duplicate_shot_id_and_immutability() -> None:
    with pytest.raises(DirectorError) as missing:
        validate_shots({"beat": "迟疑"})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "lines"

    with pytest.raises(DirectorError) as bad_source:
        validate_shots(_payload(shots=[{"shotId": "s1", "sourceLines": [9]}]))
    assert bad_source.value.code == "invalid_source_lines"
    assert bad_source.value.path == "shots[0].sourceLines"

    with pytest.raises(DirectorError) as duplicate_id:
        validate_shots(_payload(shots=[{"shotId": "s1", "sourceLines": [1]}, {"shotId": "s1", "sourceLines": [2]}]))
    assert duplicate_id.value.code == "duplicate_shot"
    assert duplicate_id.value.path == "shots[1].shotId"

    payload = _payload()
    snapshot = copy.deepcopy(payload)
    first = validate_shots(payload)
    second = validate_shots(payload)
    assert payload == snapshot
    assert first == second
    first["shots"].clear()
    assert len(validate_shots(payload)["shots"]) == 3
