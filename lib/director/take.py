"""TAKE-001：多候选审片、单镜重拍选片与历史选片回退的纯领域规则。

以稳定镜号、内容版本与生成依据定位候选；先保存结果后选择。
选片前核查文件存在性、过期标志、版本一致性与剪辑时长缺口；
失败或选片期间版本/指针变化时回退全部指针并保留旧选择。
迟到结果只加入候选手册与历史，不覆盖导演已选版本；不发起新视频请求。
"""

import copy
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


POINTERS = ("selected", "selectedHash", "scriptPointer", "artifactManifest")


def _parse_candidate(raw, path):
    if not isinstance(raw, dict):
        raise DirectorError("invalid_field", "候选必须是对象", path=path)
    take_id = raw.get("id")
    if not isinstance(take_id, str) or not take_id:
        raise DirectorError("missing_field", "候选缺少非空 id", path=f"{path}.id")
    candidate = {
        "id": take_id,
        "fileExists": raw.get("fileExists", True),
        "stale": raw.get("stale", False),
        "contentVersion": raw.get("contentVersion"),
        "fileHash": raw.get("fileHash"),
        "durationMs": raw.get("durationMs"),
        "clipRange": raw.get("clipRange"),
        "basis": raw.get("basis"),
    }
    if not isinstance(candidate["fileExists"], bool):
        raise DirectorError("invalid_field", "fileExists 必须是布尔值", path=f"{path}.fileExists")
    if not isinstance(candidate["stale"], bool):
        raise DirectorError("invalid_field", "stale 必须是布尔值", path=f"{path}.stale")
    for key in ("contentVersion", "fileHash", "basis"):
        value = candidate[key]
        if value is not None and (not isinstance(value, str) or not value):
            raise DirectorError("invalid_field", f"{key} 必须是非空字符串", path=f"{path}.{key}")
    duration = candidate["durationMs"]
    if duration is not None and (not _is_int(duration) or duration < 0):
        raise DirectorError("invalid_field", "durationMs 必须是非负整数", path=f"{path}.durationMs")
    clip = candidate["clipRange"]
    if clip is not None:
        if (
            not isinstance(clip, list)
            or len(clip) != 2
            or not all(_is_int(item) and item >= 0 for item in clip)
            or clip[1] <= clip[0]
        ):
            raise DirectorError(
                "invalid_field", "clipRange 必须是 [start, end] 且 end > start", path=f"{path}.clipRange"
            )
        candidate["clipRange"] = [clip[0], clip[1]]
    return candidate


def _parse_late(snapshot):
    raw = snapshot.get("lateArrival")
    extra = snapshot.get("lateArrivals")
    items: list[Any] = []
    paths: list[str] = []
    if raw is not None:
        if isinstance(raw, list):
            items.extend(raw)
            paths.extend([f"lateArrival[{index}]" for index in range(len(raw))])
        else:
            items.append(raw)
            paths.append("lateArrival")
    if extra is not None:
        if not isinstance(extra, list):
            raise DirectorError("invalid_field", "lateArrivals 必须是数组", path="lateArrivals")
        items.extend(extra)
        paths.extend([f"lateArrivals[{index}]" for index in range(len(extra))])
    result = []
    seen = set()
    for item, path in zip(items, paths, strict=True):
        if isinstance(item, dict):
            candidate = _parse_candidate(item, path)
            take_id = candidate["id"]
        elif isinstance(item, str) and item:
            take_id = item
            candidate = {
                "id": take_id,
                "fileExists": True,
                "stale": False,
                "contentVersion": None,
                "fileHash": None,
                "durationMs": None,
                "clipRange": None,
                "basis": None,
            }
        else:
            raise DirectorError("invalid_field", "迟到结果必须是候选对象或非空 id", path=path)
        if take_id in seen:
            raise DirectorError("duplicate_take", f"迟到结果重复：{take_id}", path=path, affected_ids=[take_id])
        seen.add(take_id)
        result.append(candidate)
    return result


