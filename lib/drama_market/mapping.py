"""字段映射模板（MKT-001）：源列名到字段的映射与显式单位换算。

模板（``schemaVersion: 1``）用 ``fields`` 声明源列名到快照字段的映射；数值列可以带 ``conversion``，
声明 ``sourceUnit``、``multiplier`` 与写入 ``heatUnit`` 的目标口径，例如热度列 "5674万热度" 按
``multiplier: 10000`` 换算为 ``heatValue: 56740000``、``heatUnit: "heat"``。

换算只按声明生效：模板缺列、``heatValue`` 未声明 ``conversion``、单元格出现未声明的单位或标签时一律
拒绝换算，禁止猜测单位；空单元格记 ``heatValue: null`` 与 ``heatUnit: "unknown"``（缺失不填零）。
未声明 ``conversion`` 的列原值透传，类型与格式解析由来源适配器负责。
"""

import copy
import math
import re
from collections.abc import Mapping, Sequence
from typing import NotRequired, TypedDict

from lib.drama_market import DramaMarketError
from lib.drama_market.snapshot import HEAT_UNITS, SCHEMA_VERSION, UNKNOWN_HEAT_UNIT

#: 允许映射的快照字段；``heatUnit`` 只由 ``conversion`` 写入，不接受列映射。
TARGET_FIELDS = (
    "source",
    "chart",
    "seriesId",
    "title",
    "observedAt",
    "rank",
    "heatValue",
    "launchDate",
    "episodeCount",
    "kind",
    "tags",
    "labelVersion",
    "firstSeenAt",
    "lastSeenAt",
    "daysSinceLaunch",
)

_TEMPLATE_KEYS = frozenset({"schemaVersion", "templateId", "fields"})
_FIELD_KEYS = frozenset({"field", "sourceColumn", "conversion"})
_CONVERSION_KEYS = frozenset({"sourceUnit", "unitLabels", "multiplier", "heatUnit"})
_NUMBER_RE = re.compile(r"(\d+(?:\.\d+)?)(.*)", re.DOTALL)


class MappingError(DramaMarketError):
    """映射模板编译或行转换的领域错误。"""


class ConversionSpec(TypedDict):
    """单位换算声明：源单位、倍率与写入 ``heatUnit`` 的目标口径。"""

    sourceUnit: str
    unitLabels: NotRequired[list[str]]
    multiplier: int | float
    heatUnit: str


class MappingField(TypedDict):
    """一条列映射：源列名到字段，``conversion`` 仅 ``heatValue`` 可声明。"""

    field: str
    sourceColumn: str
    conversion: NotRequired[ConversionSpec]


class CompiledMapping(TypedDict):
    """编译后的模板：结构与声明已校验，可直接套用于多行导入。"""

    schemaVersion: int
    templateId: str
    fields: list[MappingField]


def _compile_conversion(raw: object, *, object_id: str | int | None, path: str) -> ConversionSpec:
    if not isinstance(raw, Mapping):
        raise MappingError("conversion 必须是对象", object_id=object_id, field_path=path)
    for key in raw:
        if key not in _CONVERSION_KEYS:
            raise MappingError("未知字段拒绝静默放行", object_id=object_id, field_path=f"{path}.{key}")
    source_unit_raw = raw.get("sourceUnit")
    if not isinstance(source_unit_raw, str) or not source_unit_raw.strip():
        raise MappingError(
            "单位未声明时拒绝换算：conversion 必须声明 sourceUnit", object_id=object_id, field_path=f"{path}.sourceUnit"
        )
    multiplier_raw = raw.get("multiplier")
    if isinstance(multiplier_raw, bool) or not isinstance(multiplier_raw, int | float):
        raise MappingError(
            "单位未声明时拒绝换算：conversion 必须声明数值 multiplier",
            object_id=object_id,
            field_path=f"{path}.multiplier",
        )
    if not math.isfinite(float(multiplier_raw)) or multiplier_raw <= 0:
        raise MappingError("multiplier 必须是大于 0 的有限数值", object_id=object_id, field_path=f"{path}.multiplier")
    heat_unit_raw = raw.get("heatUnit")
    if not isinstance(heat_unit_raw, str) or heat_unit_raw not in HEAT_UNITS:
        raise MappingError(
            f"heatUnit 只允许 {'、'.join(HEAT_UNITS)}（单位未声明时拒绝换算）",
            object_id=object_id,
            field_path=f"{path}.heatUnit",
        )
    unit_labels_raw = raw.get("unitLabels")
    unit_labels: list[str] = []
    if unit_labels_raw is not None:
        if not isinstance(unit_labels_raw, list):
            raise MappingError("unitLabels 必须是字符串数组", object_id=object_id, field_path=f"{path}.unitLabels")
        for index, label in enumerate(unit_labels_raw):
            if not isinstance(label, str) or not label.strip() or label in unit_labels:
                raise MappingError(
                    "unitLabels 必须是非空且不重复的字符串",
                    object_id=object_id,
                    field_path=f"{path}.unitLabels[{index}]",
                )
            unit_labels.append(label)
    conversion = ConversionSpec(sourceUnit=source_unit_raw, multiplier=multiplier_raw, heatUnit=heat_unit_raw)
    if unit_labels:
        conversion["unitLabels"] = unit_labels
    return conversion


