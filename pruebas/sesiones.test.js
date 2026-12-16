import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { guardarJson } from '../scripts/datos.mjs';
import { sesionesDeProyecto, codificarCarpeta, limpiarMensajeUsuario } from '../panel/sesiones.mjs';
import { planRetomar, planNueva, argumentosWt, prepararPlanParaExe, entornoTerminal } from '../panel/continuar.mjs';
import { crearServidor } from '../panel/servidor.mjs';
import { elegirProyectoActivo, filtrarSesiones, resultadoAperturaNueva, notasDeProyecto } from '../panel/web/proyectos.js';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';
const UUID_4 = '44444444-4444-4444-8444-444444444444';
const UUID_5 = '55555555-5555-4555-8555-555555555555';
const UUID_6 = '66666666-6666-4666-8666-666666666666';

function escribirSesion(dirClaude, nombreCarpeta, id, lineas, mtimeMs = null) {
  const dir = path.join(dirClaude, nombreCarpeta);
  fs.mkdirSync(dir, { recursive: true });
  const archivo = path.join(dir, `${id}.jsonl`);
  const contenido = lineas.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n';
  fs.writeFileSync(archivo, contenido, 'utf8');
  if (mtimeMs !== null) {
    const fecha = new Date(mtimeMs);
    fs.utimesSync(archivo, fecha, fecha);
  }
  return archivo;
}

function peticion({ puerto, metodo = 'GET', ruta = '/', cabeceras = {}, cuerpo = null }) {
  return new Promise((resolve, reject) => {
    const payload = cuerpo === null ? null : (typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo));
    const headers = { Host: `127.0.0.1:${puerto}`, ...cabeceras };
    if (payload !== null && headers['Content-Length'] === undefined) {
      headers['Content-Length'] = Buffer.byteLength(payload, 'utf8');
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port: puerto,
      method: metodo,
      path: ruta,
      headers,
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
    if (payload !== null) req.write(payload);
    req.end();
  });
}

