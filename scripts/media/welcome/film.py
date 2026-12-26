# SPDX-License-Identifier: AGPL-3.0-only
"""Renders the k8scnvs welcome film with Blender, one picture for each scroll step.

    blender -b --python film.py -- --shot journey --layout wide --frames 160 --out frames --fonts fonts

A file is a wall of smoked glass on a wet desert plain. It opens into its documents, a broken link
drowns the plain in red haze, the fix clears the air, and more Pods rise. The other shots
(simulate, learn, helm, cluster) are the same world at another hour.
Everything is a function of t (0 to 1), so any frame renders on its own and machines can share the work.
"""
import argparse
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector, noise

SHOTS = ['journey', 'simulate', 'learn', 'helm', 'cluster', 'plate']
parser = argparse.ArgumentParser()
parser.add_argument('--shot', choices=SHOTS, default='journey')
parser.add_argument('--layout', choices=['wide', 'tall'], default='wide')
parser.add_argument('--frames', type=int, default=160)
parser.add_argument('--start', type=int, default=0)
parser.add_argument('--step', type=int, default=1)
parser.add_argument('--only', default='', help='comma separated frame numbers')
parser.add_argument('--times', default='', help='comma separated moments from 0 to 1, instead of frame numbers')
parser.add_argument('--width', type=int, default=0, help='picture width in pixels')
parser.add_argument('--samples', type=int, default=160)
parser.add_argument('--out', default='frames')
parser.add_argument('--fonts', default='.')
args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
WIDE = args.layout == 'wide'
SHOT = args.shot

# ------------------------------------------------------------------ numbers and colours

def clamp(x): return max(0.0, min(1.0, x))
def span(t, a, b): return clamp((t - a) / (b - a))
def smooth(x): x = clamp(x); return x * x * x * (x * (6 * x - 15) + 10)
def lerp(a, b, x): return a + (b - a) * x
def mix(a, b, x): return tuple(lerp(p, q, x) for p, q in zip(a, b))

