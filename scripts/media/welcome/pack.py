# SPDX-License-Identifier: AGPL-3.0-only
"""Turns the finished pictures into what the welcome page and the app download.

    python pack.py <folder with journey-wide-000.avif, ... and journey-wide-t0360.avif, ...> <public/welcome>

Pictures with a frame number become one file for each shot, layout and size, such as journey-wide.bin.
src/welcome/framePack.ts reads those. Pictures with a moment in their name (t0360 is 0.36) become
stills in several widths, such as still/journey-036-wide-2560.avif, and one WebP copy of the stills on the
welcome page.

Needs imagecodecs and OpenCV. The AVIF files stay at ten bits a channel, or the haze would show steps.
"""
import json
import re
import struct
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import imagecodecs
import numpy as np

# File name ending, width in pixels, quality.
REELS = {'wide': (('', 2560, 66), ('-small', 1600, 66)), 'tall': (('', 1080, 62),)}
STILLS = {'wide': ((7680, 56), (3840, 64), (2560, 70), (1920, 70)), 'tall': ((1080, 68),)}
# Browsers without AVIF, such as Safari before 16.4, show these instead of the film.
ON_THE_PAGE = {
    'journey-000', 'journey-036', 'journey-050', 'journey-070', 'journey-088', 'journey-100',
    'simulate-100', 'learn-100', 'helm-100', 'cluster-100',
}
WEBP_WIDTH, WEBP_QUALITY = 1280, 82
SPEED = 6
WORKERS = 2


def coarse_to_fine(count):
    """Every 16th picture first, then the gaps, so the whole shot can be scrolled early on."""
    order = [0, count - 1]
    for step in (16, 8, 4, 2, 1):
        order += [index for index in range(0, count, step) if index not in order]
    return order


def is_current(target, sources):
    """True when the file is already there and newer than every picture in it."""
    return target.exists() and target.stat().st_mtime > max(path.stat().st_mtime for path in sources)


def write(target, data):
    """Under another name first, so a run that is stopped halfway leaves no broken file."""
    unfinished = target.with_suffix('.unfinished')
    unfinished.write_bytes(data)
    unfinished.replace(target)


def read(path):
    return imagecodecs.avif_decode(path.read_bytes())


def resized(picture, width):
    if width == picture.shape[1]:
        return picture
    return cv2.resize(picture, (width, round(picture.shape[0] * width / picture.shape[1])), interpolation=cv2.INTER_AREA)


def encode(picture, width, quality):
    picture = resized(picture, width)
    ten_bits = np.ascontiguousarray(np.clip(picture, 0, 1023).astype(np.uint16))
    return imagecodecs.avif_encode(ten_bits, level=quality, speed=SPEED, bitspersample=10, pixelformat='yuv444'), picture.shape[0]


def encode_webp(picture, width):
    eight_bits = np.clip(resized(picture, width) / 1023 * 255, 0, 255).round().astype(np.uint8)
    return cv2.imencode('.webp', eight_bits[..., ::-1], [cv2.IMWRITE_WEBP_QUALITY, WEBP_QUALITY])[1].tobytes()


def pack(name, files, ending, width, quality, out):
    target = out / f'{name}{ending}.bin'
    if is_current(target, files):
        print(f'{target.name}: already packed', flush=True)
        return
    order = coarse_to_fine(len(files))
    with ThreadPoolExecutor(WORKERS) as pool:
        made = list(pool.map(lambda index: encode(read(files[index]), width, quality), order))
    header = json.dumps({
        'type': 'image/avif',
        'count': len(files),
        'width': width,
        'height': made[0][1],
        'frames': [[index, len(picture)] for index, (picture, _) in zip(order, made)],
    }, separators=(',', ':')).encode()
    write(target, b'K8SF' + struct.pack('<I', len(header)) + header + b''.join(picture for picture, _ in made))
    print(f'{target.name}: {len(files)} pictures, {target.stat().st_size / 1e6:.2f} MB', flush=True)


def main():
    source, out = Path(sys.argv[1]), Path(sys.argv[2])
    (out / 'still').mkdir(parents=True, exist_ok=True)
    reels = defaultdict(list)
    for path in sorted(source.rglob('*.avif')):
        frame = re.fullmatch(r'(\w+)-(wide|tall)-(\d+)', path.stem)
        moment = re.fullmatch(r'(\w+)-(wide|tall)-t(\d+)', path.stem)
        if frame:
            reels[frame[1], frame[2]].append(path)
        elif moment:
            shot, layout, time = moment.groups()
            picture = read(path)
            # A still is never enlarged. A picture smaller than all of these is kept at its own size.
            own = picture.shape[1]
            for width, quality in [size for size in STILLS[layout] if size[0] <= own] or [(own, 70)]:
                target = out / 'still' / f'{shot}-{int(time) // 10:03d}-{layout}-{width}.avif'
                if is_current(target, [path]):
                    print(f'{target.name}: already packed', flush=True)
                    continue
                write(target, encode(picture, width, quality)[0])
                print(f'{target.name}: {target.stat().st_size / 1e3:.0f} kB', flush=True)
            name = f'{shot}-{int(time) // 10:03d}'
            if layout == 'wide' and name in ON_THE_PAGE:
                width = min(WEBP_WIDTH, own)
                write(out / 'still' / f'{name}-wide-{width}.webp', encode_webp(picture, width))
    for (shot, layout), files in reels.items():
        for ending, width, quality in REELS[layout]:
            pack(f'{shot}-{layout}', files, ending, width, quality, out)


if __name__ == '__main__':
    main()
