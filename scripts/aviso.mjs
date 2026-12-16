#!/usr/bin/env node
// Hook de Claude Code para entregar permisos y preguntas a la ventanita de Link.
// Solo usa módulos nativos de Node (sin importar nada de Link) para arrancar rápido.
import http from 'node:http';

const TIMEOUT_CONEXION_MS = 1000;
const MAX_STDIN_BYTES = 2 * 1024 * 1024;

let saliendo = false;
function salir(salida = null) {
  if (saliendo) return;
  saliendo = true;
  if (salida !== null && salida !== undefined) {
    const texto = typeof salida === 'string' ? salida : JSON.stringify(salida);
    if (texto) {
      try {
        process.stdout.write(texto, () => process.exit(0));
        return;
      } catch {
        process.exit(0);
      }
    }
  }
  process.exit(0);
}

process.on('uncaughtException', () => salir());
process.on('unhandledRejection', () => salir());

const puertoCrudo = process.env.LINK_PUERTO ? Number(process.env.LINK_PUERTO) : 4777;
const puerto = Number.isInteger(puertoCrudo) && puertoCrudo >= 1 && puertoCrudo <= 65535 ? puertoCrudo : 4777;

const trozos = [];
let totalBytes = 0;

process.stdin.on('data', (chunk) => {
  totalBytes += chunk.length;
  if (totalBytes > MAX_STDIN_BYTES) {
    salir();
    return;
  }
  trozos.push(chunk);
});

process.stdin.on('error', () => salir());

process.stdin.on('end', () => {
  if (saliendo) return;
  const cuerpo = Buffer.concat(trozos);
  if (cuerpo.length === 0) {
    salir();
    return;
  }

  let conectado = false;
  let req;
  let timerConexion = null;

  const limpiarTimer = () => {
    if (timerConexion) {
      clearTimeout(timerConexion);
      timerConexion = null;
    }
  };

  try {
    req = http.request({
      hostname: '127.0.0.1',
      port: puerto,
      path: '/api/ventanita/aviso',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': cuerpo.length,
        'X-Link': '1',
        Connection: 'close',
      },
    }, (res) => {
      conectado = true;
      limpiarTimer();
      if (res.statusCode !== 200) {
        res.resume();
        salir();
        return;
      }
      const respTrozos = [];
      res.on('data', (c) => respTrozos.push(c));
      res.on('error', () => salir());
      res.on('end', () => {
        try {
          const texto = Buffer.concat(respTrozos).toString('utf8').trim();
          if (!texto) return salir();
          const datos = JSON.parse(texto);
          if (datos && typeof datos === 'object' && datos.salida !== null && datos.salida !== undefined) {
            return salir(datos.salida);
          }
        } catch {
          // Si la respuesta no es JSON válido, Claude sigue como siempre.
        }
        salir();
      });
    });
  } catch {
    salir();
    return;
  }

  timerConexion = setTimeout(() => {
    if (!conectado) {
      try { req.destroy(); } catch { /* ignorar */ }
      salir();
    }
  }, TIMEOUT_CONEXION_MS);
  timerConexion.unref?.();

  req.on('socket', (socket) => {
    if (!socket.connecting) {
      conectado = true;
      limpiarTimer();
      return;
    }
    socket.once('connect', () => {
      conectado = true;
      limpiarTimer();
    });
  });

  req.on('error', () => {
    limpiarTimer();
    salir();
  });

  req.end(cuerpo);
});