def compile_mapping(template: object) -> CompiledMapping:
    """校验并编译映射模板，返回规范化副本；输入不被修改，重复编译结果一致。

    ``heatValue`` 必须声明 ``conversion``（单位未声明时拒绝换算），其余字段不允许声明换算。
    """
    if not isinstance(template, Mapping):
        raise MappingError("模板必须是对象", field_path="")
    raw_template_id = template.get("templateId")
    template_id = raw_template_id if isinstance(raw_template_id, str) and raw_template_id.strip() else None
    for key in template:
        if key not in _TEMPLATE_KEYS:
            raise MappingError("未知字段拒绝静默放行", object_id=template_id, field_path=str(key))
    schema_version = template.get("schemaVersion")
    if isinstance(schema_version, bool) or not isinstance(schema_version, int) or schema_version != SCHEMA_VERSION:
        raise MappingError("schemaVersion 只允许 1", object_id=template_id, field_path="schemaVersion")
    if template_id is None:
        raise MappingError("templateId 必须是非空字符串", field_path="templateId")
    raw_fields = template.get("fields")
    if not isinstance(raw_fields, list) or not raw_fields:
        raise MappingError("fields 必须是非空列表", object_id=template_id, field_path="fields")
    compiled_fields: list[MappingField] = []
    seen_fields: set[str] = set()
    seen_columns: set[str] = set()
    for index, raw_field in enumerate(raw_fields):
        path = f"fields[{index}]"
        if not isinstance(raw_field, Mapping):
            raise MappingError("字段声明必须是对象", object_id=template_id, field_path=path)
        for key in raw_field:
            if key not in _FIELD_KEYS:
                raise MappingError("未知字段拒绝静默放行", object_id=template_id, field_path=f"{path}.{key}")
        field_raw = raw_field.get("field")
        if not isinstance(field_raw, str) or not field_raw.strip() or field_raw not in TARGET_FIELDS:
            raise MappingError(
                f"field 必须是快照字段之一：{'、'.join(TARGET_FIELDS)}",
                object_id=template_id,
                field_path=f"{path}.field",
            )
        column_raw = raw_field.get("sourceColumn")
        if not isinstance(column_raw, str) or not column_raw.strip():
            raise MappingError(
                "sourceColumn 必须是非空字符串", object_id=template_id, field_path=f"{path}.sourceColumn"
            )
        if field_raw in seen_fields:
            raise MappingError("field 重复声明", object_id=template_id, field_path=f"{path}.field")
        if column_raw in seen_columns:
            raise MappingError("sourceColumn 重复声明", object_id=template_id, field_path=f"{path}.sourceColumn")
        seen_fields.add(field_raw)
        seen_columns.add(column_raw)
        raw_conversion = raw_field.get("conversion")
        if raw_conversion is None:
            if field_raw == "heatValue":
                raise MappingError(
                    "单位未声明时拒绝换算：heatValue 必须声明 conversion",
                    object_id=template_id,
                    field_path=f"{path}.conversion",
                )
            compiled_fields.append(MappingField(field=field_raw, sourceColumn=column_raw))
            continue
        if field_raw != "heatValue":
            raise MappingError(
                "单位换算只写 heatUnit，仅 heatValue 允许声明 conversion",
                object_id=template_id,
                field_path=f"{path}.conversion",
            )
        conversion = _compile_conversion(raw_conversion, object_id=template_id, path=f"{path}.conversion")
        compiled_fields.append(MappingField(field=field_raw, sourceColumn=column_raw, conversion=conversion))
    return CompiledMapping(schemaVersion=SCHEMA_VERSION, templateId=template_id, fields=compiled_fields)


