# SPDX-License-Identifier: AGPL-3.0-only
"""Finishes the rendered pictures: light spills softly from what is bright, and the corners fall away.

    python grade.py <folder with the 16-bit PNG frames from film.py> <folder for the finished pictures>

Needs OpenCV. Run it before pack.py.
"""
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np

os.environ.setdefault('OPENCV_IO_MAX_IMAGE_PIXELS', str(2 ** 32))
THRESHOLD = 0.60
# Blur radius as a share of the picture's width, how much of it is added, and its tint in blue, green, red.
HALOS = ((1 / 520, 0.42, (1, 1, 1)), (1 / 130, 0.40, (1, 1, 1)), (1 / 32, 0.30, (0.82, 0.92, 1.0)))
CORNERS = 0.30
CONTRAST, PIVOT = 1.3, 0.5


def blurred(light, radius):
    """A wide blur, worked out on a smaller copy so that 8K pictures finish too."""
    height, width = light.shape[:2]
    shrink = max(1, int(radius / 6))
    small = cv2.resize(light, (width // shrink, height // shrink), interpolation=cv2.INTER_AREA)
    small = cv2.GaussianBlur(small, (0, 0), radius / shrink)
    return cv2.resize(small, (width, height), interpolation=cv2.INTER_CUBIC)


def finish(job):
    source, target = job
    picture = cv2.imread(str(source), cv2.IMREAD_UNCHANGED)[..., :3].astype(np.float32) / 65535
    height, width = picture.shape[:2]
    highest = picture.max(2, keepdims=True)
    colourful = highest - picture.min(2, keepdims=True)
    # The drawn light glows. The sky is bright too, but it is wide and grey, so it stays calm.
    soft = blurred(picture, width / 60)
    stands_out = np.clip(highest - soft.max(2, keepdims=True), 0, 1)
    light = picture * np.clip((highest - THRESHOLD) * 2.2, 0, 1) * np.clip(stands_out * 2.6 + colourful * 0.25, 0, 1)
    glow = sum(blurred(light, width * share) * amount * np.float32(tint) for share, amount, tint in HALOS)
    result = 1 - (1 - picture) * (1 - np.clip(glow, 0, 1))
    y, x = np.mgrid[0:height, 0:width].astype(np.float32)
    distance = ((x / width - 0.5) ** 2 + (y / height - 0.5) ** 2)[..., None] * 2
    result *= 1 - CORNERS * distance ** 1.3
    # A gentle curve: the dark parts a little darker, the light a little lighter.
    result = result + CONTRAST * result * (1 - result) * (result - PIVOT)
    # Still sixteen bits. Long gradients would show steps in eight.
    cv2.imwrite(str(target), (np.clip(result, 0, 1) * 65535).astype(np.uint16))


def main():
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    target.mkdir(parents=True, exist_ok=True)
    jobs = [(path, target / f'{path.stem}.png') for path in sorted(source.glob('*.png')) if not (target / f'{path.stem}.png').exists()]
    # The 8K pictures need several gigabytes each, so only a few are worked on at once.
    with ProcessPoolExecutor(int(sys.argv[3]) if len(sys.argv) > 3 else 2) as pool:
        list(pool.map(finish, jobs))
    print(len(jobs), 'pictures finished', flush=True)


if __name__ == '__main__':
    main()
