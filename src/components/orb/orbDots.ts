/**
 * The orb's dotted sphere and orbit ring. The GPU renderer draws every dot in one WebGL call, with the rotation,
 * lighting and shimmer computed in the vertex shader, so a frame costs the main thread almost nothing. Where WebGL
 * isn't available, the same picture is drawn with Canvas 2D in a few batched fills.
 */

const POINT_COUNT = 2600;
const ORBIT_COUNT = 150;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** Point kinds: front-only sphere dot, sphere dot also drawn faintly from behind, inner orbit, outer orbit. */
const KIND_FRONT = 0, KIND_REAR = 1, KIND_ORBIT = 2, KIND_ORBIT_OUTER = 3;
const STRIDE = 6; // x, y, z, flow, shimmer, kind

export interface DotFrame {
  /** Canvas size in device pixels. */
  w: number;
  h: number;
  /** Sphere radius in device pixels. */
  radius: number;
  angle: number;
  time: number;
  pulse: number;
  exposure: number;
  dark: boolean;
  /** The face's centre as an offset from the orb's centre (device pixels), or null without a face. */
  face: { x: number; y: number } | null;
}

export interface DotRenderer {
  draw(frame: DotFrame): void;
  dispose(): void;
}

let vertices: Float32Array | undefined;
/** Static per-dot data, built once and shared by every orb. */
function dotVertices(): Float32Array {
  if (vertices) return vertices;
  const v = new Float32Array((POINT_COUNT + ORBIT_COUNT * 2) * STRIDE);
  let o = 0;
  for (let i = 0; i < POINT_COUNT; i++) {
    const y = 1 - (2 * (i + 0.5)) / POINT_COUNT;
    const ring = Math.sqrt(1 - y * y);
    const a = i * GOLDEN_ANGLE;
    const x = Math.cos(a) * ring;
    const z = Math.sin(a) * ring;
    v.set([x, y, z, y * 17 + z * 2.7 + x * 3, Math.sin(a * 1.74) * 0.5 + 0.5, i % 5 === 0 ? KIND_REAR : KIND_FRONT], o);
    o += STRIDE;
  }
  for (let i = 0; i < ORBIT_COUNT; i++) {
    const a = (i / ORBIT_COUNT) * Math.PI * 2;
    v.set([Math.cos(a), Math.sin(a), 0, 0, 0, KIND_ORBIT], o); o += STRIDE;
    v.set([Math.cos(a), Math.sin(a), 0, 0, 0, KIND_ORBIT_OUTER], o); o += STRIDE;
  }
  return (vertices = v);
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const LIGHT = rgb("#155c50");
const DARK = rgb("#8fdcc2");
const DARK_BRIGHT = rgb("#dcfff0");

const VERTEX = `
attribute vec3 aPos;
attribute vec3 aMeta;
uniform vec2 uRes;
uniform float uRadius, uAngle, uTime, uPulse, uExposure, uFaceOn, uDark;
uniform vec2 uFace, uVisor;
varying float vAlpha, vBright, vSize;
void main() {
  float c = cos(uAngle), s = sin(uAngle);
  float kind = aMeta.z;
  float scale = min(uRes.x, uRes.y) * 0.5;
  vec2 p; float size; float alpha; float bright = 0.0;
  if (kind > 1.5) {
    float arc = 0.5 + 0.5 * (aPos.x * c + aPos.y * s);
    float r = uRadius * 1.22;
    float outer = kind > 2.5 ? 1.0 : 0.0;
    p = vec2(aPos.x * r + aPos.y * r * 0.12, aPos.y * r * 0.93) * mix(1.0, 1.075, outer);
    size = scale * (0.006 + arc * 0.005) * mix(1.0, 0.7, outer);
    alpha = (0.07 + arc * arc * 0.33) * uExposure * mix(1.0, 0.45, outer);
  } else {
    float depth = aPos.z * c - aPos.x * s;
    if (depth < 0.0 && kind < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
    float side = aPos.x * c + aPos.z * s;
    float tc = 0.98722, ts = -0.15932; // cos/sin of the -0.16 rad tilt
    float x = side * tc - aPos.y * ts;
    float y = side * ts + aPos.y * tc;
    float light = max(0.0, -0.49 * x - 0.57 * y + 0.66 * depth);
    float spec = pow(light, 13.0);
    float rim = pow(1.0 - abs(depth), 4.0);
    float flow = 0.5 + 0.5 * sin(aMeta.x - uTime * 0.75);
    float wave = sin(y * 8.0 + depth * 3.0 - uTime * 2.4) * uPulse * 0.44;
    p = vec2(x, y) * uRadius * (1.0 + wave);
    size = scale * (0.0075 + light * 0.0045 + spec * 0.01 + rim * 0.002);
    alpha = (0.23 + 0.35 * light + 0.52 * spec + 0.31 * rim + 0.11 * flow) * (0.78 + 0.22 * aMeta.y);
    alpha = min(1.0, alpha * uExposure * (depth < 0.0 ? 0.23 : 1.15));
    if (uFaceOn > 0.5 && depth >= 0.0) {
      vec2 d = (p - uFace) * uVisor;
      float d2 = dot(d, d);
      if (d2 < 1.0) alpha *= 0.3 + 0.7 * d2;
    }
    bright = (spec > 0.18 || rim > 0.75) ? uDark : 0.0;
  }
  gl_Position = vec4(p.x * 2.0 / uRes.x, -p.y * 2.0 / uRes.y, 0.0, 1.0);
  gl_PointSize = size + 1.0;
  vAlpha = alpha; vBright = bright; vSize = size;
}`;

const FRAGMENT = `
precision mediump float;
uniform vec3 uColor, uBright;
varying float vAlpha, vBright, vSize;
void main() {
  // A square dot with a one-pixel soft edge, so it glides between pixels instead of popping.
  vec2 d = abs(gl_PointCoord - 0.5) * (vSize + 1.0);
  float cover = clamp(vSize * 0.5 + 0.5 - max(d.x, d.y), 0.0, 1.0);
  float a = vAlpha * cover;
  gl_FragColor = vec4(mix(uColor, uBright, vBright) * a, a);
}`;

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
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
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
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
    gl.bufferData(gl.ARRAY_BUFFER, dotVertices(), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(program, "aPos");
    const meta = gl.getAttribLocation(program, "aMeta");
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, STRIDE * 4, 0);
    gl.enableVertexAttribArray(meta);
    gl.vertexAttribPointer(meta, 3, gl.FLOAT, false, STRIDE * 4, 12);
    loc = Object.fromEntries(["uRes", "uRadius", "uAngle", "uTime", "uPulse", "uExposure", "uFaceOn", "uDark", "uFace",
      "uVisor", "uColor", "uBright"].map((name) => [name, gl.getUniformLocation(program!, name)]));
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
  const count = POINT_COUNT + ORBIT_COUNT * 2;

  return {
    draw(f) {
      if (lost || !program) return;
      gl.viewport(0, 0, f.w, f.h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(loc.uRes, f.w, f.h);
      gl.uniform1f(loc.uRadius, f.radius);
      gl.uniform1f(loc.uAngle, f.angle);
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
      gl.drawArrays(gl.POINTS, 0, count);
    },
    dispose() {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
    },
  };
}

/** The Canvas 2D fallback: the same dots, grouped by opacity into a few fills. */
export function create2dDots(canvas: HTMLCanvasElement): DotRenderer | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const levels = 12;
  const count = POINT_COUNT + ORBIT_COUNT * 2;
  const px = new Float32Array(count), py = new Float32Array(count), ps = new Float32Array(count);
  const pb = new Uint8Array(count);
  const tiltCos = Math.cos(-0.16), tiltSin = Math.sin(-0.16);
  const hex = (c: number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(",")})`;
  return {
    draw(f) {
      const v = dotVertices();
      const cos = Math.cos(f.angle), sin = Math.sin(f.angle);
      const scale = Math.min(f.w, f.h) / 2;
      const cx = f.w / 2, cy = f.h / 2;
      const vx = 1 / (f.radius * 0.56), vy = 1 / (f.radius * 0.44);
      let n = 0;
      const push = (x: number, y: number, size: number, alpha: number, bright: boolean) => {
        if (alpha <= 0.01) return;
        px[n] = x - size / 2; py[n] = y - size / 2; ps[n] = size;
        pb[n] = Math.min(levels - 1, Math.floor(alpha * levels)) * 2 + (bright ? 1 : 0);
        n++;
      };
      for (let o = 0; o < v.length; o += STRIDE) {
        const X = v[o], Y = v[o + 1], Z = v[o + 2], kind = v[o + 5];
        if (kind >= KIND_ORBIT) {
          const arc = 0.5 + 0.5 * (X * cos + Y * sin);
          const r = f.radius * 1.22 * (kind === KIND_ORBIT_OUTER ? 1.075 : 1);
          const k = kind === KIND_ORBIT_OUTER;
          push(cx + X * r + Y * r * 0.12, cy + Y * r * 0.93, scale * (0.006 + arc * 0.005) * (k ? 0.7 : 1),
            (0.07 + arc * arc * 0.33) * f.exposure * (k ? 0.45 : 1), false);
          continue;
        }
        const depth = Z * cos - X * sin;
        if (depth < 0 && kind === KIND_FRONT) continue;
        const side = X * cos + Z * sin;
        const x = side * tiltCos - Y * tiltSin;
        const y = side * tiltSin + Y * tiltCos;
        const light = Math.max(0, -0.49 * x - 0.57 * y + 0.66 * depth);
        const l2 = light * light, l4 = l2 * l2;
        const spec = l4 * l4 * l4 * light;
        const e = 1 - Math.abs(depth);
        const rim = e * e * e * e;
        const flow = 0.5 + 0.5 * Math.sin(v[o + 3] - f.time * 0.75);
        const wave = Math.sin(y * 8 + depth * 3 - f.time * 2.4) * f.pulse * 0.44;
        const sx = x * f.radius * (1 + wave), sy = y * f.radius * (1 + wave);
        let alpha = (0.23 + 0.35 * light + 0.52 * spec + 0.31 * rim + 0.11 * flow) * (0.78 + 0.22 * v[o + 4]);
        alpha = Math.min(1, alpha * f.exposure * (depth < 0 ? 0.23 : 1.15));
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
