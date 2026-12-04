"""Era calibration's row reader: a zero embedding must not become NaN."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest

np = pytest.importorskip("numpy")

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("calibrate_era", ROOT / "scripts" / "calibrate_era.py")
calibrate_era = importlib.util.module_from_spec(_spec)
sys.modules["calibrate_era"] = calibrate_era
_spec.loader.exec_module(calibrate_era)


def test_zero_norm_rows_stay_finite(tmp_path):
    path = tmp_path / "rows.npy"
    np.save(path, np.array([[0.0, 0.0, 0.0], [3.0, 0.0, 0.0]], dtype=np.float32))
    out = calibrate_era.Rows([path]).take(np.array([0, 1]))
    assert np.isfinite(out).all()
    assert np.allclose(out[0], 0)
    assert np.allclose(out[1], [1, 0, 0])


def test_balanced_accuracy_counts_an_era_with_zero_recall():
    """An era with samples that is never predicted right scores 0, not NaN; an era with no samples is skipped."""
    from argus_quarry.archives import era as E

    labels = [E.label_key("photo", e) for e in E.ERAS]
    prompts = E.PromptSet(labels, np.eye(len(labels), dtype=np.float32), np.zeros(len(labels), np.float32), 100.0)
    # Two items of era 0 predicted era 0 (recall 1.0); two of era 1 also predicted era 0 (recall 0.0).
    p = np.zeros((4, len(labels)), dtype=np.float32)
    p[:, 0] = 1
    era = np.array([0, 0, 1, 1])
    kind = np.zeros(4, dtype=int)
    out = calibrate_era.assess(p, era, kind, prompts)
    assert out["per_era"][E.ERAS[1]]["recall"] == 0.0
    assert out["per_era"][E.ERAS[2]]["recall"] is None
    assert out["balanced_accuracy"] == 0.5
