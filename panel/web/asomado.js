// Link asomado: su contorno, sus ojos y sus manos, agarrado del borde inferior de su cuadrito. 1 píxel = 2 px de pantalla.
// Mismos colores y velocidad que personaje.js. Las manos se pintan sobre el borde (fila 33) y un poco por debajo.
export const ANCHO_ASOMADO = 92, ALTO_ASOMADO = 40;
const ANCHO = ANCHO_ASOMADO, ALTO = ALTO_ASOMADO, BORDE = 33;
const N = 1, C = 2, O = 3, G = 4;
const seno = (f, n, d = 0) => Math.sin((f / n + d) * Math.PI * 2);
const suave = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };

function lienzo() {
  const d = new Uint8Array(ANCHO * ALTO);
  // "fuera" permite pintar sobre el borde y por debajo: solo lo usan las manos.
  const p = (x, y, c, fuera) => { x = Math.round(x); y = Math.round(y); if (x >= 0 && y >= 0 && x < ANCHO && y < (fuera ? ALTO : BORDE)) d[y * ANCHO + x] = c; };
  const elipse = (cx, cy, rx, ry, a, c, si = () => true) => {
    const R = Math.ceil(Math.max(rx, ry)) + 1, s = Math.sin(a), k = Math.cos(a);
    for (let y = Math.floor(cy - R); y <= cy + R; y++) for (let x = Math.floor(cx - R); x <= cx + R; x++) {
      const u = (x - cx) * k + (y - cy) * s, w = (y - cy) * k - (x - cx) * s;
      if ((u / rx) ** 2 + (w / ry) ** 2 <= 1 && si(x, y)) p(x, y, c);
    }
  };
  const dib = (x, y, filas, c, fuera) => filas.forEach((r, j) => [...r].forEach((k, i) => k === '#' && p(x + i, y + j, c, fuera)));
  return { d, p, elipse, dib };
}

// El mismo contorno del Link de Inicio, a escala. El tercer valor marca las puntas que se mueven.
const CUERPO = [[46,0,1],[49,12],[51,16],[58,13],[65,11,1],[65,18],[69,19],[73,21,1],[71,27],[75,31],[79,34,1],[73,37],[74,42],[73,47,1],[69,48],[68,53],[62,55],[61,60],[58,63],[55,59],[50,64],[45,65],[38,65],[35,60],[32,62],[28,60],[25,56],[25,51],[18,51,1],[22,44],[9,40,1],[26,30],[18,18,1],[27,17],[36,18],[40,9]];
const ESC = 0.68, T = (x, y) => [46 + (x - 44) * ESC, 2 + y * ESC];
function cuerpo(L, q, f) {
  const { x = 0, y = 0, onda = 0.7, caida = 0, erizo = 0 } = q;
  const v = CUERPO.map(([a, b, punta], i) => {
    const w = punta ? Math.sin(f * 0.52 + i * 1.7) * onda : 0, r = punta ? 1 + erizo : 1;
    const [u, z] = T(44 + (a - 44) * r + w, 36 + (b - 36) * r + (punta ? caida * (b < 30 ? 1 : 0.6) : 0) + w * 0.6);
    return [u + x, z + y];
  });
  for (let yy = 0; yy < BORDE; yy++) {
    const xs = [];
    for (let i = 0; i < v.length; i++) { const a = v[i], b = v[(i + 1) % v.length]; if ((a[1] <= yy) !== (b[1] <= yy)) xs.push(a[0] + (yy - a[1]) * (b[0] - a[0]) / (b[1] - a[1])); }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) for (let k = Math.round(xs[i]); k <= xs[i + 1]; k++) L.p(k, yy, N);
  }
  v.forEach((a, i) => { const b = v[(i + 1) % v.length], n = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) * 2) || 1; for (let k = 0; k <= n; k++) L.p(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, C); });
}

