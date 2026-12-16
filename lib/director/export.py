"""EXPORT-001：三集连续性复核与逐集交付计划（MP4/字幕/原片/分轨/剪映）的纯规则。

按集冻结时间线修订与素材版本，逐条比对跨集末态/初态，检查来源、媒体可读性
与分轨齐备；独立汇总 ready / retry / blocked。任何缺件都不发布整剧完成标志，
失败项标出相对路径与镜号；导出失败只需重导出（不重新生成视频）。
替换第二集字幕只改变第二集摘要，第一、三集媒体与原片摘要保持一致。
纯函数：不写盘、不调用成片服务/网络、不计费。
"""

import copy
import hashlib
import json
import math
from typing import Any


class DirectorError(ValueError):
    """携带错误码、对象 ID 与字段路径的领域错误。"""

    def __init__(self, code, message, *, path=None, affected_ids=None, status=422, provider_calls=0):
        super().__init__(message)
        self.code = code
        self.message = message
        self.path = path
        self.affected_ids = list(affected_ids or [])
        self.status = status
        self.provider_calls = provider_calls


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
    _validate_json(value)
    return copy.deepcopy(value)


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


FORMATS = {
    "9:16": {"width": 1080, "height": 1920, "orientation": "portrait"},
    "16:9": {"width": 1920, "height": 1080, "orientation": "landscape"},
}
REQUIRED_STEMS = ("dialogue", "background", "music")
DELIVERABLE_FILES = ("mp4", "srt", "original", "stems_wav", "jianying_draft", "manifest")
CONTINUITY_FIELDS = ("characters", "costumes", "props", "time")


def _episode_number(raw, path):
    if _is_int(raw) and raw >= 1:
        return raw, {}
    if isinstance(raw, dict):
        number = raw.get("episode", raw.get("id"))
        if not isinstance(number, int) or isinstance(number, bool) or number < 1:
            raise DirectorError("missing_field", "集缺少正整数 episode", path=f"{path}.episode")
        return number, raw
    raise DirectorError("invalid_field", "集项必须是正整数或对象", path=path)


def _parse_asset_issue(raw, path, episode):
    if isinstance(raw, str):
        if not raw:
            raise DirectorError("invalid_field", "路径不能为空", path=path)
        return {"kind": "artifact", "relativePath": raw, "shotId": None, "reason": "missing_artifact"}
    if not isinstance(raw, dict):
        raise DirectorError("invalid_field", "缺件项必须是路径或对象", path=path)
    kind = raw.get("kind", "artifact")
    if not isinstance(kind, str) or not kind:
        raise DirectorError("invalid_field", "kind 必须是非空字符串", path=f"{path}.kind")
    relative_path = raw.get("relativePath", raw.get("path"))
    if not isinstance(relative_path, str) or not relative_path:
        raise DirectorError("missing_field", "缺件项缺少 relativePath", path=f"{path}.relativePath")
    shot_id = raw.get("shotId")
    if shot_id is not None and (not isinstance(shot_id, (str, int)) or isinstance(shot_id, bool)):
        raise DirectorError("invalid_field", "shotId 必须是字符串或整数", path=f"{path}.shotId")
    reason = raw.get("reason")
    if reason is not None and not isinstance(reason, str):
        raise DirectorError("invalid_field", "reason 必须是字符串", path=f"{path}.reason")
    if reason is None:
        if kind in ("audio", "reference_audio", "referenceAudio", "voice", "track"):
            reason = "reference_audio_missing"
        else:
            reason = "missing_artifact"
    return {
        "kind": kind,
        "relativePath": relative_path,
        "shotId": shot_id,
        "reason": reason,
        "episode": episode,
    }


