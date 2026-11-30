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

- `remote-agent/`: paquete autónomo que se copia al servidor remoto. Incluye su propio `package.json`, `package-lock.json`, `tsconfig.json`, `.env.example`, README y dependencias.
- `remote-agent/agent.ts`: mini servidor HTTP/WebSocket de cada nodo.
- `remote-agent/protocol.ts`: tipos, token, validaciones y cálculo de recursos.
- `remote-agent/store.ts`: persistencia de la identidad y token del agente.
- `remote-agent/resources.ts`: muestreo de CPU, RAM, disco y carga.
- `remote-agent/worker.ts`: worker de prueba. No conecta WhatsApp.
- `remote-agent/subbot-worker.ts`: adaptador opcional para cargar el manager real desde `MULTISERVER_BOT_ROOT`.
- `controller.ts`: controlador del servidor principal, CLI, heartbeat y reasignación.
- `store.ts`: persistencia de nodos y asignaciones del controlador.
- `service.ts`: arranque y parada del controlador junto con Tensura.
- `subbot-worker.ts`: adaptador local para arrancar un sub bot con el manager del repo principal.

## Seguridad

- El token se exige en **todas** las peticiones HTTP y en el handshake WebSocket.
- Cada agente genera un token si no se le pasa uno y lo guarda en `database/multiserver-agent.json` con permisos `600`.
- El token del controlador se guarda en `database/multiserver.json`; no lo subas a Git.
- El agente escucha HTTP normal. Para exponerlo a Internet usa una VPN, un proxy inverso con TLS o `--secure` en el controlador si el proxy termina TLS.
- El token viaja en la URL del WebSocket porque es la forma más compatible; si usas un proxy, evita registrar query strings en logs.
- Usa un token distinto por servidor y rótalos si se filtran.

## Inicio rápido

En el servidor principal, instala las dependencias del bot:

```bash
npm install
```

En cada servidor remoto (Pterodactyl), copia la carpeta `remote-agent` completa y ejecuta dentro:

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

El paquete remoto no necesita el resto del repositorio para el agente y el worker de prueba. El controlador sigue en el servidor principal.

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
- `sv` muestra nodos, estado, RAM libre, carga, score, bots y asignaciones.
- El token queda en el historial de WhatsApp: borra el mensaje después de agregar el servidor.
- El controlador arranca junto con Tensura y se mantiene en segundo plano.


## Comandos del CLI

| Comando | Función |
| --- | --- |
| `add` | Pide IP/host, puerto, token y nombre; valida y guarda el servidor. |
| `list` / `status` | Muestra nodos, recursos, score y asignaciones. |
| `assign <botId> [nombre]` | Elige el mejor nodo y levanta el sub bot ahí. |
| `stop <botId>` | Detiene el sub bot y elimina su asignación. |
| `restart <botId>` | Reinicia el worker en su nodo actual. |
| `move <botId> <nodo>` | Mueve un sub bot a otro servidor. |
| `rebalance` | Mueve bots desde nodos sobrecargados. |
| `drain <nodo>` | Deja de aceptar bots y mueve los existentes. |
| `resume <nodo>` | Vuelve a habilitar el nodo. |
| `remove <nodo>` | Detiene sus bots y elimina el nodo. |
| `quit` | Cierra el controlador. |

## API del agente

Todas las rutas requieren `Authorization: Bearer <token>`:

- `GET /health`
- `GET /state`
- `POST /assign` con `{ "botId": "...", "name": "...", "env": {} }`
- `GET /bots/:botId`
- `POST /bots/:botId/stop`
- `POST /bots/:botId/restart`
- `POST /drain` con `{ "drain": true }`
- `WS /ws?token=<token>`

El agente envía `hello` y `state` cada `MULTISERVER_HEARTBEAT_MS` (5 s por defecto). El controlador considera un nodo caído si pasan más de `MULTISERVER_STALE_MS` (20 s por defecto).

## Reparto por recursos

El controlador filtra nodos que estén online, habilitados, sin drenaje y con capacidad. La capacidad efectiva es el mínimo entre el límite del controlador y el del agente:

- sub bots asignados menores que `maxBots`;
- RAM libre mayor que `reserveMemMb`;
- carga por núcleo menor o igual que `maxLoadPerCore`.

El score pesa 45 % memoria libre, 35 % carga y 20 % huecos de sub bots. Si no hay nodos con capacidad, la asignación falla y no se fuerza un servidor saturado.

La carga se calcula desde `cpu.stat` del cgroup cuando el contenedor lo expone; si no existe, se usa `loadavg`. En un host compartido el `loadavg` puede ser alto aunque el contenedor esté tranquilo: en ese caso sube `--max-load-per-core` o confía en el límite de memoria y de sub bots.

Cada 10 s el controlador revisa nodos caídos, drenados o sobrecargados y mueve bots al mejor nodo disponible. Para evitar movimientos en bucle hay un enfriamiento de 60 s por asignación. Los valores se pueden cambiar con:

```bash
MULTISERVER_MAINTAIN_MS=10000
MULTISERVER_STALE_MS=20000
MULTISERVER_MOVE_COOLDOWN_MS=60000
```

## Workers de sub bots

Por defecto se levanta `worker.ts`, que solo mantiene un proceso vivo y escribe logs. Sirve para probar el reparto sin conectar WhatsApp.

Para usar el manager actual de sub bots en un nodo que tenga el repositorio, la base y las sesiones, dentro de `remote-agent`:

```bash
MULTISERVER_BOT_ROOT=/ruta/a/Tensura \
MULTISERVER_WORKER_COMMAND="node --import tsx subbot-worker.ts" \
npm start -- --host 0.0.0.0 --port 4100 --name node-1
```

El `subbot-worker.ts` del paquete remoto carga `core/subbots/manager.ts` desde `MULTISERVER_BOT_ROOT`, hace `startBot(botId)` y mantiene el proceso. Requiere que el nodo tenga:

- el mismo código del bot;
- `database/subbots.json` con el registro del sub bot;
- `Sessions/SubBots/<sessionId>/` con las credenciales de WhatsApp.

No hay sincronización automática de sesiones ni de la base entre nodos. Si varios workers escriben el mismo `subbots.json` pueden pisarse; para producción conviene mover cada sub bot a su propio archivo o implementar sincronización antes de usar varios nodos con el manager actual.

También puedes usar un comando propio:

```bash
MULTISERVER_WORKER_COMMAND="node mi-worker.js" npm start
```

El agente agrega `MULTISERVER_BOT_ID`, `MULTISERVER_BOT_NAME`, `MULTISERVER_NODE_ID` y `MULTISERVER_NODE_NAME` al entorno del worker.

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
MULTISERVER_WORKER=server/multiserver/remote-agent/worker.ts
MULTISERVER_AGENT_STORE=database/multiserver-agent.json
MULTISERVER_BOT_ROOT=
MULTISERVER_STORE=database/multiserver.json
MULTISERVER_MAINTAIN_MS=10000
MULTISERVER_STALE_MS=20000
MULTISERVER_MOVE_COOLDOWN_MS=60000
```

## Limitaciones actuales

- No usa la API de Pterodactyl: el agente se instala o se arranca manualmente en cada servidor.
- El controlador es un único proceso con almacenamiento JSON local.
- No hay sincronización de sesiones de WhatsApp ni de la base de sub bots.
- El agente no termina TLS por sí mismo; usa proxy inverso o VPN.
- Si el agente muere, sus workers pueden quedar huérfanos; el controlador reasigna el bot, pero conviene usar un supervisor del sistema.
- El worker real todavía depende del manager actual y de que el nodo tenga los datos del sub bot.
