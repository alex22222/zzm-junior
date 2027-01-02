#!/usr/bin/env python3
"""Zip the published docs site and deploy it to EdgeOne Makers."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
ZIP_PATH = ROOT / ".local" / "zzm-junior-edgeone.zip"
PROJECT = "zzm-junior"
NPX = Path("/usr/local/bin/npx")
NODE_BIN = "/usr/local/bin"


def docs_files() -> list[Path]:
    files = []
    for path in DOCS.rglob("*"):
        if path.is_file() and path.name != ".DS_Store":
            files.append(path)
    return files


def build_zip() -> Path:
    if not (DOCS / "index.html").is_file():
        raise SystemExit("docs/index.html is missing")
    ZIP_PATH.parent.mkdir(parents=True, exist_ok=True)
    if ZIP_PATH.exists():
        ZIP_PATH.unlink()
    files = [(path, path.relative_to(DOCS).as_posix()) for path in docs_files()]
    functions = ROOT / "cloud-functions"
    files.extend((path, path.relative_to(ROOT).as_posix()) for path in functions.rglob("*") if path.is_file())
    for name in ("package.json", "package-lock.json"):
        path = ROOT / name
        if not path.is_file():
            raise SystemExit(f"{name} is missing")
        files.append((path, name))
    with zipfile.ZipFile(ZIP_PATH, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path, name in files:
            archive.write(path, name)
    with zipfile.ZipFile(ZIP_PATH) as archive:
        names = archive.namelist()
        if "index.html" not in names or "cloud-functions/api/homework/manifest.js" not in names:
            raise SystemExit("zip is missing the site or manifest function")
        expected = {name for _, name in files}
        actual = {name for name in names if not name.endswith("/")}
        if expected != actual:
            raise SystemExit("zip contents do not match the reviewed release files")
    return ZIP_PATH


def deploy(zip_path: Path) -> dict:
    if not NPX.is_file():
        raise SystemExit(f"npx not found at {NPX}")
    env = os.environ.copy()
    env["PATH"] = NODE_BIN + os.pathsep + env.get("PATH", "")
    command = [
        str(NPX),
        "--yes",
        "edgeone",
        "makers",
        "deploy",
        str(zip_path),
        "-n",
        PROJECT,
        "-e",
        "production",
        "--json",
        "--skip-ai-gateway-sync",
    ]
    result = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, text=True)
    output = (result.stdout or "") + (result.stderr or "")
    print(output, end="" if output.endswith("\n") else "\n")
    payload = None
    for line in reversed((result.stdout or "").splitlines()):
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            try:
                payload = json.loads(line)
            except json.JSONDecodeError:
                payload = None
            break
    if result.returncode != 0 or not payload or payload.get("status") != "success":
        raise SystemExit(result.returncode or 1)
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="把 docs/ 打包并部署到 EdgeOne")
    parser.parse_args()
    check = subprocess.run([sys.executable, str(ROOT / "tools" / "assert_release_source.py")])
    if check.returncode != 0:
        return check.returncode or 1
    zip_path = build_zip()
    print(f"packed {zip_path} ({zip_path.stat().st_size} bytes)")
    payload = deploy(zip_path)
    print(
        "deployed "
        + payload.get("projectId", PROJECT)
        + " "
        + payload.get("deploymentId", "")
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
