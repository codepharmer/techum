/**
 * Draws every building and street with WebGL. Panning and zooming only change two numbers, and a
 * slider only re-uploads one byte per home, so even a borough-sized map stays at full frame rate.
 */
import type { MapGeometry } from './mapData';

type Rgba = [number, number, number, number];
const hex = (h: string, a = 1): Rgba => {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, a];
};

const LAND = hex('#efebe2');
// Status order: none, near, fit, neutral. Stay mode keeps homes quieter so hotel pins stand out.
const HOME_FILL = { home: ['#e2ddd2', '#f3d08a', '#cf800f', '#e2ddd2'], stay: ['#e2ddd2', '#f7e3b8', '#e8b96c', '#e2ddd2'] };
const HOME_LINE = { home: ['#d2ccbe', '#e0b765', '#ae6905', '#d2ccbe'], stay: ['#d2ccbe', '#ead09a', '#d29d45', '#d2ccbe'] };
const ROAD_COLORS = [hex('#fffdf8'), hex('#ddd7ca'), hex('#a39e91')];
const ROAD_WIDTHS = [10, 13, 4];
const TEX_WIDTH = 2048;

const HOME_VS = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec2 a_pos;
layout(location = 1) in uint a_home;
uniform vec2 u_center;
uniform vec2 u_scale;
uniform highp usampler2D u_status;
uniform vec4 u_colors[4];
out vec4 v_color;
void main() {
  int id = int(a_home);
  uint s = texelFetch(u_status, ivec2(id & 2047, id >> 11), 0).r;
  v_color = u_colors[min(int(s), 3)];
  gl_Position = vec4((a_pos - u_center) * u_scale, 0.0, 1.0);
}`;

const ROAD_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 a_seg;
layout(location = 2) in float a_kind;
uniform vec2 u_center;
uniform vec2 u_scale;
uniform vec2 u_px;
uniform float u_zoom;
uniform vec3 u_widths;
uniform vec4 u_colors[3];
out vec4 v_color;
void main() {
  int k = int(a_kind + 0.5);
  float world = k == 0 ? u_widths.x : (k == 1 ? u_widths.y : u_widths.z);
  float hw = 0.5 * max(world * u_zoom, k == 2 ? 1.2 : 0.9);
  vec2 a = (a_seg.xy - u_center) * u_scale;
  vec2 b = (a_seg.zw - u_center) * u_scale;
  vec2 d = (b - a) / u_px;
  float len = length(d);
  vec2 dir = len > 1e-6 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  vec2 off = (n * a_corner.y + dir * (a_corner.x * 2.0 - 1.0)) * hw;
  gl_Position = vec4(mix(a, b, a_corner.x) + off * u_px, 0.0, 1.0);
  v_color = u_colors[k];
}`;

