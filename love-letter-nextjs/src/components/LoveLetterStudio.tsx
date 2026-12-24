const rebuildLattice = useCallback((phrases: [string, string][]) => {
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
  const gp = s.glProgs as (typeof s.glProgs & { staticVbo?: WebGLBuffer }) | null;
  if (gl && gp) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gp.atlasTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

    gl.bindVertexArray(gp.mainVao);
    if (gp.staticVbo) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gp.staticVbo);
      gl.bufferData(gl.ARRAY_BUFFER, lattice.staticBuf, gl.STATIC_DRAW);
      for (let l = 1; l <= 3; l++) {
        gl.enableVertexAttribArray(l);
        gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 48, (l - 1) * 16);
        gl.vertexAttribDivisor(l, 1);
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gp.dynVbo);
    gl.bufferData(gl.ARRAY_BUFFER, s.dynBuf, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);
  }
  captureCrop();
}, [captureCrop]);
