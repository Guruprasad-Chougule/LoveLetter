function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

self.onmessage = function (ev) {
  const { id, width, height, srcBuffer, enh, tint, vigCx, vigCy } = ev.data;
  try {
    const srcA = new Uint8ClampedArray(srcBuffer);
    const N = width * height;
    const grayOut = new Uint8Array(N * 4);
    const colorOut = new Uint8Array(N * 4);
    const invG = 1 / (enh.gamma || 1.12);

    const hist = new Uint32Array(256);
    const lum = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const p = i * 4;
      const l = 0.299 * srcA[p] + 0.587 * srcA[p + 1] + 0.114 * srcA[p + 2];
      lum[i] = l;
      hist[clamp(l | 0, 0, 255)]++;
    }

    let acc = 0, lo = 0, hi = 255;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= 0.015 * N) { lo = i; break; } }
    acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= 0.985 * N) { hi = i; break; } }
    const span = Math.max(48, hi - lo);

    for (let i = 0; i < N; i++) {
      const x = i % width;
      const y = (i / width) | 0;
      const norm = clamp((lum[i] - lo) / span, 0, 1);
      let v = Math.pow(norm, invG);
      v = clamp((v - 0.5) * (enh.contrast || 1.24) + 0.51, 0, 1);
      if (v > 0.82) v = 0.82 + (v - 0.82) * 0.82;

      const dist = Math.hypot((x / width - vigCx) / 0.56, (y / height - vigCy) / 0.6);
      const vig = 1 - (enh.vignette || 0.7) * Math.pow(clamp01((dist - 0.26) / 0.56), 1.35);
      v = clamp(v * vig, 0, 1);

      const gb = v * 255;
      const o = i * 4;
      grayOut[o] = clamp(gb * tint[0], 0, 255);
      grayOut[o + 1] = clamp(gb * tint[1], 0, 255);
      grayOut[o + 2] = clamp(gb * tint[2], 0, 255);
      grayOut[o + 3] = 255;

      const origL = Math.max(8, lum[i]);
      const ratio = clamp(gb / origL, 0, 2.2);
      const rr = srcA[o] * ratio;
      const gg = srcA[o + 1] * ratio;
      const bb = srcA[o + 2] * ratio;
      const cl = 0.299 * rr + 0.587 * gg + 0.114 * bb;
      const sat = enh.sat || 1.3;
      colorOut[o] = clamp(cl + (rr - cl) * sat, 0, 255);
      colorOut[o + 1] = clamp(cl + (gg - cl) * sat, 0, 255);
      colorOut[o + 2] = clamp(cl + (bb - cl) * sat, 0, 255);
      colorOut[o + 3] = 255;
    }

    self.postMessage(
      { id, width, height, grayBuffer: grayOut.buffer, colorBuffer: colorOut.buffer },
      [grayOut.buffer, colorOut.buffer]
    );
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