const OJOS = [[57.2, 22, 5, 5.9, -0.25, 0.85], [48.7, 25.6, 5.8, 6.3, 0, 1]];
function ojos(L, q) {
  const [mx, my] = q.mira || [0, 0], par = q.parpado || 0, dx = q.x || 0, dy = q.y || 0;
  OJOS.forEach(([cx, cy, rx, ry, a, m], n) => {
    const ex = cx + dx, ey = cy + dy + (q.desnivel ? (n ? 1 : -1) * q.desnivel : 0);
    L.elipse(ex, ey, rx + 1, ry + 1, a, N);
    if (q.ojo === 'cerrado' || par >= 1) { for (let i = -4; i <= 4; i++) for (const g of [0, 1]) L.p(ex + i, ey + 3 - (i * i) / 7 - g, C); return; }
    if (q.ojo === 'feliz') { for (let i = -4; i <= 4; i++) for (const g of [0, 1, 2]) L.p(ex + i, ey - 3 + (i * i) / 4 + g, C); return; }
    const tope = ey - ry + 2 * ry * par;
    L.elipse(ex, ey, rx, ry, a, C, (_, y) => y >= tope);
    if (q.ojo === 'mareo') { for (let i = -2; i <= 2; i++) for (const g of [0, 1]) { L.p(ex + i + g, ey + i, N); L.p(ex + i + g, ey - i, N); } return; }
    const r = 2.4, ux = Math.round(ex + mx * m), uy = Math.round(ey + my * m);
    L.elipse(ux, uy, r, r + 0.1, 0, N, (_, y) => y >= tope);
    if (uy - 2 >= tope) for (const [i, j] of [[1, -2], [1, -1], [2, -1]]) L.p(ux + i, uy + j, C);
  });
}

// Tres dedos doblados sobre el borde. "sube" levanta cada dedo; "baja" hace que la mano resbale.
const DEDO = ['.##.', '####', '####', '####', '####', '.##.'];
function mano(L, x, der, { sube = [0, 0, 0], baja = 0 } = {}) {
  const ps = (der ? [2, 1, 0] : [0, 1, 2]).map((k, i) => [x + i * 5, BORDE - 3 + baja - sube[k] + (k === 0 ? 1 : 0)]);
  for (const [a, b] of ps) for (let y = -1; y <= 6; y++) for (let i = -1; i <= 4; i++) if (!((i < 0 || i > 3) && (y < 0 || y > 5))) L.p(a + i, b + y, N, true);
  for (const [a, b] of ps) L.dib(a, b, DEDO, C, true);
}

const CHISPA = ['..#..', '..#..', '#####', '..#..', '..#..'];
const ESTRELLA = ['.#.', '###', '.#.'];
const Z = ['####', '..#.', '.#..', '####'], PREG = ['.##.', '#..#', '..#.', '.#..', '....', '.#..'];
const parpadea = (f, ...en) => en.includes(f) ? 1 : en.some((k) => f === k - 1 || f === k + 1) ? 0.5 : 0;
const tecleo = (f, n = 8) => [0, 1, 2].map((i) => { const t = ((f - i * 2) % n + n) % n; return t < 2 ? 2 : 0; });

