# Link (código de la skill)

Skill global de Claude Code. `SKILL.md` y `references/` son las instrucciones para Claude; `scripts/link.mjs` es el motor que encarga trabajo a Antigravity (`agy`).

- Node 22 o superior, módulos ES, **sin dependencias** ni paso de compilación. Windows es el sistema principal.
- Código, textos, comentarios y commits en español.
- Los datos del usuario viven en `~/Link` (variable `LINK_HOME` para pruebas). Las pruebas nunca tocan la carpeta real: usan una temporal.
- Los datos se escriben con `guardarJson` (archivo temporal y renombrado).
- No debilitar las protecciones: límite de correcciones (`impideCorregir`), solo modelos Neon e Hydrogen sin permiso del usuario, comandos prohibidos, quitar enlaces antes de borrar la copia, revisión obligatoria antes de aprobar.
- Pruebas: `node --test` desde la raíz.
