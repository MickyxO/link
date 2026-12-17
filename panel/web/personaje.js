// Link en 8 bits: cada cuadro se dibuja en una cuadrícula de píxeles con 4 colores.
export const ANCHO = 184, ALTO = 120, FPS = 12;
export const COLORES = [null, '#0E0E0E', '#EEE0CB', '#DA572A', '#88837B'];
const N = 1, C = 2, O = 3, G = 4, OX = 46, OY = 22; // negro, crema, naranja, gris
const SUELO = 95;

// Contorno tomado de la ilustración original. El tercer valor marca las puntas que se mueven.
const CUERPO = [[46,0,1],[49,12],[51,16],[58,13],[65,11,1],[65,18],[69,19],[73,21,1],[71,27],[75,31],[79,34,1],[73,37],[74,42],[73,47,1],[69,48],[68,53],[62,55],[61,60],[58,63],[55,59],[50,64],[45,65],[38,65],[35,60],[32,62],[28,60],[25,56],[25,51],[18,51,1],[22,44],[9,40,1],[26,30],[18,18,1],[27,17],[36,18],[40,9]];
const BOTA = ['...OOOOOOOOOOOOO........','...OOOOOOOOOOOOO........','...OOOOOOOOOOOOO........','...OO##OOOOOOOOO........','...OO##OOOOOOOO.........','...OO##OOOOOOOO.........','...OO##OOOOOOOO.........','..OOO##OOOOOOOO.........','..OOO##OOOOOOOO.........','..OOO##OOOOOOOO.........','..OOOOOOOOOOOOO.........','.OOOOOOOOOOOOOOOOOOOO...','.OOOOOOOOOOOOOOOOOOOOOO.','.OOOOOOOOOOOOOOOOOOOOOOO','OOOOOOOOOOOOOOOOOOOOOOOO','OOOOOOOOOOOOOOOOOOOOOOOO','OOOOOOOOOOOOOOOOOOOOOOOO','OOOOOOOOOOOOOOOOOOOOOOOO','nnnnnnnnnnnnnnnnnnnnnnnn','nnnnnnnnnnnnnnnnnnnnnnnn','gggggggggggggggggggggggg','gggggggggg..gggggg.ggggg','ggggg..gg...gg..gg.ggggg'];
const PUNO = ['..##.###.....','..####..##...','######n.####.','####n##n#####','.##n######n##','.##n########.','..##########.','....#######..','.....#####...','......###....'];
const PALMA = ['...##..##....','..###.####...','..###.####.##','..###.####.##','#..##.###.###','##..#######..','###########..','.##########..','..########...','...######....'];
const TONO = { '#': C, O, g: G, n: N };

export function lienzo() {
  const d = new Uint8Array(ANCHO * ALTO);
  const p = (x, y, c) => { x = Math.round(x) + OX; y = Math.round(y) + OY; if (x >= 0 && y >= 0 && x < ANCHO && y < ALTO) d[y * ANCHO + x] = c; };
  const linea = (a, b, c, g = 2) => {
    let x0 = Math.round(a[0]), y0 = Math.round(a[1]); const x1 = Math.round(b[0]), y1 = Math.round(b[1]);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1; let e = dx + dy;
    for (;;) { for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) p(x0 + i, y0 + j, c); if (x0 === x1 && y0 === y1) break; const q = 2 * e; if (q >= dy) { e += dy; x0 += sx; } if (q <= dx) { e += dx; y0 += sy; } }
  };
  const poli = (v, c) => {
    const ys = v.map((q) => q[1]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) {
      const xs = [];
      for (let i = 0; i < v.length; i++) { const a = v[i], b = v[(i + 1) % v.length]; if ((a[1] <= y) !== (b[1] <= y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1])); }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.round(xs[i]); x <= xs[i + 1]; x++) p(x, y, c);
    }
  };
  const elipse = (cx, cy, rx, ry, ang, c, si = () => true) => {
    const R = Math.max(rx, ry) + 1, s = Math.sin(ang), k = Math.cos(ang);
    for (let y = Math.floor(cy - R); y <= cy + R; y++) for (let x = Math.floor(cx - R); x <= cx + R; x++) {
      const u = (x - cx) * k + (y - cy) * s, w = (y - cy) * k - (x - cx) * s;
      if ((u / rx) ** 2 + (w / ry) ** 2 <= 1 && si(x, y)) p(x, y, c);
    }
  };
  // Sprite con giro; el halo negro lo separa de lo que tiene detrás.
  const sprite = (s, cx, cy, px, py, ang = 0, espejo = false, halo = true) => {
    const h = s.length, w = s[0].length, R = Math.ceil(Math.hypot(w, h)) + 2, si = Math.sin(-ang), co = Math.cos(-ang), out = [];
    const ver = (x, y) => { const u = x * co - y * si + px, v = x * si + y * co + py, i = Math.round(espejo ? 2 * px - u : u), j = Math.round(v); return TONO[s[j]?.[i]] || 0; };
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) { const c = ver(x, y); if (c) out.push([x, y, c]); }
    if (halo) for (const [x, y] of out) for (const [i, j] of [[1,0],[-1,0],[0,1],[0,-1]]) p(cx + x + i, cy + y + j, N);
    for (const [x, y, c] of out) p(cx + x, cy + y, c);
  };
  return { d, p, linea, poli, elipse, sprite };
}

const tubo = (L, a, b, w) => {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l * w, ny = (b[0] - a[0]) / l * w;
  L.poli([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]], N);
  for (const s of [1, -1]) L.linea([a[0] + nx * s, a[1] + ny * s], [b[0] + nx * s, b[1] + ny * s], C);
};

