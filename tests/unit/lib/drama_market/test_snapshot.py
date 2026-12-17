"""MKT-001 快照 schema：票内样例断言、三口径分立、内容哈希幂等与剧×日轨迹。"""

import copy
import math

import pytest

from lib.drama_market.mapping import apply_mapping
from lib.drama_market.snapshot import (
    SnapshotError,
    append_snapshot,
    build_trajectory,
    derive_series_id,
    snapshot_hash,
    validate_snapshot,
)

SAMPLE_INPUT = {
    "source": "csvImport",
    "chart": "hotSearch",
    "seriesId": "og-1024",
    "title": "灯河",
    "observedAt": "2026-12-17T10:00:00+08:00",
    "rank": 3,
    "heatRaw": "5674万热度",
    "launchDate": "2026-12-08",
    "episodeCount": 24,
    "kind": "真人剧",
    "tags": ["新剧", "爆剧"],
}

SAMPLE_EXPECTED = {
    "schemaVersion": 1,
    "heatValue": 56740000,
    "heatUnit": "heat",
    "firstSeenAt": "2026-12-17T10:00:00+08:00",
    "lastSeenAt": "2026-12-17T10:00:00+08:00",
    "daysSinceLaunch": 9,
    "trajectoryPoint": {"daysSinceLaunch": 9, "rank": 3, "heatValue": 56740000, "heatUnit": "heat"},
    "duplicateImportChanged": False,
}

SAMPLE_TEMPLATE = {
    "schemaVersion": 1,
    "templateId": "hotSearchCsv",
    "fields": [
        {"field": "source", "sourceColumn": "source"},
        {"field": "chart", "sourceColumn": "chart"},
        {"field": "seriesId", "sourceColumn": "seriesId"},
        {"field": "title", "sourceColumn": "title"},
        {"field": "observedAt", "sourceColumn": "observedAt"},
        {"field": "rank", "sourceColumn": "rank"},
        {
            "field": "heatValue",
            "sourceColumn": "heatRaw",
            "conversion": {"sourceUnit": "万", "unitLabels": ["热度"], "multiplier": 10000, "heatUnit": "heat"},
        },
        {"field": "launchDate", "sourceColumn": "launchDate"},
        {"field": "episodeCount", "sourceColumn": "episodeCount"},
        {"field": "kind", "sourceColumn": "kind"},
        {"field": "tags", "sourceColumn": "tags"},
    ],
}


def _snapshot(**overrides: object):
    payload: dict[str, object] = {
        "source": "csvImport",
        "chart": "hotSearch",
        "seriesId": "og-1024",
        "title": "灯河",
        "observedAt": "2026-12-17T10:00:00+08:00",
        "rank": 3,
        "heatValue": 56740000,
        "heatUnit": "heat",
    }
    payload.update(overrides)
    return payload


def test_ticket_sample_end_to_end_fields_and_types() -> None:
    rows = [dict(SAMPLE_INPUT)]
    record = apply_mapping(rows, SAMPLE_TEMPLATE)[0]
    snapshot = validate_snapshot(record)

    assert snapshot["schemaVersion"] == SAMPLE_EXPECTED["schemaVersion"]
    assert type(snapshot["schemaVersion"]) is int
    assert snapshot["heatValue"] == SAMPLE_EXPECTED["heatValue"]
    assert type(snapshot["heatValue"]) is int
    assert snapshot["heatUnit"] == SAMPLE_EXPECTED["heatUnit"]
    assert type(snapshot["heatUnit"]) is str
    assert snapshot["firstSeenAt"] == SAMPLE_EXPECTED["firstSeenAt"]
    assert type(snapshot["firstSeenAt"]) is str
    assert snapshot["lastSeenAt"] == SAMPLE_EXPECTED["lastSeenAt"]
    assert type(snapshot["lastSeenAt"]) is str
    assert snapshot["daysSinceLaunch"] == SAMPLE_EXPECTED["daysSinceLaunch"]
    assert type(snapshot["daysSinceLaunch"]) is int

    trajectory = build_trajectory([snapshot])
    point = trajectory["points"][0]
    expected_point = SAMPLE_EXPECTED["trajectoryPoint"]
    assert point == expected_point
    assert type(point["daysSinceLaunch"]) is int
    assert type(point["rank"]) is int
    assert type(point["heatValue"]) is int
    assert type(point["heatUnit"]) is str

    first_import = append_snapshot([], snapshot)
    assert first_import[1] is True
    second_import = append_snapshot(first_import[0], snapshot)
    assert second_import[1] is SAMPLE_EXPECTED["duplicateImportChanged"]
    assert second_import[0] == first_import[0]


