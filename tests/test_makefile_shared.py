"""Makefile shared-check target stays strict against the published manifest."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def test_shared_check_target_does_not_allow_outdated():
    if shutil.which("make") is None:
        pytest.skip("make is not installed")
    result = subprocess.run(
        ["make", "-n", "-f", str(ROOT / "Makefile"), "shared-check"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
        timeout=30,
    )
    assert "sync-shared.mjs" in result.stdout
    assert "--allow-outdated" not in result.stdout
