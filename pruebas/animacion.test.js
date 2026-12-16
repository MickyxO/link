import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { elegirAnimacion } from '../panel/web/animacion.js';

const AHORA = Date.parse('2026-12-16T18:00:00.000Z');
const haceMin = (m) => new Date(AHORA - m * 60 * 1000).toISOString();
const haceHoras = (h) => new Date(AHORA - h * 60 * 60 * 1000).toISOString();

describe('elegirAnimacion', () => {
  it('regla 1: sin conexión devuelve mareado', () => {
    const estado = { encargos: [{ estado: 'trabajando', vivo: true }] };
    assert.deepEqual(
      elegirAnimacion(estado, { conectado: false, ahoraMs: AHORA }),
      { id: 'mareado', texto: 'Sin conexión con el panel' },
    );
  });

  it('regla 2: sin estado devuelve reposo conectando', () => {
    assert.deepEqual(
      elegirAnimacion(null, { conectado: true, ahoraMs: AHORA }),
      { id: 'reposo', texto: 'Conectando…' },
    );
    assert.deepEqual(
      elegirAnimacion(undefined, { ahoraMs: AHORA }),
      { id: 'reposo', texto: 'Conectando…' },
    );
  });

  it('regla 3: algún job vivo devuelve trabajando', () => {
    const estado = {
      encargos: [{ id: 'a-001', estado: 'trabajando', vivo: true, creado: haceMin(5) }],
    };
    assert.deepEqual(
      elegirAnimacion(estado, { ahoraMs: AHORA }),
      { id: 'trabajando', texto: 'Gemini está trabajando' },
    );
  });

  it('regla 4: preparando creado hace menos de 30 min devuelve preparando, pero si es más viejo se ignora', () => {
    const reciente = {
      encargos: [{ id: 'a-001', estado: 'preparando', vivo: false, creado: haceMin(29) }],
    };
    assert.deepEqual(
      elegirAnimacion(reciente, { ahoraMs: AHORA }),
      { id: 'preparando', texto: 'Preparando un job' },
    );

    const viejo = {
      encargos: [{ id: 'a-001', estado: 'preparando', vivo: false, creado: haceMin(31) }],
      mensaje: { fecha: haceMin(5) },
    };
    assert.deepEqual(
      elegirAnimacion(viejo, { ahoraMs: AHORA }),
      { id: 'reposo', texto: 'Todo en orden' },
    );
  });

  it('regla 5: integrado hace menos de 10 min devuelve festejando, pero después de 10 min no', () => {
    const reciente = {
      encargos: [{ id: 'a-001', estado: 'integrado', vivo: false, integrado: haceMin(9) }],
    };
    assert.deepEqual(
      elegirAnimacion(reciente, { ahoraMs: AHORA }),
      { id: 'festejando', texto: '¡Job integrado!' },
    );

    const viejo = {
      encargos: [{ id: 'a-001', estado: 'integrado', vivo: false, integrado: haceMin(11) }],
    };
    assert.deepEqual(
      elegirAnimacion(viejo, { ahoraMs: AHORA }),
      { id: 'reposo', texto: 'Todo en orden' },
    );
  });

  it('regla 6: espera continuar, espera claude o fallo-preparacion reciente (<24 h) devuelve mareado', () => {
    assert.deepEqual(
      elegirAnimacion({ encargos: [{ espera: 'continuar' }] }, { ahoraMs: AHORA }),
      { id: 'mareado', texto: 'Un job necesita ayuda' },
    );
    assert.deepEqual(
      elegirAnimacion({ encargos: [{ espera: 'claude' }] }, { ahoraMs: AHORA }),
      { id: 'mareado', texto: 'Un job necesita ayuda' },
    );
    assert.deepEqual(
      elegirAnimacion({ encargos: [{ estado: 'fallo-preparacion', creado: haceHoras(23) }] }, { ahoraMs: AHORA }),
      { id: 'mareado', texto: 'Un job necesita ayuda' },
    );
    // Un fallo-preparacion de hace más de 24 h ya no dispara la alerta.
    assert.deepEqual(
      elegirAnimacion(
        { encargos: [{ estado: 'fallo-preparacion', creado: haceHoras(25) }], mensaje: { fecha: haceMin(10) } },
        { ahoraMs: AHORA },
      ),
      { id: 'reposo', texto: 'Todo en orden' },
    );
  });

  it('regla 7: espera revisar devuelve revisando', () => {
    assert.deepEqual(
      elegirAnimacion({ encargos: [{ estado: 'por-revisar', espera: 'revisar' }] }, { ahoraMs: AHORA }),
      { id: 'revisando', texto: 'Falta que Claude revise' },
    );
  });

  it('regla 8: espera integrar devuelve esperando', () => {
    assert.deepEqual(
      elegirAnimacion({ encargos: [{ estado: 'aprobado', espera: 'integrar' }] }, { ahoraMs: AHORA }),
      { id: 'esperando', texto: 'Hace falta tu sí' },
    );
  });

  it('regla 9: algún límite con usado >= 90 devuelve cansado', () => {
    const limites = [
      { proveedor: 'Claude', nombre: '5 horas', usado: 30 },
      { proveedor: 'Gemini', nombre: '5 horas', usado: 90 },
    ];
    assert.deepEqual(
      elegirAnimacion({ encargos: [], mensaje: { fecha: haceMin(5) } }, { ahoraMs: AHORA, limites }),
      { id: 'cansado', texto: 'Queda poco límite' },
    );

    const bajos = [{ proveedor: 'Claude', nombre: '5 horas', usado: 89 }];
    assert.deepEqual(
      elegirAnimacion({ encargos: [], mensaje: { fecha: haceMin(5) } }, { ahoraMs: AHORA, limites: bajos }),
      { id: 'reposo', texto: 'Todo en orden' },
    );
  });

  it('regla 10: última actividad hace más de 2 h devuelve dormido usando la fecha más reciente', () => {
    const inactivo = {
      mensaje: { fecha: haceHoras(3) },
      bitacora: { fecha: haceHoras(4) },
      encargos: [{ creado: haceHoras(5), cerrado: haceHoras(2.5), integrado: haceHoras(2.1) }],
    };
    assert.deepEqual(
      elegirAnimacion(inactivo, { ahoraMs: AHORA }),
      { id: 'dormido', texto: 'Descansando' },
    );

    // Si alguna de las fuentes es más reciente (<= 2 h), NO está dormido.
    const activoPorEncargo = {
      mensaje: { fecha: haceHoras(5) },
      bitacora: { fecha: haceHoras(5) },
      encargos: [{ creado: haceHoras(3), cerrado: haceMin(90) }],
    };
    assert.deepEqual(
      elegirAnimacion(activoPorEncargo, { ahoraMs: AHORA }),
      { id: 'reposo', texto: 'Todo en orden' },
    );
  });

  it('regla 11: sin alertas ni inactividad prolongada devuelve reposo', () => {
    assert.deepEqual(
      elegirAnimacion({ encargos: [], mensaje: { fecha: haceMin(15) } }, { ahoraMs: AHORA }),
      { id: 'reposo', texto: 'Todo en orden' },
    );
  });

  it('respeta el orden de prioridad entre reglas', () => {
    // Vivo gana a preparando, integrado reciente, continuar, revisar, integrar y límite alto.
    const todoJunto = {
      encargos: [
        { estado: 'aprobado', espera: 'integrar' },
        { estado: 'por-revisar', espera: 'revisar' },
        { estado: 'interrumpido', espera: 'continuar' },
        { estado: 'integrado', integrado: haceMin(2) },
        { estado: 'preparando', creado: haceMin(2) },
        { estado: 'trabajando', vivo: true },
      ],
      mensaje: { fecha: haceHoras(10) },
    };
    const limiteAlto = [{ proveedor: 'Claude', usado: 95 }];

    assert.equal(elegirAnimacion(todoJunto, { conectado: false, ahoraMs: AHORA, limites: limiteAlto }).id, 'mareado');
    assert.equal(elegirAnimacion(todoJunto, { ahoraMs: AHORA, limites: limiteAlto }).id, 'trabajando');

    // Sin vivo: preparando gana a integrado reciente e integrar.
    const sinVivo = { ...todoJunto, encargos: todoJunto.encargos.slice(0, 5) };
    assert.equal(elegirAnimacion(sinVivo, { ahoraMs: AHORA, limites: limiteAlto }).id, 'preparando');

    // Sin preparando: festejando gana a continuar/revisar/integrar.
    const sinPrep = { ...todoJunto, encargos: todoJunto.encargos.slice(0, 4) };
    assert.equal(elegirAnimacion(sinPrep, { ahoraMs: AHORA, limites: limiteAlto }).id, 'festejando');

    // Sin festejando: mareado (continuar) gana a revisar/integrar.
    const sinFest = { ...todoJunto, encargos: todoJunto.encargos.slice(0, 3) };
    assert.equal(elegirAnimacion(sinFest, { ahoraMs: AHORA, limites: limiteAlto }).id, 'mareado');

    // Sin continuar: revisar gana a integrar.
    const sinCont = { ...todoJunto, encargos: todoJunto.encargos.slice(0, 2) };
    assert.equal(elegirAnimacion(sinCont, { ahoraMs: AHORA, limites: limiteAlto }).id, 'revisando');

    // Sin revisar: integrar gana a cansado y dormido.
    const sinRev = { ...todoJunto, encargos: todoJunto.encargos.slice(0, 1) };
    assert.equal(elegirAnimacion(sinRev, { ahoraMs: AHORA, limites: limiteAlto }).id, 'esperando');

    // Sin integrar: cansado gana a dormido.
    const sinInt = { encargos: [], mensaje: { fecha: haceHoras(10) } };
    assert.equal(elegirAnimacion(sinInt, { ahoraMs: AHORA, limites: limiteAlto }).id, 'cansado');
  });

  it('tolera campos ausentes, fechas inválidas y listas que no sean arreglos', () => {
    const raro = {
      ahora: 'no-es-fecha',
      mensaje: { fecha: 'invalida' },
      bitacora: { fecha: null },
      encargos: 'no-es-arreglo',
    };
    assert.deepEqual(
      elegirAnimacion(raro, { ahoraMs: AHORA, limites: 'tampoco-es-arreglo' }),
      { id: 'reposo', texto: 'Todo en orden' },
    );

    const conNulos = {
      encargos: [
        null,
        undefined,
        { estado: 'preparando', creado: 'fecha-mala' },
        { estado: 'integrado', integrado: '' },
        { estado: 'fallo-preparacion', creado: '???' },
      ],
    };
    assert.deepEqual(
      elegirAnimacion(conNulos, { ahoraMs: AHORA, limites: [null, { usado: NaN }, { usado: '95' }] }),
      { id: 'reposo', texto: 'Todo en orden' },
    );
  });
});
