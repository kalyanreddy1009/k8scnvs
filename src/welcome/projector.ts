// SPDX-License-Identifier: AGPL-3.0-only
import { FRAGMENT_SHADER, VERTEX_SHADER } from './projectorShaders'

/** Everything one drawing of the film needs. */
export interface View {
  first: ImageBitmap
  second?: ImageBitmap | undefined
  /** How much of the second picture shows, from 0 to 1. */
  mix: number
  /** True when the two pictures are different scenes. The next one then comes through the fog. */
  dissolving: boolean
  /** The large still for this moment, once the film rests on it. */
  sharp?: ImageBitmap | undefined
  sharpness: number
  /** 0 is in focus, 1 is far out of focus, behind something that is being read. */
  blur: number
  /** 0 is all fog, 1 is the clear picture. */
  arrival: number
  /** The clock for the drifting mist. It stands still while motion is paused. */
  seconds: number
}

export interface Projector {
  /** True when mist and grain move even while the page stands still. */
  readonly live: boolean
  /** The widest picture, and the widest canvas, it can work with. */
  readonly widest: number
  /** Says how large the canvas is, in its own pixels. */
  resize: (width: number, height: number) => void
  draw: (view: View) => void
  close: () => void
}

/** Which part of the picture stays in view when the screen has another shape. 0 is left or top, 1 is right or bottom. */
export interface Framing {
  x: number
  y: number
  /** Where sky and ground meet, from the top. The mist gathers there. */
  horizon: number
}

interface Crop { x: number; y: number; width: number; height: number }

/** The part of the picture that fills the screen, in shares of the picture. */
export function cover(picture: { width: number; height: number }, screen: { width: number; height: number }, framing: Framing): Crop {
  const ratio = (screen.width / screen.height) / (picture.width / picture.height)
  const width = Math.min(1, ratio)
  const height = Math.min(1, 1 / ratio)
  return { x: (1 - width) * framing.x, y: (1 - height) * framing.y, width, height }
}

/** Uploading a picture to the graphics card takes a few milliseconds, so the last ones stay there, within reason. */
const KEPT_TEXTURES = 6
const KEPT_PIXELS = 45_000_000
/** One drawing never uses more pictures than this. */
const TEXTURES_IN_USE = 3
const NOISE_SIZE = 128
const UNIFORMS = [
  'uFirst', 'uSecond', 'uSharp', 'uNoise', 'uCrop', 'uMix', 'uDissolving', 'uSharpness', 'uBlur', 'uArrival', 'uSeconds', 'uHorizon',
] as const
type Uniform = (typeof UNIFORMS)[number]

function compile(gl: WebGL2RenderingContext, kind: number, source: string): WebGLShader {
  const shader = gl.createShader(kind)!
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  return shader
}

function link(gl: WebGL2RenderingContext): WebGLProgram | undefined {
  const program = gl.createProgram()
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER))
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER))
  gl.linkProgram(program)
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program
  gl.deleteProgram(program)
  return undefined
}

function makeTexture(gl: WebGL2RenderingContext, smaller: number, wrap: number): WebGLTexture {
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smaller)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
  return texture
}

