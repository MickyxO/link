# Cómo escribir un encargo

Gemini empieza de cero, no puede preguntar y no ve esta conversación. Todo lo que necesita va aquí. El motor añade solo las reglas comunes (comandos autorizados, no hacer commit, informe final).

```markdown
# <Título>

## Objetivo
Qué debe cambiar para el usuario y por qué.

## Situación actual
Cómo funciona hoy, con rutas y funciones exactas. En un error: cómo se reproduce y la causa, si ya la encontraste.

## Qué hacer
Pasos concretos por archivo. Incluye los nombres, firmas y textos que ya decidiste.

## Archivos
- Modificar: ...
- Crear: ...
- No tocar: ...

## Reglas del proyecto
Solo las que apliquen a este cambio.

## Errores que no debes repetir
Solo cómo se aplica una lección a este cambio concreto. El motor ya agrega la lista completa y la regla de no usar subagentes.

## Terminado cuando
- [ ] Resultados comprobables, incluidos los casos límite
- [ ] Pruebas nuevas que fallarían sin el cambio
- [ ] Verificaciones que deben pasar
```

Da el resultado esperado y las restricciones, no el código completo: si lo escribes tú, pagas el trabajo dos veces. Un encargo debe caber en una revisión; si toca partes independientes, sepáralo.

## Correcciones

Una entrada por problema, de mayor a menor gravedad:

```markdown
1. `ruta/archivo.js:42`: qué está mal.
   Evidencia: salida de la prueba o caso que falla.
   Debe quedar: resultado esperado.
```

Di también qué está bien y no debe cambiar.
