"""Offline tests for the maintainer's updater. Only temporary copies are written."""
from contextlib import redirect_stderr, redirect_stdout
import io
import json
import os
from pathlib import Path
import runpy
import shutil
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch


class UpdaterTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        project = Path(__file__).resolve().parents[1]
        for name in ('scripts/refresh-feeds.py', 'src/gate.mjs'):
            target = self.root / name
            target.parent.mkdir()
            shutil.copyfile(project / name, target)
        module = runpy.run_path(str(self.root / 'scripts/refresh-feeds.py'))
        self.worker = module['WORKER']
        self.original = self.worker.read_bytes()
        self.report = module['REPORT']
        self.update = module['main']
        self.write = module['write_atomic']
        network = patch('subprocess.run', side_effect=AssertionError('unexpected network request'))
        self.addCleanup(network.stop)
        network.start()

    def invoke(self, *args):
        with patch.object(sys, 'argv', ['refresh-feeds.py', *args]), \
                redirect_stdout(io.StringIO()) as output, redirect_stderr(io.StringIO()):
            self.assertEqual(self.update(), 0)
        return json.loads(output.getvalue())

    def test_fixed_report_in_check_mode(self):
        with patch.dict(self.update.__globals__, refresh=lambda old: ({}, {'sample': {'ok': True}})):
            result = self.invoke('--check', '--report')
        self.assertFalse(result['applied'])
        self.assertEqual(self.worker.read_bytes(), self.original)
        self.assertEqual(self.report, self.root / 'dist/feed-refresh.json')
        self.assertEqual(json.loads(self.report.read_bytes()), result)
        if os.name == 'posix':
            self.assertEqual(stat.S_IMODE(self.report.stat().st_mode), 0o600)

    def test_invalid_destinations_rejected_before_refresh(self):
        for path in (self.worker, self.root / 'other.json', 'dist/../dist/feed-refresh.json'):
            with self.subTest(path=path), self.assertRaises(SystemExit) as caught:
                self.invoke('--report', str(path))
            self.assertEqual(caught.exception.code, 2)
        self.assertEqual(self.worker.read_bytes(), self.original)
        self.assertFalse(self.report.parent.exists())

    @unittest.skipUnless(os.name == 'posix', 'exercises POSIX file and directory links')
    def test_linked_targets_rejected(self):
        self.report.parent.symlink_to(self.worker.parent, target_is_directory=True)
        with self.assertRaises(ValueError):
            self.invoke('--report')
        self.report.parent.unlink()
        self.report.parent.mkdir()
        self.report.symlink_to(self.worker)
        with self.assertRaises(ValueError):
            self.invoke('--report')
        self.assertEqual(self.worker.read_bytes(), self.original)

    def test_atomic_replacement_and_failure_cleanup(self):
        with self.assertRaises(ValueError):
            self.write(self.worker, b'new', b'outdated')
        with patch.object(os, 'replace', side_effect=OSError('simulated failure')), self.assertRaises(OSError):
            self.write(self.worker, b'new', self.original)
        self.assertEqual(self.worker.read_bytes(), self.original)
        self.assertFalse(list(self.worker.parent.glob('.gate-*.tmp')))
        self.write(self.worker, b'new', self.original)
        self.assertEqual(self.worker.read_bytes(), b'new')


if __name__ == '__main__':
    unittest.main()