def test_ticket_sample_snapshot_shape_uses_issue_key_names() -> None:
    record = apply_mapping([dict(SAMPLE_INPUT)], SAMPLE_TEMPLATE)[0]
    snapshot = validate_snapshot(record)
    assert set(snapshot) == {
        "schemaVersion",
        "source",
        "chart",
        "seriesId",
        "title",
        "observedAt",
        "rank",
        "heatValue",
        "heatUnit",
        "labelVersion",
        "firstSeenAt",
        "lastSeenAt",
        "episodeCount",
        "kind",
        "daysSinceLaunch",
        "tags",
    }
    assert snapshot == {
        "schemaVersion": 1,
        "source": "csvImport",
        "chart": "hotSearch",
        "seriesId": "og-1024",
        "title": "灯河",
        "observedAt": "2026-12-17T10:00:00+08:00",
        "rank": 3,
        "heatValue": 56740000,
        "heatUnit": "heat",
        "labelVersion": None,
        "firstSeenAt": "2026-12-17T10:00:00+08:00",
        "lastSeenAt": "2026-12-17T10:00:00+08:00",
        "episodeCount": 24,
        "kind": "真人剧",
        "daysSinceLaunch": 9,
        "tags": ["新剧", "爆剧"],
    }


def test_missing_optional_fields_become_null_or_unknown_without_zero_fill() -> None:
    payload = {
        "source": "sdkQuery",
        "chart": "shortRank",
        "seriesId": "og-7",
        "title": "雾港",
        "observedAt": "2026-12-17T10:00:00+08:00",
    }
    snapshot = validate_snapshot(payload)
    assert snapshot["rank"] is None
    assert snapshot["heatValue"] is None
    assert snapshot["heatUnit"] == "unknown"
    assert snapshot["episodeCount"] is None
    assert snapshot["kind"] == "unknown"
    assert snapshot["labelVersion"] is None
    assert snapshot["tags"] is None
    assert snapshot["daysSinceLaunch"] is None
    assert 0 not in (snapshot["rank"], snapshot["episodeCount"], snapshot["labelVersion"])


@pytest.mark.parametrize("missing", ["source", "chart", "seriesId", "title", "observedAt"])
def test_missing_required_field_is_rejected_without_guessing(missing: str) -> None:
    payload = _snapshot()
    del payload[missing]
    with pytest.raises(SnapshotError) as caught:
        validate_snapshot(payload)
    assert caught.value.field_path == missing


def test_validate_reports_series_id_as_object_id() -> None:
    with pytest.raises(SnapshotError) as caught:
        validate_snapshot(_snapshot(heatValue=None))
    assert caught.value.object_id == "og-1024"
    assert caught.value.field_path == "heatValue"


def test_validate_snapshot_keeps_input_untouched_and_is_repeatable() -> None:
    payload = _snapshot(tags=["新剧"])
    untouched = copy.deepcopy(payload)
    first = validate_snapshot(payload)
    second = validate_snapshot(payload)
    assert payload == untouched
    assert first == second
    assert first is not second


