import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { prepararVentanita, entornoVentanita, rutaCsc } from '../panel/ventanita.mjs';

const hayCsc = process.platform === 'win32' && fs.existsSync(rutaCsc());

function leerDimensionesPng(rutaPng) {
  const png = fs.readFileSync(rutaPng);
  assert.ok(png.length > 100, 'PNG demasiado pequeño');
  assert.deepEqual(png.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  return {
    ancho: png.readUInt32BE(16),
    alto: png.readUInt32BE(20),
    bytes: png.length,
  };
}

function capturar(prep, dir, nombre, datos) {
  const fDatos = path.join(dir, `${nombre}.json`);
  const fPng = path.join(dir, `${nombre}.png`);
  fs.writeFileSync(fDatos, JSON.stringify(datos), 'utf8');
  const r = spawnSync(prep.exe, ['--captura', fPng, fDatos, '--recursos', prep.recursos], {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 15_000,
    env: entornoVentanita(),
  });
  assert.equal(r.status, 0, r.stderr || r.stdout || `falló --captura (${nombre})`);
  assert.ok(fs.existsSync(fPng), `No se generó ${nombre}.png`);
  return leerDimensionesPng(fPng);
}

test('ventanita --captura con permiso, permiso largo, pregunta, varias, mensaje y sugerida produce PNGs de 260 de ancho', { skip: !hayCsc }, (t) => {
  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-botones-cap-'));
  t.after(() => {
    fs.rmSync(tmpCasa, { recursive: true, force: true });
  });

  const prep = prepararVentanita({ casa: tmpCasa });
  assert.equal(prep.ok, true, prep.motivo || 'prepararVentanita falló');

  // 1. Base (servidor viejo sin peticion ni mensaje)
  const base = capturar(prep, tmpCasa, 'base', {
    animacion: 'reposo',
    titulo: 'Todo bien por aquí',
    detalle: 'Sin tareas pendientes.',
    meta: 'Link',
    atencion: false,
  });
  assert.equal(base.ancho, 260);

  // 2. Permiso corto con puedeAprobar: true
  const permiso = capturar(prep, tmpCasa, 'permiso', {
    animacion: 'esperando',
    titulo: 'Claude pide permiso',
    detalle: 'Quiere ejecutar un comando en la terminal.',
    meta: 'Link · Bash',
    atencion: true,
    peticion: {
      id: 'perm-1',
      tipo: 'permiso',
      cuerpo: 'mkdir -p dist/assets',
      puedeAprobar: true,
      preguntas: [],
    },
    mensaje: null,
  });
  assert.equal(permiso.ancho, 260);
  assert.ok(permiso.alto > base.alto, `El permiso debería crecer en alto (${permiso.alto} <= ${base.alto})`);

  // 3. Permiso largo (cuerpo de muchas líneas que excede el alto máximo de 160)
  const lineasLargas = Array.from({ length: 30 }, (_, i) => `linea_${i + 1}: git diff --stat archivo_muy_largo_${i + 1}.mjs`).join('\n');
  const permisoLargo = capturar(prep, tmpCasa, 'permiso-largo', {
    animacion: 'esperando',
    titulo: 'Claude pide permiso',
    detalle: 'Revisa el comando completo antes de aprobar.',
    meta: 'Link · Bash',
    atencion: true,
    peticion: {
      id: 'perm-2',
      tipo: 'permiso',
      cuerpo: lineasLargas,
      puedeAprobar: true,
      preguntas: [],
    },
    mensaje: null,
  });
  assert.equal(permisoLargo.ancho, 260);
  assert.ok(permisoLargo.alto > permiso.alto, `El permiso largo debería ser más alto que el corto (${permisoLargo.alto} <= ${permiso.alto})`);
  assert.ok(permisoLargo.alto < permiso.alto + 220, `El recuadro del cuerpo debe respetar el alto máximo de 160 (${permisoLargo.alto})`);

  // 4. Permiso sin puedeAprobar ("Abrir la terminal")
  const permisoSoloTerminal = capturar(prep, tmpCasa, 'permiso-terminal', {
    animacion: 'esperando',
    titulo: 'Requiere la terminal',
    detalle: 'Este permiso solo se puede confirmar en la terminal.',
    meta: 'Link',
    atencion: true,
    peticion: {
      id: 'perm-3',
      tipo: 'permiso',
      cuerpo: 'rm -rf tmp-build',
      puedeAprobar: false,
      preguntas: [],
    },
    mensaje: null,
  });
  assert.equal(permisoSoloTerminal.ancho, 260);

  // 5. Pregunta con 4 opciones (y múltiples preguntas para ver "1 de 3" en meta)
  const pregunta4 = capturar(prep, tmpCasa, 'pregunta-4', {
    animacion: 'esperando',
    titulo: 'Claude tiene una pregunta',
    detalle: 'Necesita tu decisión para continuar.',
    meta: 'Link',
    atencion: true,
    peticion: {
      id: 'preg-1',
      tipo: 'pregunta',
      cuerpo: '',
      puedeAprobar: true,
      preguntas: [
        {
          pregunta: '¿Qué enfoque prefieres para el diseño?',
          varias: false,
          opciones: [
            { etiqueta: 'Minimalista', descripcion: 'Menos elementos visuales y más espacio.' },
            { etiqueta: 'Compacto', descripcion: 'Muestra más datos sin hacer scroll.' },
            { etiqueta: 'Clásico', descripcion: 'Mantiene la distribución actual del panel.' },
            { etiqueta: 'Experimental', descripcion: 'Prueba el diseño nuevo con accesos rápidos.' },
          ],
        },
        {
          pregunta: '¿Aplicar también en móvil?',
          varias: false,
          opciones: [
            { etiqueta: 'Sí', descripcion: 'Adaptar vistas pequeñas.' },
            { etiqueta: 'No', descripcion: 'Solo escritorio.' },
          ],
        },
        {
          pregunta: '¿Incluir pruebas visuales?',
          varias: false,
          opciones: [
            { etiqueta: 'Sí', descripcion: '' },
            { etiqueta: 'No', descripcion: '' },
          ],
        },
      ],
    },
    mensaje: null,
  });
  assert.equal(pregunta4.ancho, 260);
  assert.ok(pregunta4.alto > permiso.alto, `La pregunta con 4 opciones debería crecer en alto (${pregunta4.alto})`);

  // 6. Pregunta con varias: true (muestra botón "Listo")
  const preguntaVarias = capturar(prep, tmpCasa, 'pregunta-varias', {
    animacion: 'esperando',
    titulo: 'Elige una o varias',
    detalle: '',
    meta: 'Link',
    atencion: true,
    peticion: {
      id: 'preg-2',
      tipo: 'pregunta',
      cuerpo: '',
      puedeAprobar: true,
      preguntas: [
        {
          pregunta: '¿Qué módulos quieres actualizar?',
          varias: true,
          opciones: [
            { etiqueta: 'Panel', descripcion: 'Servidor HTTP y vistas.' },
            { etiqueta: 'Ventanita', descripcion: 'Aplicación nativa en WPF.' },
            { etiqueta: 'Pruebas', descripcion: 'Suite automática en Node.' },
          ],
        },
      ],
    },
    mensaje: null,
  });
  assert.equal(preguntaVarias.ancho, 260);
  assert.ok(preguntaVarias.alto > base.alto);

  // 7. Mensaje sin sugerida
  const mensaje = capturar(prep, tmpCasa, 'mensaje', {
    animacion: 'reposo',
    titulo: 'Todo bien por aquí',
    detalle: 'Puedes escribirle directo a Claude.',
    meta: 'Link',
    atencion: false,
    peticion: null,
    mensaje: {
      destinos: [
        { id: 'ses-1', nombre: 'Link · Sesión principal con un nombre bastante largo para probar recorte' },
        { id: 'ses-2', nombre: 'Otro proyecto' },
      ],
      sugerida: null,
    },
  });
  assert.equal(mensaje.ancho, 260);
  assert.ok(mensaje.alto > base.alto);

  // 8. Mensaje con sugerida (botón naranja arriba del campo)
  const mensajeSugerida = capturar(prep, tmpCasa, 'mensaje-sugerida', {
    animacion: 'esperando',
    titulo: 'Ya quedó, ¿lo integro?',
    detalle: 'Pasaron todas las pruebas de link-015.',
    meta: 'Link · link-015',
    atencion: true,
    peticion: null,
    mensaje: {
      destinos: [
        { id: 'ses-1', nombre: 'Link' },
      ],
      sugerida: {
        sesion: 'ses-1',
        boton: 'Sí, intégralo',
        texto: 'Sí, integra el job link-015.',
      },
    },
  });
  assert.equal(mensajeSugerida.ancho, 260);
  assert.ok(mensajeSugerida.alto > mensaje.alto, `Con sugerida debe ser más alto que sin sugerida (${mensajeSugerida.alto} <= ${mensaje.alto})`);
});

test('ventanita --revisar-consola distingue campo vacío, sugerencia en gris, borrador, diálogos y pantalla vacía', { skip: !hayCsc }, (t) => {
  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-consola-'));
  t.after(() => {
    fs.rmSync(tmpCasa, { recursive: true, force: true });
  });

  const prep = prepararVentanita({ casa: tmpCasa });
  assert.equal(prep.ok, true, prep.motivo || 'prepararVentanita falló');

  const entrada = path.join(tmpCasa, 'filas.json');
  const salida = path.join(tmpCasa, 'resultado.json');

  const revisar = (datos) => {
    fs.writeFileSync(entrada, JSON.stringify(datos), 'utf8');
    const r = spawnSync(prep.exe, ['--revisar-consola', entrada, '--salida', salida], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15_000,
      env: entornoVentanita(),
    });
    assert.equal(r.status, 0, r.stderr || r.stdout || 'falló --revisar-consola');
    return JSON.parse(fs.readFileSync(salida, 'utf8'));
  };

  // Campo vacío: fila arriba ─, fila cursor ❯ en col 0, cursor en col 2
  assert.deepEqual(revisar({
    filas: [
      '────────────────────────────────────',
      '❯                                   ',
      '────────────────────────────────────',
    ],
    cursorFila: 1,
    cursorColumna: 2,
  }), { ok: true });

  // Sugerencia en gris: hay texto fantasma en la línea, pero cursor sigue en col 2
  assert.deepEqual(revisar({
    filas: [
      '────────────────────────────────────',
      '❯ Try "refactor panel/ventanita.mjs"',
      '────────────────────────────────────',
    ],
    cursorFila: 1,
    cursorColumna: 2,
  }), { ok: true });

  // Borrador: usuario escribió algo y el cursor ya no está en col 2
  assert.deepEqual(revisar({
    filas: [
      '────────────────────────────────────',
      '❯ revisa este cambio                ',
      '────────────────────────────────────',
    ],
    cursorFila: 1,
    cursorColumna: 20,
  }), { ok: false, motivo: 'borrador' });

  // Diálogo de permiso: tiene espacio antes de ❯ (columna 1, no columna 0)
  assert.deepEqual(revisar({
    filas: [
      '────────────────────────────────────',
      ' Do you want to run mkdir x?        ',
      ' ❯ 1. Yes                           ',
      '   2. No                            ',
    ],
    cursorFila: 2,
    cursorColumna: 2,
  }), { ok: false, motivo: 'ocupada' });

  // Pregunta con opciones: espacio antes de ❯ o sin ─ arriba
  assert.deepEqual(revisar({
    filas: [
      ' ¿Qué color prefieres?              ',
      ' ❯ Rojo                             ',
      '   Azul                             ',
    ],
    cursorFila: 1,
    cursorColumna: 2,
  }), { ok: false, motivo: 'ocupada' });

  // Pantalla vacía
  assert.deepEqual(revisar({
    filas: [],
    cursorFila: 0,
    cursorColumna: 0,
  }), { ok: false, motivo: 'ocupada' });

  assert.deepEqual(revisar({
    filas: ['   ', '   ', '   '],
    cursorFila: 1,
    cursorColumna: 2,
  }), { ok: false, motivo: 'ocupada' });

  // Segunda comprobación (antes de mandar Enter): texto en varias líneas válido
  assert.deepEqual(revisar({
    fase: 'despues',
    filas: [
      '────────────────────────────────────',
      '❯ primera línea del mensaje         ',
      '  segunda línea del mensaje         ',
      '────────────────────────────────────',
    ],
    cursorFila: 2,
    cursorColumna: 27,
  }), { ok: true });

  // Segunda comprobación: apareció un diálogo mientras se escribía
  assert.deepEqual(revisar({
    fase: 'despues',
    filas: [
      '────────────────────────────────────',
      ' ❯ 1. Yes                           ',
      '   2. No                            ',
    ],
    cursorFila: 1,
    cursorColumna: 3,
  }), { ok: false, motivo: 'ocupada' });

  // Segunda comprobación: cursor después de la fila inferior de ─
  assert.deepEqual(revisar({
    fase: 'despues',
    filas: [
      '────────────────────────────────────',
      '❯ hola                              ',
      '────────────────────────────────────',
      '  estado abajo                      ',
    ],
    cursorFila: 3,
    cursorColumna: 4,
  }), { ok: false, motivo: 'ocupada' });
});