def srgb(value):
    channels = [int(value[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels) + (1.0,)

# The category colours come from src/components/resourceCategories.ts.
NETWORK, WORKLOAD, CONFIG, SECURITY, STORAGE = '#55c4d8', '#6f9ff8', '#d7b85c', '#b697e6', '#d89b5b'
BROKEN, ETCH = '#ff4a30', '#f6efe2'

# ------------------------------------------------------------------ scene helpers

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
FONT_SANS = bpy.data.fonts.load(os.path.join(args.fonts, 'sans.ttf'))
FONT_MONO = bpy.data.fonts.load(os.path.join(args.fonts, 'mono.ttf'))

def link(obj, parent=None):
    scene.collection.objects.link(obj)
    if parent:
        obj.parent = parent
    return obj

def empty(name, parent=None):
    return link(bpy.data.objects.new(name, None), parent)

def principled(name, **inputs):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes['Principled BSDF']
    for key, value in inputs.items():
        shader.inputs[key.replace('_', ' ')].default_value = value
    return mat

def glass(name):
    """Smoked glass: dark in the mass, clear enough for the sky behind it to glow through."""
    return principled(name, Base_Color=srgb('#a4adb5'), Roughness=0.05, IOR=1.40, Transmission_Weight=0.93,
                      Metallic=0.0, Coat_Weight=0.6, Coat_Roughness=0.03)

class Ink:
    """Something that gives light. Its strength and colour change with the story."""
    def __init__(self, name, colour, strength=1.0):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        nodes, links = self.mat.node_tree.nodes, self.mat.node_tree.links
        nodes.clear()
        out = nodes.new('ShaderNodeOutputMaterial')
        self.mixer = nodes.new('ShaderNodeMixShader')
        self.emit = nodes.new('ShaderNodeEmission')
        clear = nodes.new('ShaderNodeBsdfTransparent')
        links.new(clear.outputs[0], self.mixer.inputs[1])
        links.new(self.emit.outputs[0], self.mixer.inputs[2])
        links.new(self.mixer.outputs[0], out.inputs['Surface'])
        self.colour = srgb(colour)
        self.set(strength)

    def set(self, strength, colour=None, alpha=1.0):
        self.emit.inputs['Strength'].default_value = strength
        self.emit.inputs['Color'].default_value = colour or self.colour
        self.mixer.inputs['Fac'].default_value = alpha

def slab(name, w, h, d, mat, parent=None, bevel=0.10):
    """A standing slab. Its origin is in the middle of its foot."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = Vector((v.co.x * w, v.co.y * d, (v.co.z + 0.5) * h))
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=3, profile=0.5, affect='EDGES')
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    for polygon in mesh.polygons:
        polygon.use_smooth = True
    obj = link(bpy.data.objects.new(name, mesh), parent)
    obj.modifiers.new('flat faces', 'WEIGHTED_NORMAL').keep_sharp = True
    return obj

def text(body, size, ink, font, parent):
    curve = bpy.data.curves.new('text', 'FONT')
    curve.body, curve.size, curve.font = body, size, font
    curve.align_x, curve.align_y = 'LEFT', 'CENTER'
    curve.materials.append(ink.mat)
    obj = link(bpy.data.objects.new('text', curve), parent)
    obj.rotation_euler = (math.radians(90), 0, 0)
    for flag in ('visible_shadow', 'visible_volume_scatter', 'visible_diffuse'):
        setattr(obj, flag, False)
    return obj

def show(root, visible):
    for obj in [root, *root.children_recursive]:
        obj.hide_render = not visible

# ------------------------------------------------------------------ the story's files

FILES = {
    'ingress': ('Ingress', NETWORK, ['apiVersion: networking.k8s.io/v1', 'kind: Ingress', 'metadata:', '  name: storefront',
                                     'spec:', '  defaultBackend:', '    service:', '      name: storefront', '      port:', '        number: 80']),
    'service': ('Service', NETWORK, ['apiVersion: v1', 'kind: Service', 'metadata:', '  name: storefront', 'spec:', '  selector:',
                                     '    app: missing', '  ports:', '    - port: 80']),
    'deployment': ('Deployment', WORKLOAD, ['apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: storefront', 'spec:',
                                            '  replicas: 2', '  selector:', '    matchLabels:', '      app: storefront', '  template:',
                                            '    metadata:', '      labels:', '        app: storefront']),
    'config': ('ConfigMap', CONFIG, ['apiVersion: v1', 'kind: ConfigMap', 'metadata:', '  name: settings', 'data:', '  currency: EUR']),
}
SELECTOR_ROW = 6
TOWER = (11.0, 36.0, 1.5)
POD = (5.4, 12.5, 0.9)
FLOAT = 1.1

class Tower:
    """One resource: glass, its YAML etched in light, and a thread of its category colour."""
    def __init__(self, title, colour, lines=(), size=TOWER, label=1.5, code=0.52):
        self.size = size
        w, h, d = size
        self.root = empty(title)
        self.body = slab(title, w, h, d, glass(title), self.root, bevel=0.22 if w > 8 else 0.12)
        self.colour = srgb(colour)
        self.thread = Ink(title + ' thread', colour, 3)
        strip = slab(title + ' thread', 0.16 if w > 8 else 0.11, h * 0.94, 0.05, self.thread.mat, self.root, bevel=0.01)
        strip.location = (-w / 2 + w * 0.055, -d / 2 - 0.03, h * 0.03)
        self.label_ink, self.code_ink = Ink(title + ' label', ETCH, 2.2), Ink(title + ' code', ETCH, 0.7)
        left = -w / 2 + w * 0.125
        self.label = text(title, label, self.label_ink, FONT_SANS, self.root)
        self.label.location = (left, -d / 2 - 0.02, h - label * 1.75)
        self.rows = []
        top = h - label * 3.5
        for index, row in enumerate(lines):
            obj = text(row, code, self.code_ink, FONT_MONO, self.root)
            obj.location = (left, -d / 2 - 0.02, top - index * code * 1.75)
            self.rows.append(obj)

    def place(self, x, y, z=FLOAT, turn=0.0, tilt=0.0):
        self.root.location = (x, y, z)
        self.root.rotation_euler = (math.radians(tilt), 0, math.radians(turn))

    def light(self, thread=3.0, label=2.2, code=0.7):
        self.thread.set(thread)
        self.label_ink.set(label, alpha=clamp(label * 3))
        self.code_ink.set(code, alpha=clamp(code * 6))

# ------------------------------------------------------------------ links drawn on the plain, like the lines in the app

STEPS = 96

def rounded(corners, radius=4.5):
    pts = [Vector((*c, 0.0)) for c in corners]
    path = [pts[0]]
    for before, corner, after in zip(pts, pts[1:], pts[2:]):
        r = min(radius, (corner - before).length / 2, (after - corner).length / 2)
        if r < 1e-3:
            path.append(corner)
            continue
        enter, leave = corner + (before - corner).normalized() * r, corner + (after - corner).normalized() * r
        for i in range(13):
            u = i / 12
            path.append(enter * (1 - u) ** 2 + corner * 2 * u * (1 - u) + leave * u * u)
    path.append(pts[-1])
    lengths = [0.0]
    for p, q in zip(path, path[1:]):
        lengths.append(lengths[-1] + (q - p).length)
    total, out, j = lengths[-1] or 1.0, [], 0
    for i in range(STEPS):
        d = total * i / (STEPS - 1)
        while j < len(path) - 2 and lengths[j + 1] < d:
            j += 1
        p = path[j].lerp(path[j + 1], (d - lengths[j]) / ((lengths[j + 1] - lengths[j]) or 1.0))
        out.append((p.x, p.y, 0.14))
    return out

def route(a, b, sideways=True):
    if sideways:
        middle = (a[0] + b[0]) / 2
        return rounded([a, (middle, a[1]), (middle, b[1]), b])
    middle = (a[1] + b[1]) / 2
    return rounded([a, (a[0], middle), (b[0], middle), b])

class Beam:
    def __init__(self, colour, radius=0.12):
        self.colour = srgb(colour)
        self.ink, self.hot = Ink('beam', colour, 14), Ink('pulse', ETCH, 60)
        self.tube, self.pulse = self.line(radius, self.ink), self.line(radius * 1.25, self.hot)

    def line(self, radius, ink):
        curve = bpy.data.curves.new('beam', 'CURVE')
        curve.dimensions, curve.bevel_depth, curve.bevel_resolution, curve.use_fill_caps = '3D', radius, 3, True
        curve.splines.new('POLY').points.add(STEPS - 1)
        curve.materials.append(ink.mat)
        return link(bpy.data.objects.new('beam', curve))

    def draw(self, points, drawn=1.0, pulse=None, colour=None, strength=24.0):
        self.tube.hide_render = drawn <= 0.004 or strength <= 0
        self.pulse.hide_render = pulse is None or not 0 < pulse < 1.2
        for obj in (self.tube, self.pulse):
            for point, co in zip(obj.data.splines[0].points, points):
                point.co = (*co, 1.0)
        self.tube.data.bevel_factor_end = clamp(drawn)
        self.ink.set(strength, colour or self.colour)
        if not self.pulse.hide_render:
            self.pulse.data.bevel_factor_start, self.pulse.data.bevel_factor_end = clamp(pulse - 0.2), clamp(pulse)

# ------------------------------------------------------------------ the figure: one person, seen from behind

def person():
    """A long coat, shoulders and a head. Only ever a small silhouette, there to give the glass its size."""
    root = empty('person')
    mat = principled('coat', Base_Color=srgb('#15161a'), Roughness=0.85)
    # Height, then half the width and half the depth of the body there.
    rings = [(0.00, 0.21, 0.13), (0.10, 0.22, 0.14), (0.45, 0.205, 0.135), (0.85, 0.185, 0.125), (1.05, 0.175, 0.115), (1.28, 0.205, 0.125),
             (1.43, 0.225, 0.12), (1.50, 0.19, 0.105), (1.545, 0.085, 0.08), (1.60, 0.062, 0.065), (1.64, 0.078, 0.088), (1.70, 0.092, 0.105),
             (1.77, 0.092, 0.108), (1.83, 0.072, 0.085), (1.86, 0.03, 0.035)]
    bm, turns, loops = bmesh.new(), 28, []
    for z, rx, ry in rings:
        sway = 0.012 * math.sin(z * 2.1)
        # The hem falls in soft folds.
        fold = 0.10 * max(0, 1 - z / 0.9)
        loops.append([bm.verts.new((sway + rx * (1 + fold * math.sin(5 * a + 1)) * math.cos(a), ry * (1 + fold * math.sin(4 * a)) * math.sin(a), z + 0.12))
                      for a in (2 * math.pi * i / turns for i in range(turns))])
    for low, high in zip(loops, loops[1:]):
        for i in range(turns):
            bm.faces.new((low[i], low[(i + 1) % turns], high[(i + 1) % turns], high[i]))
    bm.faces.new(loops[0][::-1])
    bm.faces.new(loops[-1])
    for side in (-1, 1):
        limbs = [((side * 0.225, 0.0, 1.50), (side * 0.262, 0.01, 1.12), 0.058), ((side * 0.262, 0.01, 1.12), (side * 0.235, -0.05, 0.80), 0.046),
                 ((side * 0.085, 0.0, 0.2), (side * 0.095, 0.02, 0.0), 0.062)]
        for start, end, r in limbs:
            a, b = Vector(start), Vector(end)
            made = bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=r, radius2=r * 0.86, depth=(b - a).length)
            turn = (b - a).to_track_quat('Z', 'Y').to_matrix()
            for v in made['verts']:
                v.co = turn @ v.co + (a + b) / 2
    mesh = bpy.data.meshes.new('person')
    bm.to_mesh(mesh)
    bm.free()
    for polygon in mesh.polygons:
        polygon.use_smooth = True
    mesh.materials.append(mat)
    body = link(bpy.data.objects.new('person', mesh), root)
    body.modifiers.new('soft', 'SUBSURF').render_levels = 2
    return root

# ------------------------------------------------------------------ the plain and its dunes

def ground():
    """Flat and wet in the middle, dunes all around. One grid, finer where the camera is."""
    n = 420
    line = np.linspace(-1, 1, n)
    axis = np.sign(line) * (np.abs(line) ** 2.1) * 1500
    xs, ys = np.meshgrid(axis, axis)
    far = np.clip((np.hypot(xs * 0.8, ys) - 190) / 330, 0, 1)
    far = far * far * (3 - 2 * far)
    heights = np.zeros_like(xs)
    for i, j in np.argwhere(far > 0):
        p = Vector((xs[i, j] / 330, ys[i, j] / 210, 3.1))
        warp = noise.noise(p * 0.7) * 0.8
        ridge = 1 - abs(noise.noise(Vector((p.x + warp, p.y + warp * 0.6, p.z))) * 1.7)
        heights[i, j] = far[i, j] * (max(0, ridge) ** 2.2 * 58 + 7 * noise.noise(p * 3.1))
    mesh = bpy.data.meshes.new('ground')
    index = np.arange(n * n).reshape(n, n)
    faces = np.stack([index[:-1, :-1], index[:-1, 1:], index[1:, 1:], index[1:, :-1]], -1).reshape(-1, 4)
    mesh.from_pydata(np.stack([xs, ys, heights], -1).reshape(-1, 3).tolist(), [], faces.tolist())
    for polygon in mesh.polygons:
        polygon.use_smooth = True
    mat = bpy.data.materials.new('ground')
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = nodes['Principled BSDF']

    def node(kind, settings=None, **inputs):
        made = nodes.new(kind)
        for key, value in (settings or {}).items():
            setattr(made, key, value)
        for key, value in inputs.items():
            made.inputs[key.replace('_', ' ')].default_value = value
        return made

    where = node('ShaderNodeNewGeometry').outputs['Position']
    # Water lies in long shallow pools. Sand shows between them, and takes over towards the dunes.
    lake = SHOT == 'cluster'
    stretch = node('ShaderNodeVectorMath', {'operation': 'MULTIPLY'})
    stretch.inputs[1].default_value = (0.55, 1.5, 1)
    links.new(where, stretch.inputs[0])
    pools = node('ShaderNodeTexNoise', Scale=0.021, Detail=5.0, Roughness=0.52)
    links.new(stretch.outputs[0], pools.inputs['Vector'])
    wet = node('ShaderNodeMapRange', From_Min=-0.5 if lake else 0.40, From_Max=-0.4 if lake else 0.56)
    links.new(pools.outputs['Fac'], wet.inputs['Value'])
    centre = node('ShaderNodeVectorMath', {'operation': 'LENGTH'})
    links.new(where, centre.inputs[0])
    shore = node('ShaderNodeMapRange', From_Min=300 if lake else 120, From_Max=420 if lake else 230, To_Min=1, To_Max=0)
    links.new(centre.outputs['Value'], shore.inputs['Value'])
    water = node('ShaderNodeMath', {'operation': 'MULTIPLY'})
    links.new(wet.outputs[0], water.inputs[0])
    links.new(shore.outputs[0], water.inputs[1])

    ripples = node('ShaderNodeTexWave', {'bands_direction': 'Y'}, Scale=0.62, Distortion=5.5, Detail=2.5, Detail_Scale=0.55)
    links.new(where, ripples.inputs['Vector'])
    grain = node('ShaderNodeTexNoise', Scale=2.4, Detail=8.0)
    links.new(where, grain.inputs['Vector'])
    relief = node('ShaderNodeMath', {'operation': 'MULTIPLY_ADD'})
    relief.inputs[1].default_value = 0.35
    links.new(grain.outputs['Fac'], relief.inputs[0])
    links.new(ripples.outputs['Fac'], relief.inputs[2])
    bump = node('ShaderNodeBump', Distance=0.10)
    links.new(relief.outputs[0], bump.inputs['Height'])
    for low, high, target in ((0.85, 0.018, bump.inputs['Strength']), (0.78, 0.045, shader.inputs['Roughness'])):
        change = node('ShaderNodeMapRange', To_Min=low, To_Max=high)
        links.new(water.outputs[0], change.inputs['Value'])
        links.new(change.outputs[0], target)
    links.new(bump.outputs[0], shader.inputs['Normal'])
    tone = node('ShaderNodeMix', {'data_type': 'RGBA'})
    tone.inputs[6].default_value, tone.inputs[7].default_value = srgb('#7d6f60'), srgb('#1b1c1e')
    links.new(water.outputs[0], tone.inputs['Factor'])
    links.new(tone.outputs[2], shader.inputs['Base Color'])
    shader.inputs['Specular IOR Level'].default_value = 0.62
    mesh.materials.append(mat)
    return link(bpy.data.objects.new('ground', mesh))

# ------------------------------------------------------------------ sky, sun and air

class Weather:
    """The hour and the air. Changing only this changes the whole scene."""
    def __init__(self):
        world = scene.world = bpy.data.worlds.new('sky')
        world.use_nodes = True
        nodes, links = world.node_tree.nodes, world.node_tree.links
        self.background = nodes['Background']
        ray = nodes.new('ShaderNodeTexCoord').outputs['Generated']

        def maths(operation, a, b=0.0):
            made = nodes.new('ShaderNodeMath')
            made.operation = operation
            for slot, value in enumerate((a, b)):
                if isinstance(value, (int, float)):
                    made.inputs[slot].default_value = value
                else:
                    links.new(value, made.inputs[slot])
            return made.outputs[0]

        def vector(operation):
            made = nodes.new('ShaderNodeVectorMath')
            made.operation = operation
            return made

        split = nodes.new('ShaderNodeSeparateXYZ')
        links.new(ray, split.inputs[0])
        self.sky = nodes.new('ShaderNodeMix')
        self.sky.data_type = 'RGBA'
        links.new(maths('POWER', maths('ABSOLUTE', split.outputs['Z']), 0.52), self.sky.inputs['Factor'])
        self.towards = vector('DOT_PRODUCT')
        links.new(ray, self.towards.inputs[0])
        facing = maths('MAXIMUM', self.towards.outputs['Value'], 0.0)
        glow = maths('ADD', maths('MULTIPLY', maths('POWER', facing, 9.0), 0.55), maths('MULTIPLY', maths('POWER', facing, 90.0), 1.6))
        self.halo = vector('SCALE')
        links.new(glow, self.halo.inputs['Scale'])
        total = vector('ADD')
        links.new(self.sky.outputs[2], total.inputs[0])
        links.new(self.halo.outputs[0], total.inputs[1])
        links.new(total.outputs[0], self.background.inputs['Color'])
        lamp = bpy.data.lights.new('sun', 'SUN')
        lamp.angle = math.radians(1.1)
        self.sun = link(bpy.data.objects.new('sun', lamp))
        self.air = self.box('air', (2400, 2400, 62), 30.0)
        self.mist = self.box('mist', (2300, 2300, 7), 3.4)

    def box(self, name, size, z):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, z))
        obj = bpy.context.object
        obj.name, obj.scale = name, size
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        nodes.clear()
        out, scatter = nodes.new('ShaderNodeOutputMaterial'), nodes.new('ShaderNodeVolumeScatter')
        scatter.inputs['Anisotropy'].default_value = 0.74
        mat.node_tree.links.new(scatter.outputs[0], out.inputs['Volume'])
        obj.data.materials.append(mat)
        return scatter

    def set(self, horizon, zenith, sun, power, elevation, azimuth, air, mist, sky, exposure, tint):
        self.sky.inputs[6].default_value, self.sky.inputs[7].default_value = horizon, zenith
        a, e = math.radians(azimuth), math.radians(elevation)
        towards = Vector((math.sin(a) * math.cos(e), math.cos(a) * math.cos(e), math.sin(e)))
        self.towards.inputs[1].default_value = towards
        self.halo.inputs[0].default_value = [c * power * 0.30 for c in sun[:3]]
        self.background.inputs['Strength'].default_value = sky
        self.sun.data.color, self.sun.data.energy = sun[:3], power
        self.sun.rotation_euler = towards.to_track_quat('Z', 'Y').to_euler()
        self.air.inputs['Density'].default_value, self.mist.inputs['Density'].default_value = air, mist
        self.air.inputs['Color'].default_value = self.mist.inputs['Color'].default_value = tint
        scene.view_settings.exposure = exposure

def hour(horizon, zenith, sun, power, elevation, azimuth, air, mist, sky, exposure, tint='#ffffff'):
    return srgb(horizon), srgb(zenith), srgb(sun), power, elevation, azimuth, air, mist, sky, exposure, srgb(tint)

# The air itself stays neutral: tinted haze swallows its own colour over distance. The sun and the sky bring the hue.
COLD = hour('#8fa6b4', '#18232c', '#dbe8ef', 7.5, 9, 6, 0.0056, 0.010, 0.28, -0.90)
OPENING = hour('#e0a873', '#2c3540', '#ffc27c', 11.0, 9, 7, 0.0052, 0.010, 0.28, -0.95)
DESERT = hour('#d99550', '#3d3028', '#ffb265', 9.0, 12, -6, 0.0046, 0.008, 0.28, -1.10)
BREAK = hour('#c22c0e', '#1a0504', '#ff4a18', 11.0, 10, 26, 0.0112, 0.012, 0.62, -1.05)
CLEAR = hour('#7fb4be', '#0f2a33', '#dff2f2', 7.0, 13, 24, 0.0030, 0.006, 0.28, -1.55)
MORNING = hour('#e3b67c', '#2f4a57', '#ffca84', 10.0, 13, -14, 0.0036, 0.007, 0.30, -1.20)
ABOVE = hour('#e0bd8c', '#33505f', '#ffd498', 7.0, 15, 24, 0.0030, 0.006, 0.44, -1.10)
DUSK = hour('#5f7ea3', '#0b1422', '#bcd2ff', 7.0, 9, 8, 0.0038, 0.008, 0.26, -1.35)
PALE = hour('#c8b56c', '#2c2e1d', '#ffdf8c', 10.0, 17, 6, 0.0044, 0.008, 0.24, -2.25)
JADE = hour('#6aa48c', '#091814', '#c8ecc6', 7.0, 11, 4, 0.0038, 0.007, 0.26, -1.50)
NIGHT = hour('#4a6d86', '#070f17', '#b4d2e6', 4.2, 10, 8, 0.0024, 0.004, 0.32, -1.20)

def blend(keys, t):
    """The two keys around t, and how far it is from one to the other. It comes to rest at each key."""
    for before, after in zip(keys, keys[1:]):
        if t <= after[0]:
            break
    return before, after, smooth(span(t, before[0], after[0]))

def weather_at(keys, t):
    before, after, x = blend(keys, t)
    return [mix(a, b, x) if isinstance(a, tuple) else lerp(a, b, x) for a, b in zip(before[1], after[1])]

# ------------------------------------------------------------------ camera

lens = bpy.data.cameras.new('camera')
lens.sensor_width, lens.sensor_fit, lens.clip_end = 36, 'HORIZONTAL', 6000
lens.dof.use_dof = True
camera = link(bpy.data.objects.new('camera', lens))
scene.camera = camera

def look(keys, t):
    """Keys: time, where the camera is, what it looks at, focal length, sideways and upward shift, aperture."""
    before, after, x = blend(keys, t)
    place = Vector(before[1]).lerp(Vector(after[1]), x)
    target = Vector(before[2]).lerp(Vector(after[2]), x)
    camera.location = place
    camera.rotation_euler = (target - place).to_track_quat('-Z', 'Y').to_euler()
    lens.lens, lens.shift_x, lens.shift_y, lens.dof.aperture_fstop = (lerp(before[i], after[i], x) for i in range(3, 7))
    lens.dof.focus_distance = (target - place).length

# ------------------------------------------------------------------ the shots

weather = Weather()
ground()

def edge(place, size, side):
    return place[0] + side * (size[0] / 2 + 0.5), place[1]

def journey():
    towers = {key: Tower(title, colour, lines) for key, (title, colour, lines) in FILES.items()}
    order = ['ingress', 'service', 'deployment', 'config']
    service = towers['service']
    wrong, right = Ink('wrong', BROKEN, 5), Ink('right', NETWORK, 12)
    row = service.rows[SELECTOR_ROW]
    row.data.materials[0] = wrong.mat
    fixed_row = text('    app: storefront', 0.52, right, FONT_MONO, service.root)
    fixed_row.location = row.location
    places = {'ingress': (-46, 0), 'service': (-16, 0), 'deployment': (46, 0), 'config': (46, 34)}
    # Where each Pod stands: the first two while there are two, and all of them once there are five.
    two, five = {0: 9.5, 1: -9.5}, {0: 13, 1: 0, 2: -13, 3: 26, 4: -26}
    pods = [Tower(f'Pod {i + 1}', WORKLOAD, size=POD, label=1.05) for i in range(5)]
    entry, settings = Beam(NETWORK), Beam(CONFIG)
    selects, owns = [Beam(NETWORK) for _ in pods], [Beam(WORKLOAD) for _ in pods]
    someone = person()
    if WIDE:
        views = [
            (0.00, (0, -112, 3.6), (0, 0, 3.6), 33, -0.165, 0.082, 4.0),
            (0.17, (2, -100, 3.8), (0, 0, 3.8), 33, -0.140, 0.086, 4.0),
            (0.36, (74, -126, 17), (2, 4, 12), 31, -0.11, 0.03, 6.0),
            (0.50, (-24, -84, 2.3), (4.7, 0, 2.9), 32, -0.14, 0.165, 3.2),
            (0.70, (-19, -88, 4.0), (9, 0, 5.5), 32, -0.14, 0.135, 3.6),
            (0.88, (66, -122, 46), (3, 2, 5), 31, -0.12, 0.04, 5.0),
            (1.00, (4, -124, 146), (2, 2, 0), 37, 0.0, 0.085, 9.0),
        ]
    else:
        views = [
            (0.00, (0, -104, 4.2), (0, 0, 9), 34, 0.0, -0.24, 4.0),
            (0.17, (2, -98, 4.6), (0, 0, 9), 30, 0.0, -0.24, 4.0),
            (0.36, (92, -120, 18), (3, 4, 9), 40, 0.0, -0.26, 6.0),
            (0.50, (-34, -72, 8), (-2, 4, 10), 24, 0.0, -0.22, 3.2),
            (0.70, (-30, -78, 10), (0, 4, 10), 24, 0.0, -0.22, 3.6),
            (0.88, (-74, -104, 34), (2, 2, 6), 25, 0.0, -0.22, 5.0),
            (1.00, (-148, 2, 165), (6, 2, 0), 46, 0.0, -0.22, 9.0),
        ]
    skies = [(0.0, COLD), (0.17, OPENING), (0.36, DESERT), (0.50, BREAK), (0.70, CLEAR), (0.88, MORNING), (1.0, ABOVE)]

    def pose(t):
        # The wall opens first: four slabs with the sun in the gaps. Then each one travels to its place.
        opened, named = smooth(span(t, 0.05, 0.17)), smooth(span(t, 0.04, 0.16))
        for index, key in enumerate(order):
            away = smooth(span(t, 0.15 + 0.012 * index, 0.33 + 0.012 * index))
            wall = (index - 1.5) * lerp(11.03, 14.6, opened)
            towers[key].place(lerp(wall, places[key][0], away), lerp(0, places[key][1], away), FLOAT + 1.6 * math.sin(math.pi * away))
            quiet = 1 - smooth(span(t, 0.40, 0.47)) * (1 - smooth(span(t, 0.74, 0.82))) if key == 'ingress' else 1
            towers[key].light(thread=lerp(0.0, 9.0, named) * quiet, label=lerp(0.0, 8.0, named) * quiet, code=lerp(1.5, 3.0, named) * quiet)
        fixed, alarm = smooth(span(t, 0.57, 0.64)), smooth(span(t, 0.40, 0.48))
        row.hide_render, fixed_row.hide_render = fixed > 0.5, fixed <= 0.5
        wrong.set(lerp(2, 22, alarm), mix(srgb(ETCH), srgb(BROKEN), alarm))
        linked, grow = smooth(span(t, 0.28, 0.36)), smooth(span(t, 0.73, 0.85))
        entry.draw(route(edge(places['ingress'], TOWER, 1), edge(places['service'], TOWER, -1)), linked,
                   span(t, 0.62, 0.68) * 1.25 if 0.62 < t < 0.68 else None)
        settings.draw(route((places['config'][0], places['config'][1] - 2), (places['deployment'][0], places['deployment'][1] + 2), False), linked)
        for index, pod in enumerate(pods):
            first = index < 2
            start, end = (0.22 + 0.02 * index, 0.33 + 0.02 * index) if first else (0.74 + 0.022 * (index - 2), 0.84 + 0.022 * (index - 2))
            risen = smooth(span(t, start, end))
            place = (15, lerp(two[index], five[index], grow) if first else five[index])
            pod.place(*place, lerp(-POD[1] - 0.5, FLOAT * 0.7, risen))
            show(pod.root, risen > 0.001)
            joined = smooth(span(risen, 0.75, 1))
            lit = fixed if first else joined
            pod.light(thread=lerp(0.0, 11.0, lit), label=lerp(1.0, 8.0, lit), code=0)
            select = route(edge(places['service'], TOWER, 1), edge(place, POD, -1))
            own = route(edge(places['deployment'], TOWER, -1), edge(place, POD, 1))
            if first:
                owns[index].draw(own, smooth(span(t, 0.30, 0.36)))
                reach = lerp(0.36 * smooth(span(t, 0.31, 0.38)), 1, fixed)
                selects[index].draw(select, reach, span(t, 0.645, 0.70) * 1.25 if 0.645 < t < 0.70 else None,
                                    mix(srgb(BROKEN), srgb(NETWORK), smooth(span(t, 0.57, 0.60))), lerp(lerp(24, 60, alarm), 24, fixed))
            else:
                owns[index].draw(own, joined)
                selects[index].draw(select, joined)
        # First in front of the wall, later at the end of the broken link. The walk between the two is seen from far away.
        walked = smooth(span(t, 0.17, 0.36))
        someone.location = (lerp(-27 if WIDE else -9, -16.2, walked), lerp(-58, -45, walked), 0)
        someone.rotation_euler = (0, 0, math.radians(lerp(-14, -24, walked)))
        look(views, t)
        weather.set(*weather_at(skies, t))
    return pose

def simulate():
    """Five Pods. One goes dark and sinks, its traffic moves to the others, and a new one rises."""
    service = Tower('Service', NETWORK, FILES['service'][2][:4])
    xs = [-34, -17, 0, 17, 34]
    pods = [Tower(f'Pod {i + 1}', WORKLOAD, size=(7.5, 21, 1.1), label=1.35) for i in range(6)]
    beams = [Beam(NETWORK, 0.2) for _ in pods]
    someone = person()
    someone.location = (-3.5, -27, 0)
    views = [(0.0, (-10, -112, 4.6), (4, 0, 4.6), 32, -0.115, 0.045, 4.0), (1.0, (4, -104, 6.0), (3, 0, 5.4), 32, -0.115, 0.045, 4.0)] if WIDE else [
        (0.0, (-52, -112, 6), (0, 0, 8), 36, 0.0, -0.24, 4.0), (1.0, (-44, -106, 8), (0, 0, 8), 36, 0.0, -0.24, 4.0)]
    def pose(t):
        service.place(0, 44)
        service.light(9, 8, 3)
        failed, back = smooth(span(t, 0.18, 0.42)), smooth(span(t, 0.56, 0.86))
        for index, pod in enumerate(pods):
            x = xs[index] if index < 5 else xs[1]
            z, tilt, lit = FLOAT, 0.0, 1.0
            if index == 1:
                z, tilt, lit = lerp(FLOAT, -23, smooth(span(t, 0.30, 0.60))), lerp(0, 7, failed), 1 - smooth(span(t, 0.12, 0.2))
            if index == 5:
                z, lit = lerp(-23, FLOAT, back), smooth(span(t, 0.8, 0.95))
            pod.place(x, 0, z, tilt=tilt)
            show(pod.root, z > -22.5)
            pod.light(thread=12 * lit, label=lerp(0.6, 8, lit), code=0)
            beams[index].draw(route((0, 42), (x, 1.2), False), 1 if index < 5 else smooth(span(t, 0.78, 0.92)), strength=26 * lit,
                              pulse=span(t, 0.24, 0.5) * 1.25 if index in (0, 2) and 0.24 < t < 0.5 else None)
        look(views, t)
        weather.set(*DUSK)
    return pose

def learn():
    """Twenty-seven steps, one for each lesson, climbing out of the haze into the light."""
    steps = []
    for index in range(27):
        ink, root = Ink(f'edge {index}', ETCH, 1), empty(f'step {index}')
        slab('step', 15, 1.0, 3.6, glass(f'step {index}'), root, bevel=0.07)
        strip = slab('edge', 14.4, 0.07, 0.05, ink.mat, root, bevel=0.01)
        strip.location = (0, -1.83, 0.9)
        root.location = (math.sin(index * 0.09) * 3, -38 + index * 4.0, 0.2 + index * 1.28)
        steps.append((root, ink))
    someone = person()
    views = [(0.0, (-17, -86, 5), (2, 10, 15), 34, -0.12, 0.02, 4.0), (1.0, (-13, -76, 8), (2, 14, 18), 34, -0.12, 0.02, 4.0)] if WIDE else [
        (0.0, (-17, -84, 5), (2, 10, 14), 33, 0.0, -0.22, 4.0), (1.0, (-13, -76, 8), (2, 14, 17), 33, 0.0, -0.22, 4.0)]
    def pose(t):
        climb = lerp(5.0, 13.0, smooth(t))
        for index, (root, ink) in enumerate(steps):
            ink.set(lerp(0.4, 16, smooth((climb + 1.2 - index) / 1.6)))
        under = steps[int(round(climb))][0].location
        someone.location = (under.x + 1.4, under.y - 0.4, under.z + 1.0)
        look(views, t)
        weather.set(*PALE)
    return pose

def helm():
    """One chart, and the resources folded up inside it, drawn out like a hand of cards."""
    names = [('Chart', ETCH), ('Deployment', WORKLOAD), ('Service', NETWORK), ('Ingress', NETWORK), ('ConfigMap', CONFIG), ('ServiceAccount', SECURITY)]
    sheets = [Tower(title, colour, size=(13, 31, 0.5), label=1.02) for title, colour in names]
    someone = person()
    someone.location = (-17, -48, 0)
    views = [(0.0, (-16, -92, 3.6), (0, 0, 3.6), 32, -0.16, 0.07, 4.0), (1.0, (-24, -88, 4.8), (6, 0, 4.8), 31, -0.145, 0.07, 4.0)] if WIDE else [
        (0.0, (-30, -86, 3.2), (4, 0, 9), 34, 0.0, -0.24, 4.0), (1.0, (-40, -84, 5), (15, 10, 9), 33, 0.0, -0.24, 4.0)]
    def pose(t):
        for index, sheet in enumerate(sheets):
            go = smooth(span(t, 0.05 + 0.035 * (5 - index), 0.70 + 0.05 * (5 - index)))
            sheet.place(lerp(4, -8 + index * 10.2, go), index * lerp(0.62, 6.5, go), FLOAT)
            sheet.light(thread=lerp(0.8, 11, go), label=lerp(0.0 if index else 7.0, 8.0, smooth(span(go, 0.45, 0.9))), code=0)
        look(views, t)
        weather.set(*JADE)
    return pose

def cluster():
    """Still water. Above it the files, in it the live cluster, and one of the towers does not match."""
    plan = [('Ingress', NETWORK, -20, 25), ('Service', NETWORK, 3, 31), ('Deployment', WORKLOAD, 26, 36), ('ConfigMap', CONFIG, 49, 23)]
    drifted = 'Deployment'
    above = [Tower(title, colour, size=(10, h, 1.4)) for title, colour, _, h in plan]
    below = [Tower(title, BROKEN if title == drifted else colour, size=(10, h * (0.55 if title == drifted else 1), 1.4)) for title, colour, _, h in plan]
    someone = person()
    someone.location = (-31, -26, 0)
    # The water shows a different set of towers from the one that stands above it.
    for tower in above:
        for obj in tower.root.children_recursive:
            obj.visible_glossy = False
    for tower in below:
        for obj in tower.root.children_recursive:
            obj.visible_camera = obj.visible_shadow = obj.visible_volume_scatter = obj.visible_transmission = False
    views = [(0.0, (-4, -156, 9), (2, 0, 4), 33, -0.05, 0.0, 6.0), (1.0, (4, -148, 11), (4, 0, 3), 33, -0.05, 0.0, 6.0)] if WIDE else [
        (0.0, (12, -150, 9), (14, 0, 2), 42, 0.0, -0.24, 6.0), (1.0, (16, -144, 11), (15, 0, 1), 42, 0.0, -0.24, 6.0)]
    def pose(t):
        found = smooth(span(t, 0.3, 0.7))
        for (title, _, x, _), up, down in zip(plan, above, below):
            up.place(x, 0, 0.6)
            # A little in front, so the glass above does not show it from the inside.
            down.place(x, -2.4, 0.6)
            up.light(thread=9, label=8, code=0)
            down.light(thread=lerp(9, 60, found) if title == drifted else 9, label=8, code=0)
        look(views, t)
        weather.set(*NIGHT)
    return pose

def plate():
    """The empty plain, for the quiet surfaces inside the app: calm at 0, a fault at 0.5, night at 1."""
    monolith = slab('far slab', 11, 36, 1.5, glass('far slab'))
    monolith.location = (34, 120, FLOAT)
    someone = person()
    someone.location = (26, -20, 0)
    views = [(0.0, (0, -110, 4), (0, 0, 4), 33, 0, 0.0, 6.0), (1.0, (0, -110, 4), (0, 0, 4), 33, 0, 0.0, 6.0)]
    def pose(t):
        look(views, t)
        weather.set(*weather_at([(0, COLD), (0.5, BREAK), (1, NIGHT)], t))
    return pose

pose = {'journey': journey, 'simulate': simulate, 'learn': learn, 'helm': helm, 'cluster': cluster, 'plate': plate}[SHOT]()

# ------------------------------------------------------------------ render

scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
for kind in ('OPTIX', 'CUDA'):
    try:
        prefs.compute_device_type = kind
        prefs.get_devices()
        chosen = [d for d in prefs.devices if d.type == kind]
        if chosen:
            for device in prefs.devices:
                device.use = device.type == kind
            scene.cycles.device = 'GPU'
            break
    except TypeError:
        continue
print('rendering on', scene.cycles.device, prefs.compute_device_type, flush=True)
cycles = scene.cycles
cycles.samples, cycles.use_adaptive_sampling, cycles.adaptive_threshold = args.samples, True, 0.02
cycles.use_denoising, cycles.denoiser, cycles.denoising_use_gpu = True, 'OPENIMAGEDENOISE', True
cycles.max_bounces, cycles.diffuse_bounces, cycles.glossy_bounces, cycles.transmission_bounces, cycles.volume_bounces = 10, 2, 4, 8, 1
cycles.transparent_max_bounces = 12
cycles.sample_clamp_indirect = 3
cycles.caustics_reflective = cycles.caustics_refractive = False
# The same noise in every frame, so still parts of the picture stay still while scrolling.
cycles.seed, cycles.use_animated_seed = 7, False
scene.render.use_persistent_data = True
width = args.width or (2560 if WIDE else 1080)
scene.render.resolution_x, scene.render.resolution_y = width, round(width * (9 / 16 if WIDE else 16 / 9))
scene.render.resolution_percentage = 100
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
# Sixteen bits: haze is one long gradient, and eight would show its steps.
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_depth = '16'

os.makedirs(args.out, exist_ok=True)
if args.times:
    jobs = [(f'{SHOT}-{args.layout}-t{round(float(v) * 1000):04d}', float(v)) for v in args.times.split(',')]
else:
    numbers = [int(n) for n in args.only.split(',')] if args.only else range(args.start, args.frames, args.step)
    jobs = [(f'{SHOT}-{args.layout}-{n:03d}', n / (args.frames - 1)) for n in numbers]
for name, moment in jobs:
    path = os.path.abspath(os.path.join(args.out, name + '.png'))
    if os.path.exists(path):
        continue
    pose(moment)
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print('frame', name, 'done', flush=True)
