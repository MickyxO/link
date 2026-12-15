import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { guardarJson } from '../scripts/datos.mjs';
import { crearServidor, parsearCuota } from '../panel/servidor.mjs';

function peticion({ puerto, metodo = 'GET', ruta = '/', host, cabeceras = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: puerto,
      method: metodo,
      path: ruta,
      headers: { Host: host ?? `127.0.0.1:${puerto}`, ...cabeceras },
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

function obtenerPidMuerto() {
  const r = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { windowsHide: true });
  return r.pid;
}

describe('servidor local del panel de Link', () => {
  let base;
  let home;
  let claude;
  let instancia;
  let puerto;

  const origEnv = {
    LINK_HOME: process.env.LINK_HOME,
    LINK_CLAUDE_DIR: process.env.LINK_CLAUDE_DIR,
    LINK_AGY: process.env.LINK_AGY,
  };

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-panel-'));
    home = path.join(base, 'home');
    claude = path.join(base, 'claude');
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(claude, { recursive: true });

    process.env.LINK_HOME = home;
    process.env.LINK_CLAUDE_DIR = claude;
    process.env.LINK_AGY = path.join(base, 'agy-inexistente.exe');

    guardarJson(path.join(home, 'proyectos', 'demo', 'proyecto.json'), {
      id: 'demo',
      nombre: 'Demo',
      ruta: path.join(base, 'repos', 'demo'),
      verificaciones: [{ nombre: 'pruebas', comando: 'node --test' }],
      enlaces: [],
      instalar: [],
      permitidos: [],
    });

    instancia = crearServidor({ puerto: 0, autoMedir: false, autoCuota: true });
    puerto = await instancia.iniciar();
  });

  afterEach(async () => {
    if (instancia) await instancia.cerrar();
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('valida Host, método, cabeceras de seguridad, sin CORS y estáticos seguros', async () => {
    const salud = await peticion({ puerto, ruta: '/api/salud' });
    assert.equal(salud.status, 200);
    assert.equal(salud.json.app, 'link');
    assert.equal(salud.json.pid, process.pid);
    assert.equal(salud.headers['x-content-type-options'], 'nosniff');
    assert.equal(salud.headers['cache-control'], 'no-store');
    assert.match(salud.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(salud.headers['access-control-allow-origin'], undefined);

    const localhostOk = await peticion({ puerto, ruta: '/api/salud', host: `localhost:${puerto}` });
    assert.equal(localhostOk.status, 200);

    const hostAjeno = await peticion({ puerto, ruta: '/api/salud', host: 'evil.example:4777' });
    assert.equal(hostAjeno.status, 403);
    assert.equal(hostAjeno.headers['x-content-type-options'], 'nosniff');

    const hostOtroPuerto = await peticion({ puerto, ruta: '/api/salud', host: '127.0.0.1:9999' });
    assert.equal(hostOtroPuerto.status, 403);

    const post = await peticion({ puerto, metodo: 'POST', ruta: '/api/salud' });
    assert.equal(post.status, 405);
    assert.equal(post.headers['cache-control'], 'no-store');

    const head = await peticion({ puerto, metodo: 'HEAD', ruta: '/api/salud' });
    assert.equal(head.status, 200);
    assert.equal(head.texto, '');

    // Estáticos válidos.
    const index = await peticion({ puerto, ruta: '/' });
    assert.equal(index.status, 200);
    assert.match(index.headers['content-type'], /text\/html/);
    assert.match(index.texto, /Link/);

    const appJs = await peticion({ puerto, ruta: '/app.js' });
    assert.equal(appJs.status, 200);
    assert.match(appJs.headers['content-type'], /text\/javascript/);

    // Intentos de salir de panel/web/.
    for (const ataque of ['/../servidor.mjs', '/%2e%2e/servidor.mjs', '/%5c..%5cservidor.mjs', '/a/../../servidor.mjs']) {
      const r = await peticion({ puerto, ruta: ataque });
      assert.equal(r.status, 403, `debe rechazar ${ataque}`);
    }
  });

  it('devuelve 404 para encargo inexistente, tolera un JSON dañado en /api/estado y responde 500 sin caer', async () => {
    const noExiste = await peticion({ puerto, ruta: '/api/encargos/demo-999' });
    assert.equal(noExiste.status, 404);

    const invalido = await peticion({ puerto, ruta: '/api/encargos/no-valido' });
    assert.equal(invalido.status, 400);

    // Un encargo sano y uno con JSON dañado.
    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-001', 'encargo.json'), {
      id: 'demo-001',
      proyecto: 'demo',
      titulo: 'Sano',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-10T10:00:00.000Z',
      estado: 'aprobado',
      correcciones: 0,
      ejecuciones: [],
    });
    const dDanado = path.join(home, 'proyectos', 'demo', 'encargos', 'demo-002');
    fs.mkdirSync(dDanado, { recursive: true });
    fs.writeFileSync(path.join(dDanado, 'encargo.json'), '{ json roto');

    const estado = await peticion({ puerto, ruta: '/api/estado' });
    assert.equal(estado.status, 200);
    assert.equal(estado.json.encargos.length, 1);
    assert.equal(estado.json.encargos[0].id, 'demo-001');
    assert.equal(estado.json.cuota.disponible, false);
    assert.deepEqual(estado.json.cuota.limites, []);

    // Pedir directamente el encargo dañado da 500 JSON y el servidor sigue vivo.
    const roto = await peticion({ puerto, ruta: '/api/encargos/demo-002' });
    assert.equal(roto.status, 500);
    assert.equal(typeof roto.json.error, 'string');

    const sigueVivo = await peticion({ puerto, ruta: '/api/salud' });
    assert.equal(sigueVivo.status, 200);
  });

  it('reporta vivo y espera con pid muerto y vivo, y suma ejecuciones sin usar usoAcumulado', async () => {
    const pidMuerto = obtenerPidMuerto();

    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-001', 'encargo.json'), {
      id: 'demo-001',
      proyecto: 'demo',
      titulo: 'Con pid muerto',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-10T10:00:00.000Z',
      estado: 'trabajando',
      pid: pidMuerto,
      correcciones: 0,
      usoAcumulado: { input_tokens: 99999, output_tokens: 99999, thinking_tokens: 99999, cache_read_tokens: 99999 },
      ejecuciones: [
        { n: 1, modelo: 'gemini-4-neon-high', segundos: 10, uso: { input_tokens: 100, output_tokens: 40, thinking_tokens: 5, cache_read_tokens: 20 } },
        { n: 2, modelo: 'gemini-4-carbon-high', segundos: 15, uso: { input_tokens: 50, output_tokens: 30, thinking_tokens: 0, cache_read_tokens: 10 } },
      ],
    });

    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-002', 'encargo.json'), {
      id: 'demo-002',
      proyecto: 'demo',
      titulo: 'Con pid vivo',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-11T10:00:00.000Z',
      estado: 'trabajando',
      pid: process.pid,
      correcciones: 0,
      ejecuciones: [],
    });

    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-003', 'encargo.json'), {
      id: 'demo-003',
      proyecto: 'demo',
      titulo: 'Esperando integrar',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-12T10:00:00.000Z',
      estado: 'aprobado',
      correcciones: 0,
      ejecuciones: [],
    });

    const estado = await peticion({ puerto, ruta: '/api/estado' });
    assert.equal(estado.status, 200);
    // Ordenados del más nuevo al más viejo.
    assert.deepEqual(estado.json.encargos.map((e) => e.id), ['demo-003', 'demo-002', 'demo-001']);

    const eMuerto = estado.json.encargos.find((e) => e.id === 'demo-001');
    assert.equal(eMuerto.vivo, false);
    assert.equal(eMuerto.espera, 'continuar');
    assert.equal(eMuerto.modeloActual, 'gemini-4-carbon-high');
    assert.equal(eMuerto.segundos, 25);
    assert.deepEqual(eMuerto.uso, { input_tokens: 150, output_tokens: 70, thinking_tokens: 5, cache_read_tokens: 30 });

    const eVivo = estado.json.encargos.find((e) => e.id === 'demo-002');
    assert.equal(eVivo.vivo, true);
    assert.equal(eVivo.espera, null);

    const eAprobado = estado.json.encargos.find((e) => e.id === 'demo-003');
    assert.equal(eAprobado.espera, 'integrar');
  });

  it('entrega registro con formato real de agy, desde, orden numérico, línea incompleta y sin exponer output', async () => {
    const dEnc = path.join(home, 'proyectos', 'demo', 'encargos', 'demo-005');
    const copia = path.join(home, 'trabajo', 'demo-005');
    guardarJson(path.join(dEnc, 'encargo.json'), {
      id: 'demo-005',
      proyecto: 'demo',
      titulo: 'Registro',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-12T10:00:00.000Z',
      copia,
      estado: 'por-revisar',
      correcciones: 0,
      ejecuciones: [{ n: 1, modelo: 'gemini-4-neon-high', segundos: 9 }],
    });

    const secreto = 'SECRETO_SUPER_PRIVADO_NO_EXPONER_98765';
    const errorLargo = `No existe ${path.join(copia, 'src', 'falta.js')}: ${'detalle '.repeat(40)}\nsegunda linea ignorada`;
    fs.writeFileSync(path.join(dEnc, 'agy-1.jsonl'), [
      JSON.stringify({ event: 'init', conversation_id: 'c1', init: { model: 'gemini-4-neon-high', cwd: copia } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 5, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: path.join(copia, '.env') } } } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 5, state: 'DONE', step_type: 'tool', tool_name: 'read_file', duration_seconds: 1.24, tool_info: { name: 'read_file', parameters: { Path: path.join(copia, 'src', 'a.js') }, output: secreto } } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 6, state: 'ERROR', step_type: 'tool', tool_name: 'read_file', duration_seconds: 0.6291532, tool_info: { name: 'read_file', parameters: { Path: path.join(copia, 'src', 'falta.js') }, output: secreto, error: { type: 'TOOL_ERROR', message: errorLargo } } } }),
      JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: secreto, duration_seconds: 48.7, num_turns: 1, usage: {} } }),
    ].join('\n') + '\n');

    fs.writeFileSync(path.join(dEnc, 'agy-2.jsonl'), [
      JSON.stringify({ event: 'init', conversation_id: 'c1', init: { model: 'gemini-4-carbon-high', cwd: copia } }),
      '{"event":"step_update","step_update":{"step_index":1,"state":"DO', // última línea incompleta
    ].join('\n'));

    fs.writeFileSync(path.join(dEnc, 'agy-10.jsonl'), [
      JSON.stringify({ event: 'init', conversation_id: 'c1', init: { model: 'gemini-4-neon-medium', cwd: copia } }),
    ].join('\n') + '\n');

    const todo = await peticion({ puerto, ruta: '/api/encargos/demo-005/registro?desde=0' });
    assert.equal(todo.status, 200);
    assert.equal(todo.texto.includes(secreto), false, 'nunca debe incluir output ni response con secretos');
    assert.equal(todo.json.siguiente, 6);
    assert.equal(todo.json.actual, null);
    assert.deepEqual(todo.json.eventos.map((ev) => [ev.i, ev.ejecucion, ev.clase, ev.herramienta]), [
      [0, 1, 'inicio', null],
      [1, 1, 'herramienta', 'read_file'],
      [2, 1, 'herramienta', 'read_file'],
      [3, 1, 'fin', null],
      [4, 2, 'inicio', null],
      [5, 10, 'inicio', null],
    ]);
    assert.equal(todo.json.eventos[0].objetivo, 'gemini-4-neon-high');
    assert.equal(todo.json.eventos[1].objetivo, `.${path.sep}src${path.sep}a.js`);
    assert.equal(todo.json.eventos[1].segundos, 1.2);
    assert.equal(todo.json.eventos[1].error, null);
    assert.equal(todo.json.eventos[2].segundos, 0.6);
    assert.ok(todo.json.eventos[2].error.startsWith(`No existe .${path.sep}src${path.sep}falta.js:`));
    assert.equal(todo.json.eventos[2].error.includes('\n'), false);
    assert.equal(todo.json.eventos[2].error.length, 200);
    // En fin, segundos viene de encargo.json (9), no del acumulado duration_seconds (48.7).
    assert.equal(todo.json.eventos[3].segundos, 9);

    const desde2 = await peticion({ puerto, ruta: '/api/encargos/demo-005/registro?desde=2' });
    assert.equal(desde2.status, 200);
    assert.equal(desde2.json.siguiente, 6);
    assert.deepEqual(desde2.json.eventos.map((ev) => ev.i), [2, 3, 4, 5]);
  });

  it('devuelve actual con el último paso ACTIVE abierto de la última ejecución solo si el encargo está vivo', async () => {
    const dEnc = path.join(home, 'proyectos', 'demo', 'encargos', 'demo-006');
    const copia = path.join(home, 'trabajo', 'demo-006');
    const fEnc = path.join(dEnc, 'encargo.json');

    guardarJson(fEnc, {
      id: 'demo-006',
      proyecto: 'demo',
      titulo: 'En curso',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-12T11:00:00.000Z',
      copia,
      estado: 'trabajando',
      pid: process.pid,
      correcciones: 0,
      ejecuciones: [],
    });

    // Ejecución 1 tiene un paso ACTIVE viejo sin cerrar: no debe afectar a la ejecución 2.
    fs.writeFileSync(path.join(dEnc, 'agy-1.jsonl'), [
      JSON.stringify({ event: 'init', conversation_id: 'c2', init: { model: 'gemini-4-neon-high', cwd: copia } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: path.join(copia, 'viejo.js') } } } }),
    ].join('\n') + '\n');

    // Ejecución 2: paso 5 abierto y cerrado, paso 6 y 7 abiertos (el último es 7).
    fs.writeFileSync(path.join(dEnc, 'agy-2.jsonl'), [
      JSON.stringify({ event: 'init', conversation_id: 'c2', init: { model: 'gemini-4-neon-high', cwd: copia } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 5, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: path.join(copia, 'a.js') } } } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 5, state: 'DONE', step_type: 'tool', tool_name: 'read_file', duration_seconds: 0.3, tool_info: { name: 'read_file', parameters: { Path: path.join(copia, 'a.js') } } } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 6, state: 'ACTIVE', step_type: 'tool', tool_name: 'edit_file', tool_info: { name: 'edit_file', parameters: { Path: path.join(copia, 'b.js') } } } }),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 7, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'node --test' } } } }),
    ].join('\n') + '\n');

    const vivo = await peticion({ puerto, ruta: '/api/encargos/demo-006/registro?desde=0' });
    assert.equal(vivo.status, 200);
    assert.deepEqual(vivo.json.actual, { herramienta: 'run_command', objetivo: 'node --test' });

    // Si el paso 7 cierra con ERROR, el último ACTIVE todavía abierto pasa a ser el 6.
    fs.appendFileSync(path.join(dEnc, 'agy-2.jsonl'),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 7, state: 'ERROR', step_type: 'tool', tool_name: 'run_command', duration_seconds: 1.5, tool_info: { name: 'run_command', parameters: { CommandLine: 'node --test' }, error: { type: 'TOOL_ERROR', message: 'fallo' } } } }) + '\n');
    const paso6 = await peticion({ puerto, ruta: '/api/encargos/demo-006/registro?desde=0' });
    assert.deepEqual(paso6.json.actual, { herramienta: 'edit_file', objetivo: `.${path.sep}b.js` });

    // Si el encargo deja de estar vivo (pid muerto), actual debe ser null aunque queden ACTIVE abiertos.
    guardarJson(fEnc, {
      id: 'demo-006',
      proyecto: 'demo',
      titulo: 'En curso',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-12T11:00:00.000Z',
      copia,
      estado: 'trabajando',
      pid: obtenerPidMuerto(),
      correcciones: 0,
      ejecuciones: [],
    });
    const muerto = await peticion({ puerto, ruta: '/api/encargos/demo-006/registro?desde=0' });
    assert.equal(muerto.status, 200);
    assert.equal(muerto.json.actual, null);

    // Si vuelve a estar vivo y cierra también el paso 6, actual es null.
    guardarJson(fEnc, {
      id: 'demo-006',
      proyecto: 'demo',
      titulo: 'En curso',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-12T11:00:00.000Z',
      copia,
      estado: 'trabajando',
      pid: process.pid,
      correcciones: 0,
      ejecuciones: [],
    });
    fs.appendFileSync(path.join(dEnc, 'agy-2.jsonl'),
      JSON.stringify({ event: 'step_update', step_update: { step_index: 6, state: 'DONE', step_type: 'tool', tool_name: 'edit_file', duration_seconds: 0.2, tool_info: { name: 'edit_file', parameters: { Path: path.join(copia, 'b.js') } } } }) + '\n');
    const cerrado = await peticion({ puerto, ruta: '/api/encargos/demo-006/registro?desde=0' });
    assert.equal(cerrado.json.actual, null);
  });

  it('devuelve detalle de encargo (con recorte de diff > 400 KB) y notas en Markdown crudo', async () => {
    const dEnc = path.join(home, 'proyectos', 'demo', 'encargos', 'demo-010');
    guardarJson(path.join(dEnc, 'encargo.json'), {
      id: 'demo-010',
      proyecto: 'demo',
      titulo: 'Detalle',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-high',
      creado: '2026-12-12T10:00:00.000Z',
      estado: 'revisado',
      correcciones: 2,
      ejecuciones: [],
    });
    fs.writeFileSync(path.join(dEnc, 'encargo.md'), '# Encargo 10');
    fs.writeFileSync(path.join(dEnc, 'correccion-2.md'), 'Corr 2');
    fs.writeFileSync(path.join(dEnc, 'correccion-1.md'), 'Corr 1');
    fs.writeFileSync(path.join(dEnc, 'cambios.diff'), 'a'.repeat(410 * 1024));

    const det = await peticion({ puerto, ruta: '/api/encargos/demo-010' });
    assert.equal(det.status, 200);
    assert.equal(det.json.instrucciones, '# Encargo 10');
    assert.deepEqual(det.json.textosCorreccion, ['Corr 1', 'Corr 2']);
    assert.equal(det.json.diffRecortado, true);
    assert.equal(Buffer.byteLength(det.json.diff, 'utf8'), 400 * 1024);

    fs.writeFileSync(path.join(home, 'lecciones.md'), '# Lecciones globales');
    fs.writeFileSync(path.join(home, 'decisiones-link.md'), '# Decisiones globales');
    fs.writeFileSync(path.join(home, 'modelos.md'), '# Modelos');
    fs.writeFileSync(path.join(home, 'proyectos', 'demo', 'contexto.md'), '# Contexto demo');

    const notas = await peticion({ puerto, ruta: '/api/notas' });
    assert.equal(notas.status, 200);
    assert.equal(notas.json.globales.lecciones, '# Lecciones globales');
    assert.equal(notas.json.globales.decisiones, '# Decisiones globales');
    assert.equal(notas.json.globales.modelos, '# Modelos');
    assert.equal(notas.json.proyectos.demo.contexto, '# Contexto demo');
    assert.equal(notas.json.proyectos.demo.lecciones, '');
  });

  it('parsea líneas de cuota separadas por tabulador con y sin fecha de reinicio', () => {
    const limites = parsearCuota([
      'Gemini Models\tWeekly Limit Remaining\t94%\t2026-12-18T21:57:21Z',
      'Other Models\tDaily Limit\t50%\t',
      'Encabezado sin tabs',
    ].join('\n'));
    assert.deepEqual(limites, [
      { grupo: 'Gemini Models', nombre: 'Weekly Limit Remaining', restante: 94, reinicia: '2026-12-18T21:57:21Z' },
      { grupo: 'Other Models', nombre: 'Daily Limit', restante: 50, reinicia: null },
    ]);
  });
});