export function pintar(L, q) {
  const { x = 0, y = 0, sx = 1, sy = 1, giro = 0, onda = 0, caida = 0, erizo = 0, f = 0 } = q;
  const s = Math.sin(giro), k = Math.cos(giro);
  const T = (a, b) => { const u = (a - 46) * sx, v = (b - 62) * sy; return [46 + u * k - v * s + x, 62 + u * s + v * k + y]; };
  const v = CUERPO.map(([a, b, punta], i) => {
    if (!punta) return T(a, b);
    const r = 1 + erizo, w = Math.sin(f * 0.52 + i * 1.7) * onda;
    return T(46 + (a - 46) * r + w, 36 + (b - 36) * r + caida * (b < 30 ? 1 : 0.6) + w * 0.6);
  });
  for (const d of q.atras || []) d(L, T);
  if (q.mano2?.atras) brazo(L, T, q.mano2, [64, 45], true);
  L.poli(v, N);
  v.forEach((a, i) => L.linea(a, v[(i + 1) % v.length], C));
  for (const [pie, cad] of [[q.pieB, q.cadera?.[1] || [60, 59]], [q.pieA, q.cadera?.[0] || [41, 63]]]) {
    const h = T(...cad), a = pie.ang || 0, t = [pie.x - Math.sin(a) * 1, pie.y + 1];
    tubo(L, h, t, 3.5);
    L.sprite(BOTA, pie.x, pie.y, 9, 0, a);
  }
  ojos(L, T, q);
  if (q.mano) brazo(L, T, q.mano, [34, 50], false);
  if (q.mano2 && !q.mano2.atras) brazo(L, T, q.mano2, [64, 45], true);
  for (const d of q.frente || []) d(L, T);
}
function brazo(L, T, m, hombro, der) {
  const h = T(...hombro); tubo(L, h, [m.x, m.y], 2.6);
  L.sprite(m.abierta ? PALMA : PUNO, m.x, m.y, 6, 5, m.ang || 0, der !== Boolean(m.espejo));
}
function ojos(L, T, q) {
  const [mx, my] = q.mira || [3.5, -4.5], par = q.parpado || 0;
  for (const [cx, cy, rx, ry, a, m] of [[60.5, 29.5, 7.2, 8.6, -0.25, 0.85], [48, 35, 8.4, 9.2, 0, 1]]) {
    const [ex, ey] = T(cx, cy);
    L.elipse(ex, ey, rx + 1.2, ry + 1.2, a, N);
    if (q.ojo === 'cerrado' || (par >= 1 && !q.ojo)) { for (let i = -6; i <= 6; i++) { const yy = ey + 4 - (i * i) / 9; L.p(ex + i, yy, C); L.p(ex + i, yy - 1, C); } continue; }
    if (q.ojo === 'feliz') { for (let i = -6; i <= 6; i++) { const yy = ey - 4 + (i * i) / 5; for (let g = 0; g < 3; g++) L.p(ex + i, yy + g, C); } continue; }
    const tope = ey - ry + 2 * ry * par;
    L.elipse(ex, ey, rx, ry, a, C, (_, yy) => yy >= tope);
    if (q.ojo === 'mareo') { for (let i = -3; i <= 3; i++) for (const g of [0, 1]) { L.p(ex + i + g, ey + i, N); L.p(ex + i + g, ey - i, N); } continue; }
    const ux = Math.round(ex + mx * m), uy = Math.round(ey + my * m);
    L.elipse(ux, uy, 3.3, 3.5, 0, N, (_, yy) => yy >= tope);
    if (uy - 2 >= tope) for (const [i, j] of [[1, -3], [1, -2], [2, -2], [1, -1]]) L.p(ux + i, uy + j, C);
  }
}

// ---------- Movimiento ----------
const seno = (f, n, d = 0) => Math.sin((f / n + d) * Math.PI * 2);
const suave = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
const mezcla = (a, b, t) => a + (b - a) * t;
const parado = () => ({ pieA: { x: 36, y: 72 }, pieB: { x: 62, y: 72 } });
const mano0 = { x: 25, y: 62 };
// Giro de la bota apoyada en el talón (la punta sube).
const punta = (x, ang) => { const px = -8, py = 22, c = Math.cos(ang), s = Math.sin(ang); return { x: x + px - (px * c - py * s), y: 72 + py - (px * s + py * c), ang }; };
const paso = (t, largo, alto, c) => {
  t = ((t % 1) + 1) % 1;
  if (t < 0.5) return { x: c + largo * (1 - 4 * t), y: 72, ang: t < 0.08 ? -0.22 : 0 };
  const u = (t - 0.5) * 2; return { x: c - largo + 2 * largo * suave(u), y: 72 - Math.sin(u * Math.PI) * alto, ang: u < 0.45 ? 0.55 * Math.sin(u / 0.45 * Math.PI) : -0.6 * Math.sin((u - 0.45) / 0.55 * Math.PI) };
};
const caminar = (f, n, largo = 11, alto = 9) => {
  const t = f / n, b = Math.abs(Math.sin(t * Math.PI * 2));
  return { f, pieA: paso(t, largo, alto, 42), pieB: paso(t + 0.5, largo, alto, 54), cadera: [[43, 62], [54, 60]], y: -3 - Math.round(b * 3), giro: 0.03 + 0.03 * seno(f, n), onda: 1.2,
    mano: { x: 25 + 5 * seno(f, n, 0.25), y: 61 - 2 * b, ang: 0.3 * seno(f, n, 0.25) } };
};
const texto = (L, x, y, filas, c) => filas.forEach((r, j) => [...r].forEach((k, i) => k === '#' && L.p(x + i, y + j, c)));
const Z = ['#####', '...#.', '..#..', '.#...', '#####'], z = ['####', '..#.', '.#..', '####'];
const ESTRELLA = ['..#..', '.###.', '#####', '.###.', '..#..'];

