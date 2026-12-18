"""MIX-001 分轨计划、局部替换与分离回退规则的单元测试。"""

import copy
import json

import pytest

from lib.director.mix import DirectorError, plan_stems, us_to_samples


def _sample(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {"seconds": 4, "sampleRate": 48000, "tracks": ["dialogue", "background", "music"]}
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = plan_stems(_sample())

    assert result["samplesPerChannel"] == 192000
    assert isinstance(result["samplesPerChannel"], int)
    assert result["newVideoCalls"] == 0
    assert isinstance(result["newVideoCalls"], int)
    assert result["status"] == "ok"
    assert result["sampleRate"] == 48000
    assert len(result["stems"]) == 3
    assert all(stem["lengthSamples"] == 192000 for stem in result["stems"])
    assert all(stem["outputLengthSamples"] == 192000 for stem in result["stems"])
    assert result["allStemsEqualLength"] is True
    assert result["providerCalls"] == 0
    assert result["paidRequests"] == {"image": 0, "video": 0, "audio": 0}


def test_microsecond_boundaries_convert_once_and_track_length_is_end_minus_start() -> None:
    result = plan_stems(
        {
            "startUs": 250000,
            "endUs": 1250000,
            "sampleRate": 48000,
            "tracks": [
                {"kind": "dialogue", "strategy": "preserve", "startUs": 250000, "endUs": 1250000},
                {"kind": "background", "startUs": 500000, "endUs": 1000000},
            ],
        }
    )
    assert us_to_samples(250000) == 12000
    assert us_to_samples(1250000) == 60000
    assert result["samplesPerChannel"] == 48000
    assert result["startSample"] == 12000
    assert result["endSample"] == 60000
    dialogue, background = result["stems"]
    assert (dialogue["startSample"], dialogue["endSample"], dialogue["lengthSamples"]) == (12000, 60000, 48000)
    assert (background["startSample"], background["endSample"], background["lengthSamples"]) == (24000, 48000, 24000)
    assert background["outputLengthSamples"] == 48000


def test_short_voice_is_padded_with_silence_and_recording_beats_tts() -> None:
    result = plan_stems(
        _sample(
            tracks=[
                {"kind": "dialogue", "strategy": "replace", "recordingMs": 1500, "ttsMs": 3000},
                {"kind": "background"},
                {"kind": "music"},
            ]
        )
    )
    dialogue = result["stems"][0]
    assert dialogue["source"] == "recording"
    assert dialogue["voiceSource"] == "recording"
    assert dialogue["recordingPreferred"] is True
    assert dialogue["contentSamples"] == 72000
    assert dialogue["paddingSamples"] == 120000
    assert dialogue["padded"] is True
    assert dialogue["lengthSamples"] == 192000
    assert dialogue["outputLengthSamples"] == 192000
    assert result["stems"][1]["source"] == "original"
    assert result["stems"][2]["source"] == "original"

    tts_only = plan_stems(_sample(tracks=[{"kind": "dialogue", "strategy": "replace", "ttsMs": 2000}]))
    assert tts_only["stems"][0]["source"] == "tts"
    assert tts_only["stems"][0]["contentSamples"] == 96000
    assert tts_only["stems"][0]["paddingSamples"] == 96000


def test_recording_longer_than_shot_returns_adjust_clip_without_truncation() -> None:
    result = plan_stems(_sample(tracks=[{"kind": "dialogue", "strategy": "replace", "recordingMs": 5000}]))
    assert result["status"] == "needs_edit_adjustment"
    assert result["action"] == "adjust_clip"
    assert result["needsEditAdjustment"] is True
    assert result["adjustmentReason"] == "recording_longer_than_available"
    assert result["truncated"] is False
    assert result["overrunUs"] == 1_000_000
    assert result["overrunSamples"] == 48000
    assert result["requiredSamples"] == 240000
    assert result["availableSamples"] == 192000
    assert result["affectedTrack"] == "dialogue"
    assert result["stems"] == []
    assert result["newVideoCalls"] == 0
    assert result["preservedOriginal"] is True

    long_tts = plan_stems(_sample(tracks=[{"kind": "dialogue", "strategy": "replace", "ttsMs": 4100}]))
    assert long_tts["status"] == "needs_edit_adjustment"
    assert long_tts["adjustmentReason"] == "dialogue_longer_than_available"
    assert long_tts["truncated"] is False


def test_replace_whole_track_keeps_background_and_bgm_separate_and_silence_pads() -> None:
    result = plan_stems(
        _sample(
            tracks=[
                {"kind": "dialogue", "strategy": "silence"},
                {"kind": "background", "strategy": "replace", "replacementMs": 2000},
                {"kind": "music"},
            ]
        )
    )
    dialogue, background, music = result["stems"]
    assert dialogue["source"] == "silence"
    assert dialogue["contentSamples"] == 0
    assert dialogue["paddingSamples"] == 192000
    assert dialogue["padded"] is True
    assert background["source"] == "replacement"
    assert background["contentSamples"] == 96000
    assert background["paddingSamples"] == 96000
    assert background["padded"] is True
    assert music["source"] == "original"
    assert result["backgroundAndBgmSeparate"] is True
    assert result["backgroundSource"] == "replacement"
    assert result["musicSource"] == "original"
    assert result["stemCounts"] == {"dialogue:silence": 1, "background:replacement": 1, "music:original": 1}


def test_extract_background_and_replace_voice_produces_voice_plus_extracted_background() -> None:
    result = plan_stems(
        _sample(
            tracks=[
                {
                    "kind": "dialogue",
                    "strategy": "extract_background_replace_voice",
                    "recordingMs": 3000,
                    "ttsMs": 4000,
                },
                {"kind": "music"},
            ]
        )
    )
    assert result["status"] == "ok"
    kinds = [(stem["kind"], stem["source"]) for stem in result["stems"]]
    assert kinds == [("dialogue", "recording"), ("background", "extracted_background"), ("music", "original")]
    assert result["stems"][0]["contentSamples"] == 144000
    assert result["stems"][0]["paddingSamples"] == 48000
    assert result["stems"][1]["preservedOriginal"] is True
    assert result["stems"][1]["contentSamples"] == 192000
    assert result["backgroundSource"] == "extracted"
    assert result["backgroundAndBgmSeparate"] is True


def test_missing_separator_requires_choice_and_separation_failure_preserves_original_render() -> None:
    blocked = plan_stems(
        _sample(
            separatorAvailable=False,
            tracks=[{"kind": "dialogue", "strategy": "extract_background_replace_voice", "recordingMs": 2000}],
        )
    )
    assert blocked["status"] == "blocked_missing_separator"
    assert blocked["action"] == "choose_preserve_or_replace"
    assert blocked["requiredChoices"] == ["preserve", "replace"]
    assert blocked["separatorRequired"] is True
    assert blocked["stems"][0]["source"] == "original"
    assert blocked["stems"][0]["strategy"] == "preserve"
    assert blocked["newAudioCalls"] == 0
    assert blocked["newVideoCalls"] == 0

    failed = plan_stems(
        _sample(
            separatorAvailable=True,
            separationFailed=True,
            previousRender={"version": 7, "hash": "render-7"},
            tracks=[
                {"kind": "dialogue", "strategy": "extract_background_replace_voice", "recordingMs": 2000},
                {"kind": "background"},
            ],
        )
    )
    assert failed["status"] == "separation_failed_fallback"
    assert failed["action"] == "preserve_original"
    assert failed["preservedOriginal"] is True
    assert failed["separationFailed"] is True
    assert failed["previousRenderPreserved"] is True
    assert failed["mixVersionSwitched"] is False
    assert failed["previousRender"] == {"version": 7, "hash": "render-7"}
    assert all(stem["source"] == "original" for stem in failed["stems"])
    assert "separation_failed" in failed["warnings"]


def test_missing_fields_duplicates_and_invalid_inputs_raise_without_mutation() -> None:
    original = _sample()
    before = copy.deepcopy(original)
    plan_stems(original)
    assert original == before

    with pytest.raises(DirectorError) as missing_rate:
        plan_stems({"seconds": 4, "tracks": []})
    assert missing_rate.value.code == "missing_field"
    assert missing_rate.value.path == "sampleRate"

    with pytest.raises(DirectorError) as bad_rate:
        plan_stems(_sample(sampleRate=44100))
    assert bad_rate.value.code == "invalid_sample_rate"
    assert bad_rate.value.path == "sampleRate"
    assert bad_rate.value.affected_ids == ["44100"]

    with pytest.raises(DirectorError) as missing_seconds:
        plan_stems({"sampleRate": 48000, "tracks": []})
    assert missing_seconds.value.code == "missing_field"
    assert missing_seconds.value.path == "seconds"

    with pytest.raises(DirectorError) as duplicate:
        plan_stems(_sample(tracks=["dialogue", {"kind": "dialogue", "strategy": "preserve"}]))
    assert duplicate.value.code == "duplicate_track"
    assert duplicate.value.path == "tracks[1]"
    assert duplicate.value.affected_ids == ["dialogue"]
    assert duplicate.value.provider_calls == 0

    with pytest.raises(DirectorError) as bad_kind:
        plan_stems(_sample(tracks=["sfx"]))
    assert bad_kind.value.code == "invalid_track_kind"
    assert bad_kind.value.affected_ids == ["sfx"]

    with pytest.raises(DirectorError) as bad_strategy:
        plan_stems(_sample(tracks=[{"kind": "music", "strategy": "extract_background_replace_voice"}]))
    assert bad_strategy.value.code == "invalid_strategy"
    assert bad_strategy.value.affected_ids == ["music"]

    with pytest.raises(DirectorError) as negative_ms:
        plan_stems(_sample(tracks=[{"kind": "dialogue", "strategy": "replace", "recordingMs": -1}]))
    assert negative_ms.value.code == "invalid_field"
    assert negative_ms.value.path == "tracks[0].recordingMs"

    with pytest.raises(DirectorError) as missing_replacement:
        plan_stems(_sample(tracks=[{"kind": "background", "strategy": "replace"}]))
    assert missing_replacement.value.code == "missing_field"
    assert missing_replacement.value.path == "tracks[0].replacement"

    with pytest.raises(DirectorError) as conflict:
        plan_stems(_sample(seconds=4, startUs=0, endUs=5_000_000))
    assert conflict.value.code == "invalid_field"
    assert conflict.value.path == "seconds"


def test_immutable_deterministic_and_new_object() -> None:
    original = _sample(
        tracks=[
            {"kind": "dialogue", "strategy": "replace", "recordingMs": 2000},
            {"kind": "background"},
        ]
    )
    before = copy.deepcopy(original)
    first = plan_stems(original)
    second = plan_stems(original)
    assert original == before
    assert first is not second
    assert first == second
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)
    first["stems"].append({"kind": "tampered"})
    first["stemCounts"]["x"] = 9
    assert plan_stems(original) == second
    assert original == before
