# Progreso de correcciones Tensura

Actualizado: 2026-12-17

## Etapa 0 — Contexto y registro
- [x] Guardar instrucciones permanentes en `AGENTS.md`.
- [x] Crear `progress.md` por etapas.
- [x] Confirmar repo local en `main`, commit desplegado `c8f5e26`, árbol limpio al inicio.

## Etapa 1 — Diagnóstico de `.ver`
- [x] Revisar implementación actual de `.ver`, `core/message.ts`, `core/viewOnce.ts`.
- [ ] Obtener el mensaje citado real que produce `No valid media URL or directPath present in message` (pendiente de prueba real; causa reproducida en código).
- [x] Investigar en GitHub/documentación de Baileys cómo llegan los citados de media/álbum/view-once.
- [x] Identificar causa raíz y plan de corrección.

## Etapa 2 — Diagnóstico de álbumes en `.s`
- [x] Confirmar estructura del padre `albumMessage` vacío en el grupo de pruebas.
- [ ] Confirmar estructura real de los hijos del álbum en el grupo de pruebas (pendiente de prueba real).
- [x] Detectar por qué `album` queda `[]` y `albumParentId` vacío.
- [x] Corregir asociación de mensajes de álbum y conversión de todos sus stickers.
- [ ] Validar que la respuesta citada al álbum no pida una sola imagen/video (pendiente de prueba real).

## Etapa 3 — AFK
- [x] Corregir aviso AFK cuando responden a un mensaje del usuario ausente (LID/PN, citado).
- [x] Corregir auto-desactivación inmediata al escribir el usuario, sin que las respuestas del bot la desactiven.
- [x] Permitir cualquier motivo; revisar límites/trim/parseo.
- [ ] Probar en grupo `120363431175089392@g.us` (pendiente de prueba real).

## Etapa 4 — Implementación y pruebas locales
- [x] Aplicar cambios en `.ver`, álbum/sticker y AFK.
- [x] Agregar/actualizar pruebas unitarias.
- [x] Pasar typecheck backend y pruebas locales.
- [x] Revisar `git diff --check`.

## Etapa 5 — Prueba real por WhatsApp
- [x] Desplegar candidato `24fdbec` en `amateus`, `tg1` y `tg2` (2026-12-15, sin tocar `Sessions/`, `database/` ni `.env`).
- [ ] Probar `.ver` con imagen/video citado y view-once.
- [ ] Probar `.s` respondiendo al álbum `3EB005ECC6750FF6D56F90` en `120363431175089392@g.us`.
- [ ] Probar AFK: activar con motivo arbitrario, responder a mensaje suyo, escribir desde su cuenta y verificar auto-off.
- [ ] Confirmar que el subbot de pruebas recibe eventos en el grupo (no bloqueado por `mainBotIsInGroup`).

## Etapa 6 — Commit, push y despliegue
- [x] Commit y push a `main`: `24fdbec` (`fix(ver,album,afk): recover quoted media, albums and AFK state`).
- [x] Desplegar en `amateus`, `tg1`, `tg2` y verificar SHA `24fdbecec4b26c49177aef700c84d08681ce8561` en los tres.
- [x] Verificar salud, conexión, nodos/subbots y logs: main con `connection-open` y 17 subbots running; 2 nodos online; 11 subbots retenidos por `WhatsApp deshabilitó el sub bot y requiere volver a vincularlo` (10 previos al despliegue + 1 nuevo), sin pérdida de sesiones/datos.
- [x] Restaurar variables temporales y limpiar archivos temporales: `AUTO_UPDATE_REPO=0` restaurado; descargas de verificación eliminadas.
- [x] Actualizar `progress.md` con el estado de despliegue; resumen final pendiente de las pruebas reales.

## Estado de despliegue (2026-12-15)
- `amateus`: actualización vía `AUTO_UPDATE_REPO=1` + reinicio; restaurado a `0` tras verificar el SHA.
- `tg1`/`tg2`: reinicio con `start.sh` (`git -C tensura pull --ff-only`) y agentes reconectados.
- Logs de `amateus` sin errores/fatales nuevos desde el reinicio (última revisión 14:01 UTC); el estado `starting` de `amateus_get_resources` no reflejó el arranque real, pero los logs muestran main conectado y workers recibiendo `messages.upsert`.
- Pendiente: pruebas reales en `120363431175089392@g.us`; no se ejecutaron acciones por WhatsApp desde este entorno.

## Hallazgos
- `cmds/owner/ver.ts` usa `sock`/`m.quoted`; `safeDownload` en `core/message.ts` lanza el error de `downloadMediaMessage` si el objeto citado no contiene URL/directPath. La causa exacta está en `downloadContentFromMessage` (`messages-media.js:422`) cuando `quotedMessage` llega sin `url` ni `directPath`; antes solo se cacheaban view-once. Se añadió `core/mediaCache.ts` (24 h, 3000 entradas) para conservar el mensaje multimedia original por `stanzaId` y usarlo en `smsg`.
- `core/album.ts` solo registraba asociaciones con `messageAssociation.associationType === 1` y `parentMessageKey.id`; la clave compuesta del padre no coincidía con el ID crudo citado, la caché expiraba a los 10 min y el manager de subbots descartaba `messages.upsert` tipo `append` (historial). Se canonicalizó por ID crudo del padre, se amplió TTL a 24 h, se desenvuelven wrappers `associatedChildMessage` y se cachean álbumes también en `append`.
- `core/utils.ts` ahora desenvuelve `associatedChildMessage`; se añadió resolución inversa PN→LID para alias de AFK.
- `cmds/sticker/sticker.ts` depende de `quoted.album` o `m.album`; si el registro falla, responde “Envía una imagen o video...”.
- `core/afk.ts` retornaba inmediatamente si `raw.key.fromMe`, por lo que no detectaba mensajes propios para quitar AFK; tampoco resolvía el participante citado de `@lid` a JID real antes de buscar AFK. Ahora compara alias LID/PN/grupo, avisa en citas aunque no haya texto, limpia AFK con cualquier mensaje y resuelve `fromMe` propio. `cmds/otros/afk.ts` solo interpreta controles (`off`/`no`/`quitar`/`status`) si son una sola palabra, permitiendo motivos que empiezan por esas palabras; `setAfk` ya no recorta el motivo a 180 caracteres.
- Pruebas locales añadidas en `/data/data/com.termux/files/usr/tmp/opencode/tensura-test/test.ts`; pasan junto con typecheck backend y `git diff --check`.

