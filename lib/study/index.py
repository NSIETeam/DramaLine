"""STUDY-001 语料索引模型：条目校验、来源分级口径与按剧 / 题材 / 人物 / 场次检索。

条目承载剧 / 题材 / 人物 / 场次四类检索键（``subjectKind`` + ``subjectName``，枚举
``series`` / ``genre`` / ``character`` / ``scene``），来源分级 ``sourceGrade``、发布
日期 ``publishedOn``、覆盖集数 ``coveredEpisodes`` 与外部语料定位 ``sourcePath``。
全量语料不进仓：部署方配置外部语料目录，用 :func:`load_entries` 读取目录内的逐
文件脱敏条目；本模块全部是纯校验与纯检索，不做文件写入、UI、网络与计费。

来源分级必须体现真实来源口径（票内第 7 节）：

- ``structureNotes`` 成片拆解——结构笔记，**不等于完整台本**，``isFullScript`` 恒为 false；
- ``partialText`` 试读——只是部分正文；
- ``methodology`` 方法论；
- ``audienceSample`` 弹幕——观众反应采样。

来源分级缺失或越界时拒绝入库，错误携带条目 ID 与字段路径（票内第 8 节）。其余枚举
缺信息记 ``unknown``，可空引用用 ``null``，列表缺失不补零；发布日期缺失记 ``unknown``，
不补当天日期。ID 为稳定字符串，序号仅用于展示。
"""

import json
import re
from collections.abc import Mapping, Sequence
from datetime import date
from pathlib import Path
from typing import Any, Literal, TypeGuard

from lib.study import SCHEMA_VERSION, StudyError

UNKNOWN = "unknown"

SourceGrade = Literal["structureNotes", "partialText", "methodology", "audienceSample", "unknown"]
SOURCE_GRADES: tuple[SourceGrade, ...] = (
    "structureNotes",
    "partialText",
    "methodology",
    "audienceSample",
    "unknown",
)
STRUCTURE_NOTES: SourceGrade = "structureNotes"

SubjectKind = Literal["series", "genre", "character", "scene", "unknown"]
SUBJECT_KINDS: tuple[SubjectKind, ...] = ("series", "genre", "character", "scene", "unknown")

#: 剧 / 题材 / 人物 / 场次检索别名：``{"series": "《雾港》"}`` 等价于按该类主题名精确检索。
FACET_KINDS: tuple[SubjectKind, ...] = ("series", "genre", "character", "scene")

ENTRY_KEYS: tuple[str, ...] = (
    "entryId",
    "workType",
    "sourceGrade",
    "subjectKind",
    "subjectName",
    "publishedOn",
    "coveredEpisodes",
    "isFullScript",
    "sourcePath",
)

_ISO_DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")


class CorpusEntryError(StudyError):
    """语料条目校验失败：拒绝入库，携带条目 ID 与字段路径。"""


def _is_source_grade(value: object) -> TypeGuard[SourceGrade]:
    return isinstance(value, str) and value in SOURCE_GRADES


def _is_subject_kind(value: object) -> TypeGuard[SubjectKind]:
    return isinstance(value, str) and value in SUBJECT_KINDS


def _is_missing_string(value: object) -> bool:
    """缺失的字符串：未提供、null 或空白串（不猜内容，统一记 ``unknown`` / ``null``）。"""
    return value is None or (isinstance(value, str) and not value.strip())


