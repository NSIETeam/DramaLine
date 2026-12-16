"""BEAT-001 节拍与事实揭示规则的单元测试。"""

import copy

import pytest

from lib.director.beat import DirectorError, sequence_beats


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "lines": ["岚握着封信。", "岚拆信。", "信里写着七十。"],
        "fact": "七十",
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = sequence_beats(_payload())

    assert result["revealLine"] == 3
    assert isinstance(result["revealLine"], int)
    assert result["hiddenBefore"] == [1, 2]
    assert all(isinstance(line, int) for line in result["hiddenBefore"])
    assert result["evidenceLine"] == 3
    assert result["prematureReveals"] == []
    assert result["needsReview"] is False
    assert result["facts"]["七十"] == {"revealLine": 3, "hiddenBefore": [1, 2]}
    assert [beat["sourceLines"] for beat in result["beats"]] == [[1], [2], [3]]


def test_shot_one_showing_fact_early_lists_premature_reveal_with_evidence_line_three() -> None:
    payload = _payload(
        beats=[
            {"beatId": "b1", "sourceLines": [1], "facts": ["七十"], "emotionFrom": "紧张", "emotionTo": "震惊"},
            {"beatId": "b2", "sourceLines": [2], "facts": []},
            {"beatId": "b3", "sourceLines": [3], "facts": ["七十"]},
        ]
    )
    result = sequence_beats(payload)

    assert result["needsReview"] is True
    assert result["prematureReveals"] == [
        {"beatId": "b1", "fact": "七十", "beatLine": 1, "evidenceLine": 3, "sourceLines": [1]}
    ]
    assert result["revealLine"] == 3
    accepted = [beat for beat in result["beats"] if beat["beatId"] == "b3"]
    assert accepted[0]["facts"] == ["七十"]
    assert accepted[0]["sourceLines"] == [3]


def test_inserting_silence_keeps_fact_bound_to_source_line_not_shot_number() -> None:
    base = _payload()
    with_silence = {
        "lines": ["岚握着封信。", "岚沉默。", "岚拆信。", "信里写着七十。"],
        "fact": "七十",
    }

    first = sequence_beats(base)
    shifted = sequence_beats(with_silence)

    assert first["revealLine"] == 3
    assert shifted["revealLine"] == 4
    assert shifted["hiddenBefore"] == [1, 2, 3]
    assert shifted["evidenceLine"] == 4
    assert "七十" in with_silence["lines"][shifted["evidenceLine"] - 1]


def test_fact_can_be_seen_again_in_later_line_but_first_reveal_wins() -> None:
    payload = {
        "lines": ["信里写着七十。", "岚说：七十。"],
        "fact": "七十",
    }
    result = sequence_beats(payload)

    assert result["revealLine"] == 1
    assert result["hiddenBefore"] == []


def test_fact_missing_from_lines_is_rejected() -> None:
    with pytest.raises(DirectorError) as caught:
        sequence_beats({"lines": ["岚握着封信。"], "fact": "七十"})
    assert caught.value.code == "fact_not_found"
    assert caught.value.path == "fact"
    assert caught.value.affected_ids == ["七十"]


def test_missing_fields_and_duplicate_beat_ids_raise_with_paths() -> None:
    with pytest.raises(DirectorError) as missing:
        sequence_beats({"lines": ["信里写着七十。"]})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "fact"

    with pytest.raises(DirectorError) as bad_line:
        sequence_beats({"lines": ["信里写着七十。", 7], "fact": "七十"})
    assert bad_line.value.code == "invalid_lines"
    assert bad_line.value.path == "lines[1]"

    with pytest.raises(DirectorError) as bad_source:
        sequence_beats(_payload(beats=[{"beatId": "b1", "sourceLines": [9]}]))
    assert bad_source.value.code == "invalid_source_lines"
    assert bad_source.value.path == "beats[0].sourceLines"

    with pytest.raises(DirectorError) as duplicate:
        sequence_beats(
            _payload(
                beats=[
                    {"beatId": "b1", "sourceLines": [1]},
                    {"beatId": "b1", "sourceLines": [2]},
                ]
            )
        )
    assert duplicate.value.code == "duplicate_beat"
    assert duplicate.value.path == "beats[1].beatId"

    with pytest.raises(DirectorError) as unknown_fact:
        sequence_beats(_payload(beats=[{"beatId": "b1", "sourceLines": [1], "facts": ["不存在"]}]))
    assert unknown_fact.value.code == "unknown_fact"
    assert unknown_fact.value.path == "beats[0].facts"


def test_duplicate_facts_input_is_deduplicated_and_deterministic() -> None:
    payload = _payload(facts=["七十", "七十"], beats=[{"beatId": "b1", "sourceLines": [3], "facts": ["七十", "七十"]}])
    snapshot = copy.deepcopy(payload)

    first = sequence_beats(payload)
    second = sequence_beats(payload)

    assert payload == snapshot
    assert first == second
    assert list(first["facts"]) == ["七十"]
    assert first["beats"][0]["facts"] == ["七十"]
    first["facts"]["七十"]["hiddenBefore"].append(99)
    assert sequence_beats(payload)["facts"]["七十"]["hiddenBefore"] == [1, 2]
