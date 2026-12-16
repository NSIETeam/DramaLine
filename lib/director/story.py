"""STORY-001：人物关系、地点、道具抽取与证据保留的纯领域规则。"""

import copy
import math
import re
from typing import Any


class DirectorError(ValueError):
    """携带错误码、对象 ID 与字段路径的领域错误。"""

    def __init__(self, code, message, *, path=None, affected_ids=None, status=422):
        super().__init__(message)
        self.code = code
        self.message = message
        self.path = path
        self.affected_ids = list(affected_ids or [])
        self.status = status

    def to_detail(self):
        detail = {"code": self.code, "message": self.message}
        if self.path is not None:
            detail["path"] = self.path
        if self.affected_ids:
            detail["affectedIds"] = list(self.affected_ids)
        return detail


def _validate_json(value, path="$"):
    if value is None or isinstance(value, (bool, str, int)):
        return
    if isinstance(value, float):
        if not math.isfinite(value):
            raise DirectorError("invalid_json", "数值必须有限", path=path)
        return
    if isinstance(value, list):
        for index, item in enumerate(value):
            _validate_json(item, f"{path}[{index}]")
        return
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise DirectorError("invalid_json", "对象键必须是字符串", path=path)
            _validate_json(item, f"{path}.{key}")
        return
    raise DirectorError("invalid_json", f"不支持的 JSON 类型：{type(value).__name__}", path=path)


def _clone_json(value: Any) -> Any:
    """校验后深拷贝，保持纯函数返回新对象。"""
    _validate_json(value)
    return copy.deepcopy(value)


_RELATION_LINE = re.compile(
    r"^(?!.*不是)([\u4e00-\u9fffA-Za-z]{1,6})(?:[（(]([^）)]{1,12})[）)])?"
    r"是([\u4e00-\u9fffA-Za-z]{1,6})的([\u4e00-\u9fff]{1,4})[。.!！]?$"
)
_STRUCTURED_LINE = re.compile(r"^([\u4e00-\u9fff]{1,4})(?:（([^）]{1,8})）)?[：:](.*)$")
_INVERSE = {
    "徒弟": "师父",
    "师父": "徒弟",
    "学生": "老师",
    "老师": "学生",
    "学徒": "师父",
}


def _payload_object(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "resolve_entities 需要对象输入", path="$")
    _validate_json(payload)
    if "lines" not in payload:
        raise DirectorError("missing_field", "缺少字段：lines", path="lines")
    lines = payload["lines"]
    if not isinstance(lines, list):
        raise DirectorError("invalid_lines", "lines 必须是字符串数组", path="lines")
    for index, line in enumerate(lines):
        if not isinstance(line, str):
            raise DirectorError("invalid_lines", "lines 项必须是字符串", path=f"lines[{index}]")
    return payload


def _aliases(payload: dict[str, Any]) -> tuple[dict[str, str], list[dict[str, Any]]]:
    raw = payload.get("confirmedAliases", {})
    if not isinstance(raw, dict):
        raise DirectorError("invalid_aliases", "confirmedAliases 必须是对象", path="confirmedAliases")
    conflicts: list[dict[str, Any]] = []
    resolved: dict[str, str] = {}
    for alias, canonical in raw.items():
        if not isinstance(alias, str) or not alias.strip():
            raise DirectorError("invalid_aliases", "别名必须是非空字符串", path="confirmedAliases")
        if not isinstance(canonical, str) or not canonical.strip():
            raise DirectorError("invalid_aliases", "规范名必须是非空字符串", path=f"confirmedAliases.{alias}")
        alias = alias.strip()
        canonical = canonical.strip()
        seen = [alias]
        current = canonical
        cycle = False
        while current in raw and isinstance(raw.get(current), str):
            if current in seen:
                cycle = True
                break
            seen.append(current)
            current = raw[current].strip()
        if cycle:
            conflicts.append({"alias": alias, "reason": "alias_cycle", "candidates": seen})
            continue
        resolved[alias] = current
    return resolved, conflicts


