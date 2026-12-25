# SPDX-License-Identifier: AGPL-3.0-only
"""Turns the rendered pictures into what the welcome page downloads.

    python scripts/media/welcome/pack.py <folder with wide-000.webp ...> <folder with tall-000.webp ...>

Writes public/welcome/story-<shape>.bin, the still pictures wide-1.webp ... wide-6.webp, and tall-1.webp.
src/welcome/framePack.ts reads the .bin files. Needs Pillow.
"""
import io
import json
import struct
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

OUT = Path(__file__).resolve().parents[3] / 'public' / 'welcome'
SIZES = {'wide': (1600, 900), 'tall': (810, 1440)}
QUALITY = 72
STILL_SIZE = (1280, 720)
STILL_QUALITY = 82
# Pillow lets other threads run while it resizes and compresses.
WORKERS = 4
# The data-time of each passage in welcome/index.html.
BEATS = (0, 0.36, 0.5, 0.7, 0.88, 1)


def coarse_to_fine(count):
    """Every 16th picture first, then the gaps, so the whole story can be scrolled early on."""
    order = [0, count - 1]
    for step in (16, 8, 4, 2, 1):
        order += [index for index in range(0, count, step) if index not in order]
    return order


def encode(path, size, quality):
    out = io.BytesIO()
    Image.open(path).convert('RGB').resize(size, Image.LANCZOS).save(out, 'WEBP', quality=quality, method=6)
    return out.getvalue()


def pack(folder, shape):
    files = sorted(Path(folder).glob(f'{shape}-*.webp'))
    if not files:
        sys.exit(f'No {shape} pictures in {folder}')
    order = coarse_to_fine(len(files))
    with ThreadPoolExecutor(WORKERS) as pool:
        pictures = list(pool.map(lambda index: encode(files[index], SIZES[shape], QUALITY), order))
    header = json.dumps({
        'count': len(files),
        'width': SIZES[shape][0],
        'height': SIZES[shape][1],
        'frames': [[index, len(picture)] for index, picture in zip(order, pictures)],
    }, separators=(',', ':')).encode()
    target = OUT / f'story-{shape}.bin'
    target.write_bytes(b'K8SF' + struct.pack('<I', len(header)) + header + b''.join(pictures))
    print(f'{target.name}: {len(files)} pictures, {target.stat().st_size / 1e6:.1f} MB')
    return files


def main():
    wide_folder, tall_folder = sys.argv[1:3]
    OUT.mkdir(parents=True, exist_ok=True)
    wide = pack(wide_folder, 'wide')
    for number, time in enumerate(BEATS, 1):
        (OUT / f'wide-{number}.webp').write_bytes(encode(wide[round(time * (len(wide) - 1))], STILL_SIZE, STILL_QUALITY))
    tall = pack(tall_folder, 'tall')
    (OUT / 'tall-1.webp').write_bytes(encode(tall[0], SIZES['tall'], STILL_QUALITY))


if __name__ == '__main__':
    main()
