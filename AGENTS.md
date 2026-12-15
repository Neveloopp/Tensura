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
- Commit desplegado actualmente en `amateus`, `tg1` y `tg2`: `24fdbec` (SHA `24fdbecec4b26c49177aef700c84d08681ce8561`), desplegado el 2026-12-15.
- Despliegue verificado: main conectado, 2 nodos online, 17 subbots running y 11 retenidos por deshabilitación permanente de WhatsApp (10 ya retenidos antes del reinicio). `AUTO_UPDATE_REPO=0` restaurado en `amateus`.
- Pruebas reales de `.ver`, `.s` y AFK aún pendientes en `120363431175089392@g.us`.
- `npm run check` completo falla por dependencias web ausentes (`react`, `vite`, `@vitejs/plugin-react`); el typecheck del backend sí debe pasar.
- Pruebas locales: `/data/data/com.termux/files/usr/tmp/opencode/tensura-test/test.ts`.