describe('sesiones de Claude por proyecto', () => {
  let base;
  let home;
  let claude;
  let repoDemo;
  let repoOtro;

  const origEnv = {
    LINK_HOME: process.env.LINK_HOME,
    LINK_CLAUDE_DIR: process.env.LINK_CLAUDE_DIR,
    LINK_CLAUDE: process.env.LINK_CLAUDE,
  };

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-sesiones-'));
    home = path.join(base, 'home');
    claude = path.join(base, 'claude');
    repoDemo = path.join(base, 'repos', 'demo');
    repoOtro = path.join(base, 'repos', 'otro');
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(claude, { recursive: true });
    fs.mkdirSync(repoDemo, { recursive: true });
    fs.mkdirSync(repoOtro, { recursive: true });

    process.env.LINK_HOME = home;
    process.env.LINK_CLAUDE_DIR = claude;

    guardarJson(path.join(home, 'proyectos', 'demo', 'proyecto.json'), {
      id: 'demo',
      nombre: 'Demo',
      ruta: repoDemo,
      verificaciones: [],
      enlaces: [],
      instalar: [],
      permitidos: [],
    });
    guardarJson(path.join(home, 'proyectos', 'otro', 'proyecto.json'), {
      id: 'otro',
      nombre: 'Otro',
      ruta: repoOtro,
      verificaciones: [],
      enlaces: [],
      instalar: [],
      permitidos: [],
    });
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('lista sesiones de la carpeta del proyecto y las ligadas por encargo, sin duplicados y ordenadas', () => {
    const ahora = Date.parse('2026-12-15T12:00:00.000Z');
    const subDemo = path.join(repoDemo, 'frontend');
    fs.mkdirSync(subDemo, { recursive: true });

    // Sesión 1: dentro de la carpeta del proyecto Y también creó encargos del proyecto (no debe duplicarse).
    escribirSesion(claude, codificarCarpeta(repoDemo), UUID_1, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Primera tarea' } },
      { type: 'custom-title', customTitle: 'Título elegido', sessionId: UUID_1 },
    ], ahora - 30 * 60 * 1000);

    // Sesión 2: en subcarpeta del proyecto, reciente (< 10 min).
    escribirSesion(claude, codificarCarpeta(subDemo), UUID_2, [
      { type: 'user', isSidechain: false, cwd: subDemo, message: { role: 'user', content: 'Trabajo en frontend' } },
    ], ahora - 3 * 60 * 1000);

    // Sesión 3: en carpeta ajena, pero creó un encargo de demo.
    escribirSesion(claude, codificarCarpeta(repoOtro), UUID_3, [
      { type: 'user', isSidechain: false, cwd: repoOtro, message: { role: 'user', content: 'Desde otra carpeta' } },
      { type: 'ai-title', aiTitle: 'Sesión remota', sessionId: UUID_3 },
    ], ahora - 15 * 60 * 1000);

    // Sesión 4: de otro proyecto sin encargos en demo (no debe aparecer).
    escribirSesion(claude, codificarCarpeta(repoOtro), UUID_4, [
      { type: 'user', isSidechain: false, cwd: repoOtro, message: { role: 'user', content: 'Solo de otro' } },
    ], ahora - 1 * 60 * 1000);

    // Archivos que deben ignorarse: nombre no UUID, subcarpeta con .jsonl, línea rota.
    const dirDemo = path.join(claude, codificarCarpeta(repoDemo));
    fs.writeFileSync(path.join(dirDemo, 'agent-1234.jsonl'), JSON.stringify({ type: 'user', cwd: repoDemo, message: { role: 'user', content: 'Ignorar' } }));
    fs.mkdirSync(path.join(dirDemo, `${UUID_5}.jsonl`), { recursive: true });

    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-001', 'encargo.json'), {
      id: 'demo-001', proyecto: 'demo', creado: '2026-12-15T10:00:00.000Z', sesion: { id: UUID_1 },
    });
    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-002', 'encargo.json'), {
      id: 'demo-002', proyecto: 'demo', creado: '2026-12-15T11:00:00.000Z', sesion: { id: UUID_1 },
    });
    guardarJson(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-003', 'encargo.json'), {
      id: 'demo-003', proyecto: 'demo', creado: '2026-12-15T11:30:00.000Z', sesion: { id: UUID_3 },
    });

    const lista = sesionesDeProyecto('demo', { ahoraMs: ahora });
    assert.deepEqual(lista.map((s) => s.id), [UUID_2, UUID_3, UUID_1]);
    assert.equal(lista[0].reciente, true);
    assert.equal(lista[0].titulo, 'Trabajo en frontend');
    assert.deepEqual(lista[0].encargos, []);

    assert.equal(lista[1].reciente, false);
    assert.equal(lista[1].titulo, 'Sesión remota');
    assert.equal(lista[1].carpeta, repoOtro);
    assert.deepEqual(lista[1].encargos, ['demo-003']);

    assert.equal(lista[2].reciente, false);
    assert.equal(lista[2].titulo, 'Título elegido');
    assert.equal(lista[2].carpeta, repoDemo);
    assert.deepEqual(lista[2].encargos, ['demo-001', 'demo-002']);
    assert.equal(lista[2].ultimo, new Date(ahora - 30 * 60 * 1000).toISOString());
  });

  it('usa el cwd que coincide con la carpeta en una sesión movida (sin distinguir mayúsculas)', () => {
    const nombreCarpeta = codificarCarpeta(repoDemo).toLowerCase();
    escribirSesion(claude, nombreCarpeta, UUID_1, [
      { type: 'user', isSidechain: false, cwd: repoOtro, message: { role: 'user', content: 'Antes de mover' } },
      { type: 'relocated', sessionId: UUID_1, relocatedCwd: repoDemo },
    ]);

    const lista = sesionesDeProyecto('demo');
    assert.equal(lista.length, 1);
    assert.equal(lista[0].carpeta, repoDemo);

    // Si ninguno coincide con la carpeta, usa el primero.
    escribirSesion(claude, 'carpeta-desconocida', UUID_2, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Respaldo' } },
      { type: 'relocated', sessionId: UUID_2, relocatedCwd: repoOtro },
    ]);
    const lista2 = sesionesDeProyecto('demo');
    const s2 = lista2.find((s) => s.id === UUID_2);
    assert.equal(s2.carpeta, repoDemo);
  });

  it('elige títulos por prioridad, limpia etiquetas, extrae command-name y recorta a 100 caracteres', () => {
    const carpeta = codificarCarpeta(repoDemo);
    const t0 = Date.parse('2026-12-15T12:00:00.000Z');

    // 1. Último customTitle gana sobre aiTitle y mensaje.
    escribirSesion(claude, carpeta, UUID_1, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Primer mensaje' } },
      { type: 'custom-title', customTitle: 'Custom viejo', sessionId: UUID_1 },
      { type: 'ai-title', aiTitle: 'Título AI más nuevo', sessionId: UUID_1 },
      { type: 'custom-title', customTitle: 'Custom final', sessionId: UUID_1 },
    ], t0);

    // 2. Último aiTitle gana si no hay customTitle.
    escribirSesion(claude, carpeta, UUID_2, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Mensaje' } },
      { type: 'ai-title', aiTitle: 'AI primero', sessionId: UUID_2 },
      { type: 'ai-title', aiTitle: 'AI segundo', sessionId: UUID_2 },
    ], t0 - 1000);

    // 3. Primer mensaje real: ignora isMeta, isSidechain y etiquetas del IDE/sistema.
    escribirSesion(claude, carpeta, UUID_3, [
      { type: 'user', isMeta: true, isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Meta oculto' } },
      { type: 'user', isSidechain: true, cwd: repoDemo, message: { role: 'user', content: 'Sidechain oculto' } },
      {
        type: 'user',
        isSidechain: false,
        cwd: repoDemo,
        message: {
          role: 'user',
          content: [
            { type: 'text', text: '<ide_opened_file>The user opened a.js</ide_opened_file>' },
            { type: 'text', text: '<pasted_content id="1">pegado</pasted_content><system-reminder>nota</system-reminder>Quiero que\nactúes como revisor' },
          ],
        },
      },
    ], t0 - 2000);

    // 4. Comando: usa <command-name>.
    escribirSesion(claude, carpeta, UUID_4, [
      {
        type: 'user',
        isSidechain: false,
        cwd: repoDemo,
        message: { role: 'user', content: '<command-message>link</command-message><command-name>/link</command-name><command-args>algo</command-args>' },
      },
    ], t0 - 3000);

    // 5. Sin título utilizable -> "Sesión sin título".
    escribirSesion(claude, carpeta, UUID_5, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: '<system-reminder>solo sistema</system-reminder>' } },
    ], t0 - 4000);

    // 6. Título de más de 100 caracteres en varias líneas -> una línea, máximo 100 con ….
    const largo = `${'Palabra '.repeat(20)}\nsegunda línea`;
    escribirSesion(claude, carpeta, UUID_6, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: largo } },
    ], t0 - 5000);

    const lista = sesionesDeProyecto('demo', { ahoraMs: t0 });
    const porId = new Map(lista.map((s) => [s.id, s.titulo]));
    assert.equal(porId.get(UUID_1), 'Custom final');
    assert.equal(porId.get(UUID_2), 'AI segundo');
    assert.equal(porId.get(UUID_3), 'Quiero que actúes como revisor');
    assert.equal(porId.get(UUID_4), '/link');
    assert.equal(porId.get(UUID_5), 'Sesión sin título');

    const t6 = porId.get(UUID_6);
    assert.equal(t6.includes('\n'), false);
    assert.ok(t6.length <= 100, `longitud ${t6.length} supera 100`);
    assert.ok(t6.endsWith('…'));

    assert.equal(limpiarMensajeUsuario('<ide_opened_file>x</ide_opened_file> Hola'), 'Hola');
  });

  it('obtiene bien el título en archivos de más de 600 KB con títulos solo al principio y al final', () => {
    const carpeta = codificarCarpeta(repoDemo);
    const rellenoLinea = JSON.stringify({ type: 'assistant', filler: 'x'.repeat(2000) });
    // ~700 KB de relleno en medio (fuera de los primeros y últimos 256 KB).
    const relleno = Array.from({ length: 340 }, () => rellenoLinea);

    // A: customTitle solo al principio y aiTitle al final -> gana customTitle del principio.
    const f1 = escribirSesion(claude, carpeta, UUID_1, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Inicio' } },
      { type: 'custom-title', customTitle: 'Solo al principio', sessionId: UUID_1 },
      ...relleno,
      { type: 'ai-title', aiTitle: 'AI al final', sessionId: UUID_1 },
    ]);
    assert.ok(fs.statSync(f1).size > 600 * 1024);

    // B: aiTitle al principio y otro aiTitle al final -> gana el del final.
    const f2 = escribirSesion(claude, carpeta, UUID_2, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Inicio' } },
      { type: 'ai-title', aiTitle: 'AI inicial', sessionId: UUID_2 },
      ...relleno,
      { type: 'ai-title', aiTitle: 'AI final ganador', sessionId: UUID_2 },
    ]);
    assert.ok(fs.statSync(f2).size > 600 * 1024);

    // C: título en medio (> 256 KB del inicio y > 256 KB del fin) no se lee.
    const medio = Array.from({ length: 170 }, () => rellenoLinea);
    const f3 = escribirSesion(claude, carpeta, UUID_3, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Del inicio' } },
      ...medio,
      { type: 'custom-title', customTitle: 'En medio inaccesible', sessionId: UUID_3 },
      ...medio,
    ]);
    assert.ok(fs.statSync(f3).size > 600 * 1024);

    const porId = new Map(sesionesDeProyecto('demo').map((s) => [s.id, s.titulo]));
    assert.equal(porId.get(UUID_1), 'Solo al principio');
    assert.equal(porId.get(UUID_2), 'AI final ganador');
    assert.equal(porId.get(UUID_3), 'Del inicio');
  });

  it('reúsa la caché en memoria si tamaño y mtime no cambiaron y vuelve a leer si cambian', () => {
    const carpeta = codificarCarpeta(repoDemo);
    const t0 = Date.parse('2026-12-15T12:00:00.000Z');
    const archivo = escribirSesion(claude, carpeta, UUID_1, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Titulo AAAA' } },
    ], t0);
    const st1 = fs.statSync(archivo);
    assert.equal(sesionesDeProyecto('demo')[0].titulo, 'Titulo AAAA');

    // Reescribe con exactamente los mismos bytes y restaura el mismo mtime: debe venir de caché.
    const mismoTam = JSON.stringify({ type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Titulo BBBB' } }) + '\n';
    assert.equal(Buffer.byteLength(mismoTam, 'utf8'), st1.size);
    fs.writeFileSync(archivo, mismoTam, 'utf8');
    fs.utimesSync(archivo, new Date(t0), new Date(t0));
    assert.equal(sesionesDeProyecto('demo')[0].titulo, 'Titulo AAAA');

    // Al cambiar el mtime, invalida la caché y lee el contenido nuevo.
    const nuevoMtime = new Date(t0 + 5000);
    fs.utimesSync(archivo, nuevoMtime, nuevoMtime);
    assert.equal(sesionesDeProyecto('demo')[0].titulo, 'Titulo BBBB');

    // Al cambiar el tamaño, también invalida la caché.
    fs.appendFileSync(archivo, `${JSON.stringify({ type: 'custom-title', customTitle: 'Titulo CCCC', sessionId: UUID_1 })}\n`);
    assert.equal(sesionesDeProyecto('demo')[0].titulo, 'Titulo CCCC');
  });
});