// ---------- Escenario: objetos en los mismos 4 colores. "y" es la base del objeto ----------
const rect = (L, x, y, w, h, c) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) L.p(x + i, y + j, c); };
const marco = (L, x, y, w, h, c = C, g = 2, dentro = N) => { rect(L, x + 1, y, w - 2, h, c); rect(L, x, y + 1, w, h - 2, c); rect(L, x + g, y + g, w - 2 * g, h - 2 * g, dentro); };
const dib = (L, x, y, filas, c) => filas.forEach((r, j) => [...r].forEach((k, i) => TONO[k] && L.p(x + i, y + j, c && k === '#' ? c : TONO[k])));
const piso = (L, a, b) => { for (let x = a; x < b; x++) if ((x * 7 + 300) % 23 > 3) L.p(x, SUELO + 1, G); };
const suelo = (f, v) => (L) => { for (let i = 0; i < 10; i++) { const a = ((i * 24 - Math.round(f * v)) % 240 + 240) % 240 - 60; for (let j = 0; j < (i % 2 ? 9 : 5); j++) L.p(a + j, SUELO + 1, G); } };
const VISTO = ['.....#', '....##', '#..##.', '####..', '.##...'], TACHE = ['##...##', '.##.##.', '..###..', '..###..', '.##.##.', '##...##'];
const LETRAS = { L: ['##...', '##...', '##...', '##...', '##...', '##...', '#####'], I: ['####', '.##.', '.##.', '.##.', '.##.', '.##.', '####'], N: ['##..##', '###.##', '######', '##.###', '##..##', '##..##', '##..##'], K: ['##..##', '##.##.', '####..', '###...', '####..', '##.##.', '##..##'],
  '¿': ['..##..', '......', '..##..', '.##...', '##....', '##..##', '.####.'], '?': ['.####.', '##..##', '....##', '...##.', '..##..', '......', '..##..'], S: ['.####.', '##..##', '##....', '.####.', '....##', '##..##', '.####.'] };
const palabra = (L, x, y, t, c) => { for (let l of t) { if (l === 'Í') { l = 'I'; rect(L, x + 2, y - 3, 2, 1, c); rect(L, x + 1, y - 2, 2, 1, c); } dib(L, x, y, LETRAS[l], c); x += LETRAS[l][0].length + 2; } };
const CODIGO = [[0, 8, O], [3, 12, C], [3, 7, G], [6, 10, C], [3, 5, O], [0, 9, G]];
function monitor(L, x, y, modo = 'apagado', f = 0, t = C) {
  rect(L, x + 12, y - 4, 8, 3, t); rect(L, x + 8, y - 2, 16, 2, t); marco(L, x, y - 28, 32, 24, t);
  if (modo === 'codigo') for (let i = 0; i < 4; i++) { const [a, w, c] = CODIGO[(i + Math.floor(f / 10)) % 6]; rect(L, x + 5 + a, y - 23 + i * 4, i === 3 ? Math.min(w, 1 + f % 10 * 2) : w, 2, c); }
  if (modo === 'error') { rect(L, x + 3, y - 25, 26, 18, f % 8 < 5 ? O : N); dib(L, x + 12, y - 19, TACHE); }
}
const mesa = (L, x, y, w, c = C) => { rect(L, x + 3, y - 20, 2, 20, c); rect(L, x + w - 5, y - 20, 2, 20, c); rect(L, x, y - 22, w, 3, c); };
const teclado = (L, x, y, f = 0, usa = false) => { rect(L, x, y - 3, 13, 3, G); if (usa) L.p(x + 1 + (f * 5) % 11, y - 3, O); };
const servidor = (L, x, y, f = 0, vivo = true, c = C) => { marco(L, x, y - 48, 22, 48, c); for (let i = 0; i < 5; i++) { rect(L, x + 4, y - 43 + i * 8, 9, 2, G); rect(L, x + 4, y - 40 + i * 8, 14, 1, G); rect(L, x + 16, y - 43 + i * 8, 2, 2, vivo && (f + i * 5) % 12 < 8 ? O : G); } };
const herramientas = (L, x, y) => { L.linea([x + 14, y - 16], [x + 19, y - 24], C); rect(L, x + 17, y - 27, 6, 4, G); marco(L, x + 6, y - 17, 11, 6); rect(L, x, y - 13, 24, 13, O); rect(L, x, y - 9, 24, 1, N); rect(L, x + 10, y - 11, 4, 5, C); };
const planta = (L, x, y, f = 0, c = C, m = O) => { const w = Math.round(seno(f, 36)); for (const [a, b] of [[-6, -20], [-1, -25], [5, -21], [8, -15], [-8, -14]]) L.linea([x + 7, y - 9], [x + 7 + a + (b < -18 ? w : 0), y + b], c); rect(L, x + 1, y - 10, 13, 3, m); rect(L, x + 3, y - 7, 9, 7, m); };
const caja = (L, x, y, w, h, c = G) => { marco(L, x, y - h, w, h, c); L.linea([x + 2, y - h + 2], [x + w - 4, y - 4], c); };
const taza = (L, x, y, f) => { marco(L, x + 7, y - 7, 6, 6); rect(L, x, y - 9, 10, 9, C); rect(L, x, y - 5, 10, 2, O); for (let j = 0; j < 9; j++) if ((j + f) % 12 < 8) for (const d of [2, 6]) L.p(x + d + Math.round(Math.sin((j + f / 2) * 0.9)), y - 12 - j, G); };
const CHISPA = ['....#....', '....#....', '...###...', '..#####..', '#########', '..#####..', '...###...', '....#....', '....#....'];
const reloj = (L, x, y, f) => { L.elipse(x, y, 13, 13, 0, C); L.elipse(x, y, 11, 11, 0, N); for (const [a, b] of [[0, -9], [9, 0], [0, 9], [-9, 0]]) L.p(x + a, y + b, G); const m = Math.floor(f / 3) / 12 * Math.PI * 2; L.linea([x, y], [x + 7 * Math.sin(m), y - 7 * Math.cos(m)], C, 1); L.linea([x, y], [x + 4, y + 2], O, 2); };
const globo = (L, x, y, t) => { marco(L, x, y, 36, 19); L.linea([x + 6, y + 18], [x + 1, y + 24], C); L.linea([x + 12, y + 18], [x + 2, y + 24], C); rect(L, x + 7, y + 17, 5, 2, N); palabra(L, x + 5, y + 7, t, O); };
const trofeo = (L, x, y) => { rect(L, x + 1, y - 3, 14, 3, C); rect(L, x + 6, y - 8, 4, 5, O); marco(L, x - 3, y - 21, 22, 9, O); rect(L, x + 1, y - 23, 14, 12, O); rect(L, x + 3, y - 11, 10, 3, O); rect(L, x + 4, y - 20, 2, 6, C); };
const cactus = (L, x, y, c = G) => { rect(L, x + 6, y - 26, 5, 26, c); rect(L, x, y - 18, 3, 8, c); rect(L, x, y - 12, 7, 3, c); rect(L, x + 14, y - 22, 3, 9, c); rect(L, x + 10, y - 15, 7, 3, c); };
const pasar = (f, v, x) => ((x - Math.round(f * v)) % 288 + 288) % 288 - 90;
// Caída con rebote: devuelve cuánto falta para llegar al piso.
const caer = (t) => t < 0 ? null : t < 7 ? -Math.round(125 * (1 - (t / 7) ** 2)) : t < 12 ? -Math.round(5 * Math.sin((t - 7) / 5 * Math.PI)) : 0;
const polvo = (L, x, w, t) => { if (t >= 7 && t < 12) for (const [s, b] of [[-1, x], [1, x + w]]) for (let i = 0; i < 3; i++) rect(L, b + s * (2 + i * 3 + t - 7), SUELO - 1 - i * 2 - (t - 7), 2, 2, i ? G : C); };

