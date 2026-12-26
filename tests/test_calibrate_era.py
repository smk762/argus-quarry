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


def test_an_empty_held_out_set_reports_none_not_nan():
    """No items at all: every rate is None, so the report is strict JSON (no bare NaN token)."""
    import json

    from argus_quarry.archives import era as E

    labels = [E.label_key("photo", e) for e in E.ERAS]
    prompts = E.PromptSet(labels, np.eye(len(labels), dtype=np.float32), np.zeros(len(labels), np.float32), 100.0)
    p = np.zeros((0, len(labels)), dtype=np.float32)
    out = calibrate_era.assess(p, np.zeros(0, dtype=int), np.zeros(0, dtype=int), prompts)
    assert out["accuracy"] is None and out["balanced_accuracy"] is None and out["within_one_bucket"] is None
    assert all(row["kept"] is None and row["accuracy"] is None for row in out["by_threshold"])
    json.dumps(out, allow_nan=False)


def test_era_calibration_doc_boundary_table_matches_json():
    import json
    import re

    data = json.loads((ROOT / "docs" / "era-calibration.json").read_text(encoding="utf-8"))
    expected = data["calibrated"]["boundary"]["rows_true"]
    doc = (ROOT / "docs" / "era-calibration.md").read_text(encoding="utf-8")
    row_re = re.compile(r"^\|\s*(≤1945|1946-1979|1980-1999|2000-now)\s*\(([\d,]+)\)\s*\|(.+)\|$")
    found: dict[str, tuple[int, list[int]]] = {}
    for line in doc.splitlines():
        if m := row_re.match(line.strip()):
            label = m.group(1).replace("≤", "<=")
            total = int(m.group(2).replace(",", ""))
            cells = [int(c.strip().replace(",", "")) for c in m.group(3).split("|")]
            found[label] = (total, cells)
    assert set(found) == set(expected)
    for label, exp_cells in expected.items():
        total, cells = found[label]
        assert cells == exp_cells, f"row {label}: doc {cells} != json {exp_cells}"
        assert sum(cells) == total, f"row {label}: sum({cells}) != {total}"
