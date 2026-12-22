---
name: link
description: Asistente global que planea con Claude, encarga el código a Antigravity (Gemini), lo revisa con pruebas y aprende de los errores en todos los proyectos. Úsala siempre que el usuario mencione Link, /link o un job o jobs de Link, pida registrar un proyecto, pida encargar algo a Gemini o Antigravity, o pregunte por consumo de tokens por proyecto o modelo. Úsala también, aunque no la nombre, para cualquier petición de crear, corregir o cambiar código en un proyecto registrado. [Registrados: CerrajeriaJMG (C:/SoftSmith/CerrajeriaJMG), Link (C:/Users/migue/.claude/skills/link), Roomly (C:/Roomly), TheraIOS (C:/TheraIOS)]
---

# Link

Claude planea, encarga, revisa y aprende. **Gemini escribe el código.** El usuario decidió que todo cambio de código se delega primero, sea del tamaño que sea; no evalúes si "conviene" ni lo hagas tú por ser pequeño. Claude solo programa cuando Gemini agotó sus correcciones (paso 4). Preguntas, análisis y explicaciones no son encargos: respóndelas directo.

Habla con el usuario en español y en lenguaje claro. Al usuario se le habla de "job" y "jobs"; "encargo" queda solo como nombre interno de comandos y archivos.

El motor es `scripts/link.mjs`, junto a este archivo. Ejecútalo con `node "<carpeta de esta skill>/scripts/link.mjs" <comando>`; sin comando muestra la ayuda. Los datos viven en `~/Link` (`C:\Users\migue\Link`).

## Antes de empezar
- **"Registra este proyecto":** sigue [references/registrar.md](references/registrar.md).
- **Proyecto sin registrar:** ofrece registrarlo; sin registro no hay pruebas ni memoria.
- **Consumo o avance:** `resumen [--proyecto id]`. Explica lo importante, no pegues la tabla cruda. Los tokens de caché leída cuestan mucho menos que los demás: no los sumes juntos. Orchestrator mezcla modelos y agy solo da el total.
- **Panel:** si el usuario pide ver el panel, el tablero o "Link en pantalla", ejecuta `panel` y dale la URL `http://127.0.0.1:4777`. Es local; sus acciones son actualizar a mano los límites de Claude y abrir Claude en una terminal para continuar un encargo, retomar una sesión o empezar una nueva, en un proyecto o general desde el cuadro de Inicio (las generales se abren en `~/Link/consultas`, sin cargar esta skill de entrada) (aprobar, integrar y descartar se hacen por chat). Se instala como app desde el navegador (ícono de instalar en la barra de direcciones). Para que arranque con Windows, el usuario ejecuta en su propia terminal `node <carpeta de la skill>/scripts/link.mjs panel --al-iniciar` (`--quitar-inicio` lo revierte). `panel --detener` lo apaga.
- **Ventanita:** en Windows, al minimizar una terminal de Claude sale su ventanita flotante con Link y su estado; se abre y se apaga junto con `panel`. Para controlarla aparte: `ventanita` y `ventanita --detener`.
- **Avisos en la ventanita:** para contestar permisos y preguntas de Claude Code desde la ventanita, activa los hooks con `avisos --activar` (`avisos` muestra el estado y `avisos --quitar` los quita).
- **Bitácora del panel:** al terminar una sesión de trabajo con Link, deja tu mensaje para el inicio del panel. Si tienes `get_usage`, consulta primero los límites del plan de Claude y copia su `plan` dentro de `claude` (la ventana de 5 horas y la semanal), porque el panel no puede leerlos solo. Escribe un JSON con `mensaje` (2 o 3 frases: dónde quedamos y qué conviene hacer ahora), `enfoque` (proyecto y tema, corto), `animacion` (debe corresponder a lo que dice `mensaje`: `reposo` si todo está en orden, `esperando` si falta una respuesta o decisión del usuario, `festejando` si se acaba de terminar o integrar algo, `trabajando` si sigue un trabajo en curso, `preparando` si se está preparando el siguiente paso, `revisando` si se están revisando cambios, `mareado` si algo falló o necesita ayuda, `cansado` si queda poco límite), `pendientes` (máximo 6 por proyecto; solo cosas grandes que no se han trabajado o que el usuario dijo que no se harán ahora; nunca lo que está en curso, detalles pequeños, reglas ni consejos) y `sugerencias` (máximo 4 por proyecto, útiles y concretas). Cada nota es `{ "proyecto": "id", "texto": "..." }` (`"general"` si no pertenece a uno solo), o un texto simple si el JSON lleva `"proyecto"` en la raíz; al guardar solo se reemplazan las notas de los proyectos mencionados y se conservan las de los demás (`{"proyecto":"id","pendientes":[]}` vacía solo ese proyecto). Si `contexto` avisa que toca revisar los pendientes, comprueba en el código o en git cuáles ya están hechos o sobran, quítalos con `pendientes --proyecto id --revisados [--quitar n,m]` y dile al usuario qué quitaste. Después ejecuta `saludo --archivo <json>`. Háblale al usuario de tú y con palabras sencillas. Escríbela en tono de compañero: cercano, claro y respetuoso, sin formalidades ni bromas cuando algo falló.

