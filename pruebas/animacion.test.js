import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { elegirAnimacion, miradaHacia, crearAsomado } from '../panel/web/animacion.js';
import { ANCHO, ALTO, ESTADOS, cuadro } from '../panel/web/personaje.js';
import { ANCHO_ASOMADO, ALTO_ASOMADO, ESTADOS_ASOMADO, cuadroAsomado } from '../panel/web/asomado.js';

describe('elegirAnimacion', () => {
  it('caso 1: sin conexión devuelve mareado con su propio mensaje para el globo', () => {
    const estado = {
      mensaje: {
        mensaje: 'Gemini está programando «X».',
        animacion: 'trabajando',
        etiqueta: 'Gemini está trabajando',
      },
    };
    assert.deepEqual(
      elegirAnimacion(estado, { conectado: false }),
      {
        id: 'mareado',
        texto: 'Perdí la conexión',
        mensaje: 'Perdí la conexión con el panel. Sigo intentando; si no regreso, ábreme otra vez con el ícono de Link.',
      },
    );
  });

  it('caso 2: sin estado devuelve reposo conectando y mensaje null', () => {
    assert.deepEqual(
      elegirAnimacion(null, { conectado: true }),
      { id: 'reposo', texto: 'Conectando…', mensaje: null },
    );
    assert.deepEqual(
      elegirAnimacion(undefined),
      { id: 'reposo', texto: 'Conectando…', mensaje: null },
    );
  });

  it('caso 3: en reposo, dormido o sin mensaje, un límite >= 90 devuelve cansado con el límite más usado', () => {
    const limites5h = [
      { proveedor: 'Gemini', nombre: '5 horas', usado: 90 },
      { proveedor: 'Claude', nombre: '5 horas', usado: 92 },
    ];
    assert.deepEqual(
      elegirAnimacion(
        { mensaje: { mensaje: 'Todo tranquilo.', animacion: 'reposo', etiqueta: 'Todo bien por aquí' } },
        { limites: limites5h },
      ),
      {
        id: 'cansado',
        texto: 'Ya nos queda poco límite',
        mensaje: 'Vamos con calma: Claude ya usó 92% de su límite de 5 horas.',
      },
    );

    const limitesSemana = [
      { proveedor: 'Claude', nombre: '5 horas', usado: 91 },
      { proveedor: 'Gemini', nombre: 'Semana', usado: 96 },
    ];
    assert.deepEqual(
      elegirAnimacion(
        { mensaje: { mensaje: 'Ando descansando. Lo último que hicimos: Listo.', animacion: 'dormido', etiqueta: 'Aquí ando si me necesitas' } },
        { limites: limitesSemana },
      ),
      {
        id: 'cansado',
        texto: 'Ya nos queda poco límite',
        mensaje: 'Vamos con calma: Gemini ya usó 96% de su límite semanal.',
      },
    );

    // También aplica cuando estado.mensaje es null.
    assert.deepEqual(
      elegirAnimacion({ mensaje: null }, { limites: limites5h }),
      {
        id: 'cansado',
        texto: 'Ya nos queda poco límite',
        mensaje: 'Vamos con calma: Claude ya usó 92% de su límite de 5 horas.',
      },
    );
  });

  it('un límite alto (>= 90) no tapa trabajando, esperando ni otras animaciones activas', () => {
    const limitesAltos = [{ proveedor: 'Claude', nombre: '5 horas', usado: 98 }];

    const trabajando = {
      mensaje: {
        mensaje: 'Gemini está programando «Panel» en Link.',
        animacion: 'trabajando',
        etiqueta: 'Gemini está trabajando',
      },
    };
    assert.deepEqual(
      elegirAnimacion(trabajando, { limites: limitesAltos }),
      {
        id: 'trabajando',
        texto: 'Gemini está trabajando',
        mensaje: 'Gemini está programando «Panel» en Link.',
      },
    );

    const esperando = {
      mensaje: {
        mensaje: 'Terminé de revisar «Panel» y quedó aprobado. Solo falta tu sí.',
        animacion: 'esperando',
        etiqueta: 'Hace falta tu sí',
      },
    };
    assert.deepEqual(
      elegirAnimacion(esperando, { limites: limitesAltos }),
      {
        id: 'esperando',
        texto: 'Hace falta tu sí',
        mensaje: 'Terminé de revisar «Panel» y quedó aprobado. Solo falta tu sí.',
      },
    );

    const festejando = {
      mensaje: {
        mensaje: 'Listo: «Panel» ya está en Link.',
        animacion: 'festejando',
        etiqueta: '¡Job integrado!',
      },
    };
    assert.equal(elegirAnimacion(festejando, { limites: limitesAltos }).id, 'festejando');

    const afinando = {
      mensaje: {
        mensaje: 'Le encontré detalles y Gemini los está arreglando.',
        animacion: 'afinando',
      },
    };
    assert.deepEqual(
      elegirAnimacion(afinando, { limites: limitesAltos }),
      {
        id: 'afinando',
        texto: 'Afinando detalles',
        mensaje: 'Le encontré detalles y Gemini los está arreglando.',
      },
    );

    const pensando = {
      mensaje: {
        mensaje: 'Seguimos revisando la arquitectura.',
        animacion: 'pensando',
      },
    };
    assert.deepEqual(
      elegirAnimacion(pensando, { limites: limitesAltos }),
      {
        id: 'pensando',
        texto: 'Claude está analizando',
        mensaje: 'Seguimos revisando la arquitectura.',
      },
    );
  });

  it('caso 4: usa la animación, etiqueta y mensaje que envía el servidor sin recorrer encargos', () => {
    // Aunque en encargos haya un aprobado viejo, manda únicamente estado.mensaje.
    const estado = {
      mensaje: {
        mensaje: 'Listo: «X» ya está en Link. Gemini lo hizo bien a la primera.',
        animacion: 'reposo',
        etiqueta: 'Todo en orden',
      },
      encargos: [
        { id: 'otro-001', estado: 'aprobado', espera: 'integrar', vivo: false },
      ],
    };
    assert.deepEqual(
      elegirAnimacion(estado, { limites: [{ proveedor: 'Claude', nombre: '5 horas', usado: 40 }] }),
      {
        id: 'reposo',
        texto: 'Todo en orden',
        mensaje: 'Listo: «X» ya está en Link. Gemini lo hizo bien a la primera.',
      },
    );
  });

  it('caso 5: sin animación válida cae a reposo conservando el texto si existe', () => {
    assert.deepEqual(
      elegirAnimacion({ mensaje: { mensaje: 'Nota suelta.', animacion: 'entrada' } }),
      { id: 'reposo', texto: 'Todo bien por aquí', mensaje: 'Nota suelta.' },
    );
    assert.deepEqual(
      elegirAnimacion({ mensaje: { mensaje: 'Otra nota.', animacion: 'desconocida' } }),
      { id: 'reposo', texto: 'Todo bien por aquí', mensaje: 'Otra nota.' },
    );
    assert.deepEqual(
      elegirAnimacion({ mensaje: null }),
      { id: 'reposo', texto: 'Todo bien por aquí', mensaje: null },
    );
  });

  it('tolera datos ausentes, tipos inválidos y listas que no sean arreglos', () => {
    assert.deepEqual(
      elegirAnimacion({ mensaje: 'no-es-objeto' }, { limites: 'no-es-arreglo' }),
      { id: 'reposo', texto: 'Todo bien por aquí', mensaje: null },
    );
    assert.deepEqual(
      elegirAnimacion(
        { mensaje: { animacion: 'revisando', etiqueta: '', mensaje: '   ' } },
        { limites: [null, { usado: NaN }, { usado: '99' }] },
      ),
      { id: 'revisando', texto: 'Le estoy echando un ojo', mensaje: null },
    );
  });
});