def test_heat_unit_and_value_are_validated_in_pairs() -> None:
    with pytest.raises(SnapshotError) as declared_without_value:
        validate_snapshot(_snapshot(heatValue=None))
    assert declared_without_value.value.field_path == "heatValue"
    with pytest.raises(SnapshotError) as value_without_unit:
        validate_snapshot(_snapshot(heatUnit=None))
    assert value_without_unit.value.field_path == "heatUnit"
    with pytest.raises(SnapshotError) as unknown_with_value:
        validate_snapshot(_snapshot(heatUnit="unknown"))
    assert unknown_with_value.value.field_path == "heatUnit"


def test_heat_unit_must_be_a_declared_enum() -> None:
    with pytest.raises(SnapshotError) as caught:
        validate_snapshot(_snapshot(heatUnit="hot"))
    assert caught.value.field_path == "heatUnit"
    assert caught.value.object_id == "og-1024"


def test_chart_and_heat_unit_calibers_never_mix() -> None:
    with pytest.raises(SnapshotError) as caught:
        validate_snapshot(_snapshot(chart="hotSearch", heatUnit="score"))
    assert caught.value.field_path == "heatUnit"
    score_snapshot = validate_snapshot(_snapshot(chart="shortRank", heatUnit="score", heatValue=9920000))
    assert score_snapshot["heatUnit"] == "score"


def test_three_calibers_are_stored_separately_with_distinct_hashes() -> None:
    heat_snapshot = validate_snapshot(_snapshot())
    score_snapshot = validate_snapshot(_snapshot(chart="shortRank", heatUnit="score", heatValue=56740000))
    reservation_snapshot = validate_snapshot(_snapshot(chart="reservation", heatUnit="reservation", heatValue=56740000))
    digests = {snapshot_hash(item) for item in (heat_snapshot, score_snapshot, reservation_snapshot)}
    assert len(digests) == 3
    ledger, _ = append_snapshot([], heat_snapshot)
    ledger, _ = append_snapshot(ledger, score_snapshot)
    ledger, changed = append_snapshot(ledger, reservation_snapshot)
    assert changed is True
    assert len(ledger) == 3


def test_non_finite_numbers_are_rejected() -> None:
    for bad in (math.nan, math.inf, -math.inf):
        with pytest.raises(SnapshotError) as caught:
            validate_snapshot(_snapshot(heatValue=bad))
        assert caught.value.field_path == "heatValue"
    with pytest.raises(SnapshotError) as hash_error:
        snapshot_hash({"heatValue": math.nan})
    assert "有限数值" in str(hash_error.value)


def test_snapshot_hash_ignores_key_order_but_not_content() -> None:
    snapshot = validate_snapshot(_snapshot())
    shuffled = dict(reversed(list(snapshot.items())))
    assert snapshot_hash(shuffled) == snapshot_hash(snapshot)
    retitled = dict(snapshot)
    retitled["title"] = "灯河外传"
    assert snapshot_hash(retitled) != snapshot_hash(snapshot)
    assert snapshot_hash(snapshot) == snapshot_hash(validate_snapshot(_snapshot()))


def test_duplicate_import_is_idempotent_and_append_only() -> None:
    snapshot = validate_snapshot(_snapshot())
    ledger, first_changed = append_snapshot([], snapshot)
    snapshot_before = copy.deepcopy(snapshot)
    ledger_after, second_changed = append_snapshot(ledger, snapshot)
    assert first_changed is True
    assert second_changed is False
    assert ledger_after == ledger
    assert snapshot == snapshot_before
    assert len(ledger_after) == 1


def test_caliber_change_never_rewrites_history() -> None:
    heat_snapshot = validate_snapshot(_snapshot())
    ledger, _ = append_snapshot([], heat_snapshot)
    history = copy.deepcopy(ledger)
    heat_hash = snapshot_hash(heat_snapshot)
    score_snapshot = validate_snapshot(_snapshot(chart="shortRank", heatUnit="score", heatValue=56740000))
    ledger, changed = append_snapshot(ledger, score_snapshot)
    assert changed is True
    assert ledger[:1] == history
    assert snapshot_hash(ledger[0]) == heat_hash


