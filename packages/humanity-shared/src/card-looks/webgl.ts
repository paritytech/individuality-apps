// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * A browser renderer for a stack of materials (`MaterialInstance[]`, as
 * `layers.ts` builds it), with the host's semantics, so the app's own card
 * and the gallery draw what the Pocket card draws:
 *
 * - a material is the Shaderlab format's text (`materials.ts`): `p_<name>`
 *   uniforms from its `// @control` lines, `sp_<name>` samplers, a
 *   `vec4 material(vec2 uv)` body with `uv` from the top-left;
 * - its arguments are positional, one per control in order, numbers as IEEE
 *   754 bit patterns, images as files of the worker's archive, which the caller
 *   hands over as data URLs (`MaterialRendererOptions.images`);
 * - each layer reads the one before it as `r_input`, through float targets;
 * - `r_base`, and the first layer's `r_input`, is the picture of the node's
 *   children, which the caller draws at the canvas's size (`BaseDrawing`);
 * - `sl_tilt` is `(gamma / 90, beta / 90)`, `sl_time` seconds, `sl_resolution`
 *   the pixels drawn, and `r_noise` the host's noise image for the card
 *   (BLAKE2b of a seed from the card's id, sampled nearest with repeat);
 * - the last layer is drawn over a cleared, transparent target with straight
 *   alpha, so a layer that takes the card away (Suspended's hole) shows what
 *   is behind the canvas, as on the phone.
 *
 * The host clips the card to its rounded corners; here the caller does (CSS
 * `border-radius`, or a clip when copying the canvas).
 *
 * Typed sampling is lowered the way Shaderlab's preparation does it:
 * `texture()` of `r_noise` or a `samplerFloat` parameter returns a float, of a
 * `samplerVec2` or `samplerVec3` one a vec2 or vec3.
 */
import type { MaterialInstance, Parameter } from "@parity/truapi";
import { Blake2256 } from "@polkadot-api/substrate-bindings";

import type { ControlType } from "@humanity/shared/card-looks/materials.ts";

/** A material's parameter, from one `// @control` line: its name, its type, and a number's limits where it has them. */
export interface Control {
  name: string;
  type: ControlType;
  min?: number;
  max?: number;
}

const SAMPLER_SWIZZLE: Partial<Record<Control["type"], string>> = {
  samplerFloat: ".r",
  samplerVec2: ".rg",
  samplerVec3: ".rgb",
};

/** The controls a material declares, in order: its arguments, one each. */
export function controlsOf(source: string): Control[] {
  return source
    .split("\n")
    .filter((line) => line.startsWith("// @control "))
    .map((line) => {
      const { name, type, min, max } = JSON.parse(line.slice("// @control ".length)) as Control;
      return { name, type, ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
    });
}

const isSampler = (type: Control["type"]) => type.startsWith("sampler");
const uniformOf = (control: Control) =>
  isSampler(control.type) ? `uniform highp sampler2D sp_${control.name};` : `uniform ${control.type} p_${control.name};`;

/** `texture(<sampler>, ...)` calls on a sampler that reads fewer than four channels, with the channels it reads. */
function lowerSampling(body: string, controls: readonly Control[]): string {
  const swizzles = new Map<string, string>([["r_noise", ".r"]]);
  for (const control of controls) {
    const swizzle = SAMPLER_SWIZZLE[control.type];
    if (swizzle !== undefined) swizzles.set(`sp_${control.name}`, swizzle);
  }
  const calls = [...body.matchAll(/\btexture\s*\(\s*(\w+)/g)].filter((call) => swizzles.has(call[1] ?? ""));
  let out = body;
  for (const call of calls.reverse()) {
    const start = call.index;
    const open = body.indexOf("(", start);
    let depth = 0;
    let close = open;
    for (; close < body.length; close++) {
      if (body[close] === "(") depth++;
      else if (body[close] === ")" && --depth === 0) break;
    }
    out = `${out.slice(0, start)}(${body.slice(start, close + 1)}${swizzles.get(call[1] ?? "")})${out.slice(close + 1)}`;
  }
  return out;
}

const VERTEX = `#version 300 es
in vec2 position;out vec2 uv;
uniform float _shaderlab_target_flip;
void main(){uv=vec2(position.x*.5+.5,.5-position.y*.5);gl_Position=vec4(position.x,position.y*_shaderlab_target_flip,0.,1.);}`;

/** A material's text as a GLSL ES 3.00 fragment shader, with the renderer inputs declared. */
export function fragmentOf(source: string): string {
  const controls = controlsOf(source);
  return [
    "#version 300 es",
    "precision highp float;precision highp sampler2D;in vec2 uv;out vec4 result;",
    "uniform float sl_time;uniform vec2 sl_tilt;uniform vec2 sl_resolution;",
    "uniform vec3 sl_orientation;uniform mat3 sl_rotation;",
    "uniform highp sampler2D r_base;uniform highp sampler2D r_input;uniform highp sampler2D r_noise;",
    ...controls.map(uniformOf),
    "#line 1",
    lowerSampling(source, controls),
    // uv from the top-left in every target: a flipped (intermediate) target draws back-facing.
    "void main(){vec2 uv=vec2(gl_FragCoord.x, gl_FrontFacing ? sl_resolution.y-gl_FragCoord.y : gl_FragCoord.y)/sl_resolution;result=material(uv);}",
  ].join("\n");
}

/** 32-bit FNV-1a of `text`'s UTF-8: the seed of a body's noise image (its `card_id` for a Pocket card). */
export function noiseSeedOf(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export const NOISE_SIZE = 1024;
const NOISE_CHUNKS = (NOISE_SIZE * NOISE_SIZE) / 32;
/** Every noise image made, by seed: a page makes each once, whoever asks. */
const noiseCache = new Map<number, Uint8Array>();
const noiseMaking = new Map<number, Promise<Uint8Array>>();

/** Writes chunks `from` up to `to` of `seed`'s noise into `image`. */
function noiseChunks(image: Uint8Array, seed: number, from: number, to: number): void {
  const input = new Uint8Array(8);
  const view = new DataView(input.buffer);
  view.setUint32(0, seed >>> 0, true);
  for (let chunk = from; chunk < to; chunk++) {
    view.setUint32(4, chunk, true);
    image.set(Blake2256(input), chunk * 32);
  }
}

/**
 * The host's noise image for `seed`: 1024 x 1024 bytes in row order, chunk `c`
 * the BLAKE2b-256 of the seed and then `c`, both little-endian u32.
 *
 * Made at once: 32768 hashes, a few hundred milliseconds on a phone. A page
 * should make it ahead with `noiseImageSoon`, after which this returns the
 * same image at no cost.
 */
export function noiseImage(seed: number): Uint8Array {
  const cached = noiseCache.get(seed);
  if (cached !== undefined) return cached;
  const image = new Uint8Array(NOISE_SIZE * NOISE_SIZE);
  noiseChunks(image, seed, 0, NOISE_CHUNKS);
  noiseCache.set(seed, image);
  return image;
}

/** Chunks of noise made between two pauses: about 2 ms on a laptop, under a frame on a phone. */
export const NOISE_SLICE = 1024;

/** Resolves when the page has a moment: when it is idle, or soon after if it never is. */
export function nextIdle(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 100 });
    else setTimeout(resolve, 0);
  });
}

/**
 * `noiseImage(seed)`, the same bytes, made `NOISE_SLICE` chunks at a time
 * with a pause (`wait`) between, so the page keeps its frames. Once made it
 * is cached for every renderer on the page, and `noiseImage` returns it.
 */
export function noiseImageSoon(seed: number, wait: () => Promise<void> = nextIdle): Promise<Uint8Array> {
  const cached = noiseCache.get(seed);
  if (cached !== undefined) return Promise.resolve(cached);
  let making = noiseMaking.get(seed);
  if (making === undefined) {
    making = (async () => {
      const image = new Uint8Array(NOISE_SIZE * NOISE_SIZE);
      for (let from = 0; from < NOISE_CHUNKS; from += NOISE_SLICE) {
        await wait();
        // Made at once by someone else while this one waited.
        const done = noiseCache.get(seed);
        if (done !== undefined) return done;
        noiseChunks(image, seed, from, Math.min(from + NOISE_SLICE, NOISE_CHUNKS));
      }
      noiseCache.set(seed, image);
      return image;
    })().finally(() => noiseMaking.delete(seed));
    noiseMaking.set(seed, making);
  }
  return making;
}

/** An image argument's file in the archive; null for a number, or the noise. */
function fileOf(arg: Parameter): string | null {
  switch (arg.tag) {
    case "Float":
    case "Vec2":
    case "Vec3":
    case "Vec4":
      return null;
    default:
      return arg.value.tag === "Source" && arg.value.value.tag === "Archive" ? arg.value.value.value : null;
  }
}

/** A number argument back from its bit pattern. */
function floatOf(value: number): number {
  return new Float32Array(new Uint32Array([value]).buffer)[0] ?? 0;
}

/** What one frame draws with. */
export interface Frame {
  /** `(gamma / 90, beta / 90)`; at rest, the resting pitch: `[0, 40 / 90]`. */
  tilt?: readonly [number, number];
  /** Seconds since the card came on screen. */
  time?: number;
}

interface Program {
  program: WebGLProgram;
  controls: Control[];
  uniforms: Map<string, WebGLUniformLocation | null>;
}

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}

