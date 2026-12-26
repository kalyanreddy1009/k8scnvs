# SPDX-License-Identifier: AGPL-3.0-only
"""Cuts the launch video from the film and the pictures of the app, with titles and an original sound bed.

    python trailer.py <folder with the masters> <folder with app-studio-large.webp, ...> <folder with sans.ttf> <launch.mp4> [width]

Needs OpenCV, imagecodecs, Pillow and ffmpeg. The sound is made here, note by note, so nobody else owns any of it.
"""
import subprocess
import sys
import tempfile
import wave
from functools import lru_cache
from pathlib import Path

import cv2
import imagecodecs
import numpy as np
from PIL import Image, ImageDraw, ImageFont

RATE = 30
SOUND_RATE = 48000
# Picture, its moment, seconds, how strongly it pushes the sound, title.
# Each scene is one rendered moment with a slow push of the camera. The film itself has too few pictures for a
# video, and pictures invented between them tear at the edges.
CUT = (
    ('journey', 0.00, 3.8, 0.25, 'See what your YAML builds.'),
    ('journey', 0.17, 3.2, 0.30, 'One file in.'),
    ('journey', 0.36, 3.4, 0.40, 'Every resource in its place.'),
    ('app-studio', 0, 3.6, 0.35, 'Every link on one canvas.'),
    ('journey', 0.50, 3.4, 1.00, 'The break shows up before you deploy.'),
    ('journey', 0.70, 3.4, 0.35, 'Fix the line. Watch it connect.'),
    ('journey', 1.00, 3.4, 0.60, 'Test the change, not the cluster.'),
    ('app-simulation', 0, 3.2, 0.50, 'See a failure before it happens.'),
    ('app-learning', 0, 3.0, 0.35, 'Learn it one step at a time.'),
    ('app-helm', 0, 3.0, 0.40, 'Open a chart and see what’s inside.'),
    ('app-cluster', 0, 3.2, 0.50, 'What you wrote, and what is running.'),
    ('journey', 0.17, 5.2, 0.30, ''),
)
# The scene out of focus behind each picture of the app, so every chapter keeps its own light.
BEHIND = {
    'app-studio': ('journey', 0.36), 'app-simulation': ('simulate', 1), 'app-learning': ('learn', 1),
    'app-helm': ('helm', 1), 'app-cluster': ('cluster', 1),
}
# The cut in which the link breaks. The deep note belongs to it.
BREAK = 4
LOGO = Path(__file__).with_name('logo.png')
CLOSING = 'Runs on your own machine. Open source.'
DISSOLVE = 0.9
PUSH = 0.05
FADE_IN, FADE_OUT = 1.6, 1.2
TITLE_FADE = 0.55
masters, screens, fonts, target = (Path(argument) for argument in sys.argv[1:5])
WIDTH = int(sys.argv[5]) if len(sys.argv) > 5 else 1920
# The encoder takes even sizes only.
HEIGHT = WIDTH * 9 // 32 * 2
grain = np.random.default_rng(8)