def test_same_title_different_series_never_merge() -> None:
    first = validate_snapshot(_snapshot())
    second = validate_snapshot(_snapshot(seriesId="og-2048"))
    assert first["title"] == second["title"]
    ledger, _ = append_snapshot([], first)
    ledger, changed = append_snapshot(ledger, second)
    assert changed is True
    assert len(ledger) == 2
    with pytest.raises(SnapshotError) as caught:
        build_trajectory([first, second])
    assert caught.value.field_path == "points[].seriesId"
    assert caught.value.object_id in {"og-1024", "og-2048"}


def test_derive_series_id_is_independent_per_batch_row() -> None:
    first = derive_series_id("batch-42", 1)
    second = derive_series_id("batch-42", 2)
    assert first != second
    assert first == "batch-42:row1"
    with pytest.raises(SnapshotError) as batch_error:
        derive_series_id("", 1)
    assert batch_error.value.field_path == "batchId"
    with pytest.raises(SnapshotError) as row_error:
        derive_series_id("batch-42", 0)
    assert row_error.value.field_path == "rowNumber"


def test_days_since_launch_is_derived_only_with_launch_date() -> None:
    with_launch = validate_snapshot(_snapshot(launchDate="2026-12-08"))
    assert with_launch["daysSinceLaunch"] == 9
    assert validate_snapshot(_snapshot())["daysSinceLaunch"] is None
    pre_launch = validate_snapshot(_snapshot(chart="reservation", heatUnit="reservation", launchDate="2026-12-20"))
    assert pre_launch["daysSinceLaunch"] == -3
    with pytest.raises(SnapshotError) as conflicting:
        validate_snapshot(_snapshot(launchDate="2026-12-08", daysSinceLaunch=10))
    assert conflicting.value.field_path == "daysSinceLaunch"
    with pytest.raises(SnapshotError) as malformed:
        validate_snapshot(_snapshot(launchDate="2026/12/08"))
    assert malformed.value.field_path == "launchDate"


def test_first_seen_and_last_seen_derive_from_observed_at() -> None:
    snapshot = validate_snapshot(_snapshot())
    assert snapshot["firstSeenAt"] == snapshot["observedAt"]
    assert snapshot["lastSeenAt"] == snapshot["observedAt"]
    with pytest.raises(SnapshotError) as caught:
        validate_snapshot(_snapshot(firstSeenAt="2026-12-18T10:00:00+08:00"))
    assert caught.value.field_path == "lastSeenAt"
    with pytest.raises(SnapshotError) as naive:
        validate_snapshot(_snapshot(firstSeenAt="2026-12-18T10:00:00"))
    assert naive.value.field_path == "firstSeenAt"


def test_observed_at_requires_explicit_timezone() -> None:
    with pytest.raises(SnapshotError) as naive:
        validate_snapshot(_snapshot(observedAt="2026-12-17T10:00:00"))
    assert naive.value.field_path == "observedAt"
    with pytest.raises(SnapshotError) as garbage:
        validate_snapshot(_snapshot(observedAt="昨天"))
    assert garbage.value.field_path == "observedAt"


def test_unknown_fields_are_rejected() -> None:
    with pytest.raises(SnapshotError) as caught:
        validate_snapshot(_snapshot(heatRaw="5674万热度"))
    assert caught.value.field_path == "heatRaw"


def test_schema_version_must_be_one() -> None:
    with pytest.raises(SnapshotError) as caught:
        validate_snapshot(_snapshot(schemaVersion=2))
    assert caught.value.field_path == "schemaVersion"


