'use strict';
/* Finds a card in a photo and reads its name and number, all on this device. The picture is never sent anywhere. */
(() => {
const DIR = new URL('ocr/', document.baseURI).href, RATIO = 63 / 88;
let worker, last;

/* ---------- picture ---------- */
async function open(file, max = 2400) {
  let img, url;
  try { img = await createImageBitmap(file, {imageOrientation:'from-image'}); }
  catch {
    url = URL.createObjectURL(file); img = new Image(); img.src = url;
    try { await img.decode(); } catch { URL.revokeObjectURL(url); throw Error("This phone can't open that picture. Take a new photo, or type the name and number."); }
  }
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d', {willReadFrequently:true}); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
  if (img.close) img.close(); if (url) URL.revokeObjectURL(url);
  return c;
}
const pixels = c => c.getContext('2d').getImageData(0, 0, c.width, c.height);

/* ---------- find the card's four corners ---------- */
function shrink(c, side) {
  const k = Math.min(1, side / Math.max(c.width, c.height)); let s = c;
  while (s.width * .5 > c.width * k) { const t = document.createElement('canvas'); t.width = s.width >> 1; t.height = s.height >> 1; t.getContext('2d').drawImage(s, 0, 0, t.width, t.height); s = t; }
  const o = document.createElement('canvas'); o.width = Math.round(c.width * k); o.height = Math.round(c.height * k); const g = o.getContext('2d', {willReadFrequently:true}); g.imageSmoothingQuality = 'high'; g.drawImage(s, 0, 0, o.width, o.height); return o;
}
function edges(im) {
  const {width:w, height:h, data:d} = im, gx = new Float32Array(w * h), gy = new Float32Array(w * h), m = new Float32Array(w * h), L = new Float32Array(w * h * 3);
  for (let c = 0; c < 3; c++) { // soften a little, then keep the strongest colour's edge
    const p = new Float32Array(w * h), q = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) p[i] = d[i * 4 + c];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; q[i] = (p[y * w + Math.max(0, x - 1)] + 2 * p[i] + p[y * w + Math.min(w - 1, x + 1)]) / 4; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; p[i] = (q[Math.max(0, y - 1) * w + x] + 2 * q[i] + q[Math.min(h - 1, y + 1) * w + x]) / 4; L[i * 3 + c] = p[i]; }
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, a = p[i - w - 1], b = p[i - w], e = p[i - w + 1], f = p[i - 1], g = p[i + 1], j = p[i + w - 1], k = p[i + w], l = p[i + w + 1];
      const X = (e + 2 * g + l - a - 2 * f - j) / 8, Y = (j + 2 * k + l - a - 2 * b - e) / 8, M = Math.hypot(X, Y); if (M > m[i]) { m[i] = M; gx[i] = X; gy[i] = Y; }
    }
  }
  return {w, h, gx, gy, m, L};
}
// How much each spot looks like the table, going by the colours around the rim of the photo.
function backdrop(L, w, h) {
  const rim = []; for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (Math.min(x, y, w - 1 - x, h - 1 - y) < w * .035) rim.push((y * w + x) * 3);
  const K = 7; let mid = Array.from({length:K}, (_, k) => { const i = rim[Math.floor((k + .5) * rim.length / K)]; return [L[i], L[i + 1], L[i + 2]]; }), spread = 0;
  const nearest = i => { let b = 1e9, j = 0; for (let k = 0; k < K; k++) { const d = (L[i] - mid[k][0]) ** 2 + (L[i + 1] - mid[k][1]) ** 2 + (L[i + 2] - mid[k][2]) ** 2; if (d < b) { b = d; j = k; } } return [b, j]; };
  for (let t = 0; t < 8; t++) { const s = mid.map(() => [0, 0, 0, 0]); spread = 0; for (const i of rim) { const [d, k] = nearest(i); spread += d; for (let c = 0; c < 3; c++) s[k][c] += L[i + c]; s[k][3]++; } mid = mid.map((m, k) => s[k][3] ? [0, 1, 2].map(c => s[k][c] / s[k][3]) : m); }
  const q = 2 * Math.max(64, spread / rim.length * 3), o = new Float32Array(w * h); for (let i = 0; i < w * h; i++) o[i] = Math.exp(-nearest(i * 3)[0] / q); return o;
}
function corners(c) {
  const E = edges(pixels(shrink(c, 360))), {w, h, gx, gy, m, L} = E, sorted = Float32Array.from(m).sort(), cut = Math.min(5, Math.max(1.8, sorted[Math.floor(sorted.length * .75)])), back = backdrop(L, w, h);
  // Hough lines
  const A = 120, R = Math.ceil(Math.hypot(w, h)), cos = [], sin = [], acc = new Float32Array(A * (2 * R + 1));
  for (let a = 0; a < A; a++) { cos[a] = Math.cos(a * Math.PI / A); sin[a] = Math.sin(a * Math.PI / A); }
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; if (m[i] < cut) continue;
    let t = Math.atan2(gy[i], gx[i]); if (t < 0) t += Math.PI; const a0 = Math.round(t / Math.PI * A), v = Math.min(2.5, m[i] / cut);
    for (let da = -3; da <= 3; da++) { const a = (a0 + da + A) % A; acc[a * (2 * R + 1) + Math.round(x * cos[a] + y * sin[a]) + R] += v; }
  }
  const sm = (a, r) => { let s = 0; for (let k = -1; k <= 1; k++) s += acc[a * (2 * R + 1) + Math.min(2 * R, Math.max(0, r + k))]; return s; };
  let peaks = [];
  for (let a = 0; a < A; a++) for (let r = 1; r < 2 * R; r++) { const s = sm(a, r); if (s > 40) peaks.push([s, a, r - R]); }
  peaks.sort((x, y) => y[0] - x[0]); const near = (p, q) => { let da = Math.abs(p[1] - q[1]), r = q[2]; if (da > A / 2) { da = A - da; r = -r; } return da <= 3 && Math.abs(p[2] - r) <= 4; };
  const take = (list, n) => { const o = []; for (const p of list) { if (!o.some(q => near(p, q))) o.push(p); if (o.length >= n) break; } return o; };
  // the card is upright or sideways, give or take 40 degrees
  const V = take(peaks.filter(p => p[1] < A * .22 || p[1] > A * .78), 26), H = take(peaks.filter(p => p[1] > A * .28 && p[1] < A * .72), 26);
  const cross = (p, q) => { const D = cos[p[1]] * sin[q[1]] - sin[p[1]] * cos[q[1]]; return Math.abs(D) < .3 ? null : [(p[2] * sin[q[1]] - q[2] * sin[p[1]]) / D, (cos[p[1]] * q[2] - cos[q[1]] * p[2]) / D]; };
  const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), memo = new Map();
  // how much of a side really has an edge running along it
  const side = (a, b) => {
    const k = (a[0] * 2 | 0) + ',' + (a[1] * 2 | 0) + ',' + (b[0] * 2 | 0) + ',' + (b[1] * 2 | 0); if (memo.has(k)) return memo.get(k);
    const L = len(a, b), nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L; let s = 0, n = 0;
    for (let t = .07; t <= .93; t += .0215) { n++; const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t; let best = 0;
      for (let o = -2; o <= 2; o++) { const X = Math.round(x + nx * o), Y = Math.round(y + ny * o); if (X < 1 || Y < 1 || X >= w - 1 || Y >= h - 1) continue; const i = Y * w + X; best = Math.max(best, Math.abs(gx[i] * nx + gy[i] * ny)); }
      s += Math.min(1, best / (cut * 1.1)); }
    s /= n; memo.set(k, s); return s;
  };
  // does a line just outside (or inside) a side look like the table?
  const table = (a, b, o) => { const L = len(a, b), nx = (b[1] - a[1]) / L * o, ny = -(b[0] - a[0]) / L * o; let s = 0, n = 0; for (let t = .1; t <= .9; t += .04) { const x = Math.round(a[0] + (b[0] - a[0]) * t + nx), y = Math.round(a[1] + (b[1] - a[1]) * t + ny); n++; s += x < 0 || y < 0 || x >= w || y >= h ? .6 : back[y * w + x]; } return s / n; };
  const out = [], pairs = P => { const o = []; for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) { let d = Math.abs(P[i][1] - P[j][1]); d = Math.min(d, A - d); if (d <= 11) o.push([P[i], P[j]]); } return o; };
  const VP = pairs(V), HP = pairs(H);
  for (const [a, b] of VP) for (const [p, q] of HP) {
    let Q = [cross(a, p), cross(b, p), cross(b, q), cross(a, q)]; if (Q.some(x => !x)) continue;
    const my = (Q[0][1] + Q[1][1]) / 2, My = (Q[2][1] + Q[3][1]) / 2; if (my > My) Q = [Q[3], Q[2], Q[1], Q[0]]; if (Q[0][0] + Q[3][0] > Q[1][0] + Q[2][0]) Q = [Q[1], Q[0], Q[3], Q[2]];
    if (Q.some(x => x[0] < -w * .04 || x[1] < -h * .04 || x[0] > w * 1.04 || x[1] > h * 1.04)) continue;
    const T = len(Q[0], Q[1]), B = len(Q[3], Q[2]), l = len(Q[0], Q[3]), r = len(Q[1], Q[2]), W = (T + B) / 2, Z = (l + r) / 2; if (W < w * .16 || Z < h * .16) continue;
    if (Math.min(T, B) / Math.max(T, B) < .72 || Math.min(l, r) / Math.max(l, r) < .72) continue;
    const ar = Math.min(W / Z, Z / W), off = Math.abs(Math.log(ar / RATIO)); if (off > .2) continue;
    const S = [side(Q[0], Q[1]), side(Q[1], Q[2]), side(Q[3], Q[2]), side(Q[0], Q[3])], lo = Math.min(...S); if (lo < .45) continue;
    const g = Math.max(2.5, W * .025); let o = 0, worst = 1, i = 0; for (let k = 0; k < 4; k++) { const a = Q[k], b = Q[(k + 1) % 4], t = table(a, b, g); o += t / 4; worst = Math.min(worst, t); i += table(a, b, -g) / 4; }
    out.push({Q, score:(S[0] + S[1] + S[2] + S[3]) / 4 + lo * .5 - off * 1.2 + Math.sqrt(W * Z / (w * h)) * .5 + o * .8 + worst * .4 - i * .6});
  }
  out.sort((a, b) => b.score - a.score); const keep = [];
  for (const o of out) { if (!keep.some(k => k.Q.every((p, i) => len(p, o.Q[i]) < w * .02))) keep.push(o); if (keep.length >= 3) break; }
  const kx = c.width / w, ky = c.height / h;
  return keep.map(o => { let Q = o.Q.map(p => [(p[0] + .5) * kx, (p[1] + .5) * ky]); if (len(Q[0], Q[1]) > len(Q[1], Q[2])) Q = [Q[3], Q[0], Q[1], Q[2]]; return {Q, score:o.score}; });
}

