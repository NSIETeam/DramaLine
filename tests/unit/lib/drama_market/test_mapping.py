"""MKT-001 字段映射模板：列名映射、显式单位换算与拒绝猜测的换算规则。"""

import copy
import math

import pytest

from lib.drama_market.mapping import TARGET_FIELDS, MappingError, apply_mapping, compile_mapping
from lib.drama_market.snapshot import SNAPSHOT_PAYLOAD_FIELDS, validate_snapshot

HEAT_TEMPLATE = {
    "schemaVersion": 1,
    "templateId": "hotSearchCsv",
    "fields": [
        {"field": "source", "sourceColumn": "来源"},
        {"field": "chart", "sourceColumn": "榜单"},
        {"field": "seriesId", "sourceColumn": "剧集ID"},
        {"field": "title", "sourceColumn": "剧名"},
        {"field": "observedAt", "sourceColumn": "采集时间"},
        {"field": "rank", "sourceColumn": "排名"},
        {
            "field": "heatValue",
            "sourceColumn": "热度",
            "conversion": {"sourceUnit": "万", "unitLabels": ["热度"], "multiplier": 10000, "heatUnit": "heat"},
        },
        {"field": "launchDate", "sourceColumn": "上线日期"},
        {"field": "episodeCount", "sourceColumn": "集数"},
        {"field": "kind", "sourceColumn": "类型"},
        {"field": "tags", "sourceColumn": "标签"},
    ],
}

SAMPLE_ROW = {
    "来源": "csvImport",
    "榜单": "hotSearch",
    "剧集ID": "og-1024",
    "剧名": "灯河",
    "采集时间": "2026-12-17T10:00:00+08:00",
    "排名": 3,
    "热度": "5674万热度",
    "上线日期": "2026-12-08",
    "集数": 24,
    "类型": "真人剧",
    "标签": ["新剧", "爆剧"],
}

HEAT_CONVERSION = {"sourceUnit": "万", "unitLabels": ["热度"], "multiplier": 10000, "heatUnit": "heat"}


def _heat_template(conversion: object = None, *, field: str = "heatValue", source_column: str = "热度"):
    entry: dict[str, object] = {"field": field, "sourceColumn": source_column}
    if conversion is not None:
        entry["conversion"] = conversion
    return {"schemaVersion": 1, "templateId": "hotSearchCsv", "fields": [entry]}


def test_ticket_sample_heat_column_converts_with_declared_multiplier() -> None:
    record = apply_mapping([dict(SAMPLE_ROW)], HEAT_TEMPLATE)[0]
    assert record["heatValue"] == 56740000
    assert record["heatUnit"] == "heat"
    assert type(record["heatValue"]) is int
    assert type(record["heatUnit"]) is str


def test_conversion_accepts_declared_unit_forms() -> None:
    for cell in ("5674万", "5674", 5674):
        record = apply_mapping([{"热度": cell}], _heat_template(HEAT_CONVERSION))[0]
        assert record["heatValue"] == 56740000
        assert record["heatUnit"] == "heat"
    scaled_float = apply_mapping([{"热度": "1.5万"}], _heat_template(HEAT_CONVERSION))[0]
    assert scaled_float["heatValue"] == 15000.0
    reservation = _heat_template(
        {"sourceUnit": "万", "unitLabels": ["预约"], "multiplier": 10000, "heatUnit": "reservation"}
    )
    record = apply_mapping([{"热度": "992万预约"}], reservation)[0]
    assert record["heatValue"] == 9920000
    assert record["heatUnit"] == "reservation"


def test_apply_mapping_maps_columns_and_passes_values_untouched() -> None:
    record = apply_mapping([dict(SAMPLE_ROW)], HEAT_TEMPLATE)[0]
    assert record["seriesId"] == "og-1024"
    assert record["title"] == "灯河"
    assert record["rank"] == 3
    assert record["kind"] == "真人剧"
    assert record["tags"] == ["新剧", "爆剧"]
    assert set(record) == {
        "source",
        "chart",
        "seriesId",
        "title",
        "observedAt",
        "rank",
        "heatValue",
        "heatUnit",
        "launchDate",
        "episodeCount",
        "kind",
        "tags",
    }


def test_mapped_fields_match_the_snapshot_schema_and_feed_validation() -> None:
    assert set(TARGET_FIELDS) | {"heatUnit"} == set(SNAPSHOT_PAYLOAD_FIELDS) - {"schemaVersion"}
    record = apply_mapping([dict(SAMPLE_ROW)], HEAT_TEMPLATE)[0]
    snapshot = validate_snapshot(record)
    assert snapshot["heatValue"] == 56740000
    assert snapshot["heatUnit"] == "heat"
    assert snapshot["daysSinceLaunch"] == 9


