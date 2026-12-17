import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  COLOR_SIN_ASIGNAR,
  formatearCompacto,
  formatearEntero,
  formatearSegundos,
  formatearCronometro,
  formatearDiaCorto,
  formatearDiaLargo,
  formatearFechaHora,
  formatearHora,
  formatearRelativo,
  asignarColoresModelos,
  filtrarConsumo,
  construirSerieDiaria,
  agruparConsumoPorModelo,
  agruparLimitePorModelo,
  textoLimite,
  parsearDiffPorArchivo,
  parsearMarkdown,
  textoEspera,
  verboHerramienta,
  infoEstado,
  extraerCuotaGemini,
  calcularResumenKpis,
  sumarUsoEjecuciones,
  calcularDisenoColumnas,
} from '../panel/web/util.js';
import { anexar, el } from '../panel/web/dom.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIR = path.join(RAIZ, 'panel', 'web');

function listarArchivosRecursivo(dir) {
  const salida = [];
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    const ruta = path.join(dir, entrada.name);
    if (entrada.isDirectory()) salida.push(...listarArchivosRecursivo(ruta));
    else salida.push(ruta);
  }
  return salida;
}

describe('funciones puras de la interfaz web de Link', () => {
  it('formatea cifras compactas en español y enteros completos', () => {
    assert.equal(formatearCompacto(0), '0');
    assert.equal(formatearCompacto(540), '540');
    assert.equal(formatearCompacto(1000), '1 k');
    assert.equal(formatearCompacto(1250), '1.3 k');
    assert.equal(formatearCompacto(10058), '10.1 k');
    assert.equal(formatearCompacto(340000), '340 k');
    assert.equal(formatearCompacto(999600), '1 M');
    assert.equal(formatearCompacto(1200000), '1.2 M');
    assert.equal(formatearCompacto(2308840), '2.3 M');
    assert.equal(formatearCompacto(125000000), '125 M');
    assert.equal(formatearCompacto(NaN), '0');

    assert.equal(formatearEntero(0), '0');
    assert.match(formatearEntero(1234567), /^1[.,\s]234[.,\s]567$/);
  });

  it('asigna colores fijos por catálogo sin «Otros», conserva 6+ modelos Gemini y no depende del orden ni del filtro', () => {
    const historial = [
      { fecha: '2026-12-10', proyecto: 'p1', modelo: 'claude-sonnet-5-5', salida: 10 },
      { fecha: '2026-12-09', proyecto: 'p1', modelo: 'claude-opus-5-5', salida: 20 },
      { fecha: '2026-12-11', proyecto: 'p1', modelo: 'gemini-4-neon-high', salida: 30 },
      { fecha: '2026-12-11', proyecto: 'p2', modelo: 'gemini-4-carbon-high', salida: 40 },
      { fecha: '2026-12-12', proyecto: 'p2', modelo: 'claude-haiku-5-5', salida: 50 },
      { fecha: '2026-12-12', proyecto: 'p2', modelo: 'gemini-4-hydrogen-medium', salida: 60 },
      { fecha: '2026-12-12', proyecto: 'p2', modelo: 'gemini-4-hydrogen-low', salida: 15 },
      { fecha: '2026-12-13', proyecto: 'p2', modelo: 'gemini-4-neon-low', salida: 25 },
      { fecha: '2026-12-13', proyecto: 'p2', modelo: 'gemini-4-carbon-medium', salida: 35 },
      { fecha: '2026-12-14', proyecto: 'p2', modelo: 'gemini-pro-orchestrator-neon (mixto)', salida: 45 },
      { fecha: '2026-12-14', proyecto: 'p2', modelo: 'modelo-externo', salida: 15 },
    ];

    const paleta = asignarColoresModelos(historial);
    const paletaInvertida = asignarColoresModelos([...historial].reverse());

    assert.equal(paleta.resolver('claude-opus-5-5').color, '#EEE0CB');
    assert.equal(paleta.resolver('claude-sonnet-5-5').color, '#C08A35');
    assert.equal(paleta.resolver('claude-haiku-5-5').color, '#7D5F45');
    assert.equal(paleta.resolver('gemini-4-hydrogen-low').color, '#8FE0D6');
    assert.equal(paleta.resolver('gemini-4-hydrogen-medium').color, '#3FB0A5');
    assert.equal(paleta.resolver('gemini-4-neon-low').color, '#9CC0FF');
    assert.equal(paleta.resolver('gemini-4-neon-high').color, '#4161AF');
    assert.equal(paleta.resolver('gemini-4-carbon-medium').color, '#DE74B4');
    assert.equal(paleta.resolver('gemini-4-carbon-high').color, '#A8457F');
    assert.equal(paleta.resolver('gemini-pro-orchestrator-neon (mixto)').color, '#C6A6FF');
    assert.equal(paleta.resolver('gemini-pro-orchestrator-neon').color, '#C6A6FF');
    assert.deepEqual(
      { serie: paleta.resolver('modelo-externo').serie, color: paleta.resolver('modelo-externo').color },
      { serie: 'modelo-externo', color: COLOR_SIN_ASIGNAR },
    );
    assert.equal(paleta.resolver('').serie, '(sin modelo)');

    // El orden de fechas no altera los colores ni el orden del catálogo.
    assert.deepEqual(paleta.series, paletaInvertida.series);
    assert.deepEqual(paleta.series.map((s) => s.nombre), [
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
      'gemini-4-hydrogen-low',
      'gemini-4-hydrogen-medium',
      'gemini-4-neon-low',
      'gemini-4-neon-high',
      'gemini-4-carbon-medium',
      'gemini-4-carbon-high',
      'gemini-pro-orchestrator-neon (mixto)',
      'modelo-externo',
    ]);

    // Al filtrar a solo p2, los colores se mantienen idénticos y nunca aparece «Otros».
    const soloP2 = historial.filter((f) => f.proyecto === 'p2');
    const barras = agruparConsumoPorModelo(soloP2, 'salida', paleta);
    assert.equal(barras.some((b) => b.etiqueta === 'Otros'), false);
    assert.equal(barras.find((b) => b.etiqueta === 'gemini-4-carbon-high').color, '#A8457F');
    assert.equal(barras.find((b) => b.etiqueta === 'modelo-externo').color, COLOR_SIN_ASIGNAR);

    const serie = construirSerieDiaria(soloP2, { periodo: '7d', medida: 'salida', colores: paleta, hoy: '2026-12-14' });
    assert.deepEqual(serie.seriesActivas.map((s) => s.nombre), [
      'claude-haiku-5-5',
      'gemini-4-hydrogen-low',
      'gemini-4-hydrogen-medium',
      'gemini-4-neon-low',
      'gemini-4-carbon-medium',
      'gemini-4-carbon-high',
      'gemini-pro-orchestrator-neon (mixto)',
      'modelo-externo',
    ]);
  });

  it('agruparLimitePorModelo y textoLimite ordenan, detectan estimados, manejan null y formatean textos', () => {
    assert.equal(textoLimite(null), 'Sin dato');
    assert.equal(textoLimite(0), '0 %');
    assert.equal(textoLimite(0.4, true), '<1 %');
    assert.equal(textoLimite(2, false), '2 %');
    assert.equal(textoLimite(87.2, true), '≈ 87 %');
    assert.match(textoLimite(1250, true), /^≈ 1[.,\s]250 %$/);

    // Vacío o solo Claude
    assert.deepEqual(agruparLimitePorModelo([]), { filas: [], total: 0, estimado: false });
    assert.deepEqual(agruparLimitePorModelo([{ proveedor: 'claude', modelo: 'claude-opus-5-5', salida: 100 }]), { filas: [], total: 0, estimado: false });

    const filas = [
      { proveedor: 'claude', modelo: 'claude-opus-5-5', limite: 999 },
      { proveedor: 'antigravity', modelo: 'gemini-4-neon-low', limite: 10, limiteMedido: 10, limiteSinDato: 0 },
      { proveedor: 'antigravity', modelo: 'gemini-4-carbon-high', limite: 87.2, limiteMedido: 20, limiteSinDato: 0 },
      { proveedor: 'antigravity', modelo: 'gemini-4-hydrogen-low', limite: 10, limiteMedido: 10, limiteSinDato: 0 },
      { proveedor: 'antigravity', modelo: 'gemini-pro-orchestrator-argon', limite: 0, limiteMedido: 0, limiteSinDato: 2 },
    ];
    const r = agruparLimitePorModelo(filas);
    assert.equal(r.estimado, true);
    assert.ok(Math.abs(r.total - 107.2) < 1e-9);
    assert.deepEqual(r.filas.map((f) => [f.etiqueta, f.puntos, f.estimado]), [
      ['gemini-4-carbon-high', 87.2, true],
      ['gemini-4-hydrogen-low', 10, false],
      ['gemini-4-neon-low', 10, false],
      ['gemini-pro-orchestrator-argon', null, true],
    ]);
  });

  it('filtra por periodo (7d, 30d, todo) y solo incluye sin-fecha en todo', () => {
    const filas = [
      { fecha: '2026-11-01', proyecto: 'a', modelo: 'm1', salida: 100 },
      { fecha: '2026-11-25', proyecto: 'a', modelo: 'm1', salida: 200 },
      { fecha: '2026-12-08', proyecto: 'a', modelo: 'm1', salida: 300 },
      { fecha: '2026-12-14', proyecto: 'b', modelo: 'm1', salida: 400 },
      { fecha: 'sin-fecha', proyecto: 'a', modelo: 'm1', salida: 500 },
    ];

    const r7 = filtrarConsumo(filas, { periodo: '7d', proyecto: 'todos', hoy: '2026-12-14' });
    assert.deepEqual(r7.filasFiltradas.map((f) => f.fecha), ['2026-12-08', '2026-12-14']);
    assert.equal(r7.filasSinFecha.length, 0);
    assert.equal(r7.tieneSinFechaEnProyecto, true);

    const r30 = filtrarConsumo(filas, { periodo: '30d', proyecto: 'todos', hoy: '2026-12-14' });
    assert.deepEqual(r30.filasFiltradas.map((f) => f.fecha), ['2026-11-25', '2026-12-08', '2026-12-14']);
    assert.equal(r30.filasSinFecha.length, 0);

    const rTodo = filtrarConsumo(filas, { periodo: 'todo', proyecto: 'a', hoy: '2026-12-14' });
    assert.deepEqual(rTodo.filasFiltradas.map((f) => f.fecha), ['2026-11-01', '2026-11-25', '2026-12-08', 'sin-fecha']);
    assert.equal(rTodo.filasSinFecha.length, 1);
    assert.equal(rTodo.filasConFecha.length, 3);
  });

  it('rellena días sin uso como huecos sin omitirlos en 7d, 30d y todo', () => {
    const filas = [
      { fecha: '2026-12-10', proyecto: 'a', modelo: 'm1', salida: 50, entrada: 10 },
      { fecha: '2026-12-14', proyecto: 'a', modelo: 'm2', salida: 80, entrada: 20 },
      { fecha: 'sin-fecha', proyecto: 'a', modelo: 'm1', salida: 999, entrada: 999 },
    ];
    const colores = asignarColoresModelos(filas);

    const s7 = construirSerieDiaria(filas, { periodo: '7d', medida: 'salida', colores, hoy: '2026-12-14' });
    assert.equal(s7.dias.length, 7);
    assert.equal(s7.dias[0].fecha, '2026-12-08');
    assert.equal(s7.dias[6].fecha, '2026-12-14');
    // Días 11, 12, 13 aparecen como hueco (total 0).
    assert.equal(s7.dias.find((d) => d.fecha === '2026-12-11').total, 0);
    assert.equal(s7.dias.find((d) => d.fecha === '2026-12-12').total, 0);
    assert.equal(s7.dias.find((d) => d.fecha === '2026-12-13').total, 0);
    assert.equal(s7.maxTotal, 80); // sin-fecha nunca contamina la serie diaria.

    const s30 = construirSerieDiaria(filas, { periodo: '30d', medida: 'salida', colores, hoy: '2026-12-14' });
    assert.equal(s30.dias.length, 30);

    const sTodo = construirSerieDiaria(filas, { periodo: 'todo', medida: 'salida', colores, hoy: '2026-12-14' });
    assert.deepEqual(
      sTodo.dias.map((d) => [d.fecha, d.total]),
      [
        ['2026-12-10', 50],
        ['2026-12-11', 0],
        ['2026-12-12', 0],
        ['2026-12-13', 0],
        ['2026-12-14', 80],
      ],
    );
  });

  it('separa un unified diff por archivo con conteo de líneas y estado', () => {
    const diff = [
      'diff --git a/src/nuevo.js b/src/nuevo.js',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/src/nuevo.js',
      '@@ -0,0 +1,2 @@',
      '+export const a = 1;',
      '+export const b = 2;',
      'diff --git a/src/viejo.js b/src/viejo.js',
      '--- a/src/viejo.js',
      '+++ b/src/viejo.js',
      '@@ -10,3 +10,3 @@ function f() {',
      ' const x = 1;',
      '-const y = 2;',
      '+const y = 3;',
      ' return x + y;',
    ].join('\n');

    const archivos = parsearDiffPorArchivo(diff);
    assert.equal(archivos.length, 2);

    assert.equal(archivos[0].archivo, 'src/nuevo.js');
    assert.equal(archivos[0].estado, 'A');
    assert.equal(archivos[0].agregadas, 2);
    assert.equal(archivos[0].quitadas, 0);
    assert.equal(archivos[0].hunks[0].lineas[0].numNuevo, 1);

    assert.equal(archivos[1].archivo, 'src/viejo.js');
    assert.equal(archivos[1].estado, 'M');
    assert.equal(archivos[1].agregadas, 1);
    assert.equal(archivos[1].quitadas, 1);
    assert.deepEqual(
      archivos[1].hunks[0].lineas.map((l) => [l.tipo, l.numViejo, l.numNuevo]),
      [
        ['ctx', 10, 10],
        ['del', 11, null],
        ['add', null, 11],
        ['ctx', 12, 12],
      ],
    );

    assert.deepEqual(parsearDiffPorArchivo(''), []);
  });

  it('convierte Markdown a estructura intermedia segura (enlaces como texto y etiquetas error/acierto)', () => {
    const md = [
      '<!-- medido:inicio -->',
      '# Título principal',
      '',
      'Texto con **negrita**, `codigo()` y [un enlace](https://ejemplo.com/peligro).',
      '',
      '- [error] No suponer campos sin leer `servidor.mjs`',
      '- [acierto] Usar **SVG** a mano',
      '',
      '| Modelo | Salida |',
      '|---|---|',
      '| gemini | 100 |',
      '',
      '```js',
      'const x = "<script>alert(1)</script>";',
      '```',
    ].join('\n');

    const bloques = parsearMarkdown(md);
    assert.equal(bloques[0].tipo, 'encabezado');
    assert.equal(bloques[0].nivel, 1);
    assert.deepEqual(bloques[0].nodos, [{ tipo: 'texto', texto: 'Título principal' }]);

    assert.equal(bloques[1].tipo, 'parrafo');
    // El enlace se conserva únicamente como texto plano, sin nodo link ni URL ejecutable.
    assert.deepEqual(bloques[1].nodos, [
      { tipo: 'texto', texto: 'Texto con ' },
      { tipo: 'negrita', texto: 'negrita' },
      { tipo: 'texto', texto: ', ' },
      { tipo: 'codigo', texto: 'codigo()' },
      { tipo: 'texto', texto: ' y un enlace.' },
    ]);

    assert.equal(bloques[2].tipo, 'lista');
    assert.equal(bloques[2].items[0].etiqueta, 'error');
    assert.equal(bloques[2].items[1].etiqueta, 'acierto');

    assert.equal(bloques[3].tipo, 'tabla');
    assert.equal(bloques[3].encabezados.length, 2);
    assert.equal(bloques[3].filas.length, 1);

    assert.equal(bloques[4].tipo, 'codigo');
    assert.equal(bloques[4].lenguaje, 'js');
    assert.equal(bloques[4].texto, 'const x = "<script>alert(1)</script>";');
  });

  it('devuelve los textos exactos de espera, verbos de herramientas y cuota Gemini', () => {
    assert.equal(textoEspera('integrar'), 'Ya quedó. ¿Lo paso a tu proyecto?');
    assert.equal(textoEspera('revisar'), 'Gemini ya acabó. Me toca revisarlo.');
    assert.equal(textoEspera('continuar'), 'Se quedó a la mitad. Si quieres, lo retomamos.');
    assert.equal(textoEspera('claude'), 'A Gemini no le salió, así que lo termino yo.');
    assert.equal(textoEspera(null), null);
    assert.equal(textoEspera('otro'), null);

    assert.equal(verboHerramienta('read_file'), 'Leyó');
    assert.equal(verboHerramienta('edit_file'), 'Editó');
    assert.equal(verboHerramienta('write_file'), 'Creó');
    assert.equal(verboHerramienta('run_command'), 'Ejecutó');
    assert.equal(verboHerramienta('update_steps'), 'Actualizó su plan');
    assert.equal(verboHerramienta('search_web'), 'search_web');

    const cuota = extraerCuotaGemini({
      disponible: true,
      actualizada: '2026-12-14T23:53:17.017Z',
      limites: [
        { grupo: 'Gemini Models', nombre: 'Weekly Limit Remaining', restante: 93, reinicia: '2026-12-18T21:57:21Z' },
        { grupo: 'Gemini Models', nombre: 'Five Hour Limit Remaining', restante: 90, reinicia: '2026-12-15T04:19:39Z' },
      ],
    });
    assert.equal(cuota.disponible, true);
    assert.equal(cuota.semanal.restante, 93);
    assert.equal(cuota.cincoHoras.restante, 90);

    const sinCuota = extraerCuotaGemini({ disponible: false, actualizada: null, limites: [] });
    assert.equal(sinCuota.disponible, false);
    assert.equal(sinCuota.semanal, null);
  });

  it('ningún archivo de panel/web usa innerHTML, insertAdjacentHTML ni document.write ni scripts en línea', () => {
    const archivos = listarArchivosRecursivo(WEB_DIR);
    assert.ok(archivos.length > 0, 'panel/web debe tener archivos');

    const prohibidos = [
      /\binnerHTML\b/,
      /\binsertAdjacentHTML\b/,
      /\bdocument\.write\b/,
    ];

    for (const archivo of archivos) {
      const contenido = fs.readFileSync(archivo, 'utf8');
      const rel = path.relative(RAIZ, archivo);
      for (const re of prohibidos) {
        assert.equal(re.test(contenido), false, `${rel} no debe usar ${re}`);
      }
      if (archivo.endsWith('.html')) {
        // Sin scripts en línea (todo <script> debe tener src y cuerpo vacío) ni enlaces externos http(s).
        const scripts = [...contenido.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
        for (const [, attrs, cuerpo] of scripts) {
          assert.match(attrs, /\bsrc=/i, `${rel} no debe tener <script> en línea`);
          assert.equal(cuerpo.trim(), '', `${rel} no debe tener código dentro de <script>`);
        }
        assert.equal(/https?:\/\//i.test(contenido), false, `${rel} no debe cargar recursos externos`);
      }
      if (archivo.endsWith('.js')) {
        const rev = spawnSync(process.execPath, ['--check', archivo], { encoding: 'utf8', windowsHide: true });
        assert.equal(rev.status, 0, `sintaxis inválida en ${rel}: ${rev.stderr}`);
        for (const m of contenido.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
          const destino = path.resolve(path.dirname(archivo), m[1]);
          assert.equal(fs.existsSync(destino), true, `${rel} importa archivo inexistente: ${m[1]}`);
        }
      }
    }
  });

  it('calcula KPIs de Mando y suma uso desde ejecuciones sin depender de usoAcumulado', () => {
    const kpis = calcularResumenKpis({
      consumo: [
        { fecha: '2026-12-14', salida: 1000 },
        { fecha: '2026-12-10', salida: 2500 },
        { fecha: '2026-12-01', salida: 9000 },
        { fecha: 'sin-fecha', salida: 50000 },
      ],
      modelos: [
        { n: 3, primera: 2, claude: 1 },
        { n: 2, primera: 1, claude: 0 },
      ],
    }, '2026-12-14');
    assert.deepEqual(kpis, { salidaHoy: 1000, salida7d: 3500, primera: 3, claude: 1, cerrados: 5 });

    const suma = sumarUsoEjecuciones([
      { segundos: 12, uso: { input_tokens: 100, output_tokens: 40, thinking_tokens: 10, cache_read_tokens: 200 } },
      { segundos: 8, uso: null },
      { segundos: 20, uso: { input_tokens: 50, output_tokens: 60, thinking_tokens: 5, cache_read_tokens: 300 } },
    ]);
    assert.equal(suma.segundos, 40);
    assert.deepEqual(suma.uso, { input_tokens: 150, output_tokens: 100, thinking_tokens: 15, cache_read_tokens: 500 });
  });

  it('las funciones de formato nunca devuelven null, undefined ni NaN con valores vacíos o nulos', () => {
    const vacios = [null, undefined, NaN, ''];
    const prohibido = /\b(null|undefined|NaN)\b/;

    for (const v of vacios) {
      for (const salida of [
        formatearCompacto(v),
        formatearEntero(v),
        formatearSegundos(v),
        formatearCronometro(v),
        formatearDiaCorto(v),
        formatearDiaLargo(v),
        formatearFechaHora(v),
        formatearHora(v),
        formatearRelativo(v),
        verboHerramienta(v),
        infoEstado(v).etiqueta,
      ]) {
        assert.equal(typeof salida, 'string');
        assert.equal(prohibido.test(salida), false, `no debe devolver "${salida}" para ${String(v)}`);
      }
      assert.equal(textoEspera(v), null);
    }

    assert.equal(formatearDiaCorto('sin-fecha'), 'Sin fecha');
    assert.equal(formatearDiaLargo('sin-fecha'), 'Sin fecha');
  });

  it('anexar y el omiten null, undefined, false y NaN sin crear nodos de texto', () => {
    const docPrevio = globalThis.document;
    const crearNodoFake = (tag) => {
      const n = {
        tag,
        className: '',
        textContent: '',
        dataset: {},
        attrs: {},
        children: [],
        setAttribute(k, v) { this.attrs[k] = v; },
        append(...items) { this.children.push(...items); },
      };
      return n;
    };
    globalThis.document = {
      createElement: crearNodoFake,
      createTextNode: (t) => ({ tipo: 'texto', textContent: t }),
    };

    try {
      const padre = el('div', { className: 'linea', text: null },
        el('span', { text: 'Leyó' }),
        null,
        undefined,
        false,
        NaN,
        el('span', { text: './a.js' }),
      );
      anexar(padre, null, undefined, false, NaN);
      assert.equal(padre.textContent, '');
      assert.equal(padre.children.length, 2);
      assert.deepEqual(padre.children.map((c) => c.textContent), ['Leyó', './a.js']);
    } finally {
      globalThis.document = docPrevio;
    }
  });

  it('calcula dimensiones 1:1 de gráficas con columnas <= 24 px, alto ~260 px y ajuste a 375 px', () => {
    // Escritorio ancho (1351 px): columnas nunca superan 24 px y alto fijo de 260 px.
    const d1440 = calcularDisenoColumnas(1351, 7, { altoTotal: 260 });
    assert.equal(d1440.anchoTotal, 1351);
    assert.equal(d1440.altoTotal, 260);
    assert.ok(d1440.anchoCol <= 24, `anchoCol=${d1440.anchoCol} debe ser <= 24`);
    assert.ok(d1440.slot - d1440.anchoCol >= 2);

    // Móvil 375 px (ancho interior de panel ~325 px): cabe sin recortar en 7d y 30d.
    const d375_7 = calcularDisenoColumnas(325, 7, { altoTotal: 260 });
    assert.equal(d375_7.anchoTotal, 325);
    assert.equal(d375_7.altoTotal, 260);
    assert.ok(d375_7.anchoCol <= 24 && d375_7.anchoCol >= 4);

    const d375_30 = calcularDisenoColumnas(325, 30, { altoTotal: 260 });
    assert.equal(d375_30.anchoTotal, 325);
    assert.ok(d375_30.anchoCol >= 4 && d375_30.slot - d375_30.anchoCol >= 2);
  });

  it('evita patrones regresivos en panel/web (append con null, viewBox estirado y arranque repetido)', () => {
    const archivos = listarArchivosRecursivo(WEB_DIR);
    for (const archivo of archivos) {
      const contenido = fs.readFileSync(archivo, 'utf8');
      const rel = path.relative(RAIZ, archivo);
      if (archivo.endsWith('.js')) {
        // Ningún .append(...) nativo debe recibir ": null" directo.
        assert.equal(/\.append\([^;]*:\s*null\b/.test(contenido), false, `${rel} no debe pasar null directo a .append()`);
      }
    }

    const css = fs.readFileSync(path.join(WEB_DIR, 'estilos.css'), 'utf8');
    // Las gráficas SVG deben dibujarse en píxeles reales, sin estirarse con width: 100% / height: auto.
    const bloqueGraficaSvg = /\.grafica-svg\s*\{([^}]*)\}/.exec(css);
    assert.ok(bloqueGraficaSvg, 'estilos.css debe definir .grafica-svg');
    assert.equal(/\bwidth:\s*100%/.test(bloqueGraficaSvg[1]), false, '.grafica-svg no debe escalar con width: 100%');
    assert.equal(/\bheight:\s*auto/.test(bloqueGraficaSvg[1]), false, '.grafica-svg no debe escalar con height: auto');

    // En móvil las 4 vistas se organizan en rejilla y los contenedores permiten encogerse con min-width: 0.
    assert.match(css, /grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
    assert.match(css, /min-width:\s*0/);

  });
});

describe('inicio: límites, delegación y saludo', async () => {
  const { construirLimites, calcularDelegacion, formatearFalta, nivelUso, saludoInformal } = await import('../panel/web/mando.js');
  const ahora = Date.parse('2026-12-15T00:00:00Z');

  it('muestra el porcentaje usado de Claude y Gemini con la misma escala', () => {
    const estado = {
      bitacora: { claude: { visto: '2026-12-14T23:50:00Z', ventanas: [
        { nombre: '5-hour limit', usado: 33, reinicia: '2026-12-15T04:00:00Z' },
        { nombre: 'Weekly · all models', usado: 6, reinicia: '2026-12-21T18:00:00Z' },
      ] } },
      cuota: { disponible: true, actualizada: 'x', limites: [
        { grupo: 'Gemini Models', nombre: 'Weekly Limit Remaining', restante: 89, reinicia: '2026-12-18T21:57:21Z' },
        { grupo: 'Gemini Models', nombre: 'Five Hour Limit Remaining', restante: 77, reinicia: '2026-12-15T04:19:39Z' },
      ] },
    };
    const l = construirLimites(estado, ahora);
    assert.deepEqual(l.map((x) => [x.proveedor, x.nombre, x.usado]), [
      ['Claude', '5 horas', 33], ['Claude', 'Semana', 6], ['Gemini', '5 horas', 23], ['Gemini', 'Semana', 11],
    ]);
  });

  it('no muestra un porcentaje de Claude vencido ni inventa datos ausentes', () => {
    const l = construirLimites({ bitacora: { claude: { ventanas: [{ nombre: '5-hour limit', usado: 80, reinicia: '2026-12-14T20:00:00Z' }] } } }, ahora);
    assert.equal(l[0].usado, null);
    assert.match(l[0].nota, /reinici/);
    assert.equal(l[1].usado, null);
    assert.equal(l[2].nota, 'Consultando…');
    for (const x of l) assert.doesNotMatch(JSON.stringify(x), /null %|NaN|undefined/);
  });

  it('calcula qué parte de la salida hizo Gemini en 7 días', () => {
    const d = calcularDelegacion([
      { fecha: '2026-12-14', proveedor: 'gemini', modelo: 'gemini-4-neon-high', salida: 300 },
      { fecha: '2026-12-14', proveedor: 'claude', modelo: 'claude-opus-5-5', salida: 100 },
      { fecha: '2026-12-01', proveedor: 'claude', modelo: 'claude-opus-5-5', salida: 9999 },
    ], '2026-12-14');
    assert.equal(d.porcentaje, 75);
    assert.equal(d.geminiHoy, 300);
    assert.equal(calcularDelegacion([], '2026-12-14').porcentaje, null);
  });

  it('formatea tiempos y niveles', () => {
    assert.equal(formatearFalta('2026-12-15T03:52:00Z', ahora), 'se reinicia en 3 h 52 min');
    assert.equal(formatearFalta('2026-12-14T00:00:00Z', ahora), 'ya se reinició');
    assert.equal(formatearFalta(null, ahora), null);
    assert.equal(nivelUso(95), 'critico');
    assert.equal(nivelUso(80), 'alto');
    assert.equal(nivelUso(null), 'sin-dato');
  });

  it('saludoInformal cubre mañana, tarde, noche, sin nombre y sin repetir', () => {
    const recolectar = (opts, n) => {
      const vistos = new Set();
      for (let i = 0; i < n; i++) {
        vistos.add(saludoInformal({ ...opts, azar: () => i / n }));
      }
      return vistos;
    };

    const manana = recolectar({ nombre: 'Ana', fecha: new Date(2026, 0, 1, 8) }, 7);
    assert.deepEqual(manana, new Set([
      '¡Hola, Ana!',
      '¡Bienvenido de vuelta, jefe!',
      '¡Qué onda, Ana!',
      '¿Qué armamos hoy, jefe?',
      '¡Qué gusto verte, Ana!',
      '¡Arriba, Ana!',
      '¿Ya hubo café, jefe?',
    ]));

    const tarde = recolectar({ nombre: 'Ana', fecha: new Date(2026, 0, 1, 15) }, 5);
    assert.deepEqual(tarde, new Set([
      '¡Hola, Ana!',
      '¡Bienvenido de vuelta, jefe!',
      '¡Qué onda, Ana!',
      '¿Qué armamos hoy, jefe?',
      '¡Qué gusto verte, Ana!',
    ]));

    const noche23 = recolectar({ nombre: 'Ana', fecha: new Date(2026, 0, 1, 23) }, 7);
    const noche02 = recolectar({ nombre: 'Ana', fecha: new Date(2026, 0, 1, 2) }, 7);
    const esperadoNoche = new Set([
      '¡Hola, Ana!',
      '¡Bienvenido de vuelta, jefe!',
      '¡Qué onda, Ana!',
      '¿Qué armamos hoy, jefe?',
      '¡Qué gusto verte, Ana!',
      '¿Desvelándonos, jefe?',
      'Otra noche de chamba, Ana',
    ]);
    assert.deepEqual(noche23, esperadoNoche);
    assert.deepEqual(noche02, esperadoNoche);

    // Sin nombre solo usa opciones sin {nombre} más «¡Hola!».
    assert.deepEqual(
      recolectar({ nombre: null, fecha: new Date(2026, 0, 1, 8) }, 4),
      new Set(['¡Hola!', '¡Bienvenido de vuelta, jefe!', '¿Qué armamos hoy, jefe?', '¿Ya hubo café, jefe?']),
    );
    assert.deepEqual(
      recolectar({ nombre: '', fecha: new Date(2026, 0, 1, 15) }, 3),
      new Set(['¡Hola!', '¡Bienvenido de vuelta, jefe!', '¿Qué armamos hoy, jefe?']),
    );
    assert.deepEqual(
      recolectar({ nombre: '   ', fecha: new Date(2026, 0, 1, 22) }, 4),
      new Set(['¡Hola!', '¡Bienvenido de vuelta, jefe!', '¿Qué armamos hoy, jefe?', '¿Desvelándonos, jefe?']),
    );

    // Nunca repite anterior si hay otra opción.
    for (let i = 0; i < 10; i++) {
      const s = saludoInformal({
        nombre: 'Ana',
        fecha: new Date(2026, 0, 1, 15),
        anterior: '¡Hola, Ana!',
        azar: () => i / 10,
      });
      assert.notEqual(s, '¡Hola, Ana!');
    }
  });

  it('crearVistaMando espera al estado para elegir el saludo y no lo cambia al actualizar', async () => {
    const { crearVistaMando } = await import('../panel/web/mando.js');
    const docPrevio = globalThis.document;
    const lsPrevio = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const memoriaLs = new Map();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k) => (memoriaLs.has(k) ? memoriaLs.get(k) : null),
        setItem: (k, v) => { memoriaLs.set(k, String(v)); },
      },
    });
    const crearNodo = (tag) => ({
      tag,
      className: '',
      textContent: '',
      hidden: false,
      style: {},
      dataset: {},
      attrs: {},
      children: [],
      get firstChild() { return this.children[0] || null; },
      setAttribute(k, v) { if (k === 'class') this.className = v; this.attrs[k] = v; },
      removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
      append(...items) { this.children.push(...items); },
      addEventListener() {},
      removeEventListener() {},
      contains() { return false; },
      querySelector() { return null; },
    });
    const buscarClase = (n, cls) => {
      if (!n || typeof n !== 'object') return null;
      if (String(n.className || '').split(/\s+/).includes(cls)) return n;
      for (const h of n.children || []) {
        const r = buscarClase(h, cls);
        if (r) return r;
      }
      return null;
    };
    globalThis.document = {
      hidden: false,
      activeElement: null,
      createElement: crearNodo,
      createElementNS: (_ns, tag) => crearNodo(tag),
      createTextNode: (t) => ({ tipo: 'texto', textContent: t }),
      addEventListener() {},
      removeEventListener() {},
    };

    try {
      const vista = crearVistaMando({ abrirEncargo() {}, abrirProyecto() {}, abrirProyectoEnEncargos() {} });
      const tituloSaludo = buscarClase(vista.elemento, 'inicio-saludo-hora');

      // Antes de conocer el estado no muestra un saludo temporal.
      vista.actualizar(null, { conectado: false });
      assert.equal(tituloSaludo.textContent, '');

      // Al llegar el primer estado elige el saludo una vez y lo guarda en localStorage.
      vista.actualizar({
        ahora: new Date(2026, 0, 1, 9, 0).toISOString(),
        usuario: { nombre: 'Ana' },
        proyectos: [],
        encargos: [],
      }, { conectado: true });
      const primero = tituloSaludo.textContent;
      assert.ok(primero.length > 0);
      assert.equal(memoriaLs.get('link.saludoAnterior'), primero);

      // Actualizaciones posteriores con otra hora, otro nombre o sin conexión no cambian el saludo.
      vista.actualizar({
        ahora: new Date(2026, 0, 1, 23, 30).toISOString(),
        usuario: { nombre: 'Otro' },
        proyectos: [],
        encargos: [],
      }, { conectado: true });
      assert.equal(tituloSaludo.textContent, primero);

      vista.actualizar({
        ahora: new Date(2026, 0, 2, 14, 0).toISOString(),
        usuario: { nombre: null },
        proyectos: [],
        encargos: [],
      }, { conectado: false });
      assert.equal(tituloSaludo.textContent, primero);
    } finally {
      globalThis.document = docPrevio;
      if (lsPrevio) Object.defineProperty(globalThis, 'localStorage', lsPrevio);
      else delete globalThis.localStorage;
    }
  });

  it('normalizarNota resuelve objetos, textos sueltos, general, proyectos desconocidos y entradas vacías', async () => {
    const { normalizarNota, crearVistaMando } = await import('../panel/web/mando.js');
    const proyectos = [
      { id: 'roomly', nombre: 'Roomly' },
      { id: 'cerrajeria', nombre: 'Cerrajería JMG' },
    ];

    assert.deepEqual(
      normalizarNota({ proyecto: 'roomly', texto: '  Revisar pasarela de pagos  ' }, proyectos),
      { texto: 'Revisar pasarela de pagos', proyecto: 'Roomly' },
    );
    assert.deepEqual(
      normalizarNota('Confirmar impresora y medida de las etiquetas', proyectos),
      { texto: 'Confirmar impresora y medida de las etiquetas', proyecto: null },
    );
    assert.deepEqual(
      normalizarNota({ proyecto: 'general', texto: 'Actualizar versión de Node' }, proyectos),
      { texto: 'Actualizar versión de Node', proyecto: 'General' },
    );
    assert.deepEqual(
      normalizarNota({ proyecto: 'viejo-app', texto: 'Respaldar base' }, proyectos),
      { texto: 'Respaldar base', proyecto: 'viejo-app' },
    );
    assert.equal(normalizarNota('', proyectos), null);
    assert.equal(normalizarNota('   ', proyectos), null);
    assert.equal(normalizarNota({ proyecto: 'roomly', texto: '   ' }, proyectos), null);
    assert.equal(normalizarNota(null, proyectos), null);

    // Comprobación en DOM simulado: etiquetas <small>, textos sueltos sin <small>, numeración de sugerencias y repintado si cambia el nombre.
    const docPrevio = globalThis.document;
    const crearNodo = (tag) => ({
      tag,
      className: '',
      textContent: '',
      hidden: false,
      style: {},
      dataset: {},
      attrs: {},
      children: [],
      get firstChild() { return this.children[0] || null; },
      setAttribute(k, v) { if (k === 'class') this.className = v; this.attrs[k] = v; },
      removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
      append(...items) { this.children.push(...items); },
      addEventListener() {},
      removeEventListener() {},
      contains() { return false; },
      querySelector() { return null; },
    });
    const buscarClase = (n, cls) => {
      if (!n || typeof n !== 'object') return null;
      if (String(n.className || '').split(/\s+/).includes(cls)) return n;
      for (const h of n.children || []) {
        const r = buscarClase(h, cls);
        if (r) return r;
      }
      return null;
    };
    const textosDe = (n) => {
      if (!n || typeof n !== 'object') return [];
      if (n.tipo === 'texto') return [n.textContent];
      const propios = n.textContent ? [n.textContent] : [];
      return [...propios, ...(n.children || []).flatMap(textosDe)];
    };
    globalThis.document = {
      hidden: false,
      activeElement: null,
      createElement: crearNodo,
      createElementNS: (_ns, tag) => crearNodo(tag),
      createTextNode: (t) => ({ tipo: 'texto', textContent: t }),
      addEventListener() {},
      removeEventListener() {},
    };

    try {
      const vista = crearVistaMando({ abrirEncargo() {}, abrirProyecto() {}, abrirProyectoEnEncargos() {} });
      const listaSigue = buscarClase(vista.elemento, 'sigue-lista');
      const listaIdeas = buscarClase(vista.elemento, 'ideas-lista');

      const bitacora = {
        pendientes: [
          'Confirmar impresora y medida de las etiquetas',
          { proyecto: 'roomly', texto: 'Revisar pagos' },
          { proyecto: 'general', texto: 'Actualizar Node' },
        ],
        sugerencias: [
          { proyecto: 'roomly', texto: 'Agregar filtro mensual' },
          'Sugerencia suelta antigua',
        ],
      };

      vista.actualizar({ ahora: '2026-12-16T18:00:00Z', proyectos: [{ id: 'roomly', nombre: 'Roomly' }], bitacora, avisos: [], encargos: [] });
      // Texto suelto antiguo no lleva <small>; objetos sí llevan <small> con el nombre visible.
      const itemsSigue = listaSigue.children;
      assert.equal(itemsSigue.length, 3);
      assert.equal(buscarClase(itemsSigue[0], 'sigue-texto').children.some((c) => c.tag === 'small'), false);
      assert.equal(buscarClase(itemsSigue[1], 'sigue-texto').children.find((c) => c.tag === 'small')?.textContent, 'Roomly');
      assert.equal(buscarClase(itemsSigue[2], 'sigue-texto').children.find((c) => c.tag === 'small')?.textContent, 'General');

      const itemsIdeas = listaIdeas.children;
      assert.equal(itemsIdeas.length, 2);
      assert.equal(buscarClase(itemsIdeas[0], 'idea-num').textContent, '01');
      assert.equal(buscarClase(itemsIdeas[0], 'sigue-texto').children.find((c) => c.tag === 'small')?.textContent, 'Roomly');
      assert.equal(buscarClase(itemsIdeas[1], 'idea-num').textContent, '02');
      assert.equal(buscarClase(itemsIdeas[1], 'sigue-texto').children.some((c) => c.tag === 'small'), false);

      // Si cambia el nombre del proyecto en estado.proyectos, la firma de cambio(...) lo detecta y repinta.
      vista.actualizar({ ahora: '2026-12-16T18:00:00Z', proyectos: [{ id: 'roomly', nombre: 'Roomly App' }], bitacora, avisos: [], encargos: [] });
      assert.equal(buscarClase(listaSigue.children[1], 'sigue-texto').children.find((c) => c.tag === 'small')?.textContent, 'Roomly App');
      assert.equal(buscarClase(listaIdeas.children[0], 'sigue-texto').children.find((c) => c.tag === 'small')?.textContent, 'Roomly App');

      // Ningún nodo muestra "null" ni "undefined".
      for (const t of [...textosDe(listaSigue), ...textosDe(listaIdeas)]) {
        assert.doesNotMatch(t, /\b(null|undefined)\b/);
      }
    } finally {
      globalThis.document = docPrevio;
    }
  });
});