def _is_iso_date(value: str) -> bool:
    if not _ISO_DATE_RE.fullmatch(value):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def parse_entry(payload: object) -> dict[str, Any]:
    """校验一条语料索引条目，返回新对象；坏数据抛 :class:`CorpusEntryError`。

    返回对象键名固定为 ``entryId``、``workType``、``sourceGrade``、``subjectKind``、
    ``subjectName``、``publishedOn``、``coveredEpisodes``、``isFullScript``、
    ``sourcePath`` 与 ``schemaVersion``；未识别字段原样保留。输入对象不被修改，
    相同输入重复解析结果稳定。
    """
    if not isinstance(payload, Mapping):
        raise CorpusEntryError("条目载荷不是对象", object_id=UNKNOWN, field_path="payload")

    raw_id = payload.get("entryId")
    if not isinstance(raw_id, str) or not raw_id.strip():
        raise CorpusEntryError("entryId 必须是非空字符串", object_id=UNKNOWN, field_path="entryId")
    entry_id = raw_id

    _reject_schema_version(payload, entry_id)

    work_type = payload.get("workType")
    if _is_missing_string(work_type):
        work_type = UNKNOWN
    elif not isinstance(work_type, str):
        raise CorpusEntryError("workType 必须是字符串", object_id=entry_id, field_path="workType")

    source_grade = payload.get("sourceGrade")
    if not _is_source_grade(source_grade):
        raise CorpusEntryError(
            f"sourceGrade 缺失或越界，必须取 {SOURCE_GRADES} 之一",
            object_id=entry_id,
            field_path="sourceGrade",
        )

    subject_kind = payload.get("subjectKind")
    if _is_missing_string(subject_kind):
        subject_kind = UNKNOWN
    elif not _is_subject_kind(subject_kind):
        raise CorpusEntryError(
            f"subjectKind 越界，必须取 {SUBJECT_KINDS} 之一",
            object_id=entry_id,
            field_path="subjectKind",
        )

    subject_name = payload.get("subjectName")
    if _is_missing_string(subject_name):
        subject_name = UNKNOWN
    elif not isinstance(subject_name, str):
        raise CorpusEntryError("subjectName 必须是字符串", object_id=entry_id, field_path="subjectName")

    published_on = payload.get("publishedOn")
    if _is_missing_string(published_on):
        published_on = UNKNOWN
    elif isinstance(published_on, str) and (published_on == UNKNOWN or _is_iso_date(published_on)):
        pass
    else:
        raise CorpusEntryError(
            f"publishedOn 必须是 YYYY-MM-DD 日期或 {UNKNOWN}",
            object_id=entry_id,
            field_path="publishedOn",
        )

    raw_episodes = payload.get("coveredEpisodes")
    covered_episodes: list[int] = []
    if raw_episodes is not None:
        if not isinstance(raw_episodes, list):
            raise CorpusEntryError("coveredEpisodes 必须是数组", object_id=entry_id, field_path="coveredEpisodes")
        for index, episode in enumerate(raw_episodes):
            if isinstance(episode, bool) or not isinstance(episode, int) or episode < 1:
                raise CorpusEntryError(
                    "coveredEpisodes 的集号必须是正整数",
                    object_id=entry_id,
                    field_path=f"coveredEpisodes[{index}]",
                )
            covered_episodes.append(episode)

    is_full_script = payload.get("isFullScript")
    if is_full_script is None:
        is_full_script = False
    elif not isinstance(is_full_script, bool):
        raise CorpusEntryError("isFullScript 必须是布尔值", object_id=entry_id, field_path="isFullScript")
    if source_grade == STRUCTURE_NOTES and is_full_script:
        raise CorpusEntryError(
            "成片拆解不等于完整台本：structureNotes 条目 isFullScript 恒为 false",
            object_id=entry_id,
            field_path="isFullScript",
        )

    source_path = payload.get("sourcePath")
    if _is_missing_string(source_path):
        source_path = None
    elif not isinstance(source_path, str):
        raise CorpusEntryError("sourcePath 必须是字符串", object_id=entry_id, field_path="sourcePath")

    entry: dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "entryId": entry_id,
        "workType": work_type,
        "sourceGrade": source_grade,
        "subjectKind": subject_kind,
        "subjectName": subject_name,
        "publishedOn": published_on,
        "coveredEpisodes": covered_episodes,
        "isFullScript": is_full_script,
        "sourcePath": source_path,
    }
    for key, value in payload.items():
        if key not in entry:
            entry[key] = value
    return entry


