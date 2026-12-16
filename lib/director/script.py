"""SCRIPT-001：成稿导入、自动分集与逐句追溯的纯领域规则。"""

import copy
import hashlib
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


_EPISODE_HEADING = re.compile(r"^第\s*([0-9]+|[零一二三四五六七八九十百两]+)\s*集$")
_SPEAKER_LINE = re.compile(r"^([\u4e00-\u9fffA-Za-z0-9·]{1,8})[：:]\s*(.*)$")
_CN_DIGITS = {"零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}


def _parse_episode_number(token: str) -> int:
    if token.isdigit():
        return int(token)
    if "百" in token:
        left, _, right = token.partition("百")
        hundreds = _CN_DIGITS.get(left, 1) if left else 1
        rest = _parse_episode_number(right) if right else 0
        return hundreds * 100 + rest
    if "十" in token:
        left, _, right = token.partition("十")
        tens = _CN_DIGITS.get(left, 1) if left else 1
        ones = _CN_DIGITS.get(right, 0) if right else 0
        return tens * 10 + ones
    if len(token) == 1 and token in _CN_DIGITS:
        return _CN_DIGITS[token]
    raise DirectorError("invalid_episode", f"无法解析集号：{token}", path="text")


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _require_payload(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "index_script 需要对象输入", path="$")
    _validate_json(payload)
    missing = [key for key in ("filename", "text") if key not in payload]
    if missing:
        raise DirectorError("missing_field", f"缺少字段：{missing[0]}", path=missing[0])
    filename = payload["filename"]
    if not isinstance(filename, str) or not filename.strip():
        raise DirectorError("invalid_filename", "filename 必须是非空字符串", path="filename")
    if not isinstance(payload["text"], str):
        raise DirectorError("invalid_text", "text 必须是字符串", path="text")
    return payload


def index_script(payload: dict[str, Any]) -> dict[str, Any]:
    """按显式集标题切分稿件，保留原文段落、换行偏移与逐句摘要。"""
    data = _require_payload(payload)
    normalized = data["text"].replace("\r\n", "\n").replace("\r", "\n")
    if not normalized.strip():
        raise DirectorError("empty_document", "空文档没有可导入的内容", path="text")

    raw_lines = normalized.split("\n")
    offsets: list[int] = []
    cursor = 0
    for raw in raw_lines:
        offsets.append(cursor)
        cursor += len(raw) + 1

    headings: list[tuple[int, int, int]] = []
    for index, raw in enumerate(raw_lines):
        stripped = raw.strip()
        if not stripped:
            continue
        match = _EPISODE_HEADING.fullmatch(stripped)
        if match:
            episode = _parse_episode_number(match.group(1))
            if episode < 1:
                raise DirectorError("invalid_episode", "集号必须为正整数", path=f"lines[{index}]")
            headings.append((index, episode, offsets[index]))

    warnings: list[str] = []
    needs_confirmation = False
    if headings:
        seen: set[int] = set()
        last_episode = 0
        for index, episode, _ in headings:
            if episode in seen:
                raise DirectorError(
                    "duplicate_episode",
                    f"重复的集标题：第{episode}集",
                    path=f"lines[{index}]",
                    affected_ids=[str(episode)],
                )
            if episode < last_episode:
                raise DirectorError(
                    "episode_order",
                    f"集标题顺序倒退：第{episode}集",
                    path=f"lines[{index}]",
                    affected_ids=[str(episode)],
                )
            seen.add(episode)
            last_episode = episode
        heading_by_line = {index: episode for index, episode, _ in headings}
        headings_present = True
    else:
        needs_confirmation = True
        warnings.append("missing_episode_heading")
        heading_by_line = {}
        headings_present = False

    records: list[dict[str, Any]] = []
    boundaries: list[dict[str, Any]] = []
    paragraph_counter: dict[int, int] = {}
    current_episode: int | None = None
    preamble_lines: list[int] = []

    for index, raw in enumerate(raw_lines):
        stripped = raw.strip()
        line_number = index + 1
        if headings_present and index in heading_by_line:
            current_episode = heading_by_line[index]
            boundaries.append(
                {
                    "episode": current_episode,
                    "headingLine": line_number,
                    "startOffset": offsets[index],
                    "endOffset": offsets[index] + len(raw),
                    "startLine": line_number,
                    "endLine": line_number,
                }
            )
            paragraph_counter.setdefault(current_episode, 0)
            continue
        if not stripped:
            continue
        if not headings_present:
            current_episode = 1
        if current_episode is None:
            preamble_lines.append(line_number)
            continue
        paragraph_counter[current_episode] = paragraph_counter.get(current_episode, 0) + 1

        speaker_match = _SPEAKER_LINE.match(stripped)
        if speaker_match:
            speaker: str | None = speaker_match.group(1).strip()
            text = speaker_match.group(2).strip()
            kind = "dialogue"
        else:
            speaker = None
            text = stripped
            kind = "action"

        records.append(
            {
                "episode": current_episode,
                "lineNumber": line_number,
                "paragraphIndex": paragraph_counter[current_episode],
                "kind": kind,
                "raw": raw,
                "speaker": speaker,
                "text": text,
                "startOffset": offsets[index],
                "endOffset": offsets[index] + len(raw),
                "sha256": _sha256(raw),
                "textSha256": _sha256(text),
            }
        )

    if headings_present:
        episodes = [episode for _, episode, _ in headings]
        for position, entry in enumerate(boundaries):
            if position + 1 < len(boundaries):
                next_heading_line = boundaries[position + 1]["headingLine"]
                entry["endOffset"] = boundaries[position + 1]["startOffset"]
                entry["endLine"] = next_heading_line - 1
            else:
                entry["endOffset"] = len(normalized)
                entry["endLine"] = len(raw_lines)
    else:
        episodes = [1]
        boundaries = [
            {
                "episode": 1,
                "headingLine": None,
                "startOffset": 0,
                "endOffset": len(normalized),
                "startLine": 1,
                "endLine": len(raw_lines),
                "proposed": True,
            }
        ]

    dialogue = [record["text"] for record in records if record["kind"] == "dialogue"]
    result: dict[str, Any] = {
        "filename": data["filename"],
        "episodes": episodes,
        "dialogue": dialogue,
        "lines": records,
        "boundaries": boundaries,
        "needsConfirmation": needs_confirmation,
        "warnings": warnings,
        "preambleLines": preamble_lines,
        "sourceSha256": _sha256(normalized),
    }
    return _clone_json(result)


def _line_map(indexed: Any, name: str) -> tuple[dict[tuple[int, int], dict[str, Any]], list[int]]:
    if (
        not isinstance(indexed, dict)
        or not isinstance(indexed.get("lines"), list)
        or not isinstance(indexed.get("episodes"), list)
    ):
        raise DirectorError("invalid_script", f"{name} 必须是 index_script 的结果", path=name)
    mapping: dict[tuple[int, int], dict[str, Any]] = {}
    for record in indexed["lines"]:
        if not isinstance(record, dict):
            raise DirectorError("invalid_script", f"{name}.lines 项必须是对象", path=f"{name}.lines")
        mapping[(record["episode"], record["lineNumber"])] = record
    return mapping, list(indexed["episodes"])


def diff_script(previous: dict[str, Any], current: dict[str, Any]) -> dict[str, Any]:
    """比较两次索引结果，报告逐集逐行差异与新增集，不写盘。"""
    before, before_episodes = _line_map(previous, "previous")
    after, after_episodes = _line_map(current, "current")
    differences: list[dict[str, Any]] = []
    for key in sorted(set(before) | set(after)):
        episode, line_number = key
        old = before.get(key)
        new = after.get(key)
        if old is None:
            differences.append(
                {
                    "episode": episode,
                    "line": line_number,
                    "field": "line",
                    "kind": new.get("kind") if new is not None else None,
                    "expected": None,
                    "actual": new.get("text") if new is not None else None,
                }
            )
            continue
        if new is None:
            differences.append(
                {
                    "episode": episode,
                    "line": line_number,
                    "field": "line",
                    "kind": old.get("kind"),
                    "expected": old.get("text"),
                    "actual": None,
                }
            )
            continue
        if old.get("text") != new.get("text"):
            differences.append(
                {
                    "episode": episode,
                    "line": line_number,
                    "field": "text",
                    "kind": new.get("kind"),
                    "expected": old.get("text"),
                    "actual": new.get("text"),
                }
            )
        if old.get("speaker") != new.get("speaker"):
            differences.append(
                {
                    "episode": episode,
                    "line": line_number,
                    "field": "speaker",
                    "kind": new.get("kind"),
                    "expected": old.get("speaker"),
                    "actual": new.get("speaker"),
                }
            )
    added = [episode for episode in after_episodes if episode not in before_episodes]
    removed = [episode for episode in before_episodes if episode not in after_episodes]
    return {
        "differences": differences,
        "addedEpisodes": added,
        "removedEpisodes": removed,
        "unchanged": not differences and not added and not removed,
    }
