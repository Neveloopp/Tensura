# Instrucciones permanentes del proyecto Tensura

## Objetivo actual
Corregir y probar en producción, sin perder sesiones ni datos:

1. `.ver`: en sub bots, WhatsApp no entrega `mediaKey` de vistas únicas a sesiones web; se vincula con Chrome web y se reconecta con Android Phone (`aab27de`). El principal ya está vinculado y conectado (`main.connected=yes`, `READY` el 2026-12-21 01:26 UTC); falta probar una vista única citada real en `120363431175089392@g.us`.
2. `.s` (stickers): al responder a un álbum debe convertir todas sus imágenes/videos en stickers, no pedir una sola imagen/video.
3. `.afk`:
   - Al responder a un mensaje del usuario AFK debe avisar que está ausente.
   - Al enviar el usuario un mensaje debe quitarse el AFK de inmediato.
   - Debe aceptar cualquier motivo sin restricciones.
4. Investigar también en GitHub (Baileys/WhatsApp) cuando corresponda.
5. Etapa 16 (2026-12-20, desplegada `d770440` el 2026-12-21): mensajes cortos del bot marcados como reenviados muchas veces desde `120363414217688890@newsletter`; enlace fijo del canal en `packDescription` de los packs; pack desde álbum esperando hijos en upserts separados; menú clásico por defecto enviando texto antes que GIF; página pública `/panel/stickers` con análisis de contenido simulado con delay, sin login/aprobación, envío directo al canal y sin revelar que es simulado; `.setot --baner` (sube imagen/video a Raylais) y `--name`. Verificado en producción: salud, nodos (`Tg 1` 10/10, `Tg2` 8/8, `errors=0`), orden texto→video de `.menu`, ayuda de `.setot`, pack de prueba y página pública sirviendo el bundle nuevo. Pendiente pruebas reales con el usuario en `120363431175089392@g.us`: confirmar reenvío visible, pack desde álbum real, `.setot --baner`/`--name` y envío real desde la página pública (publica en el canal).
6. Etapa 17 (2026-12-21): corregido rechazo `479 smax-invalid` de packs (atributo `mediatype` extra en `<message>`, `messageSecret`, ACK con `awaitServerAck`), enlace fijo en `caption` y `packDescription`, parche `getMediaType` de Baileys y `.menu` combinado con multimedia + caption (continuación de texto si supera 1024). Pendiente verificar entrega real del pack y menú tras desplegar.

## Datos de prueba
- Grupo exclusivo para pruebas: `120363431175089392@g.us`.
- Todas las pruebas reales por WhatsApp deben hacerse en ese grupo.
- Ejemplo real de mensaje padre de álbum:
  - key: `remoteJid=120363431175089392@g.us`, `fromMe=false`, `id=3EB005ECC6750FF6D56F90`, `participant=18241430777894@lid`
  - `mtype=albumMessage`
  - `msg=AlbumMessage {}` (vacío)
  - `album=[]`, `albumParentId=''`
- El álbum puede representarse por un mensaje padre `albumMessage` vacío; verificar los campos reales de los hijos antes de corregir.

## Flujo de trabajo obligatorio
- Trabajar por etapas y actualizar `progress.md` después de cada etapa para conservar contexto tras reinicios.
- Antes de tocar código, reproducir/entender con datos reales y revisar documentación/foros de Baileys.
- Mantener `database/`, `Sessions/` y `.env` intactos en producción.
- No exponer tokens, claves ni sesiones en respuestas o archivos.
- Verificar con typecheck, pruebas locales y luego prueba real únicamente en el grupo de pruebas.
- Hacer commit y push solo después de que las pruebas locales pasen; desplegar después en `amateus`, `tg1` y `tg2` preservando sesiones/datos.
- Restaurar cualquier variable/CMD temporal de despliegue (`CMD_RUN`, `AUTO_UPDATE_REPO=0`) y eliminar scripts temporales.