describe('planes de sesión, escape de Windows Terminal y protección .cmd', () => {
  it('arma planRetomar con o sin --fork-session según reciente', () => {
    const vieja = planRetomar({ id: UUID_1, carpeta: 'C:\\demo', reciente: false });
    assert.equal(vieja.modo, 'retomar');
    assert.equal(vieja.cwd, 'C:\\demo');
    assert.deepEqual(vieja.args, ['--resume', UUID_1]);

    const reciente = planRetomar({ id: UUID_1, carpeta: 'C:\\demo', reciente: true });
    assert.deepEqual(reciente.args, ['--resume', UUID_1, '--fork-session']);
  });

  it('una consulta general va sin /link y un guion inicial no se vuelve opción', () => {
    assert.deepEqual(planNueva('C:\\c', 'bájame mis tareas', { conLink: false }).args, ['bájame mis tareas']);
    assert.deepEqual(planNueva('C:\\c', ' --dangerously-skip-permissions hola', { conLink: false }).args, ['dangerously-skip-permissions hola']);
    assert.deepEqual(planNueva('C:\\c', ' - ', { conLink: false }).args, []);
  });

  it('arma planNueva vacío, con /link, con comando / propio y limpia saltos, control y comillas', () => {
    assert.deepEqual(planNueva('C:\\demo').args, []);
    assert.deepEqual(planNueva('C:\\demo', '   \n\t  ').args, []);

    const conTarea = planNueva('C:\\demo', 'arregla "botón"\r\nen\x07el panel');
    assert.equal(conTarea.modo, 'nueva');
    assert.equal(conTarea.cwd, 'C:\\demo');
    assert.deepEqual(conTarea.args, ['/link arregla ”botón” en el panel']);

    const conComando = planNueva('C:\\demo', '  /review "pr"\ncompleta');
    assert.deepEqual(conComando.args, ['/review ”pr” completa']);

    // Quita barras invertidas y espacios al final, pero conserva las barras en medio.
    assert.deepEqual(planNueva('C:\\demo', 'revisa C:\\Roomly\\src \\').args, ['/link revisa C:\\Roomly\\src']);
    assert.deepEqual(planNueva('C:\\demo', 'revisa C:\\Roomly\\src\\\\  ').args, ['/link revisa C:\\Roomly\\src']);
    assert.deepEqual(planNueva('C:\\demo', 'segunda línea \\   ').args, ['/link segunda línea']);
    assert.deepEqual(planNueva('C:\\demo', '\\\\\\').args, []);
    assert.deepEqual(planNueva('C:\\demo', '  \\  \\ \n ').args, []);
  });

  it('entornoTerminal filtra variables de sesión de Claude sin distinguir mayúsculas y sin mutar el original', () => {
    const entrada = {
      PATH: 'C:\\Windows\\System32',
      CLAUDECODE: '1',
      claudecode: '1',
      CLAUDE_CODE_CHILD_SESSION: '1',
      CLAUDE_CODE_SIMPLE: '1',
      CLAUDE_CODE_SESSION_ID: 'abc',
      CLAUDE_CODE_MESSAGING_TOKEN: 'tok',
      claude_effort: 'high',
      CLAUDE_CONFIG_DIR: 'C:\\Users\\migue\\.claude',
      claude_code_git_bash_path: 'C:\\Program Files\\Git\\bin\\bash.exe',
      OTRA_VAR: 'ok',
    };
    const copiaAntes = { ...entrada };

    const limpio = entornoTerminal(entrada);
    assert.deepEqual(entrada, copiaAntes, 'no debe modificar el objeto de entrada');
    assert.deepEqual(limpio, {
      PATH: 'C:\\Windows\\System32',
      CLAUDE_CONFIG_DIR: 'C:\\Users\\migue\\.claude',
      claude_code_git_bash_path: 'C:\\Program Files\\Git\\bin\\bash.exe',
      OTRA_VAR: 'ok',
    });
  });

  it('escapa ; como \\; solo en argumentosWt y omite tarea en ejecutables .cmd/.bat', () => {
    const plan = planNueva('C:\\demo', 'arregla a; revisa b; prueba');
    assert.equal(plan.args[0].includes('\\;'), false);

    const wtArgs = argumentosWt('C:\\bin\\claude.exe', plan);
    assert.deepEqual(wtArgs, ['-d', 'C:\\demo', 'C:\\bin\\claude.exe', '/link arregla a\\; revisa b\\; prueba']);
    // No muta el plan original.
    assert.equal(plan.args[0], '/link arregla a; revisa b; prueba');

    const conCmd = prepararPlanParaExe('C:\\npm\\claude.cmd', plan);
    assert.equal(conCmd.tareaOmitida, true);
    assert.deepEqual(conCmd.plan.args, []);

    const conBat = prepararPlanParaExe('C:\\npm\\CLAUDE.BAT', plan);
    assert.equal(conBat.tareaOmitida, true);
    assert.deepEqual(conBat.plan.args, []);

    const cmdVacio = prepararPlanParaExe('C:\\npm\\claude.cmd', planNueva('C:\\demo', ''));
    assert.equal(cmdVacio.tareaOmitida, false);

    const conExe = prepararPlanParaExe('C:\\bin\\claude.exe', plan);
    assert.equal(conExe.tareaOmitida, false);
    assert.deepEqual(conExe.plan.args, plan.args);

    const retomarCmd = prepararPlanParaExe('C:\\npm\\claude.cmd', planRetomar({ id: UUID_1, carpeta: 'C:\\demo', reciente: false }));
    assert.equal(retomarCmd.tareaOmitida, false);
    assert.deepEqual(retomarCmd.plan.args, ['--resume', UUID_1]);
  });
});

