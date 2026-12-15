import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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
});
