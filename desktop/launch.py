"""Build and open the native host. Both hosts use atlas.py and the same MCP data."""
from pathlib import Path
import hashlib
import os
import plistlib
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def windows():
    binary = ROOT / "desktop" / "Atlas.exe"
    if not binary.is_file():
        crate = ROOT / "rust-desktop"
        binary = crate / "target" / "release" / "atlas.exe"
        if not binary.is_file():
            if not shutil.which("cargo"):
                raise SystemExit("Install Rust MSVC and Visual Studio C++ tools for the desktop build, "
                                 "or run python atlas.py for the browser.")
            subprocess.run(["cargo", "build", "--release", "--locked"], cwd=crate, check=True)
    subprocess.Popen([str(binary)], cwd=ROOT, env=dict(os.environ, ATLAS_PYTHON=sys.executable))


def mac_files():
    yield ROOT / "atlas.py"
    yield ROOT / "serve.py"
    yield ROOT / "online.py"
    web = ROOT / "sharing" / "web"
    for asset in ("index.html", "board.css", "board.js", "mark.png", "inter.woff2", "inter-license.txt"):
        yield web / asset
    yield ROOT / "icons.json"
    yield ROOT / "desktop" / "Atlas.ico"
    yield ROOT / "ui" / "index.html"
    yield ROOT / "ui" / "atlas-mark.png"
    yield from sorted((ROOT / "backend").glob("*.py"))
    for file in sorted((ROOT / "ui" / "dist").iterdir()):
        if file.name == "ready" or file.suffix in (".css", ".js", ".woff", ".woff2", ".ttf"):
            yield file


def mac_app():
    source = ROOT / "desktop" / "Atlas.swift"
    files = list(mac_files())
    digest = hashlib.sha256(sys.executable.encode())
    digest.update(Path(__file__).read_bytes())
    for file in [source, *files]:
        digest.update(file.relative_to(ROOT).as_posix().encode())
        digest.update(file.read_bytes())
    stamp = digest.hexdigest()
    dest = ROOT / "Atlas.app"
    marker = dest / "Contents" / "Resources" / "atlas-build"
    if dest.exists():
        if not marker.is_file() or dest.is_symlink():
            raise SystemExit("Move the existing Atlas.app aside before building here.")
        if marker.read_text() == stamp and (dest / "Contents/MacOS/Atlas").is_file():
            return dest
        raise SystemExit("Move the previous Atlas.app aside and run Start Atlas.command again to rebuild.")
    if subprocess.run(["/usr/bin/xcode-select", "-p"], capture_output=True).returncode:
        raise SystemExit("Install Apple Command Line Tools with xcode-select --install, "
                         "then retry. For the browser run python3 atlas.py.")
    with tempfile.TemporaryDirectory(dir=ROOT, prefix=".atlas-build-") as tmp:
        app = Path(tmp) / "Atlas.app"
        contents = app / "Contents"
        resources = contents / "Resources"
        binary = contents / "MacOS" / "Atlas"
        binary.parent.mkdir(parents=True)
        for file in files:
            target = resources / file.relative_to(ROOT)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(file, target)
        (resources / "atlas-build").write_text(stamp)
        info = dict(CFBundleIdentifier="com.vanatorr.atlas", CFBundleName="Atlas",
                    CFBundleDisplayName="Atlas", CFBundleExecutable="Atlas", CFBundlePackageType="APPL",
                    CFBundleVersion="1", CFBundleShortVersionString="1.6.0", LSMinimumSystemVersion="13.0",
                    NSHighResolutionCapable=True, AtlasPython=sys.executable,
                    NSAppTransportSecurity={"NSAllowsLocalNetworking": True})
        (contents / "Info.plist").write_bytes(plistlib.dumps(info))
        subprocess.run(["/usr/bin/xcrun", "swiftc", "-swift-version", "5", "-O",
                        "-framework", "AppKit", "-framework", "WebKit", str(source), "-o", str(binary)],
                       env=dict(os.environ, MACOSX_DEPLOYMENT_TARGET="13.0"), check=True)
        subprocess.run(["/usr/bin/codesign", "--force", "--sign", "-", str(app)], check=True)
        app.rename(dest)
    return dest


def launch():
    if sys.platform == "win32":
        windows()
    elif sys.platform == "darwin":
        subprocess.run(["/usr/bin/open", str(mac_app())], check=True)
    else:
        raise SystemExit("Use python3 atlas.py for browser mode on this platform.")