describe('rutas HTTP de sesiones por proyecto', () => {
  let base;
  let home;
  let claude;
  let repoDemo;
  let repoOtro;
  let fakeExe;
  let fakeCmd;
  let instancia;
  let puerto;

  const origEnv = {
    LINK_HOME: process.env.LINK_HOME,
    LINK_CLAUDE_DIR: process.env.LINK_CLAUDE_DIR,
    LINK_CLAUDE: process.env.LINK_CLAUDE,
    LINK_AGY: process.env.LINK_AGY,
  };

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-api-sesiones-'));
    home = path.join(base, 'home');
    claude = path.join(base, 'claude');
    repoDemo = path.join(base, 'repos', 'demo');
    repoOtro = path.join(base, 'repos', 'otro');
    fakeExe = path.join(base, 'claude.exe');
    fakeCmd = path.join(base, 'claude.cmd');

    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(claude, { recursive: true });
    fs.mkdirSync(repoDemo, { recursive: true });
    fs.mkdirSync(repoOtro, { recursive: true });
    fs.writeFileSync(fakeExe, '');
    fs.writeFileSync(fakeCmd, '');

    process.env.LINK_HOME = home;
    process.env.LINK_CLAUDE_DIR = claude;
    process.env.LINK_CLAUDE = fakeExe;
    process.env.LINK_AGY = path.join(base, 'agy-inexistente.exe');

    guardarJson(path.join(home, 'proyectos', 'demo', 'proyecto.json'), {
      id: 'demo',
      nombre: 'Demo',
      ruta: repoDemo,
      verificaciones: [],
      enlaces: [],
      instalar: [],
      permitidos: [],
    });
    guardarJson(path.join(home, 'proyectos', 'otro', 'proyecto.json'), {
      id: 'otro',
      nombre: 'Otro',
      ruta: repoOtro,
      verificaciones: [],
      enlaces: [],
      instalar: [],
      permitidos: [],
    });

    instancia = crearServidor({ puerto: 0, autoMedir: false, autoCuota: false, sinLanzar: true });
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

  it('GET /api/proyectos/<id>/sesiones devuelve proyecto, sesiones y disponibilidad de Claude', async () => {
    escribirSesion(claude, codificarCarpeta(repoDemo), UUID_1, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Hola demo' } },
    ]);

    const ok = await peticion({ puerto, ruta: '/api/proyectos/demo/sesiones' });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.proyecto.id, 'demo');
    assert.equal(ok.json.proyecto.ruta, repoDemo);
    assert.equal(ok.json.claude, true);
    assert.equal(ok.json.sesiones.length, 1);
    assert.equal(ok.json.sesiones[0].id, UUID_1);

    process.env.LINK_CLAUDE = path.join(base, 'no-existe.exe');
    const sinClaude = await peticion({ puerto, ruta: '/api/proyectos/demo/sesiones' });
    assert.equal(sinClaude.status, 200);
    assert.equal(sinClaude.json.claude, false);

    const noExiste = await peticion({ puerto, ruta: '/api/proyectos/inexistente/sesiones' });
    assert.equal(noExiste.status, 404);
    assert.equal(typeof noExiste.json.error, 'string');
  });

  it('POST /api/sesiones abre una consulta general en su propia carpeta', async () => {
    const pedir = (mas = {}) => peticion({ puerto, ruta: '/api/sesiones', metodo: 'POST', cabeceras: { 'X-Link': '1' }, cuerpo: JSON.stringify({ tarea: 'hola' }), ...mas });
    assert.equal((await pedir({ cabeceras: {} })).status, 403);
    assert.equal((await pedir({ cabeceras: { 'X-Link': '1', Origin: 'http://sitio.ajeno' } })).status, 403);
    assert.equal((await pedir({ cuerpo: JSON.stringify({ tarea: 'x'.repeat(4001) }) })).status, 400);
    assert.equal(fs.existsSync(path.join(home, 'consultas')), false);
    const ok = await pedir();
    assert.deepEqual([ok.status, ok.json.ok], [200, true]);
    assert.equal(fs.existsSync(path.join(home, 'consultas')), true);
    process.env.LINK_CLAUDE = path.join(base, 'no-existe.exe');
    assert.equal((await pedir()).status, 409);
  });

  it('POST /api/proyectos/<id>/sesiones valida origen, cabecera, JSON, límites, carpeta, Claude y .cmd', async () => {
    const ok = await peticion({
      puerto,
      metodo: 'POST',
      ruta: '/api/proyectos/demo/sesiones',
      cabeceras: { 'X-Link': '1', 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${puerto}` },
      cuerpo: { tarea: 'Mejora la portada', cwd: 'C:\\Windows', ruta: 'C:\\Windows' },
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json, { ok: true, donde: 'prueba', copia: false, tareaOmitida: false });

    // Con cuerpo vacío también abre una sesión nueva vacía.
    const vacia = await peticion({
      puerto,
      metodo: 'POST',
      ruta: '/api/proyectos/demo/sesiones',
      cabeceras: { 'X-Link': '1' },
    });
    assert.equal(vacia.status, 200);
    assert.deepEqual(vacia.json, { ok: true, donde: 'prueba', copia: false, tareaOmitida: false });

    // Con .cmd omite la tarea y reporta tareaOmitida: true.
    process.env.LINK_CLAUDE = fakeCmd;
    const conCmd = await peticion({
      puerto,
      metodo: 'POST',
      ruta: '/api/proyectos/demo/sesiones',
      cabeceras: { 'X-Link': '1', 'Content-Type': 'application/json' },
      cuerpo: { tarea: 'Haz algo' },
    });
    assert.equal(conCmd.status, 200);
    assert.equal(conCmd.json.tareaOmitida, true);
    process.env.LINK_CLAUDE = fakeExe;

    // 403 sin cabecera X-Link o con origen ajeno.
    const sinCabecera = await peticion({
      puerto,
      metodo: 'POST',
      ruta: '/api/proyectos/demo/sesiones',
      cuerpo: { tarea: 'x' },
    });
    assert.equal(sinCabecera.status, 403);

    const origenAjeno = await peticion({
      puerto,
      metodo: 'POST',
      ruta: '/api/proyectos/demo/sesiones',
      cabeceras: { 'X-Link': '1', Origin: 'https://malicioso.example' },
      cuerpo: { tarea: 'x' },
    });
    assert.equal(origenAjeno.status, 403);

    // 404 proyecto inexistente.
    const proy404 = await peticion({
      puerto,
      metodo: 'POST',
      ruta: '/api/proyectos/fantasma/sesiones',
      cabeceras: { 'X-Link': '1' },
      cuerpo: {},
    });
    assert.equal(proy404.status, 404);

    // 400 JSON inválido, tarea no texto, tarea > 4000 caracteres.
    const jsonRoto = await peticion({
      puerto,
      metodo: 'POST',
      ruta: '/api/proyectos/demo/sesiones',
      cabeceras: { 'X-Link': '1' },
      cuerpo: '{ roto',
    });
    assert.equal(jsonRoto.status, 400);

    for (const mala of [123, null, ['a'], { a: 1 }]) {
      const noTexto = await peticion({
        puerto,
        metodo: 'POST',
        ruta: '/api/proyectos/demo/sesiones',
        cabeceras: { 'X-Link': '1' },
        cuerpo: { tarea: mala },
      });
      assert.equal(noTexto.status, 400);
    }

    const muyLarga = await peticion({
      puerto,
      metodo: 'POST',
      ruta: '/api/proyectos/demo/sesiones',
      cabeceras: { 'X-Link': '1' },
      cuerpo: { tarea: 'a'.repeat(4001) },
    });
    assert.equal(muyLarga.status, 400);

    // 413 cuerpo > 32 KB.
    const gigante = await peticion({
      puerto,
      metodo: 'POST',
      ruta: '/api/proyectos/demo/sesiones',
      cabeceras: { 'X-Link': '1' },
      cuerpo: JSON.stringify({ tarea: 'x'.repeat(35 * 1024) }),
    });
    assert.equal(gigante.status, 413);

    // 409 Claude no encontrado.
    process.env.LINK_CLAUDE = path.join(base, 'no-existe.exe');
    const sinClaude = await peticion({
      puerto,
      metodo: 'POST',
      ruta: '/api/proyectos/demo/sesiones',
      cabeceras: { 'X-Link': '1' },
      cuerpo: {},
    });
    assert.equal(sinClaude.status, 409);
    process.env.LINK_CLAUDE = fakeExe;

    // 409 carpeta del proyecto no encontrada.
    fs.rmSync(repoDemo, { recursive: true, force: true });
    const sinCarpeta = await peticion({
      puerto,
      metodo: 'POST',
      ruta: '/api/proyectos/demo/sesiones',
      cabeceras: { 'X-Link': '1' },
      cuerpo: {},
    });
    assert.equal(sinCarpeta.status, 409);
  });

  it('POST /api/proyectos/<id>/sesiones/<uuid>/retomar valida pertenencia, reciente, carpeta, Claude y origen', async () => {
    const ahora = Date.now();
    escribirSesion(claude, codificarCarpeta(repoDemo), UUID_1, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Vieja' } },
    ], ahora - 30 * 60 * 1000);
    escribirSesion(claude, codificarCarpeta(repoDemo), UUID_2, [
      { type: 'user', isSidechain: false, cwd: repoDemo, message: { role: 'user', content: 'Reciente' } },
    ], ahora - 60 * 1000);
    // Sesión de OTRO proyecto: no puede retomarse desde demo.
    escribirSesion(claude, codificarCarpeta(repoOtro), UUID_3, [
      { type: 'user', isSidechain: false, cwd: repoOtro, message: { role: 'user', content: 'Ajena' } },
    ], ahora - 30 * 60 * 1000);

    const rVieja = await peticion({
      puerto,
      metodo: 'POST',
      ruta: `/api/proyectos/demo/sesiones/${UUID_1}/retomar`,
      cabeceras: { 'X-Link': '1' },
    });
    assert.equal(rVieja.status, 200);
    assert.deepEqual(rVieja.json, { ok: true, donde: 'prueba', copia: false, tareaOmitida: false });

    const rReciente = await peticion({
      puerto,
      metodo: 'POST',
      ruta: `/api/proyectos/demo/sesiones/${UUID_2}/retomar`,
      cabeceras: { 'X-Link': '1' },
    });
    assert.equal(rReciente.status, 200);
    assert.deepEqual(rReciente.json, { ok: true, donde: 'prueba', copia: true, tareaOmitida: false });

    // 403 origen ajeno y sin cabecera.
    const rAjeno = await peticion({
      puerto,
      metodo: 'POST',
      ruta: `/api/proyectos/demo/sesiones/${UUID_1}/retomar`,
      cabeceras: { 'X-Link': '1', Origin: 'http://evil.local' },
    });
    assert.equal(rAjeno.status, 403);

    const rSinCabecera = await peticion({
      puerto,
      metodo: 'POST',
      ruta: `/api/proyectos/demo/sesiones/${UUID_1}/retomar`,
    });
    assert.equal(rSinCabecera.status, 403);

    // 404 sesión de otro proyecto y proyecto inexistente.
    const rOtra = await peticion({
      puerto,
      metodo: 'POST',
      ruta: `/api/proyectos/demo/sesiones/${UUID_3}/retomar`,
      cabeceras: { 'X-Link': '1' },
    });
    assert.equal(rOtra.status, 404);

    const rProy = await peticion({
      puerto,
      metodo: 'POST',
      ruta: `/api/proyectos/no-existe/sesiones/${UUID_1}/retomar`,
      cabeceras: { 'X-Link': '1' },
    });
    assert.equal(rProy.status, 404);

    // 409 sin Claude.
    process.env.LINK_CLAUDE = '';
    const rSinClaude = await peticion({
      puerto,
      metodo: 'POST',
      ruta: `/api/proyectos/demo/sesiones/${UUID_1}/retomar`,
      cabeceras: { 'X-Link': '1' },
    });
    assert.equal(rSinClaude.status, 409);
    process.env.LINK_CLAUDE = fakeExe;

    // 409 sin carpeta de la sesión.
    fs.rmSync(repoDemo, { recursive: true, force: true });
    const rSinCarpeta = await peticion({
      puerto,
      metodo: 'POST',
      ruta: `/api/proyectos/demo/sesiones/${UUID_1}/retomar`,
      cabeceras: { 'X-Link': '1' },
    });
    assert.equal(rSinCarpeta.status, 409);
  });
});

describe('vista Proyectos: selección, búsqueda sin acentos y conservación de tarea', () => {
  it('elige el primer proyecto sin id y busca sesiones sin distinguir acentos ni mayúsculas', () => {
    const proys = [{ id: 'uno', nombre: 'Uno' }, { id: 'dos', nombre: 'Dos' }];
    assert.equal(elegirProyectoActivo(proys, null).id, 'uno');
    assert.equal(elegirProyectoActivo(proys, 'dos').id, 'dos');
    assert.equal(elegirProyectoActivo(proys, 'tres'), null);
    assert.equal(elegirProyectoActivo([], null), null);

    const sesiones = [
      { id: UUID_1, titulo: 'Revisión del menú principal', encargos: ['demo-001'] },
      { id: UUID_2, titulo: 'Diseño de la página de pago', encargos: [] },
    ];
    assert.deepEqual(filtrarSesiones(sesiones, 'revision menu').map((s) => s.id), [UUID_1]);
    assert.deepEqual(filtrarSesiones(sesiones, 'DISENO PAGINA').map((s) => s.id), [UUID_2]);
    assert.deepEqual(filtrarSesiones(sesiones, '').map((s) => s.id), [UUID_1, UUID_2]);
  });

  it('solo vacía el cuadro si abrió bien sin omitir la tarea y conserva el texto al fallar o con tareaOmitida', () => {
    const okWt = resultadoAperturaNueva(true, { donde: 'Windows Terminal', tareaOmitida: false });
    assert.equal(okWt.limpiarTexto, true);
    assert.equal(okWt.mensaje, 'Listo: se abrió en Windows Terminal.');

    const okConsola = resultadoAperturaNueva(true, { donde: 'consola', tareaOmitida: false });
    assert.equal(okConsola.limpiarTexto, true);
    assert.equal(okConsola.mensaje, 'Listo: se abrió en una consola.');

    const omitida = resultadoAperturaNueva(true, { donde: 'Windows Terminal', tareaOmitida: true });
    assert.equal(omitida.limpiarTexto, false);
    assert.match(omitida.mensaje, /omitió la tarea/i);

    const fallo = resultadoAperturaNueva(false, { error: 'No se encontró Claude Code.' });
    assert.equal(fallo.limpiarTexto, false);
    assert.equal(fallo.mensaje, 'No se encontró Claude Code.');
  });

  it('notasDeProyecto filtra por id, ignora entradas inválidas y asigna avisos por job', () => {
    const estado = {
      proyectos: [
        { id: 'cerrajeria-jmg', nombre: 'Tienda' },
        { id: 'otra-tienda', nombre: 'Tienda' },
      ],
      encargos: [
        { id: 'jmg-001', proyecto: 'cerrajeria-jmg' },
        { id: 'otra-001', proyecto: 'otra-tienda' },
      ],
      avisos: [
        { encargo: 'jmg-001', proyecto: 'Tienda', tipo: 'integrar', texto: 'Listo para integrar.' },
        { encargo: 'otra-001', proyecto: 'Tienda', tipo: 'trabajando', texto: 'En marcha en la otra.' },
        { encargo: 'fantasma-001', proyecto: 'Tienda', tipo: 'integrar', texto: 'Sin job.' },
        null,
        { encargo: 123, texto: 'Mal formado' },
      ],
      bitacora: {
        pendientes: [
          { proyecto: 'cerrajeria-jmg', texto: '  Confirmar impresora y medida de las etiquetas  ' },
          { proyecto: 'otra-tienda', texto: 'No mezclar con otro proyecto' },
          'Texto suelto antiguo, sin proyecto',
          { proyecto: 'general', texto: 'Actualizar Node' },
          { proyecto: 'cerrajeria-jmg', texto: '   ' },
          { proyecto: 'cerrajeria-jmg', texto: 42 },
          null,
        ],
        sugerencias: [
          { proyecto: 'cerrajeria-jmg', texto: '  Agregar vista previa de etiqueta ' },
          { proyecto: 'general', texto: 'Limpiar temporales' },
          { proyecto: 'otra-tienda', texto: 'Otra sugerencia' },
          'Suelta',
          { proyecto: 'cerrajeria-jmg', texto: '' },
          undefined,
        ],
      },
    };

    const jmg = notasDeProyecto(estado, 'cerrajeria-jmg');
    assert.deepEqual(jmg.pendientes, ['Confirmar impresora y medida de las etiquetas']);
    assert.deepEqual(jmg.sugerencias, ['Agregar vista previa de etiqueta']);
    assert.deepEqual(jmg.avisos.map((a) => a.encargo), ['jmg-001']);

    const otra = notasDeProyecto(estado, 'otra-tienda');
    assert.deepEqual(otra.pendientes, ['No mezclar con otro proyecto']);
    assert.deepEqual(otra.sugerencias, ['Otra sugerencia']);
    assert.deepEqual(otra.avisos.map((a) => a.encargo), ['otra-001']);

    // Proyecto sin notas ni avisos.
    assert.deepEqual(notasDeProyecto(estado, 'sin-notas'), { avisos: [], pendientes: [], sugerencias: [] });

    // Estado nulo, sin listas o sin proyectoId devuelve vacíos sin lanzar.
    assert.deepEqual(notasDeProyecto(null, 'cerrajeria-jmg'), { avisos: [], pendientes: [], sugerencias: [] });
    assert.deepEqual(notasDeProyecto({}, 'cerrajeria-jmg'), { avisos: [], pendientes: [], sugerencias: [] });
    assert.deepEqual(notasDeProyecto({ bitacora: null }, 'cerrajeria-jmg'), { avisos: [], pendientes: [], sugerencias: [] });
    assert.deepEqual(notasDeProyecto(estado, null), { avisos: [], pendientes: [], sugerencias: [] });
    assert.deepEqual(notasDeProyecto(estado, ''), { avisos: [], pendientes: [], sugerencias: [] });
  });
});
