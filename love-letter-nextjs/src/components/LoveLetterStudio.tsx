"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ALL_114,
  CORE_52,
  ENH_PRESETS,
  LEN,
  WORD_FS,
  WORD_GAP,
  WORD_LH,
  type BrushMode,
  type ToneMode,
} from "@/lib/phrases";

type PresetKey = keyof typeof ENH_PRESETS;
type SpotKey = "eye" | "lips" | "hair";

interface GlyphItem {
  lang: string;
  text: string;
  w: number;
  ax: number;
  ay: number;
  aw: number;
  ah: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  drawW: number;
  drawH: number;
  hero: boolean;
}

interface WordCell {
  idx: number;
  glyphId: number;
  lang: string;
  text: string;
  x: number;
  cx: number;
  ry: number;
  w: number;
  hero: boolean;
  phase: number;
}

interface AtlasData {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  glyphs: GlyphItem[];
  heroInkW: number;
}

interface LatticeData {
  rows: { y: number; words: WordCell[] }[];
  words: WordCell[];
  count: number;
  heroIdx: number;
  heroInkW: number;
  nbrL: Int32Array;
  nbrR: Int32Array;
  nbrU: Int32Array;
  nbrD: Int32Array;
  staticBuf: Float32Array;
}

interface GlPrograms {
  bg: WebGLProgram;
  word: WebGLProgram;
  bgVao: WebGLVertexArrayObject;
  mainVao: WebGLVertexArrayObject;
  actVao: WebGLVertexArrayObject;
  staticVbo: WebGLBuffer;
  dynVbo: WebGLBuffer;
  actStaticVbo: WebGLBuffer;
  actDynVbo: WebGLBuffer;
  atlasTex: WebGLTexture;
  grayTex: WebGLTexture;
  colorTex: WebGLTexture;
}

const CAPTIONS: [number, number, string][] = [
  [1.6, 3.9, "every word, a different language…"],
  [4.0, 5.8, "…till the letter became you."],
  [15.2, 17.6, "send this to the one\nyou’d write it"],
];

const STOPS: {
  key: SpotKey;
  tIn: number;
  tAt: number;
  tOut: number;
  lang: string;
  rgb: [number, number, number];
}[] = [
  { key: "eye", tIn: 5.8, tAt: 7.0, tOut: 8.5, lang: "Hindi", rgb: [255, 118, 152] },
  { key: "lips", tIn: 8.5, tAt: 9.7, tOut: 11.2, lang: "French", rgb: [255, 110, 82] },
  { key: "hair", tIn: 11.2, tAt: 12.4, tOut: 13.9, lang: "Korean", rgb: [218, 184, 255] },
];

const BG_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
uniform vec2 uViewSize;
uniform vec2 uWorldSize;
uniform vec2 uCamPos;
uniform float uScale;
out vec2 vPhotoUv;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
  vec2 px = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5) * uViewSize;
  vec2 world = uCamPos + (px - uViewSize * 0.5) / uScale;
  vPhotoUv = world / uWorldSize;
}`;

const BG_FRAG = `#version 300 es
precision highp float;
in vec2 vPhotoUv;
uniform sampler2D uGrayTex;
uniform float uUnderlayAlpha;
out vec4 outColor;
void main() {
  vec3 bg = vec3(0.008, 0.004, 0.016);
  if (vPhotoUv.x < 0.0 || vPhotoUv.x > 1.0 || vPhotoUv.y < 0.0 || vPhotoUv.y > 1.0) {
    outColor = vec4(bg, 1.0);
    return;
  }
  vec3 g = texture(uGrayTex, vPhotoUv).rgb;
  float alpha = clamp(uUnderlayAlpha, 0.0, 0.45);
  outColor = vec4(mix(bg, g, alpha), 1.0);
}`;

const WORD_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aHomeSize;
layout(location = 2) in vec4 aUvRect;
layout(location = 3) in vec4 aPastel;
layout(location = 4) in vec4 aDyn;
layout(location = 5) in vec4 aColor;
uniform vec2 uViewSize;
uniform vec2 uWorldSize;
uniform vec2 uCamPos;
uniform float uScale;
uniform float uPal;
uniform float uHeroInkW;
uniform int uPassMode;
out vec2 vUv;
out vec2 vPhotoUv;
out vec3 vPastel;
out vec3 vTint;
out float vHeat;
out float vIsHero;
out float vHeroU;
out float vLocalY;
void main() {
  vUv = vec2(0.0); vPhotoUv = vec2(0.0); vPastel = vec3(0.0); vTint = vec3(0.0);
  vHeat = 0.0; vIsHero = 0.0; vHeroU = 0.0; vLocalY = 0.0;
  float heat = aColor.w;
  float scDelta = aDyn.z;
  float isHero = aPastel.w;
  bool isAwake = (heat > 0.015 || abs(scDelta) > 0.012 || abs(aDyn.x) > 0.25 || abs(aDyn.y) > 0.25);
  if (uPassMode == 0 && uPal < 0.98 && isAwake) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (uPassMode == 1 && !(heat > 0.24 || (isHero > 0.5 && uPal > 0.08))) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float expand = (uPassMode == 1) ? 1.12 : 1.0;
  vec2 worldLocal = aCorner * aHomeSize.zw;
  vec2 scaled = worldLocal * (1.0 + scDelta) * expand;
  float c = cos(aDyn.w);
  float s = sin(aDyn.w);
  vec2 rotated = vec2(scaled.x * c - scaled.y * s, scaled.x * s + scaled.y * c);
  vec2 worldPos = aHomeSize.xy + aDyn.xy + rotated;
  vec2 px = uViewSize * 0.5 + (worldPos - uCamPos) * uScale;
  gl_Position = vec4(px.x / uViewSize.x * 2.0 - 1.0, 1.0 - px.y / uViewSize.y * 2.0, 0.0, 1.0);
  vUv = mix(aUvRect.xy, aUvRect.zw, aCorner + 0.5);
  vPhotoUv = (aHomeSize.xy + worldLocal) / uWorldSize;
  vPastel = aPastel.rgb;
  vTint = aColor.rgb;
  vHeat = heat;
  vIsHero = isHero;
  vHeroU = (worldLocal.x / max(1.0, uHeroInkW)) + 0.5;
  vLocalY = aCorner.y;
}`;

