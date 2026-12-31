/**
 * Iris as a cloud of dots: a sphere folded like a brain, loose motes drifting around it, and the signals that leap
 * across it. The GPU renderer draws every dot in one WebGL call, with all of the motion computed in the vertex shader,
 * so a frame costs the main thread almost nothing. Where WebGL isn't available, Canvas 2D draws a simpler version.
 */
import { SIGNALS } from "./orbSignals";
import { WAVE_SAMPLES, type VoiceWave } from "./voiceWave";

const POINT_COUNT = 5600;
/** The Canvas 2D fallback pays for each dot on the main thread, so it draws fewer. */
const POINT_COUNT_2D = 2400;
const MOTE_COUNT = 320;
const ARC_POINTS = 56;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** Point kinds: front-only sphere dot, sphere dot also drawn faintly from behind, drifting mote, dot of an arc, dot of a voice ring. */
const KIND_FRONT = 0, KIND_REAR = 1, KIND_MOTE = 2, KIND_ARC = 3, KIND_WAVE = 4;
/** The rings around the orb in voice mode. */
const WAVE_RINGS = 20, WAVE_DOTS = 132;
const STRIDE = 6; // x, y, z, seed, shimmer, kind

export interface DotFrame {
  /** Canvas size in device pixels. It can be larger than the orb, to leave room for the motes. */
  w: number;
  h: number;
  /** Half the orb's own size in device pixels; dot sizes follow it. */
  scale: number;
  /** Sphere radius in device pixels. */
  radius: number;
  /** See orbRotation. */
  rotation: Float32Array;
  time: number;
  pulse: number;
  exposure: number;
  dark: boolean;
  /** The face's centre as an offset from the orb's centre (device pixels), or null without a face. */
  face: { x: number; y: number } | null;
  /** 0..1: the dots gathering into a sphere. */
  gather: number;
  /** Where the cursor presses on the sphere, in radii from its centre, and how strongly (0..1). */
  touch: { x: number; y: number; strength: number };
  /** See OrbSignals. */
  ripples: Float32Array;
  arcFrom: Float32Array;
  arcTo: Float32Array;
  /** Voice mode: the voice as rings around the orb, and how loud it is now (0..1). */
  wave?: VoiceWave | null;
  level?: number;
}

export interface DotRenderer {
  draw(frame: DotFrame): void;
  dispose(): void;
}

/** A repeatable 0..1 value for dot `i`, so the scatter looks the same in every orb. */
export const noise = (i: number) => { const v = Math.sin(i * 12.9898 + 4.1) * 43758.5453; return v - Math.floor(v); };

