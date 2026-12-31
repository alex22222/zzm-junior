#!/usr/bin/env python3
"""把共用卷面 WebP 和公开 PDF 转成小程序可用的 JPEG。"""
from pathlib import Path
import sys

from PIL import Image
import pypdfium2 as pdfium

ROOT = Path(__file__).resolve().parents[1]
SHARED = ROOT / 'shared'
MP = ROOT / 'miniprogram'


def save_jpeg(image, dest, quality):
    dest.parent.mkdir(parents=True, exist_ok=True)
    image.convert('RGB').save(dest, 'JPEG', quality=quality, optimize=True)


def convert_pages():
    count = 0
    for src in sorted((SHARED / 'pages').glob('*.webp')):
        paper_id = src.stem.split('-', 1)[0]
        dest = MP / f'pkg-{paper_id}' / 'images' / f'{src.stem}.jpg'
        image = Image.open(src)
        if image.width > 1800:
            height = round(image.height * 1800 / image.width)
            image = image.resize((1800, height), Image.Resampling.LANCZOS)
        save_jpeg(image, dest, 78)
        count += 1
    return count


def convert_book(name, expected):
    pdf = pdfium.PdfDocument(str(SHARED / f'{name}.pdf'))
    if len(pdf) != expected:
        raise SystemExit(f'{name}.pdf 页数是 {len(pdf)}，预期 {expected}')
    dest_dir = MP / f'pkg-{name}' / 'images'
    dest_dir.mkdir(parents=True, exist_ok=True)
    for index, page in enumerate(pdf, 1):
        bitmap = page.render(scale=150 / 72)
        save_jpeg(bitmap.to_pil(), dest_dir / f'{name}-{index}.jpg', 80)
    return expected


def main():
    pages = convert_pages()
    student = convert_book('student', 8)
    parent = convert_book('parent', 9)
    print(f'converted pages={pages} student={student} parent={parent}')


if __name__ == '__main__':
    sys.exit(main())
