// WebGL2 实时渲染器：自定义片元着色器实现
//  - 客体程序化反照率纹理采样（玻璃/塑料/纸/金属不同质感）
//  - 粉末附着场（sig/bg/powder/speckle 打包纹理）+ 纹线微 relief 法线
//  - 波长->光源色、入射角/方位角几何、斜光 relief 阴影、同轴均匀光
//  - 荧光激发-发射叠加、滤光片 RGB 通道透过、颗粒/暗角/色调映射
// 与 src/core/optics.ts 的 CPU 参考模型保持同一套参数语义。
import { GRID } from '../core/types';
import type { DevelopResult, LightParams, PowderDef, Substrate } from '../core/types';
import { buildSubstrateTexture } from '../core/substrate';
import { filterVector, wavelengthToRGB } from '../core/optics';

const VERT = `#version 300 es
precision highp float;
void main() {
  // 全屏幕三角形（3 顶点覆盖）
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;

uniform sampler2D uSub;
uniform sampler2D uFields;
uniform vec2 uRes;
uniform float uTexel;
uniform vec3 uLightColor;
uniform vec3 uL;
uniform float uReliefCoef;
uniform float uAmbient;
uniform vec3 uFilter;
uniform float uIntensity;
uniform vec3 uPowderColor;
uniform float uFluoro;
uniform vec3 uEmitColor;
uniform float uExc;
uniform float uQuantum;
uniform float uSeed;
uniform float uRoughness;
uniform float uReflectivity;
uniform float uMode; // 0 oblique, 1 coaxial, 2 uv

out vec4 outColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 fc = gl_FragCoord.xy;
  vec2 uv = vec2(fc.x / uRes.x, fc.y / uRes.y);

  vec3 sub = texture(uSub, uv).rgb;
  vec4 f = texture(uFields, uv);
  float sig = f.r * 1.6;   // 解包纹线粉末密度
  float bg  = f.g * 1.4;
  float cov = f.b;         // 总粉末覆盖
  float speck = f.a;

  // 纹线粉末微 relief 法线（对 sig 场差分）
  float hL = texture(uFields, uv - vec2(uTexel, 0.0)).r * 1.6;
  float hR = texture(uFields, uv + vec2(uTexel, 0.0)).r * 1.6;
  float hU = texture(uFields, uv - vec2(0.0, uTexel)).r * 1.6;
  float hD = texture(uFields, uv + vec2(0.0, uTexel)).r * 1.6;
  vec3 N = normalize(vec3(-(hR - hL) * 2.4, -(hD - hU) * 2.4, 1.0));
  float ndlPow = clamp(dot(N, uL), 0.0, 1.0);

  float Lz = max(uL.z, 0.0);
  float subShade = uAmbient + (1.0 - uAmbient) * Lz;
  vec3 col = sub * uLightColor * subShade;

  // Blinn-Phong 基底镜面（玻璃/金属反光；同轴近轴时出现镜面带）
  vec3 H = normalize(uL + vec3(0.0, 0.0, 1.0));
  float shin = 6.0 + (1.0 - uRoughness) * 220.0;
  float spec = pow(clamp(H.z, 0.0, 1.0), shin) * uReflectivity * 0.85;
  col += uLightColor * spec;

  // 粉末层覆盖（含颗粒抖动）
  float grain = 0.92 + speck * 0.16;
  float cCov = clamp(cov * grain, 0.0, 1.0);
  float sn = clamp(sig / 1.15, 0.0, 1.0);
  float bn = clamp(bg / 0.55, 0.0, 1.0);
  float powShade = uAmbient + (1.0 - uAmbient) * ndlPow;
  vec3 powLit = uPowderColor * uLightColor * powShade;
  col = mix(col, powLit, cCov);

  // 荧光发射（激发匹配 × 量子效率），随后统一过滤光片
  if (uFluoro > 0.5 && uExc > 0.001) {
    float emitAmt = (sn * 1.05 + bn * 0.22) * uExc * uQuantum * uIntensity * 1.35;
    col += uEmitColor * emitAmt;
  }

  // 相机端滤光片（三波段通道透过率）
  col *= uFilter;
  col *= uIntensity;

  // 确定性传感器颗粒
  float g = (hash21(fc + uSeed) - 0.5) * 0.03 * (0.7 + (uMode > 1.5 ? 0.9 : 0.25));
  col += g;

  // 暗角
  vec2 ctr = vec2(0.5, 0.5 + 6.0 / 512.0);
  float vr = length((uv - ctr) * vec2(512.0 / 268.0, 512.0 / 278.0));
  float vig = 1.0 - 0.16 * clamp((vr - 0.72) / 0.5, 0.0, 1.0);
  col *= vig;

  // 色调映射 + gamma
  col = col / (1.0 + col * 0.32);
  col = pow(clamp(col, 0.0, 1.0), vec3(0.96));
  outColor = vec4(col, 1.0);
}`;

