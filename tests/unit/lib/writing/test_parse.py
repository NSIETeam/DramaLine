"""导入解析：中文数字集号、场头、说话人与非说话人标签、编码回退、自然排序与 DOCX 表格对话。"""

import copy
import io
import zipfile
from xml.sax.saxutils import escape

import pytest

from lib.writing.model import WritingError
from lib.writing.parse import chinese_number, parse_paths

SAMPLE_FILES = [
    {
        "name": "第二集.md",
        "encoding": "utf-8",
        "text": "# 第二集 进站\n## 第1场 车站\n1. 她跑起来。\n齐安：等等！",
    },
    {
        "name": "第1集.txt",
        "encoding": "gbk",
        "text": "第一集 启程\n1-1 街道 外 夜\n张三（V.O.）：走吧。\n旁白：夜色渐深。\n？？：谁在说话",
    },
]

SAMPLE_EPISODES = [
    {
        "episodeId": "ep-001",
        "displayNumber": 1,
        "title": "启程",
        "scenes": [
            {
                "sceneId": "sc-001",
                "heading": "1-1 街道 外 夜",
                "segments": [
                    {
                        "segmentId": "sg-001",
                        "kind": "dialogue",
                        "speakerId": "role-001",
                        "soundType": "画外音",
                        "text": "走吧。",
                    },
                    {
                        "segmentId": "sg-002",
                        "kind": "narration",
                        "speakerId": None,
                        "label": "旁白",
                        "text": "夜色渐深。",
                    },
                    {"segmentId": "sg-003", "kind": "action", "speakerId": None, "text": "？？：谁在说话"},
                ],
            }
        ],
    },
    {
        "episodeId": "ep-002",
        "displayNumber": 2,
        "title": "进站",
        "scenes": [
            {
                "sceneId": "sc-002",
                "heading": "第1场 车站",
                "segments": [
                    {"segmentId": "sg-004", "kind": "action", "speakerId": None, "text": "1. 她跑起来。"},
                    {
                        "segmentId": "sg-005",
                        "kind": "dialogue",
                        "speakerId": "role-002",
                        "soundType": None,
                        "text": "等等！",
                    },
                ],
            }
        ],
    },
]

SAMPLE_ROLES = [
    {"roleId": "role-001", "name": "张三"},
    {"roleId": "role-002", "name": "齐安"},
]

SAMPLE_WARNINGS = [
    {"code": "uncertainSpeaker", "file": "第1集.txt", "line": 5, "text": "？？：谁在说话", "fallback": "action"},
]


def _paragraph(text: str) -> str:
    return f"<w:p><w:r><w:t>{escape(text)}</w:t></w:r></w:p>"


def _table(rows: list[list[list[str]]]) -> str:
    parts = ["<w:tbl>"]
    for row in rows:
        parts.append("<w:tr>")
        parts.extend("<w:tc>" + "".join(_paragraph(line) for line in cell) + "</w:tc>" for cell in row)
        parts.append("</w:tr>")
    parts.append("</w:tbl>")
    return "".join(parts)


def _docx(fragments: list[str]) -> bytes:
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{''.join(fragments)}</w:body></w:document>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("word/document.xml", document)
    return buffer.getvalue()


class TestSampleContract:
    def test_sample_expected_fields_and_types(self):
        data = parse_paths(SAMPLE_FILES).to_dict()
        assert data["schemaVersion"] == 1
        assert data["episodes"] == SAMPLE_EPISODES
        assert data["roles"] == SAMPLE_ROLES
        assert data["warnings"] == SAMPLE_WARNINGS

    def test_sample_episode_order_follows_episode_number(self):
        data = parse_paths(SAMPLE_FILES).to_dict()
        assert [(item["episodeId"], item["displayNumber"], item["title"]) for item in data["episodes"]] == [
            ("ep-001", 1, "启程"),
            ("ep-002", 2, "进站"),
        ]

    def test_sample_roles_follow_first_appearance_in_sorted_order(self):
        data = parse_paths(SAMPLE_FILES).to_dict()
        assert data["roles"] == SAMPLE_ROLES

    def test_sample_uncertain_line_keeps_original_sentence(self):
        data = parse_paths(SAMPLE_FILES).to_dict()
        uncertain = data["episodes"][0]["scenes"][0]["segments"][2]
        assert uncertain["kind"] == "action"
        assert uncertain["text"] == "？？：谁在说话"
        assert data["warnings"] == SAMPLE_WARNINGS


