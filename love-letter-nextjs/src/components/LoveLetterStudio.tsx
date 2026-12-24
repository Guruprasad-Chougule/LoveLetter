 "use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  ALL_114,
  CORE_52,
  ENH_PRESETS,
  type BrushMode,
  type ToneMode,
} from "@/lib/phrases";

function toneTint(tone: ToneMode): [number, number, number] {
  if (tone === "ivory") return [1.0, 0.915, 0.8];
  if (tone === "silver") return [0.91, 0.955, 1.0];
  return [1.0, 1.0, 1.0];
}

export default function LoveLetterStudio() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const sourceRef = useRef<HTMLCanvasElement | HTMLImageElement | null>(null);
  const rawCropRef = useRef<{ width: number; height: number; bytes: Uint8Array } | null>(null);
  const reqIdRef = useRef(0);

  const [useFullSet, setUseFullSet] = useState(true);
  const [brushMode, setBrushMode] = useState<BrushMode>("ripple");
  const [tone, setTone] = useState<ToneMode>("bw");
  const [contrast, setContrast] = useState<number>(ENH_PRESETS.auto.contrast);
  const [vignette, setVignette] = useState<number>(ENH_PRESETS.auto.vignette);
  const [zoom, setZoom] = useState(1);
  const [panelOpen, setPanelOpen] = useState(true);
  const [transitioning, setTransitioning] = useState(false);
  const [activeLang, setActiveLang] = useState("");
  const [backendLabel, setBackendLabel] = useState("Canvas2D · 60fps");
  const [toast, setToast] = useState("");

  const pointerRef = useRef({ active: false, x: 0, y: 0, dragging: false, px: 0, py: 0 });
  const panRef = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const zoomRef = useRef({ cur: 1, target: 1 });
  const grayImgRef = useRef<HTMLCanvasElement | null>(null);
  const colorImgRef = useRef<HTMLCanvasElement | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout((notify as unknown as { _t?: number })._t);
    (notify as unknown as { _t?: number })._t = window.setTimeout(() => setToast(""), 3200);
  }, []);

  const triggerTransition = useCallback(() => {
    setTransitioning(true);
    window.setTimeout(() => setTransitioning(false), 260);
  }, []);

  const enhanceNow = useCallback(() => {
    const raw = rawCropRef.current;
    if (!raw) return;
    const id = ++reqIdRef.current;
    const enh = { ...ENH_PRESETS.auto, contrast, vignette };
    const tint = toneTint(tone);

    const applyBytes = (w: number, h: number, gBuf: ArrayBuffer, cBuf: ArrayBuffer) => {
      const gCv = grayImgRef.current || document.createElement("canvas");
      const cCv = colorImgRef.current || document.createElement("canvas");
      gCv.width = cCv.width = w;
      gCv.height = cCv.height = h;
      const gCtx = gCv.getContext("2d");
      const cCtx = cCv.getContext("2d");
      if (gCtx && cCtx) {
        gCtx.putImageData(new ImageData(new Uint8ClampedArray(gBuf), w, h), 0, 0);
        cCtx.putImageData(new ImageData(new Uint8ClampedArray(cBuf), w, h), 0, 0);
      }
      grayImgRef.current = gCv;
      colorImgRef.current = cCv;
    };

    if (workerRef.current) {
      const copy = new Uint8Array(raw.bytes);
      workerRef.current.onmessage = (ev: MessageEvent) => {
        if (ev.data?.id !== id || ev.data?.error) return;
        applyBytes(ev.data.width, ev.data.height, ev.data.grayBuffer, ev.data.colorBuffer);
      };
      workerRef.current.postMessage(
        { id, width: raw.width, height: raw.height, srcBuffer: copy.buffer, enh, tint, vigCx: 0.5, vigCy: 0.42 },
        [copy.buffer]
      );
    }
  }, [contrast, vignette, tone]);

  const captureSource = useCallback(() => {
    const src = sourceRef.current;
    const stage = stageRef.current;
    if (!src || !stage) return;
    const w = Math.max(240, Math.min(960, stage.clientWidth || 800));
    const h = Math.max(240, Math.min(960, stage.clientHeight || 600));
    const work = document.createElement("canvas");
    work.width = w;
    work.height = h;
    const ctx = work.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    const sw = "naturalWidth" in src && src.naturalWidth ? src.naturalWidth : src.width;
    const sh = "naturalHeight" in src && src.naturalHeight ? src.naturalHeight : src.height;
    const scale = Math.max(w / sw, h / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.drawImage(src, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);

    try {
      const data = ctx.getImageData(0, 0, w, h);
      rawCropRef.current = { width: w, height: h, bytes: new Uint8Array(data.data.buffer) };
      enhanceNow();
    } catch {
      notify("Cross-origin canvas blocked — use Choose photo for HD enhancement.");
    }
  }, [enhanceNow, notify]);

  useEffect(() => {
    const ph = document.createElement("canvas");
    ph.width = 900;
    ph.height = 1125;
    const pCtx = ph.getContext("2d");
    if (pCtx) {
      pCtx.fillStyle = "#120b18";
      pCtx.fillRect(0, 0, 900, 1125);
      const rg = pCtx.createRadialGradient(450, 440, 40, 450, 560, 520);
      rg.addColorStop(0, "#ffffff");
      rg.addColorStop(0.55, "#d86b9e");
      rg.addColorStop(1, "#29102e");
      pCtx.fillStyle = rg;
      pCtx.beginPath();
      pCtx.moveTo(450, 960);
      pCtx.bezierCurveTo(60, 620, 180, 190, 450, 420);
      pCtx.bezierCurveTo(720, 190, 840, 620, 450, 960);
      pCtx.fill();
    }
    sourceRef.current = ph;

    try {
      workerRef.current = new Worker("/enhancer.worker.js");
    } catch {
      workerRef.current = null;
    }

    const glCheck = canvasRef.current?.getContext("webgl2");
    setBackendLabel(glCheck ? "WebGL2-Ready · 60fps" : "Canvas2D · 60fps");
    captureSource();

    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [captureSource]);

  useEffect(() => {
    enhanceNow();
  }, [enhanceNow]);

  useEffect(() => {
    const phrases = useFullSet ? ALL_114 : CORE_52;
    let raf = 0;

    const render = (ts: number) => {
      const canvas = canvasRef.current;
      const stage = stageRef.current;
      if (canvas && stage) {
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const vw = Math.max(300, stage.clientWidth);
        const vh = Math.max(300, stage.clientHeight);
        if (canvas.width !== Math.round(vw * dpr) || canvas.height !== Math.round(vh * dpr)) {
          canvas.width = Math.round(vw * dpr);
          canvas.height = Math.round(vh * dpr);
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = "#040207";
          ctx.fillRect(0, 0, vw, vh);

          zoomRef.current.cur += (zoomRef.current.target - zoomRef.current.cur) * 0.18;
          panRef.current.x += (panRef.current.tx - panRef.current.x) * 0.18;
          panRef.current.y += (panRef.current.ty - panRef.current.y) * 0.18;

          ctx.save();
          ctx.translate(vw * 0.5 + panRef.current.x, vh * 0.5 + panRef.current.y);
          ctx.scale(zoomRef.current.cur, zoomRef.current.cur);
          ctx.translate(-vw * 0.5, -vh * 0.5);

          if (grayImgRef.current) {
            ctx.globalAlpha = 0.24;
            ctx.drawImage(grayImgRef.current, 0, 0, vw, vh);
            ctx.globalAlpha = 1;
          }

          ctx.font = "600 10px Inter, system-ui, sans-serif";
          ctx.textBaseline = "middle";
          const p = pointerRef.current;
          let idx = 0;
          for (let y = 10; y < vh; y += 13) {
            let x = 0;
            while (x < vw) {
              const [lang, text] = phrases[idx % phrases.length];
              idx++;
              const w = ctx.measureText(text).width;
              const cx = x + w * 0.5;
              const dx = cx - p.x;
              const dy = y - p.y;
              const dist = Math.hypot(dx, dy);
              const inf = p.active && dist < 130 ? (1 - dist / 130) : 0;

              let ox = 0, oy = 0;
              if (inf > 0) {
                if (brushMode === "attract") {
                  ox = -dx * inf * 0.16;
                  oy = -dy * inf * 0.16;
                } else if (brushMode === "swirl") {
                  ox = -dy * inf * 0.18;
                  oy = dx * inf * 0.18;
                } else {
                  oy = -Math.sin(ts * 0.008 + dist * 0.06) * inf * 10;
                }
              }

              ctx.fillStyle = inf > 0.15 ? "#ff9fd0" : "rgba(236, 226, 246, 0.72)";
              ctx.fillText(text, x + ox, y + oy);
              x += w + 6;
            }
          }
          ctx.restore();
        }
      }
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [useFullSet, brushMode]);

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const p = pointerRef.current;
    if (p.dragging) {
      panRef.current.tx += x - p.px;
      panRef.current.ty += y - p.py;
    }
    p.px = x;
    p.py = y;
    p.x = x;
    p.y = y;
    p.active = true;

    const list = useFullSet ? ALL_114 : CORE_52;
    const row = Math.max(0, Math.floor(y / 13));
    const col = Math.max(0, Math.floor(x / 58));
    setActiveLang(list[(row * 7 + col) % list.length][0]);
  };

  const onPhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (/\.heic$|\.heif$/i.test(f.name)) {
      notify("HEIC isn't supported in browsers — convert to JPG or PNG.");
      return;
    }
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      sourceRef.current = img;
      zoomRef.current.target = 1;
      panRef.current.tx = 0;
      panRef.current.ty = 0;
      setZoom(1);
      triggerTransition();
      captureSource();
      notify(`Loaded ${f.name}`);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      notify("Could not open image — try JPG or PNG.");
    };
    img.src = url;
  };

  return (
    <div className="studio-shell">
      <div className={`lang-column ${activeLang ? "visible" : ""}`}>{activeLang}</div>
      {toast ? <div className="toast">{toast}</div> : null}

      <main ref={stageRef} className="stage">
        <div className={`canvas-stack ${transitioning ? "is-transitioning" : ""}`}>
          <canvas
            ref={canvasRef}
            className="view-canvas"
            onPointerMove={onPointerMove}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              pointerRef.current.dragging = true;
              onPointerMove(e);
            }}
            onPointerUp={() => {
              pointerRef.current.dragging = false;
            }}
            onPointerLeave={() => {
              pointerRef.current.dragging = false;
              pointerRef.current.active = false;
              setActiveLang("");
            }}
            onWheel={(e) => {
              e.preventDefault();
              const next = Math.max(1, Math.min(5, zoomRef.current.target * (e.deltaY < 0 ? 1.12 : 0.89)));
              zoomRef.current.target = next;
              setZoom(Number(next.toFixed(2)));
            }}
          />
        </div>
      </main>

      <aside className={`panel ${panelOpen ? "" : "collapsed"}`}>
        <div className="panel-head">
          <div>
            <div className="panel-title">Portrait Controls</div>
            <div className="panel-sub">{backendLabel}</div>
          </div>
          <button className="btn" type="button" onClick={() => setPanelOpen(false)}>
            Hide
          </button>
        </div>

        <div className="card">
          <div className="card-label">Photo &amp; Languages</div>
          <div className="row">
            <label className="btn primary">
              Choose photo
              <input type="file" accept="image/*" hidden onChange={onPhotoChange} />
            </label>
            <button
              className="btn"
              type="button"
              onClick={() => {
                zoomRef.current.target = 1;
                panRef.current.tx = 0;
                panRef.current.ty = 0;
                setZoom(1);
                triggerTransition();
              }}
            >
              Reset
            </button>
          </div>
          <div className="row">
            <button
              className={`btn ${useFullSet ? "active" : ""}`}
              type="button"
              onClick={() => {
                setUseFullSet(true);
                triggerTransition();
              }}
            >
              114 Langs
            </button>
            <button
              className={`btn ${!useFullSet ? "active" : ""}`}
              type="button"
              onClick={() => {
                setUseFullSet(false);
                triggerTransition();
              }}
            >
              52 Core
            </button>
          </div>
        </div>

        <div className="card">
          <div className="card-label">Brush &amp; Tone</div>
          <div className="row">
            {(["ripple", "attract", "swirl"] as BrushMode[]).map((m) => (
              <button
                key={m}
                className={`btn ${brushMode === m ? "active" : ""}`}
                type="button"
                onClick={() => setBrushMode(m)}
              >
                {m[0].toUpperCase() + m.slice(1)}
              </button>
            ))}
          </div>
          <div className="row">
            {(["bw", "ivory", "silver"] as ToneMode[]).map((t) => (
              <button
                key={t}
                className={`btn ${tone === t ? "active" : ""}`}
                type="button"
                onClick={() => {
                  setTone(t);
                  triggerTransition();
                }}
              >
                {t.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-label">Enhancer &amp; Zoom</div>
          <div className="slider-group">
            <div className="slider-top">
              <span>Contrast</span>
              <span>{contrast.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min="0.8"
              max="2.1"
              step="0.02"
              value={contrast}
              onChange={(e) => setContrast(parseFloat(e.target.value))}
            />
          </div>
          <div className="slider-group">
            <div className="slider-top">
              <span>Darken bg</span>
              <span>{Math.round(vignette * 100)}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="0.95"
              step="0.02"
              value={vignette}
              onChange={(e) => setVignette(parseFloat(e.target.value))}
            />
          </div>
          <div className="slider-group">
            <div className="slider-top">
              <span>Zoom</span>
              <span>{zoom.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min="1"
              max="5"
              step="0.05"
              value={zoom}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                zoomRef.current.target = v;
                setZoom(v);
              }}
            />
          </div>
        </div>
      </aside>

      {!panelOpen ? (
        <button className="reopen-btn" type="button" onClick={() => setPanelOpen(true)}>
          Controls
        </button>
      ) : null}
    </div>
  );
}
