"""STUDY-001 语料索引模型：parse_entry 校验口径、来源分级与 query_entries 检索。"""

import copy
import json

import pytest

from lib.study.index import CorpusEntryError, load_entries, parse_entry, query_entries

SAMPLE_INPUT = {
    "entryId": "corpus-0142",
    "workType": "breakdown",
    "sourceGrade": "structureNotes",
    "subjectKind": "scene",
    "subjectName": "首集开场对峙",
    "publishedOn": "2025-06-30",
    "coveredEpisodes": [1, 2],
    "isFullScript": False,
}

SAMPLE_EXPECTED = {
    "entryId": "corpus-0142",
    "sourceGrade": "structureNotes",
    "isFullScript": False,
    "coveredEpisodes": [1, 2],
}


class TestParseEntrySample:
    def test_matches_the_ticket_sample_expected(self) -> None:
        result = parse_entry(SAMPLE_INPUT)
        for key, expected in SAMPLE_EXPECTED.items():
            assert result[key] == expected

    def test_expected_field_types(self) -> None:
        result = parse_entry(SAMPLE_INPUT)
        assert isinstance(result["entryId"], str)
        assert isinstance(result["sourceGrade"], str)
        assert isinstance(result["isFullScript"], bool)
        assert result["isFullScript"] is False
        assert isinstance(result["coveredEpisodes"], list)
        for episode in result["coveredEpisodes"]:
            assert isinstance(episode, int)
            assert not isinstance(episode, bool)
        assert result["schemaVersion"] == 1

    def test_carries_drama_genre_character_scene_search_keys(self) -> None:
        kinds = []
        for kind in ("series", "genre", "character", "scene"):
            entry = parse_entry({**SAMPLE_INPUT, "subjectKind": kind, "subjectName": f"{kind}-name"})
            kinds.append((entry["subjectKind"], entry["subjectName"]))
        assert kinds == [
            ("series", "series-name"),
            ("genre", "genre-name"),
            ("character", "character-name"),
            ("scene", "scene-name"),
        ]


class TestBreakdownIsNeverFullScript:
    def test_rejects_full_script_claim_on_structure_notes(self) -> None:
        with pytest.raises(CorpusEntryError) as exc_info:
            parse_entry({**SAMPLE_INPUT, "isFullScript": True})
        assert exc_info.value.object_id == "corpus-0142"
        assert exc_info.value.field_path == "isFullScript"

    def test_missing_flag_stays_false_for_structure_notes(self) -> None:
        payload = {key: value for key, value in SAMPLE_INPUT.items() if key != "isFullScript"}
        assert parse_entry(payload)["isFullScript"] is False

    def test_other_grades_keep_their_declared_flag(self) -> None:
        entry = parse_entry({**SAMPLE_INPUT, "sourceGrade": "unknown", "isFullScript": True})
        assert entry["isFullScript"] is True


class TestSourceGradeGate:
    @pytest.mark.parametrize("bad", [None, "", "bogus", 5, "structurenotes"])
    def test_missing_or_out_of_range_source_grade_is_rejected(self, bad: object) -> None:
        payload = {key: value for key, value in SAMPLE_INPUT.items() if key != "sourceGrade"}
        payload["sourceGrade"] = bad
        with pytest.raises(CorpusEntryError) as exc_info:
            parse_entry(payload)
        assert exc_info.value.object_id == "corpus-0142"
        assert exc_info.value.field_path == "sourceGrade"

    @pytest.mark.parametrize("grade", ["structureNotes", "partialText", "methodology", "audienceSample", "unknown"])
    def test_all_grades_are_accepted(self, grade: str) -> None:
        entry = parse_entry({**SAMPLE_INPUT, "sourceGrade": grade, "isFullScript": False})
        assert entry["sourceGrade"] == grade

    def test_unknown_records_missing_grade_information(self) -> None:
        entry = parse_entry({**SAMPLE_INPUT, "sourceGrade": "unknown"})
        assert entry["sourceGrade"] == "unknown"
        assert parse_entry(entry) == entry


class TestMissingFieldsRecordUnknown:
    def test_missing_enums_and_date_degrade_without_guessing(self) -> None:
        entry = parse_entry({"entryId": "corpus-0001", "sourceGrade": "methodology"})
        assert entry["workType"] == "unknown"
        assert entry["subjectKind"] == "unknown"
        assert entry["subjectName"] == "unknown"
        assert entry["publishedOn"] == "unknown"
        assert entry["coveredEpisodes"] == []
        assert entry["isFullScript"] is False
        assert entry["sourcePath"] is None

    def test_null_values_degrade_like_missing(self) -> None:
        entry = parse_entry(
            {
                "entryId": "corpus-0002",
                "sourceGrade": "partialText",
                "workType": None,
                "subjectKind": None,
                "subjectName": None,
                "publishedOn": None,
                "coveredEpisodes": None,
                "sourcePath": None,
            }
        )
        assert entry["workType"] == "unknown"
        assert entry["subjectKind"] == "unknown"
        assert entry["subjectName"] == "unknown"
        assert entry["publishedOn"] == "unknown"
        assert entry["coveredEpisodes"] == []
        assert entry["sourcePath"] is None

    def test_unknown_published_date_is_accepted_and_kept(self) -> None:
        assert parse_entry({**SAMPLE_INPUT, "publishedOn": "unknown"})["publishedOn"] == "unknown"