def test_compile_mapping_is_idempotent_deterministic_and_read_only() -> None:
    template = copy.deepcopy(HEAT_TEMPLATE)
    untouched = copy.deepcopy(template)
    compiled = compile_mapping(template)
    assert template == untouched
    assert compile_mapping(compiled) == compiled
    assert compiled == compile_mapping(template)
    assert compiled["schemaVersion"] == 1
    assert compiled["templateId"] == "hotSearchCsv"
    assert [entry["field"] for entry in compiled["fields"]] == [entry["field"] for entry in HEAT_TEMPLATE["fields"]]


def test_compile_rejects_missing_or_wrong_schema_version() -> None:
    base = {"templateId": "t", "fields": [{"field": "title", "sourceColumn": "剧名"}]}
    with pytest.raises(MappingError) as missing:
        compile_mapping(base)
    assert missing.value.field_path == "schemaVersion"
    for wrong in (2, True, "1"):
        with pytest.raises(MappingError) as caught:
            compile_mapping({**base, "schemaVersion": wrong})
        assert caught.value.field_path == "schemaVersion"


def test_compile_rejects_unknown_keys_and_bad_shapes() -> None:
    with pytest.raises(MappingError) as unknown_top:
        compile_mapping({"schemaVersion": 1, "templateId": "t", "fields": [], "extra": 1})
    assert unknown_top.value.field_path == "extra"
    with pytest.raises(MappingError) as empty_fields:
        compile_mapping({"schemaVersion": 1, "templateId": "t", "fields": []})
    assert empty_fields.value.field_path == "fields"
    with pytest.raises(MappingError) as missing_template_id:
        compile_mapping({"schemaVersion": 1, "fields": [{"field": "title", "sourceColumn": "剧名"}]})
    assert missing_template_id.value.field_path == "templateId"
    with pytest.raises(MappingError) as unknown_entry_key:
        compile_mapping(
            {"schemaVersion": 1, "templateId": "t", "fields": [{"field": "title", "sourceColumn": "剧名", "extra": 1}]}
        )
    assert unknown_entry_key.value.field_path == "fields[0].extra"
    with pytest.raises(MappingError) as heat_unit_target:
        compile_mapping(
            {"schemaVersion": 1, "templateId": "t", "fields": [{"field": "heatUnit", "sourceColumn": "口径"}]}
        )
    assert heat_unit_target.value.field_path == "fields[0].field"
    with pytest.raises(MappingError) as empty_column:
        compile_mapping({"schemaVersion": 1, "templateId": "t", "fields": [{"field": "title", "sourceColumn": " "}]})
    assert empty_column.value.field_path == "fields[0].sourceColumn"
    with pytest.raises(MappingError) as duplicate_field:
        compile_mapping(
            {
                "schemaVersion": 1,
                "templateId": "t",
                "fields": [
                    {"field": "title", "sourceColumn": "剧名"},
                    {"field": "title", "sourceColumn": "名称"},
                ],
            }
        )
    assert duplicate_field.value.field_path == "fields[1].field"
    with pytest.raises(MappingError) as duplicate_column:
        compile_mapping(
            {
                "schemaVersion": 1,
                "templateId": "t",
                "fields": [
                    {"field": "title", "sourceColumn": "剧名"},
                    {"field": "kind", "sourceColumn": "剧名"},
                ],
            }
        )
    assert duplicate_column.value.field_path == "fields[1].sourceColumn"


def test_heat_value_without_declared_conversion_is_refused() -> None:
    with pytest.raises(MappingError) as caught:
        compile_mapping(_heat_template())
    assert "拒绝换算" in str(caught.value)
    assert caught.value.field_path == "fields[0].conversion"
    assert caught.value.object_id == "hotSearchCsv"