def resolve_entities(payload: dict[str, Any]) -> dict[str, Any]:
    """解析人物、关系与证据行；仅合并已确认别名，歧义与无效证据显式保留。"""
    data = _payload_object(payload)
    lines: list[str] = data["lines"]
    alias_map, alias_conflicts = _aliases(data)
    ambiguous_aliases = {item["alias"] for item in alias_conflicts}

    people: list[str] = []
    locations: list[str] = []
    props: list[str] = []
    relations: list[list[str]] = []
    evidence: set[int] = set()
    mentions: list[dict[str, Any]] = []
    aliases: list[dict[str, Any]] = []
    ambiguities: list[dict[str, Any]] = list(alias_conflicts)
    rejected: list[dict[str, Any]] = []
    attachment_subject: dict[str, set[str]] = {}
    ambiguous_names: set[str] = set()

    def add_unique(target: list[str], name: str) -> None:
        if name not in target:
            target.append(name)

    def canonical(name: str) -> str:
        if name in ambiguous_aliases or name in ambiguous_names:
            return name
        return alias_map.get(name, name)

    known_aliases: set[str] = set(alias_map) | set(ambiguous_aliases)
    for raw in lines:
        for paren in re.findall(r"[（(]([^）)]{1,12})[）)]", raw):
            known_aliases.add(paren.strip())
    known_aliases -= {""}

    def note_ambiguity(alias: str, line_number: int, candidates: list[str]) -> None:
        ambiguous_names.add(alias)
        for existing in ambiguities:
            if (
                existing.get("alias") == alias
                and existing.get("reason") == "unconfirmed_identity"
                and line_number in existing.get("evidence", [])
            ):
                return
        ambiguities.append(
            {
                "alias": alias,
                "reason": "unconfirmed_identity",
                "candidates": candidates,
                "evidence": [line_number],
            }
        )

    for index, raw in enumerate(lines):
        line_number = index + 1
        text = raw.strip()
        if not text:
            continue
        structured = _STRUCTURED_LINE.match(text)
        if structured and structured.group(3).strip() and not _RELATION_LINE.match(text):
            label = structured.group(1).strip()
            body = structured.group(3).strip()
            if label in {"地点", "场景", "场景地点"}:
                add_unique(locations, body)
                evidence.add(line_number)
                mentions.append({"line": line_number, "name": body, "role": "location"})
                continue
            if label in {"道具", "物品"}:
                add_unique(props, body)
                evidence.add(line_number)
                mentions.append({"line": line_number, "name": body, "role": "prop"})
                continue
        match = _RELATION_LINE.match(text)
        confirmed_attachment: tuple[str, str] | None = None
        if match:
            candidate_subject = match.group(1).strip()
            candidate_alias = (match.group(2) or "").strip()
            if (
                candidate_alias
                and candidate_alias not in ambiguous_aliases
                and alias_map.get(candidate_alias) == candidate_subject
            ):
                confirmed_attachment = (candidate_alias, candidate_subject)
        for alias in sorted(known_aliases):
            if alias == canonical(alias) and alias not in ambiguous_aliases:
                continue
            if alias not in text:
                continue
            if confirmed_attachment is not None and confirmed_attachment[0] == alias:
                continue
            add_unique(people, alias)
            note_ambiguity(alias, line_number, [alias_map.get(alias, alias), alias])
        if not match:
            continue
        subject_raw, alias_raw, object_raw, relation_word = match.groups()
        subject = subject_raw.strip()
        obj = object_raw.strip()
        evidence.add(line_number)
        add_unique(people, subject)
        mentions.append({"line": line_number, "name": subject, "role": "subject"})
        add_unique(people, obj)
        mentions.append({"line": line_number, "name": obj, "role": "object"})
        if alias_raw:
            alias = alias_raw.strip()
            attachment_subject.setdefault(alias, set()).add(subject)
            confirmed = alias in alias_map and alias not in ambiguous_aliases
            aliases.append(
                {
                    "alias": alias,
                    "canonical": alias_map.get(alias, subject),
                    "confirmed": confirmed,
                    "evidence": [line_number],
                }
            )
            mentions.append({"line": line_number, "name": alias, "role": "alias"})
            if not confirmed:
                add_unique(people, alias)
                ambiguities.append(
                    {
                        "alias": alias,
                        "reason": "unconfirmed_alias",
                        "candidates": [subject, alias],
                        "evidence": [line_number],
                    }
                )
            elif alias_map[alias] != subject:
                add_unique(people, alias)
                note_ambiguity(alias, line_number, [alias_map[alias], subject])
        predicate = _INVERSE.get(relation_word.strip(), relation_word.strip())
        subject_canonical = canonical(subject)
        object_canonical = canonical(obj)
        triple = [subject_canonical, predicate, object_canonical]
        if triple not in relations:
            relations.append(triple)

    for alias, subjects in attachment_subject.items():
        if (
            alias in alias_map
            and alias not in ambiguous_aliases
            and subjects != {alias_map[alias]}
            and not any(
                item.get("alias") == alias and item.get("reason") == "unconfirmed_identity" for item in ambiguities
            )
        ):
            ambiguities.append(
                {
                    "alias": alias,
                    "reason": "unconfirmed_identity",
                    "candidates": [alias_map[alias], *sorted(subjects)],
                    "evidence": [],
                }
            )

    extracted = data.get("extracted", [])
    if not isinstance(extracted, list):
        raise DirectorError("invalid_extracted", "extracted 必须是数组", path="extracted")
    for index, item in enumerate(extracted):
        path = f"extracted[{index}]"
        if not isinstance(item, dict):
            rejected.append({"index": index, "reason": "invalid_item", "path": path})
            continue
        raw_evidence = item.get("evidence")
        evidence_list = raw_evidence if isinstance(raw_evidence, list) else [raw_evidence]
        if not evidence_list or any(
            not isinstance(value, int) or isinstance(value, bool) or value < 1 or value > len(lines)
            for value in evidence_list
        ):
            rejected.append(
                {
                    "index": index,
                    "reason": "unknown_evidence",
                    "evidence": raw_evidence,
                    "path": f"{path}.evidence",
                }
            )
            continue
        kind = item.get("kind", "relation")
        if kind == "relation":
            subject_raw = item.get("subject")
            predicate = item.get("predicate")
            obj = item.get("object")
            if (
                not isinstance(subject_raw, str)
                or not subject_raw.strip()
                or not isinstance(predicate, str)
                or not predicate.strip()
                or not isinstance(obj, str)
                or not obj.strip()
            ):
                rejected.append({"index": index, "reason": "missing_field", "path": path})
                continue
            subject = canonical(subject_raw.strip())
            obj = canonical(obj.strip())
            add_unique(people, subject)
            add_unique(people, obj)
            triple = [subject, predicate.strip(), obj]
            if triple not in relations:
                relations.append(triple)
            evidence.update(int(value) for value in evidence_list if isinstance(value, int))
        elif kind == "person":
            name = item.get("name")
            if not isinstance(name, str) or not name.strip():
                rejected.append({"index": index, "reason": "missing_field", "path": f"{path}.name"})
                continue
            add_unique(people, canonical(name.strip()))
            evidence.update(int(value) for value in evidence_list if isinstance(value, int))
        elif kind == "location":
            name = item.get("name")
            if not isinstance(name, str) or not name.strip():
                rejected.append({"index": index, "reason": "missing_field", "path": f"{path}.name"})
                continue
            add_unique(locations, name.strip())
            evidence.update(int(value) for value in evidence_list if isinstance(value, int))
        elif kind == "prop":
            name = item.get("name")
            if not isinstance(name, str) or not name.strip():
                rejected.append({"index": index, "reason": "missing_field", "path": f"{path}.name"})
                continue
            add_unique(props, name.strip())
            evidence.update(int(value) for value in evidence_list if isinstance(value, int))
        else:
            rejected.append({"index": index, "reason": "unknown_kind", "kind": kind, "path": f"{path}.kind"})

    result = {
        "people": people,
        "relation": relations,
        "evidence": sorted(evidence),
        "locations": locations,
        "props": props,
        "aliases": aliases,
        "mentions": mentions,
        "ambiguities": ambiguities,
        "rejected": rejected,
        "needsConfirmation": bool(ambiguities or rejected),
    }
    return _clone_json(result)