/* ---------- flatten part of the card ---------- */
function solve(Q) { // unit square to the four corners
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = Q, dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, D = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / D, h = (dx1 * sy - sx * dy1) / D;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}
function flat(im, Q, [u0, v0, u1, v1], W, shape = RATIO) {
  const M = solve(Q), H = Math.round(W * (v1 - v0) / (u1 - u0) / shape), o = new Uint8ClampedArray(W * H * 4), {width:w, height:h, data:d} = im;
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) {
    const u = u0 + (u1 - u0) * (x + .5) / W, v = v0 + (v1 - v0) * (y + .5) / H, z = M[6] * u + M[7] * v + 1, X = Math.min(w - 1.001, Math.max(0, (M[0] * u + M[1] * v + M[2]) / z)), Y = Math.min(h - 1.001, Math.max(0, (M[3] * u + M[4] * v + M[5]) / z));
    const a = X | 0, b = Y | 0, f = X - a, g = Y - b, j = (b * w + a) * 4, k = j + w * 4;
    for (let c = 0; c < 3; c++) o[i + c] = (d[j + c] * (1 - f) + d[j + 4 + c] * f) * (1 - g) + (d[k + c] * (1 - f) + d[k + 4 + c] * f) * g;
    o[i + 3] = 255;
  }
  return new ImageData(o, W, H);
}
// Grey, with uneven light evened out so dark print stands out the same everywhere.
function clean(im, how) {
  const {width:w, height:h, data:d} = im, n = w * h, g = new Float32Array(n), I = new Float64Array((w + 1) * (h + 1)), r = Math.max(8, Math.round(h * .22));
  for (let i = 0; i < n; i++) { const a = d[i * 4], b = d[i * 4 + 1], c = d[i * 4 + 2]; g[i] = how === 'min' ? Math.min(a, b, c) : how === 'max' ? Math.max(a, b, c) : a * .3 + b * .59 + c * .11; }
  for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } }
  const o = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1), mean = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    let v = 150 + (g[y * w + x] - mean) * 1.5; if (how === 'max') v = 300 - v; const i = (y * w + x) * 4; o[i] = o[i + 1] = o[i + 2] = v; o[i + 3] = 255; }
  return new ImageData(o, w, h);
}
function sheet(im) { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').putImageData(im, 0, 0); return c; }

/* ---------- compare pictures ---------- */
const TW = 26, TH = 36;
function look(d, w, h) { // small colour thumbnail with brightness and contrast evened out
  const o = new Float32Array(TW * TH * 3), n = new Float32Array(TW * TH);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const j = Math.min(TH - 1, y * TH / h | 0) * TW + Math.min(TW - 1, x * TW / w | 0), i = (y * w + x) * 4; for (let c = 0; c < 3; c++) o[j * 3 + c] += d[i + c]; n[j]++; }
  for (let j = 0; j < TW * TH; j++) for (let c = 0; c < 3; c++) o[j * 3 + c] /= n[j] || 1; return o;
}
function alike(a, b) { // best match when nudged a little, -1 to 1
  let best = -1;
  for (let sy = -1; sy <= 1; sy++) for (let sx = -1; sx <= 1; sx++) { let all = 0;
    for (let c = 0; c < 3; c++) { let n = 0, A = 0, B = 0, AA = 0, BB = 0, AB = 0;
      for (let y = 1; y < TH - 1; y++) for (let x = 1; x < TW - 1; x++) { const p = a[((y + sy) * TW + x + sx) * 3 + c], q = b[(y * TW + x) * 3 + c]; n++; A += p; B += q; AA += p * p; BB += q * q; AB += p * q; }
      all += (AB - A * B / n) / Math.sqrt(Math.max(1, (AA - A * A / n) * (BB - B * B / n))); }
    best = Math.max(best, all / 3); }
  return best;
}
const views = (im, Qs) => Qs.map(Q => { const f = flat(im, Q, [0, 0, 1, 1], TW * 6); return look(f.data, f.width, f.height); });
const seen = new Map();
function picture(url) { // null when there is no picture to compare
  if (!seen.has(url)) seen.set(url, new Promise(ok => { const i = new Image(), t = setTimeout(() => ok(null), 9000); i.crossOrigin = 'anonymous'; i.onerror = () => { clearTimeout(t); ok(null); }; i.onload = () => { clearTimeout(t); try { const c = document.createElement('canvas'); c.width = TW * 6; c.height = TH * 6; const g = c.getContext('2d', {willReadFrequently:true}); g.drawImage(i, 0, 0, c.width, c.height); ok(look(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height)); } catch { ok(null); } }; i.src = url; }));
  return seen.get(url);
}
async function match(mine, url) { const p = url && await picture(url); return p ? Math.max(...mine.map(m => alike(m, p))) : null; }