def _reject_schema_version(payload: Mapping[str, Any], entry_id: str) -> None:
    version = payload.get("schemaVersion")
    if version is not None and version != SCHEMA_VERSION:
        raise CorpusEntryError(
            f"schemaVersion 只支持 {SCHEMA_VERSION}",
            object_id=entry_id,
            field_path="schemaVersion",
        )


def query_entries(entries: Sequence[object], filters: object) -> list[Mapping[str, Any]]:
    """按剧 / 题材 / 人物 / 场次检索条目，返回命中的原条目列表（保持输入顺序）。

    ``filters`` 支持精确匹配键 ``subjectKind``、``subjectName``，以及四类主题别名
    ``series``、``genre``、``character``、``scene``（别名值为主题名，等价于同时约束
    对应的 ``subjectKind`` 与 ``subjectName``）。多个条件取交集；无命中返回空列表，
    不猜补条目。未知检索键或非法取值直接报错。
    """
    predicates = _query_predicates(filters)
    matched: list[Mapping[str, Any]] = []
    for index, entry in enumerate(entries):
        if not isinstance(entry, Mapping):
            raise CorpusEntryError("条目不是对象", object_id=UNKNOWN, field_path=f"entries[{index}]")
        if all(entry.get(field) == expected for field, expected in predicates):
            matched.append(entry)
    return matched


def _query_predicates(filters: object) -> list[tuple[str, str]]:
    if not isinstance(filters, Mapping):
        raise CorpusEntryError("检索条件不是对象", object_id="filters", field_path="filters")
    predicates: list[tuple[str, str]] = []
    for key, value in filters.items():
        if key == "subjectKind":
            if not _is_subject_kind(value):
                raise CorpusEntryError(
                    f"subjectKind 越界，必须取 {SUBJECT_KINDS} 之一",
                    object_id="filters",
                    field_path="filters.subjectKind",
                )
            predicates.append(("subjectKind", value))
        elif key == "subjectName":
            if not isinstance(value, str) or not value.strip():
                raise CorpusEntryError(
                    "subjectName 检索值必须是非空字符串",
                    object_id="filters",
                    field_path="filters.subjectName",
                )
            predicates.append(("subjectName", value))
        elif key in FACET_KINDS:
            if not isinstance(value, str) or not value.strip():
                raise CorpusEntryError(
                    f"{key} 检索值必须是非空字符串",
                    object_id="filters",
                    field_path=f"filters.{key}",
                )
            predicates.append(("subjectKind", key))
            predicates.append(("subjectName", value))
        else:
            raise CorpusEntryError(
                f"未知检索键 {key!r}，只支持 subjectKind、subjectName 与 {FACET_KINDS}",
                object_id="filters",
                field_path=f"filters.{key}",
            )
    return predicates


def load_entries(corpus_dir: str | Path) -> list[dict[str, Any]]:
    """从外部可配置语料目录读取索引条目：每个 ``*.json`` 文件一个条目对象。

    目录由部署方配置，仓内只放脱敏小样例；文件名排序保证相同目录重复读取结果
    稳定。条目 ID 重复、文件不是 JSON 对象或校验失败都会带上文件名 / 条目 ID 报错。
    """
    directory = Path(corpus_dir)
    if not directory.is_dir():
        raise CorpusEntryError("语料目录不存在", object_id=str(corpus_dir), field_path="corpusDir")
    entries: list[dict[str, Any]] = []
    seen: dict[str, str] = {}
    for path in sorted(directory.glob("*.json")):
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise CorpusEntryError(f"语料文件不可读：{error}", object_id=path.name, field_path=path.name) from error
        if not isinstance(raw, Mapping):
            raise CorpusEntryError("语料文件必须是条目对象", object_id=path.name, field_path="payload")
        entry = parse_entry(raw)
        entry_id = entry["entryId"]
        if entry_id in seen:
            raise CorpusEntryError(
                f"条目 ID 与 {seen[entry_id]} 重复",
                object_id=entry_id,
                field_path="entryId",
            )
        seen[entry_id] = path.name
        entries.append(entry)
    return entries
