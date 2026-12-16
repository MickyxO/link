import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { elegirAnimacion } from '../panel/web/animacion.js';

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
        texto: 'Sin conexión con el panel',
        mensaje: 'Perdí la conexión con el panel. Sigo intentando; si no vuelve, ábrelo otra vez con el ícono de Link.',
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
        { mensaje: { mensaje: 'Todo tranquilo.', animacion: 'reposo', etiqueta: 'Todo en orden' } },
        { limites: limites5h },
      ),
      {
        id: 'cansado',
        texto: 'Queda poco límite',
        mensaje: 'Voy despacio: Claude ya usó 92% de su límite de 5 horas.',
      },
    );

    const limitesSemana = [
      { proveedor: 'Claude', nombre: '5 horas', usado: 91 },
      { proveedor: 'Gemini', nombre: 'Semana', usado: 96 },
    ];
    assert.deepEqual(
      elegirAnimacion(
        { mensaje: { mensaje: 'Zzz… Mientras descanso, te dejo lo último: Listo.', animacion: 'dormido', etiqueta: 'Descansando' } },
        { limites: limitesSemana },
      ),
      {
        id: 'cansado',
        texto: 'Queda poco límite',
        mensaje: 'Voy despacio: Gemini ya usó 96% de su límite semanal.',
      },
    );

    // También aplica cuando estado.mensaje es null.
    assert.deepEqual(
      elegirAnimacion({ mensaje: null }, { limites: limites5h }),
      {
        id: 'cansado',
        texto: 'Queda poco límite',
        mensaje: 'Voy despacio: Claude ya usó 92% de su límite de 5 horas.',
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
      { id: 'reposo', texto: 'Todo en orden', mensaje: 'Nota suelta.' },
    );
    assert.deepEqual(
      elegirAnimacion({ mensaje: { mensaje: 'Otra nota.', animacion: 'desconocida' } }),
      { id: 'reposo', texto: 'Todo en orden', mensaje: 'Otra nota.' },
    );
    assert.deepEqual(
      elegirAnimacion({ mensaje: null }),
      { id: 'reposo', texto: 'Todo en orden', mensaje: null },
    );
  });

  it('tolera datos ausentes, tipos inválidos y listas que no sean arreglos', () => {
    assert.deepEqual(
      elegirAnimacion({ mensaje: 'no-es-objeto' }, { limites: 'no-es-arreglo' }),
      { id: 'reposo', texto: 'Todo en orden', mensaje: null },
    );
    assert.deepEqual(
      elegirAnimacion(
        { mensaje: { animacion: 'revisando', etiqueta: '', mensaje: '   ' } },
        { limites: [null, { usado: NaN }, { usado: '99' }] },
      ),
      { id: 'revisando', texto: 'Claude está revisando', mensaje: null },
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
      assert.equal(estadoPersonaje.textContent, 'Sin conexión con el panel');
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
      assert.equal(estadoPersonaje.textContent, 'Queda poco límite');
      assert.equal(globoMensaje.textContent, 'Voy despacio: Claude ya usó 92% de su límite de 5 horas.');
      assert.equal(enfoque.hidden, true);
      assert.equal(firma.hidden, true);

      // 4. Vuelve al estado normal (< 90): reaparecen el mensaje de la bitácora, enfoque y firma.
      vista.actualizar(baseEstado, { conectado: true });
      assert.equal(estadoPersonaje.textContent, 'Todo en orden');
      assert.equal(globoMensaje.textContent, 'Seguimos con Link.');
      assert.equal(enfoque.hidden, false);
      assert.equal(firma.hidden, false);
    } finally {
      globalThis.document = docPrevio;
    }
  });
});