describe('crearVistaMando: sincronización de héroe, etiqueta y globo', async () => {
  const { crearVistaMando } = await import('../panel/web/mando.js');

  function buscarPorClase(nodo, clase) {
    if (!nodo || typeof nodo !== 'object') return null;
    const clases = String(nodo.className || '').split(/\s+/);
    if (clases.includes(clase)) return nodo;
    for (const h of nodo.children || []) {
      const hallado = buscarPorClase(h, clase);
      if (hallado) return hallado;
    }
    return null;
  }

  it('actualiza globo y etiqueta en desconexión y límite alto ocultando enfoque y firma', () => {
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
      const vista = crearVistaMando({
        abrirEncargo() {},
        abrirProyecto() {},
        abrirProyectoEnEncargos() {},
      });
      const estadoPersonaje = buscarPorClase(vista.elemento, 'personaje-estado');
      const globoMensaje = buscarPorClase(vista.elemento, 'inicio-mensaje');
      const enfoque = buscarPorClase(vista.elemento, 'chip-acento');
      const firma = buscarPorClase(vista.elemento, 'inicio-firma');

      const baseEstado = {
        ahora: '2026-12-16T18:00:00.000Z',
        mensaje: {
          mensaje: 'Seguimos con Link.',
          enfoque: 'Panel',
          fecha: '2026-12-16T17:50:00.000Z',
          automatico: false,
          animacion: 'reposo',
          etiqueta: 'Todo en orden',
        },
        bitacora: {
          claude: {
            visto: '2026-12-16T17:55:00.000Z',
            ventanas: [{ nombre: '5-hour limit', usado: 35, reinicia: '2026-12-16T22:00:00.000Z' }],
          },
        },
        encargos: [],
        proyectos: [],
      };

      // 1. Mensaje normal conectado: muestra enfoque y firma.
      vista.actualizar(baseEstado, { conectado: true });
      assert.equal(estadoPersonaje.textContent, 'Todo en orden');
      assert.equal(globoMensaje.textContent, 'Seguimos con Link.');
      assert.equal(enfoque.hidden, false);
      assert.equal(enfoque.textContent, 'Enfoque: Panel');
      assert.equal(firma.hidden, false);

      // 2. Se pierde la conexión conservando ultimoEstado: mensaje propio, enfoque y firma ocultos.
      vista.actualizar(baseEstado, { conectado: false });
      assert.equal(estadoPersonaje.textContent, 'Perdí la conexión');
      assert.match(globoMensaje.textContent, /Perdí la conexión con el panel/);
      assert.equal(enfoque.hidden, true);
      assert.equal(firma.hidden, true);

      // 3. Vuelve la conexión pero con límite >= 90 en reposo: mensaje propio de límite, enfoque y firma siguen ocultos.
      const conLimiteAlto = {
        ...baseEstado,
        bitacora: {
          claude: {
            visto: '2026-12-16T17:55:00.000Z',
            ventanas: [{ nombre: '5-hour limit', usado: 92, reinicia: '2026-12-16T22:00:00.000Z' }],
          },
        },
      };
      vista.actualizar(conLimiteAlto, { conectado: true });
      assert.equal(estadoPersonaje.textContent, 'Ya nos queda poco límite');
      assert.equal(globoMensaje.textContent, 'Vamos con calma: Claude ya usó 92% de su límite de 5 horas.');
      assert.equal(enfoque.hidden, true);
      assert.equal(firma.hidden, true);

      // 4. Vuelve al estado normal (< 90): reaparecen el mensaje de la bitácora, enfoque y firma.
      vista.actualizar(baseEstado, { conectado: true });
      assert.equal(estadoPersonaje.textContent, 'Todo en orden');
      assert.equal(globoMensaje.textContent, 'Seguimos con Link.');
      assert.equal(enfoque.hidden, false);
      assert.equal(firma.hidden, false);

      // 5. otrosEnMarcha: oculto con 0, singular con 1, plural con 2.
      const otrosEl = buscarPorClase(vista.elemento, 'inicio-otros-en-marcha');
      assert.ok(otrosEl);
      assert.equal(otrosEl.hidden, true);

      vista.actualizar({
        ...baseEstado,
        mensaje: { ...baseEstado.mensaje, animacion: 'trabajando', otrosEnMarcha: 1 },
      }, { conectado: true });
      assert.equal(otrosEl.hidden, false);
      assert.equal(otrosEl.textContent, 'y 1 job más en marcha');

      vista.actualizar({
        ...baseEstado,
        mensaje: { ...baseEstado.mensaje, animacion: 'trabajando', otrosEnMarcha: 2 },
      }, { conectado: true });
      assert.equal(otrosEl.hidden, false);
      assert.equal(otrosEl.textContent, 'y 2 jobs más en marcha');

      vista.actualizar(baseEstado, { conectado: true });
      assert.equal(otrosEl.hidden, true);
    } finally {
      globalThis.document = docPrevio;
    }
  });

  it('muestra tarjeta Jobs en marcha con 2 o más jobs vivos, permite elegir y vuelve a Último job con 1', () => {
    const docPrevio = globalThis.document;
    const fetchPrevio = globalThis.fetch;
    const crearNodo = (tag) => ({
      tag,
      className: '',
      textContent: '',
      hidden: false,
      open: false,
      style: {},
      dataset: {},
      attrs: {},
      children: [],
      listeners: {},
      get firstChild() { return this.children[0] || null; },
      get childElementCount() { return this.children.length; },
      setAttribute(k, v) { if (k === 'class') this.className = v; this.attrs[k] = v; },
      removeAttribute(k) { delete this.attrs[k]; },
      removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
      append(...items) { this.children.push(...items); },
      addEventListener(ev, fn) { this.listeners[ev] = fn; },
      removeEventListener() {},
      contains() { return false; },
      querySelector() { return null; },
    });
    globalThis.document = {
      hidden: false,
      activeElement: null,
      createElement: crearNodo,
      createElementNS: (_ns, tag) => crearNodo(tag),
      createTextNode: (t) => ({ tipo: 'texto', textContent: t }),
      addEventListener() {},
      removeEventListener() {},
    };
    globalThis.fetch = () => Promise.resolve({ ok: false });

    const buscarTodosPorClase = (nodo, clase, out = []) => {
      if (!nodo || typeof nodo !== 'object') return out;
      if (String(nodo.className || '').split(/\s+/).includes(clase)) out.push(nodo);
      for (const h of nodo.children || []) buscarTodosPorClase(h, clase, out);
      return out;
    };

    try {
      const vista = crearVistaMando({
        abrirEncargo() {},
        abrirProyecto() {},
        abrirProyectoEnEncargos() {},
      });
      const tarjetaAct = buscarPorClase(vista.elemento, 'tarjeta-actividad');
      const tituloTarjeta = buscarPorClase(tarjetaAct, 'tarjeta-titulo');
      const insignia = buscarPorClase(tarjetaAct, 'actividad-insignia');
      const listaVivos = buscarPorClase(tarjetaAct, 'actividad-vivos');
      const tituloEnc = buscarPorClase(tarjetaAct, 'actividad-encargo');

      const jobA = {
        id: 'link-021',
        proyecto: 'link',
        titulo: 'Animación pensando',
        estado: 'trabajando',
        vivo: true,
        correcciones: 0,
        segundos: 360,
        creado: '2026-12-17T17:10:00.000Z',
        avance: { n: 1, segundos: 360, clase: 'encargo', acciones: 4, archivos: [], uso: { output_tokens: 500 } },
      };
      const jobB = {
        id: 'web-004',
        proyecto: 'web',
        titulo: 'Ajuste de portada',
        estado: 'trabajando',
        vivo: true,
        correcciones: 1,
        segundos: 840,
        creado: '2026-12-17T17:00:00.000Z',
        avance: { n: 2, segundos: 200, clase: 'correccion-1', acciones: 2, archivos: [], uso: { output_tokens: 300 } },
      };
      const proyectos = [
        { id: 'link', nombre: 'Link' },
        { id: 'web', nombre: 'Mi Web' },
      ];

      // Con 1 vivo: igual que hoy (Último job, lista oculta).
      vista.actualizar({ ahora: '2026-12-17T17:20:00.000Z', proyectos, encargos: [jobA] }, { conectado: true });
      assert.equal(tituloTarjeta.textContent, 'Último job');
      assert.equal(listaVivos.hidden, true);
      assert.equal(vista.obtenerEncargoConsola(), 'link-021');

      // Con 2 vivos: Jobs en marcha, insignia "2 en vivo", dos filas, elige el más reciente primero.
      vista.actualizar({ ahora: '2026-12-17T17:20:00.000Z', proyectos, encargos: [jobB, jobA] }, { conectado: true });
      assert.equal(tituloTarjeta.textContent, 'Jobs en marcha');
      assert.equal(listaVivos.hidden, false);
      const filas = buscarTodosPorClase(listaVivos, 'vivo-fila');
      assert.equal(filas.length, 2);
      assert.equal(filas[0].dataset.vivoJobId, 'link-021');
      assert.equal(filas[0].attrs['aria-pressed'], 'true');
      assert.equal(filas[1].dataset.vivoJobId, 'web-004');
      assert.equal(filas[1].attrs['aria-pressed'], 'false');
      assert.equal(vista.obtenerEncargoConsola(), 'link-021');
      assert.equal(tituloEnc.textContent, 'Animación pensando · link-021');
      assert.match(JSON.stringify(insignia), /2 en vivo/);

      // Al tocar la segunda fila se selecciona web-004.
      filas[1].listeners.click();
      assert.equal(vista.obtenerEncargoConsola(), 'web-004');
      assert.equal(tituloEnc.textContent, 'Ajuste de portada · web-004');
      const filasTrasClick = buscarTodosPorClase(listaVivos, 'vivo-fila');
      assert.equal(filasTrasClick[0].attrs['aria-pressed'], 'false');
      assert.equal(filasTrasClick[1].attrs['aria-pressed'], 'true');

      // Si el job elegido deja de estar vivo pero quedan 2 vivos, elige el más reciente vivo.
      const jobC = { ...jobB, id: 'app-009', proyecto: 'web', titulo: 'Tercero', creado: '2026-12-17T17:05:00.000Z' };
      vista.actualizar({
        ahora: '2026-12-17T17:21:00.000Z',
        proyectos,
        encargos: [jobA, { ...jobB, vivo: false, estado: 'por-revisar' }, jobC],
      }, { conectado: true });
      assert.equal(vista.obtenerEncargoConsola(), 'link-021');

      // Al quedar solo 1 vivo vuelve a Último job y oculta la lista.
      vista.actualizar({
        ahora: '2026-12-17T17:22:00.000Z',
        proyectos,
        encargos: [jobA, { ...jobB, vivo: false, estado: 'por-revisar' }],
      }, { conectado: true });
      assert.equal(tituloTarjeta.textContent, 'Último job');
      assert.equal(listaVivos.hidden, true);
    } finally {
      globalThis.document = docPrevio;
      globalThis.fetch = fetchPrevio;
    }
  });
});

