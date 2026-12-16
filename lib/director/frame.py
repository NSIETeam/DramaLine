"""FRAME-001：画幅切换复用/复核清单与能力校验的纯领域规则。"""

import copy
import hashlib
import json
import math
from typing import Any


class DirectorError(ValueError):
    """携带错误码、对象 ID 与字段路径的领域错误。"""

    def __init__(self, code, message, *, path=None, affected_ids=None, status=422, media_submissions=0):
        super().__init__(message)
        self.code = code
        self.message = message
        self.path = path
        self.affected_ids = list(affected_ids or [])
        self.status = status
        self.media_submissions = media_submissions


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


RATIOS = ("9:16", "16:9")
MEDIA_KINDS = ("portrait", "shot", "video")
PROFILES: dict[str, dict[str, Any]] = {
    "9:16": {"width": 1080, "height": 1920, "orientation": "portrait", "landscape": False},
    "16:9": {"width": 1920, "height": 1080, "orientation": "landscape", "landscape": True},
}


def output_profile_for_aspect_ratio(ratio: str) -> dict[str, Any]:
    if ratio not in PROFILES:
        raise DirectorError("invalid_aspect_ratio", f"仅接受 9:16 与 16:9：{ratio}", path="aspectRatio")
    return copy.deepcopy(PROFILES[ratio])


def _supported_ratios(payload: dict[str, Any]) -> list[str] | None:
    for key in ("supportedAspectRatios", "modelAspectRatios"):
        if key in payload:
            value = payload[key]
            if not isinstance(value, list) or any(item not in RATIOS for item in value):
                raise DirectorError("invalid_capability", f"{key} 必须是画幅数组", path=key)
            return list(value)
    capabilities = payload.get("capabilities")
    if isinstance(capabilities, dict) and "aspectRatios" in capabilities:
        value = capabilities["aspectRatios"]
        if not isinstance(value, list) or any(item not in RATIOS for item in value):
            raise DirectorError("invalid_capability", "capabilities.aspectRatios 必须是画幅数组", path="capabilities")
        return list(value)
    return None


def plan_frame(payload: Any) -> dict[str, Any]:
    """按精确画幅枚举计算复用项与复核项；同画幅不增加版本，取消切换恢复原计划。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "plan_frame 需要对象输入", path="$")
    _validate_json(payload)
    for field in ("from", "to", "media"):
        if field not in payload:
            raise DirectorError("missing_field", f"缺少字段：{field}", path=field)
    source_ratio = payload["from"]
    target_ratio = payload["to"]
    if source_ratio not in RATIOS:
        raise DirectorError("invalid_aspect_ratio", f"仅接受 9:16 与 16:9：{source_ratio}", path="from")
    if target_ratio not in RATIOS:
        raise DirectorError("invalid_aspect_ratio", f"仅接受 9:16 与 16:9：{target_ratio}", path="to")
    media = payload["media"]
    if not isinstance(media, list) or any(item not in MEDIA_KINDS for item in media):
        raise DirectorError("invalid_media", "media 只能包含 portrait/shot/video", path="media")
    if len(set(media)) != len(media):
        raise DirectorError("duplicate_media", "media 存在重复项", path="media")

    supported = _supported_ratios(payload)
    if supported is not None and target_ratio not in supported:
        orientation = "竖屏" if target_ratio == "9:16" else "横屏"
        raise DirectorError(
            "unsupported_aspect_ratio",
            f"既选模型只支持 {supported}，不支持{orientation} {target_ratio}",
            path="to",
            affected_ids=[target_ratio],
            media_submissions=0,
        )

    revision = payload.get("revision", 0)
    if not isinstance(revision, int) or isinstance(revision, bool) or revision < 0:
        raise DirectorError("invalid_revision", "revision 必须是非负整数", path="revision")
    history = payload.get("history", [])
    if not isinstance(history, list):
        raise DirectorError("invalid_history", "history 必须是数组", path="history")

    changed = source_ratio != target_ratio
    if not changed:
        reuse = list(media)
        review: list[str] = []
    else:
        reuse = [item for item in media if item == "portrait"]
        review = [item for item in media if item in {"shot", "video"}]

    version_increment = 1 if changed else 0
    profile = output_profile_for_aspect_ratio(target_ratio)
    plan = {
        "from": source_ratio,
        "to": target_ratio,
        "reuse": reuse,
        "review": review,
        "landscape": profile["landscape"],
        "changed": changed,
        "versionIncrement": version_increment,
        "revision": revision + version_increment,
        "mediaSubmissions": len(review),
        "profile": profile,
        "history": list(history),
        "restoreOriginal": not changed,
    }
    if "cancel" in payload:
        if not isinstance(payload["cancel"], bool):
            raise DirectorError("invalid_cancel", "cancel 必须是布尔值", path="cancel")
        if payload["cancel"]:
            plan.update(
                {
                    "reuse": [],
                    "review": [],
                    "changed": False,
                    "versionIncrement": 0,
                    "revision": revision,
                    "mediaSubmissions": 0,
                    "landscape": PROFILES[source_ratio]["landscape"],
                    "profile": output_profile_for_aspect_ratio(source_ratio),
                    "to": source_ratio,
                    "restored": True,
                }
            )
    plan["planDigest"] = hashlib.sha256(
        json.dumps(plan, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    return _clone_json(plan)