class TestEpisodeHeaders:
    @pytest.mark.parametrize(
        ("header", "number"),
        [
            ("第一集 启程", 1),
            ("第101集 大结局", 101),
            ("第二十三集", 23),
            ("第十话终章", 10),
            ("第101话", 101),
            ("EP01 开端", 1),
            ("ep07", 7),
        ],
    )
    def test_episode_numbers_in_chinese_arabic_and_ep_forms(self, header, number):
        project = parse_paths([{"name": "a.txt", "text": f"{header}\n张三：走吧。"}])
        assert project.episodes[0].display_number == number

    @pytest.mark.parametrize(
        ("header", "title"),
        [
            ("第一集 启程", "启程"),
            ("# 第二集 进站", "进站"),
            ("第3集：转折", "转折"),
            ("第三集", None),
        ],
    )
    def test_episode_title_follows_header(self, header, title):
        project = parse_paths([{"name": "a.md", "text": f"{header}\n张三：走吧。"}])
        assert project.episodes[0].title == title

    @pytest.mark.parametrize("text", ["101", "一百零一", "二十三", "十"])
    def test_chinese_number_parses_numerals(self, text):
        assert isinstance(chinese_number(text), int)

    def test_headerless_file_warns_and_stays_unnumbered(self):
        project = parse_paths([{"name": "notes.txt", "text": "这是没有集号的备注。"}])
        assert project.episodes[0].display_number is None
        assert project.episodes[0].title is None
        assert [item.to_dict()["code"] for item in project.warnings] == ["missingEpisodeHeader"]


class TestSceneHeadings:
    def test_numbered_and_labeled_scene_headings(self):
        text = "第一集 试写\n1-2 车站 外 夜\n张三：走吧。\n第3场 屋顶\n齐安：等等！"
        project = parse_paths([{"name": "a.txt", "text": text}])
        scenes = project.episodes[0].to_dict()["scenes"]
        assert [scene["heading"] for scene in scenes] == ["1-2 车站 外 夜", "第3场 屋顶"]
        assert [scene["sceneId"] for scene in scenes] == ["sc-001", "sc-002"]

    def test_markdown_prefix_is_stripped_for_headings_only(self):
        text = "# 第二集 进站\n## 第1场 车站\n1. 她跑起来。"
        project = parse_paths([{"name": "a.md", "text": text}])
        episode = project.episodes[0].to_dict()
        assert episode["title"] == "进站"
        assert episode["scenes"][0]["heading"] == "第1场 车站"
        assert episode["scenes"][0]["segments"][0]["text"] == "1. 她跑起来。"

    @pytest.mark.parametrize("line", ["1- 车站 外 夜", "1-2", "1-2-3 车站", "第场 车站"])
    def test_incomplete_heading_warns_and_keeps_line(self, line):
        project = parse_paths([{"name": "a.txt", "text": f"第一集 试写\n{line}\n张三：走吧。"}])
        scene = project.episodes[0].to_dict()["scenes"][0]
        assert scene["heading"] is None
        assert scene["segments"][0] == {"segmentId": "sg-001", "kind": "unknown", "speakerId": None, "text": line}
        warning = project.warnings[0].to_dict()
        assert warning["code"] == "incompleteHeading"
        assert warning["fallback"] == "unknown"
        assert warning["line"] == 2
        assert warning["text"] == line

    def test_complete_heading_is_not_warned(self):
        project = parse_paths([{"name": "a.txt", "text": "第一集 试写\n1-2 车站 外 夜"}])
        assert project.warnings == ()


