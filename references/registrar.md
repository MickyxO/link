# Registrar un proyecto

Objetivo: que un encargo futuro se pueda diseñar sin volver a explorar todo el repositorio.

1. **Lee** `CLAUDE.md`, README, documentación enlazada, manifiestos, CI, estructura, historial reciente de git y el código de los flujos principales. Nunca abras `.env` ni archivos de claves; los `.env.example` bastan.
2. **Elige las verificaciones**: pruebas, lint y compilación que sean locales y repetibles. Descarta las que desplieguen, publiquen o usen una base de datos real. Tienen que funcionar desde la raíz del repositorio. Gemini también podrá ejecutarlas.
3. **Dependencias en la copia aislada:**
   - `--enlazar` para cada `node_modules`: enlaza la carpeta original, es inmediato.
   - No enlaces `vendor` de Composer ni entornos virtuales de Python: guardan rutas del proyecto original y las pruebas correrían contra el código equivocado. Usa `--instalar` con su comando.
   - Registra también `--instalar` (por ejemplo `npm ci`) para los encargos que cambien dependencias.
4. **Ejecuta** `registrar`. Para actualizarlo, repite el comando; las opciones que omitas se conservan.
5. **Escribe `contexto.md`** (menos de 120 líneas) con estas secciones:
   - Qué es y para quién
   - Dónde está cada cosa (carpetas y archivos clave)
   - Flujos principales
   - Reglas que no se pueden romper
   - Zonas frágiles
   - Verificaciones y qué no cubren
   - Commits y ramas
   - Documentos a consultar (enlaza `CLAUDE.md` y docs, no los copies)
6. Muestra al usuario un resumen corto con lo que entendiste y las dudas que queden.
