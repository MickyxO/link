import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LINK_MJS = path.join(RAIZ, 'scripts', 'link.mjs');

function puertoLibre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}

describe('comandos medir y panel de scripts/link.mjs', () => {
  let base;
  let home;
  let claude;
  let envHijo;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'link-motor-'));
    home = path.join(base, 'home');
    claude = path.join(base, 'claude');
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(claude, { recursive: true });
    envHijo = {
      ...process.env,
      LINK_HOME: home,
      LINK_CLAUDE_DIR: claude,
      LINK_AGY: path.join(base, 'agy-inexistente.exe'),
    };
  });

  afterEach(() => {
    // Seguridad: si panel.json quedó con un proceso vivo, detenerlo antes de limpiar.
    const fPanel = path.join(home, 'panel.json');
    if (fs.existsSync(fPanel)) {
      spawnSync(process.execPath, [LINK_MJS, 'panel', '--detener'], { env: envHijo, windowsHide: true });
    }
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('ayuda lista los comandos medir y panel', () => {
    const r = spawnSync(process.execPath, [LINK_MJS, 'ayuda'], { env: envHijo, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /\bmedir\b/);
    assert.match(r.stdout, /\bpanel\b/);
  });

  it('medir actualiza uso-claude.json e imprime una sola línea', () => {
    fs.writeFileSync(path.join(claude, 's.jsonl'), JSON.stringify({
      cwd: path.join(base, 'x'),
      timestamp: '2026-12-14T12:00:00.000Z',
      message: { id: 'm1', model: 'claude-opus-4-6', usage: { input_tokens: 12, output_tokens: 3 } },
    }) + '\n');

    const r = spawnSync(process.execPath, [LINK_MJS, 'medir'], { env: envHijo, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    const lineas = r.stdout.trim().split(/\r?\n/);
    assert.equal(lineas.length, 1);

    const uso = JSON.parse(fs.readFileSync(path.join(home, 'uso-claude.json'), 'utf8'));
    assert.equal(uso.version, 2);
    assert.ok(uso.archivos['s.jsonl']);
  });

  it('anota, une, archiva y filtra lecciones sin perder ninguna', () => {
    const correr = (...a) => spawnSync(process.execPath, [LINK_MJS, ...a], { env: envHijo, encoding: 'utf8', windowsHide: true });
    const leer = (n) => fs.readFileSync(path.join(home, n), 'utf8');
    const anotar = (texto, ...mas) => correr('leccion', '--global', '--tipo', 'error', '--texto', texto, ...mas);
    assert.equal(anotar('Revisar siempre las pantallas en celular antes de aprobar', '--para', 'interfaz').status, 0);
    assert.equal(anotar('Pegar salidas reales de otros programas en el encargo').status, 0);
    assert.match(leer('lecciones.md'), /aprobar \(\d{4}-\d{2}-\d{2}, #interfaz\)\n- \[error\] Pegar/);
    assert.equal(anotar('Otra cosa', '--para', 'inventado').status, 1);

    const parecida = anotar('Revisar las pantallas en celular y escritorio antes de aprobar');
    assert.equal(parecida.status, 1);
    assert.match(parecida.stderr, /Se parece a/);
    assert.equal(anotar('Revisar las pantallas en celular y escritorio antes de aprobar', '--para', 'interfaz', '--reemplaza', 'Revisar siempre').status, 0);
    assert.doesNotMatch(leer('lecciones.md'), /Revisar siempre/);
    assert.match(leer('lecciones-archivo.md'), /Revisar siempre las pantallas/);

    // Un fragmento ambiguo o inexistente no toca nada.
    const antes = leer('lecciones.md');
    assert.equal(correr('archivar', '--global', '--texto', '[error]', '--motivo', 'x').status, 1);
    assert.equal(correr('archivar', '--global', '--texto', 'no existe', '--motivo', 'x').status, 1);
    assert.equal(leer('lecciones.md'), antes);
    assert.equal(correr('archivar', '--global', '--texto', 'Pegar salidas', '--motivo', 'ya hay una prueba').status, 0);
    assert.doesNotMatch(leer('lecciones.md'), /Pegar/);
    assert.match(leer('lecciones-archivo.md'), /ya hay una prueba\n\n- \[error\] Pegar/);

    const repo = path.join(base, 'repo');
    fs.mkdirSync(repo);
    spawnSync('git', ['init', '-q', repo], { windowsHide: true });
    fs.mkdirSync(path.join(home, 'proyectos', 'app'), { recursive: true });
    fs.writeFileSync(path.join(home, 'proyectos', 'app', 'proyecto.json'), JSON.stringify({ id: 'app', nombre: 'App', ruta: repo, verificaciones: [] }));
    const codigo = correr('contexto', '--proyecto', 'app', '--tipo', 'codigo');
    assert.equal(codigo.status, 0, codigo.stderr);
    assert.doesNotMatch(codigo.stdout, /Revisar las pantallas/);
    assert.match(codigo.stdout, /1 de otros tipos de encargo, omitidas/);
    assert.match(codigo.stdout, /\| codigo \| normal \| todas \| gemini-4-neon-medium \| todavía no \|/);
    assert.match(correr('contexto', '--proyecto', 'app', '--tipo', 'interfaz').stdout, /Revisar las pantallas/);
    assert.match(correr('contexto', '--proyecto', 'app').stdout, /Revisar las pantallas/);
  });

  it('panel inicia una sola instancia, guarda panel.json y --detener la apaga y borra panel.json', async () => {
    const puerto = await puertoLibre();

    const r1 = spawnSync(process.execPath, [LINK_MJS, 'panel', '--puerto', String(puerto), '--sin-abrir'], {
      env: envHijo,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(r1.status, 0, r1.stderr);
    assert.equal(r1.stdout.trim(), `http://127.0.0.1:${puerto}`);

    const fPanel = path.join(home, 'panel.json');
    assert.ok(fs.existsSync(fPanel));
    const info1 = JSON.parse(fs.readFileSync(fPanel, 'utf8'));
    assert.equal(info1.puerto, puerto);
    assert.ok(Number.isInteger(info1.pid) && info1.pid > 0);

    // Segunda llamada en el mismo puerto no inicia otro proceso.
    const r2 = spawnSync(process.execPath, [LINK_MJS, 'panel', '--puerto', String(puerto), '--sin-abrir'], {
      env: envHijo,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(r2.status, 0, r2.stderr);
    const salud = await (await fetch(`http://127.0.0.1:${puerto}/api/salud`)).json();
    assert.equal(salud.pid, info1.pid);

    // Si panel.json tiene otro pid que no coincide con /api/salud, --detener no mata el proceso.
    fs.writeFileSync(fPanel, JSON.stringify({ pid: info1.pid + 99999, puerto }));
    const rDes = spawnSync(process.execPath, [LINK_MJS, 'panel', '--detener'], {
      env: envHijo,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(rDes.status, 0, rDes.stderr);
    const sigueVivo = await (await fetch(`http://127.0.0.1:${puerto}/api/salud`)).json();
    assert.equal(sigueVivo.pid, info1.pid);

    // Con el pid correcto, --detener apaga el proceso y elimina panel.json.
    fs.writeFileSync(fPanel, JSON.stringify(info1));
    const r3 = spawnSync(process.execPath, [LINK_MJS, 'panel', '--detener'], {
      env: envHijo,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(r3.status, 0, r3.stderr);
    assert.equal(fs.existsSync(fPanel), false);

    // El servidor ya no responde.
    await assert.rejects(() => fetch(`http://127.0.0.1:${puerto}/api/salud`));
  });

  it('encargar guarda enCurso mientras trabaja y lo borra al terminar y al fallar agy', async () => {
    const repo = path.join(base, 'repo-encargo');
    fs.mkdirSync(repo, { recursive: true });
    const git = (...a) => {
      const r = spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8', windowsHide: true });
      assert.equal(r.status, 0, r.stderr || r.stdout);
    };
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    fs.writeFileSync(path.join(repo, 'README.md'), '# Demo\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');

    const reg = spawnSync(process.execPath, [LINK_MJS, 'registrar', '--id', 'demo', '--ruta', repo], {
      env: envHijo,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(reg.status, 0, reg.stderr);

    const fInstr = path.join(base, 'instrucciones.md');
    fs.writeFileSync(fInstr, '# Encargo de prueba\n\nInstrucciones suficientemente largas para pasar la validación mínima del motor de Link en esta prueba automatizada.\n');

    // Precarga que redirige solo spawn(LINK_AGY, ...) a un script Node simulado, sin modificar scripts/link.mjs.
    const fHook = path.join(base, 'hook-agy.mjs');
    fs.writeFileSync(fHook, [
      "import childProcess from 'node:child_process';",
      "import { syncBuiltinESMExports } from 'node:module';",
      'const spawnReal = childProcess.spawn;',
      'childProcess.spawn = function spawnSimulado(cmd, args, opts) {',
      '  if (cmd === process.env.LINK_AGY && process.env.LINK_FAKE_AGY_JS) {',
      '    return spawnReal.call(this, process.execPath, [process.env.LINK_FAKE_AGY_JS, ...(args || [])], opts);',
      '  }',
      '  return spawnReal.call(this, cmd, args, opts);',
      '};',
      'syncBuiltinESMExports();',
    ].join('\n'));

    const fFakeAgy = path.join(base, 'fake-agy.mjs');
    fs.writeFileSync(fFakeAgy, [
      "import fs from 'node:fs';",
      'const listo = process.env.LINK_FAKE_LISTO;',
      'const seguir = process.env.LINK_FAKE_SEGUIR;',
      'const modo = process.env.LINK_FAKE_MODO || "ok";',
      'if (listo) fs.writeFileSync(listo, "1");',
      'const limite = Date.now() + 8000;',
      'while (seguir && !fs.existsSync(seguir) && Date.now() < limite) {',
      '  await new Promise((r) => setTimeout(r, 20));',
      '}',
      'if (modo === "ok") {',
      '  console.log(JSON.stringify({ event: "init", conversation_id: "conv-1", init: { model: "gemini-4-neon-high" } }));',
      '  console.log(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "Listo", usage: { input_tokens: 10, output_tokens: 5, thinking_tokens: 0, cache_read_tokens: 0 } } }));',
      '  process.exit(0);',
      '} else {',
      '  console.error("fallo simulado de agy");',
      '  process.exit(1);',
      '}',
    ].join('\n'));

    const esperarArchivo = async (ruta, maxMs = 8000) => {
      const limite = Date.now() + maxMs;
      while (!fs.existsSync(ruta)) {
        if (Date.now() >= limite) throw new Error(`No apareció ${ruta}`);
        await new Promise((r) => setTimeout(r, 20));
      }
    };

    const ejecutarEncargar = async ({ idEsperado, modo, titulo }) => {
      const fListo = path.join(base, `listo-${idEsperado}.flag`);
      const fSeguir = path.join(base, `seguir-${idEsperado}.flag`);
      const fEncargo = path.join(home, 'proyectos', 'demo', 'encargos', idEsperado, 'encargo.json');

      const hijo = spawn(process.execPath, [
        '--import', pathToFileURL(fHook).href,
        LINK_MJS, 'encargar',
        '--proyecto', 'demo',
        '--titulo', titulo,
        '--tipo', 'codigo',
        '--area', 'node',
        '--modelo', 'gemini-4-neon-high',
        '--instrucciones', fInstr,
      ], {
        env: {
          ...envHijo,
          LINK_FAKE_AGY_JS: fFakeAgy,
          LINK_FAKE_LISTO: fListo,
          LINK_FAKE_SEGUIR: fSeguir,
          LINK_FAKE_MODO: modo,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });

      let stderr = '';
      hijo.stderr.on('data', (t) => { stderr += t; });
      const cerrado = new Promise((resolve, reject) => {
        hijo.on('error', reject);
        hijo.on('close', (codigo) => resolve(codigo));
      });

      try {
        await esperarArchivo(fListo);
        const enMarcha = JSON.parse(fs.readFileSync(fEncargo, 'utf8'));
        assert.equal(enMarcha.estado, 'trabajando');
        assert.ok(Number.isInteger(enMarcha.pid) && enMarcha.pid > 0);
        assert.equal(enMarcha.enCurso?.n, 1);
        assert.equal(typeof enMarcha.enCurso?.inicio, 'string');
        assert.equal(Number.isNaN(Date.parse(enMarcha.enCurso.inicio)), false);
        assert.equal(enMarcha.enCurso?.modelo, 'gemini-4-neon-high');
        assert.equal(enMarcha.enCurso?.clase, 'encargo');
      } finally {
        fs.writeFileSync(fSeguir, '1');
      }

      const codigo = await cerrado;
      assert.equal(codigo, 0, stderr);
      return JSON.parse(fs.readFileSync(fEncargo, 'utf8'));
    };

    // Caso 1: agy termina bien -> enCurso y pid se borran.
    const ok = await ejecutarEncargar({ idEsperado: 'demo-001', modo: 'ok', titulo: 'Caso ok' });
    assert.equal(ok.estado, 'por-revisar');
    assert.equal('enCurso' in ok, false);
    assert.equal('pid' in ok, false);
    assert.equal(ok.ejecuciones.length, 1);

    // Caso 2: agy falla con código 1 -> enCurso estaba en marcha y se borra al terminar.
    const fallo = await ejecutarEncargar({ idEsperado: 'demo-002', modo: 'error', titulo: 'Caso fallo' });
    assert.equal(fallo.estado, 'interrumpido');
    assert.equal('enCurso' in fallo, false);
    assert.equal('pid' in fallo, false);
    assert.equal(fallo.ejecuciones.length, 1);
    assert.equal(fallo.ejecuciones[0].ok, false);

    // Caso 3: agy inexistente (error de spawn ENOENT) -> enCurso y pid tampoco quedan colgados.
    const sinAgy = spawnSync(process.execPath, [
      LINK_MJS, 'encargar',
      '--proyecto', 'demo',
      '--titulo', 'Caso ENOENT',
      '--tipo', 'codigo',
      '--area', 'node',
      '--modelo', 'gemini-4-neon-high',
      '--instrucciones', fInstr,
    ], { env: envHijo, encoding: 'utf8', windowsHide: true });
    assert.equal(sinAgy.status, 0, sinAgy.stderr);
    const enoent = JSON.parse(fs.readFileSync(path.join(home, 'proyectos', 'demo', 'encargos', 'demo-003', 'encargo.json'), 'utf8'));
    assert.equal(enoent.estado, 'interrumpido');
    assert.equal('enCurso' in enoent, false);
    assert.equal('pid' in enoent, false);
  });

  it('saludo guarda animacion válida y escribe null si falta o no es válida sin conservar la anterior', () => {
    const fEntrada = path.join(base, 'saludo-entrada.json');
    const correrSaludo = (obj) => {
      fs.writeFileSync(fEntrada, JSON.stringify(obj));
      const r = spawnSync(process.execPath, [LINK_MJS, 'saludo', '--archivo', fEntrada], {
        env: envHijo,
        encoding: 'utf8',
        windowsHide: true,
      });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(fs.readFileSync(path.join(home, 'saludo.json'), 'utf8'));
    };

    // 1. Todas las animaciones permitidas se guardan tal cual.
    for (const id of ['reposo', 'trabajando', 'preparando', 'revisando', 'esperando', 'festejando', 'mareado', 'cansado']) {
      const guardado = correrSaludo({ mensaje: `Mensaje ${id}`, enfoque: 'Link', animacion: id });
      assert.equal(guardado.animacion, id);
    }

    // 2. Si el nuevo saludo trae una animación inválida (por ejemplo entrada o dormido), guarda null y NO conserva cansado.
    const conEntrada = correrSaludo({ mensaje: 'Con entrada', animacion: 'entrada' });
    assert.equal(conEntrada.animacion, null);

    correrSaludo({ mensaje: 'Falta tu sí', animacion: 'esperando' });
    const conInvalida = correrSaludo({ mensaje: 'Con dormido', animacion: 'dormido' });
    assert.equal(conInvalida.animacion, null);

    // 3. Si el nuevo saludo omite animacion, guarda null y NO conserva la anterior.
    correrSaludo({ mensaje: 'Acabamos de integrar', animacion: 'festejando' });
    const sinAnimacion = correrSaludo({ mensaje: 'Mensaje nuevo sin campo animacion' });
    assert.equal(sinAnimacion.animacion, null);
    assert.equal(sinAnimacion.mensaje, 'Mensaje nuevo sin campo animacion');
  });

  it('encargar exige --area válida y valida --nivel antes de crear carpetas o ramas, y guarda ambos en encargo.json', () => {
    const repo = path.join(base, 'repo-area');
    fs.mkdirSync(repo, { recursive: true });
    const git = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8', windowsHide: true });
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    fs.writeFileSync(path.join(repo, 'README.md'), '# Area\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');

    const correr = (...a) => spawnSync(process.execPath, [LINK_MJS, ...a], { env: envHijo, encoding: 'utf8', windowsHide: true });
    assert.equal(correr('registrar', '--id', 'demo', '--ruta', repo).status, 0);

    const fInstr = path.join(base, 'instr-area.md');
    fs.writeFileSync(fInstr, '# Encargo con área\n\nTexto suficientemente largo para superar el mínimo de caracteres requerido por el motor de Link.\n');

    const dEncargos = path.join(home, 'proyectos', 'demo', 'encargos');
    const dTrabajo = path.join(home, 'trabajo');

    // Sin --area falla sin crear nada.
    const sinArea = correr('encargar', '--proyecto', 'demo', '--titulo', 'Sin area', '--tipo', 'codigo', '--modelo', 'gemini-4-neon-high', '--instrucciones', fInstr);
    assert.equal(sinArea.status, 1);
    assert.match(sinArea.stderr, /--area/);
    assert.deepEqual(fs.readdirSync(dEncargos), []);
    assert.equal(fs.existsSync(dTrabajo), false);
    assert.equal(git('branch', '--list', 'link/*').stdout.trim(), '');

    // Con --area inválida o --nivel inválido tampoco crea nada.
    const areaMala = correr('encargar', '--proyecto', 'demo', '--titulo', 'Area mala', '--tipo', 'codigo', '--area', 'backend', '--modelo', 'gemini-4-neon-high', '--instrucciones', fInstr);
    assert.equal(areaMala.status, 1);
    assert.deepEqual(fs.readdirSync(dEncargos), []);

    const nivelMalo = correr('encargar', '--proyecto', 'demo', '--titulo', 'Nivel malo', '--tipo', 'codigo', '--area', 'node', '--nivel', 'dificil', '--modelo', 'gemini-4-neon-high', '--instrucciones', fInstr);
    assert.equal(nivelMalo.status, 1);
    assert.deepEqual(fs.readdirSync(dEncargos), []);

    const debil = correr('encargar', '--proyecto', 'demo', '--titulo', 'Sensible', '--tipo', 'codigo', '--area', 'node', '--sensible', '--modelo', 'gemini-4-neon-medium', '--instrucciones', fInstr);
    assert.equal(debil.status, 1);
    assert.match(debil.stderr, /va con gemini-4-neon-high/);
    const caro = correr('encargar', '--proyecto', 'demo', '--titulo', 'Caro', '--tipo', 'codigo', '--area', 'node', '--modelo', 'gemini-4-carbon-high', '--instrucciones', fInstr);
    assert.equal(caro.status, 1);
    assert.match(caro.stderr, /bloqueado/);
    assert.deepEqual(fs.readdirSync(dEncargos), []);

    // Con --area válida (nivel por defecto normal) y con --nivel sencillo se guardan en encargo.json.
    assert.equal(correr('encargar', '--proyecto', 'demo', '--titulo', 'Normal por defecto', '--tipo', 'codigo', '--area', 'node', '--modelo', 'gemini-4-neon-high', '--instrucciones', fInstr).status, 0);
    const e1 = JSON.parse(fs.readFileSync(path.join(dEncargos, 'demo-001', 'encargo.json'), 'utf8'));
    assert.equal(e1.area, 'node');
    assert.equal(e1.nivel, 'normal');

    assert.equal(correr('encargar', '--proyecto', 'demo', '--titulo', 'Sencillo explícito', '--tipo', 'error', '--area', 'web', '--nivel', 'sencillo', '--modelo', 'gemini-4-neon-medium', '--instrucciones', fInstr).status, 0);
    const e2 = JSON.parse(fs.readFileSync(path.join(dEncargos, 'demo-002', 'encargo.json'), 'utf8'));
    assert.equal(e2.area, 'web');
    assert.equal(e2.nivel, 'sencillo');
  });

  it('Carbon exige el permiso del usuario y lo guarda en el encargo', () => {
    const repo = path.join(base, 'repo-carbon');
    fs.mkdirSync(repo, { recursive: true });
    const git = (...a) => spawnSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...a], { windowsHide: true });
    git('init', '-q');
    fs.writeFileSync(path.join(repo, 'a.md'), 'a\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
    const correr = (...a) => spawnSync(process.execPath, [LINK_MJS, ...a], { env: envHijo, encoding: 'utf8', windowsHide: true });
    correr('registrar', '--id', 'demo', '--ruta', repo);
    const fInstr = path.join(base, 'instr-carbon.md');
    fs.writeFileSync(fInstr, 'Instrucciones suficientemente largas para el motor de Link. '.repeat(3));
    const base2 = ['encargar', '--proyecto', 'demo', '--titulo', 'T', '--tipo', 'codigo', '--area', 'node', '--instrucciones', fInstr, '--modelo'];
    assert.match(correr(...base2, 'gemini-4-carbon-high').stderr, /bloqueado/);
    assert.equal(correr(...base2, 'gemini-4-carbon-high', '--modelo-autorizado', 'úsalo en este').status, 0);
    const f = path.join(home, 'proyectos', 'demo', 'encargos', 'demo-001', 'encargo.json');
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).modeloAutorizado, 'úsalo en este');
    // agy no existe en la prueba, así que quedó interrumpido: cambiar a Carbon sin permiso tampoco se puede al continuar.
    correr(...base2.slice(0, -1), '--sensible');
    const e2 = JSON.parse(fs.readFileSync(f.replace('demo-001', 'demo-002'), 'utf8'));
    assert.deepEqual([e2.modeloInicial, e2.sensible], ['gemini-4-neon-high', true]);
    assert.match(correr('continuar', '--encargo', 'demo-002', '--modelo', 'gemini-4-carbon-high').stderr, /bloqueado/);
  });

  it('clasificar actualiza solo area y nivel sin tocar la sesión, registra clasificado y actualiza modelos.md y contexto', () => {
    const repo = path.join(base, 'repo-clasificar');
    fs.mkdirSync(repo, { recursive: true });
    spawnSync('git', ['init', '-q', repo], { windowsHide: true });

    const envConSesion = {
      ...envHijo,
      CLAUDE_CODE_SESSION_ID: '99999999-9999-4999-8999-999999999999',
    };
    const correr = (...a) => spawnSync(process.execPath, [LINK_MJS, ...a], { env: envConSesion, encoding: 'utf8', windowsHide: true });
    assert.equal(correr('registrar', '--id', 'demo', '--ruta', repo).status, 0);

    // Encargo antiguo real: sin area ni nivel y con una sesión previa que NO debe alterarse.
    const sesionOriginal = { id: '11111111-1111-4111-8111-111111111111', fecha: '2026-12-10T10:00:00.000Z' };
    const fEnc1 = path.join(home, 'proyectos', 'demo', 'encargos', 'demo-001', 'encargo.json');
    fs.mkdirSync(path.dirname(fEnc1), { recursive: true });
    const encAntiguo = {
      id: 'demo-001',
      proyecto: 'demo',
      titulo: 'Encargo antiguo cerrado',
      tipo: 'codigo',
      modeloInicial: 'gemini-4-neon-medium',
      creado: '2026-12-10T09:00:00.000Z',
      cerrado: '2026-12-10T10:00:00.000Z',
      estado: 'integrado',
      correcciones: 0,
      sesion: sesionOriginal,
      ejecuciones: [],
    };
    fs.writeFileSync(fEnc1, JSON.stringify(encAntiguo, null, 2));

    const r1 = correr('clasificar', '--encargo', 'demo-001', '--area', 'node');
    assert.equal(r1.status, 0, r1.stderr);
    const tras1 = JSON.parse(fs.readFileSync(fEnc1, 'utf8'));
    assert.deepEqual(tras1, { ...encAntiguo, area: 'node' });

    // Con --nivel lo establece; una llamada posterior sin --nivel conserva el que tenía.
    assert.equal(correr('clasificar', '--encargo', 'demo-001', '--area', 'node', '--nivel', 'sencillo').status, 0);
    assert.equal(correr('clasificar', '--encargo', 'demo-001', '--area', 'datos').status, 0);
    const tras3 = JSON.parse(fs.readFileSync(fEnc1, 'utf8'));
    assert.equal(tras3.area, 'datos');
    assert.equal(tras3.nivel, 'sencillo');
    assert.deepEqual(tras3.sesion, sesionOriginal);

    // Registro de eventos y modelos.md actualizado con las 6 columnas y la combinación cerrada.
    const eventos = fs.readFileSync(path.join(home, 'registro.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const evClasif = eventos.filter((e) => e.evento === 'clasificado');
    assert.equal(evClasif.length, 3);
    assert.equal(evClasif.at(-1).encargo, 'demo-001');
    assert.equal(evClasif.at(-1).area, 'datos');
    assert.equal(evClasif.at(-1).nivel, 'sencillo');

    const modelosMd = fs.readFileSync(path.join(home, 'modelos.md'), 'utf8');
    assert.match(modelosMd, /\| Tipo \| Nivel \| Área \| Usar \| Probar uno más ligero \| Por qué \|/);
    assert.match(modelosMd, /\| codigo \| normal \| todas \| gemini-4-neon-medium \|/);
    assert.match(modelosMd, /\| codigo \| sencillo \| datos \| gemini-4-neon-medium \| todavía no \| acertó a la primera en su último job \|/);

    // Las marcas de sensible y de corrección pedida por el usuario se validan y se guardan.
    assert.equal(correr('clasificar', '--encargo', 'demo-001', '--correccion-usuario', '1').status, 1);
    fs.writeFileSync(fEnc1, JSON.stringify({ ...tras3, correcciones: 2 }));
    assert.equal(correr('clasificar', '--encargo', 'demo-001', '--correccion-usuario', '2', '--sensible', 'si').status, 0);
    const tras4 = JSON.parse(fs.readFileSync(fEnc1, 'utf8'));
    assert.deepEqual([tras4.correccionesUsuario, tras4.sensible, tras4.area], [[2], true, 'datos']);
    const ctxSensible = correr('contexto', '--proyecto', 'demo', '--tipo', 'error', '--area', 'node', '--nivel', 'sencillo', '--sensible');
    assert.match(ctxSensible.stdout, /\| error \| sencillo \| node \| gemini-4-neon-high \| todavía no \| toca seguridad/);

    // Pasar una corrección a Claude la quita del usuario; su error sale aparte en el contexto.
    assert.equal(correr('clasificar', '--encargo', 'demo-001', '--correccion-claude', '2').status, 0);
    const tras5 = JSON.parse(fs.readFileSync(fEnc1, 'utf8'));
    assert.deepEqual([tras5.correccionesUsuario, tras5.correccionesClaude], [[], [2]]);
    assert.equal(correr('clasificar', '--encargo', 'demo-001', '--correccion-claude', '1', '--correccion-usuario', '1').status, 1);
    assert.equal(correr('leccion', '--tipo', 'error', '--mia', 'dormir', '--texto', 'Momento inventado').status, 1);
    assert.equal(correr('leccion', '--tipo', 'acierto', '--mia', 'planear', '--texto', 'Esto no fue error').status, 1);
    const mia = correr('leccion', '--tipo', 'error', '--mia', 'planear', '--para', 'codigo', '--texto', 'Sumar anchos reales antes de pedir medidas');
    assert.equal(mia.status, 0, mia.stderr);
    const ctxMio = correr('contexto', '--proyecto', 'demo', '--tipo', 'codigo', '--area', 'datos').stdout;
    assert.match(ctxMio, /##### Tus propios errores[^\n]*\n- \[error\] Sumar anchos reales[^\n]*claude:planear, #codigo\)/);
    assert.equal(ctxMio.split('Sumar anchos reales').length, 2);
    assert.doesNotMatch(correr('contexto', '--proyecto', 'demo', '--tipo', 'interfaz', '--area', 'web').stdout, /Sumar anchos reales/);
    fs.writeFileSync(fEnc1, JSON.stringify(tras3));

    // contexto: --area y --nivel requieren --tipo.
    assert.equal(correr('contexto', '--proyecto', 'demo', '--area', 'datos').status, 1);
    assert.equal(correr('contexto', '--proyecto', 'demo', '--nivel', 'sencillo').status, 1);
    const ctxExacto = correr('contexto', '--proyecto', 'demo', '--tipo', 'codigo', '--area', 'datos', '--nivel', 'sencillo');
    assert.equal(ctxExacto.status, 0, ctxExacto.stderr);
    assert.match(ctxExacto.stdout, /\| codigo \| sencillo \| datos \| gemini-4-neon-medium \|/);
    assert.doesNotMatch(ctxExacto.stdout, /\| codigo \| normal \| todas \|/);
  });

  it('leccion es global por defecto, exige --solo-aqui con --proyecto y avisa si hay parecida en otro proyecto', () => {
    const repo = path.join(base, 'repo-lec');
    fs.mkdirSync(repo, { recursive: true });
    spawnSync('git', ['init', '-q', repo], { windowsHide: true });

    const correr = (...a) => spawnSync(process.execPath, [LINK_MJS, ...a], { env: envHijo, encoding: 'utf8', windowsHide: true });
    assert.equal(correr('registrar', '--id', 'demo', '--ruta', repo).status, 0);

    // Global por defecto (sin --global ni --proyecto) y --para con tipo y área mezclados.
    const g1 = correr('leccion', '--tipo', 'error', '--texto', 'Cerrar conexiones colgadas antes de salir del proceso', '--para', 'error,node');
    assert.equal(g1.status, 0, g1.stderr);
    assert.match(fs.readFileSync(path.join(home, 'lecciones.md'), 'utf8'), /Cerrar conexiones.*#error, #node/);

    // --global y --proyecto juntos: error.
    const juntas = correr('leccion', '--global', '--proyecto', 'demo', '--solo-aqui', 'motivo', '--tipo', 'error', '--texto', 'Algo incompatible');
    assert.equal(juntas.status, 1);

    // --proyecto sin --solo-aqui: falla sugiriendo anotarla global con --para, sin escribir en el proyecto.
    const sinSolo = correr('leccion', '--proyecto', 'demo', '--tipo', 'error', '--texto', 'Validar folio interno del esquema viejo en recepción');
    assert.equal(sinSolo.status, 1);
    assert.match(sinSolo.stderr, /--solo-aqui/);
    assert.match(sinSolo.stderr, /global/i);
    assert.match(sinSolo.stderr, /--para/);
    assert.doesNotMatch(fs.readFileSync(path.join(home, 'proyectos', 'demo', 'lecciones.md'), 'utf8'), /folio interno/);

    // --proyecto con --solo-aqui: guarda el motivo solo en registro.jsonl, no en lecciones.md.
    const motivoExclusivo = 'depende de la tabla legacy exclusiva de demo';
    const conSolo = correr('leccion', '--proyecto', 'demo', '--solo-aqui', motivoExclusivo, '--tipo', 'error', '--texto', 'Validar folio interno del esquema viejo en recepción');
    assert.equal(conSolo.status, 0, conSolo.stderr);
    const mdProy = fs.readFileSync(path.join(home, 'proyectos', 'demo', 'lecciones.md'), 'utf8');
    assert.match(mdProy, /Validar folio interno/);
    assert.equal(mdProy.includes(motivoExclusivo), false);

    const eventos = fs.readFileSync(path.join(home, 'registro.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const evProy = eventos.find((e) => e.evento === 'leccion' && e.proyecto === 'demo');
    assert.equal(evProy.motivo, motivoExclusivo);

    // Una lección global parecida a la de otro proyecto avisa de cuál y de qué proyecto, sin bloquear.
    const globalParecida = correr('leccion', '--tipo', 'error', '--texto', 'Antes de cerrar, validar folio interno del esquema viejo en recepción');
    assert.equal(globalParecida.status, 0, globalParecida.stderr);
    assert.match(globalParecida.stdout, /demo/);
    assert.match(globalParecida.stdout, /Validar folio interno del esquema viejo/);
    assert.match(fs.readFileSync(path.join(home, 'lecciones.md'), 'utf8'), /Antes de cerrar, validar folio interno/);

    // archivar no cambia: sin --proyecto ni --global sigue fallando.
    assert.equal(correr('archivar', '--texto', 'Cerrar conexiones', '--motivo', 'prueba').status, 1);
  });

  it('saludo guarda notas por proyecto, conserva otros proyectos y textos sueltos, vacía selectivamente y rechaza proyectos inexistentes', () => {
    fs.mkdirSync(path.join(home, 'proyectos', 'app'), { recursive: true });
    fs.writeFileSync(path.join(home, 'proyectos', 'app', 'proyecto.json'), JSON.stringify({ id: 'app', nombre: 'Mi App', ruta: base, verificaciones: [] }));
    fs.mkdirSync(path.join(home, 'proyectos', 'web'), { recursive: true });
    fs.writeFileSync(path.join(home, 'proyectos', 'web', 'proyecto.json'), JSON.stringify({ id: 'web', nombre: 'Portal Web', ruta: base, verificaciones: [] }));

    // Estado inicial real con textos sueltos antiguos.
    const fSaludo = path.join(home, 'saludo.json');
    fs.writeFileSync(fSaludo, JSON.stringify({
      fecha: '2026-12-14T00:00:00.000Z',
      mensaje: 'Inicial',
      pendientes: ['Confirmar impresora y medida de las etiquetas'],
      sugerencias: ['Sugerencia antigua suelta'],
    }));

    const fEntrada = path.join(base, 'bitacora.json');
    const correrSaludo = (obj) => {
      fs.writeFileSync(fEntrada, JSON.stringify(obj));
      return spawnSync(process.execPath, [LINK_MJS, 'saludo', '--archivo', fEntrada], {
        env: envHijo,
        encoding: 'utf8',
        windowsHide: true,
      });
    };

    // 1. Guarda notas de app (con proyecto en la raíz) y conserva textos antiguos.
    const rApp = correrSaludo({
      proyecto: 'app',
      pendientes: ['Configurar pagos'],
      sugerencias: ['Activar caché'],
    });
    assert.equal(rApp.status, 0, rApp.stderr);
    let actual = JSON.parse(fs.readFileSync(fSaludo, 'utf8'));
    assert.deepEqual(actual.pendientes, [
      'Confirmar impresora y medida de las etiquetas',
      { proyecto: 'app', texto: 'Configurar pagos' },
    ]);
    assert.deepEqual(actual.sugerencias, [
      'Sugerencia antigua suelta',
      { proyecto: 'app', texto: 'Activar caché' },
    ]);

    // 2. Guarda notas de web y general sin mandar sugerencias: conserva app, textos sueltos y todas las sugerencias.
    const rMixto = correrSaludo({
      pendientes: [
        { proyecto: 'web', texto: 'Revisar portada' },
        { proyecto: 'general', texto: 'Actualizar Node' },
      ],
    });
    assert.equal(rMixto.status, 0, rMixto.stderr);
    actual = JSON.parse(fs.readFileSync(fSaludo, 'utf8'));
    assert.deepEqual(actual.pendientes, [
      'Confirmar impresora y medida de las etiquetas',
      { proyecto: 'app', texto: 'Configurar pagos' },
      { proyecto: 'web', texto: 'Revisar portada' },
      { proyecto: 'general', texto: 'Actualizar Node' },
    ]);
    assert.equal(actual.sugerencias.length, 2);

    // 3. Vacía solo los pendientes de app con {"proyecto":"app","pendientes":[]}; sus sugerencias y los demás proyectos siguen.
    const rVaciar = correrSaludo({ proyecto: 'app', pendientes: [] });
    assert.equal(rVaciar.status, 0, rVaciar.stderr);
    actual = JSON.parse(fs.readFileSync(fSaludo, 'utf8'));
    assert.deepEqual(actual.pendientes, [
      'Confirmar impresora y medida de las etiquetas',
      { proyecto: 'web', texto: 'Revisar portada' },
      { proyecto: 'general', texto: 'Actualizar Node' },
    ]);
    assert.deepEqual(actual.sugerencias, [
      'Sugerencia antigua suelta',
      { proyecto: 'app', texto: 'Activar caché' },
    ]);

    // 4. Límites por proyecto (6 pendientes y 4 sugerencias): recorta y avisa cuántas no se guardaron.
    const rLimite = correrSaludo({
      proyecto: 'app',
      pendientes: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'],
      sugerencias: ['s1', 's2', 's3', 's4', 's5'],
    });
    assert.equal(rLimite.status, 0, rLimite.stderr);
    assert.match(rLimite.stdout, /2 pendiente/);
    assert.match(rLimite.stdout, /1 sugerencia/);
    actual = JSON.parse(fs.readFileSync(fSaludo, 'utf8'));
    assert.equal(actual.pendientes.filter((x) => x?.proyecto === 'app').length, 6);
    assert.equal(actual.sugerencias.filter((x) => x?.proyecto === 'app').length, 4);

    // 5. Proyecto faltante o inexistente falla y NO escribe nada en saludo.json.
    const respaldo = fs.readFileSync(fSaludo, 'utf8');
    const rInexistente = correrSaludo({ proyecto: 'fantasma', pendientes: ['No entra'] });
    assert.equal(rInexistente.status, 1);
    assert.match(rInexistente.stderr, /fantasma/);
    assert.equal(fs.readFileSync(fSaludo, 'utf8'), respaldo);

    const rElemInexistente = correrSaludo({ pendientes: [{ proyecto: 'no-existe', texto: 'Tampoco' }] });
    assert.equal(rElemInexistente.status, 1);
    assert.equal(fs.readFileSync(fSaludo, 'utf8'), respaldo);

    const rSinProyecto = correrSaludo({ pendientes: ['Texto sin proyecto en raíz'] });
    assert.equal(rSinProyecto.status, 1);
    assert.equal(fs.readFileSync(fSaludo, 'utf8'), respaldo);
  });

  it('pendientes lista, revisa, quita varios, valida errores y conserva el resto de saludo.json', () => {
    const correr = (...a) => spawnSync(process.execPath, [LINK_MJS, ...a], { env: envHijo, encoding: 'utf8', windowsHide: true });
    assert.match(correr('ayuda').stdout, /\bpendientes\b/);

    fs.mkdirSync(path.join(home, 'proyectos', 'app'), { recursive: true });
    fs.writeFileSync(path.join(home, 'proyectos', 'app', 'proyecto.json'), JSON.stringify({ id: 'app', nombre: 'App', ruta: base, verificaciones: [] }));
    fs.mkdirSync(path.join(home, 'proyectos', 'web'), { recursive: true });
    fs.writeFileSync(path.join(home, 'proyectos', 'web', 'proyecto.json'), JSON.stringify({ id: 'web', nombre: 'Web', ruta: base, verificaciones: [] }));

    const fSaludo = path.join(home, 'saludo.json');

    // saludo.json inexistente: listar y revisar sin quitar funcionan; quitar falla sin crear archivo.
    const rSinArchivo = correr('pendientes', '--proyecto', 'app');
    assert.equal(rSinArchivo.status, 0, rSinArchivo.stderr);
    assert.match(rSinArchivo.stdout, /ninguno/i);
    assert.match(rSinArchivo.stdout, /sin registro/i);
    assert.equal(fs.existsSync(fSaludo), false);

    const rQuitarVacio = correr('pendientes', '--proyecto', 'app', '--revisados', '--quitar', '1');
    assert.equal(rQuitarVacio.status, 1);
    assert.equal(fs.existsSync(fSaludo), false);

    const rRevSinArchivo = correr('pendientes', '--proyecto', 'general', '--revisados');
    assert.equal(rRevSinArchivo.status, 0, rRevSinArchivo.stderr);
    const creado = JSON.parse(fs.readFileSync(fSaludo, 'utf8'));
    assert.equal(Number.isNaN(Date.parse(creado.pendientesRevisados?.general)), false);

    // Estado completo con otros proyectos, texto suelto, sugerencias, mensaje y límites de Claude.
    const fechaPreviaWeb = '2026-12-01T10:00:00.000Z';
    const fechaPreviaApp = '2026-12-05T10:00:00.000Z';
    const claudeOriginal = { visto: '2026-12-20T10:00:00.000Z', plan: 'Max', ventanas: [{ nombre: '5h', usado: 22, reinicia: '2026-12-20T15:00:00.000Z' }] };
    const inicial = {
      fecha: '2026-12-20T10:00:00.000Z',
      mensaje: 'Todo en orden para seguir',
      enfoque: 'App',
      animacion: 'reposo',
      pendientes: [
        'Nota antigua suelta',
        { proyecto: 'app', texto: 'Migrar pagos a v2' },
        { proyecto: 'web', texto: 'Rediseñar portada' },
        { proyecto: 'app', texto: 'Agregar modo oscuro' },
        { proyecto: 'app', texto: 'Soporte offline' },
        { proyecto: 'general', texto: 'Actualizar Node' },
      ],
      sugerencias: [{ proyecto: 'app', texto: 'Medir tiempo de arranque' }],
      claude: claudeOriginal,
      pendientesRevisados: { app: fechaPreviaApp, web: fechaPreviaWeb },
    };
    fs.writeFileSync(fSaludo, JSON.stringify(inicial, null, 2));

    // Listar muestra numeración de app y fecha de última revisión.
    const rListar = correr('pendientes', '--proyecto', 'app');
    assert.equal(rListar.status, 0, rListar.stderr);
    assert.match(rListar.stdout, /2026-12-05/);
    assert.match(rListar.stdout, /1\. Migrar pagos a v2/);
    assert.match(rListar.stdout, /2\. Agregar modo oscuro/);
    assert.match(rListar.stdout, /3\. Soporte offline/);
    assert.doesNotMatch(rListar.stdout, /Rediseñar portada/);

    // --quitar sin --revisados es error y no cambia nada.
    const respaldo1 = fs.readFileSync(fSaludo, 'utf8');
    const rSinRev = correr('pendientes', '--proyecto', 'app', '--quitar', '1');
    assert.equal(rSinRev.status, 1);
    assert.match(rSinRev.stderr, /--revisados/);
    assert.equal(fs.readFileSync(fSaludo, 'utf8'), respaldo1);

    // Número inválido o fuera de rango falla sin cambiar nada.
    for (const malo of ['0', '4', '1,99', 'abc', '-1', '1.5', '1,']) {
      const rMalo = correr('pendientes', '--proyecto', 'app', '--revisados', '--quitar', malo);
      assert.equal(rMalo.status, 1, `Debió fallar con --quitar ${malo}`);
      assert.equal(fs.readFileSync(fSaludo, 'utf8'), respaldo1);
    }

    // Revisar sin quitar actualiza solo la fecha de app y conserva todo lo demás.
    const rRevSinQuitar = correr('pendientes', '--proyecto', 'app', '--revisados');
    assert.equal(rRevSinQuitar.status, 0, rRevSinQuitar.stderr);
    let actual = JSON.parse(fs.readFileSync(fSaludo, 'utf8'));
    assert.notEqual(actual.pendientesRevisados.app, fechaPreviaApp);
    assert.equal(actual.pendientesRevisados.web, fechaPreviaWeb);
    assert.deepEqual(actual.pendientes, inicial.pendientes);
    assert.deepEqual(actual.sugerencias, inicial.sugerencias);
    assert.equal(actual.mensaje, inicial.mensaje);
    assert.deepEqual(actual.claude, claudeOriginal);

    // Quitar varios (1,3) quita los indicados, conserva el 2 en orden, muestra lo quitado y no toca otros campos ni proyectos.
    const rQuitar = correr('pendientes', '--proyecto', 'app', '--revisados', '--quitar', '1,3');
    assert.equal(rQuitar.status, 0, rQuitar.stderr);
    assert.match(rQuitar.stdout, /Migrar pagos a v2/);
    assert.match(rQuitar.stdout, /Soporte offline/);
    assert.doesNotMatch(rQuitar.stdout, /Agregar modo oscuro/);
    actual = JSON.parse(fs.readFileSync(fSaludo, 'utf8'));
    assert.deepEqual(actual.pendientes, [
      'Nota antigua suelta',
      { proyecto: 'web', texto: 'Rediseñar portada' },
      { proyecto: 'app', texto: 'Agregar modo oscuro' },
      { proyecto: 'general', texto: 'Actualizar Node' },
    ]);
    assert.deepEqual(actual.sugerencias, inicial.sugerencias);
    assert.equal(actual.mensaje, inicial.mensaje);
    assert.deepEqual(actual.claude, claudeOriginal);
    assert.equal(actual.pendientesRevisados.web, fechaPreviaWeb);

    // También acepta "general" para quitar pendientes generales.
    const rGen = correr('pendientes', '--proyecto', 'general', '--revisados', '--quitar', '1');
    assert.equal(rGen.status, 0, rGen.stderr);
    assert.match(rGen.stdout, /Actualizar Node/);
    actual = JSON.parse(fs.readFileSync(fSaludo, 'utf8'));
    assert.equal(actual.pendientes.some((x) => x?.proyecto === 'general'), false);
    assert.equal(Number.isNaN(Date.parse(actual.pendientesRevisados.general)), false);
  });

  it('saludo conserva pendientesRevisados, no cuenta como revisión y anota fecha inicial al pasar de 0 a tener pendientes', () => {
    fs.mkdirSync(path.join(home, 'proyectos', 'app'), { recursive: true });
    fs.writeFileSync(path.join(home, 'proyectos', 'app', 'proyecto.json'), JSON.stringify({ id: 'app', nombre: 'App', ruta: base, verificaciones: [] }));
    fs.mkdirSync(path.join(home, 'proyectos', 'web'), { recursive: true });
    fs.writeFileSync(path.join(home, 'proyectos', 'web', 'proyecto.json'), JSON.stringify({ id: 'web', nombre: 'Web', ruta: base, verificaciones: [] }));

    const fSaludo = path.join(home, 'saludo.json');
    const fEntrada = path.join(base, 'bitacora-rev.json');
    const correrSaludo = (obj) => {
      fs.writeFileSync(fEntrada, JSON.stringify(obj));
      const r = spawnSync(process.execPath, [LINK_MJS, 'saludo', '--archivo', fEntrada], { env: envHijo, encoding: 'utf8', windowsHide: true });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(fs.readFileSync(fSaludo, 'utf8'));
    };

    const fechaFija = '2026-12-01T08:00:00.000Z';
    fs.writeFileSync(fSaludo, JSON.stringify({
      fecha: fechaFija,
      mensaje: 'Previo',
      pendientes: [{ proyecto: 'app', texto: 'Pendiente existente' }],
      sugerencias: [],
      pendientesRevisados: { app: fechaFija },
    }));

    // Escribir notas en app (que ya tenía pendientes) NO actualiza pendientesRevisados.app;
    // agregar pendientes a web (que no tenía) sí anota su fecha inicial.
    const tras1 = correrSaludo({
      mensaje: 'Actualizado',
      pendientes: [
        { proyecto: 'app', texto: 'Pendiente actualizado' },
        { proyecto: 'web', texto: 'Primer pendiente de web' },
      ],
    });
    assert.equal(tras1.pendientesRevisados.app, fechaFija);
    assert.equal(typeof tras1.pendientesRevisados.web, 'string');
    assert.equal(Number.isNaN(Date.parse(tras1.pendientesRevisados.web)), false);

    // Un saludo sin pendientes conserva pendientesRevisados intacto.
    const tras2 = correrSaludo({ mensaje: 'Solo mensaje' });
    assert.equal(tras2.pendientesRevisados.app, fechaFija);
    assert.equal(tras2.pendientesRevisados.web, tras1.pendientesRevisados.web);
  });

  it('contexto avisa pendientes por días, por encargos o sin fecha, y calla si recién revisado, sin pendientes o sin saludo.json', () => {
    const repo = path.join(base, 'repo-pend');
    fs.mkdirSync(repo, { recursive: true });
    spawnSync('git', ['init', '-q', repo], { windowsHide: true });
    const correr = (...a) => spawnSync(process.execPath, [LINK_MJS, ...a], { env: envHijo, encoding: 'utf8', windowsHide: true });
    assert.equal(correr('registrar', '--id', 'app', '--ruta', repo).status, 0);

    const fSaludo = path.join(home, 'saludo.json');
    const escribirEncargo = (num, integrado) => {
      const id = `app-${String(num).padStart(3, '0')}`;
      const d = path.join(home, 'proyectos', 'app', 'encargos', id);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'encargo.json'), JSON.stringify({
        id, proyecto: 'app', titulo: `Job ${num}`, tipo: 'codigo', area: 'node',
        modeloInicial: 'gemini-4-neon-medium', estado: 'integrado', integrado, correcciones: 0, ejecuciones: [],
      }));
    };

    // 1. Sin saludo.json: sin aviso.
    const cSinArchivo = correr('contexto', '--proyecto', 'app', '--tipo', 'codigo');
    assert.equal(cSinArchivo.status, 0, cSinArchivo.stderr);
    assert.doesNotMatch(cSinArchivo.stdout, /Toca revisar los pendientes/);

    // 2. Sin pendientes para app: sin aviso (aunque haya pendientes de otro proyecto).
    fs.writeFileSync(fSaludo, JSON.stringify({
      pendientes: [{ proyecto: 'general', texto: 'Otra cosa' }],
      pendientesRevisados: {},
    }));
    assert.doesNotMatch(correr('contexto', '--proyecto', 'app', '--tipo', 'codigo').stdout, /Toca revisar los pendientes/);

    // 3. Sin fecha guardada y con pendientes: avisa (con y sin --tipo).
    fs.writeFileSync(fSaludo, JSON.stringify({
      pendientes: [{ proyecto: 'app', texto: 'Separar módulo de reportes' }],
    }));
    const cSinFecha = correr('contexto', '--proyecto', 'app', '--tipo', 'codigo');
    assert.match(cSinFecha.stdout, /1\. Separar módulo de reportes/);
    assert.match(cSinFecha.stdout, /Toca revisar los pendientes: comprueba en el código o en git/);
    assert.match(cSinFecha.stdout, /pendientes --proyecto app --revisados --quitar n/);
    assert.match(correr('contexto', '--proyecto', 'app').stdout, /Toca revisar los pendientes/);

    // 4. Con fecha inválida: avisa.
    fs.writeFileSync(fSaludo, JSON.stringify({
      pendientes: [{ proyecto: 'app', texto: 'Separar módulo de reportes' }],
      pendientesRevisados: { app: 'no-es-fecha' },
    }));
    assert.match(correr('contexto', '--proyecto', 'app', '--tipo', 'codigo').stdout, /Toca revisar los pendientes/);

    // 5. Recién revisado (hace 1 día, 0 encargos integrados): sin aviso.
    const haceUnDia = new Date(Date.now() - 1 * 86400000).toISOString();
    fs.writeFileSync(fSaludo, JSON.stringify({
      pendientes: [{ proyecto: 'app', texto: 'Separar módulo de reportes' }],
      pendientesRevisados: { app: haceUnDia },
    }));
    assert.doesNotMatch(correr('contexto', '--proyecto', 'app', '--tipo', 'codigo').stdout, /Toca revisar los pendientes/);

    // 6. Pasaron 7 días: avisa.
    const haceOchoDias = new Date(Date.now() - 8 * 86400000).toISOString();
    fs.writeFileSync(fSaludo, JSON.stringify({
      pendientes: [{ proyecto: 'app', texto: 'Separar módulo de reportes' }],
      pendientesRevisados: { app: haceOchoDias },
    }));
    assert.match(correr('contexto', '--proyecto', 'app', '--tipo', 'codigo').stdout, /Toca revisar los pendientes/);

    // 7. Recién revisado + 4 encargos integrados después: aún sin aviso; con 5 integrados: avisa.
    const haceDosHoras = new Date(Date.now() - 2 * 3600000).toISOString();
    fs.writeFileSync(fSaludo, JSON.stringify({
      pendientes: [{ proyecto: 'app', texto: 'Separar módulo de reportes' }],
      pendientesRevisados: { app: haceDosHoras },
    }));
    // Uno integrado ANTES de la revisión no cuenta.
    escribirEncargo(1, new Date(Date.now() - 5 * 3600000).toISOString());
    for (let i = 2; i <= 5; i++) {
      escribirEncargo(i, new Date(Date.now() - (60 - i) * 60000).toISOString());
    }
    assert.doesNotMatch(correr('contexto', '--proyecto', 'app', '--tipo', 'codigo').stdout, /Toca revisar los pendientes/);

    escribirEncargo(6, new Date(Date.now() - 10 * 60000).toISOString());
    assert.match(correr('contexto', '--proyecto', 'app', '--tipo', 'codigo').stdout, /Toca revisar los pendientes/);
  });

  it('repaso obligatorio con --repaso, lecciones en encargo.md, reglas fijas en correcciones y aviso al aprobar', () => {
    const repo = path.join(base, 'repo-lecciones');
    fs.mkdirSync(repo, { recursive: true });
    const git = (...a) => {
      const r = spawnSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8', windowsHide: true });
      assert.equal(r.status, 0, r.stderr || r.stdout);
      return r;
    };
    git('init', '-q');
    fs.writeFileSync(path.join(repo, 'README.md'), '# Repo\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');

    const correr = (...a) => spawnSync(process.execPath, [LINK_MJS, ...a], { env: envHijo, encoding: 'utf8', windowsHide: true });
    assert.equal(correr('registrar', '--id', 'demo', '--ruta', repo).status, 0);
    assert.match(correr('ayuda').stdout, /--repaso/);

    const fInstr = path.join(base, 'instr-lecciones.md');
    const textoBase = '# Encargo de prueba\n\nInstrucciones suficientemente largas para pasar la validación mínima de ochenta caracteres del motor.\n';
    fs.writeFileSync(fInstr, textoBase);

    const dEncargos = path.join(home, 'proyectos', 'demo', 'encargos');
    const dTrabajo = path.join(home, 'trabajo');

    const REGLA_SUBAGENTES = '- Haz tú mismo todo el trabajo en este turno: no uses subagentes ni delegues (invoke_subagent, define_subagent).';
    const REGLA_PRIMER_PLANO = '- Ejecuta las verificaciones en primer plano y espera su resultado antes del informe. Si git status no muestra ningún cambio, no has terminado.';

    // 1. Sin lecciones, encargar funciona sin --repaso y sin sección vacía de lecciones.
    const sinLec = correr('encargar', '--proyecto', 'demo', '--titulo', 'Sin lecciones', '--tipo', 'codigo', '--area', 'node', '--modelo', 'gemini-4-neon-medium', '--instrucciones', fInstr);
    assert.equal(sinLec.status, 0, sinLec.stderr);
    const enc1Archivo = fs.readFileSync(path.join(dEncargos, 'demo-001', 'encargo.md'), 'utf8');
    assert.doesNotMatch(enc1Archivo, /## Errores de encargos anteriores que no debes repetir/);
    assert.ok(enc1Archivo.includes(REGLA_SUBAGENTES));
    assert.ok(enc1Archivo.includes(REGLA_PRIMER_PLANO));

    // 2. Agregamos lecciones: error para Gemini, acierto (no va a Gemini), claude:planear y claude:integrar.
    fs.writeFileSync(path.join(home, 'lecciones.md'), [
      '# Lecciones para todos los proyectos',
      '',
      '- [acierto] Acierto solo para Claude al revisar. (2026-12-14, link-001)',
      '- [error] Al lanzar otro programa desde un servidor, pasarle solo las variables de entorno que necesita (sesiones, claves). (2026-12-16, link-005, #codigo, #node)',
      '- [error] Al pedir una carpeta o paquete nuevo (p. ej. servidor/), registra antes en Link su verificación. (2026-12-18, claude:planear)',
      '- [error] No encadenar la integración detrás de las pruebas sin que un fallo la detenga. (2026-12-16, claude:integrar)',
      '',
    ].join('\n'));

    const argsBase = ['encargar', '--proyecto', 'demo', '--titulo', 'Con lecciones', '--tipo', 'codigo', '--area', 'node', '--modelo', 'gemini-4-neon-medium', '--instrucciones', fInstr];

    // Sin --repaso sale con 1, muestra la lección, pone el código en la última línea y no crea carpeta, copia ni rama.
    const rSinRepaso = correr(...argsBase);
    assert.equal(rSinRepaso.status, 1);
    assert.match(rSinRepaso.stdout, /Antes de lanzar, comprueba el encargo contra tus errores anteriores:/);
    assert.match(rSinRepaso.stdout, /Al pedir una carpeta o paquete nuevo/);
    const lineasSinRepaso = rSinRepaso.stdout.trim().split(/\r?\n/);
    const mCodigo = /^Corrige las instrucciones si hace falta y repite el comando con --repaso ([0-9a-f]{8})$/.exec(lineasSinRepaso.at(-1));
    assert.ok(mCodigo, `Última línea inesperada: ${lineasSinRepaso.at(-1)}`);
    const codigo = mCodigo[1];

    assert.equal(fs.existsSync(path.join(dEncargos, 'demo-002')), false);
    assert.equal(fs.existsSync(path.join(dTrabajo, 'demo-002')), false);
    assert.equal(git('branch', '--list', 'link/demo-002').stdout.trim(), '');

    // Con código equivocado: igual, sale con 1 y no crea nada.
    const rMalo = correr(...argsBase, '--repaso', '00000000');
    assert.equal(rMalo.status, 1);
    assert.equal(fs.existsSync(path.join(dEncargos, 'demo-002')), false);
    assert.equal(fs.existsSync(path.join(dTrabajo, 'demo-002')), false);
    assert.equal(git('branch', '--list', 'link/demo-002').stdout.trim(), '');

    // Cambiar el título invalida el código.
    const rOtroTitulo = correr('encargar', '--proyecto', 'demo', '--titulo', 'Otro título distinto', '--tipo', 'codigo', '--area', 'node', '--modelo', 'gemini-4-neon-medium', '--instrucciones', fInstr, '--repaso', codigo);
    assert.equal(rOtroTitulo.status, 1);
    assert.equal(fs.existsSync(path.join(dEncargos, 'demo-002')), false);

    // Editar las instrucciones NO invalida el código; con instrucciones cortas (<80) sigue fallando aunque haya lecciones.
    fs.writeFileSync(fInstr, 'Muy corto');
    const rCorto = correr(...argsBase, '--repaso', codigo);
    assert.equal(rCorto.status, 1);
    assert.match(rCorto.stderr, /demasiado cortas/);

    // Restauramos instrucciones editadas (>= 80 chars) y lanzamos con el mismo código: pasa y crea demo-003.
    fs.writeFileSync(fInstr, `${textoBase}\nDetalle extra añadido tras el repaso de Claude.\n`);
    const rOk = correr(...argsBase, '--repaso', codigo);
    assert.equal(rOk.status, 0, rOk.stderr);

    // Ambas copias de encargo.md tienen la sección de lecciones para Gemini (sin aciertos ni de Claude) y las dos reglas fijas.
    const encCopiaMotor = fs.readFileSync(path.join(dEncargos, 'demo-003', 'encargo.md'), 'utf8');
    const encCopiaTrabajo = fs.readFileSync(path.join(dTrabajo, 'demo-003', '.link', 'encargo.md'), 'utf8');
    assert.equal(encCopiaMotor, encCopiaTrabajo);
    assert.match(encCopiaMotor, /## Errores de encargos anteriores que no debes repetir\n- Al lanzar otro programa desde un servidor, pasarle solo las variables de entorno que necesita \(sesiones, claves\)\./);
    assert.ok(encCopiaMotor.indexOf('## Errores de encargos anteriores que no debes repetir') < encCopiaMotor.indexOf('## Reglas de Link'));
    assert.doesNotMatch(encCopiaMotor, /Acierto solo para Claude/);
    assert.doesNotMatch(encCopiaMotor, /Al pedir una carpeta o paquete nuevo/);
    assert.doesNotMatch(encCopiaMotor, /No encadenar la integración/);
    assert.ok(encCopiaMotor.includes(REGLA_SUBAGENTES));
    assert.ok(encCopiaMotor.includes(REGLA_PRIMER_PLANO));

    // 3. Simulamos un cambio en la copia de demo-003, revisamos y probamos corregir y aprobar.
    const fEnc3 = path.join(dEncargos, 'demo-003', 'encargo.json');
    const enc3 = JSON.parse(fs.readFileSync(fEnc3, 'utf8'));
    enc3.estado = 'por-revisar';
    fs.writeFileSync(fEnc3, JSON.stringify(enc3, null, 2));
    fs.writeFileSync(path.join(dTrabajo, 'demo-003', 'cambio.txt'), 'hola\n');

    const rRev = correr('revisar', '--encargo', 'demo-003');
    assert.equal(rRev.status, 0, rRev.stderr);

    const fCorr = path.join(base, 'corr.md');
    fs.writeFileSync(fCorr, '1. `cambio.txt:1`: ajustar contenido de prueba para que supere el mínimo de ochenta caracteres exigido por el motor.\n');
    const rCorr = correr('corregir', '--encargo', 'demo-003', '--instrucciones', fCorr, '--error-nuevo');
    assert.equal(rCorr.status, 0, rCorr.stderr);
    const corrMd = fs.readFileSync(path.join(dTrabajo, 'demo-003', '.link', 'correccion-1.md'), 'utf8');
    assert.ok(corrMd.includes(REGLA_SUBAGENTES));
    assert.ok(corrMd.includes(REGLA_PRIMER_PLANO));
    assert.doesNotMatch(corrMd, /## Errores de encargos anteriores que no debes repetir/);

    // 4. Al aprobar, imprime los errores anteriores al integrar.
    const enc3b = JSON.parse(fs.readFileSync(fEnc3, 'utf8'));
    enc3b.estado = 'por-revisar';
    fs.writeFileSync(fEnc3, JSON.stringify(enc3b, null, 2));
    assert.equal(correr('revisar', '--encargo', 'demo-003').status, 0);
    const rAprobar = correr('aprobar', '--encargo', 'demo-003', '--mensaje', 'Agrega cambio de prueba');
    assert.equal(rAprobar.status, 0, rAprobar.stderr);
    assert.match(rAprobar.stdout, /Tus errores anteriores al integrar:\n- \[error\] No encadenar la integración detrás de las pruebas/);
  });

  it('corregir clasifica errores repetidos o nuevos, registra leccionesRepetidas y los muestra en resumen, contexto y repaso', () => {
    const repo = path.join(base, 'repo-repetidas');
    fs.mkdirSync(repo, { recursive: true });
    const git = (...a) => {
      const r = spawnSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8', windowsHide: true });
      assert.equal(r.status, 0, r.stderr || r.stdout);
      return r;
    };
    git('init', '-q');
    fs.writeFileSync(path.join(repo, 'README.md'), '# Repetidas\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');

    const correr = (...a) => spawnSync(process.execPath, [LINK_MJS, ...a], { env: envHijo, encoding: 'utf8', windowsHide: true });
    assert.equal(correr('registrar', '--id', 'demo', '--ruta', repo).status, 0);
    assert.match(correr('ayuda').stdout, /--repite.*--error-nuevo/);

    const fInstr = path.join(base, 'instr-rep.md');
    fs.writeFileSync(fInstr, '# Encargo de prueba\n\nInstrucciones suficientemente largas para pasar la validación mínima de ochenta caracteres del motor.\n');
    const fCorr = path.join(base, 'corr-rep.md');
    fs.writeFileSync(fCorr, '1. `cambio.txt:1`: corregir el problema descrito con suficiente detalle para superar el mínimo de ochenta caracteres.\n');

    const dEncargos = path.join(home, 'proyectos', 'demo', 'encargos');
    const dTrabajo = path.join(home, 'trabajo');
    const fRegistro = path.join(home, 'registro.jsonl');

    const prepararRevisado = (id) => {
      const fEnc = path.join(dEncargos, id, 'encargo.json');
      const e = JSON.parse(fs.readFileSync(fEnc, 'utf8'));
      e.estado = 'por-revisar';
      fs.writeFileSync(fEnc, JSON.stringify(e, null, 2));
      fs.writeFileSync(path.join(dTrabajo, id, 'cambio.txt'), `cambio ${id} ${Date.now()}\n`);
      const rRev = correr('revisar', '--encargo', id);
      assert.equal(rRev.status, 0, rRev.stderr);
      return fEnc;
    };

    // 1. Sin lecciones vigentes: encargar guarda lecciones vacías y corregir no exige clasificar.
    assert.equal(correr('encargar', '--proyecto', 'demo', '--titulo', 'Sin lec', '--tipo', 'codigo', '--area', 'node', '--modelo', 'gemini-4-neon-medium', '--instrucciones', fInstr).status, 0);
    const fEnc1 = prepararRevisado('demo-001');
    const enc1Antes = JSON.parse(fs.readFileSync(fEnc1, 'utf8'));
    assert.deepEqual(enc1Antes.lecciones, { gemini: [], planear: [] });
    const rSinLec = correr('corregir', '--encargo', 'demo-001', '--instrucciones', fCorr);
    assert.equal(rSinLec.status, 0, rSinLec.stderr);
    const enc1Desp = JSON.parse(fs.readFileSync(fEnc1, 'utf8'));
    assert.equal(enc1Desp.correcciones, 1);
    assert.equal(enc1Desp.leccionesRepetidas, undefined);

    // 2. Agregamos lecciones vigentes (global de Gemini para codigo/node, global de Gemini para interfaz/web y global de Claude planear).
    const fLeccionesGlobal = path.join(home, 'lecciones.md');
    const contenidoLecciones = [
      '# Lecciones para todos los proyectos',
      '',
      '- [error] Pasar solo las variables de entorno necesarias al lanzar procesos. (2026-12-16, link-005, #codigo, #node)',
      '- [error] Comprobar contraste de botones en pantallas móviles. (2026-12-16, link-006, #interfaz, #web)',
      '- [error] Verificar rutas de archivos antes de escribir el encargo. (2026-12-18, claude:planear)',
      '',
    ].join('\n');
    fs.writeFileSync(fLeccionesGlobal, contenidoLecciones);

    // Resumen sin repetidas todavía.
    const rResVacio = correr('resumen');
    assert.equal(rResVacio.status, 0, rResVacio.stderr);
    assert.match(rResVacio.stdout, /Errores que se repitieron: ninguno registrado\./);

    // Obtenemos código de --repaso antes de cualquier repetición.
    const argsEnc2 = ['encargar', '--proyecto', 'demo', '--titulo', 'Con lec', '--tipo', 'codigo', '--area', 'node', '--modelo', 'gemini-4-neon-medium', '--instrucciones', fInstr];
    const rRepasoAntes = correr(...argsEnc2);
    assert.equal(rRepasoAntes.status, 1);
    const codAntes = /--repaso ([0-9a-f]{8})$/.exec(rRepasoAntes.stdout.trim())?.[1];
    assert.ok(codAntes);

    // Lanzamos demo-002 con --repaso: guarda lecciones entregadas (gemini + planear).
    assert.equal(correr(...argsEnc2, '--repaso', codAntes).status, 0);
    const fEnc2 = prepararRevisado('demo-002');
    const enc2Antes = JSON.parse(fs.readFileSync(fEnc2, 'utf8'));
    assert.deepEqual(enc2Antes.lecciones, {
      gemini: ['Pasar solo las variables de entorno necesarias al lanzar procesos.'],
      planear: ['Verificar rutas de archivos antes de escribir el encargo.'],
    });

    // Validaciones de corregir que deben fallar sin tocar nada.
    const enc2Crudo = fs.readFileSync(fEnc2, 'utf8');
    const regCrudo = fs.readFileSync(fRegistro, 'utf8');
    const fCorr1 = path.join(dEncargos, 'demo-002', 'correccion-1.md');

    const rSinClasif = correr('corregir', '--encargo', 'demo-002', '--instrucciones', fCorr);
    assert.equal(rSinClasif.status, 1);
    assert.match(rSinClasif.stderr, /--repite/);
    assert.match(rSinClasif.stderr, /--error-nuevo/);
    assert.match(rSinClasif.stderr, /Pasar solo las variables de entorno/);
    assert.match(rSinClasif.stderr, /Verificar rutas de archivos/);
    assert.equal(fs.readFileSync(fEnc2, 'utf8'), enc2Crudo);
    assert.equal(fs.readFileSync(fRegistro, 'utf8'), regCrudo);
    assert.equal(fs.existsSync(fCorr1), false);

    // Ambas opciones juntas fallan.
    const rAmbas = correr('corregir', '--encargo', 'demo-002', '--instrucciones', fCorr, '--repite', 'variables de entorno', '--error-nuevo');
    assert.equal(rAmbas.status, 1);
    assert.equal(fs.readFileSync(fEnc2, 'utf8'), enc2Crudo);
    assert.equal(fs.existsSync(fCorr1), false);

    // Fragmento ambiguo e inexistente fallan sin tocar nada.
    const rAmbiguo = correr('corregir', '--encargo', 'demo-002', '--instrucciones', fCorr, '--repite', '[error]');
    assert.equal(rAmbiguo.status, 1);
    assert.equal(fs.readFileSync(fEnc2, 'utf8'), enc2Crudo);

    const rInexistente = correr('corregir', '--encargo', 'demo-002', '--instrucciones', fCorr, '--repite', 'texto que no existe');
    assert.equal(rInexistente.status, 1);
    assert.equal(fs.readFileSync(fEnc2, 'utf8'), enc2Crudo);

    // --por usuario rechaza --repite y --error-nuevo, y funciona sin clasificar.
    assert.equal(correr('corregir', '--encargo', 'demo-002', '--instrucciones', fCorr, '--por', 'usuario', '--error-nuevo').status, 1);
    assert.equal(correr('corregir', '--encargo', 'demo-002', '--instrucciones', fCorr, '--por', 'usuario', '--repite', 'variables de entorno').status, 1);
    assert.equal(correr('corregir', '--encargo', 'demo-002', '--instrucciones', fCorr, '--por', 'usuario').status, 0);

    // --error-nuevo corrige sin registrar leccionesRepetidas.
    prepararRevisado('demo-002');
    assert.equal(correr('corregir', '--encargo', 'demo-002', '--instrucciones', fCorr, '--error-nuevo').status, 0);
    assert.equal(JSON.parse(fs.readFileSync(fEnc2, 'utf8')).leccionesRepetidas, undefined);

    // --repite con una entregada (true) y otra no entregada (false) en la misma corrección.
    prepararRevisado('demo-002');
    const rRepite = correr(
      'corregir', '--encargo', 'demo-002', '--instrucciones', fCorr,
      '--por', 'claude',
      '--repite', 'variables de entorno',
      '--repite', 'contraste de botones',
      '--repite', 'Verificar rutas de archivos',
    );
    assert.equal(rRepite.status, 0, rRepite.stderr);
    assert.match(rRepite.stdout, /Se repitió aunque la lección se entregó: reescríbela más clara o conviértela en una prueba o regla fija\./);
    assert.match(rRepite.stdout, /Se repitió y la lección no se había entregado: revisa sus etiquetas \(--para\) o si le sobra --mia\./);

    const enc2Final = JSON.parse(fs.readFileSync(fEnc2, 'utf8'));
    assert.deepEqual(enc2Final.leccionesRepetidas, [
      { correccion: 3, texto: 'Pasar solo las variables de entorno necesarias al lanzar procesos.', entregada: true },
      { correccion: 3, texto: 'Comprobar contraste de botones en pantallas móviles.', entregada: false },
      { correccion: 3, texto: 'Verificar rutas de archivos antes de escribir el encargo.', entregada: true },
    ]);

    const eventos = fs.readFileSync(fRegistro, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const evRep = eventos.filter((e) => e.evento === 'leccion-repetida');
    assert.equal(evRep.length, 3);
    assert.deepEqual(evRep.map((e) => [e.encargo, e.correccion, e.por, e.entregada]), [
      ['demo-002', 3, 'claude', true],
      ['demo-002', 3, 'claude', false],
      ['demo-002', 3, 'claude', true],
    ]);

    // Encargo anterior sin campo lecciones -> entregada: null.
    const enc1SinCampo = JSON.parse(fs.readFileSync(fEnc1, 'utf8'));
    delete enc1SinCampo.lecciones;
    fs.writeFileSync(fEnc1, JSON.stringify(enc1SinCampo, null, 2));
    prepararRevisado('demo-001');
    const rNull = correr('corregir', '--encargo', 'demo-001', '--instrucciones', fCorr, '--repite', 'variables de entorno');
    assert.equal(rNull.status, 0, rNull.stderr);
    assert.doesNotMatch(rNull.stdout, /Se repitió aunque/);
    assert.doesNotMatch(rNull.stdout, /Se repitió y la lección no se había entregado/);
    assert.deepEqual(JSON.parse(fs.readFileSync(fEnc1, 'utf8')).leccionesRepetidas, [
      { correccion: 2, texto: 'Pasar solo las variables de entorno necesarias al lanzar procesos.', entregada: null },
    ]);

    // resumen (texto y --json) muestran las repetidas.
    const rRes = correr('resumen', '--proyecto', 'demo');
    assert.equal(rRes.status, 0, rRes.stderr);
    assert.match(rRes.stdout, /Errores que se repitieron:/);
    assert.match(rRes.stdout, /2 veces.*entregada en 1.*demo-001.*demo-002.*Pasar solo las variables de entorno/);
    assert.match(rRes.stdout, /1 vez.*entregada en 0.*demo-002.*Comprobar contraste de botones/);

    const rResJson = correr('resumen', '--proyecto', 'demo', '--json');
    assert.equal(rResJson.status, 0, rResJson.stderr);
    const jsonRes = JSON.parse(rResJson.stdout);
    assert.ok(Array.isArray(jsonRes.consumo));
    assert.ok(Array.isArray(jsonRes.encargos));
    assert.ok(Array.isArray(jsonRes.modelos));
    assert.equal(jsonRes.repetidas[0].texto, 'Pasar solo las variables de entorno necesarias al lanzar procesos.');
    assert.equal(jsonRes.repetidas[0].veces, 2);
    assert.equal(jsonRes.repetidas[0].entregadas, 1);

    // contexto con --tipo muestra [repetida N veces] / [repetida 1 vez] y lecciones.md NO cambia.
    const rCtx = correr('contexto', '--proyecto', 'demo', '--tipo', 'codigo', '--area', 'node');
    assert.equal(rCtx.status, 0, rCtx.stderr);
    assert.match(rCtx.stdout, /Pasar solo las variables de entorno[^\n]*\[repetida 2 veces\]/);
    assert.match(rCtx.stdout, /Verificar rutas de archivos[^\n]*\[repetida 1 vez\]/);
    assert.equal(fs.readFileSync(fLeccionesGlobal, 'utf8'), contenidoLecciones);

    // Repaso de encargar muestra [repetida 1 vez] pero mantiene exactamente el mismo código de --repaso.
    const rRepasoDesp = correr(...argsEnc2);
    assert.equal(rRepasoDesp.status, 1);
    assert.match(rRepasoDesp.stdout, /Verificar rutas de archivos[^\n]*\[repetida 1 vez\]/);
    const codDesp = /--repaso ([0-9a-f]{8})$/.exec(rRepasoDesp.stdout.trim())?.[1];
    assert.equal(codDesp, codAntes);
  });
});
