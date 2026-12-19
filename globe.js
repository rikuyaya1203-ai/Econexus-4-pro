// Procedural planet renderer for Project AQUA. Pure JavaScript, no libraries, no network.
// makeWorld(): terrain + clouds once. paintTexture(): colors for a stage and the placed items.
// renderSphere(): lit, rotating globe with oceans, clouds, atmosphere into an RGBA buffer.
(function (root) {
  "use strict";

  const TW = 512, TH = 256, SEA = 0.6;

  // The 12 plots sit on real places (latitude, longitude). Country names come from the map data.
  const PLOT_COORDS = [
    [-5, -60], [-2, 23], [22, 79], [-1, 114], [56, -100], [60, 95],
    [40, -100], [34, 104], [-25, 134], [26, 31], [36.5, 138], [47, 2],
  ];
  const PLOTS = PLOT_COORDS.map((c) => {
    const la = (c[0] * Math.PI) / 180, lo = (c[1] * Math.PI) / 180;
    return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
  });

  // Approximate mountain ranges: [width in degrees, height, [lat, lon] points along the ridge]
  const RANGES = [
    [2.4, 0.42, [[35, 74], [30, 81], [28, 88], [28, 97]]],
    [8, 0.17, [[32, 82], [33, 92]]],
    [2.4, 0.38, [[10, -73], [0, -77], [-15, -71], [-33, -70], [-52, -72]]],
    [2.8, 0.3, [[62, -140], [55, -125], [49, -115], [40, -107], [33, -108]]],
    [2.5, 0.3, [[63, -150], [61, -142]]],
    [2.5, 0.14, [[47, -68], [41, -76], [35, -83]]],
    [1.6, 0.36, [[46, 6], [46.5, 10], [47, 14]]],
    [2, 0.14, [[68, 63], [60, 60], [52, 59]]],
    [1.6, 0.34, [[43.5, 40], [42, 48]]],
    [2.2, 0.3, [[35, -5], [32, -6], [30, -9]]],
    [4, 0.22, [[10, 38], [7, 40]]],
    [2.5, 0.14, [[5, 36], [-5, 35], [-12, 34]]],
    [2.5, 0.16, [[69, 20], [64, 13], [60, 7]]],
    [2.5, 0.12, [[-16, 145], [-26, 150], [-37, 148]]],
    [3, 0.3, [[42, 75], [44, 82], [47, 90]]],
    [2.5, 0.2, [[37, 45], [33, 49], [28, 55]]],
    [3, 0.18, [[30, -108], [22, -103], [17, -98]]],
  ];
  const RANGE_PTS = RANGES.map((r) => {
    const pts = [];
    for (let i = 0; i < r[2].length - 1; i++) {
      const a = r[2][i], b = r[2][i + 1];
      const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.2));
      for (let k = 0; k <= n; k++) {
        const la = ((a[0] + (b[0] - a[0]) * (k / n)) * Math.PI) / 180, lo = ((a[1] + (b[1] - a[1]) * (k / n)) * Math.PI) / 180;
        pts.push([Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)]);
      }
    }
    return pts;
  });

  // ---- real map data (earth_data.js): which country is at each place on Earth ----
  let EARTH = null;
  function earth() {
    if (EARTH) return EARTH;
    const E = globalThis.EarthData;
    const bin = globalThis.atob(E.runs), map = new Uint8Array(E.w * E.h);
    let o = 0;
    for (let i = 0; i < bin.length; i += 2) { map.fill(bin.charCodeAt(i + 1), o, o + bin.charCodeAt(i)); o += bin.charCodeAt(i); }
    EARTH = { w: E.w, h: E.h, map, names: E.names };
    return EARTH;
  }
  function countryIndexAt(lat, lon) {
    const E = earth();
    const x = ((Math.floor(((lon + 180) / 360) * E.w) % E.w) + E.w) % E.w;
    const y = Math.max(0, Math.min(E.h - 1, Math.floor(((90 - lat) / 180) * E.h)));
    return E.map[y * E.w + x];
  }
  // Name of the country at a place, or "" over the ocean.
  function countryAt(lat, lon) { return earth().names[countryIndexAt(lat, lon)] || ""; }
  function plotName(i) { return countryAt(PLOT_COORDS[i][0], PLOT_COORDS[i][1]); }

  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const C = {
    deep: hex("#0a2c4f"), mid: hex("#145b86"), shallow: hex("#2f9bbd"), coast: hex("#5ec6c8"),
    sand: hex("#dcc895"), tan: hex("#c4a468"), brown: hex("#8d7550"), rock: hex("#8a867f"), snow: hex("#f2f6f7"),
    grass: hex("#5ea84e"), forest: hex("#2a6a38"), vivid: hex("#3fbb5a"), ice: hex("#e9f2f6"),
    pForest: hex("#1c5a2d"), pLake: hex("#38a6d0"), pMeadow: hex("#a4c256"), pFoam: hex("#eef8fb"),
  };

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  function smooth(e0, e1, x) { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); }
  function mix(a, b, t, out) { out[0] = lerp(a[0], b[0], t); out[1] = lerp(a[1], b[1], t); out[2] = lerp(a[2], b[2], t); return out; }

  function hash3(x, y, z, s) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177) + Math.imul(s, 144665);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function noise3(x, y, z, s) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    let fx = x - xi, fy = y - yi, fz = z - zi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
    const a = hash3(xi, yi, zi, s), b = hash3(xi + 1, yi, zi, s), c = hash3(xi, yi + 1, zi, s), d = hash3(xi + 1, yi + 1, zi, s);
    const e = hash3(xi, yi, zi + 1, s), f = hash3(xi + 1, yi, zi + 1, s), g = hash3(xi, yi + 1, zi + 1, s), h = hash3(xi + 1, yi + 1, zi + 1, s);
    const x1 = a + (b - a) * fx, x2 = c + (d - c) * fx, x3 = e + (f - e) * fx, x4 = g + (h - g) * fx;
    const y1 = x1 + (x2 - x1) * fy, y2 = x3 + (x4 - x3) * fy;
    return y1 + (y2 - y1) * fz;
  }
  function fbm(x, y, z, s, oct) {
    let sum = 0, amp = 0.5, tot = 0, f = 1;
    for (let i = 0; i < oct; i++) { sum += amp * noise3(x * f, y * f, z * f, s + i * 17); tot += amp; amp *= 0.5; f *= 2.03; }
    return sum / tot;
  }

  function blur(src, rx, ry, passes) {
    let a = src, b = new Float32Array(src.length);
    for (let p = 0; p < passes; p++) {
      for (let v = 0; v < TH; v++) {            // horizontal, wraps around the globe
        let sum = 0;
        for (let k = -rx; k <= rx; k++) sum += a[v * TW + ((k + TW) % TW)];
        for (let u = 0; u < TW; u++) {
          b[v * TW + u] = sum / (2 * rx + 1);
          sum += a[v * TW + ((u + rx + 1) % TW)] - a[v * TW + ((u - rx + TW) % TW)];
        }
      }
      const c = new Float32Array(src.length);   // vertical, clamped at the poles
      for (let u = 0; u < TW; u++) {
        for (let v = 0; v < TH; v++) {
          let sum = 0;
          for (let k = -ry; k <= ry; k++) sum += b[Math.min(TH - 1, Math.max(0, v + k)) * TW + u];
          c[v * TW + u] = sum / (2 * ry + 1);
        }
      }
      a = c;
    }
    return a;
  }

  // Real continents from the map data; relief, climate and mountains are generated on top of them.
  function makeWorld() {
    const E = earth(), N = TW * TH, f = E.w / TW;
    const polarIdx = [E.names.indexOf("Antarctica"), E.names.indexOf("Greenland")];
    const elev = new Float32Array(N), moist = new Float32Array(N), cloud = new Float32Array(N), detail = new Float32Array(N);
    const land = new Float32Array(N), polar = new Uint8Array(N);
    for (let v = 0; v < TH; v++) {
      for (let u = 0; u < TW; u++) {
        let c = 0;
        for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) if (E.map[(v * f + dy) * E.w + u * f + dx]) c++;
        land[v * TW + u] = c / (f * f);
        const idx = E.map[(v * f) * E.w + u * f];
        if (idx && polarIdx.indexOf(idx) !== -1) polar[v * TW + u] = 1;
      }
    }
    const near = blur(land, 2, 2, 1), wide = blur(land, 8, 6, 2), inland = blur(land, 16, 10, 1);
    for (let v = 0; v < TH; v++) {
      const lat = (0.5 - (v + 0.5) / TH) * Math.PI, deg = Math.abs(lat) * 180 / Math.PI;
      const cl = Math.cos(lat), sl = Math.sin(lat);
      const climate = 0.12 + 0.75 * (1 - smooth(8, 32, deg)) + 0.5 * smooth(32, 48, deg) * (1 - smooth(60, 82, deg));
      for (let u = 0; u < TW; u++) {
        const lon = ((u + 0.5) / TW - 0.5) * Math.PI * 2;
        const x = cl * Math.sin(lon), y = sl, z = cl * Math.cos(lon), i = v * TW + u;
        if (land[i] >= 0.5) {
          const relief = fbm(x * 3.2 + 3.1, y * 3.2 + 1.7, z * 3.2 + 7.3, 1, 5);
          let h = 0.02 + 0.1 * relief;
          for (let r = 0; r < RANGES.length; r++) {
            let best = 1;
            const pts = RANGE_PTS[r];
            for (let k = 0; k < pts.length; k++) { const d = x * pts[k][0] + y * pts[k][1] + z * pts[k][2]; if (d > best || best === 1) best = d; }
            if (best > 0.9) { const ang = Math.acos(best > 1 ? 1 : best) * 57.2958, w = RANGES[r][0]; h += RANGES[r][1] * Math.exp(-(ang / w) * (ang / w)); }
          }
          elev[i] = SEA + h;
        } else {
          elev[i] = SEA - (0.012 + 0.07 * (1 - near[i]) + 0.42 * Math.pow(1 - wide[i], 1.4));
        }
        let m = climate + (fbm(x * 2.4 + 11.7, y * 2.4 + 5.2, z * 2.4 + 1.9, 2, 4) - 0.5) * 0.55;
        m -= 0.25 * smooth(0.55, 0.95, inland[i]);
        moist[i] = clamp01(m);
        const c = fbm(x * 2.0 + 20, y * 3.6 + 9, z * 2.0 + 4, 3, 5);
        cloud[i] = smooth(0.5, 0.74, c);
        detail[i] = fbm(x * 9 + 40, y * 9 + 13, z * 9 + 2, 5, 3);
      }
    }
    return { elev, moist, cloud, detail, polar };
  }

  const LUSH = [0.08, 0.42, 0.78, 1];

  function paintTexture(world, stage, placed) {
    const N = TW * TH;
    const rgb = new Uint8ClampedArray(N * 3), water = new Uint8Array(N);
    const L = LUSH[stage - 1] || 0.08;
    const t = [0, 0, 0], t2 = [0, 0, 0];
    for (let v = 0; v < TH; v++) {
      const lat = (0.5 - (v + 0.5) / TH) * Math.PI;
      const alat = Math.abs(lat) / (Math.PI / 2);
      for (let u = 0; u < TW; u++) {
        const i = v * TW + u, e = world.elev[i], m = world.moist[i];
        const ice = Math.max(smooth(0.8, 0.95, alat + (m - 0.5) * 0.3), world.polar[i] ? 0.97 : 0);
        let col;
        if (e < SEA) {
          const depth = SEA - e;
          mix(C.shallow, C.mid, smooth(0.02, 0.14, depth), t);
          mix(t, C.deep, smooth(0.14, 0.4, depth), t);
          mix(C.coast, t, smooth(0, 0.035, depth), t);
          col = t;
          water[i] = ice > 0.55 ? 0 : 1;
        } else {
          const h = e - SEA;
          const wet = clamp01((m - 0.28) * 1.7);
          let lush = L * (0.4 + 0.6 * wet);
          lush *= 1 - smooth(0.5, 0.88, alat) * 0.75;
          lush *= 1 - smooth(0.22, 0.4, h) * 0.55;
          mix(C.tan, C.brown, clamp01(m * 1.2), t);
          mix(C.grass, C.forest, wet, t2);
          if (stage === 4) mix(t2, C.vivid, 0.28, t2);
          mix(t, t2, clamp01(lush), t);
          mix(t, C.rock, smooth(0.2, 0.34, h) * 0.8, t);
          mix(t, C.snow, smooth(0.34, 0.46, h + (alat - 0.4) * 0.12), t);
          mix(C.sand, t, smooth(0, 0.03, h), t);
          col = t;
        }
        const dv = e < SEA ? 0.96 + 0.08 * world.detail[i] : 0.84 + 0.32 * world.detail[i];
        col[0] *= dv; col[1] *= dv; col[2] *= dv;
        if (ice > 0) mix(col, C.ice, ice, col);
        rgb[i * 3] = col[0]; rgb[i * 3 + 1] = col[1]; rgb[i * 3 + 2] = col[2];
      }
    }
    // things the player placed change the ground around their plot
    Object.keys(placed || {}).forEach((key) => {
      const k = Number(key), type = placed[key], p = PLOTS[k];
      if (!p) return;
      for (let v = 0; v < TH; v++) {
        const lat = (0.5 - (v + 0.5) / TH) * Math.PI;
        const cl = Math.cos(lat), sl = Math.sin(lat);
        for (let u = 0; u < TW; u++) {
          const lon = ((u + 0.5) / TW - 0.5) * Math.PI * 2;
          const dot = cl * Math.sin(lon) * p[0] + sl * p[1] + cl * Math.cos(lon) * p[2];
          if (dot < 0.985) continue;
          const d = Math.acos(dot > 1 ? 1 : dot), i = v * TW + u;
          const cur = [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]];
          if (type === "forest") {
            mix(cur, C.pForest, 0.85 * Math.exp(-(d / 0.09) * (d / 0.09)), cur);
          } else if (type === "creatures") {
            mix(cur, C.pMeadow, 0.75 * Math.exp(-(d / 0.1) * (d / 0.1)), cur);
          } else if (type === "lake") {
            mix(cur, C.sand, 0.7 * smooth(0.1, 0.07, d), cur);
            mix(cur, C.pLake, smooth(0.07, 0.055, d), cur);
            if (d < 0.065) water[i] = 1;
          } else if (type === "waterfall") {
            mix(cur, C.rock, 0.75 * smooth(0.12, 0.07, d), cur);
            mix(cur, C.pLake, smooth(0.05, 0.04, d), cur);
            mix(cur, C.pFoam, 0.9 * (smooth(0.06, 0.05, d) - smooth(0.05, 0.04, d)), cur);
            if (d < 0.045) water[i] = 1;
          }
          rgb[i * 3] = cur[0]; rgb[i * 3 + 1] = cur[1]; rgb[i * 3 + 2] = cur[2];
        }
      }
    });
    return { rgb, water };
  }

  // ---- rotation helpers (view = Rx(tilt) * Ry(rot) * planet) ----
  function project(i, rot, tilt) {
    const p = PLOTS[i];
    const cr = Math.cos(rot), sr = Math.sin(rot), ct = Math.cos(tilt), st = Math.sin(tilt);
    const qx = p[0] * cr + p[2] * sr, qz = -p[0] * sr + p[2] * cr, qy = p[1];
    return [qx, qy * ct - qz * st, qy * st + qz * ct];
  }
  // Screen point on the globe (nx, ny in -1..1) to [latitude, longitude] in degrees, or null off the planet.
  function unproject(nx, ny, rot, tilt) {
    const r2 = nx * nx + ny * ny;
    if (r2 > 1) return null;
    const nz = Math.sqrt(1 - r2), ct = Math.cos(tilt), st = Math.sin(tilt), cr = Math.cos(rot), sr = Math.sin(rot);
    const qy = ny * ct + nz * st, qz = -ny * st + nz * ct;
    const px = nx * cr - qz * sr, pz = nx * sr + qz * cr;
    return [(Math.asin(qy > 1 ? 1 : qy < -1 ? -1 : qy) * 180) / Math.PI, (Math.atan2(px, pz) * 180) / Math.PI];
  }
  function plotLon(i) { return Math.atan2(PLOTS[i][0], PLOTS[i][2]); }

  const tmp = [0, 0, 0, 0];
  function sampleRGB(tex, u, v) {
    const u0 = Math.floor(u), v0 = Math.floor(v), fu = u - u0, fv = v - v0;
    const ua = ((u0 % TW) + TW) % TW, ub = (ua + 1) % TW;
    const va = v0 < 0 ? 0 : v0 > TH - 1 ? TH - 1 : v0, vb = va + 1 > TH - 1 ? TH - 1 : va + 1;
    const a = (va * TW + ua), b = (va * TW + ub), c = (vb * TW + ua), d = (vb * TW + ub);
    const w00 = (1 - fu) * (1 - fv), w10 = fu * (1 - fv), w01 = (1 - fu) * fv, w11 = fu * fv, r = tex.rgb;
    tmp[0] = r[a * 3] * w00 + r[b * 3] * w10 + r[c * 3] * w01 + r[d * 3] * w11;
    tmp[1] = r[a * 3 + 1] * w00 + r[b * 3 + 1] * w10 + r[c * 3 + 1] * w01 + r[d * 3 + 1] * w11;
    tmp[2] = r[a * 3 + 2] * w00 + r[b * 3 + 2] * w10 + r[c * 3 + 2] * w01 + r[d * 3 + 2] * w11;
    const wt = tex.water;
    tmp[3] = wt[a] * w00 + wt[b] * w10 + wt[c] * w01 + wt[d] * w11;
  }
  function sampleCloud(arr, u, v) {
    const u0 = Math.floor(u), v0 = Math.floor(v), fu = u - u0, fv = v - v0;
    const ua = ((u0 % TW) + TW) % TW, ub = (ua + 1) % TW;
    const va = v0 < 0 ? 0 : v0 > TH - 1 ? TH - 1 : v0, vb = va + 1 > TH - 1 ? TH - 1 : va + 1;
    return arr[va * TW + ua] * (1 - fu) * (1 - fv) + arr[va * TW + ub] * fu * (1 - fv) + arr[vb * TW + ua] * (1 - fu) * fv + arr[vb * TW + ub] * fu * fv;
  }

  const ATM = [0.55, 0.8, 1.0, 1.25], CLOUDS = [0.4, 0.65, 0.9, 1.0];
  const LX = -0.55, LY = 0.42, LZ = 0.72, LN = Math.hypot(LX, LY, LZ);
  const lx = LX / LN, ly = LY / LN, lz = LZ / LN;
  const hx0 = lx, hy0 = ly, hz0 = lz + 1, hn = Math.hypot(hx0, hy0, hz0);
  const hx = hx0 / hn, hy = hy0 / hn, hz = hz0 / hn;

  function renderSphere(data, W, H, tex, world, p) {
    const R = Math.min(W, H) / 2 / 1.08, cx = W / 2, cy = H / 2;
    const stage = p.stage || 1;
    const atm = ATM[stage - 1], cloudAmt = CLOUDS[stage - 1], haze = clamp01(p.haze || 0);
    const ct = Math.cos(p.tilt), st = Math.sin(p.tilt), cr = Math.cos(p.rot), sr = Math.sin(p.rot);
    for (let y = 0; y < H; y++) {
      const ny = (cy - y - 0.5) / R;
      for (let x = 0; x < W; x++) {
        const nx = (x + 0.5 - cx) / R, r2 = nx * nx + ny * ny, o = (y * W + x) * 4;
        if (r2 > 1.1664) { data[o + 3] = 0; continue; }
        const r = Math.sqrt(r2);
        if (r > 1) {
          const tt = (r - 1) / 0.08;
          const lit = smooth(-0.35, 0.7, (nx * lx + ny * ly) / r);
          const a = Math.pow(1 - tt, 2.2) * (0.2 + 0.8 * lit) * atm * 0.85;
          data[o] = lerp(130, 200, haze * 0.8); data[o + 1] = lerp(190, 150, haze * 0.8); data[o + 2] = lerp(255, 105, haze * 0.8); data[o + 3] = clamp01(a) * 255;
          continue;
        }
        const nz = Math.sqrt(1 - r2);
        const qy = ny * ct + nz * st, qz = -ny * st + nz * ct;
        const px = nx * cr - qz * sr, pz = nx * sr + qz * cr;
        const lon = Math.atan2(px, pz), lat = Math.asin(qy > 1 ? 1 : qy < -1 ? -1 : qy);
        const u = (lon / (Math.PI * 2) + 0.5) * TW - 0.5, v = (0.5 - lat / Math.PI) * TH - 0.5;
        sampleRGB(tex, u, v);
        let rr = tmp[0], gg = tmp[1], bb = tmp[2];
        const wm = tmp[3];
        const ndl = nx * lx + ny * ly + nz * lz;
        const shade = 0.07 + 0.93 * smooth(-0.05, 0.62, ndl);
        rr *= shade; gg *= shade; bb *= shade;
        if (wm > 0.01) {
          const sp = Math.pow(Math.max(0, nx * hx + ny * hy + nz * hz), 140) * 0.55 * wm * (ndl > 0 ? 1 : 0);
          rr += sp * 255; gg += sp * 250; bb += sp * 235;
        }
        const cu = ((lon - p.cloudRot) / (Math.PI * 2) + 0.5) * TW - 0.5;
        const ca = clamp01(sampleCloud(world.cloud, cu, v) * cloudAmt) * 0.88;
        if (ca > 0.01) {
          const cs = 0.1 + 0.9 * shade;
          rr = rr * (1 - ca) + 250 * cs * ca; gg = gg * (1 - ca) + 252 * cs * ca; bb = bb * (1 - ca) + 255 * cs * ca;
        }
        const lit2 = smooth(-0.3, 0.7, ndl);
        const f = Math.pow(1 - nz, 3) * (0.25 + 0.75 * lit2) * atm * 0.9;
        rr += 110 * f; gg += 170 * f; bb += 255 * f;
        if (haze > 0) {
          const k = haze * (0.3 + 0.4 * (1 - nz)), hs = 0.22 + 0.78 * shade;
          rr = rr * (1 - k) + 178 * hs * k; gg = gg * (1 - k) + 146 * hs * k; bb = bb * (1 - k) + 100 * hs * k;
        }
        if (stage >= 4) {
          const aur = smooth(0.74, 0.93, Math.abs(lat) / (Math.PI / 2)) * (1 - lit2) * 0.8;
          rr += 60 * aur; gg += 255 * aur; bb += 170 * aur;
        }
        data[o] = rr; data[o + 1] = gg; data[o + 2] = bb; data[o + 3] = 255;
      }
    }
  }

  root.Globe = { TW, TH, PLOTS, PLOT_COORDS, makeWorld, paintTexture, renderSphere, project, plotLon, unproject, countryAt, plotName };
})(globalThis);