describe('inicio: resumen claro del último encargo', async () => {
  const { resumirUltimoEncargo } = await import('../panel/web/mando.js');
  it('cuenta la historia de un encargo integrado', () => {
    const r = resumirUltimoEncargo({
      estado: 'integrado', correcciones: 0, modeloInicial: 'gemini-4-hydrogen-medium',
      ejecuciones: [{ modelo: 'gemini-4-hydrogen-medium', segundos: 77 }],
      revisiones: [{ archivos: [{ estado: 'A', archivo: 'scripts/claves.mjs' }, { estado: 'M', archivo: 'SKILL.md' }],
        verificaciones: [{ nombre: 'pruebas', ok: true }, { nombre: 'lint', ok: false, pasabaAntes: false }] }],
    });
    assert.match(r.frase, /trabajó 1 min 17 s y lo entregó a la primera/);
    assert.match(r.frase, /está en tu proyecto/);
    assert.ok(r.etapas.every((e) => e.estado === 'hecho'));
    assert.deepEqual(r.archivos.map((a) => a.cambio), ['nuevo', 'modificado']);
    assert.deepEqual(r.pruebas.map((p) => p.estado), ['pasa', 'ya-fallaba']);
  });

  it('marca la etapa actual y no inventa datos ausentes', () => {
    const r = resumirUltimoEncargo({ estado: 'aprobado', correcciones: 1, ejecuciones: [{ segundos: 30 }, { segundos: 30 }] });
    assert.equal(r.etapas.find((e) => e.estado === 'actual').nombre, 'Aprobado');
    assert.match(r.frase, /con 1 corrección de Claude/);
    assert.match(r.frase, /¿Lo paso a tu proyecto\?/);
    assert.deepEqual(r.archivos, []);
    assert.doesNotMatch(r.frase, /undefined|null|NaN/);
    assert.equal(resumirUltimoEncargo(null), null);
  });
});

