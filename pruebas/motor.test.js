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
    assert.match(codigo.stdout, /\| codigo \| gemini-4-neon-high \| todavía no \|/);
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
});