## Etapa 7 — Pack de stickers y estabilidad de subbots (2026-12-15)
- [x] Implementar `core/stickerPack.ts`: ZIP stored con CRC32, cifrado AES-256-CBC/HMAC usando la misma `mediaKey` para pack y thumbnail, mappings HKDF/ruta de Baileys, tray icon PNG 96x96, thumbnail JPEG 252x252, subida con `waUploadToServer` y envío con `relayMessage` + `additionalAttributes { type: 'media', mediatype: 'sticker_pack' }`.
- [x] Integrar el pack en `cmds/sticker/sticker.ts` para álbumes con más de un sticker (conservando envío individual para un solo sticker y para `-aud`).
- [x] Corregir cierre de socket en `core/subbots/manager.ts`: esperar realmente `sock.end()` antes de ceder al worker remoto, deduplicar `stopLocalBot` concurrente y confirmar el cierre antes del hook de pairing.
- [x] Evitar que un conflicto de sesión transitorio desactive el subbot: tratar `loggedOut` reciente tras un `conflict` como reconexión transitoria con límite de intentos, registrar el motivo real del fatal y no marcar `disabled` de inmediato.
- [x] Endurecer fallback del controlador multiserver: no iniciar en local sin `creds.json`, exportar sesión desde el nodo si es necesario y conservar detenido el subbot ante errores de red inciertos.
- [x] Pasar typecheck backend (`tsc -p tsconfig.tensura.json --noEmit`), pruebas locales de pack/asset ZIP/ffmpeg, prueba de cierre concurrente y conflictos de `SubBotManager`, y `git diff --check`.
- [ ] Commit, push y despliegue en `amateus`, `tg1` y `tg2`.
- [ ] Prueba real del pack y re-vinculación de subbot en `120363431175089392@g.us`.

## Hallazgos etapa 7
- En Baileys rc14 los mappings `MEDIA_PATH_MAP` y `MEDIA_HKDF_KEY_MAPPING` son objetos mutables; añadir `sticker-pack` y `thumbnail-sticker-pack` en runtime permite usar `getMediaKeys` y `waUploadToServer` sin parchear `node_modules`.
- `encryptedStream` de rc14 no acepta `mediaKey` externa; fue necesario cifrar ambos archivos con la misma clave mediante helper propio (AES-256-CBC + HMAC-SHA256 truncado a 10 bytes).
- El tray icon del pack se genera como PNG 96x96 y el thumbnail JPEG 252x252 con ffmpeg; `sharp` no carga en Android arm64 y no se usa en el pack.
- Diez segundos después del conflicto inicial, el throttle de logs ocultó el segundo cierre de `50585117242`; el estado pasó a `disabled` porque ese cierre entró como fatal. El nuevo manejo de gracia de conflicto y el cierre real del socket atacan tanto la causa como el síntoma.

## Etapa 8 — Consola de control para pruebas reales (2026-12-15)
- [x] Añadir `core/mainTestControl.ts` con listener de consola (`tensura:test`) iniciado al abrir la conexión principal.
- [x] Comandos: `status`, `recent [limite]`, `send <texto>`, `inject [--from <jid|numero>] [--quote <id>] <texto>`; el destino queda fijo al grupo `120363431175089392@g.us` y `inject` ejecuta el pipeline real de AFK + `handler` usando el socket principal.
- [x] Integrar observación de mensajes recientes del grupo de pruebas y arranque de consola en `index.ts`; evitar fallos de cita con IDs sintéticos mediante fallback sin `quoted`.
- [x] Registrar cada ejecución y resultado de la consola en `database/logs/main-test-control.log` para leerlo desde el entorno de control, incluyendo resumen de respuestas enviadas por `inject` y estado de nodos con `nodes` (trabajadores, capacidad, estados de asignaciones, errores y score).
- [x] Pasar typecheck backend, prueba local `main-test-control.test.ts` y `git diff --check`.
- [x] Commit, push y despliegue en `amateus` (`39964d5`, `cf6d51b`, `09f99e4`, `9dbdd27` y `2cfb48e`); `tg1`/`tg2` quedaron en `39964d5` porque los commits posteriores solo afectan el control del bot principal. `AUTO_UPDATE_REPO=0` restaurado en `amateus`.
- [x] Probar el control por consola en producción: `status`, `inject .ver` sin cita, flujo AFK completo con `--from`/`--quote`, `.bots` y `nodes`.
- [x] Verificar nodos tras los reinicios: `Tg 1` y `Tg2` online con `realBots=yes`, `maxBots=20`, 9 y 7 workers running (16 en total), 0 errores de workers y 10 asignaciones en estado `error` (3 + 7), todas con `WhatsApp deshabilitó el sub bot y requiere volver a vincularlo.`; sin conflictos nuevos.
- [ ] Probar `.ver` con multimedia citada real y `.s` (pack de álbum) en el grupo de pruebas; requieren mensajes de imagen/álbum en `120363431175089392@g.us` (la caché reciente quedó vacía tras los reinicios).
- [ ] Confirmar compatibilidad real del `stickerPackMessage` y, si corresponde, re-vincular subbots retenidos.

## Hallazgos etapa 8
- La consola de Pterodactyl entrega las líneas a `stdin` de Node y el resultado se puede leer en `database/logs/main-test-control.log`.
- `tensura:test inject` permite probar AFK y comandos sin esperar mensajes externos; `wrapSock` captura respuestas y reintenta sin cita cuando el ID es sintético.
- `.bots` refleja solo el manager local (`Conectados: 0`); los 16 subbots activos están en nodos externos y se verifican con `tensura:test nodes`.
- `nodes` ahora informa capacidad (`maxBots`), working/bots, estados de asignaciones, score y resumen de `lastError`, sin exponer tokens.

