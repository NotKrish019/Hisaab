/**
 * The talking orb: a glossy 3D sphere drawn with a small WebGL shader. It rises when the
 * shopkeeper taps the voice button, swells with their voice while listening, swirls while
 * thinking, and pulses with its own voice while it answers.
 *
 * Phones without WebGL (or with reduced motion) get a still CSS orb that scales with the level.
 */
import { prefersReducedMotion } from './motion.js';

const VERTEX = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAGMENT = `
precision mediump float;
varying vec2 v_uv;
uniform float u_time;
uniform float u_level;
uniform float u_spin;
uniform vec3 u_a;
uniform vec3 u_b;
uniform vec3 u_c;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return v;
}
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }

void main() {
  vec2 p = v_uv;
  float breathe = 0.012 * sin(u_time * 1.7);
  float radius = 0.72 * (1.0 + 0.08 * u_level + breathe);
  float r = length(p);
  vec3 color = vec3(0.0);
  float alpha = 0.0;

  // Soft glow around the sphere, stronger with the voice; gone well before the canvas edge.
  float halo = exp(-max(r - radius, 0.0) * (7.0 - 3.0 * u_level)) * (0.22 + 0.5 * u_level);
  halo *= smoothstep(0.99, 0.8, r);
  color += u_a * halo;
  alpha += halo;

  if (r < radius) {
    vec3 n = vec3(p / radius, sqrt(max(0.0, 1.0 - (r * r) / (radius * radius))));
    vec3 q = n;
    q.xz *= rot(u_time * 0.22 * u_spin);
    q.xy *= rot(u_time * 0.1 * u_spin);
    // Domain-warped noise: slow, smooth currents rather than speckles.
    vec3 warp = vec3(fbm(q * 1.3 + u_time * 0.06 * u_spin), fbm(q * 1.3 + 4.7), fbm(q * 1.3 - 2.1));
    float flow = fbm(q * 1.5 + warp * 1.6 + vec3(0.0, 0.0, u_level));
    float streak = fbm(q * 2.4 - warp + vec3(u_time * 0.08 * u_spin));
    vec3 body = mix(u_b, u_a, smoothstep(0.3, 0.72, flow));
    // The accent is added as light, so two colours never average into mud.
    body += u_c * smoothstep(0.5, 0.78, streak) * (0.55 + 0.45 * u_level);
    // Light from inside: brighter towards the middle, like glass with a glow in it.
    body += u_a * pow(n.z, 3.0) * 0.18;

    vec3 light = normalize(vec3(-0.45, 0.6, 0.7));
    float diffuse = clamp(dot(n, light), 0.0, 1.0);
    vec3 view = vec3(0.0, 0.0, 1.0);
    float glint = pow(clamp(dot(reflect(-light, n), view), 0.0, 1.0), 70.0);
    float sheen = pow(clamp(dot(reflect(-light, n), view), 0.0, 1.0), 7.0);
    float rim = pow(1.0 - n.z, 2.2);

    vec3 shaded = body * (0.62 + 0.48 * diffuse) + glint * 0.9 + sheen * 0.16 + rim * mix(u_a, vec3(1.0), 0.35) * (0.55 + 0.5 * u_level);
    float edge = smoothstep(radius, radius - 0.01, r);
    color = mix(color, shaded, edge);
    alpha = mix(alpha, 1.0, edge);
  }
  // color is already premultiplied: the glow was scaled by its own alpha above.
  gl_FragColor = vec4(color, alpha);
}`;

/** Colours per mood: [main, deep, accent light], and how fast it swirls. */
const MOODS = {
  idle: { a: [0.24, 0.74, 0.67], b: [0.02, 0.27, 0.25], c: [0.55, 0.95, 0.86], spin: 0.6 },
  listening: { a: [0.22, 0.8, 0.72], b: [0.02, 0.3, 0.28], c: [0.75, 1.0, 0.93], spin: 1.1 },
  thinking: { a: [0.46, 0.42, 0.95], b: [0.08, 0.07, 0.3], c: [0.95, 0.6, 0.95], spin: 2.6 },
  speaking: { a: [0.2, 0.72, 0.65], b: [0.02, 0.26, 0.25], c: [1.0, 0.6, 0.2], spin: 1.5 },
};

const lerp = (from, to, amount) => from + (to - from) * amount;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
  return shader;
}

/** Sets up the shader on `canvas`; returns a draw(time, look) function, or null without WebGL. */
function createRenderer(canvas) {
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: true });
  if (!gl) return null;
  try {
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'a_pos');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const uniform = (name) => gl.getUniformLocation(program, name);
    const u = { time: uniform('u_time'), level: uniform('u_level'), spin: uniform('u_spin'), a: uniform('u_a'), b: uniform('u_b'), c: uniform('u_c') };
    gl.clearColor(0, 0, 0, 0);
    return (time, look) => {
      const size = Math.round(canvas.clientWidth * Math.min(2, window.devicePixelRatio || 1));
      if (size && canvas.width !== size) {
        canvas.width = size;
        canvas.height = size;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(u.time, time);
      gl.uniform1f(u.level, look.level);
      gl.uniform1f(u.spin, look.spin);
      gl.uniform3fv(u.a, look.a);
      gl.uniform3fv(u.b, look.b);
      gl.uniform3fv(u.c, look.c);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
  } catch {
    return null;
  }
}

