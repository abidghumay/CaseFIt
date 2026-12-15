"""Regression tests using SI inputs, independent of generated example files."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import numpy as np
from numba import get_num_threads, set_num_threads

from runner import solve


def gallery():
    return dict(widthM=12, heightM=8, speedMs=.08, effectiveViscosityM2S=.02,
                west=dict(centreM=4, widthM=2), east=dict(centreM=4, widthM=2),
                north=dict(centreM=9, widthM=2),
                obstacles=[dict(xM=6, yM=4, widthM=1.4, depthM=1, rotationDeg=0)])


class RunnerTest(unittest.TestCase):
    def test_repeated_lattice_is_not_refinement(self):
        import refine
        with self.assertRaisesRegex(ValueError, "distinct|finer"):
            refine.refine(dict(**gallery(), snapshotId="mesh"), [.1, .1-1e-11, .1-2e-11], limit=200)

    def test_each_obstacle_must_resolve_even_when_area_errors_cancel(self):
        # Two rectangles with opposite width errors share the correct total.
        spec = gallery()
        spec["obstacles"] = [dict(xM=3, yM=4, widthM=.84, depthM=1, rotationDeg=0),
                             dict(xM=7, yM=4, widthM=.76, depthM=1, rotationDeg=0)]
        field = solve(spec, .1, limit=200)
        self.assertAlmostEqual(sum(field["solid"])*.01, 1.6)
        self.assertGreater(field["diagnostics"].get("maxObstacleAreaError",0), .05)
        self.assertIn("maxCentroidErrorM",field["diagnostics"])

    def test_mesh_budget_and_nonconvergence_never_certify_a_field(self):
        import refine
        spec = dict(**gallery(), snapshotId="mesh-test")
        r = refine.refine(spec, [.125, .1, .08], limit=200)
        self.assertEqual(r["status"], "mesh_unresolved")
        self.assertNotIn("uMs", r)
        self.assertTrue(r["refinement"]["reason"])
        with self.assertRaises(ValueError):
            refine.refine(spec, [.125, .125, .1])

    def test_mesh_comparison_detects_flow_reversal_and_ignores_solids(self):
        import refine
        a = dict(nx=2, ny=1, dxM=1., uMs=[1.,0.], vMs=[0.,0.], solid=[False,True])
        b = dict(nx=4, ny=2, dxM=.5, uMs=[-1.,-1.,0.,0.]*2, vMs=[0.]*8, solid=[False]*8)
        self.assertAlmostEqual(refine.relative_velocity_change(a,b), 2.)
        b["uMs"] = [1.,1.,9.,9.]*2
        self.assertAlmostEqual(refine.relative_velocity_change(a,b), 0.)

    def test_mesh_acceptance_requires_two_stable_transitions(self):
        import refine
        spec = dict(**gallery(), snapshotId="mesh-test")
        r = refine.refine(spec, [.125, .1, .08, .0625])
        self.assertEqual(r["status"], "completed")
        self.assertEqual(len(r["refinement"]["levels"]), 3)
        self.assertEqual(r["dxM"], .08)
        self.assertLess(r["refinement"]["levels"][-1]["deltaShare"], .01)
        self.assertIsNone(r["refinement"]["reason"])

    def test_parallel_results_match_serial_and_restore_budget(self):
        previous = get_num_threads()
        try:
            set_num_threads(1)
            serial = solve(gallery(), .125, limit=400)
            self.assertEqual(get_num_threads(), 1)
        finally:
            set_num_threads(previous)
        parallel = solve(gallery(), .125, limit=400)
        self.assertEqual(get_num_threads(), previous)
        self.assertTrue(serial == parallel)

    def test_prescribed_supply_across_cell_edges(self):
        for width in (.375, .37501):
            with self.subTest(width=width):
                spec = gallery()
                spec["west"]["widthM"] = width
                spec["speedMs"] = .036 / (1.2 * width)
                r = solve(spec, .125)
                self.assertEqual(r["status"], "completed")
                self.assertAlmostEqual(r["diagnostics"]["inletKgPerSM"], .036, delta=.036*.005)

    def test_full_turn_and_edge_ties(self):
        spec = gallery()
        b = spec["obstacles"][0]
        b.update(widthM=1.375, depthM=1.125)
        ref = solve(spec, .125, limit=200)
        for angle in (180, 360, -360):
            b["rotationDeg"] = angle
            self.assertTrue(ref["solid"] == solve(spec, .125, limit=200)["solid"])
        self.assertEqual(sum(ref["solid"]), 11*9)
        b.update(widthM=1.125, depthM=1.375, rotationDeg=90)
        self.assertTrue(ref["solid"] == solve(spec, .125, limit=200)["solid"])

    def test_actual_inlet_matches_requested_mass_with_both_outlet_states(self):
        for opened in (True, False):
            with self.subTest(opened=opened):
                spec = gallery()
                if not opened:
                    spec["north"] = None
                r = solve(spec, .125)
                self.assertEqual(r["status"], "completed")
                self.assertAlmostEqual(r["diagnostics"]["inletKgPerSM"], .192, delta=.192e-4)

    def test_mean_is_fluid_cell_speed(self):
        r = solve(gallery(), .125)
        mean = np.hypot(r["uMs"], r["vMs"])[~np.array(r["solid"])].mean()
        self.assertAlmostEqual(r["diagnostics"]["meanSpeedMs"], mean, delta=8e-7)

    def test_outlet_split_across_face_alignments(self):
        shares = []
        for dx in (.125, .08):
            r = solve(gallery(), dx)
            self.assertEqual(r["status"], "completed")
            d = r["diagnostics"]
            shares.append(d["northKgPerSM"] / (d["northKgPerSM"] + d["eastKgPerSM"]))
        self.assertLess(abs(shares[0]-shares[1]), .01)

    def test_cli_rejects_changed_snapshot_before_solve(self):
        with tempfile.TemporaryDirectory() as temp:
            src, dest = Path(temp)/"snapshot.json", Path(temp)/"field.json"
            root = Path(__file__).resolve().parents[2]
            snapshot = json.loads(subprocess.check_output(
                ["node", "--input-type=module", "-e",
                 "import {gallery} from '@casefit/physics';"
                 "console.log(JSON.stringify(gallery('A',true).snapshot))"], cwd=root))
            snapshot["revision"] += 1
            src.write_text(json.dumps(snapshot))
            p = subprocess.run([sys.executable, Path(__file__).with_name("runner.py"),
                                src, dest, "--iterations", "200"], capture_output=True)
            self.assertNotEqual(p.returncode, 0)
            self.assertFalse(dest.exists())
            self.assertIn(b"snapshot ID mismatch", p.stderr)


if __name__ == "__main__":
    unittest.main()
