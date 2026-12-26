# SPDX-License-Identifier: AGPL-3.0-only
"""Turns finished 16-bit PNG pictures into small ten-bit AVIF masters, which are quick to move and to keep.

    python masters.py <folder with the pictures from grade.py> <folder for the masters>

Needs imagecodecs and OpenCV.
"""
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import imagecodecs
import numpy as np

QUALITY = 94
SPEED = 6
WORKERS = 2


def convert(source, target):
    if target.exists():
        return
    blue_green_red = cv2.imread(str(source), cv2.IMREAD_UNCHANGED)
    ten_bits = (blue_green_red[..., ::-1].astype(np.uint32) * 1023 + 32767) // 65535
    picture = np.ascontiguousarray(ten_bits).astype(np.uint16)
    target.write_bytes(imagecodecs.avif_encode(
        picture, level=QUALITY, speed=SPEED, bitspersample=10, pixelformat='yuv444', numthreads=4))


def main():
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    target.mkdir(parents=True, exist_ok=True)
    pictures = sorted(source.glob('*.png'))
    with ThreadPoolExecutor(WORKERS) as pool:
        list(pool.map(lambda picture: convert(picture, target / f'{picture.stem}.avif'), pictures))
    print(f'{len(pictures)} masters')


if __name__ == '__main__':
    main()
