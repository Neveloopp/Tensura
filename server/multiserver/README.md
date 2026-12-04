# Tensura Multi-Server

Mini proyecto para repartir sub bots entre varios servidores tipo Pterodactyl sin cargar todo en el servidor principal.

La idea es tener un **controlador** en el servidor principal y un **agente** en cada servidor remoto. El agente abre un puerto con token, reporta CPU/RAM/carga y levanta los sub bots que el controlador le asigna.

```text
Servidor principal
  controller.ts
    |  WebSocket: heartbeat y estado en tiempo real
    |  HTTP + token: assign / stop / restart / drain
    v
Servidor Pterodactyl 1            Servidor Pterodactyl 2
  remote-agent/agent.ts --port 4100  remote-agent/agent.ts --port 4100
    |                                 |
    +-- worker del sub bot            +-- worker del sub bot
```

## Archivos

- `remote-agent/`: paquete autónomo que se copia al servidor remoto para simulación. Incluye su propio `package.json`, `package-lock.json`, `tsconfig.json`, `.env.example`, README y dependencias.
- `remote-agent/agent.ts`: mini servidor HTTP/WebSocket de cada nodo.
- `remote-agent/protocol.ts`: tipos, token, validaciones, cálculo de recursos y bundles de sesión.
- `remote-agent/store.ts`: persistencia de la identidad y token del agente.
- `remote-agent/resources.ts`: muestreo de CPU, RAM, disco y carga.
- `remote-agent/worker.ts`: worker simulado. No conecta WhatsApp; el agente reporta `realBots=false`.
- `remote-agent/subbot-worker.ts`: adaptador para cargar el manager real desde `MULTISERVER_BOT_ROOT`.
- `controller.ts`: controlador del servidor principal, CLI, heartbeat, sincronización de sesiones, auto-importación y rebalanceo.
- `store.ts`: persistencia de nodos y asignaciones del controlador.
- `service.ts`: arranque y parada del controlador junto con Tensura.
- `subbot-worker.ts`: adaptador local para arrancar un sub bot con el manager del repo principal.

## Seguridad

- El token es **obligatorio** en todas las peticiones HTTP y en el handshake WebSocket.
- Cada agente genera un token si no se le pasa uno y lo guarda en `database/multiserver-agent.json` con permisos `600`.
- El token del controlador se guarda en `database/multiserver.json`; no lo subas a Git.
- El agente escucha HTTP normal. Usa siempre TLS/proxy inverso o una VPN; **no expongas HTTP sin TLS a Internet**. El controlador necesita `--secure` si el proxy termina TLS.
- El token viaja en la URL del WebSocket porque es la forma más compatible; si usas un proxy, evita registrar query strings en logs.
- Usa un token distinto por servidor y rótalos si se filtran.

## Inicio rápido

En el servidor principal, instala las dependencias del bot:

```bash
npm install
```

Para **simular** el reparto, copia la carpeta `remote-agent` al servidor remoto y ejecuta dentro:

```bash
npm install
npm start -- \
  --host 0.0.0.0 \
  --port 4100 \
  --name node-1 \
  --max-bots 10 \
  --reserve-mem-mb 512 \
  --max-load-per-core 1.2
```

El paquete standalone solo sirve para simulación: no incluye el bot completo ni `core/subbots/manager.ts`, por lo que reporta `realBots=false`.

Para **sub bots reales**, el nodo remoto necesita una copia completa del bot con sus dependencias (`npm install`) y ejecutar el agente desde esa copia:

```bash
npm install
MULTISERVER_BOT_ROOT=/opt/tensura \
MULTISERVER_TOKEN=TOKEN \
node --import tsx server/multiserver/remote-agent/agent.ts \
  --host 0.0.0.0 \
  --port 4100 \
  --name node-1 \
  --max-bots 10 \
  --reserve-mem-mb 512 \
  --max-load-per-core 1.2
```

Si ejecutas el agente desde la raíz del repositorio, `MULTISERVER_BOT_ROOT` puede omitirse porque se usa el directorio actual. El controlador sigue en el servidor principal.

El agente imprime su `nodeId`, el token y el puerto. Si no pasas `--token`, genera uno y lo persiste. Abre el puerto TCP en la asignación de Pterodactyl y en el firewall.

En el servidor principal:

```bash
npm run ms:controller
```

Dentro del CLI:

```text
multiserver> add
IP o host del servidor Pterodactyl: 203.0.113.10
Puerto del agente: 4100
Token del agente: <token que imprimió el agente>
Nombre del servidor: node-1
Máximo de sub bots [10]: 10
RAM reservada en MB [512]: 512
Servidor agregado: node-1 ...
multiserver> list
multiserver> assign 5351234567
multiserver> stop 5351234567
```

También se puede automatizar sin modo interactivo:

```bash
npm run ms:controller -- --add 203.0.113.10:4100 --token TOKEN --name node-1
npm run ms:controller -- --list
npm run ms:controller -- --assign 5351234567 --name "Sub bot principal"
npm run ms:controller -- --stop 5351234567
npm run ms:controller -- --move 5351234567 --to node-2
npm run ms:controller -- --rebalance
npm run ms:controller -- --drain node-1
npm run ms:controller -- --resume node-1
npm run ms:controller -- --remove node-1
```