class TestSpeakerLines:
    @pytest.mark.parametrize(
        ("line", "speaker", "parenthetical", "text"),
        [
            ("张三：走吧。", "张三", None, "走吧。"),
            ("张三（愤怒）：别走。", "张三", "愤怒", "别走。"),
            ("【张三】：谁在说话", "张三", None, "谁在说话"),
            ("【张三】谁在说话", "张三", None, "谁在说话"),
            ("**张三**：等等！", "张三", None, "等等！"),
            ("**张三：**等等！", "张三", None, "等等！"),
        ],
    )
    def test_speaker_forms_build_dialogue(self, line, speaker, parenthetical, text):
        project = parse_paths([{"name": "a.txt", "text": f"第一集 试写\n{line}"}])
        segment = project.episodes[0].to_dict()["scenes"][0]["segments"][0]
        assert segment["kind"] == "dialogue"
        assert segment["text"] == text
        assert segment["speakerId"] == "role-001"
        assert segment.get("parenthetical") == parenthetical
        assert project.roles[0].name == speaker

    @pytest.mark.parametrize("mark", ["V.O.", "v.o.", "VO", "画外音"])
    def test_voiceover_marks_map_to_sound_type(self, mark):
        project = parse_paths([{"name": "a.txt", "text": f"第一集 试写\n张三（{mark}）：走吧。"}])
        segment = project.episodes[0].to_dict()["scenes"][0]["segments"][0]
        assert segment["soundType"] == "画外音"
        assert segment["speakerId"] == "role-001"

    def test_unmapped_parenthetical_is_preserved(self):
        project = parse_paths([{"name": "a.txt", "text": "第一集 试写\n张三（O.S.）：走吧。"}])
        segment = project.episodes[0].to_dict()["scenes"][0]["segments"][0]
        assert segment["soundType"] is None
        assert segment["parenthetical"] == "O.S."
        assert segment["text"] == "走吧。"

    def test_non_speaker_labels_never_become_roles(self):
        text = "第一集 试写\n旁白：夜色渐深。\n画外音：有人敲门。\n音效：轰隆。"
        project = parse_paths([{"name": "a.txt", "text": text}])
        segments = project.episodes[0].to_dict()["scenes"][0]["segments"]
        assert [(item["kind"], item["speakerId"], item["label"]) for item in segments] == [
            ("narration", None, "旁白"),
            ("narration", None, "画外音"),
            ("narration", None, "音效"),
        ]
        assert project.roles == ()

    @pytest.mark.parametrize("line", ["？？：谁在说话", "？？？：别问", "12：30 发车", "：没有说话人"])
    def test_uncertain_speaker_warns_and_keeps_action_fallback(self, line):
        project = parse_paths([{"name": "第1集.txt", "text": f"第一集 试写\n{line}"}])
        segment = project.episodes[0].to_dict()["scenes"][0]["segments"][0]
        assert segment == {"segmentId": "sg-001", "kind": "action", "speakerId": None, "text": line}
        warning = project.warnings[0].to_dict()
        assert warning["code"] == "uncertainSpeaker"
        assert warning["fallback"] == "action"
        assert warning["line"] == 2
        assert warning["text"] == line
        assert project.roles == ()

    def test_action_lines_are_preserved_verbatim(self):
        project = parse_paths([{"name": "a.txt", "text": "第一集 试写\n1. 她跑起来。\n（画外传来笑声）"}])
        segments = project.episodes[0].to_dict()["scenes"][0]["segments"]
        assert [item["text"] for item in segments] == ["1. 她跑起来。", "（画外传来笑声）"]
        assert {item["kind"] for item in segments} == {"action"}


class TestEncoding:
    def test_gbk_bytes_decode_with_fallback(self):
        data = "第一集 启程\n张三：走吧。".encode("gbk")
        project = parse_paths([{"name": "第1集.txt", "encoding": "gbk", "data": data}])
        assert project.episodes[0].display_number == 1
        assert project.episodes[0].to_dict()["scenes"][0]["segments"][0]["text"] == "走吧。"
        assert project.warnings == ()

    def test_utf8_bom_bytes_decode(self):
        data = "第一集 启程\n张三：走吧。".encode("utf-8-sig")
        project = parse_paths([{"name": "第1集.txt", "encoding": "utf-8", "data": data}])
        assert project.episodes[0].title == "启程"

    def test_undecodable_bytes_warn_and_keep_byte_count(self):
        project = parse_paths([{"name": "第1集.txt", "data": b"\xff\xfe\xff"}])
        assert project.episodes == ()
        assert [item.to_dict() for item in project.warnings] == [
            {
                "code": "undecodableEncoding",
                "file": "第1集.txt",
                "line": 0,
                "text": "",
                "fallback": "skip",
                "byteCount": 3,
            }
        ]

    def test_path_items_are_read_from_disk(self, tmp_path):
        target = tmp_path / "第2集.txt"
        target.write_text("第二集 进站\n齐安：等等！", encoding="utf-8")
        project = parse_paths([str(target)])
        assert project.episodes[0].display_number == 2
        assert project.roles[0].name == "齐安"