const built = new Map<number, Float32Array>();
/** Static per-dot data, built once and shared by every orb. */
function dotVertices(points: number): Float32Array {
  const known = built.get(points);
  if (known) return known;
  const v = new Float32Array((points + MOTE_COUNT + SIGNALS * ARC_POINTS + WAVE_RINGS * WAVE_DOTS) * STRIDE);
  let o = 0;
  const add = (...values: number[]) => { v.set(values, o); o += STRIDE; };
  for (let i = 0; i < points; i++) {
    const y = 1 - (2 * (i + 0.5)) / points;
    const ring = Math.sqrt(1 - y * y);
    const a = i * GOLDEN_ANGLE;
    add(Math.cos(a) * ring, y, Math.sin(a) * ring, noise(i), Math.sin(a * 1.74) * 0.5 + 0.5, i % 5 === 0 ? KIND_REAR : KIND_FRONT);
  }
  for (let i = 0; i < MOTE_COUNT; i++) {
    // Flattened toward the orb's equator and thinning out with distance.
    const y = (noise(i + 9000) * 2 - 1) * 0.8, a = noise(i + 9500) * Math.PI * 2, far = 1.18 + noise(i + 9900) ** 1.6 * 1.9;
    const ring = Math.sqrt(1 - y * y);
    add(Math.cos(a) * ring * far, y * far, Math.sin(a) * ring * far, noise(i + 9200), noise(i + 9700), KIND_MOTE);
  }
  for (let i = 0; i < SIGNALS; i++) {
    for (let k = 0; k < ARC_POINTS; k++) add(k / (ARC_POINTS - 1), i, 0, 0, 0, KIND_ARC);
  }
  // Last, so they are only drawn in voice mode. Every other ring is turned half a step, like a woven grid.
  for (let r = 0; r < WAVE_RINGS; r++) {
    for (let k = 0; k < WAVE_DOTS; k++) {
      add(((k + (r % 2) / 2) / WAVE_DOTS) * Math.PI * 2, r / (WAVE_RINGS - 1), 0, noise(r * WAVE_DOTS + k), 0, KIND_WAVE);
    }
  }
  built.set(points, v);
  return v;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const LIGHT = rgb("#1c1c1e");
const DARK = rgb("#d4d4d4");
const DARK_BRIGHT = rgb("#ffffff");
export const DOT_COLORS = { light: LIGHT, dark: DARK, bright: DARK_BRIGHT };

const VERTEX = `
attribute vec3 aPos;
attribute vec3 aMeta;
uniform vec2 uRes, uFace, uVisor;
uniform float uScale, uRadius, uTime, uPulse, uExposure, uFaceOn, uDark, uGather;
uniform mat3 uRot;
uniform vec3 uTouch;
uniform vec4 uRipple[${SIGNALS}];
uniform vec4 uArcFrom[${SIGNALS}];
uniform vec3 uArcTo[${SIGNALS}];
uniform float uWave[${WAVE_SAMPLES}];
uniform float uWaveOffset, uInward, uLevel;
varying float vAlpha, vBright, vSize;

vec2 turn(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(p.x * c + p.y * s, p.y * c - p.x * s); }

/** How loud the voice was, "age" samples ago. */
float loudness(float age) {
  float at = age < uWaveOffset ? age / max(uWaveOffset, 0.001) : 1.0 + age - uWaveOffset;
  at = clamp(at, 0.0, ${WAVE_SAMPLES - 1}.0);
  int i = int(at);
  int j = i < ${WAVE_SAMPLES - 1} ? i + 1 : i;
  return mix(uWave[i], uWave[j], fract(at));
}

/** How much room the face leaves: 0 in the middle of it, 1 outside. */
float clearOfFace(vec2 p, float depth) {
  if (uFaceOn < 0.5 || depth < 0.0) return 1.0;
  vec2 d = (p - uFace) * uVisor;
  return min(1.0, dot(d, d));
}

void main() {
  float seed = aMeta.x, shimmer = aMeta.y, kind = aMeta.z;
  vec2 p; float size; float alpha; float bright = 0.0;

  if (kind > 3.5) {
    // A voice ring: nearly invisible at rest, lifting and brightening as the voice passes through it.
    float a = aPos.x, out01 = aPos.y;
    float loud = loudness(mix(out01, 1.0 - out01, uInward) * ${WAVE_SAMPLES - 2}.0);
    loud *= 0.72 + 0.28 * sin(a * 3.0 + uTime * 0.7) * sin(a * 2.0 - uTime * 0.45);
    float away = 1.17 + out01 * 1.2 + loud * 0.07;
    float turned = a + uTime * 0.02;
    p = vec2(cos(turned), sin(turned)) * away * uRadius;
    size = uScale * (0.0058 + 0.0135 * loud);
    alpha = (0.1 + 0.95 * loud) * pow(1.0 - out01, 1.15) * (0.75 + 0.25 * seed);
    alpha *= smoothstep(0.55, 1.0, uGather) * (1.0 - 0.65 * smoothstep(1.0, 1.7, p.y / uRadius));
    alpha = min(alpha, 1.0);
    bright = loud;
  } else if (kind > 2.5) {
    // A signal: a bright head with a fading tail, on a path that lifts off the surface.
    int i = int(aPos.y + 0.5);
    vec4 from = uArcFrom[i];
    float behind = from.w - aPos.x;
    if (from.w < 0.0 || behind < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
    float far = length(from.xyz);
    float height = mix(far, 1.0, aPos.x) + sin(aPos.x * 3.14159) * 0.34;
    vec3 v = uRot * (normalize(mix(from.xyz / far, uArcTo[i], aPos.x)) * height);
    float head = exp(-behind * 26.0);
    p = v.xy * uRadius;
    size = uScale * (0.011 + 0.03 * head);
    alpha = exp(-behind * 3.4) * (0.35 + 0.65 * clearOfFace(p, v.z));
    if (v.z < 0.0) alpha *= mix(0.12, 0.7, smoothstep(0.96, 1.06, length(v.xy)));
    bright = 1.0;
  } else if (kind > 1.5) {
    // A mote: drifts around the orb, and never in front of it.
    vec3 m = aPos * mix(1.7, 1.0, uGather);
    m.xz = turn(m.xz, uTime * (0.05 + 0.09 * shimmer) + (1.0 - uGather) * 1.4);
    m.y += sin(uTime * 0.5 + seed * 40.0) * 0.05;
    m.xy = turn(m.xy, 0.3);
    float away = length(m.xy);
    float near = 0.5 + 0.5 * m.z / length(aPos);
    p = m.xy * uRadius;
    size = uScale * (0.0055 + 0.011 * seed * near);
    alpha = (0.16 + 0.5 * near) * (0.55 + 0.45 * sin(uTime * (0.6 + shimmer) + seed * 50.0));
    alpha *= smoothstep(1.06, 1.24, away) * (1.0 - smoothstep(1.7, 2.9, away)) * uGather * uExposure;
  } else {
    // The sphere. Each dot spirals in from far out, on its own beat, while the orb gathers.
    float g = clamp(uGather * 1.8 - seed * 0.8, 0.0, 1.0);
    float loose = pow(1.0 - g, 3.0);
    vec3 m = aPos;
    m.xz = turn(m.xz, loose * (2.2 + seed * 1.4));
    vec3 v = uRot * m;
    float depth = v.z;
    if (depth < 0.0 && kind < 0.5 && loose < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }

    // Slowly shifting folds, like the surface of a brain: ridges stand out and catch light, grooves sink.
    vec3 q = aPos * 3.1;
    q += 0.75 * sin(q.yzx * 1.9 + uTime * 0.16 + vec3(0.0, 1.7, 3.1));
    q += 0.4 * sin(q.zxy * 2.7 - uTime * 0.12);
    float ridge = smoothstep(0.05, 0.6, abs(sin(q.x * 1.5 + q.y * 1.15 - q.z * 1.3)));

    // Ripples where signals landed.
    float lit = 0.0;
    for (int i = 0; i < ${SIGNALS}; i++) {
      float age = uRipple[i].w;
      if (age < 0.0) continue;
      float d = acos(clamp(dot(aPos, uRipple[i].xyz), -1.0, 1.0));
      float edge = (d - age * 1.55) * 8.0;
      lit += exp(-edge * edge) * exp(-age * 1.9) + exp(-d * d * 60.0) * exp(-age * 5.0);
    }
    // The surface rises to meet the cursor.
    vec2 reach = v.xy - uTouch.xy;
    float touch = depth > 0.0 ? exp(-dot(reach, reach) * 6.5) * uTouch.z : 0.0;

    float light = max(0.0, dot(v, vec3(-0.49, -0.57, 0.66)));
    float spec = pow(light, 13.0);
    float rim = pow(1.0 - min(1.0, abs(depth)), 4.0);
    float wave = sin(v.y * 8.0 + depth * 3.0 - uTime * 2.4) * uPulse * 0.44;
    float lift = 1.0 + wave + (ridge - 1.0) * 0.05 + min(lit, 1.2) * 0.045 + (ridge - 0.45) * uLevel * 0.1 + touch * 0.1 + loose * (1.3 + seed * 1.5);
    p = v.xy * uRadius * lift;
    size = uScale * (0.0062 + ridge * 0.0016 + light * 0.0035 + spec * 0.008 + rim * 0.0015 + min(lit, 1.0) * 0.007 + touch * 0.005);
    alpha = (0.25 + 0.36 * light + 0.5 * spec + 0.34 * rim) * (0.78 + 0.22 * shimmer) * mix(0.12, 1.3, ridge);
    alpha = alpha * (depth < 0.0 ? 0.2 : 1.15) + (lit * 0.75 + touch * 0.4) * (depth < 0.0 ? 0.25 : 1.0);
    alpha = min(1.0, alpha * uExposure) * smoothstep(0.0, 0.5, g);
    alpha *= 0.26 + 0.74 * clearOfFace(p, depth + loose);
    bright = max((spec > 0.18 || rim > 0.75) ? 1.0 : 0.0, min(1.0, lit * 1.6 + touch));
  }

  // Everything fades out before the canvas ends, so nothing is cut off at its edge.
  float reachPx = min(uRes.x, uRes.y) * 0.5;
  alpha *= 1.0 - smoothstep(reachPx * 0.8, reachPx * 0.99, length(p));
  gl_Position = vec4(p.x * 2.0 / uRes.x, -p.y * 2.0 / uRes.y, 0.0, 1.0);
  gl_PointSize = size + 1.0;
  vAlpha = alpha; vBright = bright * uDark; vSize = size;
}`;

export const DOT_FRAGMENT = `
precision mediump float;
uniform vec3 uColor, uBright;
varying float vAlpha, vBright, vSize;
void main() {
  // A round dot with a one-pixel soft edge, so it glides between pixels instead of popping.
  float d = length(gl_PointCoord - 0.5) * (vSize + 1.0);
  float cover = clamp(vSize * 0.5 + 0.5 - d, 0.0, 1.0);
  float a = vAlpha * cover;
  gl_FragColor = vec4(mix(uColor, uBright, vBright) * a, a);
}`;

export function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn("Orb shader failed:", gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/** The GPU renderer, or null when WebGL isn't available. */
export function createGlDots(canvas: HTMLCanvasElement): DotRenderer | null {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: false, premultipliedAlpha: true, depth: false,
    stencil: false, powerPreference: "low-power", preserveDrawingBuffer: false }) as WebGLRenderingContext | null;
  if (!gl) return null;

  let program: WebGLProgram | null = null;
  let buffer: WebGLBuffer | null = null;
  let loc: Record<string, WebGLUniformLocation | null> = {};
  let lost = false;

  const init = (): boolean => {
    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl, gl.FRAGMENT_SHADER, DOT_FRAGMENT);
    if (!vs || !fs) return false;
    program = gl.createProgram();
    if (!program) return false;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program);
    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, dotVertices(POINT_COUNT), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(program, "aPos");
    const meta = gl.getAttribLocation(program, "aMeta");
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, STRIDE * 4, 0);
    gl.enableVertexAttribArray(meta);
    gl.vertexAttribPointer(meta, 3, gl.FLOAT, false, STRIDE * 4, 12);
    loc = Object.fromEntries(["uRes", "uScale", "uRadius", "uRot", "uTime", "uPulse", "uExposure", "uFaceOn", "uDark", "uFace",
      "uVisor", "uGather", "uTouch", "uRipple", "uArcFrom", "uArcTo", "uColor", "uBright", "uWave", "uWaveOffset", "uInward", "uLevel"].map((name) => [name, gl.getUniformLocation(program!, name)]));
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return true;
  };
  if (!init()) return null;

  const onLost = (e: Event) => { e.preventDefault(); lost = true; };
  const onRestored = () => { lost = !init(); };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  const count = POINT_COUNT + MOTE_COUNT + SIGNALS * ARC_POINTS;

  return {
    draw(f) {
      if (lost || !program) return;
      gl.viewport(0, 0, f.w, f.h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(loc.uRes, f.w, f.h);
      gl.uniform1f(loc.uRadius, f.radius);
      gl.uniform1f(loc.uScale, f.scale);
      gl.uniformMatrix3fv(loc.uRot, false, f.rotation);
      gl.uniform1f(loc.uGather, f.gather);
      gl.uniform3f(loc.uTouch, f.touch.x, f.touch.y, f.touch.strength);
      gl.uniform4fv(loc.uRipple, f.ripples);
      gl.uniform4fv(loc.uArcFrom, f.arcFrom);
      gl.uniform3fv(loc.uArcTo, f.arcTo);
      gl.uniform1f(loc.uTime, f.time);
      gl.uniform1f(loc.uPulse, f.pulse);
      gl.uniform1f(loc.uExposure, f.exposure);
      gl.uniform1f(loc.uDark, f.dark ? 1 : 0);
      gl.uniform1f(loc.uFaceOn, f.face ? 1 : 0);
      gl.uniform2f(loc.uFace, f.face?.x ?? 0, f.face?.y ?? 0);
      gl.uniform2f(loc.uVisor, 1 / (f.radius * 0.56), 1 / (f.radius * 0.44));
      const base = f.dark ? DARK : LIGHT;
      gl.uniform3f(loc.uColor, base[0], base[1], base[2]);
      gl.uniform3f(loc.uBright, DARK_BRIGHT[0], DARK_BRIGHT[1], DARK_BRIGHT[2]);
      gl.uniform1f(loc.uLevel, f.level ?? 0);
      if (f.wave) {
        gl.uniform1fv(loc.uWave, f.wave.levels);
        gl.uniform1f(loc.uWaveOffset, f.wave.offset);
        gl.uniform1f(loc.uInward, f.wave.inward);
      }
      gl.drawArrays(gl.POINTS, 0, f.wave ? count + WAVE_RINGS * WAVE_DOTS : count);
    },
    dispose() {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
      // Browsers keep only so many WebGL contexts and drop the oldest, which would be Home's orb. Hand this one back
      // once its canvas has really left the page.
      window.setTimeout(() => { if (!canvas.isConnected) gl.getExtension("WEBGL_lose_context")?.loseContext(); }, 0);
    },
  };
}