Usa `--json` con `--list` o `--assign` para obtener JSON.

## Comandos desde WhatsApp

El Creador puede administrar el sistema sin abrir la terminal:

```text
#addserver <ip> <puerto> <token> [nombre]
#addserver <ip:puerto> <token> [nombre]
#sv
```

- `addserver` valida el agente, guarda el servidor y no repite el token en la respuesta.
- `sv` muestra nodos, estado, RAM libre, carga, score, bots y asignaciones; indica si cada nodo usa bots reales o simulados y lista los sub bots que siguen en local.
- El token queda en el historial de WhatsApp: borra el mensaje después de agregar el servidor.
- El controlador arranca junto con Tensura y se mantiene en segundo plano.


## Comandos del CLI

| Comando | Función |
| --- | --- |
| `add` | Pide IP/host, puerto, token y nombre; valida y guarda el servidor. |
| `list` / `status` | Muestra nodos, recursos, score y asignaciones. |
| `assign <botId> [nombre]` | Elige el mejor nodo, sincroniza la sesión y levanta el sub bot ahí. |
| `stop <botId>` | Detiene el sub bot y elimina su asignación. |
| `restart <botId>` | Reinicia el worker en su nodo actual. |
| `move <botId> <nodo>` | Mueve un sub bot a otro servidor con su sesión. |
| `rebalance` | Mueve bots desde nodos sobrecargados o hacia nodos con mejor score. |
| `drain <nodo>` | Deja de aceptar bots y mueve los existentes. |
| `resume <nodo>` | Vuelve a habilitar el nodo. |
| `remove <nodo>` | Detiene sus bots y elimina el nodo. |
| `quit` | Cierra el controlador. |

## API del agente

Todas las rutas requieren `Authorization: Bearer <token>`:

- `GET /health`
- `GET /state` (incluye `realBots` y el estado de cada bot)
- `POST /assign` con `{ "botId": "...", "name": "...", "env": {}, "record": {}, "session": {} }`
- `GET /bots/:botId`
- `GET /bots/:botId/session` (registro y bundle de sesión)
- `POST /bots/:botId/stop`
- `POST /bots/:botId/restart`
- `POST /drain` con `{ "drain": true }`
- `WS /ws?token=<token>`

El controlador envía la sesión como bundle base64 y el agente la escribe en `Sessions/SubBots/<sessionId>`. El registro por bot queda en `database/multiserver-bots/<botId>.json`; ambos se limitan con `MULTISERVER_SESSION_MAX_MB` y `MULTISERVER_SESSION_MAX_FILES`.

`POST /sync` hace `git pull --ff-only` en el clon del nodo, instala dependencias si cambió `package.json` y reinicia sus sub bots. `#sync` del bot principal llama a ese endpoint en todos los nodos online. Los cambios en `agent.ts` o `protocol.ts` se aplican al reiniciar el proceso del agente.

El agente envía `hello` y `state` cada `MULTISERVER_HEARTBEAT_MS` (5 s por defecto). El controlador considera un nodo caído si pasan más de `MULTISERVER_STALE_MS` (20 s por defecto).

## Reparto por recursos

El controlador filtra nodos que estén online, habilitados, sin drenaje y con capacidad. La capacidad efectiva es el mínimo entre el límite del controlador y el del agente:

- sub bots asignados menores que `maxBots`;
- RAM libre mayor que `reserveMemMb`;
- carga por núcleo menor o igual que `maxLoadPerCore`.

El score pesa 45 % memoria libre, 35 % carga y 20 % huecos de sub bots. Si no hay nodos con capacidad, la asignación falla y no se fuerza un servidor saturado.

La carga se calcula desde `cpu.stat` del cgroup cuando el contenedor lo expone; si no existe, se usa `loadavg`. En un host compartido el `loadavg` puede ser alto aunque el contenedor esté tranquilo: en ese caso sube `--max-load-per-core` o confía en el límite de memoria y de sub bots.

Cada 10 s el controlador revisa nodos caídos, drenados o sobrecargados y mueve bots al mejor nodo disponible. También rebalancea de forma proactiva cuando otro nodo supera el score actual por `MULTISERVER_REBALANCE_THRESHOLD` (0.2 por defecto). Para evitar movimientos en bucle hay un enfriamiento de 60 s por asignación. Los valores se pueden cambiar con:

```bash
MULTISERVER_MAINTAIN_MS=10000
MULTISERVER_STALE_MS=20000
MULTISERVER_MOVE_COOLDOWN_MS=60000
MULTISERVER_REBALANCE_THRESHOLD=0.2
MULTISERVER_AUTO_IMPORT=1
MULTISERVER_IMPORT_INTERVAL_MS=30000
```

Con hooks activos (Tensura integrado), `MULTISERVER_AUTO_IMPORT` vale `1` por defecto e importa los sub bots habilitados que aún no tienen asignación cada `MULTISERVER_IMPORT_INTERVAL_MS` (30 s).

## Workers de sub bots

