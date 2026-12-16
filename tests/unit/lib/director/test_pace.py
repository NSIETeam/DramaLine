"""PACE-001 口播时长匹配、拆句与整集范围校验的单元测试。"""

import copy

import pytest

from lib.director.pace import DirectorError, fit_duration, fit_episode


def _payload(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {"speechMs": 4200, "pauseMs": 400, "allowedMs": [4000, 5000, 6000]}
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = fit_duration(_payload())

    assert result["minMs"] == 4600
    assert result["requestMs"] == 5000
    assert isinstance(result["minMs"], int)
    assert isinstance(result["requestMs"], int)
    assert result["needsSplit"] is False
    assert result["videoCalls"] == 1
    assert result["allowedMs"] == [4000, 5000, 6000]


def test_only_4000_tier_requests_split_keeps_sentence_and_zero_video_calls() -> None:
    result = fit_duration(
        _payload(
            allowedMs=[4000],
            sentence="船还没开。我们等等。",
        )
    )

    assert result["minMs"] == 4600
    assert result["requestMs"] is None
    assert result["needsSplit"] is True
    assert result["videoCalls"] == 0
    assert result["shortfallMs"] == 600
    assert result["sentence"] == "船还没开。我们等等。"
    assert result["splitSuggestion"] == ["船还没开。", "我们等等。"]


def test_exact_5000_matches_5000_and_tiers_are_deduplicated_sorted() -> None:
    result = fit_duration({"speechMs": 5000, "pauseMs": 0, "allowedMs": [6000, 5000, 4000, 5000]})

    assert result["minMs"] == 5000
    assert result["requestMs"] == 5000
    assert result["exactMatch"] is True
    assert result["allowedMs"] == [4000, 5000, 6000]
    assert result["needsSplit"] is False
    assert result["videoCalls"] == 1


def test_pause_defaults_to_zero_and_next_tier_is_selected() -> None:
    result = fit_duration({"speechMs": 4100, "allowedMs": [4000, 4500, 5000]})

    assert result["minMs"] == 4100
    assert result["requestMs"] == 4500


def test_episode_three_shots_target_12s_shortest_15s_keeps_shots_and_reports_3s_gap() -> None:
    shot = {"speechMs": 5000, "pauseMs": 0, "allowedMs": [5000, 6000]}
    result = fit_episode({"targetMs": 12000, "shots": [shot, shot, shot]})

    assert result["targetMs"] == 12000
    assert result["totalMs"] == 15000
    assert result["shortfallMs"] == 3000
    assert result["fits"] is False
    assert result["keptShots"] is True
    assert len(result["shots"]) == 3
    assert [entry["requestMs"] for entry in result["shots"]] == [5000, 5000, 5000]


def test_episode_that_fits_and_unsplittable_shot_counts_minimum() -> None:
    fits = fit_episode(
        {
            "targetMs": 10000,
            "shots": [
                {"speechMs": 3800, "pauseMs": 200, "allowedMs": [4000, 5000]},
                {"speechMs": 4200, "pauseMs": 300, "allowedMs": [4500, 5000]},
            ],
        }
    )
    assert fits["totalMs"] == 8500
    assert fits["fits"] is True
    assert fits["shortfallMs"] == 0

    unsplit = fit_episode({"targetMs": 5000, "shots": [{"speechMs": 4600, "allowedMs": [4000]}]})
    assert unsplit["totalMs"] == 4600
    assert unsplit["needsSplit"] is True
    assert unsplit["fits"] is False


def test_missing_fields_and_invalid_durations_report_paths() -> None:
    with pytest.raises(DirectorError) as missing:
        fit_duration({"speechMs": 4200})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "allowedMs"

    with pytest.raises(DirectorError) as negative:
        fit_duration(_payload(speechMs=-1))
    assert negative.value.code == "invalid_duration"
    assert negative.value.path == "speechMs"

    with pytest.raises(DirectorError) as zero_tier:
        fit_duration(_payload(allowedMs=[4000, 0]))
    assert zero_tier.value.code == "invalid_duration"
    assert zero_tier.value.path == "allowedMs[1]"

    with pytest.raises(DirectorError) as empty:
        fit_duration(_payload(allowedMs=[]))
    assert empty.value.code == "invalid_allowed"
    assert empty.value.path == "allowedMs"

    with pytest.raises(DirectorError) as nested:
        fit_episode({"targetMs": 5000, "shots": [{"speechMs": "long", "allowedMs": [5000]}]})
    assert nested.value.code == "invalid_duration"
    assert nested.value.path == "shots[0].speechMs"


def test_input_is_not_mutated_and_results_are_stable() -> None:
    payload = _payload()
    snapshot = copy.deepcopy(payload)

    first = fit_duration(payload)
    second = fit_duration(payload)

    assert payload == snapshot
    assert first == second
    first["allowedMs"].append(9999)
    assert fit_duration(payload)["allowedMs"] == [4000, 5000, 6000]