describe('consumo y encargos: resumen y grupos', async () => {
  const { resumirPeriodo, agruparEncargos, proveedorDeModelo } = await import('../panel/web/util.js');
  it('resume el periodo por proveedor sin mezclar medidas', () => {
    const r = resumirPeriodo([
      { fecha: '2026-12-14', proyecto: 'a', proveedor: 'claude', salida: 300, entrada: 9 },
      { fecha: '2026-12-14', proyecto: 'b', proveedor: 'antigravity', salida: 100 },
      { fecha: '2026-12-13', proyecto: 'b', proveedor: 'antigravity', salida: 0 },
    ]);
    assert.deepEqual([r.total, r.claude, r.gemini, r.porcentajeGemini, r.diasActivos], [400, 300, 100, 25, 1]);
    assert.equal(r.proyectoTop.id, 'a');
    assert.equal(resumirPeriodo([]).porcentajeGemini, null);
  });

  it('pone primero lo que espera al usuario y omite grupos vacíos', () => {
    const g = agruparEncargos([
      { id: 'x', estado: 'integrado', cerrado: '2026-12-10T00:00:00Z' },
      { id: 'y', estado: 'aprobado', espera: 'integrar' },
      { id: 'z', estado: 'trabajando', vivo: true },
      { id: 'w', estado: 'integrado', cerrado: '2026-12-12T00:00:00Z' },
    ]);
    assert.deepEqual(g.map((x) => x.id), ['tuyo', 'curso', 'listo']);
    assert.deepEqual(g[2].encargos.map((e) => e.id), ['w', 'x']);
    assert.equal(proveedorDeModelo('gemini-4-neon-high'), 'gemini');
    assert.equal(proveedorDeModelo('claude-opus-5-5'), 'claude');
  });
});

