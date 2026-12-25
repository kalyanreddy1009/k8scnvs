# SPDX-License-Identifier: AGPL-3.0-only
"""Adds a soft glow to the bright links and saves the frames as WebP.

    python glow.py <folder with the PNG frames from scene.py>

Needs Pillow and NumPy. Run it before pack.py.
"""
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

THRESHOLD = 0.62
# Blur radius as a share of the picture's width, and how much of that blur is added.
HALOS = ((1 / 240, 0.5), (1 / 75, 0.55), (1 / 28, 0.5))


def add_glow(path):
    picture = Image.open(path).convert('RGB')
    colour = np.asarray(picture, dtype=np.float32) / 255
    highest = colour.max(2, keepdims=True)
    saturation = highest - colour.min(2, keepdims=True)
    # Saturated or very bright pixels glow: the links and the traffic, not the lettering.
    strength = np.clip(highest - THRESHOLD, 0, 1) * (0.35 + 1.6 * saturation)
    source = Image.fromarray((np.clip(colour * strength * 2.2, 0, 1) * 255).astype('uint8'))
    glow = sum(
        np.asarray(source.filter(ImageFilter.GaussianBlur(picture.width * radius)), dtype=np.float32) / 255 * weight
        for radius, weight in HALOS
    )
    result = 1 - (1 - colour) * (1 - np.clip(glow, 0, 1))
    # A trace of noise keeps the dark gradients from showing bands.
    result += np.random.default_rng(1).normal(0, 0.35 / 255, colour.shape)
    Image.fromarray((np.clip(result, 0, 1) * 255 + 0.5).astype('uint8')).save(path.with_suffix('.webp'), quality=95, method=4)


if __name__ == '__main__':
    with ProcessPoolExecutor() as pool:
        list(pool.map(add_glow, sorted(Path(sys.argv[1]).glob('*.png'))))