def ease(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


@lru_cache(maxsize=2)
def still(shot, moment):
    """The picture rendered for exactly this moment, just large enough for the end of the push."""
    path = next(masters.rglob(f'{shot}-wide-t{round(moment * 1000):04d}.avif'))
    size = round(WIDTH * (1 + PUSH)), round(HEIGHT * (1 + PUSH))
    return cv2.resize(imagecodecs.avif_decode(path.read_bytes()), size, interpolation=cv2.INTER_AREA).astype(np.float32) / 1023


def pushed(image, amount, centre=(0.6, 0.5)):
    """The camera moves in by this share."""
    height, width = image.shape[:2]
    scale = WIDTH / width * (1 + amount)
    x, y = ((size * at) * (WIDTH / width - scale) for size, at in zip((width, height), centre))
    return cv2.warpAffine(image, np.float32([[scale, 0, x], [0, scale, y]]), (WIDTH, HEIGHT), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


@lru_cache(maxsize=2)
def card(name):
    """A picture of the app with round corners, and its shadow, in the colours of the film."""
    unit = WIDTH / 1920
    height = round(HEIGHT * 0.7)
    image = Image.open(screens / f'{name}-large.webp').convert('RGB')
    image = image.resize((round(image.width * height / image.height), height), Image.LANCZOS)
    corners = Image.new('L', (image.width * 4, image.height * 4), 0)
    ImageDraw.Draw(corners).rounded_rectangle((0, 0, corners.width - 1, corners.height - 1), round(14 * unit * 4), fill=255)
    solid = np.zeros((HEIGHT, WIDTH), np.float32)
    colours = np.zeros((HEIGHT, WIDTH, 3), np.float32)
    top, left = round(HEIGHT * 0.06), (WIDTH - image.width) // 2
    place = np.s_[top:top + image.height, left:left + image.width]
    solid[place] = np.asarray(corners.resize(image.size, Image.LANCZOS), np.float32) / 255
    colours[place] = np.asarray(image, np.float32) / 255
    return colours, solid[..., None], cv2.GaussianBlur(solid, (0, 0), 34 * unit)[..., None]


@lru_cache(maxsize=2)
def ground(name):
    """What lies behind the app: a scene of the film, out of focus."""
    return cv2.GaussianBlur(cv2.resize(still(*BEHIND[name]), (WIDTH, HEIGHT)), (0, 0), WIDTH / 60) * 0.6


def app(name, way):
    colours, solid, shadow = card(name)
    image = ground(name) * (1 - 0.6 * shadow) * (1 - solid) + colours * solid
    return pushed(image, 0.018 * (1 - way), (0.5, 0.42))


ROWS, COLUMNS = np.mgrid[0:HEIGHT, 0:WIDTH].astype(np.float32)


def lettering(words, size, logo=False):
    """White words at the lower left, with the logo above them on the last card. Returns the colours and how solid they are."""
    unit = WIDTH / 1920
    layer = Image.new('RGBA', (WIDTH, HEIGHT), (255, 255, 255, 0))
    # Titles stand below the lines of light on the ground, so the two never cross.
    top = HEIGHT * (0.86 if logo else 0.94) - size * 1.18 * unit
    font = ImageFont.truetype(str(fonts / 'sans.ttf'), round(size * unit))
    ImageDraw.Draw(layer).text((WIDTH * 0.06, top), words, font=font, fill=(255, 255, 255, 255))
    if logo:
        mark = Image.open(LOGO).convert('RGBA')
        width = round(760 * unit)
        mark = mark.resize((width, round(mark.height * width / mark.width)), Image.LANCZOS)
        layer.alpha_composite(mark, (round(WIDTH * 0.06), round(top - mark.height - 38 * unit)))
    pixels = np.asarray(layer, np.float32) / 255
    return pixels[..., :3], pixels[..., 3:]


def shade():
    """The same graduated filter as on the page: darker towards the words, by multiplication, so colours keep their hue."""
    left = np.clip(1 - COLUMNS / WIDTH / 0.75, 0, 1)
    low = np.clip((ROWS / HEIGHT - 0.45) / 0.55, 0, 1)
    return (1 - 0.62 * (left * low) ** 0.8)[..., None]


def plan():
    """Each shot in CUT with the time it starts. Dissolves make shots overlap."""
    starts, clock = [], 0.0
    for index, cut in enumerate(CUT):
        clock -= DISSOLVE if index else 0
        starts.append(clock)
        clock += cut[2]
    return starts, clock


def shown(index, clock, start):
    shot, moment, seconds = CUT[index][:3]
    way = min(1.0, max(0.0, (clock - start) / seconds))
    return app(shot, way) if shot in BEHIND else pushed(still(shot, moment), PUSH * way)


def scene(clock, starts):
    here = [i for i, start in enumerate(starts) if start <= clock < start + CUT[i][2]] or [len(CUT) - 1]
    image = shown(here[0], clock, starts[here[0]])
    if len(here) > 1:
        way = ease((clock - starts[here[1]]) / DISSOLVE)
        following = shown(here[1], clock, starts[here[1]])
        # Both shots lose focus on the way, as if fog passed the lens.
        lost = 1 + 2 * int(np.sin(np.pi * way) * WIDTH / 90)
        image = cv2.GaussianBlur(image * (1 - way) + following * way, (0, 0), max(0.01, lost / 3)) if lost > 1 else image * (1 - way) + following * way
    return image


def words_now(clock, starts, length, titles):
    """The title on screen and how strong it is. One is gone before the next one comes."""
    for index, start in enumerate(starts):
        last = index == len(CUT) - 1
        begin = start + (0.55 * DISSOLVE if index else 0.35)
        end = length if last else start + CUT[index][2] - 0.55 * DISSOLVE
        if titles[index] is None or not begin <= clock <= end:
            continue
        return titles[index], ease((clock - begin) / TITLE_FADE) * (1 if last else ease((end - clock) / TITLE_FADE))
    return None, 0.0


def sound(length, starts, path):
    """A low chord that opens and closes with the film, wind, and one deep note when the link breaks."""
    time = np.arange(int(length * SOUND_RATE)) / SOUND_RATE
    middles = [start + cut[2] / 2 for start, cut in zip(starts, CUT)]
    tension = np.interp(time, middles, [cut[3] for cut in CUT])
    noise = np.random.default_rng(4)
    left, right = np.zeros_like(time), np.zeros_like(time)
    # D and A, with an F that comes and goes, far below speech.
    for note, level in ((36.71, 0.5), (73.42, 0.42), (110.0, 0.26), (146.83, 0.16), (174.61, 0.10), (220.0, 0.06)):
        for side, detune in ((left, 0.997), (right, 1.003)):
            wobble = 1 + 0.0012 * np.sin(2 * np.pi * (0.07 + note / 4000) * time + note)
            phase = 2 * np.pi * np.cumsum(note * detune * wobble) / SOUND_RATE
            tone = sum(np.sin(phase * n) / n ** (2.6 - tension * 0.7) for n in range(1, 7))
            side += level * tone * (0.55 + 0.45 * np.sin(2 * np.pi * 0.05 * time + note))
    for side in (left, right):
        wind = np.convolve(noise.standard_normal(len(time) + 2399), np.hanning(2400) / 1200, 'valid')
        side += wind * 2.2 * (0.35 + 0.65 * tension)
    fall = time - starts[BREAK] - 0.2
    deep = np.where(fall > 0, np.sin(2 * np.pi * (31 * fall + 9 * (1 - np.exp(-5 * np.clip(fall, 0, None))))) * np.exp(-1.1 * np.clip(fall, 0, None)), 0)
    both = np.stack([left + 1.4 * deep, right + 1.4 * deep], 1) * (0.5 + 0.5 * tension)[:, None]
    both *= (np.clip(time / 2.5, 0, 1) * np.clip((length - time) / 2.5, 0, 1))[:, None]
    both = np.tanh(both / np.percentile(np.abs(both), 99.5) * 0.9) * 0.6
    with wave.open(str(path), 'wb') as out:
        out.setnchannels(2)
        out.setsampwidth(2)
        out.setframerate(SOUND_RATE)
        out.writeframes((both * 32767).astype('<i2').tobytes())


def main():
    starts, length = plan()
    titles = [lettering(cut[4], 62) if cut[4] else None for cut in CUT]
    titles[-1] = lettering(CLOSING, 44, logo=True)
    filter_ = shade()
    with tempfile.TemporaryDirectory() as scratch:
        track = Path(scratch) / 'sound.wav'
        sound(length, starts, track)
        encoder = subprocess.Popen([
            'ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{WIDTH}x{HEIGHT}', '-r', str(RATE), '-i', '-',
            '-i', str(track), '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-maxrate', '2200k', '-bufsize', '4400k', '-pix_fmt', 'yuv420p',
            '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', str(target),
        ], stdin=subprocess.PIPE)
        for number in range(int(length * RATE)):
            clock = number / RATE
            image = scene(clock, starts)
            words, strength = words_now(clock, starts, length, titles)
            if words is not None:
                image = image * (1 - (1 - filter_) * strength)
                colours, solid = words
                image = image * (1 - solid * strength) + colours * solid * strength
            image = image * ease(clock / FADE_IN) * ease((length - clock) / FADE_OUT)
            # Fine grain, or eight bits would draw steps into the haze.
            image = image + grain.normal(0, 0.0055, (HEIGHT, WIDTH, 1)).astype(np.float32)
            encoder.stdin.write((np.clip(image, 0, 1) * 255 + 0.5).astype(np.uint8).tobytes())
        encoder.stdin.close()
        if encoder.wait():
            raise SystemExit('ffmpeg could not write the video.')
    print(f'{target}: {length:.1f} seconds, {target.stat().st_size / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