const golpe = (L, v) => { for (const [a, b, c, d] of v) L.linea([a, b], [c, d], O, 1); };
// Martillo: la mano lo agarra del extremo del mango; "a" es su giro.
const martillo = (L, x, y, a) => {
  const c = Math.cos(a), s = Math.sin(a), T = (u, v) => [x + u * c - v * s, y + u * s + v * c];
  const caja4 = (u0, v0, u1, v1, col) => L.poli([T(u0, v0), T(u1, v0), T(u1, v1), T(u0, v1)], col);
  caja4(-5, -2.6, 16, 2.6, N); caja4(-4, -1.2, 16, 1.2, O); caja4(13, -8, 23, 8, N); caja4(14, -7, 22, 7, C); caja4(14, 3, 22, 4.4, G);
};
const letrero = (L, g) => { const luz = g > 6 && ![8, 9, 12].includes(g); rect(L, 112, 52, 3, 43, G); marco(L, 94, 32, 40, 21, luz ? O : G); palabra(L, 100, 39, 'LINK', luz ? C : G); if (luz && g < 20) for (const [a, b, c, d] of [[90, 30, 87, 27], [137, 30, 134, 27], [114, 28, 114, 24]]) L.linea([a, b], [c, d], O, 1); };
const engrane = (L, x, y, r, ang, c) => { L.elipse(x, y, r, r, 0, c); for (let i = 0; i < 6; i++) { const a = ang + i * Math.PI / 3; rect(L, Math.round(x + (r + 1) * Math.cos(a)) - 1, Math.round(y + (r + 1) * Math.sin(a)) - 1, 3, 3, c); } L.elipse(x, y, r * 0.4, r * 0.4, 0, N); };
export const ESTADOS = {
  entrada: { nombre: 'Entra y saluda', cuando: 'Abres el panel', n: 72, pose(f) {
    if (f < 30) { const q = caminar(f, 10); const dx = Math.round(-110 + 110 * f / 30); q.x = dx; for (const p of [q.pieA, q.pieB, q.mano]) p.x += dx; q.atras = [(L) => { piso(L, -46, 138); planta(L, -38, 95, f); letrero(L, 0); }]; return q; }
    const g = f - 30, u = suave(g / 5) * (1 - suave((g - 32) / 6));
    return { f, ...parado(), y: g < 3 ? 2 : 0, sy: g < 3 ? 0.95 : 1, giro: -0.05 * u, onda: 0.6, mira: u > 0.3 ? [0, 0] : undefined, parpado: g === 20 ? 1 : 0, mano: { ...mano0 },
      atras: [(L) => { piso(L, -46, 138); planta(L, -38, 95, f); letrero(L, g); }],
      mano2: u > 0.05 ? { x: mezcla(70, 88, u) + 4 * u * seno(g, 8), y: mezcla(52, 24, u), abierta: true, ang: 0.35 * u * seno(g, 8) } : null };
  } },
  reposo: { nombre: 'En reposo', cuando: 'No hay nada pendiente', n: 72, pose(f, o = {}) {
    const r = seno(f, 36); const mira = o.mira || (f < 30 ? [3.5, -4.5] : f < 48 ? [-4, 0] : f < 66 ? [0, 0.5] : [3.5, -4.5]);
    const p = [27, 48, 51, 68].includes(f) ? 1 : [26, 28, 47, 49, 67, 69].includes(f) ? 0.5 : 0;
    return { f, ...parado(), y: r > 0.3 ? -1 : 0, sy: 1 + 0.012 * r, onda: 0.7, mira, parpado: p, ojo: p === 1 ? 'cerrado' : undefined, mano: { x: 25, y: 62 + (r > 0 ? -1 : 0) },
      atras: [(L) => { piso(L, -46, 138); planta(L, -36, 95, f); caja(L, 98, 95, 26, 22, C); taza(L, 105, 73, f); }] };
  } },
  dormido: { nombre: 'Dormido', cuando: 'Lleva rato sin actividad', n: 48, pose(f) {
    const r = seno(f, 48);
    return { f, ...parado(), y: 4 - Math.round(r), sy: 0.95 + 0.025 * r, sx: 1.02, giro: 0.07, caida: 4, ojo: 'cerrado', mano: { x: 26, y: 67 - Math.round(r) },
      atras: [(L) => { piso(L, -46, 138); L.elipse(-26, 0, 12, 12, 0, C, (x, y) => (x + 20) ** 2 + (y + 4) ** 2 > 121); [[-40, 26], [-8, 24], [2, -14], [112, -10], [128, 18], [106, 34]].forEach(([a, b], i) => { if ((f + i * 8) % 48 < 36) { L.p(a, b, C); if (i % 2) for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) L.p(a + u, b + v, G); } }); mesa(L, 92, 95, 42); monitor(L, 98, 73); if (f % 24 < 12) rect(L, 125, 67, 2, 1, O); }],
      frente: [(L) => [0, 16, 32].forEach((d) => { const t = (f + d) % 48; if (t < 40) texto(L, 78 + Math.round(t / 4 + 2 * seno(t, 20)), 18 - Math.round(t / 1.3 * 0.9), t < 16 ? z : Z, t < 32 ? C : G); })] };
  } },
  preparando: { nombre: 'Prepara su equipo', cuando: 'Se prepara un encargo', n: 96, pose(f) {
    const cae = [[4, 92, 42, (L, y) => mesa(L, 92, y, 42)], [15, 102, 32, (L, y, on) => monitor(L, 101, y - 22, on ? 'codigo' : 'apagado', f)], [25, -44, 22, (L, y, on) => servidor(L, -44, y, f, on)], [35, -19, 24, (L, y) => herramientas(L, -19, y)], [44, 90, 13, (L, y, on) => teclado(L, 87, y - 22, f, on)]];
    const on = f >= 56, fin = f >= 90, ult = cae.filter(([t]) => f >= t - 2).at(-1), t = ult ? f - ult[0] : -9, der = !ult || ult[1] > 40, golpe = t === 7 || t === 8;
    const atras = [(L) => { piso(L, -46, 138); if (fin && f % 2) return; for (const [t0, x, w, d] of cae) { const c = caer(f - t0); if (c !== null) { d(L, SUELO + c, on); if (x !== 90 && x !== 102) polvo(L, x, w, f - t0); } } }];
    if (on && !fin) { const k = f % 4 < 2; return { f, ...parado(), x: 4, y: k ? 1 : 0, giro: 0.06, onda: 0.5, mira: [4.5, 0.5], ojo: f < 64 ? 'feliz' : undefined, parpado: f === 78 ? 1 : 0, mano: { x: 29, y: 62 }, mano2: { x: 92, y: k ? 66 : 69, ang: -0.2 }, atras,
      frente: [(L) => { if (f < 64) for (const [a, b, c, d] of [[99, 42, 96, 39], [117, 40, 117, 36], [135, 42, 137, 39]]) L.linea([a, b], [c, d], O, 1); }] }; }
    const s = f > 2 && f < 54, arriba = t < 4;
    return { f, ...parado(), y: golpe ? -3 : 0, giro: s ? (der ? 0.04 : -0.06) : 0, onda: golpe ? 2 : 0.6, mira: !s ? [3.5, -4.5] : [der ? 4.2 : -4.2, arriba ? -4 : 2.5], mano: s && !der ? { x: 8, y: 38, abierta: true, ang: -0.4 } : { ...mano0 }, mano2: s && der ? { x: 84, y: 34, abierta: true, ang: 0.4 } : { x: 78, y: 54 }, atras };
  } },
  trabajando: { nombre: 'Camina sin parar', cuando: 'Gemini está trabajando', n: 72, pose: (f) => ({ ...caminar(f, 12), atras: [suelo(f, 4), (L) => { servidor(L, pasar(f, 4, 10), 95, f, true, G); planta(L, pasar(f, 4, 70), 95, 0, G, G); const m = pasar(f, 4, 120); mesa(L, m, 95, 42, G); monitor(L, m + 5, 73, 'codigo', f, G); caja(L, pasar(f, 4, 205), 95, 24, 20); caja(L, pasar(f, 4, 222), 95, 18, 14); }],
    frente: [(L) => { const a = 100 + Math.round(4 * seno(f, 36)), b = 8 + Math.round(5 * seno(f, 24)); dib(L, a, b, CHISPA, O); [[-7, 5], [-13, 8], [-19, 6]].forEach(([x, y], i) => { if ((f + i * 2) % 6 < 4) L.p(a + x, b + y, i ? G : C); }); }] }) },
  pensando: { nombre: 'Se le prende el foco', cuando: 'Claude está analizando', n: 84, pose(f) {
    // Se rasca la barbilla mirando hacia arriba; en su nube giran dos engranes hasta que se prende el foco.
    const idea = f >= 56, salto = idea && f < 64 ? -Math.round(3 * Math.sin((f - 56) / 8 * Math.PI)) : 0, rasca = !idea && (f % 12) < 6;
    return { f, ...parado(), y: salto, giro: idea ? 0.06 : -0.04 + 0.02 * seno(f, 24), onda: idea ? 1 : 0.4, mira: idea ? [3, -2] : [3.5, -5.5], ojo: idea && f > 62 ? 'feliz' : undefined,
      mano: idea ? { x: 18, y: 50, abierta: true, ang: -0.3 } : { ...mano0 }, mano2: idea ? { x: 84, y: 38, ang: -0.9 } : { x: 70, y: rasca ? 52 : 54, ang: -0.7 },
      atras: [(L) => { piso(L, -46, 138); for (let i = 0; i < 3; i++) rect(L, -40, 91 - i * 6, 22 - i * 3, 5, i === 1 ? O : i ? G : C); }],
      frente: [(L) => {
        [[80, 16, 2], [87, 10, 3]].forEach(([x, y, r], i) => { if (f >= i * 3) { L.elipse(x, y, r + 1, r + 1, 0, N); L.elipse(x, y, r, r, 0, C); L.elipse(x, y, r - 1.2, r - 1.2, 0, N); } });
        if (f < 6) return;
        const cx = 114, cy = 6;
        for (const [x, y, r] of [[100, 6, 8], [110, -1, 9], [123, 0, 9], [129, 8, 8], [116, 12, 9], [104, 12, 7]]) L.elipse(x, y, r + 2, r + 2, 0, C);
        for (const [x, y, r] of [[100, 6, 8], [110, -1, 9], [123, 0, 9], [129, 8, 8], [116, 12, 9], [104, 12, 7]]) L.elipse(x, y, r, r, 0, N);
        if (!idea) { engrane(L, cx - 6, cy + 2, 6, f * 0.3, C); engrane(L, cx + 8, cy - 2, 4.5, -f * 0.4 + 0.3, O); }
        else { const luz = f < 58 ? f % 2 : 1, col = luz ? O : G; L.elipse(cx, cy - 2, 7, 7, 0, col); rect(L, cx - 3, cy + 4, 7, 3, col); rect(L, cx - 3, cy + 8, 7, 2, G); rect(L, cx - 2, cy + 11, 5, 1, G); if (luz) { rect(L, cx - 4, cy - 6, 2, 3, C); for (const [a, b, c, d] of [[cx - 11, cy - 7, cx - 14, cy - 10], [cx + 11, cy - 7, cx + 14, cy - 10], [cx - 12, cy, cx - 16, cy], [cx + 12, cy, cx + 16, cy]]) L.linea([a, b], [c, d], O, 1); } }
      }] };
  } },
  revisando: { nombre: 'Mira con la lupa', cuando: 'Falta que Claude revise', n: 48, pose(f) {
    const a = seno(f, 48), lx = 60 + Math.round(13 * a), ly = 32 + Math.round(3 * seno(f, 24));
    return { f, ...parado(), x: Math.round(2 * a), giro: 0.05 * a, onda: 0.5, mira: [5 * a, 1], atras: [(L) => { piso(L, -46, 138); for (let i = 0; i < 6; i++) { const d = i % 2 * 2; rect(L, -38 + d, 92 - i * 4, 26, 3, i === 5 ? O : i % 2 ? G : C); } marco(L, 96, 26, 36, 46); rect(L, 102, 72, 2, 23, C); rect(L, 124, 72, 2, 23, C); for (let i = 0; i < 4; i++) { const y = 32 + i * 10; rect(L, 112, y + 1, [14, 10, 15, 8][i], 2, G); if (f >= 6 + i * 9) dib(L, 102, y - 1, VISTO, O); else marco(L, 102, y - 1, 5, 5, G, 1); } }], mano: { ...mano0 }, mano2: { x: lx + 17, y: ly + 20, ang: -0.3 },
      frente: [(L) => { L.linea([lx + 8, ly + 9], [lx + 15, ly + 17], O, 4); L.elipse(lx, ly, 14, 14, 0, N); L.elipse(lx, ly, 13, 13, 0, O); L.elipse(lx, ly, 10.5, 10.5, 0, C);
        const ux = lx + Math.round(3 * a), uy = ly + 1; L.elipse(ux, uy, 5.4, 5.6, 0, N); for (const [i, j] of [[2, -5], [2, -4], [3, -4], [2, -3], [3, -3], [2, -2]]) L.p(ux + i, uy + j, C); }] };
  } },
  esperando: { nombre: 'Te espera con la bota', cuando: 'Hace falta tu sí', n: 36, pose(f) {
    const t = f % 9, sube = f < 27 && t > 1 && t < 7, golpe = f < 27 && (t === 7 || t === 8);
    return { f, pieA: { x: 34, y: 72 }, pieB: punta(66, sube ? -0.36 : 0), y: golpe ? 1 : 0, onda: 0.5, mira: [0, 0.5], parpado: f === 31 ? 1 : 0.22, ojo: f === 31 ? 'cerrado' : undefined, mano: { x: 24, y: 60 }, mano2: { x: 77, y: 56, ang: 0.2 },
      atras: [(L) => { piso(L, -46, 138); reloj(L, -26, 14, f); caja(L, -42, 95, 24, 20); }, (L) => globo(L, 92, f % 18 < 9 ? 8 : 9, '¿SÍ?')],
      frente: [(L) => { if (golpe) for (const [a, b, c, d] of [[85, 91, 89, 89], [86, 95, 91, 95], [84, 87, 86, 84]]) L.linea([a, b], [c, d], O, 1); }] };
  } },
  afinando: { nombre: 'Empareja las piezas', cuando: 'Gemini corrige un job', n: 96, pose(f) {
    // Una pieza del muro quedó salida: la empareja con tres golpecitos y revisa con un ojo entrecerrado. Luego sale otra.
    const col = f < 48 ? 0 : 1, t = f % 48, golpes = [15, 23, 31], dados = golpes.filter((g) => t >= g).length, hit = golpes.some((g) => t >= g && t < g + 2);
    const sale = t < 4 ? Math.round(9 * suave(t / 4)) : [9, 6, 3, 0][dados], cx = 99 + col * 15, techo = 50 - sale;
    const prox = golpes.find((g) => t < g), alza = prox === undefined ? 0 : t < 10 ? suave((t - 4) / 5) : t >= prox - 2 ? (prox - t) / 3 : hit ? 0 : 1;
    const mira = t >= 34, gusto = t >= 40, baja = mira ? suave((t - 34) / 5) : t < 4 ? 1 - suave(t / 4) : 0;
    const hx = mezcla(cx - 18 - 2 * alza, 83, baja), hy = mezcla(techo - 8 - 8 * alza, 56, baja), a = mezcla(-1.1 * alza, -1.35, baja);
    return { f, ...parado(), x: mira && !gusto ? 3 : 0, y: hit ? 1 : 0, giro: mira && !gusto ? 0.09 : 0.04, onda: hit ? 1.4 : 0.5, mira: [4.5, mira ? 2 : 0.5], parpado: mira && !gusto ? 0.45 : 0, ojo: gusto && t < 47 ? 'feliz' : undefined, mano: { ...mano0 }, mano2: { x: hx, y: hy, ang: a * 0.5 },
      atras: [(L) => { piso(L, -46, 138); herramientas(L, -38, 95); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { const x = 92 + c * 15, va = r === 0 && c === col, y = 50 + r * 15 - (va ? sale : 0); const lista = r === 0 && c === col && dados === 3; marco(L, x, y, 15, 15, va ? O : C); if (va && !lista) rect(L, x + 4, y + 4, 7, 7, O); else rect(L, x + 6, y + 6, 3, 3, O); } }],
      frente: [(L) => { martillo(L, hx, hy, a); L.sprite(PUNO, hx, hy, 6, 5, a * 0.5, true); if (hit) golpe(L, [[cx - 9, techo - 3, cx - 13, techo - 6], [cx + 9, techo - 3, cx + 13, techo - 6]]); }] };
  } },
  festejando: { nombre: 'Pone la última pieza', cuando: 'Se integró un job', n: 96, pose(f) {
    // Acomoda la pieza que faltaba, el muro se enciende y se sacude las manos.
    const t = suave((f - 14) / 10), puesta = f >= 24, hit = f >= 24 && f < 28, sac = f >= 42 && f < 60, gusto = f >= 42 && f < 78, va = f >= 82 ? suave((f - 82) / 13) : 0;
    const bx = mezcla(82, 92, t), by = mezcla(24, 50, t) - 8 * Math.sin(t * Math.PI), s = f % 6 < 3 ? 1 : -1;
    const muro = (L, dx, lleno) => { for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { if (r === 0 && c === 0 && !lleno) continue; const luz = lleno && f >= 26 + (r + c) * 3; const x = 92 + c * 15 + dx; if (r === 0 && c === 0) { marco(L, x, 50, 15, 15, O); rect(L, x + 4, 54, 7, 7, O); } else { marco(L, x, 50 + r * 15, 15, 15, luz ? C : G); if (luz) rect(L, x + 6, 56 + r * 15, 3, 3, O); } } };
    const q = { f, ...parado(), y: hit ? 2 : sac && s > 0 ? 1 : 0, giro: !puesta ? 0.03 + 0.05 * t : 0, onda: hit ? 1.8 : 0.6, mira: gusto ? (f > 62 ? [0, 0] : [0, 3]) : puesta ? [4.5, 1] : [4.5, mezcla(-4, 1.5, t)], ojo: f >= 62 && f < 74 ? 'feliz' : undefined, mano: { ...mano0 }, mano2: { x: 82, y: 58 } };
    if (!puesta) q.mano2 = { x: bx - 2, y: by + 13 }; else if (f < 42) q.mano2 = { x: mezcla(90, 82, suave((f - 28) / 8)), y: mezcla(62, 58, suave((f - 28) / 8)) };
    if (va) { const k = suave((f - 84) / 8); q.mano2 = { x: mezcla(82, 80, k), y: mezcla(58, 37, k) }; q.mira = [4.5, mezcla(1, -4, k)]; }
    if (sac) { q.mano = { x: 42, y: 62 + 3 * s }; q.mano2 = { x: 53, y: 61 - 3 * s, abierta: true, ang: 0.4 }; }
    q.atras = [(L) => { piso(L, -46, 138); caja(L, -40, 95, 26, 20); cactus(L, -36, 75); const d = Math.round(70 * va); if (va < 0.5) muro(L, d * 2, puesta); else muro(L, Math.round(140 * (1 - va)), false); }];
    q.frente = [(L) => { const n = !puesta ? [bx, by] : va > 0.5 ? [82, mezcla(-30, 24, (va - 0.5) * 2)] : null; if (n) { marco(L, Math.round(n[0]), Math.round(n[1]), 15, 15, O); rect(L, Math.round(n[0]) + 4, Math.round(n[1]) + 4, 7, 7, O); }
      if (hit) golpe(L, [[92, 48, 88, 44], [101, 46, 101, 41], [110, 48, 114, 44]]); if (sac) for (let i = 0; i < 3; i++) L.p(44 + i * 5, 72 + (f + i * 3) % 9, G); }];
    return q;
  } },
  mareado: { nombre: 'Tropieza y se marea', cuando: 'Algo falló o se cortó', n: 72, pose(f) {
    const escena = (modo) => [(L) => { piso(L, -46, 138); mesa(L, 94, 95, 42); monitor(L, 99, 73, modo, f); const s = modo === 'codigo' ? 0 : 1; L.linea([115, 73], [115, 93], G); L.linea([115, 93], [92, 93], G); L.linea([92, 93], [86, 88 + 3 * s], G); L.linea([86, 88 + 3 * s], [80, 93], G); L.linea([80, 93], [-30, 93], G); rect(L, -36, 90, 6, 7, O); rect(L, -40, 91, 4, 1, C); rect(L, -40, 94, 4, 1, C); if (s && f % 6 < 3) for (const [a, b, c, d] of [[96, 42, 93, 38], [134, 42, 137, 38], [115, 41, 115, 36]]) L.linea([a, b], [c, d], O, 1); }];
    if (f < 10) { const q = caminar(f, 10); return { ...q, x: -6, atras: escena('codigo') }; }
    if (f < 22) { const t = f - 10, u = t < 5 ? suave(t / 4) : t < 8 ? 1 : 1 - suave((t - 8) / 4);
      return { f, pieA: { x: 34 - 6 * u, y: 72 - 12 * u, ang: 0.9 * u }, pieB: { x: 60, y: 72 }, x: 10 * u, y: 5 * u, giro: 0.42 * u, erizo: 0.06 * u, onda: 1, mira: [0, 3], mano: { x: 18 - 4 * u, y: 60 - 22 * u, abierta: u > 0.5, ang: -0.6 * u }, mano2: { x: 80 + 14 * u, y: 54 + 6 * u, abierta: u > 0.5, ang: 0.9 * u },
        atras: escena(t > 4 ? 'error' : 'codigo'), frente: [(L) => { if (t > 3 && t < 9) for (const [a, b, c, d] of [[86, 90, 91, 86], [88, 95, 94, 95], [80, 86, 82, 81]]) L.linea([a, b], [c, d], O, 1); }] }; }
    const g0 = f - 22, a = seno(g0, 25), x = 3 * a;
    return { f, pieA: { x: 34, y: 72 }, pieB: { x: 64, y: 72 }, x: Math.round(x), y: 2, giro: 0.12 * a, caida: 3, onda: 1, ojo: 'mareo', mano: { x: 20 + x, y: 64 }, mano2: { x: 82 + x, y: 54 - x },
      atras: escena('error'), frente: [(L) => [0, 1, 2].forEach((i) => { const g = (g0 / 25 + i / 3) * Math.PI * 2; texto(L, Math.round(45 + 32 * Math.cos(g) + x), Math.round(-9 + 6 * Math.sin(g)), ESTRELLA, i ? C : O); })] };
  } },
  cansado: { nombre: 'Camina cansado', cuando: 'Queda poco límite', n: 288, pose(f) {
    const q = caminar(f, 24, 7, 4); const t = f % 24;
    return { ...q, y: q.y + 3, sy: 0.97, giro: 0.09, caida: 5, onda: 0.3, parpado: 0.42, mira: [2.5, 2.5], mano: { x: 27 + 2 * seno(f, 24), y: 67 }, atras: [suelo(f, 1), (L) => { cactus(L, pasar(f, 1, 60), 95); cactus(L, pasar(f, 1, 215), 95); caja(L, pasar(f, 1, 140), 95, 16, 9); L.elipse(-24, 8, 10, 10, 0, O); for (let i = 0; i < 8; i++) { const g = i * Math.PI / 4, d = 14 + (f % 12 < 6 ? 0 : 1); L.linea([-24 + d * Math.cos(g), 8 + d * Math.sin(g)], [-24 + (d + 3) * Math.cos(g), 8 + (d + 3) * Math.sin(g)], O, 1); }
        marco(L, 98, 4, 30, 15); rect(L, 128, 8, 3, 7, C); if (f % 12 < 8) rect(L, 101, 7, 5, 9, O); }],
      frente: [(L) => { const yy = 8 + t; if (t < 20) { texto(L, 86, yy, ['.#.', '.#.', '###', '###', '.#.'], C); } const u = (t + 12) % 24; if (u < 18) texto(L, 4, 20 + u, ['#', '#'], C); }] };
  } },
};

export function cuadro(estado, f, opciones) { const L = lienzo(), e = ESTADOS[estado]; pintar(L, e.pose(((f % e.n) + e.n) % e.n, opciones)); return L.d; }