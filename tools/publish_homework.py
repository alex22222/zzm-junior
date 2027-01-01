#!/usr/bin/env python3
"""Publish local homework files as a static GitHub Pages catalog."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import zipfile
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SOURCE = Path("/Users/henry/projects/张梓萌学习/钉钉群文件")
DEFAULT_MANIFEST = Path("/Users/henry/projects/张梓萌学习/作业站/data/manifest.json")
DEFAULT_STATUS = Path("/Users/henry/projects/张梓萌学习/作业站/data/sync_status.json")
PUBLISH_DIR = Path(os.environ.get("HOMEWORK_PUBLISH", ROOT / "docs" / "homework"))
SOURCE = Path(os.environ.get("HOMEWORK_SOURCE", DEFAULT_SOURCE))
MANIFEST = Path(os.environ.get("HOMEWORK_MANIFEST", DEFAULT_MANIFEST))
STATUS = Path(os.environ.get("HOMEWORK_STATUS", DEFAULT_STATUS))
SUBJECTS = ("语文", "数学", "英语", "未分类")
PRIVATE_MARKERS = ("张梓萌".encode("utf-8"),)
PRIVATE_NAMES = {"“奋斗的历程”诗歌集（预备2班）.pdf"}


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def load_json(path: Path) -> dict:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def file_bytes(path: Path) -> bytes:
    return path.read_bytes()


def pdf_text(path: Path) -> str:
    try:
        from pypdf import PdfReader
    except Exception:
        return ""
    try:
        return "\n".join((page.extract_text() or "") for page in PdfReader(str(path)).pages)
    except Exception:
        return ""


def contains_private(path: Path) -> bool:
    data = file_bytes(path)
    if path.name in PRIVATE_NAMES or any(marker in data for marker in PRIVATE_MARKERS) or "张梓萌" in path.name:
        return True
    if path.suffix.lower() == ".docx":
        try:
            with zipfile.ZipFile(path) as archive:
                xml = archive.read("word/document.xml")
        except Exception:
            xml = b""
        if any(marker in xml for marker in PRIVATE_MARKERS):
            return True
    if path.suffix.lower() == ".pdf" and "张梓萌" in pdf_text(path):
        return True
    return False


def iter_source_files() -> list[tuple[str, Path]]:
    found: list[tuple[str, Path]] = []
    if not SOURCE.exists():
        return found
    for subject in SUBJECTS:
        folder = SOURCE / subject
        if not folder.is_dir():
            continue
        for path in sorted(folder.iterdir()):
            if path.is_file() and not path.name.startswith("."):
                found.append((subject, path))
    for path in sorted(SOURCE.iterdir()):
        if path.is_file() and not path.name.startswith("."):
            found.append(("未分类", path))
    return found


def copy_if_changed(src: Path, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size == src.stat().st_size and dest.read_bytes() == src.read_bytes():
        return
    shutil.copy2(src, dest)


def publish() -> dict:
    manifest = load_json(MANIFEST).get("files") or {}
    status = load_json(STATUS)
    files_dir = PUBLISH_DIR / "files"
    files_dir.mkdir(parents=True, exist_ok=True)
    published = []
    skipped_private = []
    keep: set[Path] = set()

    for subject, path in iter_source_files():
        if contains_private(path):
            skipped_private.append(path.name)
            continue
        dest = files_dir / subject / path.name
        copy_if_changed(path, dest)
        keep.add(dest.resolve())
        meta = manifest.get(path.name) or {}
        published.append(
            {
                "name": path.name,
                "subject": subject,
                "size": path.stat().st_size,
                "updated_at": meta.get("updated_at"),
            }
        )

    if files_dir.exists():
        for existing in files_dir.rglob("*"):
            if existing.is_file() and existing.resolve() not in keep:
                existing.unlink()
        for folder in sorted(files_dir.rglob("*"), reverse=True):
            if folder.is_dir() and not any(folder.iterdir()):
                folder.rmdir()

    published.sort(key=lambda item: item["name"])
    published.sort(key=lambda item: item.get("updated_at") or "", reverse=True)
    counts = {subject: sum(1 for item in published if item["subject"] == subject) for subject in SUBJECTS}
    last_sync = None
    if status.get("finished_at"):
        last_sync = {
            "ok": bool(status.get("ok")),
            "finished_at": status.get("finished_at"),
            "dry_run": bool(status.get("dry_run")),
        }
    payload = {
        "files": published,
        "counts": counts,
        "last_sync": last_sync,
        "published_at": now_iso(),
        "skipped_private": skipped_private,
    }
    catalog = PUBLISH_DIR / "files.json"
    catalog.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    nojekyll = PUBLISH_DIR.parent / ".nojekyll"
    if PUBLISH_DIR.parent.name == "docs":
        nojekyll.write_text("", encoding="utf-8")
    return payload


def git_push() -> None:
    repo = ROOT
    subprocess.run(["git", "add", "docs/homework", "docs/.nojekyll"], cwd=repo, check=True)
    diff = subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=repo)
    if diff.returncode == 0:
        print("homework publish unchanged")
        return
    subprocess.run(
        ["git", "commit", "-m", "Publish the latest homework snapshot for public download"],
        cwd=repo,
        check=True,
    )
    subprocess.run(["git", "push", "origin", "HEAD"], cwd=repo, check=True)


def main() -> int:
    parser = argparse.ArgumentParser(description="把本机作业发布成可公网访问的静态文件")
    parser.add_argument("--push", action="store_true", help="提交并推送 docs/homework")
    parser.add_argument("--deploy", action="store_true", help="把 docs/ 部署到 EdgeOne")
    args = parser.parse_args()
    payload = publish()
    print(
        f"published {len(payload['files'])} files, skipped_private={len(payload['skipped_private'])}"
    )
    if payload["skipped_private"]:
        print("private: " + " | ".join(payload["skipped_private"]))
    if args.deploy:
        deploy = subprocess.run([sys.executable, str(ROOT / "tools" / "deploy_edgeone.py")])
        if deploy.returncode != 0:
            return deploy.returncode or 1
    if args.push:
        git_push()
    return 0


if __name__ == "__main__":
    sys.exit(main())