## Historial reciente
- Etapa 17 (2026-12-21): packs rechazados con `479 smax-invalid` por `mediatype` extra en `<message>` y falta de ACK; ahora `core/stickerPack.ts` envía solo `type: 'media'` (Baileys pone `mediatype="sticker_pack"` en `<enc>`), añade `messageContextInfo.messageSecret`, espera ACK (`awaitServerAck`) y pone el enlace fijo en `caption` y `packDescription`; `scripts/patch-baileys.mjs` parchea de verdad `getMediaType`; `.menu` envía multimedia con el texto como caption (si >1024, caption + continuación de texto; si falla la multimedia, texto completo); pruebas locales actualizadas y pasadas.
- Etapa 16 (2026-12-20): añadido `core/forwarded.ts` y parcheo de sockets principal/sub bots para marcar textos cortos como reenviados desde `120363414217688890@newsletter` (sin tocar multimedia ni >1024); `core/stickerPack.ts` fuerza el enlace fijo del canal en `packDescription`; `cmds/sticker/sticker.ts` espera hijos de álbum en upserts separados; `cmds/info/menu.ts` envía texto antes que GIF con clásico por defecto; página pública de stickers con endpoints `/api/stickers/public` sin login/CSRF/aprobación y análisis simulado con delay; `raylaisUpload()` y comando owner `setot` (`--baner`, `--name`); `web/dist` reconstruido; pruebas locales `forwarded.test.ts`, `sticker-pack-menu.test.ts`, `setot-raylais.test.ts` y `public-stickers.test.ts` en `/data/data/com.termux/files/usr/tmp/opencode/tensura-test/`. Desplegado `d770440` en `amateus` (`AUTO_UPDATE_REPO=0` restaurado), `tg1` y `tg2` (`start.sh`); nodos online y `.menu` texto→video, `.setot` y pack verificados en el grupo de pruebas. Pendientes pruebas reales con usuario: reenvío visible, pack desde álbum, `.setot --baner/--name` y envío real en la página pública.
- Etapa 15 (2026-12-19): recuperación automática del principal ante 401/403 (`session-invalid` → borrar solo sesión principal → reintentar con Chrome web y código) y corrección de la entrega del código: las guardas con `sock.user?.id` descartaban el código porque Baileys asigna `creds.me` durante `requestPairingCode()`; ahora se usa `registered` y se limpia `me`/`pairingCode` pendiente al iniciar una conexión sin registrar (`core/pairing.ts`, `clearPendingPairingCreds`). Desplegado `93b51bb` en `amateus` (log `pairing-code` confirmado a las 16:33:51 UTC; `AUTO_UPDATE_REPO=0` restaurado). Pendiente: usuario ingresa el código de la consola → verificar `pair-success`/515/Android/`connection-open` → pruebas reales en `120363431175089392@g.us`; desplegar `db555c9`/`93b51bb` en `tg1`/`tg2` tras vincular.
- Etapa 14 (2026-12-17): vinculación con identidad Chrome web (`Ubuntu`/`Chrome`) y reconexión automática a Android Phone cuando las credenciales ya están registradas (`subBotSocketBrowser` y `mainSessionBrowser`); desplegado `aab27de` en `amateus`, `tg1` y `tg2` (`AUTO_UPDATE_REPO=0` restaurado), main conectado y 15 workers `running` (9 + 6) con 9 retenidos. Pendiente reintento de vinculación y pruebas reales en el grupo de pruebas.
- Etapa 13 (2026-12-17): restauración rápida de sub bots en el mismo nodo usando la sesión local del nodo (`restoreOnNodeFromLocalSession`) tras detectar que la sincronización completa de sesiones con miles de archivos tardaba minutos por sub bot; desplegado `a9f7c4f` en `amateus` y verificados 15 workers `running` (9 en `Tg 1`, 6 en `Tg2`) con los 9 `error` permanente retenidos.
- Etapa 12 (2026-12-17): diagnóstico seguro de etapas de vinculación en manager/worker/agente y mensaje específico para cierre 401 durante vinculación; MCPs no usados (`wile`, `orbitx`, `orbix`, `cloudflare`, `ads`) eliminados de la configuración local. Desplegado `5c4e0fb` en `tg1` y `tg2`; pendiente reintentar vinculación para analizar las etapas capturadas.
- Commit desplegado (código): `aab27de` (`fix(pairing): use web Chrome for linking then switch to Android`) en `amateus`, `tg1` y `tg2`. `AUTO_UPDATE_REPO=0` restaurado en `amateus` y `start.sh` de `tg1`/`tg2` sin cambios. Tras el reinicio del 17 dic, 15 sub bots quedaron `running` (9 en `Tg 1`, 6 en `Tg2`) y 9 en `error` permanente retenidos.
- Etapa anterior: `6a78529` actualizó Baileys a `7.2.3`, pidió códigos tras `qr`/`pair-device` y añadió `browser` por sub bot; `tensura:test status` confirma `baileys.version=7.2.3`.
- Estado actual (2026-12-17 15:40 UTC): `aab27de` desplegado en `amateus`, `tg1` y `tg2`; `main` conectado como Android; `Tg 1` con 9 workers `running`, `Tg2` con 6, y 9 asignaciones en `error` por `WhatsApp deshabilitó el sub bot y requiere volver a vincularlo.` retenidas sin tocar sus sesiones.
- Pendiente principal: reintentar una vinculación de sub bot y confirmar en logs el paso `web-pairing` → 515 → `browser=android registered=true`; después probar `.ver` con una vista única citada en `120363431175089392@g.us`; también faltan las validaciones visuales del pack y el aviso AFK citando multimedia.
- `npm run check` completo falla por dependencias web ausentes (`react`, `vite`, `@vitejs/plugin-react`); el typecheck del backend sí debe pasar.
- Pruebas locales: `/data/data/com.termux/files/usr/tmp/opencode/tensura-test/pairing-diagnostics.test.mts` (diagnóstico de vinculación, identidad web/Android); compartidas en `/data/data/com.termux/files/usr/tmp/opencode/regression-test/regression-fixes.test.ts`.
