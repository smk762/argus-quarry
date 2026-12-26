"""Makefile target behaviour tests."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def test_smoke_target_cleans_up_temp_dir_on_failure(tmp_path):
    if shutil.which("make") is None:
        pytest.skip("make is not installed")
    env = {**os.environ, "TMPDIR": str(tmp_path)}
    result = subprocess.run(
        ["make", "-f", str(ROOT / "Makefile"), "-o", "build", "UV=false", "smoke"],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode != 0
    assert list(tmp_path.iterdir()) == []