describe('miradaHacia', () => {
  const rect = { left: 100, top: 200, width: 184, height: 80 };
  const cx = rect.left + rect.width * 0.49;
  const cy = rect.top + rect.height * 0.6;

  it('devuelve [0, 0] aprox. en el centro de los ojos', () => {
    const [x, y] = miradaHacia(rect, { x: cx, y: cy });
    assert.ok(Math.abs(x) < 1e-9);
    assert.ok(Math.abs(y) < 1e-9);
  });

  it('limita el largo a 2.6 cuando el cursor está lejos y respeta direcciones', () => {
    const der = miradaHacia(rect, { x: cx + 300, y: cy });
    assert.ok(Math.abs(der[0] - 2.6) < 1e-9);
    assert.ok(Math.abs(der[1]) < 1e-9);

    const izq = miradaHacia(rect, { x: cx - 300, y: cy });
    assert.ok(Math.abs(izq[0] + 2.6) < 1e-9);
    assert.ok(Math.abs(izq[1]) < 1e-9);

    const abajo = miradaHacia(rect, { x: cx, y: cy + 300 });
    assert.ok(Math.abs(abajo[0]) < 1e-9);
    assert.ok(Math.abs(abajo[1] - 2.6) < 1e-9);

    const arriba = miradaHacia(rect, { x: cx, y: cy - 300 });
    assert.ok(Math.abs(arriba[0]) < 1e-9);
    assert.ok(Math.abs(arriba[1] + 2.6) < 1e-9);

    const diag = miradaHacia(rect, { x: cx + 200, y: cy - 200 });
    assert.ok(diag[0] > 0 && diag[1] < 0);
    assert.ok(Math.abs(Math.hypot(diag[0], diag[1]) - 2.6) < 1e-9);
  });
});