describe('inicio: recorrido del encargo', async () => {
  const { resumirUltimoEncargo } = await import('../panel/web/mando.js');
  it('explica cada etapa y cuenta las completas', () => {
    const r = resumirUltimoEncargo({ estado: 'aprobado', correcciones: 0, ejecuciones: [{ segundos: 77 }],
      revisiones: [{ verificaciones: [{ nombre: 'pruebas', ok: true }, { nombre: 'sintaxis', ok: true }] }] });
    assert.equal(r.hechas, 3);
    assert.deepEqual(r.etapas.map((e) => e.detalle), ['Listo', 'Tardó 1 min 17 s', '2 comprobaciones', '¿Lo integro?', 'Pendiente']);
  });
});

describe('consumo: textos claros de la franja', async () => {
  const { textosFranja } = await import('../panel/web/util.js');
  it('nombra la medida y el periodo en palabras', () => {
    const t = textosFranja('salida', '7d', 3);
    assert.equal(t.titulo, 'Tokens escritos en los últimos 7 días');
    assert.equal(t.dias, '3 de 7');
    assert.equal(textosFranja('entrada', 'todo', 5).dias, '5');
    assert.match(textosFranja('cacheLeida', '30d', 0).titulo, /caché en los últimos 30 días/);
  });
});

