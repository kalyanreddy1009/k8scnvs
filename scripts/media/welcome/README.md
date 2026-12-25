# Welcome page pictures

The moving story on the welcome page is a set of rendered pictures that follow the scroll position.

1. `scene.py` renders the frames with [Blender](https://www.blender.org/) 4.5, best on a computer with a GPU. The `--fonts` folder holds the Latin 500-weight files of Geist and JetBrains Mono as `sans.ttf` and `mono.ttf`. Every frame renders on its own, so `--start` and `--step` can share the work between machines.
2. `glow.py` adds a soft glow to the links.
3. `pack.py` resizes the frames and writes the files in `public/welcome`.

```sh
for shape in wide tall; do
  blender -b --python scene.py -- --layout $shape --out $shape --fonts fonts
  python glow.py $shape
done
python pack.py wide tall
```

The moments that each passage of text shows are the `data-time` values in `welcome/index.html`. `BEATS` in `pack.py` repeats them for the still pictures.

The pictures of the app further down that page come from `npm run media:capture`.
