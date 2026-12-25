# SPDX-License-Identifier: AGPL-3.0-only
"""Renders the picture story on the k8scnvs welcome page, one frame per scroll step.

    blender -b --python scene.py -- --layout wide --frames 120 --out frames --fonts fonts

One YAML file splits into its documents, each becomes a resource on a board, a broken link is found
and fixed, the Pods scale up, and the camera rises until the board reads like the app's own diagram.
Everything is a function of t (0 to 1), so any frame renders on its own and machines can share the work.
"""
import argparse
import math
import os
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

parser = argparse.ArgumentParser()
parser.add_argument('--layout', choices=['wide', 'tall'], default='wide')
parser.add_argument('--frames', type=int, default=120)
parser.add_argument('--start', type=int, default=0)
parser.add_argument('--step', type=int, default=1)
parser.add_argument('--only', default='', help='comma separated frame numbers')
parser.add_argument('--scale', type=int, default=100)
parser.add_argument('--samples', type=int, default=112)
parser.add_argument('--out', default='frames')
parser.add_argument('--fonts', default='.')
args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
WIDE = args.layout == 'wide'

# ------------------------------------------------------------------ colours, from src/styles/tokens.css

def srgb(value, strength=1.0):
    channels = [int(value[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(strength * (c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4) for c in channels) + (1.0,)

NETWORK, WORKLOAD, CONFIG, BROKEN = '#55c4d8', '#6f9ff8', '#d7b85c', '#f2604e'
TEXT, SOFT, MUTED = '#f4f5f7', '#b9c0cc', '#8792a3'

# ------------------------------------------------------------------ story

INGRESS = ['apiVersion: networking.k8s.io/v1', 'kind: Ingress', 'metadata:', '  name: storefront', 'spec:',
           '  defaultBackend:', '    service: { name: storefront }']
SERVICE = ['apiVersion: v1', 'kind: Service', 'metadata:', '  name: storefront', 'spec:', '  selector:', '    app: missing',
           '  ports: [{ port: 80 }]']
DEPLOYMENT = ['apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: storefront', 'spec:', '  replicas: 2',
              '  template:', '    metadata:', '      labels:', '        app: storefront']
SETTINGS = ['apiVersion: v1', 'kind: ConfigMap', 'metadata:', '  name: settings', 'data: { currency: EUR }']

if WIDE:
    PLACES = {'ingress': (-5.0, 0.0), 'service': (-1.75, 0.0), 'deployment': (5.0, 0.0), 'config': (5.0, -2.35)}
    PODS_TWO = [(1.65, 0.78), (1.65, -0.78)]
    PODS_FIVE = [(1.65, 2.9), (1.65, 1.45), (1.65, 0.0), (1.65, -1.45), (1.65, -2.9)]
else:
    PLACES = {'ingress': (0.0, 5.0), 'service': (0.0, 2.75), 'deployment': (0.0, -3.0), 'config': (0.0, -5.2)}
    PODS_TWO = [(-1.05, 0.0), (1.05, 0.0)]
    PODS_FIVE = [(-2.2, 0.72), (0.0, 0.72), (2.2, 0.72), (-0.98, -0.72), (0.98, -0.72)]
# The slots the first two Pods move to when three more arrive, so the numbers stay in order.
KEEPS = [0, 1]

DOCS = [
    ('ingress', 'Ingress', 'storefront', NETWORK, INGRESS),
    ('service', 'Service', 'storefront', NETWORK, SERVICE),
    ('deployment', 'Deployment', 'storefront', WORKLOAD, DEPLOYMENT),
    ('config', 'ConfigMap', 'settings', CONFIG, SETTINGS),
]

SPLIT = (0.09, 0.30)
LINKS = (0.29, 0.40)
REPAIR = (0.57, 0.66)
SCALE = (0.71, 0.82)

def clamp(x): return max(0.0, min(1.0, x))
def span(t, a, b): return clamp((t - a) / (b - a))
def smooth(x): x = clamp(x); return x * x * x * (x * (6 * x - 15) + 10)
def settle(x): x = clamp(x); return 1 - (1 - x) ** 4
def lerp(a, b, x): return a + (b - a) * x
def mix(a, b, x): return tuple(lerp(p, q, x) for p, q in zip(a, b))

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

def material(name, colour, rough=0.4, metal=0.0, coat=0.0, glow=0.0, glow_colour=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes['Principled BSDF']
    shader.inputs['Base Color'].default_value = colour
    shader.inputs['Roughness'].default_value = rough
    shader.inputs['Metallic'].default_value = metal
    shader.inputs['Coat Weight'].default_value = coat
    shader.inputs['Coat Roughness'].default_value = 0.16
    shader.inputs['Emission Color'].default_value = glow_colour or colour
    shader.inputs['Emission Strength'].default_value = glow
    return mat

def paint(mat, alpha=None, colour=None, glow=None):
    shader = mat.node_tree.nodes['Principled BSDF']
    if alpha is not None:
        shader.inputs['Alpha'].default_value = alpha
    if colour is not None:
        shader.inputs['Base Color'].default_value = colour
        shader.inputs['Emission Color'].default_value = colour
    if glow is not None:
        shader.inputs['Emission Strength'].default_value = glow

class RoundedBox:
    """A box whose corners keep their radius while its size changes."""
    def __init__(self, name, mat, corner=0.2, edge=0.05, parent=None):
        self.corner, self.edge = corner, edge
        size = 4.0
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=size)
        upright = [e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) > 1]
        bmesh.ops.bevel(bm, geom=upright, offset=corner, segments=10, profile=0.5, affect='EDGES')
        rims = [e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-5 and len(e.link_faces) == 2
                and abs(e.link_faces[0].normal.z - e.link_faces[1].normal.z) > 0.5]
        bmesh.ops.bevel(bm, geom=rims, offset=edge, segments=4, profile=0.5, affect='EDGES')
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        for polygon in mesh.polygons:
            polygon.use_smooth = True
        sign = lambda v: 1.0 if v >= 0 else -1.0
        half = size / 2
        self.signs = [Vector((sign(v.co.x), sign(v.co.y), sign(v.co.z))) for v in mesh.vertices]
        self.rest = [Vector((v.co.x - s.x * half, v.co.y - s.y * half, v.co.z - s.z * half))
                     for v, s in zip(mesh.vertices, self.signs)]
        mesh.materials.append(mat)
        self.obj = link(bpy.data.objects.new(name, mesh), parent)
        flat = self.obj.modifiers.new('flat faces', 'WEIGHTED_NORMAL')
        flat.keep_sharp = True

    def size(self, w, h, d):
        coords = []
        for s, r in zip(self.signs, self.rest):
            coords += [s.x * w / 2 + r.x, s.y * h / 2 + r.y, s.z * d / 2 + r.z]
        self.obj.data.vertices.foreach_set('co', coords)
        self.obj.data.update()

def text(body, size, mat, font, parent, align='LEFT'):
    curve = bpy.data.curves.new('text', 'FONT')
    curve.body, curve.size, curve.font = body, size, font
    curve.align_x, curve.align_y = align, 'CENTER'
    curve.extrude = 0.004
    curve.materials.append(mat)
    return link(bpy.data.objects.new('text', curve), parent)

def line(points, radius, mat, parent=None, closed=False):
    curve = bpy.data.curves.new('line', 'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth, curve.bevel_resolution = radius, 5
    curve.use_fill_caps = True
    spline = curve.splines.new('POLY')
    spline.points.add(len(points) - 1)
    for point, co in zip(spline.points, points):
        point.co = (*co, 1.0)
    spline.use_cyclic_u = closed
    curve.materials.append(mat)
    return link(bpy.data.objects.new('line', curve), parent)

def reshape(obj, points):
    for point, co in zip(obj.data.splines[0].points, points):
        point.co = (*co, 1.0)

# Icons drawn on a 24 by 24 grid, like the app's own set.
ICONS = {
    'network': [[(9, 2), (15, 2), (15, 8), (9, 8), (9, 2)], [(2, 16), (8, 16), (8, 22), (2, 22), (2, 16)],
                [(16, 16), (22, 16), (22, 22), (16, 22), (16, 16)], [(5, 16), (5, 12), (19, 12), (19, 16)], [(12, 12), (12, 8)]],
    'workload': [[(12, 2.2), (20.5, 7), (20.5, 17), (12, 21.8), (3.5, 17), (3.5, 7), (12, 2.2)], [(3.5, 7), (12, 12), (20.5, 7)], [(12, 12), (12, 21.8)]],
    'config': [[(5, 2), (14, 2), (19, 7), (19, 22), (5, 22), (5, 2)], [(9.5, 11), (7.5, 14), (9.5, 17)], [(14.5, 11), (16.5, 14), (14.5, 17)]],
}

class Badge:
    """The coloured icon square that stays with a resource from the file to the board."""
    def __init__(self, icon, colour, parent):
        self.root = link(bpy.data.objects.new('badge', None), parent)
        self.base = material('badge', srgb(colour, 0.20), rough=0.34, coat=0.5)
        self.ink = material('badge ink', srgb(colour), rough=0.4, glow=0.55)
        self.box = RoundedBox('badge', self.base, corner=0.12, edge=0.03, parent=self.root)
        self.box.size(0.62, 0.62, 0.07)
        for stroke in ICONS[icon]:
            points = [((x - 12) / 24 * 0.38, (12 - y) / 24 * 0.38, 0.045) for x, y in stroke]
            line(points, 0.0145, self.ink, self.root)

BODY = srgb('#272d39')
PAGE = {'width': 4.7, 'row': 0.212, 'pad': 0.21, 'gap': 0.075, 'deep': 0.16}
TILE = (2.62, 1.18, 0.24)
POD = (1.72, 0.92, 0.2)

class Resource:
    def __init__(self, key, kind, name, colour, lines, page_y, page_h):
        self.key, self.page_y, self.page_h = key, page_y, page_h
        self.root = link(bpy.data.objects.new(key, None))
        self.root.rotation_mode = 'QUATERNION'
        self.body = material(key, BODY, rough=0.38, metal=0.35, coat=0.3)
        self.box = RoundedBox(key, self.body, parent=self.root)
        icon = 'network' if colour == NETWORK else 'workload' if colour == WORKLOAD else 'config'
        self.badge = Badge(icon, colour, self.root)
        self.yaml_ink = material(key + ' yaml', srgb(SOFT), rough=0.6, glow=0.8)
        self.key_ink = material(key + ' key', srgb(colour), rough=0.6, glow=1.1)
        self.bad_ink = material(key + ' bad', srgb(BROKEN), rough=0.6, glow=1.6)
        self.label_ink = material(key + ' label', srgb(TEXT), rough=0.6, glow=0.8)
        self.name_ink = material(key + ' name', srgb(MUTED), rough=0.6, glow=0.75)
        self.yaml = []
        for index, row in enumerate(lines):
            ink = self.key_ink if row.startswith('kind') else self.bad_ink if 'missing' in row else self.yaml_ink
            obj = text(row, 0.172, ink, FONT_MONO, self.root)
            obj.location = (-PAGE['width'] / 2 + 0.3, page_h / 2 - PAGE['pad'] - PAGE['row'] * (index + 0.5), PAGE['deep'] / 2 + 0.004)
            self.yaml.append(obj)
        self.kind = text(kind, 0.25, self.label_ink, FONT_SANS, self.root)
        self.name = text(name, 0.168, self.name_ink, FONT_MONO, self.root)

    def pose(self, t, order):
        start = SPLIT[0] + order * 0.022
        go = span(t, start, start + 0.135)
        move, turn = smooth(go), smooth(span(go, 0.05, 0.92))
        shrink = smooth(span(go, 0.22, 0.86))
        w = lerp(PAGE['width'], TILE[0], shrink)
        h = lerp(self.page_h, TILE[1], shrink)
        d = lerp(PAGE['deep'], TILE[2], shrink)
        self.box.size(w, h, d)
        place = PLACES[self.key]
        # The page stands upright, then each document tips forward and lands flat.
        upright = Vector((0.0, 0.0, PAGE_Z + self.page_y))
        flat = Vector((place[0], place[1], TILE[2] / 2))
        arc = math.sin(math.pi * move) * (0.9 + 0.25 * order)
        self.root.location = upright.lerp(flat, move) + Vector((0, -0.6 * math.sin(math.pi * move), arc))
        self.root.rotation_quaternion = Euler((lerp(math.radians(84), 0, turn), 0, lerp(math.radians(PAGE_TURN), 0, turn))).to_quaternion()
        fade_out, fade_in = 1 - smooth(span(go, 0.10, 0.36)), smooth(span(go, 0.66, 0.95))
        for ink in (self.yaml_ink, self.key_ink, self.bad_ink):
            paint(ink, alpha=fade_out)
        for ink in (self.label_ink, self.name_ink):
            paint(ink, alpha=fade_in)
        for obj in self.yaml:
            obj.hide_render = fade_out <= 0.002
            obj.location.z = d / 2 + 0.004
        for obj in (self.kind, self.name):
            obj.hide_render = fade_in <= 0.002
        self.kind.location = (-w / 2 + 1.0, 0.17, d / 2 + 0.004)
        self.name.location = (-w / 2 + 1.0, -0.2, d / 2 + 0.004)
        page_badge = Vector((PAGE['width'] / 2 - 0.45, self.page_h / 2 - 0.44, PAGE['deep'] / 2 + 0.02))
        self.badge.root.location = page_badge.lerp(Vector((-w / 2 + 0.52, 0, d / 2 + 0.02)), shrink)
        self.badge.root.scale = (lerp(0.82, 1, shrink),) * 3

class PodTile:
    def __init__(self, index):
        self.index = index
        self.root = link(bpy.data.objects.new(f'pod {index}', None))
        self.body = material(f'pod {index}', BODY, rough=0.38, metal=0.35, coat=0.3)
        self.box = RoundedBox('pod', self.body, corner=0.17, parent=self.root)
        self.box.size(*POD)
        self.badge = Badge('workload', WORKLOAD, self.root)
        self.badge.root.location = (-POD[0] / 2 + 0.4, 0, POD[2] / 2 + 0.02)
        self.badge.root.scale = (0.72,) * 3
        self.ink = material('pod label', srgb(TEXT), rough=0.6, glow=0.8)
        label = text(f'Pod {index + 1}', 0.22, self.ink, FONT_SANS, self.root)
        label.location = (-POD[0] / 2 + 0.76, 0, POD[2] / 2 + 0.004)

    def pose(self, t):
        home = Vector((*PLACES['deployment'], 0))
        grow = smooth(span(t, *SCALE))
        if self.index < 2:
            go = span(t, 0.235 + 0.02 * self.index, 0.325 + 0.02 * self.index)
            first, last = PODS_TWO[self.index], PODS_FIVE[KEEPS[self.index]]
            goal = Vector((*mix(first, last, grow), 0))
        else:
            rest = [slot for i, slot in enumerate(PODS_FIVE) if i not in KEEPS]
            order = self.index - 2
            go = span(t, SCALE[0] + 0.02 + order * 0.018, SCALE[1] + 0.005 + order * 0.018)
            goal = Vector((*rest[order], 0))
        out = smooth(go)
        # A Pod leaves from under its Deployment, so it is always clear what made it.
        self.root.location = home.lerp(goal, out) + Vector((0, 0, lerp(-0.16, POD[2] / 2, settle(go * 1.6)) + 0.5 * math.sin(math.pi * out)))
        self.root.scale = (lerp(0.6, 1, settle(go * 1.4)),) * 3
        hidden = go <= 0.0
        for obj in [self.root, *self.root.children_recursive]:
            obj.hide_render = hidden
        self.goal, self.there = goal, go

# ------------------------------------------------------------------ links

STEPS = 72
HUB_TURN = None if WIDE else 0.5
LINK_GLOW = 0.85

def route(a, b, sideways, turn=None, radius=0.34):
    """A right-angled path with rounded corners, like the lines in the app. It turns halfway, or `turn` after its start."""
    if sideways:
        middle = (a[0] + b[0]) / 2 if turn is None else a[0] + math.copysign(turn, b[0] - a[0])
        corners = [a, (middle, a[1]), (middle, b[1]), b]
    else:
        middle = (a[1] + b[1]) / 2 if turn is None else a[1] + math.copysign(turn, b[1] - a[1])
        corners = [a, (a[0], middle), (b[0], middle), b]
    pts = [Vector((*c, 0.0)) for c in corners]
    path = [pts[0]]
    for before, corner, after in zip(pts, pts[1:], pts[2:]):
        r = min(radius, (corner - before).length / 2, (after - corner).length / 2)
        if r < 1e-3:
            path.append(corner)
            continue
        enter, leave = corner + (before - corner).normalized() * r, corner + (after - corner).normalized() * r
        for i in range(9):
            u = i / 8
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
        width = (lengths[j + 1] - lengths[j]) or 1.0
        p = path[j].lerp(path[j + 1], (d - lengths[j]) / width)
        out.append((p.x, p.y, 0.05))
    return out

class Link:
    def __init__(self, colour):
        self.colour = srgb(colour)
        self.mat = material('link', self.colour, rough=0.5, glow=LINK_GLOW)
        self.hot = material('pulse', srgb(TEXT), rough=0.5, glow=9.0, glow_colour=mix(srgb(TEXT), self.colour, 0.45))
        flat = [(0, 0, i * 0.01) for i in range(STEPS)]
        self.tube, self.pulse = line(flat, 0.03, self.mat), line(flat, 0.043, self.hot)
        self.head = RoundedBox('port', self.mat, corner=0.055, edge=0.02)
        self.head.size(0.13, 0.13, 0.05)

    def show(self, points, drawn, pulse=None, colour=None, glow=None):
        for obj in (self.tube, self.head.obj):
            obj.hide_render = drawn <= 0.004
        paint(self.mat, colour=colour or self.colour, glow=LINK_GLOW if glow is None else glow)
        reshape(self.tube, points)
        self.tube.data.bevel_factor_end = clamp(drawn)
        self.head.obj.location = points[min(STEPS - 1, int(drawn * (STEPS - 1)))]
        self.pulse.hide_render = pulse is None or not 0 < pulse < 1.15
        if not self.pulse.hide_render:
            reshape(self.pulse, points)
            self.pulse.data.bevel_factor_start = clamp(pulse - 0.15)
            self.pulse.data.bevel_factor_end = clamp(pulse)

def edge_of(place, dims, towards):
    if WIDE:
        return (place[0] + math.copysign(dims[0] / 2 - 0.02, towards[0] - place[0]), place[1])
    return (place[0], place[1] + math.copysign(dims[1] / 2 - 0.02, towards[1] - place[1]))

# ------------------------------------------------------------------ build

heights = [2 * PAGE['pad'] + PAGE['row'] * len(lines) for *_, lines in DOCS]
total_height = sum(heights) + PAGE['gap'] * (len(DOCS) - 1)
PAGE_Z = total_height / 2 + 0.12
PAGE_TURN = -13 if WIDE else -8
resources, cursor = [], total_height / 2
for (key, kind, name, colour, lines), h in zip(DOCS, heights):
    resources.append(Resource(key, kind, name, colour, lines, cursor - h / 2, h))
    cursor -= h + PAGE['gap']
pods = [PodTile(i) for i in range(5)]
entry, config = Link(NETWORK), Link(CONFIG)
selects, owns = [Link(NETWORK) for _ in pods], [Link(WORKLOAD) for _ in pods]

# The board: dark, a little glossy, with the dot grid of the app's canvas set into it.
bpy.ops.mesh.primitive_plane_add(size=160)
board = bpy.context.object
board.data.materials.append(material('board', srgb('#0d0f13'), rough=0.62))
nodes, links = board.data.materials[0].node_tree.nodes, board.data.materials[0].node_tree.links
coords = nodes.new('ShaderNodeNewGeometry')
cell = nodes.new('ShaderNodeVectorMath'); cell.operation = 'FRACTION'
scaled = nodes.new('ShaderNodeVectorMath'); scaled.operation = 'SCALE'; scaled.inputs['Scale'].default_value = 1 / 0.6
centre = nodes.new('ShaderNodeVectorMath'); centre.operation = 'DISTANCE'; centre.inputs[1].default_value = (0.5, 0.5, 0.0)
flatten = nodes.new('ShaderNodeVectorMath'); flatten.operation = 'MULTIPLY'; flatten.inputs[1].default_value = (1, 1, 0)
dot = nodes.new('ShaderNodeMapRange')
dot.inputs['From Min'].default_value, dot.inputs['From Max'].default_value = 0.034, 0.044
dot.inputs['To Min'].default_value, dot.inputs['To Max'].default_value = 1.0, 0.0
tint = nodes.new('ShaderNodeMix'); tint.data_type = 'RGBA'
tint.inputs['A'].default_value, tint.inputs['B'].default_value = srgb('#0d0f13'), srgb('#5a6476')
for a, b in ((coords.outputs['Position'], scaled.inputs[0]), (scaled.outputs[0], cell.inputs[0]), (cell.outputs[0], flatten.inputs[0]),
             (flatten.outputs[0], centre.inputs[0]), (centre.outputs['Value'], dot.inputs['Value']), (dot.outputs['Result'], tint.inputs['Factor']),
             (tint.outputs['Result'], nodes['Principled BSDF'].inputs['Base Color'])):
    links.new(a, b)

# Lights made for the tiles would leave bright streaks on the board, and the board's own light would
# leave white patches on the tiles, so each light is told which of the two it falls on.
tiles = bpy.data.collections.new('tiles')
for obj in scene.collection.objects:
    if obj is not board and obj.type in ('MESH', 'FONT', 'CURVE'):
        tiles.objects.link(obj)

ground = bpy.data.collections.new('ground')
ground.objects.link(board)

def area(name, location, target, size, power, colour, receivers=tiles):
    light = bpy.data.lights.new(name, 'AREA')
    light.shape, light.size, light.size_y, light.energy, light.color = 'RECTANGLE', size[0], size[1], power, srgb(colour)[:3]
    obj = link(bpy.data.objects.new(name, light))
    obj.location = location
    obj.rotation_euler = (Vector(target) - Vector(location)).to_track_quat('-Z', 'Y').to_euler()
    obj.light_linking.receiver_collection = receivers

area('pool', (-3, -4, 15), (0.5, 0, 0), (9, 9), 2300, '#c4d6ff', ground)
area('front', (-9, -17, 9), (0, 0, 3), (9, 9), 1150, '#eef3ff')
area('back', (3, 17, 13), (0, 0, 0.5), (26, 7), 720 if WIDE else 1050, '#c3d4ff')
# On the wide board this one stands close to the Deployment, whose name must stay readable.
area('rim', (9, 9, 5), (0, 0, 1.5), (12, 1.2), 520 if WIDE else 1900, '#a9c4ff')
area('above', (0, 0, 22), (0, 0, 0), (26, 20), 800, '#dce6ff')
area('warm', (13, -9, 5), (1, 0, 1), (5, 5), 420, '#ffe3c9')
scene.world = bpy.data.worlds.new('night')
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs['Color'].default_value = srgb('#141a26')
scene.world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.35

# ------------------------------------------------------------------ camera

lens = bpy.data.cameras.new('camera')
lens.lens, lens.sensor_width, lens.sensor_fit = 62, 36, 'HORIZONTAL'
lens.dof.use_dof = True
camera = link(bpy.data.objects.new('camera', lens))
scene.camera = camera

# time, what it looks at, how much of the board fits across, turn, height, then where the subject sits in the frame.
VIEWS = [
    (0.00, (0.0, 0.0, 4.20), 18.0, 11, 3, 0.170, 0.000, 2.2),
    (0.09, (0.0, 0.0, 4.15), 17.4, 6, 5, 0.170, 0.000, 2.2),
    (0.31, (0.0, 0.0, 0.0), 18.0, -9, 43, 0.000, 0.085, 4.0),
    (0.46, (0.2, 0.0, 0.0), 14.5, -15, 37, 0.000, 0.075, 1.8),
    (0.55, (0.2, 0.0, 0.0), 14.3, -11, 38, 0.000, 0.075, 1.8),
    (0.68, (0.1, 0.0, 0.0), 16.4, 2, 43, 0.000, 0.080, 3.0),
    (0.84, (0.1, 0.0, 0.0), 19.5, 9, 48, 0.000, 0.080, 5.0),
    (1.00, (0.0, 0.0, 0.0), 24.0, 0, 89.4, 0.000, 0.078, 16.0),
] if WIDE else [
    (0.00, (0.0, 0.0, 4.20), 8.8, 8, 3, 0.0, -0.33, 2.2),
    (0.09, (0.0, 0.0, 4.15), 8.6, 5, 5, 0.0, -0.33, 2.2),
    (0.31, (0.0, -0.3, 0.0), 9.6, -7, 52, 0.0, -0.36, 4.0),
    (0.46, (0.0, 1.35, 0.0), 6.2, -12, 46, 0.0, -0.36, 1.8),
    (0.55, (0.0, 1.30, 0.0), 6.1, -9, 47, 0.0, -0.36, 1.8),
    (0.68, (0.0, 0.8, 0.0), 7.6, 2, 52, 0.0, -0.36, 3.0),
    (0.84, (0.0, -0.4, 0.0), 8.6, 7, 58, 0.0, -0.36, 5.0),
    (1.00, (0.0, 0.0, 0.0), 11.2, 0, 89.4, 0.0, -0.32, 16.0),
]

def look(t):
    for before, after in zip(VIEWS, VIEWS[1:]):
        if t <= after[0]:
            break
    x = smooth(span(t, before[0], after[0]))
    target = Vector(before[1]).lerp(Vector(after[1]), x)
    # Mix the zoom by ratio, so moving in and out feels even.
    across = math.exp(lerp(math.log(before[2]), math.log(after[2]), x))
    turn, height, side, up, stop = (lerp(before[i], after[i], x) for i in range(3, 8))
    distance = across * lens.lens / lens.sensor_width
    a, e = math.radians(turn), math.radians(height)
    offset = Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * distance
    camera.location = target + offset
    camera.rotation_euler = Euler((math.radians(90) - e, 0, a))
    lens.shift_x, lens.shift_y = -side, up
    lens.dof.focus_distance, lens.dof.aperture_fstop = distance, stop * 0.12

# ------------------------------------------------------------------ one moment

def pose(t):
    for order, resource in enumerate(resources):
        resource.pose(t, order)
    for pod in pods:
        pod.pose(t)
    tile = {key: (PLACES[key], TILE) for key in PLACES}
    pulse = lambda a, b: span(t, a, b) * 1.2 if a < t < b else None

    # Traffic only reaches the Pods after the selector is fixed.
    entry.show(route(edge_of(*tile['ingress'], PLACES['service']), edge_of(*tile['service'], PLACES['ingress']), WIDE),
               smooth(span(t, LINKS[0], LINKS[0] + 0.05)), pulse(0.645, 0.70))
    config.show(route(edge_of(*tile['config'], PLACES['deployment']) if not WIDE else (PLACES['config'][0], PLACES['config'][1] + TILE[1] / 2),
                      edge_of(*tile['deployment'], PLACES['config']) if not WIDE else (PLACES['deployment'][0], PLACES['deployment'][1] - TILE[1] / 2), False),
                smooth(span(t, LINKS[0] + 0.015, LINKS[1] - 0.04)))
    fixed = smooth(span(t, *REPAIR))
    for index, pod in enumerate(pods):
        place = (pod.goal.x, pod.goal.y)
        arrived = smooth(span(pod.there, 0.62, 1.0))
        service = route(edge_of(*tile['service'], place), edge_of(place, POD, PLACES['service']), WIDE, HUB_TURN)
        if index < 2:
            broken = 0.40 * smooth(span(t, LINKS[0] + 0.03, LINKS[1]))
            # The fault pulses slowly, so it reads as waiting rather than finished.
            wait = 1.15 + 0.35 * math.sin((t - 0.4) * 2 * math.pi / 0.05) if fixed < 0.02 else 1.15
            selects[index].show(service, lerp(broken, 1.0, fixed), pulse(0.685, 0.74),
                                colour=mix(srgb(BROKEN), srgb(NETWORK), smooth(span(t, REPAIR[0], REPAIR[0] + 0.035))), glow=lerp(wait, LINK_GLOW, fixed))
            made = smooth(span(t, 0.31, 0.37))
        else:
            selects[index].show(service, arrived)
            made = arrived
        owns[index].show(route(edge_of(*tile['deployment'], place), edge_of(place, POD, PLACES['deployment']), WIDE, HUB_TURN), made)
    look(t)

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
scene.cycles.samples = args.samples
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.02
scene.cycles.use_denoising = True
scene.cycles.denoiser = 'OPENIMAGEDENOISE'
scene.cycles.denoising_use_gpu = True
scene.cycles.max_bounces, scene.cycles.diffuse_bounces, scene.cycles.glossy_bounces = 6, 2, 3
scene.cycles.sample_clamp_indirect = 4
# The same noise in every frame, so still parts of the picture stay still while scrolling.
scene.cycles.seed, scene.cycles.use_animated_seed = 7, False
scene.render.use_persistent_data = True
scene.render.resolution_x, scene.render.resolution_y = (1920, 1080) if WIDE else (900, 1600)
scene.render.resolution_percentage = args.scale
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_depth = '8'

os.makedirs(args.out, exist_ok=True)
frames = [int(n) for n in args.only.split(',')] if args.only else range(args.start, args.frames, args.step)
for number in frames:
    path = os.path.abspath(os.path.join(args.out, f'{args.layout}-{number:03d}.png'))
    if os.path.exists(path):
        continue
    pose(number / (args.frames - 1))
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print('frame', number, 'done', flush=True)
