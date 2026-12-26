// SPDX-License-Identifier: AGPL-3.0-only

/** One triangle that covers the whole canvas. */
export const VERTEX_SHADER = `#version 300 es
out vec2 vPlace;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vPlace = vec2(corner.x, 1.0 - corner.y);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`

export const FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D uFirst, uSecond, uSharp, uNoise;
uniform vec4 uCrop;
uniform float uMix, uDissolving, uSharpness, uBlur, uArrival, uSeconds, uHorizon;
in vec2 vPlace;
out vec4 colour;

float noise(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture(uNoise, (cell + f + 0.5) / 128.0).r;
}

float cloud(vec2 p) {
  return noise(p) * 0.5 + noise(p * 2.03 + 7.1) * 0.3 + noise(p * 4.1 + 3.7) * 0.2;
}

/* A picture out of focus. The smaller copies the graphics card keeps do most of the work, five reads hide their pixels. */
vec3 soft(sampler2D picture, vec2 p, float amount) {
  if (amount < 0.02) return texture(picture, p, -0.4).rgb;
  float level = amount * 5.2;
  vec2 r = exp2(level) * 0.75 / vec2(textureSize(picture, 0));
  return (texture(picture, p, level).rgb * 2.0
    + texture(picture, p + r * vec2(0.9, 0.4), level).rgb + texture(picture, p + r * vec2(-0.4, 0.9), level).rgb
    + texture(picture, p + r * vec2(-0.9, -0.4), level).rgb + texture(picture, p + r * vec2(0.4, -0.9), level).rgb) / 6.0;
}

float random(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec2 p = uCrop.xy + vPlace * uCrop.zw;

  /* Wet ground is never quite still. */
  float ground = smoothstep(uHorizon + 0.03, 1.0, p.y);
  p.x += (noise(vec2(p.x * 26.0, p.y * 150.0 - uSeconds * 0.9)) - 0.5) * 0.0016 * ground;

  /* Between two scenes the next one comes through the fog, thinnest places first. */
  float fog = cloud(vec2(p.x * 3.0 - uSeconds * 0.03, p.y * 4.0));
  float through = mix(uMix, smoothstep(fog - 0.3, fog + 0.3, uMix * 1.6 - 0.3), uDissolving);
  float lost = uDissolving * sin(3.14159 * uMix);
  float blur = max(uBlur, lost * 0.75);

  vec3 seen = soft(uFirst, p, blur);
  if (uMix > 0.0) seen = mix(seen, soft(uSecond, p, blur), through);
  if (uSharpness > 0.0) seen = mix(seen, soft(uSharp, p, uBlur), uSharpness);

  /* Mist, in the colour of the air just above it, drifting along the horizon. */
  vec3 air = mix(texture(uFirst, vec2(p.x, p.y - 0.07), 7.0).rgb, texture(uSecond, vec2(p.x, p.y - 0.07), 7.0).rgb, uMix);
  float drift = cloud(vec2(p.x * 2.4 - uSeconds * 0.018, p.y * 6.0 + uSeconds * 0.006));
  float height = (p.y - uHorizon) * 4.2;
  float bank = exp(-height * height);
  seen = mix(seen, air * 1.05, smoothstep(0.42, 0.85, drift) * bank * 0.42);
  seen = mix(seen, air * 1.1, lost * 0.35);

  /* At the start the picture steps out of the dark. */
  float arrived = smoothstep(fog - 0.35, fog + 0.35, uArrival * 1.7 - 0.35);
  seen = mix(air * 0.12, seen, arrived);

  /* Film grain, as fine as the screen itself. It also keeps long gradients free of visible steps. */
  vec2 grain = gl_FragCoord.xy + floor(uSeconds * 24.0) * vec2(17.0, 59.0);
  float light = dot(seen, vec3(0.2126, 0.7152, 0.0722));
  seen += (random(grain) + random(grain + 0.7) - 1.0) * mix(0.034, 0.014, light);
  colour = vec4(seen, 1.0);
}`