class TestFieldErrorsCarryObjectIdAndPath:
    @pytest.mark.parametrize(
        ("patch", "field_path"),
        [
            ({"entryId": ""}, "entryId"),
            ({"entryId": 7}, "entryId"),
            ({"workType": 5}, "workType"),
            ({"subjectKind": "show"}, "subjectKind"),
            ({"subjectName": 7}, "subjectName"),
            ({"publishedOn": "2025-6-30"}, "publishedOn"),
            ({"publishedOn": "2025-02-30"}, "publishedOn"),
            ({"publishedOn": 20250630}, "publishedOn"),
            ({"coveredEpisodes": "1,2"}, "coveredEpisodes"),
            ({"coveredEpisodes": [0]}, "coveredEpisodes[0]"),
            ({"coveredEpisodes": [1, "2"]}, "coveredEpisodes[1]"),
            ({"coveredEpisodes": [1.5]}, "coveredEpisodes[0]"),
            ({"isFullScript": 1}, "isFullScript"),
            ({"sourcePath": 7}, "sourcePath"),
            ({"schemaVersion": 2}, "schemaVersion"),
        ],
    )
    def test_invalid_values_report_field_path(self, patch: dict, field_path: str) -> None:
        with pytest.raises(CorpusEntryError) as exc_info:
            parse_entry({**SAMPLE_INPUT, **patch})
        assert exc_info.value.field_path == field_path

    def test_valid_values_keep_object_id_on_other_field_errors(self) -> None:
        with pytest.raises(CorpusEntryError) as exc_info:
            parse_entry({**SAMPLE_INPUT, "coveredEpisodes": [1, "2"]})
        assert exc_info.value.object_id == "corpus-0142"

    def test_missing_entry_id_reports_unknown_object(self) -> None:
        with pytest.raises(CorpusEntryError) as exc_info:
            parse_entry({"sourceGrade": "methodology"})
        assert exc_info.value.object_id == "unknown"
        assert exc_info.value.field_path == "entryId"

    def test_non_object_payload_is_rejected(self) -> None:
        with pytest.raises(CorpusEntryError) as exc_info:
            parse_entry(["corpus-0142"])
        assert exc_info.value.field_path == "payload"


class TestPurityAndStability:
    def test_parsing_never_mutates_the_payload(self) -> None:
        payload = {**SAMPLE_INPUT, "coveredEpisodes": [1, 2]}
        before = copy.deepcopy(payload)
        parse_entry(payload)
        assert payload == before

    def test_repeated_parsing_is_stable_and_returns_new_objects(self) -> None:
        first = parse_entry(SAMPLE_INPUT)
        second = parse_entry(SAMPLE_INPUT)
        assert first == second
        assert first is not second
        assert first["coveredEpisodes"] is not SAMPLE_INPUT["coveredEpisodes"]

    def test_unknown_fields_are_preserved_and_round_trip(self) -> None:
        entry = parse_entry({**SAMPLE_INPUT, "note": "脱敏样例"})
        assert entry["note"] == "脱敏样例"
        assert parse_entry(entry) == entry