class TestFileOrdering:
    def test_files_sort_by_episode_number_naturally(self):
        files = [
            {"name": "第10集.txt", "text": "第十集 十\n张三：一。"},
            {"name": "第2集.txt", "text": "第二集 二\n张三：二。"},
            {"name": "第1集.txt", "text": "第一集 一\n张三：三。"},
        ]
        project = parse_paths(files)
        assert [item.display_number for item in project.episodes] == [1, 2, 10]

    def test_headerless_files_sort_by_natural_name(self):
        files = [{"name": f"e{index}.txt", "text": f"备注{index}。"} for index in (10, 2, 1)]
        project = parse_paths(files)
        assert [item.to_dict()["scenes"][0]["segments"][0]["text"] for item in project.episodes] == [
            "备注1。",
            "备注2。",
            "备注10。",
        ]

    def test_unnumbered_files_follow_numbered_ones(self):
        files = [
            {"name": "zz.txt", "text": "尾巴。"},
            {"name": "第1集.txt", "text": "第一集 一\n张三：一。"},
        ]
        project = parse_paths(files)
        assert [item.display_number for item in project.episodes] == [1, None]


class TestDocxTables:
    def test_table_dialogues_import_in_cell_row_order(self):
        body = [
            _paragraph("第一集 表格"),
            _paragraph("1-1 街道 外 夜"),
            _table(
                [
                    [["张三"], ["走吧。"]],
                    [["旁白"], ["夜色渐深。"]],
                    [["齐安：等等！"]],
                    [["1"], ["她跑起来。"]],
                ]
            ),
        ]
        project = parse_paths([{"name": "表格.docx", "data": _docx(body)}])
        episode = project.episodes[0].to_dict()
        assert episode["displayNumber"] == 1
        assert episode["scenes"][0]["heading"] == "1-1 街道 外 夜"
        segments = episode["scenes"][0]["segments"]
        assert [(item["kind"], item["text"]) for item in segments] == [
            ("dialogue", "走吧。"),
            ("narration", "夜色渐深。"),
            ("dialogue", "等等！"),
            ("action", "1"),
            ("action", "她跑起来。"),
        ]
        assert segments[1]["label"] == "旁白"
        assert [role["name"] for role in project.to_dict()["roles"]] == ["张三", "齐安"]

    def test_multiline_text_cell_repeats_speaker_per_line(self):
        body = [_table([[["张三"], ["第一句。", "第二句。"]]])]
        project = parse_paths([{"name": "表格.docx", "data": _docx(body)}])
        segments = project.episodes[0].to_dict()["scenes"][0]["segments"]
        assert [(item["kind"], item["text"]) for item in segments] == [
            ("dialogue", "第一句。"),
            ("dialogue", "第二句。"),
        ]
        assert {item["speakerId"] for item in segments} == {"role-001"}

    def test_broken_docx_warns_and_keeps_byte_count(self):
        project = parse_paths([{"name": "坏.docx", "data": b"not-a-zip"}])
        assert project.episodes == ()
        assert [item.to_dict() for item in project.warnings] == [
            {"code": "docxUnreadable", "file": "坏.docx", "line": 0, "text": "", "fallback": "skip", "byteCount": 9}
        ]


class TestDeterminismAndInputSafety:
    def test_repeated_parse_is_stable_and_inputs_untouched(self):
        files = copy.deepcopy(SAMPLE_FILES)
        before = copy.deepcopy(files)
        first = parse_paths(files).to_dict()
        second = parse_paths(files).to_dict()
        assert first == second
        assert files == before

    def test_duplicate_file_entries_are_deterministic(self):
        entry = {"name": "第1集.txt", "text": "第一集 启程\n张三：走吧。"}
        project = parse_paths([entry, entry])
        assert [item.display_number for item in project.episodes] == [1, 1]
        assert [item.episode_id for item in project.episodes] == ["ep-001", "ep-002"]

    def test_missing_fields_raise_domain_error_with_field_path(self):
        with pytest.raises(WritingError) as caught:
            parse_paths([{}])
        assert caught.value.field_path == "files[0].name"

    def test_missing_content_raises_domain_error(self):
        with pytest.raises(WritingError) as caught:
            parse_paths([{"name": "a.txt"}])
        assert caught.value.field_path == "files[0]"

    def test_ambiguous_content_raises_domain_error(self):
        with pytest.raises(WritingError) as caught:
            parse_paths([{"name": "a.txt", "text": "x", "data": b"x"}])
        assert caught.value.field_path == "files[0]"

    def test_missing_path_raises_domain_error(self, tmp_path):
        with pytest.raises(WritingError) as caught:
            parse_paths([str(tmp_path / "不存在.txt")])
        assert caught.value.field_path == "files[0].path"