## Etapa 9 — Medios citados persistentes, pack real, AFK y Android (2026-12-15)
- [x] Persistir la caché de multimedia citada en `database/media-cache.json` (`core/mediaCache.ts`): TTL 24 h, límite 3000, serialización de Buffers/protobuf, exclusión de thumbnails/contexto, recarga por firma de archivo y mezcla entre procesos main/subbots.
- [x] Añadir `core/mediaRecovery.ts`: combinación con caché, `ensureMediaUrl`, solicitud de recarga acotada por `messages.media-update` con `encryptMediaRetryRequest`/`decryptMediaRetryData`, intento alterno de `fromMe` en chats privados y fallback a `updateMediaMessage`.
- [x] Corregir `core/message.ts`: `safeDownload` ahora pasa `mediaDownloadContext` como 4.º argumento, recupera ubicación antes de descargar y fuerza retry si falla la URL; `smsg` deriva `fromMe`, participante y remitente citado desde la clave cacheada, `contextInfo` y aliases del bot.
- [x] Corregir el pack de stickers: tray icon con el WebP de portada (`<packId>.webp`), validación de portada WebP, parche idempotente `scripts/patch-baileys.mjs` para `getMediaType` (`sticker_pack`), ejecutado en `postinstall`, `start`, `dev` y `ms:subbot-worker`, y verificación defensiva antes de enviar.
- [x] Corregir AFK: `core/outgoingTracker.ts` rastrea envíos propios del socket (incluido orden `nextTick` de append), los `append` propios recientes de main/subbots se enrutan solo a AFK, respuestas del bot no limpian AFK, mensajes propios del teléfono sí, fallback de participante citado vía `contextInfo` y chat en privados, y logging acotado del `catch`.
- [x] Persistencia AFK multiproceso en `core/afk.ts`: recarga por firma de archivo, relectura antes de escribir, aliases PN/LID persistentes, búsqueda/limpieza por identidades y `cmds/otros/afk.ts` usando `sock` para resolver aliases.
- [x] Cambiar conexión principal y subbots por defecto a `Browsers.android('Chrome')`, manteniendo overrides de `SUBBOT_BROWSER` (`ubuntu`/`desktop`, `macos`, `windows`, `baileys`).
- [x] Pasar typecheck backend (`tsc -p tsconfig.tensura.json --noEmit`), `git diff --check`, pruebas locales existentes (`test.ts`, `sticker-pack.test.ts`, `sticker-assets-test.ts`, `main-test-control.test.ts`, `subbot-manager.test.ts`) y nueva regresión `regression-fixes.test.ts` (caché persistente entre procesos, retry de media y fallback `fromMe`, tracker, AFK aliases/recarga/contexto, parche WebP).
- [ ] Commit, push, despliegue en `amateus`, `tg1`/`tg2` y pruebas reales en `120363431175089392@g.us`.

## Hallazgos etapa 9
- Baileys rc14 no reconoce `stickerPackMessage` en `getMediaType`; los atributos `mediatype` de los nodos `<enc>` y el tipo exterior quedan mal, por lo que el pack se reportaba enviado pero no aparecía. El parche idempotente queda en `scripts/patch-baileys.mjs`.
- PR #1561 usa finalmente `<packId>.webp` como tray icon con el cover WebP y confirma `/mms/sticker-pack` y `/mms/thumbnail-sticker-pack`; el thumbnail del pack conserva JPEG 252x252.
- `downloadMediaMessage` requiere `ctx` como 4.º argumento y llama `ctx.reuploadRequest(message)` con el mensaje completo; el fallback antiguo de `safeDownload` no recuperaba ubicaciones ni forzaba retry tras 404/410.
- El `append` de envíos propios se programa en `process.nextTick` antes de que resuelva la promesa de `sendMessage`; el tracker espera envíos pendientes para reconocerlos sin confundir mensajes del teléfono.
- `Browsers.android('Chrome')` en rc14 produce `['Chrome', 'Android', '']` y activa `Platform.ANDROID`; el valor por defecto de subbots se mantiene configurable con `SUBBOT_BROWSER`.

## Etapa 10 — Baileys 7.2.3 y vinculación por código (2026-12-16)
- [x] Actualizar `@whiskeysockets/baileys` a `7.2.3` exacto (`package.json`/`package-lock.json`) y mostrar la versión realmente instalada en `tensura:test status` (`baileys.version`).
- [x] En `core/subbots/manager.ts`, solicitar el código solo después de recibir `qr`/`pair-device`, con guardas de solicitud en curso, sin reintentos ante rechazo permanente y con mensajes de error claros mediante `core/pairing.ts`.
- [x] Persistir `browser` por sub bot en `core/subbots/store.ts` y `server/multiserver/remote-agent/protocol.ts`: nuevas vinculaciones usan Ubuntu, registros existentes sin campo conservan Android y el navegador sobrevive asignaciones/reinicios (superado en etapa 11: nuevas vinculaciones usan Android Phone).
- [x] En `index.ts`, usar Ubuntu para una vinculación principal nueva con marcador `tensura-browser.json` en la sesión, preservando Android para la sesión principal ya registrada; esperar QR antes de pedir código y mostrar rechazos de WhatsApp.
- [x] Pasar typecheck backend y pruebas locales existentes más `pairing-browser.test.ts` (normalización/persistencia de navegador, agente remoto, errores de vinculación, espera de QR, deduplicación y rechazo permanente).
- [x] Commit y push `6a78529`; desplegado en `amateus`, `tg1` y `tg2` con `npm install` actualizado y `baileys.version=7.2.3` verificado en `amateus` y en el paquete instalado de ambos nodos (`/.git/refs/heads/main` = `6a78529` en los tres).
- [x] Restaurar `AUTO_UPDATE_REPO=0` en `amateus` y `start.sh` de `tg1`/`tg2`; nodos online tras el reinicio (`Tg 1` 3/3 y `Tg2` 2/2 workers running).
- [ ] Probar re-vinculación real de un sub bot y confirmar visualmente el pack de stickers; sigue pendiente la notificación AFK con multimedia citada.

## Hallazgos etapa 10
- Baileys `7.2.3` valida `companion_hello` con `query`, revierte `creds.me`/`pairingCode` si WhatsApp rechaza y rechaza la promesa; aun así el código debe pedirse tras el evento `qr` (`pair-device`) y no con un temporizador a ciegas.
- `Browsers.android('Chrome')` en 7.2.3 usa platform ID experimental y el issue #3010 reporta fallos de vinculación/login; Ubuntu se usa solo para nuevas vinculaciones y Android se conserva para conexiones existentes.
- `7.2.3` reconoce `stickerPackMessage`/`audioStickerPackMessage` en `getEncMediaType` (no en `getMediaType`); el envío usa `relayMessage` con `additionalAttributes { type: 'media', mediatype: 'sticker_pack' }`, mientras el parche/chequeo existente detecta la cadena nativa y evita duplicarla.
- `makeWASocket` de 7.2.3 usa `autoConnect: true` por defecto y destruye el socket al cerrar emitiendo `connection.update`; el esquema de reconexión del manager sigue siendo compatible.