def _digest(episode_data):
    basis = {
        "episode": episode_data["episode"],
        "timelineRevision": episode_data["timelineRevision"],
        "assetVersion": episode_data["assetVersion"],
        "source": episode_data["source"],
        "media": episode_data["mediaEvidence"],
        "subtitles": episode_data["subtitles"],
        "stems": episode_data["stems"],
    }
    return hashlib.sha256(json.dumps(basis, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def plan_delivery(payload: dict[str, Any]) -> dict[str, Any]:
    """生成逐集交付、重试与阻塞清单；不发布不完整成功标志。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    if "episodes" not in snapshot:
        raise DirectorError("missing_field", "缺少 episodes", path="episodes")
    raw_episodes = snapshot["episodes"]
    if not isinstance(raw_episodes, list):
        raise DirectorError("invalid_field", "episodes 必须是数组", path="episodes")
    if "format" not in snapshot:
        raise DirectorError("missing_field", "缺少 format", path="format")
    fmt = snapshot["format"]
    if not isinstance(fmt, str) or fmt not in FORMATS:
        raise DirectorError("invalid_format", f"不支持的画幅：{fmt}", path="format", affected_ids=[str(fmt)])
    profile = dict(FORMATS[fmt])

    episodes = []
    seen = set()
    for index, raw in enumerate(raw_episodes):
        path = f"episodes[{index}]"
        number, data = _episode_number(raw, path)
        if number in seen:
            raise DirectorError("duplicate_episode", f"集号重复：{number}", path=path, affected_ids=[number])
        seen.add(number)
        episodes.append((number, data, path))

    failed_export_raw = snapshot.get("failedExport", [])
    if not isinstance(failed_export_raw, list):
        raise DirectorError("invalid_field", "failedExport 必须是数组", path="failedExport")
    failed_export = set()
    for index, item in enumerate(failed_export_raw):
        if not _is_int(item):
            raise DirectorError("invalid_field", "failedExport 项必须是集号", path=f"failedExport[{index}]")
        if item not in seen:
            raise DirectorError(
                "unknown_episode",
                f"failedExport 包含未知集：{item}",
                path=f"failedExport[{index}]",
                affected_ids=[item],
            )
        if item in failed_export:
            raise DirectorError(
                "duplicate_episode",
                f"failedExport 集号重复：{item}",
                path=f"failedExport[{index}]",
                affected_ids=[item],
            )
        failed_export.add(item)

    previous_deliveries = snapshot.get("previousDeliveries", [])
    if not isinstance(previous_deliveries, list):
        raise DirectorError("invalid_field", "previousDeliveries 必须是数组", path="previousDeliveries")

    parsed = []
    for number, data, path in episodes:
        timeline_revision = data.get("timelineRevision", 1)
        if not (
            (isinstance(timeline_revision, int) and not isinstance(timeline_revision, bool))
            or isinstance(timeline_revision, str)
        ):
            raise DirectorError("invalid_field", "timelineRevision 必须是整数或字符串", path=f"{path}.timelineRevision")
        frozen_revision = data.get("frozenRevision", timeline_revision)
        if not (
            (isinstance(frozen_revision, int) and not isinstance(frozen_revision, bool))
            or isinstance(frozen_revision, str)
        ):
            raise DirectorError("invalid_field", "frozenRevision 必须是整数或字符串", path=f"{path}.frozenRevision")
        asset_version = data.get("assetVersion", "v1")
        if not isinstance(asset_version, str) or not asset_version:
            raise DirectorError("invalid_field", "assetVersion 必须是非空字符串", path=f"{path}.assetVersion")
        source = data.get("source", "original")
        if source is None:
            source = ""
        if not isinstance(source, str):
            raise DirectorError("invalid_field", "source 必须是字符串", path=f"{path}.source")
        subtitles = data.get("subtitles", "")
        if not isinstance(subtitles, str):
            raise DirectorError("invalid_field", "subtitles 必须是字符串", path=f"{path}.subtitles")

        issues: list[dict[str, Any]] = []
        if frozen_revision != timeline_revision:
            issues.append(
                {
                    "episode": number,
                    "kind": "timeline",
                    "reason": "timeline_revision_changed",
                    "relativePath": None,
                    "shotId": data.get("shotId"),
                }
            )
        if "source" in data and not source:
            issues.append(
                {
                    "episode": number,
                    "kind": "source",
                    "reason": "missing_source",
                    "relativePath": data.get("relativePath"),
                    "shotId": data.get("shotId"),
                }
            )

        media_evidence = []
        raw_media = data.get("media", [])
        if not isinstance(raw_media, list):
            raise DirectorError("invalid_field", "media 必须是数组", path=f"{path}.media")
        for m_index, item in enumerate(raw_media):
            m_path = f"{path}.media[{m_index}]"
            if not isinstance(item, dict):
                raise DirectorError("invalid_field", "媒体项必须是对象", path=m_path)
            kind = item.get("kind", "media")
            if not isinstance(kind, str) or not kind:
                raise DirectorError("invalid_field", "媒体 kind 必须是非空字符串", path=f"{m_path}.kind")
            rel = item.get("relativePath", item.get("path"))
            if not isinstance(rel, str) or not rel:
                raise DirectorError("missing_field", "媒体项缺少 relativePath", path=f"{m_path}.relativePath")
            readable = item.get("readable", True)
            exists = item.get("exists", True)
            if not isinstance(readable, bool) or not isinstance(exists, bool):
                raise DirectorError("invalid_field", "readable/exists 必须是布尔值", path=f"{m_path}.readable")
            shot_id = item.get("shotId")
            if shot_id is not None and (not isinstance(shot_id, (str, int)) or isinstance(shot_id, bool)):
                raise DirectorError("invalid_field", "shotId 必须是字符串或整数", path=f"{m_path}.shotId")
            media_evidence.append(
                {"kind": kind, "relativePath": rel, "shotId": shot_id, "readable": readable, "exists": exists}
            )
            if not exists or not readable:
                reason = (
                    "media_unreadable"
                    if exists and not readable
                    else (
                        "reference_audio_missing"
                        if kind in ("audio", "reference_audio", "referenceAudio", "voice", "track")
                        else "missing_artifact"
                    )
                )
                issues.append(
                    {
                        "episode": number,
                        "kind": kind,
                        "reason": reason,
                        "relativePath": rel,
                        "shotId": shot_id,
                    }
                )

        raw_missing = data.get("missingArtifacts", [])
        if not isinstance(raw_missing, list):
            raise DirectorError("invalid_field", "missingArtifacts 必须是数组", path=f"{path}.missingArtifacts")
        for index, item in enumerate(raw_missing):
            issues.append(_parse_asset_issue(item, f"{path}.missingArtifacts[{index}]", number))

        raw_stems = data.get("stems")
        stems_list: list[str] = list(REQUIRED_STEMS)
        if raw_stems is not None:
            if not isinstance(raw_stems, list) or any(not isinstance(item, str) or not item for item in raw_stems):
                raise DirectorError("invalid_field", "stems 必须是字符串数组", path=f"{path}.stems")
            stems_list = list(raw_stems)
            for stem in REQUIRED_STEMS:
                if stem not in stems_list:
                    base = data.get("relativePath") or f"audio/ep{number}"
                    issues.append(
                        {
                            "episode": number,
                            "kind": "stem",
                            "stem": stem,
                            "reason": "missing_stem",
                            "relativePath": f"{base}/{stem}.wav",
                            "shotId": data.get("shotId"),
                        }
                    )
        stems_complete = data.get("stemsComplete", True)
        if not isinstance(stems_complete, bool):
            raise DirectorError("invalid_field", "stemsComplete 必须是布尔值", path=f"{path}.stemsComplete")
        if not stems_complete:
            base = data.get("relativePath") or f"audio/ep{number}"
            issues.append(
                {
                    "episode": number,
                    "kind": "stem",
                    "reason": "stems_incomplete",
                    "relativePath": f"{base}/stems",
                    "shotId": data.get("shotId"),
                }
            )

        parsed.append(
            {
                "episode": number,
                "timelineRevision": timeline_revision,
                "frozenRevision": frozen_revision,
                "assetVersion": asset_version,
                "source": source if source else "original",
                "sourceExplicitMissing": "source" in data and not source,
                "subtitles": subtitles,
                "mediaEvidence": media_evidence,
                "stems": stems_list,
                "startState": data.get("startState"),
                "endState": data.get("endState"),
                "exportFailed": bool(data.get("exportFailed", False)),
                "shotId": data.get("shotId"),
                "issues": issues,
            }
        )

    # 跨集连续性：逐条比对上一集末态与下一集初态
    for index in range(1, len(parsed)):
        previous = parsed[index - 1]
        current = parsed[index]
        prev_state = previous.get("endState")
        cur_state = current.get("startState")
        if not isinstance(prev_state, dict) or not isinstance(cur_state, dict):
            continue
        fields = list(CONTINUITY_FIELDS) + [key for key in prev_state if key not in CONTINUITY_FIELDS]
        for key in fields:
            if key not in prev_state and key not in cur_state:
                continue
            if prev_state.get(key) != cur_state.get(key):
                current["issues"].append(
                    {
                        "episode": current["episode"],
                        "kind": "continuity",
                        "reason": "continuity_mismatch",
                        "field": key,
                        "expected": copy.deepcopy(prev_state.get(key)),
                        "actual": copy.deepcopy(cur_state.get(key)),
                        "relativePath": None,
                        "shotId": current.get("shotId"),
                    }
                )

    digests = {item["episode"]: _digest(item) for item in parsed}
    ready: list[int] = []
    retry: list[int] = []
    blocked: list[int] = []
    issues_all: list[dict[str, Any]] = []
    statuses: dict[str, str] = {}
    deliverables: dict[int, list[str]] = {}
    manifests: list[dict[str, Any]] = []
    frozen: dict[str, dict[str, Any]] = {}

    for item in parsed:
        number = item["episode"]
        if item["issues"]:
            status = "blocked"
            blocked.append(number)
            statuses[str(number)] = status
            issues_all.extend(item["issues"])
        elif item["exportFailed"] or number in failed_export:
            status = "retry"
            retry.append(number)
            statuses[str(number)] = status
        else:
            status = "ready"
            ready.append(number)
            statuses[str(number)] = status
            deliverables[number] = list(DELIVERABLE_FILES)
            manifests.append(
                {
                    "episode": number,
                    "format": fmt,
                    "profile": profile,
                    "digest": digests[number],
                    "timelineRevision": item["timelineRevision"],
                    "assetVersion": item["assetVersion"],
                    "files": list(DELIVERABLE_FILES),
                }
            )
        frozen[str(number)] = {
            "timelineRevision": item["frozenRevision"],
            "assetVersion": item["assetVersion"],
            "digest": digests[number],
        }

    complete = bool(parsed) and not retry and not blocked and len(ready) == len(parsed)
    retry_actions = {str(number): "re_export_only" for number in retry}

    return {
        "ready": ready,
        "retry": retry,
        "blocked": blocked,
        "issues": issues_all,
        "statuses": statuses,
        "complete": complete,
        "allComplete": complete,
        "wholeDramaComplete": complete,
        "regenerateVideo": False,
        "reuseExistingTakes": True,
        "retryActions": retry_actions,
        "retryRequiresVideo": False,
        "newVideoCalls": 0,
        "format": fmt,
        "profile": profile,
        "outputProfile": profile,
        "deliverables": deliverables,
        "deliverableFiles": list(DELIVERABLE_FILES),
        "manifests": manifests,
        "manifest": manifests,
        "digests": digests,
        "frozen": frozen,
        "jianyingDrafts": [number for number in ready],
        "publishedEpisodes": list(ready),
        "preservedEpisodes": list(ready),
        "preservedDeliveries": copy.deepcopy(previous_deliveries),
        "historyPreserved": True,
        "failedEpisodesPreserved": True,
        "decodeMode": "independent",
        "providerCalls": 0,
        "paidRequests": {"image": 0, "video": 0, "audio": 0},
    }