describe('avisos automáticos del inicio', async () => {
  const { avisosAutomaticos } = await import('../panel/servidor.mjs');
  it('anota lo que espera revisión, integración o quedó cortado', () => {
    const a = avisosAutomaticos([
      { id: 'p-001', proyecto: 'p', titulo: 'Uno', espera: 'revisar' },
      { id: 'p-002', proyecto: 'p', titulo: 'Dos', espera: 'integrar' },
      { id: 'p-003', proyecto: 'p', titulo: 'Tres', espera: 'continuar' },
      { id: 'p-004', proyecto: 'p', titulo: 'Cuatro', espera: null, vivo: true },
      { id: 'p-005', proyecto: 'p', titulo: 'Cinco', espera: null },
    ], [{ id: 'p', nombre: 'Proyecto' }]);
    assert.deepEqual(a.map((x) => x.tipo), ['revisar', 'integrar', 'continuar', 'trabajando']);
    assert.equal(a[0].proyecto, 'Proyecto');
  });
});

describe('continuar un encargo en Claude', async () => {
  const { planContinuar, comandoVisible } = await import('../panel/continuar.mjs');
  it('retoma la sesión en una copia si existe y si no abre una nueva en el proyecto', () => {
    const e = { id: 'p-001', sesion: { id: '11111111-2222-3333-4444-555555555555' } };
    const con = planContinuar(e, 'C:/p', { ubicar: () => ({ cwd: 'C:/s' }) });
    assert.deepEqual([con.modo, con.cwd, con.args], ['retomar', 'C:/s', ['--resume', e.sesion.id, '--fork-session']]);
    const sin = planContinuar({ id: 'p-001' }, 'C:/p', { ubicar: () => null });
    assert.equal(sin.modo, 'nueva');
    assert.equal(sin.cwd, 'C:/p');
    assert.doesNotMatch(sin.args[0], /[;"]/);
    assert.match(comandoVisible('C:/a b/claude.exe', con), /^cd C:\/s; "C:\/a b\/claude.exe" --resume/);
  });

  it('solo acepta la acción desde el propio panel', async () => {
    const s = crearServidor({ puerto: 0, autoMedir: false, autoCuota: false, sinLanzar: true });
    const puerto = await s.iniciar();
    try {
      const sinCabecera = await peticion({ puerto, metodo: 'POST', ruta: '/api/encargos/x-001/continuar' });
      assert.equal(sinCabecera.status, 403);
      const ajeno = await peticion({ puerto, metodo: 'POST', ruta: '/api/encargos/x-001/continuar', cabeceras: { 'X-Link': '1', Origin: 'https://malo.example' } });
      assert.equal(ajeno.status, 403);
      const noExiste = await peticion({ puerto, metodo: 'POST', ruta: '/api/encargos/zzz-999/continuar', cabeceras: { 'X-Link': '1' } });
      assert.equal(noExiste.status, 404);
    } finally {
      await s.cerrar();
    }
  });
});
