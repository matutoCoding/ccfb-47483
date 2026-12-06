// WebGL2 拍照渲染器：把 CPU 仿真得到的粉末场/残留物场与材质参数，
// 经多波段光照 + 滤光片 + 荧光着色管线渲染成“相机照片”。
// 输出的 ImageData 为顶向下、与 512×512 纹线真值网格严格对齐（readPixels 行反转）。

import type { Specimen, DevelopParams, LightingParams, PowderKind } from '../core/types';
import { POWDER_META, wavelengthToRgb, filterTransmission, excitationOverlap } from '../core/catalog';
import type { FingerprintField } from '../core/fingerprint';
import type { PowderResult } from '../core/powder';
import { clamp01 } from '../core/rng';

const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAG = `#version 300 es
precision highp float;
out vec4 outColor;

uniform vec2 uRes;
uniform sampler2D uField;   // r=粉末密度 g=底灰 b=残留物
uniform sampler2D uRidge;   // r=理想纹线强度
uniform vec3 uSpecBase;
uniform float uRoughness;
uniform float uTexture;
uniform float uSpecular;
uniform float uBgFluor;
uniform int uMatKind;       // 0玻璃 1塑料 2纸张 3金属
uniform int uPowderKind;    // 0黑 1磁 2荧光
uniform vec3 uPowderColor;
uniform vec3 uEmitColor;
uniform float uExcitation;
uniform float uBgExcitation;
uniform vec3 uLightColor;
uniform float uLightIntensity;
uniform vec3 uLightDir;
uniform float uFilterIllum;
uniform float uFilterEmit;
uniform float uFilterBgEmit;
uniform vec3 uFilterTint;
uniform float uAmbient;
uniform float uExposure;
uniform float uSeed;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21) + uSeed * 0.013);
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0; float a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; }
  return s;
}

void main() {
  vec2 fc = gl_FragCoord.xy;
  vec2 uv = fc / uRes;
  float texel = 1.0 / uRes.x;

  vec3 dyn = texture(uField, uv).rgb;
  float powder = dyn.r;
  float dust = dyn.g;
  float residue = dyn.b;
  float ridge = texture(uRidge, uv).r;

  // ---- 材质基底与微观纹理 ----
  vec3 mat = uSpecBase;
  float micro = 0.0;
  if (uMatKind == 0) {
    // 玻璃：极干净，少量擦痕/雾度
    micro = fbm(uv * 9.0 + uSeed) * 0.25;
    mat *= 0.95 + 0.10 * fbm(uv * 3.0 + uSeed * 2.0);
  } else if (uMatKind == 1) {
    // 塑料：细颗粒
    micro = fbm(uv * 55.0 + uSeed) * uTexture;
    mat *= 0.90 + 0.18 * fbm(uv * 22.0 + uSeed);
  } else if (uMatKind == 2) {
    // 纸张：纤维
    float fib = fbm(vec2(uv.x * 38.0, uv.y * 95.0) + uSeed);
    float fiber = vnoise(vec2(uv.x * 190.0, uv.y * 24.0) + uSeed);
    micro = (fib * 0.6 + fiber * 0.4) * uTexture;
    mat *= 0.84 + 0.24 * micro;
  } else {
    // 金属：方向性拉丝
    float brush = vnoise(vec2(uv.x * 3.0 + uSeed, uv.y * 230.0));
    float lines = sin(uv.y * 950.0 + fbm(uv * vec2(6.0, 42.0) + uSeed) * 8.0) * 0.5 + 0.5;
    micro = (brush * 0.55 + lines * 0.45) * uTexture;
    mat *= 0.84 + 0.26 * micro;
  }

  // ---- 粉末/底灰覆盖与反照率合成 ----
  vec3 powderAlb = uPowderColor;
  if (uPowderKind == 1) powderAlb = uPowderColor * (0.92 + 0.16 * micro);
  float dustA = clamp(dust * 0.65, 0.0, 1.0);
  float p = clamp(powder * 1.15, 0.0, 1.0);
  vec3 albedo = mix(mat, powderAlb, dustA);
  albedo = mix(albedo, powderAlb, p);

  // ---- 由粉末场（沿纹线）求表面法线 => 掠射光下的纹线 relief ----
  float hR = texture(uField, uv + vec2(texel, 0.0)).r;
  float hL = texture(uField, uv - vec2(texel, 0.0)).r;
  float hU = texture(uField, uv + vec2(0.0, texel)).r;
  float hD = texture(uField, uv - vec2(0.0, texel)).r;
  float bumpScale = 16.0;
  vec3 N = normalize(vec3(-(hR - hL) * bumpScale, -(hU - hD) * bumpScale, 1.0));

  vec3 V = vec3(0.0, 0.0, 1.0);
  float ndl = max(dot(N, uLightDir), 0.0);
  vec3 H = normalize(uLightDir + V);
  // 粉末覆盖处改用粉末粗糙度（磁粉偏金属光泽、黑粉/荧光粉粗糙）
  float powderRough = uPowderKind == 1 ? 0.42 : 0.85;
  float roughEff = mix(uRoughness, powderRough, clamp(p * 0.9 + dustA * 0.3, 0.0, 1.0));
  float shininess = mix(240.0, 12.0, clamp(roughEff, 0.0, 1.0));
  float spec = pow(max(dot(N, H), 0.0), shininess);

  // ---- 光照：环境 + 漫射（光源光谱色 × 光强 × 滤光片入射透过率）----
  vec3 src = uLightColor * uLightIntensity * uFilterIllum;
  vec3 col = albedo * uAmbient;
  col += albedo * src * ndl * 1.15;
  col += albedo * src * 0.045; // 极弱 wrap，避免死黑
  // 镜面反射（光滑客体强；粉末覆盖处被抑制）
  float specMask = uSpecular * (1.0 - p * 0.82 - dustA * 0.35);
  col += src * spec * specMask * 1.25;
  if (uPowderKind == 1) {
    col += src * spec * p * 0.28; // 磁粉金属微光泽
  }

  // ---- 荧光着色（自己写的光谱激发/发射模型）----
  if (uPowderKind == 2) {
    float fluor = p * uExcitation;
    col += uEmitColor * fluor * uFilterEmit * 1.7 * uLightIntensity;
  }
  // 客体背景自发荧光（纸张增白剂等，发射 ~450nm 蓝）
  vec3 bgEmit = vec3(0.55, 0.72, 1.0);
  col += bgEmit * uBgFluor * uBgExcitation * uFilterBgEmit * 1.5;

  // ---- 滤光片色罩 ----
  col *= uFilterTint;

  // ---- 曝光 / 色调映射 / gamma / 颗粒 / 暗角 ----
  col *= pow(2.0, uExposure);
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  float grain = hash21(fc + uSeed * 3.7) - 0.5;
  col += grain * 0.022;
  vec2 q = uv - 0.5;
  col *= 1.0 - 0.18 * dot(q, q) * 2.0;

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export interface RenderInput {
  field: FingerprintField;
  result: PowderResult;
  specimen: Specimen;
  develop: DevelopParams;
  lighting: LightingParams;
  seed: number;
}

export interface RenderOutput {
  /** 顶向下 RGBA ImageData，N×N，与纹线真值网格对齐 */
  imageData: ImageData;
  dataUrl: string;
  /** 捕获的灰度信号诊断（可选） */
}

const MAT_KIND: Record<Specimen['material'], number> = { glass: 0, plastic: 1, paper: 2, metal: 3 };
const POWDER_KIND: Record<PowderKind, number> = { black: 0, magnetic: 1, fluorescent: 2 };

export class PhotoRenderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private fieldTex: WebGLTexture;
  private ridgeTex: WebGLTexture;
  private scratch: HTMLCanvasElement;
  private scratchCtx: CanvasRenderingContext2D;
  private readBuf: Uint8Array;
  readonly N: number;

  constructor(canvas?: HTMLCanvasElement, N: number = 512) {
    this.N = N;
    this.canvas = canvas ?? document.createElement('canvas');
    this.canvas.width = N;
    this.canvas.height = N;
    const gl = this.canvas.getContext('webgl2', {
      antialias: false, alpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2，无法运行打光仿真');
    this.gl = gl;

    const vs = this.compile(gl.VERTEX_SHADER, VERT);
    const fs = this.compile(gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error('WebGL 程序链接失败: ' + gl.getProgramInfoLog(prog));
    }
    this.program = prog;
    gl.useProgram(prog);

    // 全屏三角形
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    for (const name of ['uRes', 'uField', 'uRidge', 'uSpecBase', 'uRoughness', 'uTexture', 'uSpecular', 'uBgFluor',
      'uMatKind', 'uPowderKind', 'uPowderColor', 'uEmitColor', 'uExcitation', 'uBgExcitation', 'uLightColor',
      'uLightIntensity', 'uLightDir', 'uFilterIllum', 'uFilterEmit', 'uFilterBgEmit', 'uFilterTint', 'uAmbient',
      'uExposure', 'uSeed']) {
      this.uniforms[name] = gl.getUniformLocation(prog, name);
    }

    this.fieldTex = this.makeTexture();
    this.ridgeTex = this.makeTexture();
    gl.uniform1i(this.uniforms.uField, 0);
    gl.uniform1i(this.uniforms.uRidge, 1);

    this.scratch = document.createElement('canvas');
    this.scratch.width = N;
    this.scratch.height = N;
    this.scratchCtx = this.scratch.getContext('2d', { willReadFrequently: true })!;
    this.readBuf = new Uint8Array(N * N * 4);
  }

  private makeTexture(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private compile(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error('Shader 编译失败: ' + gl.getShaderInfoLog(sh));
    }
    return sh;
  }

  /** 渲染一帧并捕获为顶向下 ImageData + JPEG dataURL */
  render(input: RenderInput): RenderOutput {
    const gl = this.gl;
    const { field, result, specimen, develop, lighting, seed } = input;
    const N = this.N;
    gl.viewport(0, 0, N, N);
    gl.useProgram(this.program);

    // 上传动态场（r 粉末 g 底灰 b 残留）
    const dyn = new Uint8Array(N * N * 4);
    for (let i = 0; i < N * N; i++) {
      const o = i * 4;
      dyn[o] = Math.round(clamp01(result.powder[i]) * 255);
      dyn[o + 1] = Math.round(clamp01(result.dust[i]) * 255);
      dyn[o + 2] = Math.round(clamp01(field.residue[i]) * 255);
      dyn[o + 3] = 255;
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, dyn);

    const ridgeData = new Uint8Array(N * N);
    for (let i = 0; i < N * N; i++) ridgeData[i] = Math.round(clamp01(field.ridge[i]) * 255);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.ridgeTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, N, N, 0, gl.RED, gl.UNSIGNED_BYTE, ridgeData);

    // ---- 光学参数 ----
    const meta = POWDER_META[develop.powder];
    const nm = lighting.wavelengthNm;
    const lightRgb = wavelengthToRgb(nm);
    const ang = (lighting.angleDeg * Math.PI) / 180;
    const az = (lighting.azimuthDeg * Math.PI) / 180;
    const L: [number, number, number] = [
      Math.sin(ang) * Math.cos(az),
      Math.sin(ang) * Math.sin(az),
      Math.cos(ang),
    ];
    const tIllum = lighting.filter === 'uvpass' && nm < 400
      ? filterTransmission('uvpass', nm)
      : filterTransmission(lighting.filter, nm);
    const emitNm = meta.fluorescence?.emissionNm ?? 525;
    const tEmit = filterTransmission(lighting.filter, emitNm);
    const tBgEmit = filterTransmission(lighting.filter, 450);
    const excitation = meta.fluorescence ? excitationOverlap(nm, meta.fluorescence.excitationPeaks) : 0;
    const bgExcitation = excitationOverlap(nm, [{ nm: 365, sigma: 26, weight: 1 }]);

    let lightColor = lightRgb;
    let ambient = lighting.mode === 'uv' ? 0.05 : 0.32;
    let filterTint: [number, number, number] = [1, 1, 1];
    if (lighting.filter === 'yellow') filterTint = [1.0, 0.98, 0.86];
    else if (lighting.filter === 'orange') filterTint = [1.0, 0.88, 0.62];
    else if (lighting.filter === 'red') filterTint = [1.0, 0.72, 0.60];
    else if (lighting.filter === 'uvpass') { filterTint = [0.92, 0.92, 1.05]; ambient = 0.02; }
    // 紫外通过滤镜下把紫外波段映射为伪彩色（紫外反射照相的可视化约定）
    if (lighting.filter === 'uvpass' && nm < 400) lightColor = [0.72, 0.70, 0.95];
    // 紫外模式且无紫外通过滤镜时，环境仍保持暗房
    if (lighting.mode === 'uv' && lighting.filter !== 'uvpass') ambient = 0.06;

    const u = this.uniforms;
    gl.uniform2f(u.uRes, N, N);
    gl.uniform3fv(u.uSpecBase, specimen.baseColor);
    gl.uniform1f(u.uRoughness, specimen.roughness);
    gl.uniform1f(u.uTexture, specimen.texture);
    gl.uniform1f(u.uSpecular, specimen.specular);
    gl.uniform1f(u.uBgFluor, specimen.backgroundFluorescence);
    gl.uniform1i(u.uMatKind, MAT_KIND[specimen.material]);
    gl.uniform1i(u.uPowderKind, POWDER_KIND[develop.powder]);
    gl.uniform3fv(u.uPowderColor, meta.albedo);
    gl.uniform3fv(u.uEmitColor, meta.fluorescence?.emissionColor ?? [0, 0, 0]);
    gl.uniform1f(u.uExcitation, excitation);
    gl.uniform1f(u.uBgExcitation, bgExcitation);
    gl.uniform3fv(u.uLightColor, lightColor);
    gl.uniform1f(u.uLightIntensity, lighting.intensity);
    gl.uniform3fv(u.uLightDir, L);
    gl.uniform1f(u.uFilterIllum, tIllum);
    gl.uniform1f(u.uFilterEmit, tEmit);
    gl.uniform1f(u.uFilterBgEmit, tBgEmit);
    gl.uniform3fv(u.uFilterTint, filterTint);
    gl.uniform1f(u.uAmbient, ambient);
    gl.uniform1f(u.uExposure, lighting.exposureEv);
    gl.uniform1f(u.uSeed, (seed % 10000) / 100);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.finish();

    // readPixels 行序自底向上 => 反转为顶向下，与纹线网格对齐
    gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, this.readBuf);
    const imageData = new ImageData(N, N);
    const rowBytes = N * 4;
    for (let y = 0; y < N; y++) {
      const src = (N - 1 - y) * rowBytes;
      imageData.data.set(this.readBuf.subarray(src, src + rowBytes), y * rowBytes);
    }
    this.scratchCtx.putImageData(imageData, 0, 0);
    const dataUrl = this.scratch.toDataURL('image/jpeg', 0.92);
    return { imageData, dataUrl };
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteProgram(this.program);
    gl.deleteTexture(this.fieldTex);
    gl.deleteTexture(this.ridgeTex);
    const ext = gl.getExtension('WEBGL_lose_context');
    ext?.loseContext();
  }
}