def _scaled(
    number: int | float, multiplier: int | float, *, object_id: str | int | None, field_path: str
) -> int | float:
    value = number * multiplier
    if isinstance(value, float) and not math.isfinite(value):
        raise MappingError("换算结果必须是有限数值", object_id=object_id, field_path=field_path)
    return value


def _convert_cell(
    cell: object, conversion: ConversionSpec, *, object_id: str | int | None, field_path: str
) -> tuple[int | float | None, str]:
    """按声明换算数值单元格；单位或标签未声明时拒绝换算，空单元格记 null 与 unknown。"""
    if cell is None or (isinstance(cell, str) and not cell.strip()):
        return None, UNKNOWN_HEAT_UNIT
    multiplier = conversion["multiplier"]
    if isinstance(cell, bool):
        raise MappingError("数值单元格不接受布尔值", object_id=object_id, field_path=field_path)
    if isinstance(cell, int | float):
        return _scaled(cell, multiplier, object_id=object_id, field_path=field_path), conversion["heatUnit"]
    if isinstance(cell, str):
        match = _NUMBER_RE.fullmatch(cell.strip())
        if match is None:
            raise MappingError("数值单元格无法解析", object_id=object_id, field_path=field_path)
        number_text, rest = match.group(1), match.group(2).strip()
        number = float(number_text) if "." in number_text else int(number_text)
        if rest:
            source_unit = conversion["sourceUnit"]
            if not rest.startswith(source_unit):
                raise MappingError("单位未声明时拒绝换算", object_id=object_id, field_path=field_path)
            label = rest[len(source_unit) :].strip()
            labels = conversion.get("unitLabels") or []
            if label and label not in labels:
                raise MappingError("单位未声明时拒绝换算", object_id=object_id, field_path=field_path)
        return _scaled(number, multiplier, object_id=object_id, field_path=field_path), conversion["heatUnit"]
    raise MappingError("数值单元格必须是数字或字符串", object_id=object_id, field_path=field_path)


def apply_mapping(rows: Sequence[object], template: object) -> list[dict[str, object]]:
    """把模板套用到导入行，返回映射后的新记录列表；行与模板均不被修改。

    行缺少模板声明的源列时拒绝（模板缺列时拒绝换算）；``heatValue`` 与 ``heatUnit``
    成对写入，相同输入重复套用结果一致。
    """
    compiled = compile_mapping(template)
    records: list[dict[str, object]] = []
    for index, row in enumerate(rows):
        path = f"rows[{index}]"
        if not isinstance(row, Mapping):
            raise MappingError("导入行必须是对象", object_id=index, field_path=path)
        object_id: str | int | None = index
        for entry in compiled["fields"]:
            if entry["field"] == "seriesId":
                candidate = row.get(entry["sourceColumn"])
                if isinstance(candidate, str) and candidate.strip():
                    object_id = candidate
                break
        record: dict[str, object] = {}
        for entry in compiled["fields"]:
            column = entry["sourceColumn"]
            if column not in row:
                raise MappingError("模板缺列时拒绝换算", object_id=object_id, field_path=f"{path}.{column}")
            cell = row[column]
            conversion = entry.get("conversion")
            if conversion is None:
                record[entry["field"]] = copy.deepcopy(cell)
            else:
                heat_value, heat_unit = _convert_cell(
                    cell, conversion, object_id=object_id, field_path=f"{path}.{column}"
                )
                record["heatValue"] = heat_value
                record["heatUnit"] = heat_unit
        records.append(record)
    return records