// mira: hacia dónde ve si el mouse lleva rato quieto. Con el mouse en movimiento, siempre lo sigue.
export const ESTADOS_ASOMADO = {
  entrada: { nombre: 'Se asoma', cuando: 'Sales de Inicio', n: 48, pose(f) {
    const s = suave((f - 12) / 8) + (f > 18 && f < 23 ? 0.08 : 0);
    return { y: 33 * (1 - s), mira: f < 28 ? [0, 1] : f < 34 ? [-2.6, 0] : f < 40 ? [2.6, 0] : [0, 0], parpado: parpadea(f, 27, 44), izq: f < 3 ? null : { baja: f < 5 ? 3 - f + 2 : 0 }, der: f < 8 ? null : { baja: f < 10 ? 10 - f : 0 } };
  } },
  reposo: { nombre: 'Te mira', cuando: 'No hay nada pendiente', n: 180, pose(f) {
    // Tres momentos: parpadea, tamborilea con los dedos y se esconde para volver a asomarse.
    const esc = f >= 132 && f < 156 ? Math.min(suave((f - 132) / 4), 1 - suave((f - 148) / 5)) : 0;
    return { y: (seno(f, 36) > 0.3 ? -1 : 0) + 22 * esc, mira: f < 40 ? [1.5, -2] : f < 76 ? [-2.6, 0] : f < 120 ? [0, 0.5] : [2, -1], parpado: parpadea(f, 27, 75, 78, 120, 162), izq: {}, der: { sube: f >= 84 && f < 116 ? tecleo(f) : undefined } };
  } },
  trabajando: { nombre: 'Al ritmo del trabajo', cuando: 'Gemini está programando', n: 48, pose(f) {
    const t = f % 12, b = Math.abs(seno(f, 12));
    return { y: 1 - Math.round(2 * b), x: Math.round(seno(f, 24)), mira: [2.5, -1 + seno(f, 24)], parpado: parpadea(f, 30), izq: { sube: t < 3 ? [1, 1, 1] : undefined }, der: { sube: t >= 6 && t < 9 ? [1, 1, 1] : undefined },
      frente(L) { const x = 78 + Math.round(1.5 * seno(f, 24)), y = 7 + Math.round(1.5 * seno(f, 16)); L.dib(x, y, f % 8 < 4 ? CHISPA : ESTRELLA, O); [[-4, 5], [-7, 8], [-11, 7]].forEach(([a, c], i) => (f + i * 3) % 6 < 3 && L.p(x + a, y + c, i ? G : C)); } };
  } },
  pensando: { nombre: 'Se le prende el foco', cuando: 'Claude está analizando', n: 84, pose(f) {
    // Mira hacia arriba mientras gira un engrane en su nube; al final se prende el foco y sube los dedos.
    const idea = f >= 56, gusto = idea && f > 60, rasca = !idea && f % 12 < 6;
    return { y: idea && f < 60 ? -1 : 0, x: idea ? 0 : Math.round(seno(f, 48) * 0.6), mira: idea ? [2, -1] : [2.4, -2.6], ojo: gusto && f < 80 ? 'feliz' : undefined, parpado: idea ? 0 : parpadea(f, 30),
      izq: { sube: gusto && f % 8 < 4 ? [1, 1, 1] : undefined }, der: { sube: rasca ? [0, 2, 0] : gusto && f % 8 >= 4 ? [1, 1, 1] : undefined },
      frente(L) {
        if (f >= 2) L.p(72, 18, C); if (f >= 4) { L.p(74, 15, C); L.p(75, 15, C); L.p(74, 14, C); L.p(75, 14, C); }
        if (f < 6) return;
        const cx = 83, cy = 8;
        for (const [x, y, r] of [[80, 8, 3.5], [84, 5, 4], [86, 9, 3.5], [82, 11, 3.5]]) L.elipse(x, y, r + 1, r + 1, 0, C);
        for (const [x, y, r] of [[80, 8, 3.5], [84, 5, 4], [86, 9, 3.5], [82, 11, 3.5]]) L.elipse(x, y, r, r, 0, N);
        if (!idea) { const a = f * 0.3; L.elipse(cx, cy, 3, 3, 0, C); for (let i = 0; i < 6; i++) { const g = a + i * Math.PI / 3; L.p(Math.round(cx + 4 * Math.cos(g)), Math.round(cy + 4 * Math.sin(g)), C); } L.p(cx, cy, N); L.p(cx + 1, cy, N); }
        else { const luz = f < 58 ? f % 2 : 1, c = luz ? O : G; L.elipse(cx, cy - 1, 3.4, 3.4, 0, c); for (let i = -1; i <= 1; i++) { L.p(cx + i, cy + 3, c); L.p(cx + i, cy + 5, G); } if (luz) for (const [x, y] of [[cx - 6, cy - 4], [cx + 6, cy - 4], [cx, cy - 7]]) L.p(x, y, O); }
      } };
  } },
  revisando: { nombre: 'Con la lupa', cuando: 'Claude revisa un job', n: 72, pose(f) {
    const a = seno(f, 72), lx = 52 + Math.round(5 * a), ly = 22 + Math.round(seno(f, 36));
    return { x: Math.round(a), mira: [3 * a, 0.5], izq: {}, der: {}, lupa: [lx, ly] };
  } },
  preparando: { nombre: 'Pone todo en su lugar', cuando: 'Se prepara un job', n: 60, pose(f) {
    const bl = [[4, 76, 27], [16, 77, 21], [28, 75, 15]], y = (t, fin) => t < 0 ? null : t < 5 ? -5 + (fin + 5) * (t / 5) ** 2 : fin;
    const golpe = bl.some(([t]) => f === t + 5 || f === t + 6), act = bl.findLast(([t]) => f >= t), t = act ? f - act[0] : 0;
    return { y: golpe ? 1 : 0, mira: f < 46 ? [2.6, act && t < 5 ? -3 : 1] : [0, 0], ojo: f >= 46 && f < 56 ? 'feliz' : undefined, izq: {}, der: null,
      frente(L) { if (f >= 57) return; bl.forEach(([t0, x, fin], i) => { const v = y(f - t0, fin); if (v === null) return; for (let j = 0; j < 5; j++) for (let k = 0; k < 12; k++) L.p(x - 1 + k, v + j, i === 1 ? C : O); }); } };
  } },
  esperando: { nombre: 'Tamborilea los dedos', cuando: 'Hace falta tu sí', n: 48, pose(f) {
    return { mira: [0, 0.5], parpado: f === 40 ? 1 : f < 36 ? 0.25 : 0, izq: {}, der: { sube: f < 36 ? tecleo(f, 9) : undefined },
      frente(L) { for (const a of [0, 1]) L.dib(77 + a, f % 12 < 6 ? 9 : 8, PREG, O); } };
  } },
  afinando: { nombre: 'Empareja las piezas', cuando: 'Gemini corrige un job', n: 96, pose(f) {
    const col = f < 48 ? 1 : 2, t = f % 48, golpes = [15, 23, 31], dados = golpes.filter((g) => t >= g).length, hit = golpes.some((g) => t >= g && t < g + 2), prox = golpes.find((g) => t < g);
    const sale = t < 4 ? t : [4, 3, 1, 0][dados], alto = prox === undefined ? 8 * suave((t - 33) / 5) : t < 5 ? 8 : prox - t <= 2 ? 2 * (prox - t) : hit ? 0 : 6, gusto = t >= 40 && t < 47;
    return { y: hit ? 1 : 0, x: t >= 34 && t < 40 ? 1 : 0, onda: 0.6, mira: [2.6, hit ? 1 : 0], parpado: t >= 34 && t < 40 ? 0.45 : 0, ojo: gusto ? 'feliz' : undefined, izq: {}, der: null,
      frente(L) {
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { const va = !r && c === col, x = 73 + c * 6, y = 15 + r * 6 - (va ? sale : 0); for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) if ((va && dados < 3) || j % 4 === 0 || i % 4 === 0) L.p(x + i, y + j, va ? O : C); L.p(x + 2, y + 2, O); }
        const x = 73 + col * 6, y = 15 - sale - Math.round(alto);
        for (let i = 0; i < 9; i++) L.p(x - 8 + i, y - 3, O);
        for (let j = -7; j < 0; j++) for (let i = 0; i < 5; i++) L.p(x + i, y + j, j === -2 ? G : C);
        for (let j = -1; j < 7; j++) for (let i = -1; i < 6; i++) if (!((i < 0 || i > 4) && (j < 0 || j > 5))) L.p(x - 13 + i, y - 6 + j, N);
        L.dib(x - 13, y - 6, ['.###.', '#####', '##.##', '#####', '#####', '.###.'], C);
        if (hit) for (const d of [[-2, 0], [-3, -1], [6, 0], [7, -1]]) L.p(x + d[0], y + d[1], O);
      } };
  } },
  festejando: { nombre: 'Pone la última pieza', cuando: 'Se integró un job', n: 72, pose(f) {
    const cae = f < 12, golpe = f === 12 || f === 13, gusto = f >= 24 && f < 62, sube = gusto && f % 12 < 4 ? [1, 1, 1] : undefined;
    return { y: golpe ? 2 : gusto && f % 12 < 4 ? -1 : 0, onda: golpe ? 1.6 : 0.7, mira: cae ? [2.6, -2.6 + 3 * suave(f / 12)] : f < 24 ? [2.6, 1] : [0, 0], ojo: gusto && f < 50 ? 'feliz' : undefined, parpado: parpadea(f, 56), izq: { sube }, der: null,
      frente(L) {
        if (f >= 68 || (f >= 64 && f % 2)) return;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
          const ult = !r && !c, y = 15 + r * 6 - (ult && cae ? Math.round(22 * (1 - (f / 12) ** 2)) : 0), col = ult ? O : f >= 14 + (r + c) * 2 ? C : G;
          for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) if (ult || j % 4 === 0 || i % 4 === 0) L.p(73 + c * 6 + i, y + j, col);
          if (!ult && col === C) L.p(75 + c * 6, y + 2, O);
        }
        if (golpe) for (const [x, y] of [[70, 12], [71, 13], [75, 10], [75, 11], [80, 12], [79, 13]]) L.p(x, y, O);
      } };
  } },
  mareado: { nombre: 'Se le resbala una mano', cuando: 'Algo falló o se cortó', n: 48, pose(f) {
    const a = seno(f, 24), r = f > 24 && f < 38;
    return { x: Math.round(2 * a), y: r ? 3 : 1, desnivel: Math.round(a), ojo: 'mareo', izq: {}, der: { baja: r ? 2 : 0 },
      frente(L) { for (let i = 0; i < 3; i++) { const g = (f / 24 + i / 3) * Math.PI * 2; L.dib(46 + 33 * Math.cos(g), 6 + 5 * Math.sin(g), ESTRELLA, i ? C : O); } } };
  } },
  cansado: { nombre: 'Apenas se sostiene', cuando: 'Queda poco límite', n: 72, pose(f) {
    const u = f < 48 ? 5 * (f / 48) : 5 * (1 - suave((f - 48) / 6));
    return { y: 2 + Math.round(u), mira: [0, 2], parpado: 0.42, caida: 5, onda: 0.3, izq: { baja: u > 3 ? 1 : 0 }, der: { baja: u > 4 ? 1 : 0 },
      frente(L) { const t = f % 24; if (t < 18) L.dib(74, 5 + t * 0.9, ['.#.', '.#.', '###', '###', '.#.'], C); } };
  } },
  dormido: { nombre: 'Se quedó dormido', cuando: 'Lleva rato sin actividad', n: 48, pose(f) {
    return { y: 3 + Math.round(seno(f, 48)), ojo: 'cerrado', caida: 3, onda: 0.2, izq: {}, der: {},
      frente(L) { [0, 24].forEach((d) => { const t = (f + d) % 48; if (t < 36) L.dib(72 + t / 4, 18 - t * 0.45, Z, t < 24 ? C : G); }); } };
  } },
};