## Etapa 11 — Identidad Android Phone para vistas únicas (2026-12-16)
- [x] Confirmar que el fallo de `.ver` en sub bots (`No pude recuperar el archivo citado: El mensaje citado no incluye la clave del archivo multimedia.`) se debe a que WhatsApp no entrega `mediaKey`/contenido de vistas únicas a sesiones vinculadas como compañero web Ubuntu; la sesión principal Android sí funciona.
- [x] Revisar evidencia de issue #2930, PR #2201 y comentario confirmado con `@qadeerxd/baileys` rc18 para cuenta personal Android Companion; no instalar `arslanmd-baileys` (marcado malware) ni `@qadeerxd/baileys` (auto-follow del canal del mantenedor), solo replicar los parches mínimos.
- [x] Añadir `androidPhoneBrowser()` en `core/baileys.ts`: `['Chrome', 'Android', '15']`. Nuevos sub bots usan `android` por defecto; `SUBBOT_BROWSER` conserva overrides explícitos. `mainSessionBrowser()` usa Android Phone en nuevas sesiones y conserva Ubuntu si existe el marcador registrado.
- [x] Ampliar `scripts/patch-baileys.mjs` de forma idempotente: `getUserAgent` envía `device: 'Android'` cuando el navegador incluye `android`; `getCompanionWebClientType`/`getCompanionPlatformId` resuelven Android Companion a Chrome y el display de emparejamiento queda `Chrome (Android)`.
- [x] Pasar typecheck backend, `git diff --check`, `pairing-browser.test.ts` (espera `browser='android'`), nuevo `android-identity.test.ts` y las pruebas existentes `subbot-manager.test.ts`, `sticker-pack.test.ts`, `main-test-control.test.ts` y `regression-fixes.test.ts`.
- [x] Commit y push `3987430` (`fix(subbots): use Android Phone identity for view-once`); desplegado en `amateus`, `tg1` y `tg2` (`/.git/refs/heads/main` = `3987430` en los tres).
- [x] Verificar parche en producción: `amateus` main conectado con `baileys.version=7.2.3`; agentes de `tg1`/`tg2` registraron `identidad Android: aplicada` al iniciar workers y `companion-reg-client-utils.js` quedó con el parche. `AUTO_UPDATE_REPO=0` restaurado en `amateus`; no se modificaron `start.sh`, `Sessions/`, `database/` ni `.env`.
- [x] Verificar salud final (2026-12-16 14:15 UTC): `Tg 1` 9/9 workers y `Tg2` 5/5, `errors=0`; 11 asignaciones siguen en `error` (3+8) por la deshabilitación previa de WhatsApp. `main.connected=yes` y `baileys.version=7.2.3`.
- [ ] Re-vincular un sub bot que tenga `browser='ubuntu'` (los nuevos ya usan Android Phone) y probar en `120363431175089392@g.us` una vista única nueva citada con `.ver`.
- [ ] Completar las validaciones visuales pendientes del pack de stickers y del aviso AFK citando multimedia real.

## Hallazgos etapa 11
- El error no se origina en `ver.ts` ni en la caché local: WhatsApp no incluye `mediaKey` en el mensaje citado que recibe una sesión web-class; por eso la recuperación de `mediaLocation` no encuentra la clave.
- `Browsers.android('Chrome')` de 7.2.3 ya activa `Platform.ANDROID`, pero stock enviaba `device: 'Desktop'` y trataba el tuple Android como `OTHER_WEB_CLIENT`; el parche alinea dispositivo, client type, platform ID y display con la configuración Android Companion confirmada.
- Los sub bots existentes con `browser='ubuntu'` deben re-vincularse para adoptar Android; las sesiones antiguas sin campo `browser` ya usan Android. No se migraron sesiones ni se tocaron credenciales.

## Etapa 12 — Diagnóstico seguro de vinculación (2026-12-17)
- [x] Limpiar la configuración local de OpenCode: eliminar `wile`, `orbitx`, `orbix`, `cloudflare` y `ads`; conservar solo `amateus`, `tg1` y `tg2` sin modificar sus credenciales.
- [x] Añadir registro seguro de etapas de vinculación en `core/subbots/manager.ts`: `connect`, `socket-created`, `pair-device`, `qr-ready`, `code-request-attempt/ok/error`, `creds-update` (solo booleanos), notificaciones `link_code_companion_reg` (solo `stage` y nombres de campos), `pair-success`, `pair-new-login`, `login-success`, `stream-error` (código/motivo), `connection-open`, `complete-pairing`, cierres 515/401 y `pairing-failed`/`cancelada`.
- [x] Sanitizar los diagnósticos para no registrar teléfono, código de vinculación, QR, JIDs, tokens ni contenido de nodos; solo se emiten nombres de etapa/campo, booleanos y códigos.
- [x] Añadir hitos del worker (`created`, cambios de estado con booleanos `hasCode`/`hasQr`, `hook-completed`, `timeout`, `shutdown`, `failed`) en `server/multiserver/remote-agent/pair-worker.ts` y `pair-exit` con duración/código/señal en `agent.ts`.
- [x] Mejorar el mensaje de cierre 401 durante vinculación: ahora indica rechazo antes de completar (código 401 / motivo desconocido) en lugar de “La sesión fue cerrada desde WhatsApp.”; las sesiones ya vinculadas conservan su tratamiento.
- [x] Pasar typecheck backend (`tsc -p /data/data/com.termux/files/usr/tmp/opencode/tsconfig.tensura.json --noEmit`), prueba local `pairing-diagnostics.test.mts` (identidad Android, normalización, errores, etapas y redacción) y `git diff --check`.
- [x] Commit y push `5c4e0fb` (`fix(subbots): add safe pairing stage diagnostics`); desplegado en `tg1` y `tg2` vía reinicio con `start.sh` (`git pull --ff-only`), con `/.git/refs/heads/main` = `5c4e0fb` verificado en ambos y agentes iniciados a las 14:44 UTC (sin tocar `Sessions/`, `database/` ni `.env`).
- [ ] Solicitar un reintento de vinculación por código y analizar los logs de etapa para identificar si el fallo ocurre antes o después de `primary_hello`/`companion_finish`.
- [ ] Tras una vinculación estable, validar en `120363431175089392@g.us`: `.ver` con vista única citada, stickers de álbum y aviso AFK citando multimedia.

