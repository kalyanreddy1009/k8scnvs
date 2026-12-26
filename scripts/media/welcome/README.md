# Welcome film

The film on the welcome page is rendered once and packed for the browser. Every frame is a function of one moment from 0 to 1, so each frame renders on its own and machines can share the work.

## Requirements

- [Blender](https://www.blender.org/) 4.5 for `film.py`. It uses an NVIDIA GPU (OptiX or CUDA) when Blender finds one, and renders on the CPU otherwise, which is much slower.
- Python 3 with OpenCV, `imagecodecs` and NumPy.
- A `fonts` folder with the Latin 500-weight files of Geist and JetBrains Mono, saved as `sans.ttf` and `mono.ttf`.

## Steps

1. `film.py` renders 16-bit PNG frames with Blender.
2. `grade.py` adds the soft light and the falloff at the corners.
3. `masters.py` writes ten-bit AVIF masters.
4. `pack.py` writes the files in `public/welcome`.

Run these from this folder. The `frames`, `graded` and `masters` folders are working folders.

```sh
render() { blender -b --python film.py -- --shot $1 --layout $2 --frames $3 --out frames --fonts fonts; }
render journey wide 160;  render journey tall 100
render simulate wide 34;  render simulate tall 24
render learn wide 30;     render learn tall 22
render helm wide 32;      render helm tall 24
render cluster wide 30;   render cluster tall 22
```

Phones get fewer frames, because every frame is a download.

To share the frames of one shot between machines, add `--start 0 --step 2` to one run and `--start 1 --step 2` to the other. Copy the `frames` folder back together before grading.

The still moments are rendered at their own times. Each `--times` value is a moment from 0 to 1, and `--width 7680` gives the widest still.

```sh
blender -b --python film.py -- --shot journey --layout wide --times 0,0.17,0.36,0.5,0.7,0.88,1 --width 7680 --out frames --fonts fonts
blender -b --python film.py -- --shot journey --layout tall --times 0 --out frames --fonts fonts
for shot in simulate learn helm cluster; do
  blender -b --python film.py -- --shot $shot --layout wide --times 1 --width 7680 --out frames --fonts fonts
done
blender -b --python film.py -- --shot plate --layout wide --times 0,0.5,1 --width 7680 --out frames --fonts fonts
```

Then grade, encode and pack. The last command writes to the repository's `public/welcome` folder.
A still is only written in widths its picture really has. The ten stills on the welcome page also get a WebP copy, for browsers that cannot read AVIF.

The pictures in the repository now are not full renders yet. They were rendered smaller, mostly 1280 pixels wide, and enlarged to 2560 (1080 for the tall ones) with [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN). Some frames between two renders were made with [RIFE](https://github.com/hzwer/Practical-RIFE). The letters on the glass were then drawn again from the scene itself, so they are exact. Full renders from `film.py` can replace them shot by shot. After packing stills in other widths:

- Remove the old files of the same moment from `public/welcome/still`.
- Update the list in `src/welcome/stillWidths.ts`. A test compares it with the folder.
- Update the pictures in `welcome/index.html`, which are there for browsers without JavaScript.

```sh
python grade.py frames graded
python masters.py graded masters
python pack.py masters ../../../public/welcome
```

The pictures of the app further down the welcome page come from `npm run media:capture`.

The launch film in `docs/media/launch.mp4` is a separate piece and is not made here. Its music and sound effects are synthesised from scratch, with no samples or recordings.