/* ---------- read print ---------- */
function load(tell) {
  return worker ||= (async () => {
    if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = DIR + 'tesseract.min.js'; s.onload = ok; s.onerror = () => { s.remove(); no(Error("Couldn't get the card reader. Check your connection and try again.")); }; document.head.append(s); });
    const w = await Tesseract.createWorker('eng', 1, {workerPath:DIR + 'worker.min.js', corePath:DIR.replace(/\/$/, ''), langPath:DIR.replace(/\/$/, ''), workerBlobURL:false, cacheMethod:'none', gzip:true, logger:m => last && last(m), errorHandler:() => {}});
    return w;
  })().catch(e => { worker = null; throw e instanceof Error ? e : Error("The card reader wouldn't start. Check your connection and try again."); });
}
async function read(img, psm) {
  const w = await load(); await w.setParameters({tessedit_pageseg_mode:String(psm), user_defined_dpi:'300', preserve_interword_spaces:'1'});
  const r = await w.recognize(sheet(img), {}, {text:true, blocks:false}); return (r.data.text || '').trim();
}
// Reads strip after strip, best guess at the card first, until check(...) says it has found the card.
const LEFT = [.02, .935, .36, .98], RIGHT = [.64, .935, .98, .98], FOOT = [.02, .90, .98, .985], TOP = [.02, .025, .98, .125], NAME = [.05, .03, .78, .105], FULL = [0, 0, 1, 1];
const PASSES = [[['n', LEFT, 900, 11, 'grey'], ['t', TOP, 1200, 11, 'grey'], ['n', RIGHT, 900, 11, 'grey']], [['n', [.1, .938, .36, .976], 900, 7, 'grey'], ['n', FOOT, 1400, 11, 'max'], ['t', NAME, 1000, 7, 'grey'], ['n', [.1, .938, .36, .976], 900, 7, 'max'], ['t', TOP, 1200, 11, 'max'], ['n', FOOT, 1800, 11, 'grey']]];
async function scan(canvas, found, check, between, stopped) {
  const im = pixels(canvas), {width:w, height:h} = canvas, best = [], sum = () => ({n:best.flatMap(b => b.n), t:best.flatMap(b => b.t), Q:tries[0]});
  const whole = [[0, 0], [w, 0], [w, h], [0, h]], spin = Q => [Q[2], Q[3], Q[0], Q[1]], tries = [...found]; if (!tries.length) tries.push(whole);
  const go = async (Q, pass, into) => { for (const [k, box, W, psm, how] of pass) { if (stopped && stopped()) return; const text = await read(clean(flat(im, Q, box, W), how), psm); into[k].push(...text.split('\n').map(x => x.trim()).filter(Boolean)); } };
  const pairs = PASSES.map((p, i) => [p, i ? tries : [...tries, spin(tries[0])]]); // the second look at pass one is for a card that is upside down
  for (const [pass, Qs] of pairs) { for (const Q of Qs) {
    const got = {n:[], t:[], Q}; await go(Q, pass, got); if (stopped && stopped()) return null;
    const old = best.find(b => b.Q === Q); if (old) { old.n.push(...got.n); old.t.push(...got.t); } else best.push(got);
    if (await check(old || got)) return old || got;
  } if (await between(sum())) return sum(); if (stopped && stopped()) return null; }
  // no clear edges: read the whole picture
  if (tries[0] !== whole) { const text = (await read(clean(flat(im, whole, FULL, Math.min(1800, w), w / h), 'grey'), 11)).split('\n').filter(Boolean), got = {n:text, t:text, Q:tries[0]}; if (stopped && stopped()) return null; best.push(got); if (await check(got)) return got; }
  await between(sum()); return sum();
}
window.CardPhoto = {scan, views, match, open, pixels, corners, flat, clean, sheet, load, read, RATIO, listen:f => { last = f; }};
})();