El agente elige el worker automáticamente cuando `MULTISERVER_WORKER` está vacío:

- si `MULTISERVER_BOT_ROOT` contiene `core/subbots/manager.ts` y sus dependencias, usa `subbot-worker.ts` para ejecutar sub bots reales;
- si no lo detecta, usa `worker.ts` simulado, que solo mantiene un proceso vivo, no conecta WhatsApp y hace que `/state` y `#sv` reporten `realBots=false`.

`MULTISERVER_WORKER` solo se rellena para forzar un worker concreto. `MULTISERVER_WORKER_COMMAND` es un override total por comando y tiene prioridad.

Para sub bots reales, el nodo remoto necesita una copia completa del bot con `core/subbots/manager.ts` y dependencias (`npm install`). El controlador envía la sesión como bundle base64 por HTTP; el agente la escribe en `Sessions/SubBots/<sessionId>` y el registro en `database/multiserver-bots/<botId>.json`. Puedes cambiar las rutas con `MULTISERVER_SESSION_DIR` y `MULTISERVER_DATA_ROOT`, y los límites con `MULTISERVER_SESSION_MAX_MB=32` y `MULTISERVER_SESSION_MAX_FILES=20000`.

```bash
# Nodo remoto con copia completa del bot
npm install
MULTISERVER_BOT_ROOT=/ruta/a/Tensura \
MULTISERVER_TOKEN=TOKEN \
node --import tsx server/multiserver/remote-agent/agent.ts --host 0.0.0.0 --port 4100 --name node-1
```

El paquete standalone `remote-agent` (`cd remote-agent && npm install && npm start`) solo sirve para simulación: no incluye el bot completo ni `core/subbots/manager.ts`.

El `subbot-worker.ts` carga el manager desde `MULTISERVER_BOT_ROOT`, hace `startBot(botId)` y mantiene el proceso. El agente fuerza `SUBBOT_SUPERVISOR_ENABLED=0` en el worker real para no duplicar procesos.

También puedes usar un comando propio:

```bash
MULTISERVER_WORKER_COMMAND="node mi-worker.js" npm start
```

El agente agrega `MULTISERVER_BOT_ID`, `MULTISERVER_BOT_NAME`, `MULTISERVER_NODE_ID` y `MULTISERVER_NODE_NAME` al entorno del worker. En workers reales añade `MULTISERVER_BOT_ROOT`, `SUBBOT_DATA_FILE`, `SUBBOT_SESSION_DIR` y `SUBBOT_SUPERVISOR_ENABLED=0`.

## Prevención de duplicados

El proceso principal pausa el supervisor de sub bots, marca los asignados como externos y no arranca la copia local si el remoto está corriendo. El controlador detiene huérfanos en los nodos y para el bot local cuando el remoto arranca; si el remoto falla, lo restaura en local. El worker remoto lleva `SUBBOT_SUPERVISOR_ENABLED=0`.

## Variables de entorno

```bash
MULTISERVER_AGENT_HOST=0.0.0.0
MULTISERVER_AGENT_PORT=4100
MULTISERVER_AGENT_NAME=node-1
MULTISERVER_TOKEN=
MULTISERVER_NODE_ID=
MULTISERVER_MAX_BOTS=10
MULTISERVER_RESERVE_MEM_MB=512
MULTISERVER_MAX_LOAD_PER_CORE=1.2
MULTISERVER_HEARTBEAT_MS=5000
MULTISERVER_WORKER_COMMAND=
MULTISERVER_WORKER=
MULTISERVER_AGENT_STORE=database/multiserver-agent.json
MULTISERVER_BOT_ROOT=
MULTISERVER_SESSION_DIR=Sessions/SubBots
MULTISERVER_DATA_ROOT=database/multiserver-bots
MULTISERVER_SESSION_MAX_MB=32
MULTISERVER_SESSION_MAX_FILES=20000
MULTISERVER_STORE=database/multiserver.json
MULTISERVER_MAINTAIN_MS=10000
MULTISERVER_STALE_MS=20000
MULTISERVER_MOVE_COOLDOWN_MS=60000
MULTISERVER_AUTO_IMPORT=1
MULTISERVER_IMPORT_INTERVAL_MS=30000
MULTISERVER_REBALANCE_THRESHOLD=0.2
SUBBOT_SUPERVISOR_ENABLED=0
```

El agente fuerza `SUBBOT_SUPERVISOR_ENABLED=0` en workers reales; el bot principal usa `1` salvo que quieras desactivar su supervisor local.

## Limitaciones actuales

- No usa la API de Pterodactyl: el agente se instala o se arranca manualmente en cada servidor.
- El controlador es un único proceso con almacenamiento JSON local.
- El paquete standalone `remote-agent` solo sirve para simulación; los sub bots reales requieren una copia completa del bot y `npm install`.
- El agente no termina TLS por sí mismo; usa proxy inverso o VPN y no expongas HTTP sin TLS a Internet.
- Si el agente muere, sus workers pueden quedar huérfanos; el controlador reasigna el bot, pero conviene usar un supervisor del sistema.
- El worker real depende del manager actual y de que la sesión y el registro se hayan sincronizado correctamente.