## Hallazgos etapa 12
- Fallos recientes del 17 dic (14:07–14:12 UTC): cinco intentos `method=code`, duración 11–32 s, cierre 401 `Stream Errored (unknown)` antes de `pair-success`, sin 515; el último estado remanente es `pair-1797516482542-1e33fd99.json`.
- La instalación de Baileys 7.2.3 ya contiene la corrección de `link_code_companion_reg` con `stage === 'primary_hello'` (PR #2872) y el issue #2832 fue cerrado; la causa del 401 propio queda pendiente de confirmar con las nuevas etapas.
- `getPairingCodePlatform(['Chrome','Android','15'])` devuelve `id=1` y display `Chrome (Android)` tras el parche; la siguiente prueba debe confirmar si la notificación llega con `primary_hello` y si `companion_finish` se envía antes del 401.

## Etapa 13 — Restauración rápida de workers tras reiniciar nodos (2026-12-17)
- [x] Diagnosticar la lentitud de restauración en `tg1`/`tg2` tras el reinicio: las sesiones contienen miles de archivos `device-list-*`; el controlador exportaba y reenviaba la sesión completa en cada reinicio del mismo nodo, tardando minutos por sub bot y dejando 14 asignaciones en `exited`.
- [x] Añadir ruta rápida en `MultiServerController.restartOnCurrent`: intentar `POST /assign` con el registro y la sesión local ya existente en el nodo (sin transferir la sesión); si el nodo no tiene la sesión, conservar el flujo anterior de exportación/sincronización como respaldo.
- [x] Extraer `buildAssignEnv` para compartir la normalización de variables entre la asignación normal y la restauración rápida; resetear `restartAttempts`/`nextRestartAt`/`lastError` al completar la restauración.
- [x] Pasar typecheck backend (`tsc -p /data/data/com.termux/files/usr/tmp/opencode/tsconfig.tensura.json --noEmit`), prueba local `pairing-diagnostics.test.mts` y `git diff --check`.
- [x] Commit, push y despliegue en `amateus` (`a9f7c4f`): actualización vía `AUTO_UPDATE_REPO=1` + reinicio y restauración de `AUTO_UPDATE_REPO=0`; `Sessions/`, `database/` y `.env` intactos.
- [x] Confirmar restauración: los 14 sub bots en `exited` volvieron a `running` en ~30 s usando la sesión local del nodo (9 en `Tg 1`, 6 en `Tg2`); los 9 en `error` permanente siguen retenidos con `held` y sin reintentos.
- [x] Verificar que los endpoints públicos responden 200 tras el despliegue: `https://tensura.raylais.cc.cd/health`, `/api/session`, `/panel` y `http://176.31.201.249:30010/health`; el `Error HTTP 520` no se reproduce y sigue pendiente reintentar la vinculación por código para capturar las etapas.
- [ ] Siguiente paso: pedir al usuario reintentar la vinculación por código y revisar `pair-start`/`pair-output`/`pair-exit` para confirmar la causa del 401 `unknown`; luego ejecutar las pruebas reales pendientes en `120363431175089392@g.us`.

## Etapa 14 — Vincular con Chrome web y reconectar con Android (2026-12-17)
- [x] Añadir `chromeWebBrowser()` en `core/baileys.ts` (`Ubuntu`/`Chrome`, identidad web) y `subBotSocketBrowser()` en `core/subbots/manager.ts`: con credenciales sin registrar se usa Chrome web; al reconectar con `registered=true` se usa la identidad configurada del sub bot (Android Phone por defecto).
- [x] En `index.ts`, `mainSessionBrowser()` usa Chrome web para una vinculación principal nueva y Android Phone para la sesión ya registrada (se conserva el marcador `ubuntu` legado).
- [x] Pasar typecheck backend (`tsc -p /data/data/com.termux/files/usr/tmp/opencode/tsconfig.tensura.json --noEmit`), prueba local `pairing-diagnostics.test.mts` (incluye `Chrome (Ubuntu)`, `id=1` y cambio web→Android según `registered`) y `git diff --check`.
- [x] Commit y push `aab27de` (`fix(pairing): use web Chrome for linking then switch to Android`); desplegado en `amateus` (vía `AUTO_UPDATE_REPO=1` + reinicio y restaurado a `0`), `tg1` y `tg2` (reinicio con `start.sh`); `/.git/refs/heads/main` = `aab27de` verificado en los tres.
- [x] Verificar tras el despliegue: `https://tensura.raylais.cc.cd/health` y `http://176.31.201.249:30010/health` responden 200; main conectado como Android; 15 workers `running` (9 en `Tg 1`, 6 en `Tg2`) y los 9 en `error` permanente siguen retenidos; `Sessions/`, `database/` y `.env` intactos.
- [ ] Solicitar un reintento de vinculación y confirmar en logs `socket-created browser=web-pairing registered=false`, luego `pair-success`/515 y reconexión `socket-created browser=android registered=true` hasta `complete-pairing-ok`.
- [ ] Tras una vinculación estable, validar en `120363431175089392@g.us`: `.ver` con vista única citada, stickers de álbum y aviso AFK citando multimedia.

## Hallazgos etapa 13
- La exportación completa de una sesión con miles de archivos pequeños bloquea la restauración secuencial del controlador; el nodo ya conserva `Sessions/SubBots/<sessionId>/creds.json` tras reiniciar, por lo que no hace falta reenviar la sesión para reiniciar en el mismo nodo.
- Durante la restauración lenta, el panel mostró `Error HTTP 520` desde el dominio público; `/health`, `/api/session` y `/panel` respondían 200 minutos después, sin reinicio del proceso principal ni nuevos eventos `pair-start`, así que la vinculación no llegó a iniciarse en el nodo.

## Hallazgos etapa 14
- El intento fallido del 17 dic 15:06 UTC (`acc-b93f9483b1e89dca`) llegó a `pair-success` y recibió `stream:error code=516` ~2.3 s después; Baileys 7.2.3 mapea 516 a 401, que el manager mostraba como rechazo genérico. La cuenta ya había vinculado antes con `browser='ubuntu'`, mientras que los intentos con identidad Android fallan tras `pair-success`.
- La vinculación con `Browsers.ubuntu('Chrome')` reporta `Chrome (Ubuntu)` con `id=1` en `getPairingCodePlatform`; al reiniciar tras el 515 con `creds.registered=true`, `subBotSocketBrowser()` devuelve `['Chrome','Android','15']` y el parche de identidad Android sigue activo.

## Etapa 15 — Recuperación automática de sesión principal y entrega del código (2026-12-19)
- [x] Diagnosticar con logs reales: el principal quedó offline porque las credenciales antiguas con `registered=true` recibían 401 `device_removed` y el proceso hacía `process.exit(1)` sin volver a pedir vínculo.
- [x] Añadir `phoneFromCreds()` y `clearPendingPairingCreds()` en `core/pairing.ts`; `cleanupIncompleteSession()` devuelve la pista del teléfono antes de borrar una sesión sin registrar y `connectionOptions(phoneHint)` retoma el modo código.
- [x] En `index.ts`, ante cierre 401/403 de una sesión registrada: extraer el teléfono de `creds.me`, borrar solo la sesión principal inválida y reintentar con Chrome web y código (o QR si `WA_CONNECTION_METHOD=qr`) sin salir del proceso; `pairingFailed` limpia la sesión incompleta y reintenta en 15 s. Eventos seguros añadidos: `pairing-start`, `pairing-ready`, `pairing-code-request`, `pairing-code`, `pairing-code-failed`, `pairing-failed`, `pairing-restart`, `session-reset`.
- [x] Corregir la causa raíz de que el código nunca se mostrara: Baileys rellena `creds.me` durante `requestPairingCode()` aunque `registered` siga en `false`; las guardas basadas en `sock.user?.id` descartaban el código tras generarlo y bloqueaban pedirlo en reconexiones. Ahora las guardas usan `registered` y se limpia el estado pendiente `me`/`pairingCode` al iniciar cada conexión sin registrar.
- [x] Pasar typecheck backend (`tsc -p /data/data/com.termux/files/usr/tmp/opencode/tsconfig.tensura.json --noEmit`), `pairing-diagnostics.test.mts` (incluye `phoneFromCreds` y `clearPendingPairingCreds`) y `git diff --check`.
- [x] Commit y push `db555c9` (`fix(pairing): auto-relink invalid main session with code`) y `93b51bb` (`fix(pairing): deliver main pairing code with pending creds`).
- [x] Desplegar `93b51bb` en `amateus` con `AUTO_UPDATE_REPO=1` + reinicio, verificar SHA `93b51bb47498` y restaurar `AUTO_UPDATE_REPO=0`; `Sessions/`, `database/` y `.env` preservados (solo se regeneró la sesión principal inválida).
- [x] Verificar en logs de `amateus` (16:33:50–51 UTC): `connecting` → `pairing-start` (Chrome web) → `pairing-ready` → `pairing-code-request` → `pairing-code`; el código de 8 dígitos se imprime solo en la consola del servidor y no queda en los logs de eventos.
- [ ] Usuario ingresa el código en WhatsApp (Dispositivos vinculados → Vincular con número de teléfono); si expira, el bot reconecta cada ~160 s y muestra un código nuevo en consola.
- [ ] Confirmar en logs `pair-success` → cierre 515 → reconexión con identidad Android Phone → `connection-open`, y ejecutar las pruebas reales pendientes en `120363431175089392@g.us`.
- [ ] Desplegar `db555c9`/`93b51bb` en `tg1` y `tg2` cuando termine la vinculación principal (cambios aditivos en `core/pairing.ts`; el flujo de subbots no se modificó en esta etapa).

## Hallazgos etapa 15
- El guard `sock.user?.id` era incorrecto para el flujo de vinculación: `requestPairingCode()` asigna `creds.me` antes de que WhatsApp confirme el vínculo, por lo que la promesa resolvía con el código y acto seguido se descartaba sin imprimirlo; además `creds.me` quedaba persistido y bloqueaba nuevos intentos.
- `useMultiFileAuthState` guarda `pairingCode`/`me` pendientes al recibir `creds.update`; limpiarlos al inicio de una conexión sin registrar evita que Baileys trate la conexión como pendiente de un código viejo.
- El cierre 408 tras ~160 s sin vincular es esperable; con la limpieza y las guardas corregidas, cada reconexión solicita e imprime automáticamente un código nuevo.

## Etapa 16 — Reenvío de texto, pack con enlace, página pública y .setot (2026-12-20)
- [x] Añadir `core/forwarded.ts` (`markForwardedText`, `patchSocketForwardMarking`) para marcar textos cortos del bot (≤1024 caracteres) como reenviados muchas veces desde `120363414217688890@newsletter` (constante fija): preserva citas/menciones (`contextInfo`/`mentionedJid`), no toca multimedia/captions, textos >1024, newsletters/estados ni `forwardedNewsletterMessageInfo` existente y es idempotente; integrado en `m.reply`/`m.send` y en los sockets principal y de sub bots junto a `trackOutgoingMessages`.
- [x] Forzar el enlace fijo del canal (`https://whatsapp.com/channel/0029VbDt0ID9Gv7YzDCsgW09`) en `packDescription` de todos los packs ordenados (`stickerPackDescription` en `core/stickerPack.ts`).
- [x] Corregir el pack desde álbum: `resolveAlbumMessages()` en `cmds/sticker/sticker.ts` espera brevemente (polling hasta 2.8 s) a que lleguen los hijos del álbum en upserts separados antes de decidir stickers individuales o pack; prioriza el álbum por `albumParentId` propio o citado.
- [x] Corregir `cmds/info/menu.ts`: se envía primero el texto y luego la multimedia sin caption (también con menú personalizado >1024); `menuStyle` clásico por defecto en principal y sub bots; se conservan estilos minimal/tarjetas.
- [x] Convertir la página de stickers en pública (`/panel/stickers`, alias `/stickers` → redirección): `POST /api/stickers/public` y `GET /api/stickers/public/:id` registrados antes de `requireSession`, sin login, CSRF, aprobación ni grupo; límite de solicitudes activas y throttle por IP; análisis simulado con delay 4.5–7 s (`STICKER_ANALYSIS_DELAY_MS` solo para pruebas), envío directo al canal y UI con pasos de análisis de contenido sin revelar que es simulado; eliminados `notifyStickerRequestGroup`, `approveStickerRequest`, `rejectStickerRequest`, `handleStickerGroupApproval` y el hook en `index.ts`; pedidos en `processing` se reanudan al iniciar el panel.
- [x] Añadir `raylaisUpload()` en `core/downloader.ts` (multipart `POST /api/cdnupload`, campo `file`, cabecera `x-api-key`, parseo `{success, result.url}`, errores 400/401/429/500 sin exponer la clave) y comando owner `cmds/owner/setot.ts`: `--baner` detecta imagen/video propio o citado, lo sube a Raylais y actualiza `menuGif`/`menuType`/`banner`; `--name <nombre>` actualiza `namebot`.
- [x] Reconstruir `web/dist` con Vite (instaladas dependencias web temporales) y pasar typecheck backend, typecheck web y `git diff --check`.
- [x] Pruebas locales nuevas en `/data/data/com.termux/files/usr/tmp/opencode/tensura-test/`: `forwarded.test.ts` (marcado, límites, citas/menciones, exclusión de multimedia/newsletters, idempotencia, parche de socket, `m.reply`/`m.send`), `sticker-pack-menu.test.ts` (enlace en pack, uploads `sticker-pack`/`thumbnail-sticker-pack`, espera de hijos de álbum, orden texto→media, estilos y >1024), `setot-raylais.test.ts` (multipart/errores contra servidor local, `--name`, detección de multimedia), `public-stickers.test.ts` (flujo HTTP público sin login/CSRF hasta `done`, envío al canal, validaciones y bundle sin “simulado”).
- [x] Commit `d770440` y push a `main`; desplegado en `amateus` (vía `AUTO_UPDATE_REPO=1` + reinicio, restaurado a `0`), `tg1` y `tg2` (reinicio con `start.sh` → `git pull --ff-only`); `/.git/refs/heads/main` = `d77044040ba0f45b2f9e1cba183152102e1db4e3` verificado en los tres; `Sessions/`, `database/`, `.env` y `start.sh` preservados.
- [x] Verificar tras el despliegue (2026-12-21 01:26–01:29 UTC): READY del principal y `main.connected=yes` con `baileys.version=7.2.3`; `Tg 1` 10/10 y `Tg2` 8/8 workers `running`, `errors=0` (7 y 9 asignaciones en `error` permanente por deshabilitación previa, retenidas); `/health`, `/panel/stickers` y bundle público 200/OK sin “simulado” y con “Analizando tu sticker”; `/api/stickers/public/:id` inexistente responde 404 sin login (admin sigue 401); en `120363431175089392@g.us`: `inject .menu` respondió texto clásico (ahora con `.setot`, 64 comandos) y luego video en ese orden, `inject .setot` mostró la ayuda correcta y `pack Prueba Etapa 16` se envió con `packDescription` con enlace.
- [ ] Pendiente de prueba real con participación del usuario en `120363431175089392@g.us`: (1) confirmar visualmente que las respuestas cortas del bot aparecen como “Reenviado muchas veces” desde el canal; (2) responder `.s` a un álbum real y verificar pack con enlace; (3) `.setot --baner` con imagen/video real (consume créditos Raylais) y `.setot --name`; (4) enviar un sticker real desde `/panel/stickers` (publica en el canal, no se ejecutó para no publicar una prueba).

## Hallazgos etapa 16
- El parche nativo de Baileys 7.2.3 (`getEncMediaType`) ya reconoce `stickerPackMessage`/`audioStickerPackMessage` como `sticker_pack`; el fallo de pack desde álbum encaja con hijos del álbum entregados en upserts separados (el primero veía `album.length=1` y enviaba sticker individual); la espera con settle de 350 ms agrupa los hijos antes de decidir `packMode`.
- La página pública no usa sesión ni CSRF y no debe mencionar simulación/aprobación; el análisis se percibe mediante pasos animados y el delay real del backend; los errores internos se ocultan al público con un mensaje genérico.
- `sharp` sigue sin cargar en Android arm64; los assets del pack se generan con `ffmpeg` (flujo ya existente). Las pruebas de `raylaisUpload` usan un servidor HTTP local y una clave ficticia, sin consumir créditos ni tocar la clave real.
- El bundle público contiene la frase “Ya no requieren aprobación manual” solo en la vista de administración (`Admin.tsx`, tras login); la página pública `/panel/stickers` no menciona aprobación ni simulación.
- En producción el menú clásico del principal se ve como `╭─〔 TENSURAWA 〕` (nombre de la cuenta) y el orden verificado por el control de consola fue texto (`extendedTextMessage` con el menú) seguido de `videoMessage`; `inject .setot` mostró la ayuda del comando y `pack Prueba Etapa 16` se envió correctamente al grupo de pruebas.

## Etapa 17 — Menú combinado y entrega real de packs (2026-12-21)
- [x] Diagnosticar el rechazo de packs: `tensura:test pack` (`3EB05B8CDB7FA2211D9EE3`) y el intento desde álbum (`3EB0DFC0F0DED585FC933C`) recibieron `smax-invalid (479)` ~120 ms después; `relayMessage()` no esperaba ACK y reportaba éxito falso.
- [x] Corregir `core/stickerPack.ts`: quitar `mediatype` del atributo de `<message>` (Baileys ya lo envía en `<enc>`), añadir `messageContextInfo.messageSecret`, esperar ACK del servidor con `awaitServerAck: true` y propagar el error con el código; poner el enlace fijo tanto en `caption` como en `packDescription`.
- [x] Corregir `scripts/patch-baileys.mjs`: detectar el bloque `getMediaType` real (`else if (message.stickerPackMessage)`) para no saltar el parche cuando `getEncMediaType` ya contiene `sticker_pack`.
- [x] Cambiar `cmds/info/menu.ts` a envío combinado: multimedia con el texto como `caption` en un solo mensaje (clásico/minimal/tarjetas/personalizado); si supera 1024 caracteres, el caption lleva el primer tramo y el resto se continúa como texto; si falla la multimedia, se envía el texto completo como respaldo; se conservan detección de tipo, fallback video→imagen→banner y estilos.
- [x] Actualizar pruebas locales `sticker-pack-menu.test.ts`: caption y descripción con enlace, payload final del relay, `messageSecret`, `awaitServerAck`, rechazo 479, menú combinado corto/largo, tarjetas, minimal y fallback sin multimedia.
- [x] Pasar typecheck backend, las cuatro pruebas locales (`forwarded`, `setot-raylais`, `public-stickers`, `sticker-pack-menu`) y `git diff --check`.
- [ ] Commit, push, despliegue en `amateus`, `tg1` y `tg2`, y verificación real en `120363431175089392@g.us` (pack directo, pack citando álbum y `.menu` combinado).

## Hallazgos etapa 17
- El servidor rechazaba el sobre del pack por el atributo extra `mediatype` en `<message>`; el contenido del pack viaja cifrado de extremo a extremo, así que el fallo era del stanza y no del ZIP ni de los stickers.
- Sin `awaitServerAck`, `relayMessage()` resolvía antes de que llegara el ACK de error; por eso el control reportaba “pack enviado” aunque WhatsApp lo hubiera descartado.
- Los captions de multimedia en WhatsApp están limitados a 1024 caracteres; el menú clásico completo (64 comandos) ronda 2371, por lo que se divide en caption + continuación de texto en lugar de volver a enviar texto y multimedia por separado.
- `patch-baileys.mjs` hacía un early-return con la subcadena `return 'sticker_pack'` presente ya en `getEncMediaType`, dejando `getMediaType` sin el caso `stickerPackMessage`; ahora se parchea correctamente aunque el envío también fija `type: 'media'`.

## Etapa 18 — Descargador Youtube/SaveTube como primer proveedor de play (2026-12-23)
- [x] Añadir `core/youtube.ts` con la clase `Youtube` (SaveTube, desencriptación AES-128-CBC, formatos 360/720, descarga en buffer y conversión a audio MP3) y `core/youfetch.ts` con `YouFetch.extractVideoId`, `toSize`, `checkMp4` y `toAudio` (ffmpeg/libmp3lame). Se adaptó el import `./main.js` del script original a `./youfetch.ts` porque el repositorio no tiene `main.js`.
- [x] Integrar `Youtube` como primer proveedor de `youtubeDownloadSources()` en `core/downloader.ts` para audio y video antes de Raylais y Loader.to; el resultado incluye `buffer` directo, respeta `DOWNLOAD_MAX_MB`, informa `YouTube (SaveTube)` y cae a los proveedores existentes si falla. `cmds/dow/play.ts` acepta `source.buffer` y mantiene el fallback por URL.
- [x] Pruebas locales: typecheck backend, `youtube-play.test.ts` (extracción de ID, validación MP4, conversión MP3 real con ffmpeg, prioridad de `Youtube` y metadatos del proveedor), suite previa (`forwarded`, `setot-raylais`, `public-stickers`, `sticker-pack-menu`) y `git diff --check`.
- [x] Verificación local real con `dQw4w9WgXcQ`: video 720p de 20.11 MB y audio 128 kbps de 3.25 MB vía SaveTube; flujo completo `play` + selección `aud` usando el nuevo proveedor sin fallback envió el MP3 de 3.25 MB.
- [x] Commit `e66ac60`, push y despliegue en `amateus` (vía `AUTO_UPDATE_REPO=1` + reinicio, restaurado a `0`), `tg1` y `tg2` (reinicio con `start.sh` → `git pull --ff-only`); `/.git/refs/heads/main` = `e66ac60c3d9d8380b3b6095714fa236933c45b3f` verificado en los tres; `Sessions/`, `database/`, `.env` y `start.sh` preservados.
- [x] Verificar producción tras el despliegue: `/health` público y por IP responden 200; `tensura:test status` confirma principal conectado y `tensura:test nodes` muestra `Tg 1` y `Tg2` online con `errors=0` y workers `running` 6/6 y 5/5.
- [x] Prueba real en `120363431175089392@g.us`: `tensura:test inject .play https://www.youtube.com/watch?v=dQw4w9WgXcQ` mostró la tarjeta; `aud` citado descargó por `YouTube (SaveTube)` un MP3 128 kbps de 3.3 MB (`3EB05C6D54BD935E5D821F`) y `vid` citado envió un `videoMessage` 720p (`3EB003BFB5F7F7E0DE657C`), sin fallback a Raylais/Loader.to.

## Hallazgos etapa 18
- El script original importaba `YouFetch` desde `./main.js`; no existía en el repositorio. Se implementó el auxiliar en `core/youfetch.ts` con las cuatro operaciones usadas (`extractVideoId`, `toSize`, `checkMp4`, `toAudio`) y se conservó el resto del script con cambios mínimos de tipado.
- La disponibilidad de formatos de SaveTube depende del video: un video antiguo de prueba (`jNQXAC9IVRw`) solo ofrecía 240p/144p y el script (360/720) devolvía error; con `dQw4w9WgXcQ` funcionaron 360p/720p y el flujo continuó sin fallback. Si el nuevo proveedor falla, `youtubeDownloadSources()` sigue intentando Raylais y Loader.to.
- El proveedor devuelve el `Buffer` ya descargado; `youtubePlayResult()` valida el límite de tamaño antes de entregarlo a `play`, que ya no vuelve a descargar la URL. La conversión de audio usa `ffmpeg` del sistema, disponible en Termux y en producción por el flujo de stickers.
- En producción (`e66ac60`), la prueba real del grupo de pruebas confirmó el orden tarjeta → `aud`/`vid`, el caption con `Fuente: YouTube (SaveTube)` y el envío de audio MP3 de 3.3 MB y video MP4 desde el `buffer` del nuevo proveedor; los nodos `tg1`/`tg2` solo reiniciaron con `start.sh` y `git pull --ff-only`, sin tocar sesiones ni datos.

## Etapa 19 — Comando tt con API SnapTik de Raylais (2026-12-25)
- [x] Reescribir `cmds/dow/tiktok.ts` para usar `raylais('/api/snaptik', { url })` en lugar de Evogb; la clave y URL base salen de `settings.ts` (`RAYLAIS_API_KEY` / `api.raylais.url`), sin incluir claves en el código ni en la documentación.
- [x] Mapear la respuesta SnapTik: video con `downloads.no_watermark` y respaldo `downloads.watermark`; audio con `downloads.mp3` y respaldo `data.audio`, y si ambos fallan extrae MP3 del video con `extractAudioMp3`; publicaciones de fotos con `photos` (hasta 10 imágenes); caption con `author.nickname`/`username` y `stats` (`plays`, `likes`, `comments`, `shares`); errores de Raylais mostrados al usuario.
- [x] Pruebas locales nuevas en `/data/data/com.termux/files/usr/tmp/opencode/tensura-test/tiktok-raylais.test.mts` con servidor HTTP local simulado (cabecera `x-api-key`, endpoint/query, video, audio, fallback ffmpeg real, fallback watermark, fotos, error 429 con mensaje de la API, errores 400/404/429/502/504 sin JSON, enlace sin protocolo normalizado y enlace inválido); typecheck backend y `git diff --check` pasados.
- [x] Commit `6212181`, push y despliegue en `amateus` (vía `AUTO_UPDATE_REPO=1` + reinicio, restaurado a `0`), `tg1` y `tg2` (reinicio con `start.sh` → `git pull --ff-only`); `/.git/refs/heads/main` = `62121819c5810bc9fd58518dad84d2220ed1752a` verificado en los tres; `Sessions/`, `database/`, `.env` y `start.sh` preservados.
- [x] Verificar producción tras el despliegue: `/health` público y por IP responden 200; `tensura:test status` confirma principal conectado y `tensura:test nodes` muestra `Tg 1` y `Tg2` online con `errors=0` y workers `running` 9/9.
- [x] Prueba real en `120363431175089392@g.us`: `.tt https://vt.tiktok.com/ZSGGdsxf4/` envió status, borró el status y entregó video (`3EB0D0D15275D51AD2A8D9`); `.tta https://vt.tiktok.com/ZSGGdsxf4/` entregó audio (`3EB036FE9667EDC20C9FC9`) con caption de autor/estadísticas; `.tt vt.tiktok.com/ZSGGdsxf4/` sin protocolo y `.tt https://www.tiktok.com/@tiktok/video/7106594312292453675` completa entregaron video (`3EB09BEE0E60602E6A407A`, `3EB0EC11A097EC0794B585`); además un usuario real envió `.tt https://vt.tiktok.com/ZStesYmxT/` y el bot entregó video (`3EB0DEFB25D40D0ED54B05`).

## Hallazgos etapa 19
- La API SnapTik devuelve los enlaces en `data.downloads.no_watermark`, `data.downloads.watermark`, `data.downloads.mp3` y `data.audio`, con autor en `data.author.username`/`nickname` y estadísticas en `data.stats`; el comando ahora acepta también enlaces sin protocolo y publicaciones de fotos.
- Los enlaces de descarga de SnapTik son temporales; el comando intenta primero la mejor variante y luego sus respaldos antes de extraer audio localmente con `ffmpeg`.
- El comando valida el host de TikTok, normaliza enlaces sin protocolo a `https://` antes de llamar a la API y traduce los estados documentados (400/404/429/502/504) a mensajes claros cuando la API no devuelve un mensaje propio.
