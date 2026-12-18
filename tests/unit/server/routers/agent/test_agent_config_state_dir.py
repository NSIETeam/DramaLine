"""state_dir 输入校验：仅接受绝对路径或 ~/ 前缀，拒绝 NUL 字节。"""

import pytest
from fastapi import HTTPException

from server.routers.agent.agent_config import _validated_state_dir


def _t(key: str, **_kwargs) -> str:
    return key


def test_accepts_absolute_and_home_relative() -> None:
    assert _validated_state_dir("  /var/lib/agent  ", _t) == "/var/lib/agent"
    assert _validated_state_dir("~/.codex", _t) == "~/.codex"
    assert _validated_state_dir(None, _t) is None
    assert _validated_state_dir("  ", _t) is None


@pytest.mark.parametrize("value", ["relative/path", "~/x\0", "~", "/tmp/\0x"])
def test_rejects_non_absolute_or_nul(value: str) -> None:
    with pytest.raises(HTTPException) as exc:
        _validated_state_dir(value, _t)
    assert exc.value.status_code == 422
    assert exc.value.detail == "agent_state_dir_absolute"
