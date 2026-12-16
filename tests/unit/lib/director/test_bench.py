"""BENCH-001 指标计算、分母校验与三集验收状态的单元测试。"""

import copy
import json

import pytest

from lib.director.bench import DirectorError, measure_run


def _sample(**extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "seconds": [60, 75, 90],
        "paidCents": [3000, 4000, 5000],
        "selected": 24,
        "generated": 30,
    }
    data.update(extra)
    return data


def _episode(episode: int, **extra: object) -> dict[str, object]:
    data: dict[str, object] = {
        "episode": episode,
        "format": "9:16",
        "currency": "CNY",
        "seconds": 60,
        "selected": 8,
        "generated": 10,
        "paidCents": 3000,
        "estimatedCents": 3200,
        "source": "live",
        "finalDelivered": True,
        "directorApproved": True,
        "model": "m-1",
        "calls": 10,
        "humanMinutes": 45,
        "defects": {"axisCrossing": 1, "misalignment": 0, "appearance": 0, "discardedTakes": 2, "reworkMinutes": 15},
    }
    data.update(extra)
    return data


def test_sample_expected_fields_and_types() -> None:
    result = measure_run(_sample())

    assert result["costPerMinuteCents"] == 3200
    assert isinstance(result["costPerMinuteCents"], int)
    assert result["yieldPercent"] == 80
    assert isinstance(result["yieldPercent"], int)
    assert result["seconds"] == 225
    assert isinstance(result["seconds"], int)
    assert result["totalPaidCents"] == 12000
    assert result["selected"] == 24
    assert result["generated"] == 30
    assert result["deidentified"] is True
    assert result["providerCalls"] == 0
    assert result["finalStatus"] == "pending_real_shoot"


def test_zero_denominator_returns_unknown_not_zero() -> None:
    zero_generated = measure_run(_sample(selected=5, generated=0))
    assert zero_generated["yieldPercent"] is None
    assert zero_generated["yieldUnknown"] is True
    assert zero_generated["unknown"] is True
    assert "zero_generated" in zero_generated["unknownReasons"]
    assert zero_generated["costPerMinuteCents"] == 3200

    zero_seconds = measure_run({"seconds": [0, 0], "paidCents": [1000, 2000], "selected": 2, "generated": 4})
    assert zero_seconds["costPerMinuteCents"] is None
    assert zero_seconds["costUnknown"] is True
    assert zero_seconds["yieldPercent"] == 50
    assert zero_seconds["seconds"] == 0
    assert "zero_seconds" in zero_seconds["unknownReasons"]


def test_missing_bill_marks_actual_cost_unknown_without_counting_zero() -> None:
    result = measure_run(_sample(paidCents=[3000, None, 5000]))
    assert result["totalPaidCents"] is None
    assert result["costPerMinuteCents"] is None
    assert result["costUnknown"] is True
    assert result["missingBills"] == [2]
    assert "missing_bill" in result["unknownReasons"]
    assert result["yieldPercent"] == 80
    assert result["ledger"]["simulation"]["paidCents"] is None
    assert result["ledger"]["authorizedLive"]["paidCents"] == 0

    rich = measure_run({"episodes": [_episode(1), _episode(2, paidCents=None)]})
    assert rich["totalPaidCents"] is None
    assert rich["costPerMinuteCents"] is None
    assert rich["missingBills"] == [2]
    assert rich["groups"]["9:16|CNY"]["paidCents"] is None


def test_live_and_simulation_are_bookkept_separately_and_only_fully_real_approved_passes() -> None:
    episodes = [_episode(1), _episode(2), _episode(3)]
    accepted = measure_run({"episodes": episodes})
    assert accepted["finalStatus"] == "accepted"
    assert accepted["acceptance"] == {
        "allLive": True,
        "allDelivered": True,
        "allDirectorApproved": True,
        "accepted": True,
    }
    assert accepted["costPerMinuteCents"] == 3000
    assert accepted["yieldPercent"] == 80
    assert accepted["seconds"] == 180
    assert accepted["ledger"]["authorizedLive"]["episodes"] == [1, 2, 3]
    assert accepted["ledger"]["simulation"]["episodes"] == []
    assert accepted["bookkeepingSeparate"] is True

    simulated = measure_run({"episodes": [_episode(1, source="simulation", paidCents=500), _episode(2)]})
    assert simulated["finalStatus"] == "pending_real_shoot"
    assert simulated["simulationEpisodes"] == [1]
    assert simulated["acceptance"]["accepted"] is False
    assert "simulation_or_unverified_source" in simulated["finalStatusReasons"]
    assert simulated["ledger"]["simulation"]["episodes"] == [1]
    assert simulated["ledger"]["simulation"]["paidCents"] == 500
    assert simulated["ledger"]["authorizedLive"]["episodes"] == [2]
    assert simulated["ledger"]["authorizedLive"]["paidCents"] == 3000
    assert simulated["costPerMinuteCents"] != 3200


def test_missing_final_video_or_director_signoff_keeps_pending_real_shoot() -> None:
    missing_video = measure_run({"episodes": [_episode(1, finalDelivered=False), _episode(2)]})
    assert missing_video["finalStatus"] == "pending_real_shoot"
    assert missing_video["missingFinalVideo"] == [1]
    assert missing_video["acceptance"]["allDelivered"] is False
    assert "missing_final_video" in missing_video["finalStatusReasons"]

    missing_signoff = measure_run({"episodes": [_episode(1), _episode(2, directorApproved=False)]})
    assert missing_signoff["finalStatus"] == "pending_real_shoot"
    assert missing_signoff["missingDirectorSignoff"] == [2]
    assert "missing_director_signoff" in missing_signoff["finalStatusReasons"]