// mira: [x, y] entre -2.6 y 2.6; si falta, cada animación mira por su cuenta.
export function cuadroAsomado(id, f, mira) {
  const L = lienzo(), e = ESTADOS_ASOMADO[id], q = e.pose(((f % e.n) + e.n) % e.n);
  if (mira) q.mira = mira;
  q.detras?.(L); cuerpo(L, q, f); ojos(L, q); q.frente?.(L);
  if (q.lupa) {
    const [x, y] = q.lupa, [mx, my] = q.mira;
    for (let i = 0; i <= 24; i++) { const u = i / 24; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) L.p(x + 5 + (64 - x) * u + a, y + 5 + (24 - y) * u + b, O); }
    L.elipse(x, y, 9.4, 9.4, 0, N); L.elipse(x, y, 8.6, 8.6, 0, O); L.elipse(x, y, 6.7, 6.7, 0, C);
    const ux = Math.round(x + mx * 0.8), uy = Math.round(y + my * 0.7); L.elipse(ux, uy, 3.6, 3.6, 0, N);
    for (const [i, j] of [[1, -3], [1, -2], [2, -2], [2, -1]]) L.p(ux + i, uy + j, C);
  }
  if (q.izq) mano(L, 10, false, q.izq);
  if (q.der) mano(L, 69, true, q.der);
  return L.d;
}