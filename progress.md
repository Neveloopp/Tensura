# Progreso de correcciones Tensura

Actualizado: 2026-12-15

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
- [ ] Desplegar candidato o probar en grupo de pruebas con el subbot indicado.
- [ ] Probar `.ver` con imagen/video citado y view-once.
- [ ] Probar `.s` respondiendo al álbum `3EB005ECC6750FF6D56F90` en `120363431175089392@g.us`.
- [ ] Probar AFK: activar con motivo arbitrario, responder a mensaje suyo, escribir desde su cuenta y verificar auto-off.

## Etapa 6 — Commit, push y despliegue
- [ ] Commit y push a `main`.
- [ ] Respaldar si corresponde y desplegar en `amateus`, `tg1`, `tg2`.
- [ ] Verificar salud, conexión, nodos/subbots y logs.
- [ ] Restaurar configuración temporal y limpiar archivos temporales.
- [ ] Actualizar `progress.md` y resumen final.

## Hallazgos
- `cmds/owner/ver.ts` usa `sock`/`m.quoted`; `safeDownload` en `core/message.ts` lanza el error de `downloadMediaMessage` si el objeto citado no contiene URL/directPath. La causa exacta está en `downloadContentFromMessage` (`messages-media.js:422`) cuando `quotedMessage` llega sin `url` ni `directPath`; antes solo se cacheaban view-once. Se añadió `core/mediaCache.ts` (24 h, 3000 entradas) para conservar el mensaje multimedia original por `stanzaId` y usarlo en `smsg`.
- `core/album.ts` solo registraba asociaciones con `messageAssociation.associationType === 1` y `parentMessageKey.id`; la clave compuesta del padre no coincidía con el ID crudo citado, la caché expiraba a los 10 min y el manager de subbots descartaba `messages.upsert` tipo `append` (historial). Se canonicalizó por ID crudo del padre, se amplió TTL a 24 h, se desenvuelven wrappers `associatedChildMessage` y se cachean álbumes también en `append`.
- `core/utils.ts` ahora desenvuelve `associatedChildMessage`; se añadió resolución inversa PN→LID para alias de AFK.
- `cmds/sticker/sticker.ts` depende de `quoted.album` o `m.album`; si el registro falla, responde “Envía una imagen o video...”.
- `core/afk.ts` retornaba inmediatamente si `raw.key.fromMe`, por lo que no detectaba mensajes propios para quitar AFK; tampoco resolvía el participante citado de `@lid` a JID real antes de buscar AFK. Ahora compara alias LID/PN/grupo, avisa en citas aunque no haya texto, limpia AFK con cualquier mensaje y resuelve `fromMe` propio. `cmds/otros/afk.ts` solo interpreta controles (`off`/`no`/`quitar`/`status`) si son una sola palabra, permitiendo motivos que empiezan por esas palabras; `setAfk` ya no recorta el motivo a 180 caracteres.
- Pruebas locales añadidas en `/data/data/com.termux/files/usr/tmp/opencode/tensura-test/test.ts`; pasan junto con typecheck backend y `git diff --check`.