def test_conversion_requires_complete_unit_declaration() -> None:
    with pytest.raises(MappingError) as no_unit:
        compile_mapping(_heat_template({"multiplier": 10000, "heatUnit": "heat"}))
    assert no_unit.value.field_path == "fields[0].conversion.sourceUnit"
    with pytest.raises(MappingError) as no_multiplier:
        compile_mapping(_heat_template({"sourceUnit": "万", "heatUnit": "heat"}))
    assert no_multiplier.value.field_path == "fields[0].conversion.multiplier"
    with pytest.raises(MappingError) as no_target:
        compile_mapping(_heat_template({"sourceUnit": "万", "multiplier": 10000}))
    assert no_target.value.field_path == "fields[0].conversion.heatUnit"
    for bad_multiplier in (0, -1, math.nan, math.inf, True, "10000"):
        with pytest.raises(MappingError) as caught:
            compile_mapping(_heat_template({"sourceUnit": "万", "multiplier": bad_multiplier, "heatUnit": "heat"}))
        assert caught.value.field_path == "fields[0].conversion.multiplier"
    with pytest.raises(MappingError) as bad_target:
        compile_mapping(_heat_template({"sourceUnit": "万", "multiplier": 10000, "heatUnit": "hot"}))
    assert bad_target.value.field_path == "fields[0].conversion.heatUnit"
    with pytest.raises(MappingError) as labels_shape:
        compile_mapping(
            _heat_template({"sourceUnit": "万", "unitLabels": "热度", "multiplier": 10000, "heatUnit": "heat"})
        )
    assert labels_shape.value.field_path == "fields[0].conversion.unitLabels"
    with pytest.raises(MappingError) as duplicate_labels:
        compile_mapping(
            _heat_template(
                {"sourceUnit": "万", "unitLabels": ["热度", "热度"], "multiplier": 10000, "heatUnit": "heat"}
            )
        )
    assert duplicate_labels.value.field_path == "fields[0].conversion.unitLabels[1]"
    with pytest.raises(MappingError) as stray_conversion:
        compile_mapping(_heat_template(HEAT_CONVERSION, field="rank"))
    assert stray_conversion.value.field_path == "fields[0].conversion"


def test_missing_source_column_is_refused() -> None:
    template = {
        "schemaVersion": 1,
        "templateId": "hotSearchCsv",
        "fields": [
            {"field": "seriesId", "sourceColumn": "剧集ID"},
            {"field": "heatValue", "sourceColumn": "热度", "conversion": HEAT_CONVERSION},
        ],
    }
    with pytest.raises(MappingError) as caught:
        apply_mapping([{"剧集ID": "og-1"}], template)
    assert caught.value.field_path == "rows[0].热度"
    assert caught.value.object_id == "og-1"


def test_undeclared_unit_or_label_is_refused() -> None:
    for cell in ("5674亿", "5674万推荐", "5674万千", "五千", True):
        with pytest.raises(MappingError) as caught:
            apply_mapping([{"热度": cell}], _heat_template(HEAT_CONVERSION))
        assert caught.value.field_path == "rows[0].热度"
        assert caught.value.object_id == 0


def test_empty_heat_cell_records_null_and_unknown() -> None:
    for empty in (None, "", "   "):
        record = apply_mapping([{"热度": empty}], _heat_template(HEAT_CONVERSION))[0]
        assert record["heatValue"] is None
        assert record["heatUnit"] == "unknown"


def test_apply_mapping_returns_new_objects_and_is_repeatable() -> None:
    rows = [dict(SAMPLE_ROW)]
    untouched = copy.deepcopy(rows)
    first = apply_mapping(rows, HEAT_TEMPLATE)
    second = apply_mapping(rows, HEAT_TEMPLATE)
    assert rows == untouched
    assert first == second
    assert first[0] is not second[0]
    tags = first[0]["tags"]
    assert isinstance(tags, list)
    tags.append("篡改只影响副本")
    assert rows[0]["标签"] == ["新剧", "爆剧"]


def test_template_without_heat_column_is_allowed() -> None:
    template = {
        "schemaVersion": 1,
        "templateId": "rankOnly",
        "fields": [{"field": "seriesId", "sourceColumn": "剧集ID"}, {"field": "rank", "sourceColumn": "排名"}],
    }
    assert compile_mapping(template)["templateId"] == "rankOnly"
    assert apply_mapping([{"剧集ID": "og-9", "排名": 7}], template)[0] == {"seriesId": "og-9", "rank": 7}


def test_apply_mapping_rejects_non_mapping_rows_and_empty_input() -> None:
    assert apply_mapping([], HEAT_TEMPLATE) == []
    with pytest.raises(MappingError) as row_error:
        apply_mapping(["不是对象"], HEAT_TEMPLATE)
    assert row_error.value.field_path == "rows[0]"
    with pytest.raises(MappingError) as template_error:
        compile_mapping(42)
    assert template_error.value.field_path == ""
