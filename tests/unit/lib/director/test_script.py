"""SCRIPT-001 索引与差异规则的单元测试。"""

import copy
from typing import Any

import pytest

from lib.director.script import DirectorError, diff_script, index_script

SAMPLE_TEXT = "第1集\n岚：不是十七，是七十。\n第2集\n白砚：灯还亮着。"


def _sample_payload(text: str = SAMPLE_TEXT) -> dict[str, Any]:
    return {"filename": "灯河.md", "text": text}


def test_sample_expected_fields_and_types() -> None:
    result = index_script(_sample_payload())

    assert result["episodes"] == [1, 2]
    assert all(isinstance(item, int) for item in result["episodes"])
    assert result["dialogue"] == ["不是十七，是七十。", "灯还亮着。"]
    assert all(isinstance(line, str) for line in result["dialogue"])
    assert result["needsConfirmation"] is False
    assert result["warnings"] == []
    first_dialogue = next(line for line in result["lines"] if line["kind"] == "dialogue")
    assert first_dialogue["episode"] == 1
    assert first_dialogue["lineNumber"] == 2
    assert first_dialogue["speaker"] == "岚"
    assert first_dialogue["text"] == "不是十七，是七十。"
    assert len(first_dialogue["sha256"]) == 64
    assert result["boundaries"][0]["startOffset"] == 0
    assert result["boundaries"][0]["endLine"] == 2


def test_removing_negation_or_number_reports_episode_one_line_two() -> None:
    original = index_script(_sample_payload())

    without_negation = index_script(_sample_payload(SAMPLE_TEXT.replace("不是", "是")))
    without_number = index_script(_sample_payload(SAMPLE_TEXT.replace("七十", "")))

    for edited in (without_negation, without_number):
        diff = diff_script(original, edited)
        assert diff["unchanged"] is False
        assert diff["addedEpisodes"] == []
        assert len(diff["differences"]) == 1
        entry = diff["differences"][0]
        assert entry["episode"] == 1
        assert entry["line"] == 2
        assert entry["field"] == "text"
        assert entry["kind"] == "dialogue"


def test_reimport_same_script_adds_zero_episodes() -> None:
    first = index_script(_sample_payload())
    second = index_script(_sample_payload())
    diff = diff_script(first, second)

    assert diff["addedEpisodes"] == []
    assert diff["removedEpisodes"] == []
    assert diff["differences"] == []
    assert diff["unchanged"] is True


def test_crlf_and_cr_texts_produce_identical_outputs() -> None:
    lf = index_script(_sample_payload())
    crlf = index_script(_sample_payload(SAMPLE_TEXT.replace("\n", "\r\n")))
    cr = index_script(_sample_payload(SAMPLE_TEXT.replace("\n", "\r")))

    assert crlf["dialogue"] == lf["dialogue"]
    assert cr["dialogue"] == lf["dialogue"]
    assert crlf["episodes"] == [1, 2]
    assert [line["lineNumber"] for line in crlf["lines"]] == [2, 4]
    assert crlf["sourceSha256"] == lf["sourceSha256"]


def test_episode_word_inside_dialogue_does_not_split() -> None:
    text = "第1集\n岚：第2集还没拍完。\n白砚：嗯。"
    result = index_script(_sample_payload(text))

    assert result["episodes"] == [1]
    assert result["dialogue"] == ["第2集还没拍完。", "嗯。"]
    assert result["needsConfirmation"] is False


def test_missing_heading_requires_confirmation_with_proposed_boundary() -> None:
    result = index_script(_sample_payload("岚：灯还亮着。\n白砚停下。"))

    assert result["episodes"] == [1]
    assert result["needsConfirmation"] is True
    assert "missing_episode_heading" in result["warnings"]
    assert result["boundaries"] == [
        {
            "episode": 1,
            "headingLine": None,
            "startOffset": 0,
            "endOffset": len("岚：灯还亮着。\n白砚停下。"),
            "startLine": 1,
            "endLine": 2,
            "proposed": True,
        }
    ]
    assert result["dialogue"] == ["灯还亮着。"]
    assert result["lines"][1]["kind"] == "action"


def test_empty_document_is_rejected() -> None:
    for text in ("", "   \n\t\n"):
        with pytest.raises(DirectorError) as caught:
            index_script(_sample_payload(text))
        assert caught.value.code == "empty_document"
        assert caught.value.path == "text"


def test_missing_fields_duplicates_and_bad_types_have_paths() -> None:
    with pytest.raises(DirectorError) as missing:
        index_script({"filename": "a.md"})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "text"

    with pytest.raises(DirectorError) as bad_name:
        index_script({"filename": " ", "text": "第1集\n岚：嗯。"})
    assert bad_name.value.code == "invalid_filename"

    duplicate = "第1集\n岚：嗯。\n第1集\n白砚：哦。"
    with pytest.raises(DirectorError) as duplicate_error:
        index_script(_sample_payload(duplicate))
    assert duplicate_error.value.code == "duplicate_episode"
    assert duplicate_error.value.path == "lines[2]"

    out_of_order = "第2集\n岚：嗯。\n第1集\n白砚：哦。"
    with pytest.raises(DirectorError) as order_error:
        index_script(_sample_payload(out_of_order))
    assert order_error.value.code == "episode_order"


def test_input_is_not_mutated_and_result_is_stable() -> None:
    payload = _sample_payload()
    snapshot = copy.deepcopy(payload)

    first = index_script(payload)
    second = index_script(payload)

    assert payload == snapshot
    assert first == second
    first["dialogue"].append("篡改")
    first["lines"][0]["text"] = "篡改"
    assert index_script(payload)["dialogue"] == ["不是十七，是七十。", "灯还亮着。"]
