"""STYLE-001：美术预设、三张材质对照与锁定选择的纯领域规则。"""

import copy
import hashlib
import json
import math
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


def _clone_json(value):
    _validate_json(value)
    return copy.deepcopy(value)


PRESETS: dict[str, dict[str, Any]] = {
    "anim_cn_3d": {
        "proportions": "三维国漫角色比例，头部略大，关节结构清晰",
        "lighting": {"direction": "左前上方 45 度", "kind": "柔和主光"},
        "palette": ["瓷青", "灯黄", "墨黑", "暖白"],
        "materials": ["瓷釉", "绸缎", "写实布纹"],
        "prompt": "同构图三张材质对照，三维国漫，干净背景，稳定角色比例",
        "exclusions": ["真人摄影", "二维赛璐璐", "文字水印", "多余肢体"],
    }
}


def _canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _fingerprint(preset: str, materials: list[str], template: dict[str, Any]) -> str:
    payload = {"preset": preset, "materials": materials, **template}
    return hashlib.sha256(_canonical(payload).encode("utf-8")).hexdigest()


def _candidate_available(candidate: Any) -> bool:
    if candidate is None:
        return False
    if isinstance(candidate, str):
        return bool(candidate.strip())
    if isinstance(candidate, dict):
        status = candidate.get("status")
        if status in {"failed", "empty", "queued", "generating"}:
            return False
        url = candidate.get("imageUrl", candidate.get("url"))
        return isinstance(url, str) and bool(url.strip())
    return False


def select_style(payload: dict[str, Any]) -> dict[str, Any]:
    """校验预设、材质槽与 selected，返回可锁定的风格选择。"""
    if not isinstance(payload, dict):
        raise DirectorError("invalid_payload", "select_style 需要对象输入", path="$")
    _validate_json(payload)
    if "preset" not in payload:
        raise DirectorError("missing_field", "缺少字段：preset", path="preset")
    preset = payload["preset"]
    if not isinstance(preset, str) or preset not in PRESETS:
        raise DirectorError("unknown_preset", f"未知美术预设：{preset}", path="preset")
    template = PRESETS[preset]

    if "materials" in payload:
        materials = payload["materials"]
        if not isinstance(materials, list) or any(not isinstance(item, str) or not item.strip() for item in materials):
            raise DirectorError("invalid_materials", "materials 必须是材质名数组", path="materials")
    else:
        materials = list(template["materials"])
    if len(materials) != len(template["materials"]):
        raise DirectorError(
            "incomplete_slots",
            "材质槽必须完整填写三张对照",
            path="materials",
            affected_ids=[str(index) for index in range(len(materials))],
        )
    if len(set(materials)) != len(materials):
        raise DirectorError("duplicate_material", "材质槽存在重复材质", path="materials")

    if "selected" not in payload:
        raise DirectorError("missing_field", "缺少字段：selected", path="selected")
    selected = payload["selected"]
    if not isinstance(selected, int) or isinstance(selected, bool) or selected < 0 or selected >= len(materials):
        raise DirectorError(
            "invalid_selection",
            "selected 从 0 起且不能越界",
            path="selected",
            affected_ids=[str(selected)],
        )

    raw_candidates = payload.get("candidates")
    if raw_candidates is None:
        availability = [True] * len(materials)
        image_url: str | None = None
    else:
        if not isinstance(raw_candidates, list) or len(raw_candidates) != len(materials):
            raise DirectorError("invalid_candidates", "candidates 必须与材质槽等长", path="candidates")
        availability = [_candidate_available(item) for item in raw_candidates]
        if not availability[selected]:
            raise DirectorError(
                "empty_candidate",
                "候选 2 返回空图，无法锁定该张",
                path=f"candidates[{selected}]",
                affected_ids=[str(selected)],
            )
        chosen = raw_candidates[selected]
        image_url = chosen if isinstance(chosen, str) else chosen.get("imageUrl", chosen.get("url"))

    if payload.get("locked"):
        # 已锁定项目只回放既有选择，不接受全局模板改写材质。
        previous = payload["locked"]
        if not isinstance(previous, dict) or not isinstance(previous.get("material"), str):
            raise DirectorError("invalid_locked", "locked 必须是已有锁定选择", path="locked")
        return _clone_json(previous)

    effective_template = {
        "proportions": payload.get("proportions", template["proportions"]),
        "lighting": payload.get("lighting", template["lighting"]),
        "palette": payload.get("palette", template["palette"]),
        "prompt": payload.get("prompt", template["prompt"]),
        "exclusions": payload.get("exclusions", template["exclusions"]),
    }
    material = materials[selected]
    return _clone_json(
        {
            "material": material,
            "count": len(materials),
            "locked": True,
            "preset": preset,
            "selected": selected,
            "materials": materials,
            "fingerprint": _fingerprint(preset, materials, effective_template),
            "template": effective_template,
            "candidates": [
                {"index": index, "material": name, "available": availability[index]}
                for index, name in enumerate(materials)
            ],
            "sample": {"material": material, "imageUrl": image_url},
        }
    )


def relock_style(locked: dict[str, Any], template_patch: dict[str, Any]) -> dict[str, Any]:
    """全局模板描述变化后回放已锁定样式，材质与指纹保持原值。"""
    if not isinstance(locked, dict) or not isinstance(locked.get("material"), str):
        raise DirectorError("invalid_locked", "locked 必须是已有锁定选择", path="locked")
    if not isinstance(template_patch, dict):
        raise DirectorError("invalid_template", "template_patch 必须是对象", path="template_patch")
    result = copy.deepcopy(locked)
    result["templateUpdatedExternally"] = bool(template_patch)
    result["newTemplatePreview"] = copy.deepcopy(template_patch)
    return _clone_json(result)