test('ventanita --escribir con un pid que no es de Claude devuelve otro-proceso y no escribe nada', { skip: !hayCsc }, (t) => {
  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-escribir-'));
  t.after(() => {
    fs.rmSync(tmpCasa, { recursive: true, force: true });
  });

  const prep = prepararVentanita({ casa: tmpCasa });
  assert.equal(prep.ok, true, prep.motivo || 'prepararVentanita falló');

  const salida = path.join(tmpCasa, 'escribir.json');
  // process.pid es el proceso de Node que ejecuta las pruebas (no se llama claude).
  const r = spawnSync(prep.exe, ['--escribir', String(process.pid), '--salida', salida], {
    input: 'hola desde la prueba',
    windowsHide: true,
    encoding: 'utf8',
    timeout: 15_000,
    env: entornoVentanita(),
  });
  assert.equal(r.status, 0, r.stderr || r.stdout || 'falló --escribir');
  assert.ok(fs.existsSync(salida), 'No se creó el archivo de salida');
  assert.deepEqual(JSON.parse(fs.readFileSync(salida, 'utf8')), {
    ok: false,
    motivo: 'otro-proceso',
  });
});

test('ventanita --captura --luego --salida: segundo permiso corto queda activo y corto->largo exige bajar', { skip: !hayCsc }, (t) => {
  const tmpCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'link-ventanita-luego-'));
  t.after(() => {
    fs.rmSync(tmpCasa, { recursive: true, force: true });
  });

  const prep = prepararVentanita({ casa: tmpCasa });
  assert.equal(prep.ok, true, prep.motivo || 'prepararVentanita falló');

  const hacerPermiso = (id, cuerpo) => ({
    animacion: 'esperando',
    titulo: 'Claude pide permiso',
    detalle: 'Quiere ejecutar un comando.',
    meta: 'Link · Bash',
    atencion: true,
    peticion: {
      id,
      tipo: 'permiso',
      cuerpo,
      puedeAprobar: true,
      preguntas: [],
    },
    mensaje: null,
  });

  const capturarLuego = (nombre, primero, segundo) => {
    const f1 = path.join(tmpCasa, `${nombre}-1.json`);
    const f2 = path.join(tmpCasa, `${nombre}-2.json`);
    const fPng = path.join(tmpCasa, `${nombre}.png`);
    const fSal = path.join(tmpCasa, `${nombre}-salida.json`);
    fs.writeFileSync(f1, JSON.stringify(primero), 'utf8');
    fs.writeFileSync(f2, JSON.stringify(segundo), 'utf8');
    const r = spawnSync(prep.exe, [
      '--captura', fPng, f1,
      '--luego', f2,
      '--salida', fSal,
      '--recursos', prep.recursos,
    ], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 15_000,
      env: entornoVentanita(),
    });
    assert.equal(r.status, 0, r.stderr || r.stdout || `falló --captura --luego (${nombre})`);
    const dim = leerDimensionesPng(fPng);
    const estado = JSON.parse(fs.readFileSync(fSal, 'utf8'));
    return { dim, estado };
  };

  // Permiso corto y luego otro corto con distinto id y el mismo alto -> "Sí, esta vez" queda activo
  const cortoACorto = capturarLuego(
    'corto-corto',
    hacerPermiso('perm-a', 'mkdir carpeta-uno'),
    hacerPermiso('perm-b', 'mkdir carpeta-dos'),
  );
  assert.equal(cortoACorto.dim.ancho, 260);
  assert.deepEqual(cortoACorto.estado, {
    botonSi: 'Sí, esta vez',
    siActivo: true,
  });

  // Permiso corto y luego permiso largo con distinto id -> queda en "Baja para leerlo todo" e inactivo
  const cuerpoLargo = Array.from({ length: 28 }, (_, i) => `linea_${i + 1}: echo comando_largo_de_prueba_${i + 1}`).join('\n');
  const cortoALargo = capturarLuego(
    'corto-largo',
    hacerPermiso('perm-c', 'mkdir carpeta-tres'),
    hacerPermiso('perm-d', cuerpoLargo),
  );
  assert.equal(cortoALargo.dim.ancho, 260);
  assert.deepEqual(cortoALargo.estado, {
    botonSi: 'Baja para leerlo todo',
    siActivo: false,
  });
});
