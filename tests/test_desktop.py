"""Check native host packaging without opening a window or touching live data."""
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from desktop import launch


class Desktop(unittest.TestCase):
    def test_windows_passes_the_running_interpreter(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            binary = root / "desktop/Atlas.exe"
            binary.parent.mkdir()
            binary.touch()
            with patch.object(launch, "ROOT", root), patch("subprocess.Popen") as start:
                launch.windows()
                self.assertEqual(start.call_args.args[0], [str(binary)])
                self.assertEqual(start.call_args.kwargs["env"]["ATLAS_PYTHON"], sys.executable)

    def test_packaged_server_start_reuse_and_shutdown(self):
        # Stub only Apple build tools off macOS. Exercise the actual bundled Python code.
        with tempfile.TemporaryDirectory(prefix="Atlas app test ") as tmp:
            root = Path(tmp).resolve()
            for file in [launch.ROOT / "desktop/Atlas.swift", *launch.mac_files()]:
                dest = root / file.relative_to(launch.ROOT)
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(file, dest)
            (root / "ui/dist/pointer-private.txt").write_text("not an asset")
            def fake_build(command, **kwargs):
                if "swiftc" in command:
                    Path(command[-1]).touch()
                return subprocess.CompletedProcess(command, 0)

            with patch.object(launch, "ROOT", root):
                if sys.platform == "darwin":
                    bundle = launch.mac_app()
                else:
                    with patch("subprocess.run", side_effect=fake_build):
                        bundle = launch.mac_app()
                self.assertEqual(bundle, launch.mac_app())
            contents = bundle / "Contents"
            resources = contents / "Resources"
            self.assertFalse((resources / "ui/dist/pointer-private.txt").exists())
            self.assertTrue((resources / "online.py").is_file())
            for name in ("index.html", "board.css", "board.js", "mark.png", "inter.woff2"):
                self.assertTrue((resources / "sharing/web" / name).is_file(), name)
            self.assertFalse((resources / "sharing/service.py").exists())
            info = plistlib.loads((contents / "Info.plist").read_bytes())
            command = [info["AtlasPython"], "-B", str(resources / "atlas.py"), "--desktop-service"]
            env = dict(os.environ, ATLAS_MAC_HOME=str(root / "scratch"))
            with subprocess.Popen(command, cwd=resources, env=env,
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
                try:
                    self.assertIn(b"Atlas is ready", child.stdout.readline())
                    self.assertTrue((root / "scratch/projects/demo/roadmap.sqlite").is_file())
                    other = subprocess.run(command, cwd=resources, env=env, input=b"",
                                           capture_output=True, timeout=10, check=True)
                    self.assertIn(b"Atlas is ready", other.stdout)
                    self.assertIsNone(child.poll())
                    child.stdin.close()
                    self.assertEqual(child.wait(timeout=10), 0)
                finally:
                    if child.poll() is None:
                        child.kill()