/**
 * Draws the node's children as the host would, `width` x `height` pixels and
 * opaque. Called again whenever the canvas changes size.
 */
export type BaseDrawing = (width: number, height: number) => TexImageSource;

/** A stack whose programs are compiled and images loaded, ready to draw every frame. */
export interface PreparedStack {
  readonly layers: readonly { program: Program; args: readonly (number | number[] | WebGLTexture)[] }[];
  /** The children under it, or null where it draws none. */
  readonly base: BaseDrawing | null;
}

export interface MaterialRenderer {
  /**
   * Compiles the stack's materials and loads its images, to draw over `base`
   * where there is one. Rejects on a material it has no text for, one that
   * fails, or an image it was not given.
   */
  prepare(layers: readonly MaterialInstance[], base?: BaseDrawing): Promise<PreparedStack>;
  /** Draws `stack` into the canvas, at the canvas's size in pixels. */
  draw(stack: PreparedStack, frame?: Frame): void;
  /** Whether its context is lost: then nothing draws or prepares until the canvas hands a new one back. */
  lost(): boolean;
  /** Frees every texture and program it made. */
  dispose(): void;
}

export interface MaterialRendererOptions {
  /** Each material's text by its ID (`material-sources.ts`). */
  sources: Readonly<Record<string, string>>;
  /** Each image's PNG as a base64 data URL, by its file in the archive (`MASKS` in `layers.ts`). */
  images: Readonly<Record<string, string>>;
  /** The noise image's seed: the card's id through `noiseSeedOf`. */
  noiseSeed: number;
  /** Whether the canvas keeps its picture after the frame (for reading it back later). */
  preserveDrawingBuffer?: boolean;
}

