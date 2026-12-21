"""Non-deploying tests of the retention release, pruning and independent alerts."""
import json
from pathlib import Path
import runpy
import shutil
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
with patch.object(sys, "path", [str(SCRIPTS), *sys.path]):
    deploy = runpy.run_path(str(SCRIPTS / "deploy-worker-cpanel.py"))
    watch = runpy.run_path(str(SCRIPTS / "vps-watch.py"))
    with patch.dict(sys.modules, {"fcntl": SimpleNamespace()}):
        prune = runpy.run_path(str(SCRIPTS / "prune-hosted-workers.py"))


class RetentionReleaseTest(unittest.TestCase):
    def test_only_explicit_inspection_modes_are_constructed(self):
        script = deploy["inspection_script"]
        commit = "d" * 40
        for action, mode in (("install-preview", "preflight"), ("preflight", "preflight"), ("preview", "preview")):
            for schedule in ("minute", "daily"):
                command = script(commit, action, schedule)
                invocation = f"src/workers/football-history-retention.ts --{mode} production {schedule}"
                self.assertEqual(command.count(invocation), 1)
                self.assertLess(command.index("sha256sum"), command.index(invocation))
                self.assertIn("retention/worker.lock", command)
                self.assertIn(".release.lock", command)
                self.assertNotRegex(command, r"crontab|retention/current|--fixtures-only|--apply|unzip|cp -a")
                self.assertIn("node_modules/.package-lock.json", command)
        for args in ((commit, "apply", "minute"), (commit, "preview", "daily;exit"), ("../x", "preview", "minute")):
            with self.assertRaises(deploy["CommandError"]):
                script(*args)

    def test_pins_and_legacy_rollback_dependencies_protect_their_complete_packages(self):
        with TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            previews = root / "retention/previews"
            previews.mkdir(parents=True)
            commit = "a" * 40
            pin = previews / (commit + ".sha256")
            pin.write_text("interrupted", encoding="ascii")
            with self.assertRaises(prune["PruneError"]):
                prune["retention_dependencies"](root)
            pin.write_text("b" * 64 + "\n", encoding="ascii")
            self.assertEqual(prune["retention_dependencies"](root), {commit})
            other = "d" * 40
            target = root / "releases" / (other + "-production") / "node_modules"
            target.mkdir(parents=True)
            legacy = root / "retention/releases/previous"
            legacy.mkdir(parents=True)
            try:
                (legacy / "node_modules").symlink_to(target, target_is_directory=True)
            except OSError:
                self.skipTest("Local symlink support is required for legacy link verification.")
            self.assertEqual(prune["retention_dependencies"](root), {commit, other})

    def test_no_log_content_leaves_the_probe_or_clears_a_failure_on_preview(self):
        health = watch["maintenance_health"]
        with TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            log = root / "logs/retention.log"
            log.parent.mkdir()
            log.write_text("RuntimePolicyError: private detail\n" + "x" * 70000, encoding="ascii")
            with patch.object(shutil, "disk_usage", return_value=SimpleNamespace(total=100, free=30)):
                self.assertEqual(health(root, set())[1], {"worker-disk-warning"})
                log.write_text("RuntimePolicyError: private detail", encoding="ascii")
                result, alerts = health(root, set())
                self.assertTrue(result["startupFailureSeen"])
                self.assertNotIn("private", json.dumps(result))
                self.assertIn("retention-startup-failed", alerts)
            log.write_text('{"event":"retention-inspection","mode":"preview"}', encoding="ascii")
            with patch.object(shutil, "disk_usage", return_value=SimpleNamespace(total=100, free=20)):
                _, alerts = health(root, alerts)
                self.assertEqual(alerts, {"worker-disk-critical", "retention-startup-failed"})
            with patch.object(shutil, "disk_usage", side_effect=OSError):
                _, changed = health(root / "unavailable", alerts)
                self.assertEqual(changed, alerts | {"worker-disk-unavailable", "retention-log-unavailable"})