def choose_take(payload: dict[str, Any]) -> dict[str, Any]:
    """选择或回退单镜候选；迟到镜头只入册不会改变当前选择。"""

    snapshot = _clone_json(payload)
    if not isinstance(snapshot, dict):
        raise DirectorError("invalid_payload", "payload 必须是对象", path="$")
    if "selected" not in snapshot:
        raise DirectorError("missing_field", "缺少 selected", path="selected")
    selected = snapshot["selected"]
    if selected is not None and (not isinstance(selected, str) or not selected):
        raise DirectorError("invalid_field", "selected 必须是非空字符串或 null", path="selected")
    if "choose" not in snapshot:
        raise DirectorError("missing_field", "缺少 choose", path="choose")
    choose = snapshot["choose"]
    if choose is not None and (not isinstance(choose, str) or not choose):
        raise DirectorError("invalid_field", "choose 必须是非空字符串或 null", path="choose")

    expected_selected = snapshot.get("expectedSelected", selected)
    if expected_selected is not None and (not isinstance(expected_selected, str) or not expected_selected):
        raise DirectorError("invalid_field", "expectedSelected 必须是非空字符串或 null", path="expectedSelected")

    shot_id = snapshot.get("shotId")
    if shot_id is not None and (not isinstance(shot_id, str) or not shot_id):
        raise DirectorError("invalid_field", "shotId 必须是非空字符串", path="shotId")
    content_version = snapshot.get("contentVersion")
    if content_version is not None and (not isinstance(content_version, str) or not content_version):
        raise DirectorError("invalid_field", "contentVersion 必须是非空字符串", path="contentVersion")
    expected_version = snapshot.get("expectedVersion")
    current_version = snapshot.get("currentVersion")
    for key, value in (("expectedVersion", expected_version), ("currentVersion", current_version)):
        if value is not None and (not isinstance(value, str) or not value):
            raise DirectorError("invalid_field", f"{key} 必须是非空字符串", path=key)

    candidates_map: dict[str, dict[str, Any]] = {}
    order: list[str] = []
    raw_candidates = snapshot.get("candidates")
    detailed = raw_candidates is not None or "takes" in snapshot
    if detailed:
        raw_list = raw_candidates if raw_candidates is not None else snapshot.get("takes")
        if not isinstance(raw_list, list):
            raise DirectorError("invalid_field", "candidates 必须是数组", path="candidates")
        for index, raw in enumerate(raw_list):
            path = f"candidates[{index}]"
            candidate = _parse_candidate(raw, path)
            if candidate["id"] in candidates_map:
                raise DirectorError(
                    "duplicate_take",
                    f"候选 id 重复：{candidate['id']}",
                    path=f"{path}.id",
                    affected_ids=[candidate["id"]],
                )
            if content_version is not None and candidate["contentVersion"] is not None:
                pass  # 版本不一致在选片校验中判定
            candidates_map[candidate["id"]] = candidate
            order.append(candidate["id"])
        if selected is not None and selected not in candidates_map:
            raise DirectorError(
                "unknown_take", f"旧选择不在候选列表：{selected}", path="selected", affected_ids=[selected]
            )
        if choose is not None and choose not in candidates_map:
            raise DirectorError("unknown_take", f"待选候选不存在：{choose}", path="choose", affected_ids=[choose])
        late_candidates = _parse_late(snapshot)
        for candidate in late_candidates:
            if candidate["id"] in candidates_map:
                raise DirectorError(
                    "duplicate_take",
                    f"迟到结果与已有候选重复：{candidate['id']}",
                    path="lateArrival",
                    affected_ids=[candidate["id"]],
                )
    else:
        late_candidates = _parse_late(snapshot)
        late_by_id = {candidate["id"]: candidate for candidate in late_candidates}
        for take_id in (selected, choose):
            if take_id is None or take_id in candidates_map:
                continue
            if take_id in late_by_id:
                candidates_map[take_id] = late_by_id[take_id]
            else:
                candidates_map[take_id] = {
                    "id": take_id,
                    "fileExists": True,
                    "stale": False,
                    "contentVersion": None,
                    "fileHash": None,
                    "durationMs": None,
                    "clipRange": None,
                    "basis": None,
                }
            order.append(take_id)
        for candidate in late_candidates:
            if candidate["id"] not in candidates_map:
                candidates_map[candidate["id"]] = candidate
                order.append(candidate["id"])
        if selected is not None and selected not in candidates_map:
            raise DirectorError("unknown_take", f"旧选择未知：{selected}", path="selected", affected_ids=[selected])
        if choose is not None and choose not in candidates_map:
            raise DirectorError("unknown_take", f"待选候选不存在：{choose}", path="choose", affected_ids=[choose])

    deliveries = snapshot.get("deliveries", [])
    if not isinstance(deliveries, list):
        raise DirectorError("invalid_field", "deliveries 必须是数组", path="deliveries")

    old_candidate = candidates_map.get(selected) if selected is not None else None
    previous_hash = old_candidate["fileHash"] if old_candidate is not None else None

    warnings: list[str] = []
    rolled_back = False
    rollback_reason = None
    action = "stayed"
    target = selected
    target_hash = previous_hash
    duration_gap = 0
    version_changed = (
        expected_version is not None and current_version is not None and expected_version != current_version
    )

    if choose is None or choose == selected:
        action = "stayed" if choose == selected else "unchanged"
    else:
        candidate = candidates_map[choose]
        failure = None
        if expected_selected is not None and selected is not None and expected_selected != selected:
            failure = "selection_conflict"
        elif version_changed:
            failure = "version_changed"
        elif candidate["stale"]:
            failure = "stale_candidate"
        elif not candidate["fileExists"]:
            failure = "file_missing"
        elif (
            content_version is not None
            and candidate["contentVersion"] is not None
            and candidate["contentVersion"] != content_version
        ):
            failure = "version_changed"
        if failure is not None:
            rolled_back = True
            rollback_reason = failure
            action = "rolled_back"
            target = selected
            target_hash = previous_hash
            warnings.append(failure)
        else:
            action = "switched"
            target = choose
            target_hash = candidate["fileHash"]
            clip = candidate["clipRange"]
            if clip is not None and candidate["durationMs"] is not None:
                required_ms = clip[1] - clip[0]
                if candidate["durationMs"] < required_ms:
                    duration_gap = required_ms - candidate["durationMs"]
                    warnings.append("duration_gap")

    # 迟到结果只加入候选与历史，绝不覆盖刚确定的选片
    available = [take_id for take_id in order]
    late_ids: list[str] = []
    for candidate in late_candidates:
        late_ids.append(candidate["id"])
        if candidate["id"] not in available:
            available.append(candidate["id"])
        candidates_map.setdefault(candidate["id"], candidate)

    take_history: list[str] = []
    for take_id in available:
        if take_id not in take_history:
            take_history.append(take_id)

    return {
        "selected": target,
        "available": available,
        "newVideoRequests": 0,
        "previousSelected": selected,
        "selectedHash": target_hash,
        "previousHash": previous_hash,
        "expectedSelected": expected_selected,
        "action": action,
        "rolledBack": rolled_back,
        "rollbackReason": rollback_reason,
        "rolledBackPointers": list(POINTERS) if rolled_back else [],
        "retainedSelection": selected if rolled_back else None,
        "warnings": warnings,
        "durationGapMs": duration_gap,
        "lateArrival": late_ids[0] if late_ids else None,
        "lateArrivals": late_ids,
        "lateArrivalExcludedFromSelection": bool(late_ids),
        "takeHistory": take_history,
        "deliveries": copy.deepcopy(deliveries),
        "historicalDownloadsAvailable": True,
        "historyPreserved": True,
        "shotId": shot_id,
        "contentVersion": content_version,
        "providerCalls": 0,
        "paidRequests": {"image": 0, "video": 0, "audio": 0},
    }