/** Decodes a PNG's data URL into an image the GPU can take, with no premultiplication or colour conversion. */
async function decodePng(dataUrl: string): Promise<ImageBitmap> {
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (char) => char.charCodeAt(0));
  return createImageBitmap(new Blob([bytes], { type: "image/png" }), {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
}

/**
 * A renderer drawing into `canvas`; throws where there is no WebGL2. It makes
 * `noiseImage(options.noiseSeed)` if the page has not yet (`noiseImageSoon`).
 */
export function createMaterialRenderer(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  options: MaterialRendererOptions,
): MaterialRenderer {
  const context = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
  }) as WebGL2RenderingContext | null;
  if (context === null) throw new Error("no webgl2");
  const gl = context;
  // Float targets keep what one layer hands the next beyond 0..1, as the host's do.
  const floatTargets = gl.getExtension("EXT_color_buffer_float") !== null;

  const programs = new Map<string, Program>();
  const images = new Map<string, Promise<WebGLTexture>>();
  let targets: [Target, Target] | null = null;

  function compile(type: number, source: string): WebGLShader {
    const shader = gl.createShader(type);
    if (shader === null) throw new Error("no shader");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "compile failed");
    return shader;
  }

  function programOf(id: string): Program {
    const known = programs.get(id);
    if (known !== undefined) return known;
    const source = options.sources[id];
    if (source === undefined) throw new Error(`no text for material ${id}`);
    const program = gl.createProgram();
    const shaders = [compile(gl.VERTEX_SHADER, VERTEX), compile(gl.FRAGMENT_SHADER, fragmentOf(source))];
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.bindAttribLocation(program, 0, "position");
    gl.linkProgram(program);
    // A linked program keeps its code; the shaders are only taking up room.
    for (const shader of shaders) {
      gl.detachShader(program, shader);
      gl.deleteShader(shader);
    }
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(log ?? "link failed");
    }
    const made: Program = { program, controls: controlsOf(source), uniforms: new Map() };
    programs.set(id, made);
    return made;
  }

  const uniform = (program: Program, name: string) => {
    if (!program.uniforms.has(name)) program.uniforms.set(name, gl.getUniformLocation(program.program, name));
    return program.uniforms.get(name) ?? null;
  };

  function texture({ linear, repeat }: { linear: boolean; repeat: boolean }): WebGLTexture {
    const made = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, made);
    const filter = linear ? gl.LINEAR : gl.NEAREST;
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return made;
  }

  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  const noise = texture({ linear: false, repeat: true });
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, NOISE_SIZE, NOISE_SIZE, 0, gl.RED, gl.UNSIGNED_BYTE, noiseImage(options.noiseSeed));
  // The base of a stack with no children, and one per stack that has them, at the size it was last drawn.
  const noBase = texture({ linear: true, repeat: false });
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
  let drawnBase: { of: BaseDrawing; width: number; height: number; texture: WebGLTexture } | null = null;

  /** The picture of `stack`'s children at the canvas's size. The last one is kept, so a frame costs none. */
  function baseOf({ base }: PreparedStack, width: number, height: number): WebGLTexture {
    if (base === null) return noBase;
    if (drawnBase?.of === base && drawnBase.width === width && drawnBase.height === height) return drawnBase.texture;
    const made = drawnBase?.texture ?? texture({ linear: true, repeat: false });
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, base(width, height));
    drawnBase = { of: base, width, height, texture: made };
    return made;
  }

  const quad = gl.createVertexArray();
  gl.bindVertexArray(quad);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  function imageOf(file: string): Promise<WebGLTexture> {
    let loading = images.get(file);
    if (loading === undefined) {
      const dataUrl = options.images[file];
      if (dataUrl === undefined) return Promise.reject(new Error(`no image ${file}`));
      loading = decodePng(dataUrl).then((bitmap) => {
        const made = texture({ linear: true, repeat: false });
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
        bitmap.close();
        return made;
      });
      loading.catch(() => images.delete(file));
      images.set(file, loading);
    }
    return loading;
  }

  async function argumentOf(arg: Parameter): Promise<number | number[] | WebGLTexture> {
    switch (arg.tag) {
      case "Float":
        return floatOf(arg.value);
      case "Vec2":
      case "Vec3":
      case "Vec4":
        return arg.value.map(floatOf);
      default: {
        if (arg.value.tag === "Noise") return noise;
        const file = fileOf(arg);
        if (file === null) throw new Error(`images from ${arg.value.value.tag} are not drawn here`);
        return imageOf(file);
      }
    }
  }

  function targetsOf(width: number, height: number): [Target, Target] {
    if (targets !== null && targets[0].width === width && targets[0].height === height) return targets;
    for (const old of targets ?? []) {
      gl.deleteTexture(old.texture);
      gl.deleteFramebuffer(old.framebuffer);
    }
    const make = (): Target => {
      const made = texture({ linear: true, repeat: false });
      if (floatTargets) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, made, 0);
      return { texture: made, framebuffer, width, height };
    };
    targets = [make(), make()];
    return targets;
  }

  return {
    async prepare(layers, base) {
      const prepared = await Promise.all(
        layers.map(async (layer) => {
          const program = programOf(layer.material);
          if (program.controls.length !== layer.args.length) {
            throw new Error(`material ${layer.material} takes ${program.controls.length} arguments, given ${layer.args.length}`);
          }
          return { program, args: await Promise.all(layer.args.map(argumentOf)) };
        }),
      );
      return { layers: prepared, base: base ?? null };
    },

    lost() {
      return gl.isContextLost();
    },

    draw(stack, frame = {}) {
      const width = canvas.width;
      const height = canvas.height;
      const [a, b] = targetsOf(width, height);
      const base = baseOf(stack, width, height);
      let input = base;
      gl.bindVertexArray(quad);
      stack.layers.forEach(({ program, args }, index) => {
        const last = index === stack.layers.length - 1;
        const target = index % 2 === 0 ? a : b;
        gl.bindFramebuffer(gl.FRAMEBUFFER, last ? null : target.framebuffer);
        gl.viewport(0, 0, width, height);
        if (last) {
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.enable(gl.BLEND);
          // Straight alpha out of the shader, stored premultiplied for the page to composite.
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ZERO, gl.ONE, gl.ZERO);
        } else {
          gl.disable(gl.BLEND);
        }
        gl.useProgram(program.program);
        const at = (name: string) => uniform(program, name);
        gl.uniform1f(at("_shaderlab_target_flip"), last ? 1 : -1);
        gl.uniform1f(at("sl_time"), frame.time ?? 0);
        gl.uniform2f(at("sl_tilt"), frame.tilt?.[0] ?? 0, frame.tilt?.[1] ?? 40 / 90);
        gl.uniform2f(at("sl_resolution"), width, height);
        gl.uniform3f(at("sl_orientation"), 0, 0, 0);
        gl.uniformMatrix3fv(at("sl_rotation"), false, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
        let unit = 0;
        const bind = (name: string, value: WebGLTexture) => {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, value);
          gl.uniform1i(at(name), unit++);
        };
        bind("r_input", input);
        bind("r_base", base);
        bind("r_noise", noise);
        program.controls.forEach((control, i) => {
          const value = args[i];
          if (value === undefined) return;
          if (isSampler(control.type)) {
            bind(`sp_${control.name}`, value as WebGLTexture);
            return;
          }
          const name = `p_${control.name}`;
          if (typeof value === "number") gl.uniform1f(at(name), value);
          else if (Array.isArray(value) && value.length === 2) gl.uniform2fv(at(name), value);
          else if (Array.isArray(value) && value.length === 3) gl.uniform3fv(at(name), value);
          else if (Array.isArray(value)) gl.uniform4fv(at(name), value);
        });
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        if (!last) input = target.texture;
      });
      gl.disable(gl.BLEND);
    },

    dispose() {
      for (const { program } of programs.values()) gl.deleteProgram(program);
      programs.clear();
      for (const loading of images.values()) void loading.then((made) => gl.deleteTexture(made)).catch(() => undefined);
      images.clear();
      for (const old of targets ?? []) {
        gl.deleteTexture(old.texture);
        gl.deleteFramebuffer(old.framebuffer);
      }
      targets = null;
      gl.deleteTexture(noise);
      gl.deleteTexture(noBase);
      if (drawnBase !== null) gl.deleteTexture(drawnBase.texture);
      drawnBase = null;
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(quad);
    },
  };
}
