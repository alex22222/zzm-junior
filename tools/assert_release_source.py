#!/usr/bin/env python3
"""Refuse production deploys that are not the canonical main checkout."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CANONICAL = Path("/Users/henry/projects/zzm-junior")
PRODUCT_FILES = (
    ROOT / "docs" / "index.html",
    ROOT / "docs" / "app.js",
    ROOT / "pc" / "index.html",
    ROOT / "pc" / "app.js",
    ROOT / "miniprogram" / "app.json",
    ROOT / "miniprogram" / "pages" / "homework" / "homework.wxml",
    ROOT / "miniprogram" / "pages" / "math" / "math.wxml",
    ROOT / "miniprogram" / "pages" / "math" / "math.json",
)


def git(*args: str) -> str:
    result = subprocess.run(
        ["git", *args],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    return result.stdout.strip()


def fail(message: str) -> None:
    raise SystemExit(message)


def main() -> int:
    if ROOT.resolve() != CANONICAL.resolve():
        fail(
            "生产部署只能从 "
            + str(CANONICAL)
            + " 执行，当前目录是 "
            + str(ROOT)
            + "。隔离工作区的改动要先合进 main，再从主目录发布。"
        )
    branch = git("rev-parse", "--abbrev-ref", "HEAD")
    if branch != "main":
        fail("生产部署只能从 main 执行，当前分支是 " + branch)
    head = git("rev-parse", "HEAD")
    origin = git("rev-parse", "origin/main")
    if head != origin:
        fail(
            "生产部署要求本地 main 与 origin/main 一致。先提交并推送，再部署。"
            + " HEAD="
            + head[:7]
            + " origin/main="
            + origin[:7]
        )
    index = (ROOT / "docs" / "index.html").read_text(encoding="utf-8")
    if 'data-subject="homework"' not in index:
        fail("docs/index.html 默认页必须是每日作业")
    app_json = json.loads((ROOT / "miniprogram" / "app.json").read_text(encoding="utf-8"))
    if app_json.get("pages", [None])[0] != "pages/homework/homework":
        fail("小程序首页必须是每日作业")
    for path in PRODUCT_FILES:
        text = path.read_text(encoding="utf-8")
        if "总览" in text or "总揽" in text:
            fail(str(path.relative_to(ROOT)) + " 仍含总览或总揽")
    print("release source ok", head[:7], ROOT)
    return 0


if __name__ == "__main__":
    sys.exit(main())