const WORD_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vPhotoUv;
in vec3 vPastel;
in vec3 vTint;
in float vHeat;
in float vIsHero;
in float vHeroU;
in float vLocalY;
uniform sampler2D uAtlasTex;
uniform sampler2D uGrayTex;
uniform sampler2D uColorTex;
uniform float uScale;
uniform float uPal;
uniform float uHeroFade;
uniform float uHeroReveal;
uniform float uHeroCaret;
uniform float uBloomOn;
uniform int uPassMode;
out vec4 outColor;
void main() {
  if (vIsHero > 0.5 && uPal > 0.05 && uHeroReveal < 0.999 && vHeroU > uHeroReveal) {
    if (uPassMode != 1 && uHeroCaret > 0.5 && vHeroU < uHeroReveal + 0.03 && abs(vLocalY) < 0.25) {
      outColor = vec4(1.0, 0.894, 0.604, uPal);
      return;
    }
    discard;
  }
  vec2 cuv = clamp(vPhotoUv, vec2(0.0), vec2(1.0));
  vec3 monoCol = texture(uGrayTex, cuv).rgb;
  vec3 richCol = texture(uColorTex, cuv).rgb;
  float cMix = smoothstep(0.02, 0.88, vHeat);
  vec3 photoCol = mix(monoCol, mix(richCol, vTint, 0.28) * (1.0 + vHeat * 0.24), cMix);
  vec3 heroRgb = (vIsHero > 0.5)
    ? mix(vec3(1.0, 0.894, 0.604), vec3(1.0, 0.525, 0.784), smoothstep(0.56, 0.70, vHeroU))
    : vPastel;
  vec3 finalCol = mix(photoCol, heroRgb, uPal);
  if (uPassMode == 1) {
    float lod = mix(1.4, 2.3, clamp(uScale * 0.22, 0.0, 1.0));
    float a = textureLod(uAtlasTex, vUv, lod).a * ((vIsHero > 0.5 && uPal > 0.08) ? uPal * 0.58 : max(0.0, vHeat - 0.22) * 0.44 * uBloomOn * (1.0 - uPal));
    if (a < 0.008) discard;
    outColor = vec4(finalCol, a);
    return;
  }
  float aRaw = texture(uAtlasTex, vUv).a;
  float aa = max(fwidth(aRaw) * 0.55, 0.025);
  float alpha = mix(clamp(aRaw * 1.18, 0.0, 1.0), smoothstep(0.30 - aa, 0.56 + aa, aRaw), clamp((uScale - 1.35) / 1.35, 0.0, 0.90));
  alpha *= mix(1.0, (vIsHero > 0.5) ? 1.0 : uHeroFade, uPal);
  if (alpha < 0.01) discard;
  outColor = vec4(finalCol, alpha);
}`;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, u: number) => a + (b - a) * u;

function spring1D(x: number, v: number, target: number, omega: number, dt: number): [number, number] {
  const e = Math.exp(-omega * dt);
  const dx = x - target;
  const temp = (v + omega * dx) * dt;
  return [target + (dx + temp) * e, (v - omega * temp) * e];
}

function toneTint(tone: ToneMode): [number, number, number] {
  if (tone === "ivory") return [1.0, 0.915, 0.8];
  if (tone === "silver") return [0.91, 0.955, 1.0];
  return [1.0, 1.0, 1.0];
}

function bindStaticAttribs(gl: WebGL2RenderingContext, staticBuf: WebGLBuffer) {
  gl.bindBuffer(gl.ARRAY_BUFFER, staticBuf);
  for (let l = 1; l <= 3; l++) {
    gl.enableVertexAttribArray(l);
    gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 48, (l - 1) * 16);
    gl.vertexAttribDivisor(l, 1);
  }
}

function bindDynamicAttribs(gl: WebGL2RenderingContext, dynBuf: WebGLBuffer) {
  gl.bindBuffer(gl.ARRAY_BUFFER, dynBuf);
  for (let l = 4; l <= 5; l++) {
    gl.enableVertexAttribArray(l);
    gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 32, (l - 4) * 16);
    gl.vertexAttribDivisor(l, 1);
  }
}

function buildAtlas(phrases: [string, string][]): AtlasData {
  const fs = 34;
  const pad = 16;
  const slotH = Math.ceil(fs * 1.48) + pad * 2;
  const atlasW = 2048;
  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = `600 ${fs}px Inter, system-ui, sans-serif`;

  let cx = 2;
  let cy = 2;
  const items = phrases.map(([lang, text], idx) => {
    const mw = Math.max(8, Math.ceil(measure.measureText(text).width));
    const sw = Math.min(atlasW - 4, mw + pad * 2);
    if (cx + sw + 2 > atlasW) {
      cx = 2;
      cy += slotH + 2;
    }
    const item = { lang, text, mw, sw, ax: cx, ay: cy, hero: idx === 0 };
    cx += sw + 2;
    return item;
  });

  let atlasH = 512;
  while (atlasH < cy + slotH + 4 && atlasH < 4096) atlasH <<= 1;

  const canvas = document.createElement("canvas");
  canvas.width = atlasW;
  canvas.height = atlasH;
  const ctx = canvas.getContext("2d")!;
  ctx.font = `600 ${fs}px Inter, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#fff";

  const sc = WORD_FS / fs;
  const glyphs: GlyphItem[] = items.map((it) => {
    ctx.fillText(it.text, it.ax + it.sw * 0.5, it.ay + slotH * 0.5);
    return {
      lang: it.lang,
      text: it.text,
      w: it.mw * sc,
      ax: it.ax,
      ay: it.ay,
      aw: it.sw,
      ah: slotH,
      u0: it.ax / atlasW,
      v0: it.ay / atlasH,
      u1: (it.ax + it.sw) / atlasW,
      v1: (it.ay + slotH) / atlasH,
      drawW: it.sw * sc,
      drawH: slotH * sc,
      hero: it.hero,
    };
  });

  return { canvas, width: atlasW, height: atlasH, glyphs, heroInkW: glyphs[0]?.w || 50 };
}