## Flujo

### 1. Analizar
Ejecuta `contexto --proyecto id --tipo tipo [--area area] [--nivel nivel]` (tipos, áreas y niveles en el paso 2): trae solo las lecciones y modelos que vienen al caso, para no gastar tokens en el resto. Ejecútalo siempre antes de leer código: desde ahí se mide lo que gastas en planear. Sin `--tipo` trae todo. Incluye lecciones, notas, decisiones, encargos abiertos y resultados por modelo. Lee el código necesario para diseñar la solución. Si falta una decisión que solo puede tomar el usuario, pregúntala ahora; Gemini no podrá preguntar.

Gemini puede leer los archivos secretos del proyecto original (`.env` y similares): el usuario lo autorizó. Lo que no puede hacer es commit, push, merge ni publicar; eso ocurre solo después de tu aprobación.

Los cambios sin commit del usuario no llegan a la copia aislada. Si el encargo depende de ellos, acuerda con el usuario qué hacer antes de seguir.

### 2. Encargar
Escribe las instrucciones en un archivo temporal siguiendo [references/encargo.md](references/encargo.md) y elige tipo, área, nivel y modelo:

| `--tipo` | Para | Normal (inicial) | Sencillo (inicial) |
|---|---|---|---|
| `mecanico` | textos, renombrar, ajustes pequeños | `gemini-4-neon-low` | `gemini-4-neon-low` |
| `pruebas` | agregar pruebas | `gemini-4-neon-medium` | `gemini-4-neon-low` |
| `interfaz` | pantallas y estilos | `gemini-4-neon-medium` | `gemini-4-neon-low` |
| `codigo` | lógica en uno o varios archivos | `gemini-4-neon-medium` | `gemini-4-neon-medium` |
| `error` | encontrar y corregir un fallo | `gemini-4-neon-medium` | `gemini-4-neon-medium` |
| `funcionalidad` | algo completo de punta a punta | `gemini-pro-orchestrator-neon` | `gemini-4-neon-high` |

- **`--area` (obligatoria):** `node` (servidor o scripts Node), `web` (pantallas de navegador), `movil` (app móvil), `datos` (SQL y migraciones) o `general` (varias a la vez). Para encargos anteriores sin área usa `clasificar --encargo id --area area [--nivel nivel]`.
- **`--nivel` (opcional, `normal` por defecto):** usa `sencillo` solo cuando la causa sea conocida o el cambio esté acotado, toque pocos archivos y sea comprobable con pruebas; en duda, `normal`.

- **`--sensible`:** solo para lo delicado de seguridad: inicio de sesión, contraseñas, claves, cifrado o vulnerabilidades. Va directo a `gemini-4-neon-high` (`encargar ... --sensible`, sin `--modelo`). Revisa ese diff con más cuidado que los demás: prueba también cómo se podría saltar la protección. Una pantalla que muestra u oculta cosas según el rol, una migración o un borrado normal no lo son: ahí se ahorra como en todo lo demás.

Es un punto de partida: usa el modelo de la columna "Usar" que muestra `contexto`. El usuario quiere que los tokens rindan, aunque haya un poco más de correcciones: cuenta lo que cuesta cada job terminado, con sus correcciones y lo tuyo, no solo acertar a la primera. Por tipo, área y nivel:
- Un fallo aislado no cambia nada. Sube un escalón si 2 de los últimos 4 jobs necesitaron corrección, o de inmediato si uno necesitó 2 correcciones o lo terminaste tú. El tope es `gemini-4-neon-high`.
- **Neon primero, Hydrogen si funciona.** Se empieza en Neon; cuando los jobs cumplen, "Probar uno más ligero" puede bajar hasta Hydrogen, que gasta menos. Carbon está bloqueado porque gasta varias veces más cuota: úsalo solo si el usuario lo pide para ese job, con `--modelo-autorizado "lo que dijo"`; no se lo propongas como salida habitual.
- Tras 3 jobs que cumplen, "Probar uno más ligero" propone el escalón anterior: úsalo. Con 5 jobs se queda si cumple y no sale más caro; si no, se vuelve al anterior y se reintenta después de 5 jobs.

**Divide lo grande.** Si el cambio junta objetivos que se pueden revisar por separado, haz un job por cada uno, en orden e integrando entre uno y otro si dependen. Una corrección que en realidad es una función nueva también va en su propio job.

Dile al usuario en una frase por qué se recomienda ese modelo (columna "Por qué").

Link también mide qué modelo de Claude planeó cada encargo. Si `contexto` trae una recomendación sobre Claude, cuéntasela al usuario: el modelo de la sesión solo lo cambia él.