describe('pedido desde Inicio', async () => {
  const { destinoPedido, esEnvio } = await import('../panel/web/pedido.js');
  it('elige la ruta según el proyecto y cae en General si no existe', () => {
    const lista = [{ id: 'web', nombre: 'Mi Web' }];
    assert.deepEqual([destinoPedido('web', lista).url, destinoPedido('web', lista).invitacion], ['/api/proyectos/web/sesiones', '¿Qué hacemos en Mi Web?']);
    for (const [id, l] of [['', lista], ['borrado', lista], ['web', null]]) assert.deepEqual([destinoPedido(id, l).id, destinoPedido(id, l).url], ['', '/api/sesiones']);
  });
  it('Enter envía, Mayús+Enter no y tampoco un acento a medio escribir', () => {
    assert.deepEqual([{ key: 'Enter' }, { key: 'Enter', shiftKey: true }, { key: 'Enter', isComposing: true }, { key: 'a' }].map(esEnvio), [true, false, false, false]);
  });
});

describe('memoria: apuntes con origen y temas por proyecto', async () => {
  const { construirMemoria, repartirCorrecciones, extraerApuntes, partirApunte, dividirTemas, normalizarTexto } = await import('../panel/web/util.js');
  it('separa la regla, el porqué y la procedencia', () => {
    const { apuntes, resto } = extraerApuntes('# Lecciones\n\n- [error] El detector marcaba \'clave: "x"\' como secreto: es un falso positivo. (2026-12-15, link-002)\n- [acierto] Regla\n  en dos líneas (con aclaración)\n\nTexto suelto');
    assert.equal(apuntes[0].titulo, 'El detector marcaba \'clave: "x"\' como secreto');
    assert.equal(apuntes[0].detalle, 'Es un falso positivo.');
    assert.deepEqual([apuntes[0].tipo, apuntes[0].fecha, apuntes[0].encargo], ['error', '2026-12-15', 'link-002']);
    assert.equal(apuntes[1].texto, 'Regla en dos líneas (con aclaración)');
    assert.equal(resto, 'Texto suelto');
    assert.equal(partirApunte('Sin separador').detalle, '');
  });

  it('junta lo aprendido en todos lados y dice dónde se encontró', () => {
    const m = construirMemoria({
      globales: {
        lecciones: '- [error] Uno (2026-12-14, web-001)',
        decisiones: '- Regla (usuario, 2026-12-14)',
        modelos: '# Modelos\n\n<!-- medido:inicio -->\n## Qué modelo conviene\nTabla\n<!-- medido:fin -->\n\n## Observaciones\n- Prefiero neon-low en CSS.\n',
      },
      proyectos: {
        web: {
          contexto: '# Web\n\nRegistrado.\n\n## Qué es y para quién\nUna tienda. Vende.\n\n```\n## no es tema\n```\n',
          lecciones: '- [error] Dos (2026-12-15)\n- Sin marcar',
        },
        vacio: {},
      },
    }, [{ id: 'web', nombre: 'Mi Web' }], [{ id: 'web-001', proyecto: 'web', titulo: 'Portada' }]);
    assert.deepEqual(m.errores.map((a) => [a.titulo, a.origenNombre, a.ambito, a.encargoTitulo]),
      [['Dos', 'Mi Web', 'web', null], ['Uno', 'Mi Web', null, 'Portada']]);
    assert.equal(m.reglas[0].autor, 'usuario');
    assert.equal(m.notas.length, 1);
    assert.equal(m.modelos, '- Prefiero neon-low en CSS.');
    assert.equal(construirMemoria({ globales: { modelos: '<!-- medido:inicio -->Tabla<!-- medido:fin -->\n\n## Observaciones\n<!-- vacío -->\n' } }).modelos, '');
    const web = m.proyectos.find((p) => p.id === 'web');
    assert.equal(web.resumen, 'Una tienda.');
    assert.deepEqual(web.temas.map((t) => t.titulo), ['Qué es y para quién', 'Ficha del registro']);
    assert.deepEqual(construirMemoria(null).proyectos, []);
    assert.deepEqual(dividirTemas(''), []);
  });

  it('separa los errores de Claude y dice de quién fue cada corrección', () => {
    const m = construirMemoria({ globales: { lecciones: '- [error] Error de Claude: por esto (2026-12-16, web-001, claude:planear, #interfaz)\n- [error] De Gemini (2026-12-16, web-001)' } });
    assert.deepEqual(m.propios.map((a) => [a.titulo, a.momento, a.encargo, a.tipos]), [['Error de Claude', 'planear', 'web-001', ['interfaz']]]);
    assert.deepEqual(m.errores.map((a) => a.titulo), ['De Gemini']);
    assert.deepEqual(repartirCorrecciones([{ correcciones: 3, correccionesUsuario: [2], correccionesClaude: [3] }, { correcciones: 1 }, {}]), { gemini: 2, claude: 1, usuario: 1, total: 4 });
    assert.deepEqual(repartirCorrecciones(null), { gemini: 0, claude: 0, usuario: 0, total: 0 });
  });

  it('busca sin importar acentos y conserva la longitud para resaltar', () => {
    assert.equal(normalizarTexto('Revisión ÑU'), 'revision nu');
    assert.equal(normalizarTexto('a😀É').length, 'a😀É'.length);
  });
});