class TestQueryEntries:
    @pytest.fixture
    def entries(self) -> list[dict]:
        return [
            parse_entry(
                {
                    "entryId": "corpus-0001",
                    "workType": "breakdown",
                    "sourceGrade": "structureNotes",
                    "subjectKind": "series",
                    "subjectName": "《雾港》",
                    "publishedOn": "2025-06-30",
                    "coveredEpisodes": [1, 2, 3],
                    "isFullScript": False,
                }
            ),
            parse_entry(
                {
                    "entryId": "corpus-0002",
                    "workType": "breakdown",
                    "sourceGrade": "partialText",
                    "subjectKind": "genre",
                    "subjectName": "都市悬疑",
                    "coveredEpisodes": [1],
                    "isFullScript": False,
                }
            ),
            parse_entry(
                {
                    "entryId": "corpus-0003",
                    "workType": "breakdown",
                    "sourceGrade": "audienceSample",
                    "subjectKind": "character",
                    "subjectName": "林晚",
                    "isFullScript": False,
                }
            ),
            parse_entry(dict(SAMPLE_INPUT)),
        ]

    def test_filters_by_subject_kind(self, entries: list[dict]) -> None:
        matched = query_entries(entries, {"subjectKind": "scene"})
        assert [entry["entryId"] for entry in matched] == ["corpus-0142"]

    def test_filters_by_drama_genre_character_scene_aliases(self, entries: list[dict]) -> None:
        assert [entry["entryId"] for entry in query_entries(entries, {"series": "《雾港》"})] == ["corpus-0001"]
        assert [entry["entryId"] for entry in query_entries(entries, {"genre": "都市悬疑"})] == ["corpus-0002"]
        assert [entry["entryId"] for entry in query_entries(entries, {"character": "林晚"})] == ["corpus-0003"]
        assert [entry["entryId"] for entry in query_entries(entries, {"scene": "首集开场对峙"})] == ["corpus-0142"]

    def test_filters_combine_as_intersection(self, entries: list[dict]) -> None:
        matched = query_entries(entries, {"subjectKind": "series", "subjectName": "《雾港》"})
        assert [entry["entryId"] for entry in matched] == ["corpus-0001"]
        assert query_entries(entries, {"series": "《雾港》", "subjectName": "林晚"}) == []

    def test_empty_filters_return_all_in_order(self, entries: list[dict]) -> None:
        assert [entry["entryId"] for entry in query_entries(entries, {})] == [
            "corpus-0001",
            "corpus-0002",
            "corpus-0003",
            "corpus-0142",
        ]

    def test_no_match_returns_empty_list_without_fabricating(self, entries: list[dict]) -> None:
        assert query_entries(entries, {"genre": "科幻"}) == []

    @pytest.mark.parametrize(
        ("filters", "field_path"),
        [
            ({"bogus": "x"}, "filters.bogus"),
            ({"subjectKind": "show"}, "filters.subjectKind"),
            ({"subjectKind": 5}, "filters.subjectKind"),
            ({"subjectName": ""}, "filters.subjectName"),
            ({"scene": ""}, "filters.scene"),
            ({"series": 7}, "filters.series"),
        ],
    )
    def test_rejects_unknown_keys_and_bad_values(self, entries: list[dict], filters: dict, field_path: str) -> None:
        with pytest.raises(CorpusEntryError) as exc_info:
            query_entries(entries, filters)
        assert exc_info.value.object_id == "filters"
        assert exc_info.value.field_path == field_path

    def test_rejects_non_object_filters(self, entries: list[dict]) -> None:
        with pytest.raises(CorpusEntryError) as exc_info:
            query_entries(entries, ["series"])
        assert exc_info.value.field_path == "filters"

    def test_query_is_pure_and_repeated_results_match(self, entries: list[dict]) -> None:
        before = copy.deepcopy(entries)
        first = query_entries(entries, {"character": "林晚"})
        second = query_entries(entries, {"character": "林晚"})
        assert entries == before
        assert first == second


class TestLoadEntries:
    def test_reads_external_corpus_directory_in_stable_order(self, tmp_path) -> None:
        (tmp_path / "corpus-0002.json").write_text(
            json.dumps({**SAMPLE_INPUT, "entryId": "corpus-0002"}, ensure_ascii=False), encoding="utf-8"
        )
        (tmp_path / "corpus-0001.json").write_text(
            json.dumps({**SAMPLE_INPUT, "entryId": "corpus-0001"}, ensure_ascii=False), encoding="utf-8"
        )
        first = load_entries(tmp_path)
        second = load_entries(tmp_path)
        assert [entry["entryId"] for entry in first] == ["corpus-0001", "corpus-0002"]
        assert first == second

    def test_missing_corpus_directory_is_reported(self, tmp_path) -> None:
        with pytest.raises(CorpusEntryError) as exc_info:
            load_entries(tmp_path / "missing")
        assert exc_info.value.field_path == "corpusDir"

    def test_invalid_entry_reports_file_and_entry_id(self, tmp_path) -> None:
        (tmp_path / "corpus-9000.json").write_text(
            json.dumps({**SAMPLE_INPUT, "entryId": "corpus-9000", "sourceGrade": "bogus"}, ensure_ascii=False),
            encoding="utf-8",
        )
        with pytest.raises(CorpusEntryError) as exc_info:
            load_entries(tmp_path)
        assert exc_info.value.object_id == "corpus-9000"
        assert exc_info.value.field_path == "sourceGrade"

    def test_duplicate_entry_ids_are_rejected(self, tmp_path) -> None:
        for name in ("corpus-0001.json", "corpus-0002.json"):
            (tmp_path / name).write_text(json.dumps(dict(SAMPLE_INPUT), ensure_ascii=False), encoding="utf-8")
        with pytest.raises(CorpusEntryError) as exc_info:
            load_entries(tmp_path)
        assert exc_info.value.object_id == "corpus-0142"
        assert exc_info.value.field_path == "entryId"

    def test_non_object_file_is_rejected(self, tmp_path) -> None:
        (tmp_path / "corpus-0001.json").write_text(json.dumps([1, 2], ensure_ascii=False), encoding="utf-8")
        with pytest.raises(CorpusEntryError) as exc_info:
            load_entries(tmp_path)
        assert exc_info.value.object_id == "corpus-0001.json"
        assert exc_info.value.field_path == "payload"
