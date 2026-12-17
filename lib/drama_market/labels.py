"""题材标签词表（MKT-001）：四类词表、labelVersion 版本化与人工确认。

条目固定携带 ``id、term、category、status、source、labelVersion`` 六个键；``category`` 只取题材
（genre）、人设（persona）、关系（relationship）、情绪（emotion）四类。AI 建议词（``source`` 为
``ai``）入册时状态为 ``pending``，只有 ``confirm_term`` 人工确认后才进入生效词表；确认把条目登记到
新的 ``labelVersion``，历史版本的读取结果不变（口径变更不改写历史）。快照入库时记录当时生效的
``labelVersion``，旧快照按旧版本读取。

``LabelLibrary`` 是可注入的内存词表；模块级 ``active_labels`` 与 ``confirm_term`` 操作默认词表，
存储持久化由上游采集任务负责，本模块不写文件、不联网。
"""

import copy
from collections.abc import Iterable, Mapping
from typing import TypedDict

from lib.drama_market import DramaMarketError

#: 四类词表：题材、人设、关系、情绪。
LABEL_CATEGORIES = ("genre", "persona", "relationship", "emotion")
_CATEGORY_ORDER = {category: index for index, category in enumerate(LABEL_CATEGORIES)}

CONFIRMED = "confirmed"
PENDING = "pending"
_TERM_SOURCES = ("human", "ai")
_ENTRY_KEYS = frozenset({"id", "term", "category", "status", "source", "labelVersion"})


class LabelEntry(TypedDict):
    """词表条目：status 为 ``pending`` 的 AI 建议词须人工确认后才进生效词表。"""

    id: str
    term: str
    category: str
    status: str
    source: str
    labelVersion: int


class LabelError(DramaMarketError):
    """词表版本、词条校验或人工确认的领域错误。"""


#: 出厂词表：人工来源（human）词条直接生效（confirmed），AI 建议（ai）词条为 pending。
SEED_TERMS: tuple[LabelEntry, ...] = (
    {
        "id": "term-0001",
        "term": "逆袭",
        "category": "genre",
        "status": "confirmed",
        "source": "human",
        "labelVersion": 1,
    },
    {
        "id": "term-0002",
        "term": "甜宠",
        "category": "genre",
        "status": "confirmed",
        "source": "human",
        "labelVersion": 1,
    },
    {
        "id": "term-0003",
        "term": "悬疑",
        "category": "genre",
        "status": "confirmed",
        "source": "human",
        "labelVersion": 1,
    },
    {
        "id": "term-0004",
        "term": "霸总",
        "category": "persona",
        "status": "confirmed",
        "source": "human",
        "labelVersion": 1,
    },
    {
        "id": "term-0005",
        "term": "女强",
        "category": "persona",
        "status": "confirmed",
        "source": "human",
        "labelVersion": 1,
    },
    {
        "id": "term-0006",
        "term": "契约婚姻",
        "category": "relationship",
        "status": "confirmed",
        "source": "human",
        "labelVersion": 1,
    },
    {
        "id": "term-0007",
        "term": "青梅竹马",
        "category": "relationship",
        "status": "confirmed",
        "source": "human",
        "labelVersion": 1,
    },
    {
        "id": "term-0008",
        "term": "虐恋",
        "category": "emotion",
        "status": "confirmed",
        "source": "human",
        "labelVersion": 1,
    },
    {
        "id": "term-0009",
        "term": "高甜",
        "category": "emotion",
        "status": "confirmed",
        "source": "human",
        "labelVersion": 1,
    },
    {
        "id": "term-0010",
        "term": "赘婿逆袭",
        "category": "genre",
        "status": "pending",
        "source": "ai",
        "labelVersion": 1,
    },
    {
        "id": "term-0011",
        "term": "马甲大佬",
        "category": "persona",
        "status": "pending",
        "source": "ai",
        "labelVersion": 1,
    },
    {
        "id": "term-0012",
        "term": "先婚后爱",
        "category": "relationship",
        "status": "pending",
        "source": "ai",
        "labelVersion": 1,
    },
)


