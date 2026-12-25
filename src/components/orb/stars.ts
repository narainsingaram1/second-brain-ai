/**
 * The stars behind Home: a wide, slow-turning field with the orb at its middle, picking up where the orb's own motes
 * thin out. One WebGL call draws them all and the vertex shader moves them, so a frame only sets a few numbers.
 */
import { compile, DOT_COLORS, DOT_FRAGMENT, noise } from "./orbDots";

export const MOST_STARS = 900;
const STRIDE = 5; // angle around the orb, distance from it, height, seed, shimmer

export interface StarFrame {
  /** Canvas size, and the orb's centre and radius on it, in device pixels. */
  w: number;
  h: number;
  x: number;
  y: number;
  radius: number;
  /** Device pixels per CSS pixel. */
  ratio: number;
  count: number;
  time: number;
  /** 0..1: the stars spreading out from the orb. */
  open: number;
  /** Which way the cursor leans the field, -1..1. */
  lean: { x: number; y: number };
  /** Seconds since the orb last sent a glow outward, or below 0. */
  wave: number;
  dark: boolean;
}

/** Enough stars to fill the space evenly, without crowding a phone or a big monitor. */
export const starCount = (width: number, height: number) => Math.min(MOST_STARS, Math.round(60 + (width * height) / 2000));

const VERTEX = `
attribute vec3 aPlace;
attribute vec2 aLook;
uniform vec2 uRes, uCenter, uLean;
uniform float uRadius, uRatio, uTime, uOpen, uWave;
varying float vAlpha, vBright, vSize;
void main() {
  float far = aPlace.y, seed = aLook.x, shimmer = aLook.y;
  // Around the orb like a very wide carousel; the inner stars turn a little faster.
  float angle = aPlace.x + uTime * mix(0.022, 0.011, far);
  float near = 0.5 + 0.5 * sin(angle);
  vec2 span = max(uCenter, uRes - uCenter) * 1.12;
  vec2 p = vec2(cos(angle) * far, aPlace.z) * span * mix(0.84, 1.1, near);
  float open = 1.0 - pow(1.0 - clamp(uOpen * 1.7 - far * 0.7, 0.0, 1.0), 3.0);
  p = p * mix(0.5, 1.0, open) - uLean * mix(5.0, 24.0, near) * uRatio;
  float away = length(p) / uRadius;

  float glow = 0.0;
  if (uWave >= 0.0) {
    float edge = (away - 1.0 - uWave * 4.6) * 0.9;
    glow = exp(-edge * edge) * exp(-uWave * 0.75);
  }
  float big = seed * seed * seed;
  vSize = uRatio * (0.6 + 0.4 * near + 1.1 * big + 0.5 * glow);
  vAlpha = (0.16 + 0.36 * near + 0.36 * big) * (0.62 + 0.38 * sin(uTime * (0.35 + 0.9 * shimmer) + seed * 60.0)) + glow * 0.4;
  // The orb's own motes fill the space right around it.
  vAlpha = min(1.0, vAlpha) * open * smoothstep(1.35, 2.5, away);
  vBright = min(1.0, glow + big);
  vec2 at = (uCenter + p) / uRes * 2.0 - 1.0;
  gl_Position = vec4(at.x, -at.y, 0.0, 1.0);
  gl_PointSize = vSize + 1.0;
}`;

/** The renderer, or null without WebGL: Home then keeps just the motes around the orb. */
export function createStars(canvas: HTMLCanvasElement): { draw(frame: StarFrame): void; dispose(): void } | null {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: false, premultipliedAlpha: true, depth: false,
    stencil: false, powerPreference: "low-power" }) as WebGLRenderingContext | null;
  if (!gl) return null;
  let program: WebGLProgram | null = null, buffer: WebGLBuffer | null = null, lost = false;
  let loc: Record<string, WebGLUniformLocation | null> = {};

  const init = () => {
    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX), fs = compile(gl, gl.FRAGMENT_SHADER, DOT_FRAGMENT);
    program = gl.createProgram();
    if (!vs || !fs || !program) return false;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program);
    const stars = new Float32Array(MOST_STARS * STRIDE);
    for (let i = 0; i < MOST_STARS; i++) {
      stars.set([noise(i + 100) * Math.PI * 2, Math.sqrt(noise(i + 2100)), noise(i + 4100) * 2 - 1, noise(i + 6100), noise(i + 8100)], i * STRIDE);
    }
    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, stars, gl.STATIC_DRAW);
    const place = gl.getAttribLocation(program, "aPlace"), look = gl.getAttribLocation(program, "aLook");
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, 3, gl.FLOAT, false, STRIDE * 4, 0);
    gl.enableVertexAttribArray(look);
    gl.vertexAttribPointer(look, 2, gl.FLOAT, false, STRIDE * 4, 12);
    loc = Object.fromEntries(["uRes", "uCenter", "uLean", "uRadius", "uRatio", "uTime", "uOpen", "uWave", "uColor", "uBright"]
      .map((name) => [name, gl.getUniformLocation(program!, name)]));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return true;
  };
  if (!init()) return null;
  const onLost = (e: Event) => { e.preventDefault(); lost = true; };
  const onRestored = () => { lost = !init(); };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  return {
    draw(f) {
      if (lost) return;
      gl.viewport(0, 0, f.w, f.h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(loc.uRes, f.w, f.h);
      gl.uniform2f(loc.uCenter, f.x, f.y);
      gl.uniform2f(loc.uLean, f.lean.x, f.lean.y);
      gl.uniform1f(loc.uRadius, f.radius);
      gl.uniform1f(loc.uRatio, f.ratio);
      gl.uniform1f(loc.uTime, f.time);
      gl.uniform1f(loc.uOpen, f.open);
      gl.uniform1f(loc.uWave, f.wave);
      const [r, g, b] = f.dark ? DOT_COLORS.dark : DOT_COLORS.light, [R, G, B] = f.dark ? DOT_COLORS.bright : DOT_COLORS.light;
      gl.uniform3f(loc.uColor, r, g, b);
      gl.uniform3f(loc.uBright, R, G, B);
      gl.drawArrays(gl.POINTS, 0, Math.min(f.count, MOST_STARS));
    },
    dispose() {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
    },
  };
}