describe('consumo: Claude y Gemini por proyecto', async () => {
  const { agruparConsumoPorProyecto } = await import('../panel/web/util.js');
  it('separa por proveedor y deja al final lo no registrado', () => {
    const r = agruparConsumoPorProyecto([
      { proyecto: '(no registrados)', proveedor: 'claude', salida: 900 },
      { proyecto: 'a', proveedor: 'claude', salida: 30, entrada: 5 },
      { proyecto: 'a', proveedor: 'antigravity', salida: 10 },
      { proyecto: 'b', proveedor: 'antigravity', salida: 70 },
      { proyecto: 'c', proveedor: 'claude', salida: 0 },
    ], 'salida');
    assert.deepEqual(r, [
      { etiqueta: 'b', valor: 70, claude: 0, gemini: 70 },
      { etiqueta: 'a', valor: 40, claude: 30, gemini: 10 },
      { etiqueta: '(no registrados)', valor: 900, claude: 900, gemini: 0 },
    ]);
  });
});

describe('paleta: sin verdes de marca heredados', () => {
  it('tema.css, estilos.css, graficas.js y util.js no contienen verdes de marca del tema anterior', () => {
    const archivos = ['tema.css', 'estilos.css', 'graficas.js', 'util.js'];
    const prohibidos = [
      /rgba\(\s*166\s*,\s*238\s*,\s*134\s*,/i,
      /#A6EE86\b/i,
      /#C9FF8F\b/i,
      /#7FD08A\b/i,
      /rgba\(\s*190\s*,\s*255\s*,\s*200\s*,/i,
      /rgba\(\s*196\s*,\s*255\s*,\s*208\s*,/i,
      /rgba\(\s*150\s*,\s*236\s*,\s*120\s*,/i,
      /rgba\(\s*40\s*,\s*160\s*,\s*110\s*,/i,
      /rgba\(\s*220\s*,\s*255\s*,\s*170\s*,/i,
      /#C3D2C6\b/i,
      /#B5C5B9\b/i,
    ];

    for (const nombre of archivos) {
      const contenido = fs.readFileSync(path.join(WEB_DIR, nombre), 'utf8');
      for (const re of prohibidos) {
        assert.equal(re.test(contenido), false, `${nombre} no debe contener el verde de marca ${re}`);
      }
    }
  });
});

describe('panel: Consumo y Memoria con rendimiento de modelos', async () => {
  const { crearVistaConsumo, resumirTipoModelos, nombreCortoModelo } = await import('../panel/web/consumo.js');
  const { crearVistaMemoria } = await import('../panel/web/memoria.js');

  it('resumirTipoModelos y nombreCortoModelo resuelven uno o varios modelos y quitan prefijos', () => {
    assert.equal(nombreCortoModelo('gemini-4-neon-low'), 'neon-low');
    assert.equal(nombreCortoModelo('gemini-pro-orchestrator-neon'), 'orchestrator-neon');
    assert.equal(nombreCortoModelo('claude-opus-5-5'), 'opus-5-5');

    // Mismo modelo en todas las variantes: usa motivo y probar de la variante con más jobs, terminado en punto.
    assert.deepEqual(resumirTipoModelos([
      { nivel: 'sencillo', area: 'web', modelo: 'gemini-4-neon-low', probar: null, motivo: 'motivo menor', jobs: 1 },
      { nivel: 'normal', area: 'node', modelo: 'gemini-4-neon-low', probar: 'gemini-4-hydrogen-high', motivo: 'acertó a la primera en sus últimos 3 jobs', jobs: 4 },
    ]), {
      modelos: ['gemini-4-neon-low'],
      textoModelos: 'neon-low',
      motivo: 'Acertó a la primera en sus últimos 3 jobs.',
      probar: 'gemini-4-hydrogen-high',
    });

    // Modelos distintos: ordenados por suma de jobs descendente, unidos con «o», sin probar arriba.
    assert.deepEqual(resumirTipoModelos([
      { nivel: 'sencillo', area: 'web', modelo: 'gemini-4-neon-low', probar: 'gemini-4-hydrogen-high', motivo: 'a', jobs: 2 },
      { nivel: 'normal', area: 'node', modelo: 'gemini-4-neon-medium', probar: null, motivo: 'b', jobs: 5 },
      { nivel: 'normal', area: 'web', modelo: 'gemini-4-neon-low', probar: null, motivo: 'c', jobs: 1 },
    ]), {
      modelos: ['gemini-4-neon-medium', 'gemini-4-neon-low'],
      textoModelos: 'neon-medium o neon-low',
      motivo: 'Depende del área y la dificultad. Ábrelo para ver cada caso.',
      probar: null,
    });

    assert.deepEqual(resumirTipoModelos([]), { modelos: [], textoModelos: '', motivo: '', probar: null });
  });

  function crearDomSimulado() {
    const crearNodo = (tag) => {
      const listeners = new Map();
      return {
        tag,
        className: '',
        textContent: '',
        value: '',
        hidden: false,
        open: false,
        isConnected: true,
        style: {},
        dataset: {},
        attrs: {},
        children: [],
        get firstChild() { return this.children[0] || null; },
        get childElementCount() { return this.children.filter((c) => c && typeof c === 'object' && c.tag).length; },
        setAttribute(k, v) { if (k === 'class') this.className = v; this.attrs[k] = v; },
        removeAttribute(k) { delete this.attrs[k]; },
        removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
        append(...items) { this.children.push(...items); },
        addEventListener(ev, fn) { (listeners.get(ev) || listeners.set(ev, []).get(ev)).push(fn); },
        removeEventListener() {},
        contains() { return false; },
        dispatch(ev) { for (const fn of listeners.get(ev) || []) fn({ target: this }); },
        querySelector(sel) {
          if (sel === '.franja-etiqueta span:last-child') {
            const etiq = this.children.find((c) => String(c.className || '').includes('franja-etiqueta'));
            return etiq?.children?.at(-1) || null;
          }
          return null;
        },
      };
    };
    return {
      hidden: false,
      createElement: crearNodo,
      createElementNS: (_ns, tag) => crearNodo(tag),
      createTextNode: (t) => ({ tipo: 'texto', textContent: t }),
      createDocumentFragment: () => crearNodo('#fragment'),
      addEventListener() {},
      removeEventListener() {},
    };
  }

  function recolectarTextos(nodo) {
    if (!nodo || typeof nodo !== 'object') return [];
    if (nodo.tipo === 'texto') return [nodo.textContent];
    const propios = nodo.textContent ? [nodo.textContent] : [];
    return [...propios, ...(nodo.children || []).flatMap(recolectarTextos)];
  }

  function buscarPorTag(nodo, tag, res = []) {
    if (!nodo || typeof nodo !== 'object') return res;
    if (nodo.tag === tag) res.push(nodo);
    for (const h of nodo.children || []) buscarPorTag(h, tag, res);
    return res;
  }

  it('muestra «Qué modelo rinde mejor» en Consumo, elimina «Detalle de medidas» y conserva tipos abiertos', () => {
    const docPrevio = globalThis.document;
    globalThis.document = crearDomSimulado();
    try {
      const vista = crearVistaConsumo();
      const baseRendimiento = {
        jobs: 7,
        modelos: [
          { modelo: 'gemini-4-neon-low', jobs: 4, primera: 4, correcciones: 0, claude: 0, puntos: 2.5, estimado: true, segundos: 180, salida: 1200, tipos: { interfaz: 4 } },
          { modelo: 'gemini-4-neon-medium', jobs: 3, primera: 2, correcciones: 1, claude: 0, puntos: 6, estimado: false, segundos: 240, salida: 2400, tipos: { codigo: 3 } },
        ],
        destacados: {
          acierta: { modelo: 'gemini-4-neon-low', jobs: 4, primera: 4 },
          gasta: { modelo: 'gemini-4-neon-low', jobs: 4, puntos: 2.5, estimado: true },
          rapido: { modelo: 'gemini-4-neon-low', jobs: 4, segundos: 180 },
        },
        tipos: [
          {
            tipo: 'interfaz',
            jobs: 4,
            variantes: [
              { nivel: 'sencillo', area: 'web', modelo: 'gemini-4-neon-low', probar: 'gemini-4-hydrogen-high', motivo: 'acertó a la primera en su último job', jobs: 2 },
              { nivel: 'normal', area: 'web', modelo: 'gemini-4-neon-medium', probar: null, motivo: 'es con el que se empieza; todavía no tiene jobs así para medirlo', jobs: 2 },
            ],
            modelos: [{ modelo: 'gemini-4-neon-low', jobs: 4, primera: 4, correcciones: 0, claude: 0, puntos: 2.5, estimado: true, segundos: 180, salida: 1200 }],
            claude: [{ modelo: 'claude-opus-5-5', jobs: 4, primera: 3 }],
          },
          {
            tipo: 'codigo',
            jobs: 3,
            variantes: [{ nivel: 'normal', area: 'node', modelo: 'gemini-4-neon-medium', probar: null, motivo: 'acertó a la primera en sus últimos 2 jobs', jobs: 3 }],
            modelos: [{ modelo: 'gemini-4-neon-medium', jobs: 3, primera: 2, correcciones: 1, claude: 0, puntos: 6, estimado: false, segundos: 240, salida: 2400 }],
            claude: [{ modelo: 'claude-sonnet-5-5', jobs: 1, primera: 1 }],
          },
        ],
      };

      vista.actualizar({ ahora: '2026-12-16T18:00:00Z', proyectos: [], consumo: [], rendimiento: baseRendimiento });
      const todo = recolectarTextos(vista.elemento).join(' ');
      assert.match(todo, /Qué modelo rinde mejor/);
      assert.match(todo, /Los modelos más fuertes suelen recibir los jobs más difíciles: para comparar parejo, abre cada tipo de job\./);
      assert.match(todo, /7 jobs terminados/);
      assert.match(todo, /Comparación de modelos/);
      assert.match(todo, /Cuál uso para cada tipo de job/);
      assert.match(todo, /neon-low o neon-medium/);
      assert.match(todo, /Depende del área y la dificultad\. Ábrelo para ver cada caso\./);
      assert.match(todo, /Próxima prueba:\s*hydrogen-high\s*\./);
      assert.match(todo, /Según el área y la dificultad/);
      assert.match(todo, /De los 4 jobs que planeó\s+opus-5-5\s+, 3 salieron a la primera\./);
      assert.match(todo, /El único job que planeó\s+sonnet-5-5\s+salió a la primera\./);
      assert.doesNotMatch(todo, /Detalle de medidas/);
      assert.doesNotMatch(todo, /Modelos en jobs cerrados/);

      // Todos los <details> de tipos empiezan cerrados; al abrir uno, sigue abierto tras actualizar datos.
      const detallesAntes = buscarPorTag(vista.elemento, 'details');
      assert.equal(detallesAntes.length, 2);
      assert.equal(detallesAntes[0].open, false);
      assert.equal(detallesAntes[1].open, false);

      detallesAntes[0].open = true;
      detallesAntes[0].dispatch('toggle');

      // Llegan datos nuevos -> se redibuja y el tipo abierto sigue abierto.
      vista.actualizar({
        ahora: '2026-12-16T18:05:00Z',
        proyectos: [],
        consumo: [],
        rendimiento: { ...baseRendimiento, jobs: 8 },
      });
      const detallesDespues = buscarPorTag(vista.elemento, 'details');
      assert.equal(detallesDespues.length, 2);
      assert.equal(detallesDespues[0].open, true);
      assert.equal(detallesDespues[1].open, false);
    } finally {
      globalThis.document = docPrevio;
    }
  });

  it('quita «Qué modelo rinde mejor» de Memoria y solo muestra «Observaciones sobre los modelos» si hay texto a mano', () => {
    const docPrevio = globalThis.document;
    globalThis.document = crearDomSimulado();
    try {
      const vista = crearVistaMemoria({ alRecargar() {}, abrirEncargo() {} });

      // Solo sección medida y Observaciones vacío -> no aparece ni «Qué modelo rinde mejor» ni «Observaciones sobre los modelos».
      vista.actualizarNotas({
        globales: {
          lecciones: '',
          decisiones: '',
          archivadas: '',
          modelos: '<!-- medido:inicio -->\n## Tabla\nDatos\n<!-- medido:fin -->\n\n## Observaciones\n',
        },
        proyectos: {},
      });
      const sinObs = recolectarTextos(vista.elemento).join(' ');
      assert.doesNotMatch(sinObs, /Qué modelo rinde mejor/);
      assert.doesNotMatch(sinObs, /Observaciones sobre los modelos/);

      // Con texto escrito a mano bajo ## Observaciones -> muestra «Observaciones sobre los modelos».
      vista.actualizarNotas({
        globales: {
          lecciones: '',
          decisiones: '',
          archivadas: '',
          modelos: '<!-- medido:inicio -->\n## Tabla\nDatos\n<!-- medido:fin -->\n\n## Observaciones\nUsar neon-low para ajustes visuales.\n',
        },
        proyectos: {},
      });
      const conObs = recolectarTextos(vista.elemento).join(' ');
      assert.doesNotMatch(conObs, /Qué modelo rinde mejor/);
      assert.match(conObs, /Observaciones sobre los modelos/);
      assert.match(conObs, /Usar neon-low para ajustes visuales/);
    } finally {
      globalThis.document = docPrevio;
    }
  });
});