function buildLattice(WW: number, WH: number, atlas: AtlasData): LatticeData {
  const rows: { y: number; words: WordCell[] }[] = [];
  const words: WordCell[] = [];
  const pastels = [
    [255, 223, 142],
    [247, 161, 216],
    [201, 166, 255],
    [255, 241, 196],
  ];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  for (let y = WORD_LH * 0.5; y < WH + WORD_LH; y += WORD_LH) {
    const isHero = Math.abs(y - WH * 0.5) < WORD_LH * 0.5;
    const ry = isHero ? WH * 0.5 : y;
    const rowWords: WordCell[] = [];
    let x = isHero ? WW * 0.5 - atlas.heroInkW * 0.5 : -rnd() * 48;
    let first = true;
    while (x < WW + 12) {
      const gid = isHero && first ? 0 : Math.floor(rnd() * atlas.glyphs.length);
      first = false;
      const g = atlas.glyphs[gid];
      rowWords.push({
        idx: 0,
        glyphId: gid,
        lang: g.lang,
        text: g.text,
        x,
        cx: x + g.w * 0.5,
        ry,
        w: g.w,
        hero: isHero && gid === 0,
        phase: rnd() * 6.28,
      });
      x += g.w + WORD_GAP;
    }
    for (const wd of rowWords) {
      wd.idx = words.length;
      words.push(wd);
    }
    rows.push({ y: ry, words: rowWords });
  }

  const n = words.length;
  const nbrL = new Int32Array(n).fill(-1);
  const nbrR = new Int32Array(n).fill(-1);
  const nbrU = new Int32Array(n).fill(-1);
  const nbrD = new Int32Array(n).fill(-1);

  for (let ri = 0; ri < rows.length; ri++) {
    const arr = rows[ri].words;
    for (let i = 0; i < arr.length; i++) {
      const id = arr[i].idx;
      if (i > 0) nbrL[id] = arr[i - 1].idx;
      if (i < arr.length - 1) nbrR[id] = arr[i + 1].idx;
      if (ri > 0) nbrU[id] = rows[ri - 1].words[Math.min(i, rows[ri - 1].words.length - 1)].idx;
      if (ri < rows.length - 1) nbrD[id] = rows[ri + 1].words[Math.min(i, rows[ri + 1].words.length - 1)].idx;
    }
  }

  const staticBuf = new Float32Array(n * 12);
  let heroIdx = 0;
  for (let i = 0; i < n; i++) {
    const wd = words[i];
    const g = atlas.glyphs[wd.glyphId];
    const pal = pastels[i % pastels.length];
    if (wd.hero) heroIdx = i;
    const o = i * 12;
    staticBuf[o] = wd.cx;
    staticBuf[o + 1] = wd.ry;
    staticBuf[o + 2] = g.drawW;
    staticBuf[o + 3] = g.drawH;
    staticBuf[o + 4] = g.u0;
    staticBuf[o + 5] = g.v0;
    staticBuf[o + 6] = g.u1;
    staticBuf[o + 7] = g.v1;
    staticBuf[o + 8] = pal[0] / 255;
    staticBuf[o + 9] = pal[1] / 255;
    staticBuf[o + 10] = pal[2] / 255;
    staticBuf[o + 11] = wd.hero ? 1 : 0;
  }

  return { rows, words, count: n, heroIdx, heroInkW: atlas.heroInkW, nbrL, nbrR, nbrU, nbrD, staticBuf };
}