describe('asomado: cobertura de estados y cuadros', () => {
  it('todos los ids de ESTADOS existen en ESTADOS_ASOMADO y cada cuadro mide 92x40 con valores 0-4', () => {
    assert.equal(ANCHO_ASOMADO, 92);
    assert.equal(ALTO_ASOMADO, 40);
    for (const id of Object.keys(ESTADOS)) {
      assert.ok(Object.hasOwn(ESTADOS_ASOMADO, id), `Falta estado ${id} en ESTADOS_ASOMADO`);
      const buf = cuadroAsomado(id, 0);
      assert.equal(buf.length, 92 * 40);
      for (let i = 0; i < buf.length; i++) {
        assert.ok(buf[i] >= 0 && buf[i] <= 4, `Valor fuera de rango en ${id}[${i}]: ${buf[i]}`);
      }
    }
  });

  it('pensando existe en ESTADOS y ESTADOS_ASOMADO y dibuja todos sus cuadros sin error', () => {
    assert.ok(Object.hasOwn(ESTADOS, 'pensando'), 'Falta pensando en ESTADOS');
    assert.ok(Object.hasOwn(ESTADOS_ASOMADO, 'pensando'), 'Falta pensando en ESTADOS_ASOMADO');
    assert.equal(ESTADOS.pensando.n, 84);
    assert.equal(ESTADOS_ASOMADO.pensando.n, 84);

    for (let f = 0; f < ESTADOS.pensando.n; f++) {
      const buf = cuadro('pensando', f);
      assert.equal(buf.length, ANCHO * ALTO);
      for (let i = 0; i < buf.length; i++) {
        assert.ok(buf[i] >= 0 && buf[i] <= 4, `Valor fuera de rango en pensando cuadro ${f}[${i}]: ${buf[i]}`);
      }
    }
    for (let f = 0; f < ESTADOS_ASOMADO.pensando.n; f++) {
      const buf = cuadroAsomado('pensando', f);
      assert.equal(buf.length, ANCHO_ASOMADO * ALTO_ASOMADO);
      for (let i = 0; i < buf.length; i++) {
        assert.ok(buf[i] >= 0 && buf[i] <= 4, `Valor fuera de rango en asomado pensando cuadro ${f}[${i}]: ${buf[i]}`);
      }
    }
  });
});