export class FpGLRenderer {
  readonly gl!: WebGL2RenderingContext;
  private program!: WebGLProgram;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private subTex!: WebGLTexture;
  private fieldTex!: WebGLTexture;
  private canvas: HTMLCanvasElement;
  ok = false;
  error: string | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      preserveDrawingBuffer: true,
      alpha: false,
    }) as WebGL2RenderingContext | null;
    if (!gl) {
      this.error = '当前浏览器/设备不支持 WebGL2';
      return;
    }
    this.gl = gl;
    try {
      this.program = this.createProgram(VERT, FRAG);
    } catch (e) {
      this.error = `着色器编译失败: ${(e as Error).message}`;
      return;
    }
    const names = [
      'uSub', 'uFields', 'uRes', 'uTexel', 'uLightColor', 'uL', 'uReliefCoef', 'uAmbient',
      'uFilter', 'uIntensity', 'uPowderColor', 'uFluoro', 'uEmitColor', 'uExc', 'uQuantum',
      'uSeed', 'uRoughness', 'uReflectivity', 'uMode',
    ];
    for (const n of names) this.loc[n] = gl.getUniformLocation(this.program, n);

    this.subTex = this.makeTexture();
    this.fieldTex = this.makeTexture();
    gl.useProgram(this.program);
    gl.uniform1i(this.loc.uSub, 0);
    gl.uniform1i(this.loc.uFields, 1);
    gl.viewport(0, 0, canvas.width, canvas.height);
    this.ok = true;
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

  private createShader(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) ?? 'shader error');
    }
    return sh;
  }

  private createProgram(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const p = gl.createProgram()!;
    gl.attachShader(p, this.createShader(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, this.createShader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(p) ?? 'link error');
    }
    return p;
  }

  /** 上传客体纹理与粉末场（显现结果变化时调用） */
  uploadScene(dev: DevelopResult, sub: Substrate): void {
    if (!this.ok) return;
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);

    const st = buildSubstrateTexture(sub);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.subTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, GRID, GRID, 0, gl.RGBA, gl.UNSIGNED_BYTE, st.rgba);

    const packed = new Uint8Array(GRID * GRID * 4);
    for (let i = 0; i < GRID * GRID; i++) {
      packed[i * 4] = Math.round(Math.min(1, dev.sig[i] / 1.6) * 255);
      packed[i * 4 + 1] = Math.round(Math.min(1, dev.bg[i] / 1.4) * 255);
      packed[i * 4 + 2] = Math.round(Math.min(1, dev.powder[i]) * 255);
      packed[i * 4 + 3] = Math.round(dev.speckle[i] * 255);
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, GRID, GRID, 0, gl.RGBA, gl.UNSIGNED_BYTE, packed);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  /** 按当前打光参数渲染一帧 */
  render(
    light: LightParams,
    powder: PowderDef,
    filterCutoff: number,
    filterWidth: number,
    seed: number,
    sub: Substrate,
  ): void {
    if (!this.ok) return;
    const gl = this.gl;
    const canvas = this.canvas;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(this.program);

    const lc = wavelengthToRGB(light.wavelength);
    const theta = (light.angle * Math.PI) / 180;
    const az = (light.azimuth * Math.PI) / 180;
    const L: [number, number, number] = [
      Math.sin(theta) * Math.cos(az),
      Math.sin(theta) * Math.sin(az),
      Math.max(0, Math.cos(theta)),
    ];
    const fv = filterVector(light.filterId, filterCutoff, filterWidth);
    const excRatio = (light.wavelength - powder.excPeak) / powder.excWidth;
    const exc = powder.fluorescent ? Math.exp(-excRatio * excRatio) : 0;
    const modeCode = light.mode === 'oblique' ? 0 : light.mode === 'coaxial' ? 1 : 2;
    const reliefCoef = light.mode === 'oblique' ? 1 : light.mode === 'coaxial' ? 0.15 : 0;
    const ambient = light.mode === 'oblique' ? 0.16 : light.mode === 'coaxial' ? 0.34 : 0.05;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.subTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);

    gl.uniform2f(this.loc.uRes, canvas.width, canvas.height);
    gl.uniform1f(this.loc.uTexel, 1 / GRID);
    gl.uniform3f(this.loc.uLightColor, lc[0], lc[1], lc[2]);
    gl.uniform3f(this.loc.uL, L[0], L[1], L[2]);
    gl.uniform1f(this.loc.uReliefCoef, reliefCoef);
    gl.uniform1f(this.loc.uAmbient, ambient);
    gl.uniform3f(this.loc.uFilter, fv[0], fv[1], fv[2]);
    gl.uniform1f(this.loc.uIntensity, light.intensity);
    gl.uniform3f(this.loc.uPowderColor, powder.bodyColor[0], powder.bodyColor[1], powder.bodyColor[2]);
    gl.uniform1f(this.loc.uFluoro, powder.fluorescent ? 1 : 0);
    gl.uniform3f(this.loc.uEmitColor, powder.emitColor[0], powder.emitColor[1], powder.emitColor[2]);
    gl.uniform1f(this.loc.uExc, exc);
    gl.uniform1f(this.loc.uQuantum, powder.quantum);
    gl.uniform1f(this.loc.uSeed, (seed % 10000) / 100);
    gl.uniform1f(this.loc.uRoughness, sub.roughness);
    gl.uniform1f(this.loc.uReflectivity, sub.reflectivity);
    gl.uniform1f(this.loc.uMode, modeCode);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  captureJpeg(): string {
    return this.canvas.toDataURL('image/jpeg', 0.9);
  }

  dispose(): void {
    if (!this.ok) return;
    const gl = this.gl;
    gl.deleteTexture(this.subTex);
    gl.deleteTexture(this.fieldTex);
    gl.deleteProgram(this.program);
    const ext = gl.getExtension('WEBGL_lose_context');
    ext?.loseContext();
  }
}