const STATUS_KEYS = { listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…', idle: '' };
const BUTTON_LABELS = { listening: 'Stop listening', thinking: 'Hisaab assistant', speaking: 'Stop speaking', idle: 'Talk to Hisaab' };
const HINTS = { listening: 'Tap the orb when you finish', speaking: 'Tap the orb to stop', thinking: '', idle: '' };

/**
 * The drawing loop: eases the colours, swirl and loudness towards the current mood, and draws
 * with WebGL (or scales the CSS orb).
 */
function createLoop(layer) {
  const canvas = /** @type {HTMLCanvasElement} */ (layer.querySelector('.orb-canvas'));
  const fallback = /** @type {HTMLElement} */ (layer.querySelector('.orb-fallback'));
  let draw = null;
  let frame = 0;
  let targetLevel = 0;
  const state = { mood: 'idle' };
  const look = { level: 0, spin: MOODS.idle.spin, a: [...MOODS.idle.a], b: [...MOODS.idle.b], c: [...MOODS.idle.c] };

  const tick = (now) => {
    const target = MOODS[state.mood];
    look.level = lerp(look.level, targetLevel, 0.22);
    look.spin = lerp(look.spin, target.spin, 0.05);
    for (const key of ['a', 'b', 'c']) look[key] = look[key].map((value, i) => lerp(value, target[key][i], 0.06));
    if (draw) draw(now / 1000, look);
    else fallback.style.setProperty('--orb-scale', String(1 + look.level * 0.12));
    frame = requestAnimationFrame(tick);
  };
  return {
    state,
    start() {
      if (!draw && !layer.classList.contains('no-webgl')) {
        draw = prefersReducedMotion() ? null : createRenderer(canvas);
        if (!draw) layer.classList.add('no-webgl');
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(tick);
    },
    stop: () => cancelAnimationFrame(frame),
    setLevel(level) {
      targetLevel = Math.max(0, Math.min(1, level));
    },
  };
}

/** The words around the orb, and its mood. */
function createReadout(layer, button, loop) {
  const nodes = {
    status: layer.querySelector('.orb-status'),
    caption: layer.querySelector('.orb-caption'),
    reply: layer.querySelector('.orb-reply'),
    hint: layer.querySelector('.orb-hint'),
  };
  return {
    /** 'listening', 'thinking', 'speaking' or 'idle'. */
    setState(next) {
      const mood = MOODS[next] ? next : 'idle';
      loop.state.mood = mood;
      nodes.status.textContent = STATUS_KEYS[mood];
      nodes.hint.textContent = HINTS[mood];
      button.setAttribute('aria-label', BUTTON_LABELS[mood]);
      if (mood !== 'listening' && mood !== 'speaking') loop.setLevel(0);
    },
    /** How loud, 0 to 1: the voice while listening, the answer while speaking. */
    setLevel: (level) => loop.setLevel(level),
    caption(text) {
      nodes.caption.textContent = text;
    },
    reply(text) {
      nodes.reply.textContent = text;
    },
  };
}

/** The overlay with the orb. Only one exists; voice.js drives it. */
function createOrb() {
  const layer = document.getElementById('orb-layer');
  if (!layer) return null;
  const button = /** @type {HTMLButtonElement} */ (layer.querySelector('.orb-button'));
  const loop = createLoop(layer);
  let handlers = { onTap: () => {}, onClose: () => {} };
  let returnFocus = null;
  let closeTimer = 0;
  const onKey = (event) => {
    if (event.key === 'Escape') handlers.onClose();
  };
  const hide = () => {
    layer.hidden = true;
    layer.classList.remove('is-leaving');
    loop.stop();
    document.removeEventListener('keydown', onKey);
    loop.state.mood = 'idle';
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  };

  const api = {
    ...createReadout(layer, button, loop),
    get isOpen() {
      return !layer.hidden;
    },
    /** Shows the orb. `onTap` runs when the orb itself is tapped, `onClose` for Close or Escape. */
    open(next = {}) {
      clearTimeout(closeTimer);
      handlers = { onTap: next.onTap ?? (() => {}), onClose: next.onClose ?? (() => api.close()) };
      if (!layer.hidden) return;
      returnFocus = document.activeElement;
      layer.classList.remove('is-leaving');
      layer.hidden = false;
      loop.start();
      document.addEventListener('keydown', onKey);
      button.focus({ preventScroll: true });
      api.caption('');
      api.reply('');
    },
    /** Hides the orb, now or after `delayMs`. */
    close(delayMs = 0) {
      clearTimeout(closeTimer);
      if (layer.hidden) return;
      closeTimer = setTimeout(() => {
        layer.classList.add('is-leaving');
        setTimeout(hide, prefersReducedMotion() ? 0 : 330);
      }, delayMs);
    },
  };

  button.addEventListener('click', () => handlers.onTap());
  layer.querySelector('.orb-close').addEventListener('click', () => handlers.onClose());
  layer.querySelector('.orb-backdrop').addEventListener('click', () => handlers.onClose());
  return api;
}

let instance;
/** The page's orb (created on first use), or null on a page without the overlay. */
export function getOrb() {
  if (instance === undefined) instance = typeof document === 'undefined' ? null : createOrb();
  return instance;
}
