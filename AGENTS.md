# Instrucciones permanentes del proyecto Tensura

## Objetivo actual
Corregir y probar en producción, sin perder sesiones ni datos:

1. `.ver`: en sub bots, WhatsApp no entrega `mediaKey` de vistas únicas a sesiones web Ubuntu; se usa Android Phone y falta validar la re-vinculación y una vista única citada real.
2. `.s` (stickers): al responder a un álbum debe convertir todas sus imágenes/videos en stickers, no pedir una sola imagen/video.
3. `.afk`:
   - Al responder a un mensaje del usuario AFK debe avisar que está ausente.
   - Al enviar el usuario un mensaje debe quitarse el AFK de inmediato.
   - Debe aceptar cualquier motivo sin restricciones.
4. Investigar también en GitHub (Baileys/WhatsApp) cuando corresponda.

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
- Etapa 13 (2026-12-17): restauración rápida de sub bots en el mismo nodo usando la sesión local del nodo (`restoreOnNodeFromLocalSession`) tras detectar que la sincronización completa de sesiones con miles de archivos tardaba minutos por sub bot; desplegado `a9f7c4f` en `amateus` y verificados 15 workers `running` (9 en `Tg 1`, 6 en `Tg2`) con los 9 `error` permanente retenidos.
- Etapa 12 (2026-12-17): diagnóstico seguro de etapas de vinculación en manager/worker/agente y mensaje específico para cierre 401 durante vinculación; MCPs no usados (`wile`, `orbitx`, `orbix`, `cloudflare`, `ads`) eliminados de la configuración local. Desplegado `5c4e0fb` en `tg1` y `tg2`; pendiente reintentar vinculación para analizar las etapas capturadas.
- Commit desplegado (código): `a9f7c4f` (`fix(multiserver): restore same-node workers from local session`) en `amateus`; agentes `tg1`/`tg2` en `5c4e0fb` (`fix(subbots): add safe pairing stage diagnostics`). `AUTO_UPDATE_REPO=0` restaurado en `amateus` y `start.sh` de `tg1`/`tg2` sin cambios. Tras el reinicio del 17 dic, 15 sub bots quedaron `running` (9 en `Tg 1`, 6 en `Tg2`) y 9 en `error` permanente retenidos.
- Etapa anterior: `6a78529` actualizó Baileys a `7.2.3`, pidió códigos tras `qr`/`pair-device` y añadió `browser` por sub bot; `tensura:test status` confirma `baileys.version=7.2.3`.
- Estado actual (2026-12-16 14:15 UTC): `main` conectado con `baileys.version=7.2.3`; `Tg 1` online con 9/9 workers y `Tg2` con 5/5, 0 errores de workers; 11 asignaciones (3+8) siguen en `error` por `WhatsApp deshabilitó el sub bot y requiere volver a vincularlo.` y no se tocaron sus sesiones.
- Pendiente principal: re-vincular un sub bot con `browser='ubuntu'` (los nuevos ya usan Android Phone) y probar `.ver` con una vista única citada en `120363431175089392@g.us`; también faltan las validaciones visuales del pack y el aviso AFK citando multimedia.
- `npm run check` completo falla por dependencias web ausentes (`react`, `vite`, `@vitejs/plugin-react`); el typecheck del backend sí debe pasar.
- Pruebas locales: `/data/data/com.termux/files/usr/tmp/opencode/tensura-test/test.ts`, `pairing-browser.test.ts`, `android-identity.test.ts`; compartidas en `/data/data/com.termux/files/usr/tmp/opencode/regression-test/regression-fixes.test.ts`.