export default function LoveLetterStudio() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const exportRef = useRef<HTMLCanvasElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const sourceRef = useRef<HTMLCanvasElement | HTMLImageElement | null>(null);
  const rawCropRef = useRef<{ width: number; height: number; bytes: Uint8Array; vigCx: number; vigCy: number } | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);

  const [useFullSet, setUseFullSet] = useState(true);
  const [preset, setPreset] = useState<PresetKey>("auto");
  const [brushMode, setBrushMode] = useState<BrushMode>("ripple");
  const [tone, setTone] = useState<ToneMode>("bw");
  const [enh, setEnh] = useState({ ...ENH_PRESETS.auto });
  const [cropZoom, setCropZoom] = useState(1);
  const [ratio, setRatio] = useState("fit");
  const [playing, setPlaying] = useState(true);
  const [timeSec, setTimeSec] = useState(0);
  const [captionsOn, setCaptionsOn] = useState(true);
  const [labelsOn, setLabelsOn] = useState(true);
  const [bloomOn, setBloomOn] = useState(true);
  const [autoTour, setAutoTour] = useState(true);
  const [closingLine, setClosingLine] = useState("send this to the one\nyou’d write it");
  const [mode, setMode] = useState<"" | "face" | "mark">("");
  const [markStep, setMarkStep] = useState(0);
  const [panelOpen, setPanelOpen] = useState(true);
  const [activeLang, setActiveLang] = useState("");
  const [statusMsg, setStatusMsg] = useState("Hover to ripple · Click for wave · Scroll to zoom");
  const [metaText, setMetaText] = useState("Booting…");
  const [enhMeta, setEnhMeta] = useState("Worker HD");
  const [musicName, setMusicName] = useState("");
  const [recording, setRecording] = useState(false);

  const normPointsRef = useRef<Record<SpotKey, [number, number]>>({
    eye: [0.46, 0.34],
    lips: [0.52, 0.45],
    hair: [0.35, 0.24],
  });
  const focusRef = useRef<[number, number]>([0.5, 0.34]);

  const simRef = useRef({
    CW: 1280,
    CH: 720,
    WW: 1400,
    WH: 900,
    atlas: null as AtlasData | null,
    lattice: null as LatticeData | null,
    gl: null as WebGL2RenderingContext | null,
    glProgs: null as GlPrograms | null,
    dynBuf: new Float32Array(0),
    actStatic: new Float32Array(0),
    actDyn: new Float32Array(0),
    activeCount: 0,
    ox: new Float32Array(0),
    oy: new Float32Array(0),
    vx: new Float32Array(0),
    vy: new Float32Array(0),
    sc: new Float32Array(0),
    rot: new Float32Array(0),
    heat: new Float32Array(0),
    awake: new Uint8Array(0),
    awakeList: [] as number[],
    hover: { inside: false, x: 700, y: 450, tx: 700, ty: 450, k: 0, lang: "" },
    zoom: { cur: 1, target: 1, logZ: 0, vLogZ: 0 },
    cam: { x: 700, vx: 0, y: 450, vy: 0 },
    drag: { on: false, px: 0, py: 0 },
    time: 0,
    lastTs: 0,
    fps: 60,
    reqId: 0,
    lastDynUpload: 0,
  });

  const dispatchEnhance = useCallback(() => {
    const raw = rawCropRef.current;
    if (!raw || !workerRef.current) return;
    const id = ++simRef.current.reqId;
    const tint = toneTint(tone);
    const copy = new Uint8Array(raw.bytes);
    workerRef.current.onmessage = (ev: MessageEvent) => {
      if (ev.data?.id !== id || ev.data?.error) return;
      const gB = new Uint8Array(ev.data.grayBuffer);
      const cB = new Uint8Array(ev.data.colorBuffer);
      const gl = simRef.current.gl;
      const gp = simRef.current.glProgs;
      if (gl && gp) {
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, gp.grayTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ev.data.width, ev.data.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, gB);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, gp.colorTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ev.data.width, ev.data.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, cB);
        gl.activeTexture(gl.TEXTURE0);
      }
      setEnhMeta("Worker HD");
    };
    workerRef.current.postMessage(
      { id, width: raw.width, height: raw.height, srcBuffer: copy.buffer, enh, tint, vigCx: raw.vigCx, vigCy: raw.vigCy },
      [copy.buffer]
    );
  }, [enh, tone]);

  const captureCrop = useCallback(() => {
    const src = sourceRef.current;
    const { WW, WH } = simRef.current;
    if (!src) return;
    const iw = "naturalWidth" in src && src.naturalWidth ? src.naturalWidth : src.width;
    const ih = "naturalHeight" in src && src.naturalHeight ? src.naturalHeight : src.height;
    if (!iw || !ih) return;
    const s = Math.max(WW / iw, WH / ih) * cropZoom;
    const cl = (v: number, m: number) => Math.max(m, Math.min(0, v));
    const cx = cl(WW * 0.5 - focusRef.current[0] * iw * s, WW - iw * s);
    const cy = cl(WH * 0.4 - focusRef.current[1] * ih * s, WH - ih * s);
    const scale = Math.min(1, Math.sqrt(520000 / (WW * WH)));
    const EW = Math.max(220, Math.round(WW * scale));
    const EH = Math.max(220, Math.round(WH * scale));
    const work = document.createElement("canvas");
    work.width = EW;
    work.height = EH;
    const wCtx = work.getContext("2d", { willReadFrequently: true })!;
    wCtx.drawImage(src, cx * scale, cy * scale, iw * s * scale, ih * s * scale);
    try {
      const imgD = wCtx.getImageData(0, 0, EW, EH);
      const np = normPointsRef.current.eye;
      rawCropRef.current = {
        width: EW,
        height: EH,
        bytes: new Uint8Array(imgD.data.buffer),
        vigCx: clamp((cx + np[0] * iw * s) / WW, 0.25, 0.75),
        vigCy: clamp((cy + (np[1] + 0.06) * ih * s) / WH, 0.2, 0.65),
      };
      dispatchEnhance();
    } catch {
      setEnhMeta("Canvas locked");
    }
  }, [cropZoom, dispatchEnhance]);

  const rebuildLattice = useCallback(
    (phrases: [string, string][]) => {
      const s = simRef.current;
      const atlas = buildAtlas(phrases);
      const lattice = buildLattice(s.WW, s.WH, atlas);
      s.atlas = atlas;
      s.lattice = lattice;

      const n = lattice.count;
      s.dynBuf = new Float32Array(n * 8);
      s.actStatic = new Float32Array(n * 12);
      s.actDyn = new Float32Array(n * 8);
      s.ox = new Float32Array(n);
      s.oy = new Float32Array(n);
      s.vx = new Float32Array(n);
      s.vy = new Float32Array(n);
      s.sc = new Float32Array(n);
      s.rot = new Float32Array(n);
      s.heat = new Float32Array(n);
      s.awake = new Uint8Array(n);
      s.awakeList = [];

      const gl = s.gl;
      const gp = s.glProgs;
      if (gl && gp) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, gp.atlasTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

        gl.bindVertexArray(gp.mainVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, gp.staticVbo);
        gl.bufferData(gl.ARRAY_BUFFER, lattice.staticBuf, gl.STATIC_DRAW);
        bindStaticAttribs(gl, gp.staticVbo);

        gl.bindBuffer(gl.ARRAY_BUFFER, gp.dynVbo);
        gl.bufferData(gl.ARRAY_BUFFER, s.dynBuf, gl.DYNAMIC_DRAW);
        bindDynamicAttribs(gl, gp.dynVbo);

        gl.bindBuffer(gl.ARRAY_BUFFER, gp.actStaticVbo);
        gl.bufferData(gl.ARRAY_BUFFER, s.actStatic.byteLength, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, gp.actDynVbo);
        gl.bufferData(gl.ARRAY_BUFFER, s.actDyn.byteLength, gl.DYNAMIC_DRAW);
        gl.bindVertexArray(null);
      }
      captureCrop();
    },
    [captureCrop]
  );

  useEffect(() => {
    const ph = document.createElement("canvas");
    ph.width = 1000;
    ph.height = 1200;
    const x = ph.getContext("2d")!;
    x.fillStyle = "#160e16";
    x.fillRect(0, 0, 1000, 1200);
    const g = x.createRadialGradient(420, 440, 40, 500, 620, 540);
    g.addColorStop(0, "#fff");
    g.addColorStop(0.55, "#e06d9f");
    g.addColorStop(1, "#6c1f48");
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(500, 990);
    x.bezierCurveTo(60, 650, 210, 190, 500, 450);
    x.bezierCurveTo(790, 190, 940, 650, 500, 990);
    x.fill();
    sourceRef.current = ph;

    try {
      workerRef.current = new Worker("/enhancer.worker.js");
    } catch {
      workerRef.current = null;
    }

    const canvas = canvasRef.current!;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: true,
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
    });

    if (gl) {
      const link = (vs: string, fs: string) => {
        const p = gl.createProgram()!;
        const s1 = gl.createShader(gl.VERTEX_SHADER)!;
        gl.shaderSource(s1, vs);
        gl.compileShader(s1);
        gl.attachShader(p, s1);
        const s2 = gl.createShader(gl.FRAGMENT_SHADER)!;
        gl.shaderSource(s2, fs);
        gl.compileShader(s2);
        gl.attachShader(p, s2);
        gl.linkProgram(p);
        return p;
      };
      const bg = link(BG_VERT, BG_FRAG);
      const word = link(WORD_VERT, WORD_FRAG);
      const mkTex = (wrap: number) => {
        const t = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        return t;
      };
      const quad = new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5]);
      const bgVao = gl.createVertexArray()!;
      gl.bindVertexArray(bgVao);
      const bgVbo = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, bgVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      const qVbo = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, qVbo);
      gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

      const staticVbo = gl.createBuffer()!;
      const dynVbo = gl.createBuffer()!;
      const actStaticVbo = gl.createBuffer()!;
      const actDynVbo = gl.createBuffer()!;

      const mainVao = gl.createVertexArray()!;
      gl.bindVertexArray(mainVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, qVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      bindStaticAttribs(gl, staticVbo);
      bindDynamicAttribs(gl, dynVbo);

      const actVao = gl.createVertexArray()!;
      gl.bindVertexArray(actVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, qVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      bindStaticAttribs(gl, actStaticVbo);
      bindDynamicAttribs(gl, actDynVbo);
      gl.bindVertexArray(null);

      const atlasTex = mkTex(gl.CLAMP_TO_EDGE);
      const grayTex = mkTex(gl.CLAMP_TO_EDGE);
      const colorTex = mkTex(gl.CLAMP_TO_EDGE);
      const dummy = new Uint8Array([10, 8, 16, 255]);
      gl.bindTexture(gl.TEXTURE_2D, grayTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, dummy);
      gl.bindTexture(gl.TEXTURE_2D, colorTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, dummy);

      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      simRef.current.gl = gl;
      simRef.current.glProgs = {
        bg,
        word,
        bgVao,
        mainVao,
        actVao,
        staticVbo,
        dynVbo,
        actStaticVbo,
        actDynVbo,
        atlasTex,
        grayTex,
        colorTex,
      };
    }

    rebuildLattice(useFullSet ? ALL_114 : CORE_52);
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [rebuildLattice, useFullSet]);

  useEffect(() => {
    dispatchEnhance();
  }, [dispatchEnhance]);

  useEffect(() => {
    let raf = 0;
    let uiTick = 0;

    const loop = (now: number) => {
      const s = simRef.current;
      const dt = s.lastTs ? clamp((now - s.lastTs) / 1000, 0.001, 0.036) : 0.016;
      s.lastTs = now;
      s.fps = mix(s.fps, 1 / dt, 0.08);

      const stage = stageRef.current;
      const canvas = canvasRef.current;
      const overlay = overlayRef.current;
      if (stage && canvas && overlay) {
        const ratios: Record<string, [number, number]> = {
          "9:16": [1080, 1920],
          "16:9": [1920, 1080],
          "4:5": [1080, 1350],
          "1:1": [1080, 1080],
        };
        const presetRatio = ratios[ratio];
        const sw = Math.max(240, stage.clientWidth);
        const sh = Math.max(240, stage.clientHeight);
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const CW = presetRatio ? presetRatio[0] : Math.round(sw * dpr);
        const CH = presetRatio ? presetRatio[1] : Math.round(sh * dpr);
        s.CW = CW;
        s.CH = CH;

        if (canvas.width !== CW || canvas.height !== CH) {
          canvas.width = overlay.width = CW;
          canvas.height = overlay.height = CH;
        }

        const WW = 1400;
        const WH = Math.round(WW / clamp(CW / CH, 0.42, 2.4));
        if (!s.lattice || Math.abs(WH - s.WH) > 28) {
          s.WW = WW;
          s.WH = WH;
          rebuildLattice(useFullSet ? ALL_114 : CORE_52);
        }

        if (playing && !mode && autoTour) s.time = (s.time + dt) % LEN;
        const tEval = mode ? 4.6 : s.time;
        const tz = mode ? 1 : s.zoom.target;

        [s.zoom.logZ, s.zoom.vLogZ] = spring1D(s.zoom.logZ, s.zoom.vLogZ, Math.log(tz), 10, dt);
        const curZ = Math.exp(s.zoom.logZ);
        [s.cam.x, s.cam.vx] = spring1D(s.cam.x, s.cam.vx, s.WW * 0.5, 8, dt);
        [s.cam.y, s.cam.vy] = spring1D(s.cam.y, s.cam.vy, s.WH * 0.5, 8, dt);
        [s.hover.x] = spring1D(s.hover.x, 0, s.hover.tx, 14, dt);
        [s.hover.y] = spring1D(s.hover.y, 0, s.hover.ty, 14, dt);
        s.hover.k += ((s.hover.inside && !mode ? 1 : 0) - s.hover.k) * Math.min(1, dt * 10);

        const lat = s.lattice!;
        let dirtyDyn = false;

        if (s.hover.k > 0.05) {
          const rIdx = clamp(Math.round((s.hover.y - WORD_LH * 0.5) / WORD_LH), 0, lat.rows.length - 1);
          const row = lat.rows[rIdx]?.words || [];
          for (let i = 0; i < row.length; i += 2) {
            const wd = row[i];
            if (Math.hypot(wd.cx - s.hover.x, wd.ry - s.hover.y) < 110) {
              const id = wd.idx;
              if (!s.awake[id] && s.awakeList.length < 950) {
                s.awake[id] = 1;
                s.awakeList.push(id);
              }
              s.heat[id] = Math.min(1, s.heat[id] + dt * 5);
              if (brushMode === "attract") {
                s.ox[id] += (s.hover.x - wd.cx) * 0.02;
                s.oy[id] += (s.hover.y - wd.ry) * 0.02;
              } else if (brushMode === "swirl") {
                s.rot[id] += 0.04;
              } else {
                s.oy[id] -= Math.sin(now * 0.01 + wd.phase) * 0.6;
              }
              dirtyDyn = true;
            }
          }
        }

        let write = 0;
        for (let k = 0; k < s.awakeList.length; k++) {
          const i = s.awakeList[k];
          s.vx[i] = (s.vx[i] - 32 * s.ox[i] * dt) * 0.88;
          s.vy[i] = (s.vy[i] - 32 * s.oy[i] * dt) * 0.88;
          s.ox[i] += s.vx[i] * dt;
          s.oy[i] += s.vy[i] * dt;
          s.rot[i] *= 0.9;
          s.heat[i] *= Math.exp(-2.4 * dt);
          const o = i * 8;
          if (Math.abs(s.ox[i]) + Math.abs(s.oy[i]) + s.heat[i] * 12 < 0.12) {
            s.ox[i] = s.oy[i] = s.heat[i] = s.awake[i] = 0;
            s.dynBuf[o + 7] = 0;
          } else {
            s.awakeList[write++] = i;
            s.dynBuf[o] = s.ox[i];
            s.dynBuf[o + 1] = s.oy[i];
            s.dynBuf[o + 3] = s.rot[i];
            s.dynBuf[o + 4] = 1;
            s.dynBuf[o + 5] = 0.62;
            s.dynBuf[o + 6] = 0.82;
            s.dynBuf[o + 7] = s.heat[i];
          }
          dirtyDyn = true;
        }
        s.awakeList.length = write;

        const pal = mode ? 0 : clamp01((s.zoom.logZ / Math.log(5.2) - 0.54) / 0.3);
        const camS = (CW / s.WW) * curZ;

        if (s.gl && s.glProgs) {
          const gl = s.gl;
          const gp = s.glProgs;
          gl.viewport(0, 0, CW, CH);
          gl.clearColor(0.008, 0.004, 0.016, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);

          gl.disable(gl.BLEND);
          gl.useProgram(gp.bg);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, gp.grayTex);
          gl.uniform1i(gl.getUniformLocation(gp.bg, "uGrayTex"), 0);
          gl.uniform2f(gl.getUniformLocation(gp.bg, "uViewSize"), CW, CH);
          gl.uniform2f(gl.getUniformLocation(gp.bg, "uWorldSize"), s.WW, s.WH);
          gl.uniform2f(gl.getUniformLocation(gp.bg, "uCamPos"), s.cam.x, s.cam.y);
          gl.uniform1f(gl.getUniformLocation(gp.bg, "uScale"), camS);
          gl.uniform1f(gl.getUniformLocation(gp.bg, "uUnderlayAlpha"), (mode === "face" ? 0.45 : 0.22) * (1 - pal));
          gl.bindVertexArray(gp.bgVao);
          gl.drawArrays(gl.TRIANGLES, 0, 6);

          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.useProgram(gp.word);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, gp.atlasTex);
          gl.uniform1i(gl.getUniformLocation(gp.word, "uAtlasTex"), 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, gp.grayTex);
          gl.uniform1i(gl.getUniformLocation(gp.word, "uGrayTex"), 1);
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, gp.colorTex);
          gl.uniform1i(gl.getUniformLocation(gp.word, "uColorTex"), 2);
          gl.uniform2f(gl.getUniformLocation(gp.word, "uViewSize"), CW, CH);
          gl.uniform2f(gl.getUniformLocation(gp.word, "uWorldSize"), s.WW, s.WH);
          gl.uniform2f(gl.getUniformLocation(gp.word, "uCamPos"), s.cam.x, s.cam.y);
          gl.uniform1f(gl.getUniformLocation(gp.word, "uScale"), camS);
          gl.uniform1f(gl.getUniformLocation(gp.word, "uPal"), pal);
          gl.uniform1f(gl.getUniformLocation(gp.word, "uHeroInkW"), lat.heroInkW);
          gl.uniform1f(gl.getUniformLocation(gp.word, "uHeroFade"), 1);
          gl.uniform1f(gl.getUniformLocation(gp.word, "uHeroReveal"), tEval < 1.6 ? clamp01(tEval / 1.32) : 1);
          gl.uniform1f(gl.getUniformLocation(gp.word, "uHeroCaret"), tEval < 1.6 && tEval % 0.5 < 0.28 ? 1 : 0);
          gl.uniform1f(gl.getUniformLocation(gp.word, "uBloomOn"), bloomOn ? 1 : 0);

          gl.bindBuffer(gl.ARRAY_BUFFER, gp.dynVbo);
          if (dirtyDyn || now - s.lastDynUpload > 250) {
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, s.dynBuf);
            s.lastDynUpload = now;
          }
          gl.uniform1i(gl.getUniformLocation(gp.word, "uPassMode"), 0);
          gl.bindVertexArray(gp.mainVao);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, lat.count);
          gl.bindVertexArray(null);
        }

        const oCtx = overlay.getContext("2d")!;
        oCtx.clearRect(0, 0, CW, CH);
        const cap = captionsOn && !mode ? CAPTIONS.find((a) => tEval >= a[0] && tEval < a[1]) : null;
        if (cap) {
          oCtx.save();
          oCtx.font = "italic 500 32px Georgia, serif";
          oCtx.fillStyle = "#fff";
          oCtx.textAlign = "center";
          (cap[2] === CAPTIONS[2][2] ? closingLine : cap[2])
            .split("\n")
            .forEach((ln, i) => oCtx.fillText(ln, CW * 0.5, CH * 0.12 + i * 38));
          oCtx.restore();
        }

        if (exportRef.current && recording) {
          const eCtx = exportRef.current.getContext("2d")!;
          exportRef.current.width = CW;
          exportRef.current.height = CH;
          eCtx.drawImage(canvas, 0, 0);
          eCtx.drawImage(overlay, 0, 0);
        }

        if (++uiTick >= 10) {
          uiTick = 0;
          setTimeSec(s.time);
          setMetaText(`${s.gl ? "WebGL2" : "Canvas2D"} · ${Math.round(s.fps)} fps · ${lat.count}w`);
          const tourStop =
            !mode && autoTour && tEval > 5.4 && tEval < 14.8
              ? STOPS.find((st) => tEval >= st.tIn && tEval <= st.tOut)
              : null;
          setActiveLang(labelsOn && !mode ? (s.hover.inside && s.hover.lang ? s.hover.lang : tourStop?.lang || "") : "");
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [autoTour, bloomOn, brushMode, captionsOn, closingLine, labelsOn, mode, playing, ratio, rebuildLattice, recording, useFullSet]);

  const updatePointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = simRef.current;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * s.CW;
    const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * s.CH;
    const camS = (s.CW / s.WW) * Math.exp(s.zoom.logZ);
    const wx = clamp(s.cam.x + (sx - s.CW * 0.5) / camS, 0, s.WW);
    const wy = clamp(s.cam.y + (sy - s.CH * 0.5) / camS, 0, s.WH);
    s.hover.tx = wx;
    s.hover.ty = wy;
    s.hover.inside = true;
    if (mode === "face" && s.drag.on) {
      focusRef.current = [
        clamp(focusRef.current[0] - (e.clientX - s.drag.px) * 0.002, 0, 1),
        clamp(focusRef.current[1] - (e.clientY - s.drag.py) * 0.002, 0, 1),
      ];
      captureCrop();
    }
    s.drag.px = e.clientX;
    s.drag.py = e.clientY;
    if (s.lattice) {
      const rIdx = clamp(Math.round((wy - WORD_LH * 0.5) / WORD_LH), 0, s.lattice.rows.length - 1);
      const hit = s.lattice.rows[rIdx]?.words.find((w) => wx >= w.x && wx <= w.x + w.w + 4);
      if (hit) s.hover.lang = hit.lang;
    }
  };

  const startRecording = () => {
    if (!exportRef.current?.captureStream || !window.MediaRecorder || recording) return;
    const stream = exportRef.current.captureStream(60);
    const audioEl = audioRef.current;
    if (audioEl) {
      try {
        const ac = new AudioContext();
        const src = ac.createMediaElementSource(audioEl);
        const dst = ac.createMediaStreamDestination();
        src.connect(dst);
        src.connect(ac.destination);
        const tr = dst.stream.getAudioTracks()[0];
        if (tr) stream.addTrack(tr.clone());
      } catch {
        // ignore audio capture fallback
      }
    }
    const chunks: BlobPart[] = [];
    const rec = new MediaRecorder(stream, { videoBitsPerSecond: 10_000_000 });
    rec.ondataavailable = (ev) => {
      if (ev.data.size) chunks.push(ev.data);
    };
    rec.onstop = () => {
      setRecording(false);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
      a.download = "love-letter.webm";
      a.click();
      setStatusMsg("Saved love-letter.webm");
    };
    recorderRef.current = rec;
    setRecording(true);
    simRef.current.time = 0;
    setPlaying(true);
    audioEl?.play().catch(() => {});
    rec.start();
    setStatusMsg("Recording HD video…");
    window.setTimeout(() => {
      if (rec.state === "recording") rec.stop();
    }, LEN * 1000);
  };

  return (
    <div className="studio-shell">
      <div className={`lang-column ${activeLang ? "visible" : ""}`}>{activeLang}</div>
      <main ref={stageRef} className="stage">
        <div className="canvas-stack">
          <canvas
            ref={canvasRef}
            className="view-canvas"
            onPointerMove={updatePointer}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              simRef.current.drag = { on: true, px: e.clientX, py: e.clientY };
              updatePointer(e);
              if (mode === "mark") {
                const names: SpotKey[] = ["eye", "lips", "hair"];
                normPointsRef.current[names[markStep]] = [
                  clamp(simRef.current.hover.tx / simRef.current.WW, 0, 1),
                  clamp(simRef.current.hover.ty / simRef.current.WH, 0, 1),
                ];
                if (markStep + 1 < 3) {
                  setMarkStep(markStep + 1);
                  setStatusMsg(`Tap ${names[markStep + 1].toUpperCase()} (${markStep + 2}/3)`);
                } else {
                  setMode("");
                  setStatusMsg("Spots locked!");
                }
              }
            }}
            onPointerUp={() => {
              simRef.current.drag.on = false;
            }}
            onPointerLeave={() => {
              simRef.current.hover.inside = false;
              setActiveLang("");
            }}
            onWheel={(e) => {
              e.preventDefault();
              simRef.current.zoom.target = clamp(simRef.current.zoom.target * (e.deltaY < 0 ? 1.12 : 0.89), 1, 6);
            }}
          />
          <canvas ref={overlayRef} className="view-canvas" style={{ position: "absolute", inset: 0, pointerEvents: "none" }} />
          <canvas ref={exportRef} style={{ display: "none" }} />
        </div>
      </main>
      <aside className={`panel ${panelOpen ? "" : "collapsed"}`}>
        <div className="panel-head">
          <div>
            <div className="panel-title">Portrait Controls</div>
            <div className="panel-sub">{metaText}</div>
          </div>
          <button className="btn" type="button" onClick={() => setPanelOpen(false)}>
            Hide
          </button>
        </div>
        <div className="panel-sub" style={{ textAlign: "center", color: "#ffd98a" }}>{statusMsg}</div>
        <div className="card">
          <div className="card-label">Photo &amp; Screen</div>
          <div className="row">
            <label className="btn primary">
              Choose photo
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  if (/\.heic$|\.heif$/i.test(f.name)) {
                    setStatusMsg("Convert HEIC to JPG/PNG.");
                    return;
                  }
                  const u = URL.createObjectURL(f);
                  const img = new Image();
                  img.onload = () => {
                    URL.revokeObjectURL(u);
                    sourceRef.current = img;
                    focusRef.current = [0.5, 0.34];
                    simRef.current.zoom.target = 1;
                    setMode("face");
                    captureCrop();
                    setStatusMsg("Drag to frame, then click Use this framing.");
                  };
                  img.src = u;
                }}
              />
            </label>
            <button
              className="btn"
              type="button"
              onClick={() => {
                setMode("mark");
                setMarkStep(0);
                setStatusMsg("Tap EYE (1/3)");
              }}
            >
              Set spots
            </button>
          </div>
          {mode === "face" && (
            <button
              className="btn primary"
              type="button"
              onClick={() => {
                setMode("mark");
                setMarkStep(0);
                setStatusMsg("Tap EYE (1/3)");
              }}
            >
              Use this framing
            </button>
          )}
          {mode === "mark" && (
            <button
              className="btn"
              type="button"
              onClick={() => {
                setMode("");
                setMarkStep(0);
                setStatusMsg("Hover to ripple · Click for wave · Scroll to zoom");
              }}
            >
              Cancel spots
            </button>
          )}
          <select className="select" value={ratio} onChange={(e) => setRatio(e.target.value)}>
            <option value="fit">Ratio: Fit screen</option>
            <option value="9:16">Ratio: 9:16 Reel</option>
            <option value="16:9">Ratio: 16:9 Wide</option>
            <option value="4:5">Ratio: 4:5 Feed</option>
            <option value="1:1">Ratio: 1:1 Square</option>
          </select>
          <div className="row">
            <button className={`btn ${useFullSet ? "active" : ""}`} type="button" onClick={() => setUseFullSet(true)}>
              114 Langs
            </button>
            <button className={`btn ${!useFullSet ? "active" : ""}`} type="button" onClick={() => setUseFullSet(false)}>
              52 Core
            </button>
          </div>
          <div className="slider-group">
            <div className="slider-top">
              <span>Framing zoom</span>
              <span>{cropZoom.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min="1"
              max="4"
              step="0.05"
              value={cropZoom}
              onChange={(e) => {
                setCropZoom(parseFloat(e.target.value));
                captureCrop();
              }}
            />
          </div>
          <div className="row">
            {(["bw", "ivory", "silver"] as ToneMode[]).map((t) => (
              <button key={t} className={`btn ${tone === t ? "active" : ""}`} type="button" onClick={() => setTone(t)}>
                {t.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="card-label">Playback &amp; Scenes · {timeSec.toFixed(1)}s</div>
          <input
            type="range"
            min="0"
            max={LEN}
            step="0.05"
            value={timeSec}
            onChange={(e) => {
              const t = parseFloat(e.target.value);
              simRef.current.time = t;
              setTimeSec(t);
              if (audioRef.current) audioRef.current.currentTime = t;
            }}
          />
          <div className="row">
            <button
              className={`btn ${playing ? "active" : ""}`}
              type="button"
              onClick={() => {
                const next = !playing;
                setPlaying(next);
                if (next) audioRef.current?.play().catch(() => {});
                else audioRef.current?.pause();
              }}
            >
              {playing ? "Pause" : "Play"}
            </button>
            <button
              className="btn"
              type="button"
              onClick={() => {
                simRef.current.time = 0;
                simRef.current.zoom.target = 1;
                setTimeSec(0);
              }}
            >
              Restart
            </button>
          </div>
          <div className="row">
            {[
              ["Intro", 0],
              ["Eye", 6.4],
              ["Lips", 9.2],
              ["Outro", 15.3],
            ].map(([lbl, t]) => (
              <button
                key={lbl as string}
                className="btn"
                type="button"
                onClick={() => {
                  simRef.current.time = t as number;
                  setPlaying(true);
                }}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="card-label">Physics &amp; Enhancer · {enhMeta}</div>
          <div className="row">
            {(["ripple", "attract", "swirl"] as BrushMode[]).map((m) => (
              <button key={m} className={`btn ${brushMode === m ? "active" : ""}`} type="button" onClick={() => setBrushMode(m)}>
                {m[0].toUpperCase() + m.slice(1)}
              </button>
            ))}
          </div>
          <div className="row">
            {(["auto", "crisp", "orig"] as PresetKey[]).map((p) => (
              <button
                key={p}
                className={`btn ${preset === p ? "active" : ""}`}
                type="button"
                onClick={() => {
                  setPreset(p);
                  setEnh({ ...ENH_PRESETS[p] });
                }}
              >
                {p.toUpperCase()}
              </button>
            ))}
          </div>
          <div className="slider-group">
            <div className="slider-top">
              <span>Contrast</span>
              <span>{enh.contrast.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min="0.7"
              max="2.1"
              step="0.02"
              value={enh.contrast}
              onChange={(e) => setEnh((prev) => ({ ...prev, contrast: parseFloat(e.target.value) }))}
            />
          </div>
          <div className="slider-group">
            <div className="slider-top">
              <span>Darken bg</span>
              <span>{Math.round(enh.vignette * 100)}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="0.95"
              step="0.02"
              value={enh.vignette}
              onChange={(e) => setEnh((prev) => ({ ...prev, vignette: parseFloat(e.target.value) }))}
            />
          </div>
          <div className="row">
            <button className={`btn ${bloomOn ? "active" : ""}`} type="button" onClick={() => setBloomOn(!bloomOn)}>
              Bloom
            </button>
            <button className={`btn ${captionsOn ? "active" : ""}`} type="button" onClick={() => setCaptionsOn(!captionsOn)}>
              Captions
            </button>
            <button className={`btn ${labelsOn ? "active" : ""}`} type="button" onClick={() => setLabelsOn(!labelsOn)}>
              Lang HUD
            </button>
            <button className={`btn ${autoTour ? "active" : ""}`} type="button" onClick={() => setAutoTour(!autoTour)}>
              Tour
            </button>
          </div>
          <input
            className="select"
            style={{ textAlign: "left" }}
            value={closingLine.replace(/\n/g, " / ")}
            onChange={(e) => setClosingLine(e.target.value.replace(" / ", "\n"))}
          />
        </div>
        <div className="card">
          <div className="card-label">Music &amp; Export {musicName ? `· ${musicName}` : ""}</div>
          <div className="row">
            <label className="btn">
              Add music
              <input
                type="file"
                accept="audio/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  audioRef.current?.pause();
                  const el = new Audio(URL.createObjectURL(f));
                  el.loop = true;
                  audioRef.current = el;
                  setMusicName(f.name);
                  el.play().catch(() => {});
                }}
              />
            </label>
            <button
              className="btn"
              type="button"
              onClick={() => {
                audioRef.current?.pause();
                audioRef.current = null;
                setMusicName("");
              }}
            >
              Clear
            </button>
          </div>
          <div className="row">
            <button
              className="btn"
              type="button"
              onClick={() => {
                if (!exportRef.current || !canvasRef.current || !overlayRef.current) return;
                const ec = exportRef.current;
                ec.width = canvasRef.current.width;
                ec.height = canvasRef.current.height;
                const ctx = ec.getContext("2d")!;
                ctx.drawImage(canvasRef.current, 0, 0);
                ctx.drawImage(overlayRef.current, 0, 0);
                const a = document.createElement("a");
                a.download = "love-letter.png";
                a.href = ec.toDataURL("image/png");
                a.click();
              }}
            >
              Save PNG
            </button>
            <button className="btn primary" type="button" onClick={startRecording}>
              {recording ? "Recording…" : "Record video"}
            </button>
          </div>
        </div>
      </aside>
      {!panelOpen && (
        <button className="reopen-btn" type="button" onClick={() => setPanelOpen(true)}>
          Controls
        </button>
      )}
    </div>
  );
}
