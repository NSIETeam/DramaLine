"""剧本导入解析：集标题、场头、说话人与非说话人标签、动作行、编码回退与 DOCX 表格对话。

解析规则（WRT-001 第 5、7、8 节）：

- 集标题「第N集 / 第N话 / EP01」，N 支持阿拉伯数字与中文数字；标题取其后文字；
- 场头支持「1-2 车站 外 夜」式与「第3场」式；Markdown 标题前缀 ``#`` 仅对集 / 场头剥除；
- 说话人行「张三：」「张三（愤怒）：」「【张三】」与 Markdown 加粗「**张三**：」；
  括号注释里 V.O. 等发声方式映射为 soundType，其余保留为 parenthetical；
- 非说话人标签（旁白 / 画外音 / 音效等）不建角色，label 保留标签原文，kind 归入 narration；
- 其余行按动作行逐字保留；无法判定说话人或场头不完整时报警告，不静默猜测、不删行；
- 原始字节先按 UTF-8 解码、失败回退 GBK，再失败报警告并保留原始字节计数；
- 多文件按集号自然排序；DOCX 表格对话按单元格行序解析，两列「说话人 | 台词」行合成为说话人行。

所有函数为纯函数：不写文件、不访问网络，同一输入重复解析结果一致，输入对象不被修改。
"""

import io
import os
import re
import zipfile
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from xml.etree import ElementTree

from lib.writing.model import Episode, ParseWarning, Project, Role, Scene, Segment, WritingError

NON_SPEAKER_LABELS: tuple[str, ...] = ("旁白", "画外音", "解说", "音效", "环境音", "音乐")
SOUND_TYPE_VOICEOVER = "画外音"
VOICEOVER_MARKS: tuple[str, ...] = ("V.O", "VO", "画外音")

FALLBACK_ACTION = "action"
FALLBACK_UNKNOWN = "unknown"
FALLBACK_SKIP = "skip"

_SENTENCE_PUNCTUATION = "。！？!?…；;"