def _checked_entry(entry: object, *, index: int) -> LabelEntry:
    if not isinstance(entry, Mapping):
        raise LabelError("词条必须是对象", object_id=index, field_path=f"entries[{index}]")
    unknown = set(entry.keys()) - _ENTRY_KEYS
    if unknown:
        raise LabelError(
            f"词条含未知字段：{', '.join(sorted(unknown))}", object_id=index, field_path=f"entries[{index}]"
        )
    missing = _ENTRY_KEYS - set(entry.keys())
    if missing:
        raise LabelError(f"词条缺字段：{', '.join(sorted(missing))}", object_id=index, field_path=f"entries[{index}]")
    term_id = entry["id"]
    object_id: str | int | None = term_id if isinstance(term_id, str) else index
    path = f"entries[{index}]"
    if not isinstance(term_id, str) or not term_id.strip():
        raise LabelError("id 必须是非空字符串", object_id=object_id, field_path=f"{path}.id")
    term = entry["term"]
    if not isinstance(term, str) or not term.strip():
        raise LabelError("term 必须是非空字符串", object_id=object_id, field_path=f"{path}.term")
    category = entry["category"]
    if not isinstance(category, str) or category not in _CATEGORY_ORDER:
        raise LabelError(
            f"category 只允许 {', '.join(LABEL_CATEGORIES)}", object_id=object_id, field_path=f"{path}.category"
        )
    status = entry["status"]
    if not isinstance(status, str) or status not in (CONFIRMED, PENDING):
        raise LabelError(f"status 只允许 {PENDING}、{CONFIRMED}", object_id=object_id, field_path=f"{path}.status")
    source = entry["source"]
    if not isinstance(source, str) or source not in _TERM_SOURCES:
        raise LabelError(f"source 只允许 {', '.join(_TERM_SOURCES)}", object_id=object_id, field_path=f"{path}.source")
    label_version = entry["labelVersion"]
    if isinstance(label_version, bool) or not isinstance(label_version, int) or label_version < 1:
        raise LabelError("labelVersion 必须是从 1 开始的整数", object_id=object_id, field_path=f"{path}.labelVersion")
    return LabelEntry(
        id=term_id,
        term=term,
        category=category,
        status=status,
        source=source,
        labelVersion=label_version,
    )


class LabelLibrary:
    """内存词表：版本化生效模型。``current_label_version`` 是当前生效版本号。"""

    def __init__(self, entries: Iterable[object] | None = None) -> None:
        seed = SEED_TERMS if entries is None else entries
        self._entries: list[LabelEntry] = [_checked_entry(entry, index=index) for index, entry in enumerate(seed)]
        seen: set[str] = set()
        for entry in self._entries:
            if entry["id"] in seen:
                raise LabelError("词条 id 重复", object_id=entry["id"], field_path="entries[].id")
            seen.add(entry["id"])
        self._current = max((entry["labelVersion"] for entry in self._entries), default=1)

    @property
    def current_label_version(self) -> int:
        """当前生效的 labelVersion；快照入库时记录该版本。"""
        return self._current

    def active_labels(self, labelVersion: object) -> list[LabelEntry]:
        """返回指定版本下生效（已人工确认）的词条副本，按类别与 id 稳定排序。"""
        if (
            isinstance(labelVersion, bool)
            or not isinstance(labelVersion, int)
            or not 1 <= labelVersion <= self._current
        ):
            raise LabelError(
                f"labelVersion 必须是 1..{self._current} 内已存在的版本号",
                object_id=labelVersion if isinstance(labelVersion, int) else None,
                field_path="labelVersion",
            )
        active = [
            copy.deepcopy(entry)
            for entry in self._entries
            if entry["status"] == CONFIRMED and entry["labelVersion"] <= labelVersion
        ]
        active.sort(key=lambda entry: (_CATEGORY_ORDER[entry["category"]], entry["id"]))
        return active

    def confirm_term(self, termId: object) -> LabelEntry:
        """人工确认一条词条：登记到新的生效版本，历史版本读取结果不变；重复确认零变化。"""
        if not isinstance(termId, str) or not termId.strip():
            raise LabelError("termId 必须是非空字符串", field_path="termId")
        for entry in self._entries:
            if entry["id"] != termId:
                continue
            if entry["status"] == CONFIRMED:
                return copy.deepcopy(entry)
            self._current += 1
            entry["status"] = CONFIRMED
            entry["labelVersion"] = self._current
            return copy.deepcopy(entry)
        raise LabelError("词条不存在，禁止猜测", object_id=termId, field_path="termId")


#: 默认词表；模块级 ``active_labels`` / ``confirm_term`` 操作它。
DEFAULT_LIBRARY = LabelLibrary()


def active_labels(labelVersion: object) -> list[LabelEntry]:
    """返回默认词表在指定 labelVersion 下生效的词条列表。"""
    return DEFAULT_LIBRARY.active_labels(labelVersion)


def confirm_term(termId: object) -> LabelEntry:
    """人工确认默认词表中的一条待确认词条，确认后进入新的生效版本。"""
    return DEFAULT_LIBRARY.confirm_term(termId)
