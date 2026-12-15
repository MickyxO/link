import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { guardarJson } from '../scripts/datos.mjs';
import { avanceEnVivo, resumirEncargo, crearServidor } from '../panel/servidor.mjs';
import { resumirUltimoEncargo, crearBloqueAvance, etiquetaClaseEjecucion } from '../panel/web/avance.js';
import { resumirUltimoEncargo as resumirDesdeMando } from '../panel/web/mando.js';
import { parsearRuta } from '../panel/web/app.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIR = path.join(RAIZ, 'panel', 'web');

function obtenerPidMuerto() {
  const r = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { windowsHide: true });
  return r.pid;
}

function peticion({ puerto, metodo = 'GET', ruta = '/' }) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: puerto,
      method: metodo,
      path: ruta,
      headers: { Host: `127.0.0.1:${puerto}` },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const texto = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(texto); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, texto, json });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('avanceEnVivo en el servidor', () => {
  let base;
  let dirEnc;
  let copia;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-avance-'));
    dirEnc = path.join(base, 'encargos', 'demo-001');
    copia = path.join(base, 'trabajo', 'demo-001');
    fs.mkdirSync(dirEnc, { recursive: true });
    fs.mkdirSync(copia, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('devuelve null si el job no está vivo', () => {
    assert.equal(avanceEnVivo(dirEnc, { estado: 'por-revisar', pid: process.pid }), null);
    assert.equal(avanceEnVivo(dirEnc, { estado: 'trabajando', pid: obtenerPidMuerto() }), null);
  });

  it('lee por partes con línea incompleta y UTF-8 cortado, suma usage sin result y no repite archivos', () => {
    const inicio = '2026-12-15T12:00:00.000Z';
    const ahoraMs = Date.parse('2026-12-15T12:02:05.000Z');
    const encargo = {
      id: 'demo-001',
      proyecto: 'demo',
      titulo: 'Prueba',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-15T11:59:00.000Z',
      copia,
      estado: 'trabajando',
      pid: process.pid,
      correcciones: 0,
      ejecuciones: [],
      enCurso: { n: 1, inicio, modelo: 'gemini-4-neon-high', clase: 'encargo' },
    };

    const logPath = path.join(dirEnc, 'agy-1.jsonl');
    const secreto = 'SECRETO_OUTPUT_NO_DEBE_SALIR';

    // Parte 1: varias líneas completas + inicio de una línea cortada a la mitad de un carácter UTF-8 multibyte (ó = 0xC3 0xB3).
    const parte1Lineas = [
      JSON.stringify({ event: 'init', conversation_id: 'c1', init: { model: 'gemini-4-neon-high' } }),
      JSON.stringify({
        event: 'step_update',
        step_update: {
          step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'write_file',
          tool_info: { name: 'write_file', parameters: { Path: path.join(copia, 'panel', 'nuevo.mjs') }, output: secreto },
          usage: { input_tokens: 1000, output_tokens: 200, thinking_tokens: 50, cache_read_tokens: 5000 },
        },
      }),
      // Archivo dentro de .link/ debe ignorarse.
      JSON.stringify({
        event: 'step_update',
        step_update: {
          step_index: 2, state: 'DONE', step_type: 'tool', tool_name: 'write_file',
          tool_info: { name: 'write_file', parameters: { Path: path.join(copia, '.link', 'encargo.md') } },
        },
      }),
      // Un archivo creado que después se edita sigue siendo "nuevo" y no se duplica.
      JSON.stringify({
        event: 'step_update',
        step_update: {
          step_index: 3, state: 'DONE', step_type: 'tool', tool_name: 'edit_file',
          tool_info: { name: 'edit_file', parameters: { Path: path.join(copia, 'panel', 'nuevo.mjs') } },
        },
      }),
    ].join('\n') + '\n';

    const lineaUtf8 = JSON.stringify({
      event: 'step_update',
      step_update: {
        step_index: 4, state: 'DONE', step_type: 'tool', tool_name: 'edit_file',
        tool_info: { name: 'edit_file', parameters: { Path: path.join(copia, 'src', 'acción-🚀.js') } },
        usage: { input_tokens: 500, output_tokens: 300, thinking_tokens: 20, cache_read_tokens: 1000 },
      },
    }) + '\n';
    const bufUtf8 = Buffer.from(lineaUtf8, 'utf8');
    // Corta exactamente dentro del carácter 'ó' (0xC3 0xB3) y antes del final de la línea.
    const idxO = bufUtf8.indexOf(Buffer.from('ó', 'utf8'));
    assert.ok(idxO > 0);
    const corte = idxO + 1;

    fs.writeFileSync(logPath, Buffer.concat([Buffer.from(parte1Lineas, 'utf8'), bufUtf8.subarray(0, corte)]));

    const av1 = avanceEnVivo(dirEnc, encargo, ahoraMs);
    assert.equal(av1.n, 1);
    assert.equal(av1.modelo, 'gemini-4-neon-high');
    assert.equal(av1.clase, 'encargo');
    assert.equal(av1.inicio, inicio);
    assert.equal(av1.segundos, 125);
    assert.equal(av1.acciones, 3);
    assert.deepEqual(av1.uso, { input_tokens: 1000, output_tokens: 200, thinking_tokens: 50, cache_read_tokens: 5000 });
    assert.deepEqual(av1.archivos, [{ archivo: 'panel/nuevo.mjs', cambio: 'nuevo' }]);
    assert.equal(av1.actual, null);
    assert.equal(JSON.stringify(av1).includes(secreto), false);

    // Parte 2: llegan los bytes restantes del carácter UTF-8 + paso ACTIVE + evento result con usage acumulado enorme.
    const lineaActive = JSON.stringify({
      event: 'step_update',
      step_update: {
        step_index: 5, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command',
        tool_info: { name: 'run_command', parameters: { CommandLine: 'node --test' } },
      },
    }) + '\n';
    const lineaTextoUsage = JSON.stringify({
      event: 'step_update',
      step_update: {
        step_index: 6, state: 'DONE', step_type: 'text',
        usage: { input_tokens: 250, output_tokens: 100, thinking_tokens: 30, cache_read_tokens: 2000 },
      },
    }) + '\n';

    fs.appendFileSync(logPath, Buffer.concat([bufUtf8.subarray(corte), Buffer.from(lineaActive + lineaTextoUsage, 'utf8')]));

    const av2 = avanceEnVivo(dirEnc, encargo, ahoraMs + 3000);
    assert.equal(av2.segundos, 128);
    assert.equal(av2.acciones, 4);
    assert.deepEqual(av2.uso, { input_tokens: 1750, output_tokens: 600, thinking_tokens: 100, cache_read_tokens: 8000 });
    assert.deepEqual(av2.archivos, [
      { archivo: 'panel/nuevo.mjs', cambio: 'nuevo' },
      { archivo: 'src/acción-🚀.js', cambio: 'modificado' },
    ]);
    assert.deepEqual(av2.actual, { herramienta: 'run_command', objetivo: 'node --test' });

    // Parte 3: llega evento result con usage acumulado enorme -> NO debe sumarse, y limpia actual.
    const lineaResult = JSON.stringify({
      event: 'result',
      result: {
        status: 'SUCCESS',
        response: secreto,
        usage: { input_tokens: 999999, output_tokens: 999999, thinking_tokens: 999999, cache_read_tokens: 999999 },
      },
    }) + '\n';
    fs.appendFileSync(logPath, lineaResult);

    const av3 = avanceEnVivo(dirEnc, encargo, ahoraMs + 6000);
    assert.deepEqual(av3.uso, { input_tokens: 1750, output_tokens: 600, thinking_tokens: 100, cache_read_tokens: 8000 });
    assert.equal(av3.actual, null);
    assert.equal(JSON.stringify(av3).includes(secreto), false);

    // Parte 4: si el archivo se achica, reinicia la cuenta desde cero.
    fs.writeFileSync(logPath, JSON.stringify({
      event: 'step_update',
      step_update: {
        step_index: 1, state: 'DONE', step_type: 'text',
        usage: { input_tokens: 10, output_tokens: 5, thinking_tokens: 0, cache_read_tokens: 0 },
      },
    }) + '\n');
    const av4 = avanceEnVivo(dirEnc, encargo, ahoraMs + 9000);
    assert.deepEqual(av4.uso, { input_tokens: 10, output_tokens: 5, thinking_tokens: 0, cache_read_tokens: 0 });
    assert.equal(av4.acciones, 0);
    assert.deepEqual(av4.archivos, []);

    // Parte 5: si deja de estar vivo, olvida el estado en memoria.
    assert.equal(avanceEnVivo(dirEnc, { ...encargo, estado: 'por-revisar' }, ahoraMs + 10000), null);
  });

  it('cuando falta enCurso usa la fecha del archivo agy-<n>.jsonl y, si no existe, creado', () => {
    const creado = '2026-12-15T10:00:00.000Z';
    const ahoraMs = Date.parse('2026-12-15T10:05:00.000Z');
    const sinEnCurso = {
      id: 'demo-001',
      proyecto: 'demo',
      modeloInicial: 'gemini-4-neon-high',
      creado,
      copia,
      estado: 'trabajando',
      pid: process.pid,
      correcciones: 0,
      ejecuciones: [],
    };

    // Sin agy-1.jsonl todavía -> usa creado.
    const avSinArchivo = avanceEnVivo(dirEnc, sinEnCurso, ahoraMs);
    assert.equal(avSinArchivo.n, 1);
    assert.equal(avSinArchivo.inicio, creado);
    assert.equal(avSinArchivo.segundos, 300);

    // Al aparecer agy-1.jsonl -> usa su fecha de creación (birthtime).
    const logPath = path.join(dirEnc, 'agy-1.jsonl');
    fs.writeFileSync(logPath, JSON.stringify({ event: 'init', init: { model: 'gemini-4-carbon-high' } }) + '\n');
    const st = fs.statSync(logPath);
    const esperadoMs = st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs;
    const avConArchivo = avanceEnVivo(dirEnc, sinEnCurso, esperadoMs + 42_000);
    assert.equal(avConArchivo.inicio, new Date(esperadoMs).toISOString());
    assert.equal(avConArchivo.segundos, 42);
    assert.equal(avConArchivo.modelo, 'gemini-4-carbon-high');
  });

  it('suma intento anterior + en curso en una corrección y no duplica al terminar', async () => {
    const home = path.join(base, 'home');
    const origHome = process.env.LINK_HOME;
    const origAgy = process.env.LINK_AGY;
    process.env.LINK_HOME = home;
    process.env.LINK_AGY = path.join(base, 'agy-inexistente.exe');

    let instancia;
    try {
      guardarJson(path.join(home, 'proyectos', 'demo', 'proyecto.json'), {
        id: 'demo', nombre: 'Demo', ruta: path.join(base, 'repo'),
        verificaciones: [], enlaces: [], instalar: [], permitidos: [],
      });

      const dJob = path.join(home, 'proyectos', 'demo', 'encargos', 'demo-007');
      const fJob = path.join(dJob, 'encargo.json');
      const inicioCorr = new Date(Date.now() - 40_000).toISOString();
      const jobVivo = {
        id: 'demo-007',
        proyecto: 'demo',
        titulo: 'Corrección viva',
        tipo: 'codigo',
        modeloInicial: 'gemini-4-neon-high',
        creado: '2026-12-15T10:00:00.000Z',
        copia,
        estado: 'trabajando',
        pid: process.pid,
        correcciones: 1,
        ejecuciones: [
          { n: 1, modelo: 'gemini-4-neon-high', clase: 'encargo', segundos: 60, uso: { input_tokens: 1000, output_tokens: 400, thinking_tokens: 50, cache_read_tokens: 5000 } },
        ],
        enCurso: { n: 2, inicio: inicioCorr, modelo: 'gemini-4-carbon-high', clase: 'correccion-1' },
      };
      guardarJson(fJob, jobVivo);
      fs.writeFileSync(path.join(dJob, 'agy-2.jsonl'), JSON.stringify({
        event: 'step_update',
        step_update: {
          step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'edit_file',
          tool_info: { name: 'edit_file', parameters: { Path: path.join(copia, 'a.js') } },
          usage: { input_tokens: 500, output_tokens: 200, thinking_tokens: 10, cache_read_tokens: 1000 },
        },
      }) + '\n');

      instancia = crearServidor({ puerto: 0, autoMedir: false, autoCuota: false, sinLanzar: true });
      const puerto = await instancia.iniciar();

      const estado = await peticion({ puerto, ruta: '/api/estado' });
      const item = estado.json.encargos.find((x) => x.id === 'demo-007');
      assert.equal(item.vivo, true);
      assert.equal(item.modeloActual, 'gemini-4-carbon-high');
      assert.ok(item.segundos >= 99 && item.segundos <= 105, `segundos=${item.segundos}`);
      assert.deepEqual(item.uso, { input_tokens: 1500, output_tokens: 600, thinking_tokens: 60, cache_read_tokens: 6000 });
      assert.equal(item.avance.n, 2);
      assert.deepEqual(item.avance.archivos, [{ archivo: 'a.js', cambio: 'modificado' }]);

      const det = await peticion({ puerto, ruta: '/api/encargos/demo-007' });
      assert.equal(det.status, 200);
      assert.equal(det.json.avance.n, 2);
      assert.equal(det.json.avance.uso.output_tokens, 200);

      // Si el intento 2 ya está guardado en ejecuciones pero pid aún no se borró: no cuenta dos veces.
      const resSinDoblar = resumirEncargo({
        ...jobVivo,
        ejecuciones: [
          ...jobVivo.ejecuciones,
          { n: 2, modelo: 'gemini-4-carbon-high', clase: 'correccion-1', segundos: 41, uso: { input_tokens: 500, output_tokens: 200, thinking_tokens: 10, cache_read_tokens: 1000 } },
        ],
      }, { dir: dJob });
      assert.equal(resSinDoblar.avance, null);
      assert.equal(resSinDoblar.segundos, 101);
      assert.equal(resSinDoblar.uso.output_tokens, 600);

      // Al terminar normalmente (por-revisar, sin pid ni enCurso): tampoco duplica.
      guardarJson(fJob, {
        ...jobVivo,
        estado: 'por-revisar',
        pid: undefined,
        enCurso: undefined,
        ejecuciones: [
          ...jobVivo.ejecuciones,
          { n: 2, modelo: 'gemini-4-carbon-high', clase: 'correccion-1', segundos: 41, uso: { input_tokens: 500, output_tokens: 200, thinking_tokens: 10, cache_read_tokens: 1000 } },
        ],
      });
      const estadoFin = await peticion({ puerto, ruta: '/api/estado' });
      const itemFin = estadoFin.json.encargos.find((x) => x.id === 'demo-007');
      assert.equal(itemFin.vivo, false);
      assert.equal(itemFin.avance, null);
      assert.equal(itemFin.segundos, 101);
      assert.equal(itemFin.uso.output_tokens, 600);
    } finally {
      if (instancia) await instancia.cerrar();
      if (origHome === undefined) delete process.env.LINK_HOME; else process.env.LINK_HOME = origHome;
      if (origAgy === undefined) delete process.env.LINK_AGY; else process.env.LINK_AGY = origAgy;
    }
  });
});

describe('avance en interfaz, rutas y textos de jobs', () => {
  it('reexporta resumirUltimoEncargo desde mando.js y arma frases y datos en vivo', () => {
    assert.equal(resumirDesdeMando, resumirUltimoEncargo);

    const normal = resumirUltimoEncargo({
      estado: 'trabajando',
      correcciones: 0,
      modeloInicial: 'gemini-4-neon-high',
      ejecuciones: [],
      avance: {
        n: 1,
        modelo: 'gemini-4-neon-high',
        clase: 'encargo',
        segundos: 125,
        uso: { output_tokens: 1400 },
        acciones: 7,
        archivos: [{ archivo: 'panel/web/avance.js', cambio: 'nuevo' }],
        actual: { herramienta: 'edit_file', objetivo: './a.js' },
      },
    }, { vivo: true });

    assert.equal(normal.frase, 'Gemini (gemini-4-neon-high) está programando ahora mismo; lleva 2 min 05 s.');
    assert.equal(normal.etapas[0].nombre, 'Pedido listo');
    assert.equal(normal.etapas[0].detalle, 'Listo');
    assert.equal(normal.archivosEnVivo, true);
    assert.equal(normal.acciones, 7);
    assert.equal(normal.salida, 1400);
    assert.deepEqual(normal.archivos, [{ archivo: 'panel/web/avance.js', cambio: 'nuevo' }]);

    const corr = resumirUltimoEncargo({
      estado: 'trabajando',
      correcciones: 1,
      modeloInicial: 'gemini-4-neon-high',
      ejecuciones: [{ n: 1, segundos: 60 }],
      avance: {
        n: 2,
        modelo: 'gemini-4-carbon-high',
        clase: 'correccion-1',
        segundos: 35,
        uso: { output_tokens: 500 },
        acciones: 2,
        archivos: [],
        actual: null,
      },
    }, { vivo: true });

    assert.equal(corr.frase, 'Gemini (gemini-4-carbon-high) está corrigiendo ahora mismo (corrección 1 de 2); lleva 35 s.');
    assert.equal(corr.segundosIntento, 35);
    assert.equal(corr.segundos, 95);

    assert.equal(etiquetaClaseEjecucion('encargo'), 'primer intento');
    assert.equal(etiquetaClaseEjecucion('correccion-1'), 'corrección 1');
    assert.equal(etiquetaClaseEjecucion('correccion-2'), 'corrección 2');
    assert.equal(etiquetaClaseEjecucion('continuacion'), 'continuación');
  });

  it('el tick del bloque de avance actualiza solo el texto del tiempo sin redibujar el DOM', () => {
    const docPrevio = globalThis.document;
    const crearNodo = (tag) => {
      const n = {
        tag,
        className: '',
        textContent: '',
        title: '',
        attrs: {},
        children: [],
        get firstChild() { return this.children[0] || null; },
        get childElementCount() { return this.children.filter((c) => c.tag).length; },
        setAttribute(k, v) { this.attrs[k] = v; },
        removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
        append(...items) { this.children.push(...items); },
      };
      return n;
    };
    globalThis.document = {
      createElement: crearNodo,
      createElementNS: (_, tag) => crearNodo(tag),
      createTextNode: (t) => ({ tipo: 'texto', textContent: t }),
    };

    try {
      const bloque = crearBloqueAvance();
      const resumen = resumirUltimoEncargo({
        estado: 'trabajando',
        correcciones: 0,
        modeloInicial: 'gemini-4-neon-high',
        avance: { n: 1, modelo: 'gemini-4-neon-high', clase: 'encargo', segundos: 60, uso: { output_tokens: 10 }, acciones: 1, archivos: [] },
      }, { vivo: true });

      const t0 = 1_700_000_000_000;
      bloque.actualizar(resumen, t0);
      const fraseNodo = bloque.elemento.children.find((c) => c.className === 'encargo-frase');
      assert.ok(fraseNodo);
      const tiempoNodo = fraseNodo.children[1];
      assert.equal(tiempoNodo.textContent, '1 min 00 s');

      bloque.tick(t0 + 4000);
      assert.equal(bloque.elemento.children.find((c) => c.className === 'encargo-frase'), fraseNodo, 'no debe redibujar el párrafo');
      assert.equal(tiempoNodo.textContent, '1 min 04 s');
    } finally {
      globalThis.document = docPrevio;
    }
  });

  it('soporta rutas #/jobs y redirige #/encargos con replaceState', () => {
    assert.deepEqual(parsearRuta('#/jobs'), { vista: 'encargos', encargoId: null, proyectoId: null, redirigir: null });
    assert.deepEqual(parsearRuta('#/jobs/link-006'), { vista: 'encargos', encargoId: 'link-006', proyectoId: null, redirigir: null });
    assert.deepEqual(parsearRuta('#/encargos'), { vista: 'encargos', encargoId: null, proyectoId: null, redirigir: '#/jobs' });
    assert.deepEqual(parsearRuta('#/encargos/link-006'), { vista: 'encargos', encargoId: 'link-006', proyectoId: null, redirigir: '#/jobs/link-006' });
  });

  it('ningún texto visible en panel/web dice "encargo"', () => {
    const archivos = fs.readdirSync(WEB_DIR).filter((f) => f.endsWith('.js') || f.endsWith('.webmanifest'));
    const patronesVisibles = [
      /\b(?:text|title|'aria-label'|"aria-label"|placeholder|etiqueta|ayuda)\s*:\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g,
      /\.(?:textContent|title)\s*=\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g,
    ];
    for (const nombre of archivos) {
      const contenido = fs.readFileSync(path.join(WEB_DIR, nombre), 'utf8');
      if (nombre.endsWith('.webmanifest')) {
        assert.doesNotMatch(contenido, /\bencargos?\b/i, `${nombre} no debe mencionar encargo`);
        continue;
      }
      for (const re of patronesVisibles) {
        for (const m of contenido.matchAll(re)) {
          const valor = m[1] === '`' ? m[2].replace(/\$\{[^}]*\}/g, '') : m[2];
          assert.doesNotMatch(valor, /\bencargos?\b/i, `${nombre} tiene texto visible con "encargo": ${m[2]}`);
        }
      }
    }
  });
});
