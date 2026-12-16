"""VOICE-001 发声模式、声线归属与试听去重的单元测试。"""

import copy

import pytest

from lib.director.voice import DirectorError, resolve_voice


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "role": "岚",
        "voice": "v7",
        "lines": ["岚：还没开。", "岚（电话）：等我。", "岚（画外）：回来。"],
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = resolve_voice(_payload())

    assert result["voices"] == ["v7", "v7", "v7"]
    assert result["onScreen"] == [True, False, False]
    assert all(isinstance(value, bool) for value in result["onScreen"])
    assert [line["mode"] for line in result["lines"]] == ["onscreen", "phone", "offstage"]
    assert [line["text"] for line in result["lines"]] == ["还没开。", "等我。", "回来。"]
    assert result["lines"][1]["offScreenReference"] is True
    assert result["unassigned"] == []


def test_same_name_unconfirmed_narration_requires_separate_voice() -> None:
    result = resolve_voice(_payload(lines=["岚（旁白）：那年冬天。"]))

    assert result["voices"] == [None]
    assert result["onScreen"] == [False]
    assert result["lines"][0]["mode"] == "narration"
    assert result["unassigned"] == [
        {"line": 1, "speaker": "岚", "mode": "narration", "reason": "narration_identity_unconfirmed"}
    ]
    assert result["requests"] == []


def test_narration_voice_is_assigned_independently_from_role_voice() -> None:
    result = resolve_voice(
        _payload(
            lines=["岚（旁白）：那年冬天。", "岚：还没开。"],
            narrationVoice="narrator-1",
        )
    )

    assert result["voices"] == ["narrator-1", "v7"]
    assert result["unassigned"] == []
    assert result["requests"][0]["voice"] == "narrator-1"


def test_other_speaker_uses_mapped_voice_or_is_unassigned() -> None:
    missing = resolve_voice(_payload(lines=["白砚：灯还亮着。"]))
    assert missing["voices"] == [None]
    assert missing["unassigned"][0]["reason"] == "unknown_speaker"

    mapped = resolve_voice(_payload(lines=["白砚：灯还亮着。"], otherVoices={"白砚": "v8"}))
    assert mapped["voices"] == ["v8"]
    assert mapped["unassigned"] == []


def test_first_line_audition_request_is_cached_and_wardrobe_change_keeps_voice() -> None:
    uncached = resolve_voice(_payload())
    assert len(uncached["requests"]) == 1
    assert uncached["requests"][0]["text"] == "还没开。"
    assert uncached["requests"][0]["voice"] == "v7"

    cached = resolve_voice(
        _payload(
            look="青衣",
            cachedSamples=[{"role": "岚", "voice": "v7", "text": "还没开。", "sampleId": "s1"}],
        )
    )
    assert cached["requests"] == []
    assert cached["voices"] == ["v7", "v7", "v7"]
    assert cached["sampleRef"] == {"role": "岚", "voice": "v7", "sampleId": None}


def test_unknown_parenthetical_mode_is_rejected() -> None:
    with pytest.raises(DirectorError) as caught:
        resolve_voice(_payload(lines=["岚（梦话）：回来。"]))

    assert caught.value.code == "invalid_mode"
    assert caught.value.path == "lines[0].mode"


def test_missing_fields_bad_line_and_immutability() -> None:
    with pytest.raises(DirectorError) as missing:
        resolve_voice({"role": "岚", "voice": "v7"})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "lines"

    with pytest.raises(DirectorError) as bad_line:
        resolve_voice(_payload(lines=["没有冒号的一句话"]))
    assert bad_line.value.code == "invalid_line"
    assert bad_line.value.path == "lines[0]"

    with pytest.raises(DirectorError) as bad_voice:
        resolve_voice(_payload(voice=" "))
    assert bad_voice.value.code == "invalid_voice"
    assert bad_voice.value.path == "voice"

    payload = _payload()
    snapshot = copy.deepcopy(payload)
    first = resolve_voice(payload)
    second = resolve_voice(payload)
    assert payload == snapshot
    assert first == second
    first["voices"].append("tampered")
    assert resolve_voice(payload)["voices"] == ["v7", "v7", "v7"]