/** Draws with the graphics card: fog between scenes, focus, drifting mist, and film grain as fine as the screen. */
function graphicsProjector(canvas: HTMLCanvasElement, framing: Framing, onLost: () => void): Projector | undefined {
  // A computer that would have to imitate a graphics card gets the simple projector below.
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, failIfMajorPerformanceCaveat: true })
  const program = gl && link(gl)
  if (!gl || !program) return undefined
  const listeners = new AbortController()
  canvas.addEventListener('webglcontextlost', onLost, { signal: listeners.signal })
  gl.useProgram(program)
  const at = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])) as Record<Uniform, WebGLUniformLocation | null>
  gl.uniform1i(at.uFirst, 0)
  gl.uniform1i(at.uSecond, 1)
  gl.uniform1i(at.uSharp, 2)
  gl.uniform1i(at.uNoise, 3)
  gl.uniform1f(at.uHorizon, framing.horizon)

  gl.activeTexture(gl.TEXTURE3)
  const noiseTexture = makeTexture(gl, gl.LINEAR, gl.REPEAT)
  const noise = crypto.getRandomValues(new Uint8Array(NOISE_SIZE * NOISE_SIZE))
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, NOISE_SIZE, NOISE_SIZE, 0, gl.RED, gl.UNSIGNED_BYTE, noise)

  // The size is kept beside each texture, because a picture that has been closed says it has none.
  const textures = new Map<ImageBitmap, { texture: WebGLTexture; pixels: number }>()
  /** Puts a picture in one of the slots the shader reads from. */
  function show(slot: number, picture: ImageBitmap) {
    gl!.activeTexture(gl!.TEXTURE0 + slot)
    let kept = textures.get(picture)
    if (kept) {
      gl!.bindTexture(gl!.TEXTURE_2D, kept.texture)
    } else {
      kept = { texture: makeTexture(gl!, gl!.LINEAR_MIPMAP_LINEAR, gl!.CLAMP_TO_EDGE), pixels: picture.width * picture.height }
      gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, picture)
      gl!.generateMipmap(gl!.TEXTURE_2D)
    }
    // A Map keeps the order things were added in, so the first one is the one not used for longest.
    textures.delete(picture)
    textures.set(picture, kept)
  }

  /** Frees the pictures not used for longest. */
  function tidy() {
    let pixels = [...textures.values()].reduce((sum, kept) => sum + kept.pixels, 0)
    for (const [picture, kept] of textures) {
      const small = textures.size <= KEPT_TEXTURES && pixels <= KEPT_PIXELS
      if (small || textures.size <= TEXTURES_IN_USE) return
      gl!.deleteTexture(kept.texture)
      textures.delete(picture)
      pixels -= kept.pixels
    }
  }

  return {
    live: true,
    widest: Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, (gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array)[0]!),
    resize: (width, height) => gl.viewport(0, 0, width, height),
    draw(view) {
      const crop = cover(view.first, canvas, framing)
      show(0, view.first)
      show(1, view.second ?? view.first)
      show(2, view.sharp ?? view.first)
      tidy()
      gl.uniform4f(at.uCrop, crop.x, crop.y, crop.width, crop.height)
      gl.uniform1f(at.uMix, view.second ? view.mix : 0)
      gl.uniform1f(at.uDissolving, view.dissolving ? 1 : 0)
      gl.uniform1f(at.uSharpness, view.sharp ? view.sharpness : 0)
      gl.uniform1f(at.uBlur, view.blur)
      gl.uniform1f(at.uArrival, view.arrival)
      gl.uniform1f(at.uSeconds, view.seconds)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    close() {
      listeners.abort()
      for (const { texture } of textures.values()) gl.deleteTexture(texture)
      textures.clear()
      gl.deleteTexture(noiseTexture)
      gl.deleteProgram(program)
    },
  }
}

/** Draws the pictures and nothing else. */
function simpleProjector(canvas: HTMLCanvasElement, framing: Framing): Projector | undefined {
  const paint = canvas.getContext('2d', { alpha: false })
  if (!paint) return undefined
  function put(picture: ImageBitmap, opacity: number) {
    const crop = cover(picture, canvas, framing)
    paint!.globalAlpha = opacity
    paint!.drawImage(
      picture,
      crop.x * picture.width, crop.y * picture.height, crop.width * picture.width, crop.height * picture.height,
      0, 0, canvas.width, canvas.height,
    )
  }
  return {
    live: false,
    widest: Infinity,
    resize() {},
    draw(view) {
      put(view.first, 1)
      if (view.second && view.mix > 0) put(view.second, view.mix)
      if (view.sharp && view.sharpness > 0) put(view.sharp, view.sharpness)
    },
    close() {},
  }
}

/**
 * Makes the best projector this computer can run. There is none when the canvas cannot be drawn on, or when
 * the graphics card takes the canvas and then refuses the program. The page then shows its still pictures.
 * onLost is called if the graphics card stops working later.
 */
export function createProjector(canvas: HTMLCanvasElement, framing: Framing, onLost: () => void): Projector | undefined {
  return graphicsProjector(canvas, framing, onLost) ?? simpleProjector(canvas, framing)
}
