# Instrucciones permanentes del proyecto Tensura

## Objetivo actual
Corregir y probar en producción, sin perder sesiones ni datos:

1. `.ver`: falla con `No valid media URL or directPath present in message` al recuperar un archivo citado.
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
- Commit desplegado actualmente en `amateus`: `2cfb48e` (SHA `2cfb48ede679f08e74cefaa9710bf533d7a29848`); `tg1`/`tg2` están en `39964d5` (`39964d5983804865ec8c0232165f97142c93e275`) porque los commits posteriores solo cambian el control del bot principal. `AUTO_UPDATE_REPO=0` restaurado.
- Estado de nodos verificado con `tensura:test nodes`: `Tg 1` y `Tg2` online (`maxBots=20`), 16 subbots running (9+7), 0 errores de workers y 10 asignaciones en `error` (3+7) con `WhatsApp deshabilitó el sub bot y requiere volver a vincularlo.`
- Consola de pruebas (`tensura:test`) operativa en producción; AFK y `inject .ver` sin cita ya probados. Falta probar en `120363431175089392@g.us` `.ver` con multimedia citada real y `.s` con un álbum real; la caché reciente se pierde en cada reinicio.
- `npm run check` completo falla por dependencias web ausentes (`react`, `vite`, `@vitejs/plugin-react`); el typecheck del backend sí debe pasar.
- Pruebas locales: `/data/data/com.termux/files/usr/tmp/opencode/tensura-test/test.ts`.