// Zoomed out, buildings shrink below a pixel; matching homes are drawn as dots of fixed screen size
// so the areas that fit stay visible over a whole borough.
const POINT_VS = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec2 a_pos;
uniform vec2 u_center;
uniform vec2 u_scale;
uniform highp usampler2D u_status;
uniform vec4 u_color;
uniform uint u_only;
uniform float u_size;
out vec4 v_color;
void main() {
  int id = gl_VertexID;
  uint s = texelFetch(u_status, ivec2(id & 2047, id >> 11), 0).r;
  v_color = u_color;
  bool show = s == u_only;
  gl_PointSize = show ? u_size : 0.0;
  gl_Position = show ? vec4((a_pos - u_center) * u_scale, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const POINT_FS = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 o;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  if (dot(d, d) > 0.25) discard;
  o = v_color;
}`;
/** Below this zoom (pixels per metre) matching homes also get dots. */
const POINT_ZOOM = 0.35;

const FS = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 o;
void main() { o = v_color; }`;

export type GlView = { cx: number; cy: number; z: number };

export class MapGl {
  private gl: WebGL2RenderingContext;
  private homeProgram!: WebGLProgram;
  private roadProgram!: WebGLProgram;
  private pointProgram!: WebGLProgram;
  private pointVao!: WebGLVertexArrayObject;
  private homeVao!: WebGLVertexArrayObject;
  private edgeVao!: WebGLVertexArrayObject;
  private roadVao!: WebGLVertexArrayObject;
  private statusTex!: WebGLTexture;
  private segBuffer!: WebGLBuffer;
  private edgeSetup: (() => void) | null = null;
  private kindBuffer!: WebGLBuffer;
  private statusData: Uint8Array;
  private uniforms = new Map<string, WebGLUniformLocation | null>();
  private buffers: WebGLBuffer[] = [];
  private lost = false;

  constructor(private canvas: HTMLCanvasElement, private geo: MapGeometry) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('This browser cannot draw the map (WebGL 2 is off). Try an up-to-date browser.');
    this.gl = gl;
    this.statusData = new Uint8Array(TEX_WIDTH * Math.max(1, Math.ceil(geo.homeCount / TEX_WIDTH))).fill(3);
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.init();
  }

  private onLost = (e: Event) => { e.preventDefault(); this.lost = true; };
  private onRestored = () => { this.lost = false; this.uniforms.clear(); this.buffers = []; this.init(); this.onRestore?.(); };
  onRestore?: () => void;

  private compile(vs: string, fs: string) {
    const { gl } = this;
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'Shader error');
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'Link error');
    return program;
  }

  private u(program: WebGLProgram, name: string) {
    const key = (program === this.homeProgram ? 'h:' : program === this.pointProgram ? 'p:' : 'r:') + name;
    if (!this.uniforms.has(key)) this.uniforms.set(key, this.gl.getUniformLocation(program, name));
    return this.uniforms.get(key)!;
  }

  private buffer(target: number, data: ArrayBufferView) {
    const { gl } = this;
    const b = gl.createBuffer()!;
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    this.buffers.push(b);
    return b;
  }

  private init() {
    const { gl, geo } = this;
    this.homeProgram = this.compile(HOME_VS, FS);
    this.roadProgram = this.compile(ROAD_VS, FS);
    this.pointProgram = this.compile(POINT_VS, POINT_FS);

    const positions = this.buffer(gl.ARRAY_BUFFER, geo.positions);
    const owners = this.buffer(gl.ARRAY_BUFFER, geo.vertexHome);
    const homeAttribs = () => {
      gl.bindBuffer(gl.ARRAY_BUFFER, positions);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, owners);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 0, 0);
    };
    this.homeVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.homeVao);
    homeAttribs();
    this.buffer(gl.ELEMENT_ARRAY_BUFFER, geo.triangles);
    // Outlines upload on first use: they only show zoomed in, and skipping them speeds startup.
    this.edgeSetup = () => {
      this.edgeVao = gl.createVertexArray()!;
      gl.bindVertexArray(this.edgeVao);
      homeAttribs();
      this.buffer(gl.ELEMENT_ARRAY_BUFFER, geo.edges);
      this.edgeSetup = null;
    };

    this.pointVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.pointVao);
    this.buffer(gl.ARRAY_BUFFER, geo.centre);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.roadVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.roadVao);
    this.buffer(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]));
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.segBuffer = this.buffer(gl.ARRAY_BUFFER, geo.segments);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    this.kindBuffer = this.buffer(gl.ARRAY_BUFFER, geo.segKinds);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);

    this.statusTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.statusTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, TEX_WIDTH, this.statusData.length / TEX_WIDTH, 0,
      gl.RED_INTEGER, gl.UNSIGNED_BYTE, this.statusData);
  }

  /** Prepare lazily created GPU data ahead of need. */
  warm() {
    if (!this.lost) this.edgeSetup?.();
    if (!this.lost) this.gl.bindVertexArray(null);
  }

  /** One byte per home: 0 misses two or more, 1 misses one, 2 fits, 3 neutral. */
  setStatus(status: Uint8Array) {
    this.statusData.set(status.subarray(0, this.geo.homeCount));
    if (this.lost) return;
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.statusTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEX_WIDTH, this.statusData.length / TEX_WIDTH,
      gl.RED_INTEGER, gl.UNSIGNED_BYTE, this.statusData);
  }

  draw(view: GlView, size: { w: number; h: number }, options: { stay: boolean; dim: boolean }) {
    if (this.lost || !size.w || !size.h) return;
    const { gl, canvas, geo } = this;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(size.w * dpr), height = Math.round(size.h * dpr);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    gl.viewport(0, 0, width, height);
    gl.clearColor(LAND[0], LAND[1], LAND[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const scale: [number, number] = [(2 * view.z) / size.w, (-2 * view.z) / size.h];

    // Only tiles in view (plus one around them) are drawn; each row of tiles is one contiguous range.
    const t = geo.tiles;
    const halfW = size.w / 2 / view.z, halfH = size.h / 2 / view.z;
    const clampC = (c: number) => Math.min(t.cols - 1, Math.max(0, c)), clampR = (r: number) => Math.min(t.rows - 1, Math.max(0, r));
    const c0 = clampC(Math.floor((view.cx - halfW - t.minX) / t.size) - 1), c1 = clampC(Math.floor((view.cx + halfW - t.minX) / t.size) + 1);
    const r0 = clampR(Math.floor((view.cy - halfH - t.minY) / t.size) - 1), r1 = clampR(Math.floor((view.cy + halfH - t.minY) / t.size) + 1);
    const tiles = t.cols * t.rows;
    const ranges = (starts: Uint32Array, base: number, each: (first: number, count: number) => void) => {
      for (let r = r0; r <= r1; r++) {
        const a = starts[base + r * t.cols + c0], b = starts[base + r * t.cols + c1 + 1];
        if (b > a) each(a, b - a);
      }
    };

    gl.useProgram(this.roadProgram);
    gl.uniform2f(this.u(this.roadProgram, 'u_center'), view.cx, view.cy);
    gl.uniform2f(this.u(this.roadProgram, 'u_scale'), scale[0], scale[1]);
    gl.uniform2f(this.u(this.roadProgram, 'u_px'), 2 / size.w, 2 / size.h);
    gl.uniform1f(this.u(this.roadProgram, 'u_zoom'), view.z);
    gl.uniform3f(this.u(this.roadProgram, 'u_widths'), ROAD_WIDTHS[0], ROAD_WIDTHS[1], ROAD_WIDTHS[2]);
    gl.uniform4fv(this.u(this.roadProgram, 'u_colors'), ROAD_COLORS.flat());
    gl.bindVertexArray(this.roadVao);
    for (let kind = 0; kind < 3; kind++) {
      ranges(t.seg, kind * tiles, (first, count) => {
        // WebGL 2 has no base instance, so point the per-instance attributes at the range.
        gl.bindBuffer(gl.ARRAY_BUFFER, this.segBuffer);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, first * 16);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.kindBuffer);
        gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, first * 4);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      });
    }

    // Dimming blends homes toward the background, like the old 60% opacity, so pins and routes stand out.
    const alpha = options.dim ? 0.6 : 1;
    const premultiply = (colors: string[]) => colors.flatMap((c) => hex(c).map((v, i) => (i < 3 ? v * alpha : alpha)));
    gl.useProgram(this.homeProgram);
    gl.uniform2f(this.u(this.homeProgram, 'u_center'), view.cx, view.cy);
    gl.uniform2f(this.u(this.homeProgram, 'u_scale'), scale[0], scale[1]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.statusTex);
    gl.uniform1i(this.u(this.homeProgram, 'u_status'), 0);
    const mode = options.stay ? 'stay' : 'home';
    gl.uniform4fv(this.u(this.homeProgram, 'u_colors'), premultiply(HOME_FILL[mode]));
    gl.bindVertexArray(this.homeVao);
    ranges(t.tri, 0, (first, count) => gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, first * 4));
    if (view.z >= 0.7) {
      gl.uniform4fv(this.u(this.homeProgram, 'u_colors'), premultiply(HOME_LINE[mode]));
      this.edgeSetup?.();
      gl.bindVertexArray(this.edgeVao);
      ranges(t.edge, 0, (first, count) => gl.drawElements(gl.LINES, count, gl.UNSIGNED_INT, first * 4));
    }
    if (view.z < POINT_ZOOM) {
      gl.useProgram(this.pointProgram);
      gl.uniform2f(this.u(this.pointProgram, 'u_center'), view.cx, view.cy);
      gl.uniform2f(this.u(this.pointProgram, 'u_scale'), scale[0], scale[1]);
      gl.uniform1i(this.u(this.pointProgram, 'u_status'), 0);
      gl.bindVertexArray(this.pointVao);
      // Near misses first, fits on top.
      for (const [status, size] of [[1, 2.5], [2, 3.5]] as const) {
        const rgba = hex(HOME_FILL[mode][status]);
        gl.uniform4f(this.u(this.pointProgram, 'u_color'), rgba[0] * alpha, rgba[1] * alpha, rgba[2] * alpha, alpha);
        gl.uniform1ui(this.u(this.pointProgram, 'u_only'), status);
        gl.uniform1f(this.u(this.pointProgram, 'u_size'), size * dpr);
        gl.drawArrays(gl.POINTS, 0, geo.homeCount);
      }
    }
    gl.bindVertexArray(null);
  }

  /** Frees GPU memory now rather than when the page is garbage collected. */
  dispose() {
    const { gl } = this;
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    if (this.lost) return;
    this.buffers.forEach((b) => gl.deleteBuffer(b));
    [this.homeVao, this.edgeVao, this.roadVao, this.pointVao].forEach((v) => v && gl.deleteVertexArray(v));
    gl.deleteProgram(this.pointProgram);
    gl.deleteTexture(this.statusTex);
    gl.deleteProgram(this.homeProgram);
    gl.deleteProgram(this.roadProgram);
    this.buffers = [];
  }
}