**Avisa al usuario qué modelo hará el trabajo y por qué** antes de lanzarlo. Luego ejecuta `encargar` en segundo plano, porque puede tardar varios minutos. Usa `--instalar` si el cambio requiere dependencias nuevas.

El primer `encargar` no lanza nada si tienes errores anteriores al planear: te los muestra con un código. Compruébalos uno por uno contra tus instrucciones, corrígelas y repite el comando con `--repaso <código>`. No recortes esa salida.

Si termina `interrumpido` (cuota, conexión, permisos), usa `continuar`, con otro modelo Gemini si hace falta; no gasta una corrección. Si agy no está disponible de ninguna forma, díselo al usuario en vez de programarlo tú.

### 3. Revisar
Ejecuta `revisar --encargo id`. El informe de Gemini no es evidencia. El motor corre las verificaciones, las compara con el estado anterior, busca claves y lista los archivos. Lo que el motor no puede hacer te toca a ti:
- Leer el diff completo y contrastarlo con **cada** criterio de terminado.
- Buscar cambios fuera de alcance, pruebas debilitadas, errores silenciados y casos límite.
- Comprobar el comportamiento si las pruebas no lo cubren, por ejemplo abriendo la interfaz.

### 4. Veredicto
**Aprobado:** `aprobar --mensaje "..."`, con el estilo de commits del proyecto y sin mencionar a la IA. Esto hace el commit en la rama `link/...`, no en la del usuario. Da un resumen corto: qué cambió, cómo se comprobó, qué modelo lo hizo y cuántas correcciones necesitó. Pregunta si lo integras; usa `integrar` solo con su sí. Link nunca hace push.

**Rechazado:** escribe correcciones concretas (archivo, problema, evidencia, resultado esperado) y usa `corregir`. Si la corrección es porque el usuario cambió de idea o pidió algo nuevo, agrega `--por usuario`; si Gemini hizo lo que pediste pero tus instrucciones estaban mal (una medida, un dato o un caso que no diste), agrega `--por claude` y anota la lección. Ninguna de las dos cuenta como fallo de Gemini ni gasta el límite; no uses `--por claude` para darle más intentos a Gemini. Di siempre si el error ya estaba anotado: `--repite "parte de la lección"` o `--error-nuevo`. Si se repitió aunque la lección se entregó, no la anotes otra vez: reescríbela más clara o conviértela en una prueba o regla fija. Por fallos de Gemini:
1. Hasta 2 correcciones, con el mismo modelo. Si usó neon-medium y no entiende el problema, sube a `--modelo gemini-4-neon-high`.
2. Una tercera solo si va avanzando: la segunda resolvió la mayoría y lo que falta es pequeño y concreto (`--avanza "qué falta"`).
3. Si no avanza o ya van 3, lo terminas tú.

**Agotado todo:** vuelve a revisar y, si sigue mal, usa `tomar --motivo "..."`. Corrige tú en la copia aislada, ejecuta `revisar` de nuevo y aprueba. Dile al usuario que lo terminaste tú y por qué falló Gemini.

`--pese-a` solo sirve si el usuario aceptó el bloqueo o comprobaste que es un falso positivo. `descartar` borra la copia: úsalo con permiso del usuario.

### 5. Aprender
Anota con `leccion` solo lo que cambiaría un encargo futuro: un error importante, de Gemini o tuyo, o una forma de pedir que funcionó. Escribe la regla y su porqué en una o dos frases. La regla es **global por defecto** (sin `--proyecto`); usa `--para error,node` (tipos y áreas) si solo sirve en ciertos casos, y guárdala en el proyecto (`--proyecto id --solo-aqui "motivo"`) únicamente cuando dependa de algo propio de él que no pueda ocurrir en otro. Un encargo normal no deja lección.

**Tú también aprendes.** Si el error fue tuyo al planear, revisar o integrar, agrega `--mia planear|revisar|integrar`. `contexto` te muestra esos errores antes de escribir el encargo y `revisar` antes de aprobar: compruébalos uno por uno. Se ven en Memoria, en «Errores de Claude»; los que no llevan `--mia` salen en «Errores de Gemini».

Mantén la lista corta, porque se lee en cada encargo. Si `leccion` avisa que se parece a otra, escribe una sola que cubra ambas y pasa `--reemplaza "parte de la anterior"`. Si una dejó de servir (ya hay una prueba que lo evita, cambió la herramienta), usa `archivar --texto "parte de la lección" --motivo "..."`. Nada se borra: queda en `lecciones-archivo.md`.

El motor agrega solo a cada encargo las lecciones de error que apliquen a Gemini (sin `--mia`): escríbelas para que él las entienda, y usa `--mia` en las que sean para ti. Las decisiones del usuario van en `decisiones.md` del proyecto, y si cambió la arquitectura actualiza `contexto.md`. Nunca guardes claves ni datos personales en esas notas.