describe('crearAsomado en DOM simulado', () => {
  it('empieza oculto, actualizar cambia texto y aria-label, e id desconocido no falla', () => {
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
      removeAttribute(k) { delete this.attrs[k]; },
      removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
      append(...items) { this.children.push(...items); },
      addEventListener() {},
      removeEventListener() {},
    });
    globalThis.document = {
      hidden: false,
      createElement: crearNodo,
      createTextNode: (t) => ({ tipo: 'texto', textContent: t }),
      addEventListener() {},
      removeEventListener() {},
    };

    try {
      const asomado = crearAsomado();
      assert.equal(asomado.elemento.hidden, true);
      assert.equal(asomado.elemento.attrs.href, '#/mando');

      const textoEl = asomado.elemento.children.find((h) => h.className === 'asomado-texto');
      assert.ok(textoEl);

      asomado.actualizar({ id: 'trabajando', texto: 'Estoy en eso', mensaje: 'Gemini ya está en eso.' });
      assert.equal(textoEl.textContent, 'Estoy en eso');
      assert.equal(asomado.elemento.attrs['aria-label'], 'Link: Estoy en eso. Ir a Inicio');
      assert.equal(asomado.elemento.attrs.title, 'Gemini ya está en eso.');

      // Sin mensaje elimina title; id desconocido no falla.
      asomado.actualizar({ id: 'inexistente', texto: 'Todo bien por aquí', mensaje: null });
      assert.equal(textoEl.textContent, 'Todo bien por aquí');
      assert.equal(asomado.elemento.attrs['aria-label'], 'Link: Todo bien por aquí. Ir a Inicio');
      assert.equal(asomado.elemento.attrs.title, undefined);

      asomado.mostrar(true);
      assert.equal(asomado.elemento.hidden, false);
      asomado.mostrar(false);
      assert.equal(asomado.elemento.hidden, true);
      asomado.detener();
    } finally {
      globalThis.document = docPrevio;
    }
  });
});