def test_integer_fields_reject_silent_coercion() -> None:
    with pytest.raises(SnapshotError) as rank_error:
        validate_snapshot(_snapshot(rank="3"))
    assert rank_error.value.field_path == "rank"
    with pytest.raises(SnapshotError) as zero_rank:
        validate_snapshot(_snapshot(rank=0))
    assert zero_rank.value.field_path == "rank"
    with pytest.raises(SnapshotError) as bool_count:
        validate_snapshot(_snapshot(episodeCount=True))
    assert bool_count.value.field_path == "episodeCount"
    zero_episodes = validate_snapshot(_snapshot(episodeCount=0))
    assert zero_episodes["episodeCount"] == 0


def test_trajectory_sorts_by_age_without_filling_gaps() -> None:
    later = {"daysSinceLaunch": 11, "rank": 1, "heatValue": 90000000, "heatUnit": "heat"}
    earlier = {"daysSinceLaunch": 9, "rank": 3, "heatValue": 56740000, "heatUnit": "heat"}
    trajectory = build_trajectory([later, earlier])
    assert [point["daysSinceLaunch"] for point in trajectory["points"]] == [9, 11]
    assert trajectory["points"] == [
        {"daysSinceLaunch": 9, "rank": 3, "heatValue": 56740000, "heatUnit": "heat"},
        {"daysSinceLaunch": 11, "rank": 1, "heatValue": 90000000, "heatUnit": "heat"},
    ]
    assert trajectory["heatUnit"] == "heat"


def test_trajectory_keeps_unaligned_points_out_of_age_comparison() -> None:
    aligned = {"daysSinceLaunch": 9, "rank": 3, "heatValue": 56740000, "heatUnit": "heat"}
    unaligned = {"daysSinceLaunch": None, "rank": 5, "heatValue": None, "heatUnit": "unknown"}
    trajectory = build_trajectory([unaligned, aligned])
    assert trajectory["points"] == [{"daysSinceLaunch": 9, "rank": 3, "heatValue": 56740000, "heatUnit": "heat"}]
    assert trajectory["unalignedPoints"] == [
        {"daysSinceLaunch": None, "rank": 5, "heatValue": None, "heatUnit": "unknown"}
    ]
    assert trajectory["heatUnit"] == "heat"


def test_trajectory_returns_new_objects_and_is_repeatable() -> None:
    points = [
        {"daysSinceLaunch": 9, "rank": 3, "heatValue": 56740000, "heatUnit": "heat", "seriesId": "og-1024"},
        {"daysSinceLaunch": None, "rank": 5, "heatValue": None, "heatUnit": "unknown", "seriesId": "og-1024"},
    ]
    untouched = copy.deepcopy(points)
    first = build_trajectory(points)
    second = build_trajectory(reversed(points))
    assert points == untouched
    assert first == second
    first["points"][0]["rank"] = 99
    assert points[0]["rank"] == 3


def test_trajectory_refuses_mixed_calibers() -> None:
    heat_point = {"daysSinceLaunch": 9, "rank": 3, "heatValue": 56740000, "heatUnit": "heat"}
    score_point = {"daysSinceLaunch": 10, "rank": 1, "heatValue": 9920000, "heatUnit": "score"}
    with pytest.raises(SnapshotError) as caught:
        build_trajectory([heat_point, score_point])
    assert caught.value.field_path == "points[].heatUnit"
    assert build_trajectory([heat_point, {"daysSinceLaunch": 10, "rank": 2}])["heatUnit"] == "heat"


def test_trajectory_accepts_full_snapshots_and_ignores_unrelated_fields() -> None:
    snapshot = validate_snapshot(_snapshot(launchDate="2026-12-08"))
    trajectory = build_trajectory([snapshot])
    assert trajectory["seriesId"] == "og-1024"
    assert trajectory["points"] == [SAMPLE_EXPECTED["trajectoryPoint"]]
    assert build_trajectory([]) == {
        "schemaVersion": 1,
        "seriesId": None,
        "heatUnit": "unknown",
        "points": [],
        "unalignedPoints": [],
    }