_CN_DIGITS = {"零": 0, "〇": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
_CN_UNITS = {"十": 10, "百": 100, "千": 1000}
_FULLWIDTH_DIGITS = str.maketrans("０１２３４５６７８９", "0123456789")

_NUMBER_CHARS = "0-9０-９零〇一二三四五六七八九十百千"

_EPISODE_RE = re.compile(rf"^第\s*([{_NUMBER_CHARS}]+)\s*([集话])\s*(.*)$")
_EPISODE_EP_RE = re.compile(r"^EP\s*([0-9０-９]+)\s*(.*)$", re.IGNORECASE)
_SCENE_NUMBERED_RE = re.compile(r"^(\d{1,3})\s*-\s*(\d{1,3})\s+(.*)$")
_SCENE_LABELED_HEAD_RE = re.compile(rf"^第\s*([{_NUMBER_CHARS}]+)\s*场")
_HEADING_LIKE_NUMBERED_RE = re.compile(r"^\d{1,3}\s*-")
_HEADING_LIKE_LABELED_RE = re.compile(rf"^第\s*[{_NUMBER_CHARS}]*\s*场")
_EPISODE_IN_NAME_RE = re.compile(rf"第\s*([{_NUMBER_CHARS}]+)\s*[集话]|EP\s*([0-9０-９]+)", re.IGNORECASE)
_MARKDOWN_PREFIX_RE = re.compile(r"^#{1,6}\s+")
_BOLD_SPEAKER_RE = re.compile(r"^\*\*(.+?)\*\*\s*([：:])?\s*(.*)$")
_BRACKET_SPEAKER_RE = re.compile(r"^【([^】]*)】\s*([：:])?\s*(.*)$")
_SPEAKER_LINE_RE = re.compile(r"^([^：:]*)([：:])(.*)$")
_UNCERTAIN_RE = re.compile(r"(?:[？?]+|[0-9０-９]+)")
_UNCERTAIN_MARKS_RE = re.compile(r"[？?]+")
_VALID_NAME_RE = re.compile(r"^[\w·．.\-']+$")
_TRAILING_PAREN_RE = re.compile(r"[（(][^（()）]*[)）]\s*$")
_PAREN_CONTENT_RE = re.compile(r"^[（(](.*)[)）]$")
_WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"

FileInput = str | os.PathLike[str] | Mapping[str, Any]


def chinese_number(text: str) -> int | None:
    """中文数字或阿拉伯数字转非负整数；无法判定返回 None。"""
    stripped = text.strip().translate(_FULLWIDTH_DIGITS)
    if not stripped:
        return None
    if stripped.isascii() and stripped.isdigit():
        return int(stripped)
    total = 0
    number = 0
    seen = False
    for char in stripped:
        if char in _CN_DIGITS:
            number = _CN_DIGITS[char]
            seen = True
        elif char in _CN_UNITS:
            total += (number or 1) * _CN_UNITS[char]
            number = 0
            seen = True
        else:
            return None
    return total + number if seen else None


def natural_key(name: str) -> tuple[tuple[int, object], ...]:
    """自然排序键：数字按数值比较，其余按小写文本比较。"""
    chunks: list[tuple[int, object]] = []
    for chunk in re.split(r"(\d+)", name):
        if chunk.isdigit():
            chunks.append((0, int(chunk)))
        elif chunk:
            chunks.append((1, chunk.lower()))
    return tuple(chunks)


@dataclass
class _SegmentDraft:
    kind: str
    text: str
    speaker: str | None = None
    sound_type: str | None = None
    label: str | None = None
    parenthetical: str | None = None


@dataclass
class _SceneDraft:
    heading: str | None
    segments: list[_SegmentDraft] = field(default_factory=list)


@dataclass
class _EpisodeDraft:
    display_number: int | None
    title: str | None
    header_seen: bool
    first_line: int
    first_text: str
    scenes: list[_SceneDraft] = field(default_factory=list)


@dataclass
class _FileDraft:
    name: str
    sort_number: int | None = None
    episodes: list[_EpisodeDraft] = field(default_factory=list)
    warnings: list[ParseWarning] = field(default_factory=list)


def _clean_line(line: str) -> str:
    """剥除 Markdown 标题前缀，仅供集 / 场头识别；正文保留原句。"""
    return _MARKDOWN_PREFIX_RE.sub("", line).strip()


def _has_sentence_punctuation(text: str) -> bool:
    return any(char in _SENTENCE_PUNCTUATION for char in text)


def _number_in_name(name: str) -> int | None:
    match = _EPISODE_IN_NAME_RE.search(name)
    if match is None:
        return None
    return chinese_number(match.group(1) or match.group(2) or "")


def _episode_header(cleaned: str) -> tuple[int, str | None] | None:
    match = _EPISODE_RE.match(cleaned)
    if match is not None:
        number = chinese_number(match.group(1))
        if number is not None:
            title = match.group(3).strip().lstrip("：: ").strip()
            return number, title or None
    match = _EPISODE_EP_RE.match(cleaned)
    if match is not None:
        number = chinese_number(match.group(1))
        if number is not None:
            title = match.group(2).strip().lstrip("：: ").strip()
            return number, title or None
    return None


def _scene_heading(cleaned: str) -> str | None:
    """完整场头返回展示用场头原文（剥除 Markdown 前缀）；否则返回 None。"""
    if _has_sentence_punctuation(cleaned):
        return None
    match = _SCENE_NUMBERED_RE.match(cleaned)
    if match is not None and match.group(3).strip():
        return cleaned
    match = _SCENE_LABELED_HEAD_RE.match(cleaned)
    if match is not None:
        rest = cleaned[match.end() :]
        if not rest or rest[0] in " \t：:（(":
            return cleaned
    return None


def _heading_incomplete(cleaned: str) -> bool:
    """场头结构残缺（缺场号 / 缺场景描述 / 序号断裂）且不像整句时判定不完整。"""
    if _has_sentence_punctuation(cleaned):
        return False
    return bool(_HEADING_LIKE_NUMBERED_RE.match(cleaned) or _HEADING_LIKE_LABELED_RE.match(cleaned))


def _parse_speaker_token(token: str) -> tuple[str, list[str]]:
    """拆说话人记号：剥【】/ ** ** 包裹与尾随括号注释，返回 (基础名, 括号注释列表)。"""
    name = token.strip().rstrip("：:").strip()
    match = re.fullmatch(r"【(.*)】", name)
    if match is not None:
        name = match.group(1).strip()
    match = re.fullmatch(r"\*\*(.+?)\*\*", name)
    if match is not None:
        name = match.group(1).strip().rstrip("：:").strip()
    parentheticals: list[str] = []
    while True:
        match = _TRAILING_PAREN_RE.search(name)
        if match is None:
            break
        inner = _PAREN_CONTENT_RE.match(match.group(0).strip())
        parentheticals.append(inner.group(1).strip() if inner is not None else "")
        name = name[: match.start()].strip()
    parentheticals.reverse()
    return name, parentheticals


def _sound_type(parentheticals: Sequence[str]) -> tuple[str | None, str | None]:
    """括号注释分流：V.O. 等发声方式映射 soundType，其余保留为 parenthetical。"""
    sound_type = None
    rest: list[str] = []
    for item in parentheticals:
        normalized = item.strip().upper().replace(" ", "").rstrip(".")
        if normalized in VOICEOVER_MARKS and sound_type is None:
            sound_type = SOUND_TYPE_VOICEOVER
        elif item.strip():
            rest.append(item.strip())
    return sound_type, "、".join(rest) or None


def _classify_speaker_token(token: str) -> tuple[str, str | None, str | None, str | None] | None:
    """识别说话人记号，返回 (类别, 基础名, soundType, parenthetical)；不像说话人返回 None。"""
    base, parentheticals = _parse_speaker_token(token)
    if not base or _UNCERTAIN_RE.fullmatch(base):
        return ("uncertain", base or None, None, None)
    if base in NON_SPEAKER_LABELS:
        return ("label", base, None, "、".join(item for item in parentheticals if item) or None)
    if len(base) <= 20 and _VALID_NAME_RE.match(base):
        sound_type, parenthetical = _sound_type(parentheticals)
        return ("speaker", base, sound_type, parenthetical)
    return None


def _classify_speaker_line(cleaned: str) -> tuple[str, str | None, str | None, str | None, str] | None:
    """识别说话人 / 非说话人标签行，返回 (类别, 基础名, soundType, parenthetical, 正文)。"""
    token: str | None = None
    text = ""
    match = _BRACKET_SPEAKER_RE.match(cleaned)
    if match is not None:
        token = match.group(1)
        text = match.group(3).strip()
    else:
        match = _BOLD_SPEAKER_RE.match(cleaned)
        if match is not None:
            token = match.group(1)
            text = match.group(3).strip()
        else:
            match = _SPEAKER_LINE_RE.match(cleaned)
            if match is not None:
                token = match.group(1).strip()
                text = match.group(3).strip()
    if token is None:
        return None
    classified = _classify_speaker_token(token)
    if classified is None:
        return None
    kind, base, sound_type, parenthetical = classified
    return kind, base, sound_type, parenthetical, text


def _warning(code: str, file: str, line: int, text: str, fallback: str, byte_count: int | None = None) -> ParseWarning:
    return ParseWarning(code=code, file=file, line=line, text=text, fallback=fallback, byte_count=byte_count)


def _parse_lines(name: str, lines: Sequence[str]) -> _FileDraft:
    draft = _FileDraft(name=name)
    current_episode: _EpisodeDraft | None = None
    current_scene: _SceneDraft | None = None
    line_no = 0
    line = ""

    def ensure_episode() -> _EpisodeDraft:
        nonlocal current_episode, current_scene
        if current_episode is None:
            current_episode = _EpisodeDraft(
                display_number=None,
                title=None,
                header_seen=False,
                first_line=line_no,
                first_text=line,
            )
            draft.episodes.append(current_episode)
            current_scene = None
        return current_episode

    def ensure_scene() -> _SceneDraft:
        nonlocal current_scene
        if current_scene is None:
            episode = ensure_episode()
            current_scene = _SceneDraft(heading=None)
            episode.scenes.append(current_scene)
        return current_scene

    for index, raw in enumerate(lines):
        line_no = index + 1
        line = raw.strip()
        if not line:
            continue
        cleaned = _clean_line(line)

        header = _episode_header(cleaned)
        if header is not None:
            number, title = header
            current_episode = _EpisodeDraft(
                display_number=number,
                title=title,
                header_seen=True,
                first_line=line_no,
                first_text=line,
            )
            draft.episodes.append(current_episode)
            current_scene = None
            continue

        heading = _scene_heading(cleaned)
        if heading is not None:
            episode = ensure_episode()
            current_scene = _SceneDraft(heading=heading)
            episode.scenes.append(current_scene)
            continue

        speaker_line = _classify_speaker_line(cleaned)
        if speaker_line is not None:
            kind, base, sound_type, parenthetical, text = speaker_line
            segments = ensure_scene().segments
            if kind == "uncertain":
                draft.warnings.append(_warning("uncertainSpeaker", name, line_no, line, FALLBACK_ACTION))
                segments.append(_SegmentDraft(kind="action", text=line))
            elif kind == "label":
                segments.append(_SegmentDraft(kind="narration", text=text, label=base, parenthetical=parenthetical))
            else:
                segments.append(
                    _SegmentDraft(
                        kind="dialogue",
                        text=text,
                        speaker=base,
                        sound_type=sound_type,
                        parenthetical=parenthetical,
                    )
                )
            continue

        if _heading_incomplete(cleaned):
            draft.warnings.append(_warning("incompleteHeading", name, line_no, line, FALLBACK_UNKNOWN))
            ensure_scene().segments.append(_SegmentDraft(kind="unknown", text=line))
            continue

        ensure_scene().segments.append(_SegmentDraft(kind="action", text=line))

    for episode in draft.episodes:
        if not episode.header_seen:
            draft.warnings.append(
                _warning("missingEpisodeHeader", name, episode.first_line, episode.first_text, FALLBACK_UNKNOWN)
            )
    draft.warnings.sort(key=lambda item: item.line)
    return draft


def _decode_bytes(data: bytes, name: str) -> tuple[list[str], list[ParseWarning]]:
    for encoding in ("utf-8-sig", "gbk"):
        try:
            return data.decode(encoding).splitlines(), []
        except UnicodeDecodeError:
            continue
    return [], [_warning("undecodableEncoding", name, 0, "", FALLBACK_SKIP, byte_count=len(data))]


def _docx_paragraph_text(paragraph: ElementTree.Element) -> str:
    return "".join(node.text or "" for node in paragraph.iter(f"{_WORD_NS}t"))


def _docx_row_lines(cells: list[list[str]]) -> list[str]:
    """表格行按单元格行序展开；两列「说话人 | 台词」行合成为说话人行。"""
    non_empty = [cell for cell in cells if any(item.strip() for item in cell)]
    if len(non_empty) == 2:
        first_lines = [item for item in non_empty[0] if item.strip()]
        if len(first_lines) == 1:
            token = first_lines[0].strip().rstrip("：:").strip()
            if "：" not in token and ":" not in token:
                classified = _classify_speaker_token(token)
                pairable = classified is not None and (
                    classified[0] != "uncertain" or _UNCERTAIN_MARKS_RE.fullmatch(token) is not None
                )
                if pairable:
                    return [f"{token}：{item.strip()}" for item in non_empty[1] if item.strip()]
    lines: list[str] = []
    for cell in cells:
        lines.extend(cell)
    return lines


def _docx_lines(data: bytes) -> list[str]:
    """DOCX 正文按段落与表格单元格行序抽取为文本行。"""
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        xml = archive.read("word/document.xml")
    root = ElementTree.fromstring(xml)
    body = root.find(f"{_WORD_NS}body")
    if body is None:
        return []
    lines: list[str] = []
    for child in body:
        if child.tag == f"{_WORD_NS}p":
            lines.append(_docx_paragraph_text(child))
        elif child.tag == f"{_WORD_NS}tbl":
            for row in child.findall(f"{_WORD_NS}tr"):
                cells = [
                    [_docx_paragraph_text(paragraph) for paragraph in cell.findall(f"{_WORD_NS}p")]
                    for cell in row.findall(f"{_WORD_NS}tc")
                ]
                lines.extend(_docx_row_lines(cells))
    return lines


def _read_bytes(name: str, data: bytes) -> tuple[list[str], list[ParseWarning]]:
    if name.lower().endswith(".docx"):
        try:
            return _docx_lines(data), []
        except OSError, KeyError, ElementTree.ParseError, zipfile.BadZipFile:
            return [], [_warning("docxUnreadable", name, 0, "", FALLBACK_SKIP, byte_count=len(data))]
    return _decode_bytes(data, name)


def _read_path(path: object, index: int, name: str) -> tuple[list[str], list[ParseWarning]]:
    if not isinstance(path, (str, os.PathLike)):
        raise WritingError("path must be a path string", object_id=name, field_path=f"files[{index}].path")
    try:
        return _read_bytes(name, Path(path).read_bytes())
    except OSError as error:
        raise WritingError(f"cannot read file: {error}", object_id=name, field_path=f"files[{index}].path") from error


def _read_content(item: Mapping[str, Any], index: int, name: str) -> tuple[list[str], list[ParseWarning]]:
    has_text = item.get("text") is not None
    has_data = item.get("data") is not None
    has_path = item.get("path") is not None
    if has_text + has_data + has_path != 1:
        raise WritingError(
            "file input must carry exactly one of text / data / path",
            object_id=name,
            field_path=f"files[{index}]",
        )
    if has_text:
        text = item.get("text")
        if not isinstance(text, str):
            raise WritingError("text must be a string", object_id=name, field_path=f"files[{index}].text")
        return text.splitlines(), []
    if has_data:
        data = item.get("data")
        if not isinstance(data, (bytes, bytearray)):
            raise WritingError("data must be bytes", object_id=name, field_path=f"files[{index}].data")
        return _read_bytes(name, bytes(data))
    return _read_path(item.get("path"), index, name)


def _normalize_file(item: object, index: int) -> _FileDraft:
    if isinstance(item, Mapping):
        name = item.get("name")
        if not isinstance(name, str) or not name.strip():
            raise WritingError(
                "name must be a non-blank string", object_id=f"files[{index}]", field_path=f"files[{index}].name"
            )
        name = name.strip()
        encoding = item.get("encoding")
        if encoding is not None and (not isinstance(encoding, str) or not encoding.strip()):
            raise WritingError(
                "encoding must be a non-blank string", object_id=name, field_path=f"files[{index}].encoding"
            )
        lines, file_warnings = _read_content(item, index, name)
    elif isinstance(item, (str, os.PathLike)):
        name = Path(item).name
        lines, file_warnings = _read_path(item, index, name)
    else:
        raise WritingError(
            "file input must be a mapping or a path", object_id=f"files[{index}]", field_path=f"files[{index}]"
        )
    draft = _parse_lines(name, lines)
    draft.warnings = file_warnings + draft.warnings
    draft.warnings.sort(key=lambda warning: warning.line)
    draft.sort_number = min(
        (episode.display_number for episode in draft.episodes if episode.display_number is not None),
        default=_number_in_name(name),
    )
    return draft


def parse_paths(files: Iterable[FileInput] | FileInput) -> Project:
    """解析一组剧本文件为项目脚本对象。

    ``files`` 的每一项可以是映射（``name`` 必填，``text`` / ``data`` / ``path`` 三选一，
    ``encoding`` 为可选元数据）或文件路径。多文件按集号自然排序；同一输入重复解析结果一致，
    输入对象不被修改。
    """
    if isinstance(files, (str, os.PathLike, Mapping)):
        items: Sequence[object] = [files]
    else:
        items = list(files)
    drafts = [_normalize_file(item, index) for index, item in enumerate(items)]
    drafts.sort(
        key=lambda draft: (
            0 if draft.sort_number is not None else 1,
            draft.sort_number if draft.sort_number is not None else 0,
            natural_key(draft.name),
        )
    )
    return _build_project(drafts)


def _build_project(drafts: Sequence[_FileDraft]) -> Project:
    episodes: list[Episode] = []
    roles: list[Role] = []
    role_ids: dict[str, str] = {}
    warnings: list[ParseWarning] = []
    scene_count = 0
    segment_count = 0
    for draft in drafts:
        warnings.extend(draft.warnings)
        for episode_draft in draft.episodes:
            scenes: list[Scene] = []
            for scene_draft in episode_draft.scenes:
                segments: list[Segment] = []
                for segment_draft in scene_draft.segments:
                    speaker_id = None
                    if segment_draft.kind == "dialogue" and segment_draft.speaker is not None:
                        speaker_id = role_ids.get(segment_draft.speaker)
                        if speaker_id is None:
                            speaker_id = f"role-{len(roles) + 1:03d}"
                            role_ids[segment_draft.speaker] = speaker_id
                            roles.append(Role(role_id=speaker_id, name=segment_draft.speaker))
                    segment_count += 1
                    segments.append(
                        Segment(
                            segment_id=f"sg-{segment_count:03d}",
                            kind=segment_draft.kind,
                            text=segment_draft.text,
                            speaker_id=speaker_id,
                            sound_type=segment_draft.sound_type,
                            label=segment_draft.label,
                            parenthetical=segment_draft.parenthetical,
                        )
                    )
                scene_count += 1
                scenes.append(
                    Scene(scene_id=f"sc-{scene_count:03d}", heading=scene_draft.heading, segments=tuple(segments))
                )
            episodes.append(
                Episode(
                    episode_id=f"ep-{len(episodes) + 1:03d}",
                    display_number=episode_draft.display_number,
                    title=episode_draft.title,
                    scenes=tuple(scenes),
                )
            )
    return Project(episodes=tuple(episodes), roles=tuple(roles), warnings=tuple(warnings))