def test_formats_and_currencies_are_aggregated_independently_with_separate_acceptance() -> None:
    episodes = [
        _episode(1, format="9:16", seconds=60, paidCents=3000, selected=12, generated=20),
        _episode(2, format="9:16", seconds=60, paidCents=3000, selected=12, generated=20),
        _episode(3, format="16:9", seconds=120, paidCents=6000, selected=6, generated=10),
    ]
    result = measure_run({"episodes": episodes})
    assert result["groupKeys"] == ["9:16|CNY", "16:9|CNY"]
    portrait = result["groups"]["9:16|CNY"]
    landscape = result["groups"]["16:9|CNY"]
    assert portrait["seconds"] == 120
    assert portrait["costPerMinuteCents"] == 3000
    assert portrait["yieldPercent"] == 60
    assert landscape["seconds"] == 120
    assert landscape["costPerMinuteCents"] == 3000
    assert landscape["yieldPercent"] == 60
    assert result["seconds"] == 240
    assert result["costPerMinuteCents"] is None
    assert result["yieldPercent"] is None
    assert "multiple_groups" in result["unknownReasons"]
    assert result["acceptanceByAspect"]["9:16"]["episodes"] == [1, 2]
    assert result["acceptanceByAspect"]["16:9"]["episodes"] == [3]
    assert result["acceptanceByAspect"]["9:16"]["accepted"] is True
    assert result["acceptanceByAspect"]["16:9"]["accepted"] is True
    assert result["finalStatus"] == "accepted"

    mixed_currency = measure_run(
        {"episodes": [_episode(1, currency="CNY", paidCents=3000), _episode(2, currency="USD", paidCents=4000)]}
    )
    assert set(mixed_currency["groups"]) == {"9:16|CNY", "9:16|USD"}
    assert mixed_currency["groups"]["9:16|CNY"]["costPerMinuteCents"] == 3000
    assert mixed_currency["groups"]["9:16|USD"]["costPerMinuteCents"] == 4000
    assert mixed_currency["costPerMinuteCents"] is None


def test_episode_records_and_defect_rework_paid_summary_are_listed_separately() -> None:
    result = measure_run(
        {
            "episodes": [
                _episode(1, estimatedCents=3200, paidCents=3100, discardedVersions=3, humanMinutes=40.5),
                _episode(2, estimatedCents=4000, paidCents=4300, discardedVersions=2, humanMinutes=60),
            ]
        }
    )
    first, second = result["episodeRecords"]
    assert first["model"] == "m-1"
    assert first["calls"] == 10
    assert first["selected"] == 8
    assert first["generated"] == 10
    assert first["discardedVersions"] == 3
    assert first["humanMinutes"] == 40.5
    assert first["estimatedCents"] == 3200
    assert first["paidCents"] == 3100
    assert second["discardedVersions"] == 2
    assert result["comparisonSummary"] == {
        "axisCrossing": 2,
        "misalignment": 0,
        "appearance": 0,
        "discardedTakes": 4,
        "reworkMinutes": 30,
        "paidCents": 7400,
    }
    assert result["totalPaidCents"] == 7400


def test_missing_fields_duplicates_and_invalid_inputs_raise_without_mutation() -> None:
    original = _sample()
    before = copy.deepcopy(original)
    measure_run(original)
    assert original == before

    with pytest.raises(DirectorError) as missing:
        measure_run({"seconds": [60], "paidCents": [100], "selected": 1})
    assert missing.value.code == "missing_field"
    assert missing.value.path == "generated"

    with pytest.raises(DirectorError) as mismatch:
        measure_run(_sample(paidCents=[100, 200]))
    assert mismatch.value.code == "invalid_field"
    assert mismatch.value.path == "paidCents"

    with pytest.raises(DirectorError) as bad_paid:
        measure_run(_sample(paidCents=[100, -5, 300]))
    assert bad_paid.value.code == "invalid_field"
    assert bad_paid.value.path == "paidCents[1]"

    with pytest.raises(DirectorError) as duplicate:
        measure_run({"episodes": [_episode(1), _episode(1)]})
    assert duplicate.value.code == "duplicate_episode"
    assert duplicate.value.path == "episodes[1].episode"
    assert duplicate.value.affected_ids == [1]
    assert duplicate.value.provider_calls == 0

    with pytest.raises(DirectorError) as missing_format:
        measure_run({"episodes": [{"episode": 1, "seconds": 60, "selected": 1, "generated": 2}]})
    assert missing_format.value.code == "missing_field"
    assert missing_format.value.path == "episodes[0].format"

    with pytest.raises(DirectorError) as bad_source:
        measure_run({"episodes": [_episode(1, source="magic")]})
    assert bad_source.value.code == "invalid_source"
    assert bad_source.value.path == "episodes[0].source"

    with pytest.raises(DirectorError) as bad_format:
        measure_run(_sample(format="4:3"))
    assert bad_format.value.code == "invalid_format"
    assert bad_format.value.path == "format"


def test_immutable_deterministic_and_new_object() -> None:
    original = _sample()
    before = copy.deepcopy(original)
    first = measure_run(original)
    second = measure_run(original)
    assert original == before
    assert first is not second
    assert first == second
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)
    first["groups"]["9:16|CNY"]["episodes"].append(99)
    first["unknownReasons"].append("tampered")
    assert measure_run(original) == second
    assert original == before