/** The Canvas 2D fallback: the sphere and motes without folds or signals, grouped by opacity into a few fills. */
export function create2dDots(canvas: HTMLCanvasElement): DotRenderer | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const levels = 12;
  const v = dotVertices(POINT_COUNT_2D);
  const count = POINT_COUNT_2D + MOTE_COUNT;
  const px = new Float32Array(count), py = new Float32Array(count), ps = new Float32Array(count);
  const pb = new Uint8Array(count);
  const hex = (c: number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(",")})`;
  return {
    draw(f) {
      const m = f.rotation, scale = f.scale;
      const cx = f.w / 2, cy = f.h / 2;
      const vx = 1 / (f.radius * 0.56), vy = 1 / (f.radius * 0.44);
      let n = 0;
      const push = (x: number, y: number, size: number, alpha: number, bright: boolean) => {
        if (alpha <= 0.01) return;
        px[n] = x - size / 2; py[n] = y - size / 2; ps[n] = size;
        pb[n] = Math.min(levels - 1, Math.floor(alpha * levels)) * 2 + (bright ? 1 : 0);
        n++;
      };
      for (let i = 0, o = 0; i < count; i++, o += STRIDE) {
        const X = v[o], Y = v[o + 1], Z = v[o + 2], kind = v[o + 5];
        if (kind === KIND_MOTE) {
          const a = f.time * (0.05 + 0.09 * v[o + 4]), x = X * Math.cos(a) + Z * Math.sin(a), away = Math.hypot(x, Y);
          const fade = Math.min(1, Math.max(0, (away - 1.06) * 5)) * Math.min(1, Math.max(0, (Math.min(2.6, f.w / 2 / f.radius) - away) * 1.4));
          push(cx + x * f.radius, cy + Y * f.radius, scale * (0.0055 + 0.007 * v[o + 3]), 0.35 * fade * f.gather, false);
          continue;
        }
        const depth = m[2] * X + m[5] * Y + m[8] * Z;
        if (depth < 0 && kind === KIND_FRONT) continue;
        const x = m[0] * X + m[3] * Y + m[6] * Z;
        const y = m[1] * X + m[4] * Y + m[7] * Z;
        const light = Math.max(0, -0.49 * x - 0.57 * y + 0.66 * depth);
        const l2 = light * light, l4 = l2 * l2;
        const spec = l4 * l4 * l4 * light;
        const e = 1 - Math.abs(depth);
        const rim = e * e * e * e;
        const lift = 1 + Math.sin(y * 8 + depth * 3 - f.time * 2.4) * f.pulse * 0.44 + (1 - f.gather) ** 3 * (1 + v[o + 3]);
        const sx = x * f.radius * lift, sy = y * f.radius * lift;
        let alpha = (0.28 + 0.35 * light + 0.52 * spec + 0.31 * rim) * (0.78 + 0.22 * v[o + 4]);
        alpha = Math.min(1, alpha * f.exposure * (depth < 0 ? 0.23 : 1.15)) * f.gather;
        if (f.face && depth >= 0) {
          const dx = (sx - f.face.x) * vx, dy = (sy - f.face.y) * vy, d2 = dx * dx + dy * dy;
          if (d2 < 1) alpha *= 0.3 + 0.7 * d2;
        }
        push(cx + sx, cy + sy, scale * (0.0075 + light * 0.0045 + spec * 0.01 + rim * 0.002), alpha,
          f.dark && (spec > 0.18 || rim > 0.75));
      }
      ctx.clearRect(0, 0, f.w, f.h);
      for (let b = 0; b < levels * 2; b++) {
        let any = false;
        for (let i = 0; i < n; i++) {
          if (pb[i] !== b) continue;
          if (!any) {
            any = true;
            ctx.globalAlpha = ((b >> 1) + 0.5) / levels;
            ctx.fillStyle = hex(f.dark ? (b & 1 ? DARK_BRIGHT : DARK) : LIGHT);
            ctx.beginPath();
          }
          ctx.rect(px[i], py[i], ps[i], ps[i]);
        }
        if (any) ctx.fill();
      }
      ctx.globalAlpha = 1;
    },
    dispose() {},
  };
}
