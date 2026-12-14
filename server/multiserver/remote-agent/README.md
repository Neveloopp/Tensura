# Tensura Multi-Server · Agente remoto

Agente HTTP/WebSocket de Tensura Multi-Server. Reporta CPU/RAM/carga, recibe asignaciones y levanta el worker de cada sub bot en el nodo remoto.

```text
Servidor principal                 Servidor remoto
  controller.ts                      remote-agent/
    WebSocket + HTTP + token  --->     agent.ts
                                       subbot-worker.ts (bots reales)
                                       pair-worker.ts (vinculación local)
                                       worker.ts (simulación)
```

## Simulación

Copia la carpeta `remote-agent` completa al servidor remoto; no necesita el resto del repositorio:

```bash
scp -r remote-agent usuario@203.0.113.10:/opt/tensura-agent
cd /opt/tensura-agent
npm install
cp .env.example .env
npm start -- --host 0.0.0.0 --port 4100 --name node-1
```

Sin `MULTISERVER_BOT_ROOT` el agente usa `worker.ts` y reporta `realBots=false`.

## Sub bots reales

El nodo remoto necesita una copia completa de Tensura con dependencias instaladas. El agente ejecuta `subbot-worker.ts` automáticamente cuando `MULTISERVER_BOT_ROOT` contiene `core/subbots/manager.ts`:

```bash
cd /opt/tensura
npm install
MULTISERVER_BOT_ROOT=/opt/tensura \
MULTISERVER_TOKEN=TOKEN \
node --import tsx server/multiserver/remote-agent/agent.ts \
  --host 0.0.0.0 \
  --port 4100 \
  --name node-1
```

El controlador envía el registro y la sesión por HTTP; el agente los escribe en `database/multiserver-bots/<botId>.json` y `Sessions/SubBots/<sessionId>`. No copies sesiones ni bases entre nodos a mano: el controlador sincroniza al asignar o mover.

Si no defines `MULTISERVER_TOKEN`, el agente genera uno y lo guarda en `database/multiserver-agent.json` con permisos `600`. Usa un token distinto por servidor.

### Vinculación local en el nodo

El panel puede vincular un sub bot directamente en el nodo, sin enviar la sesión desde el principal. El agente levanta `pair-worker.ts` con un almacén temporal en `database/multiserver-pairs/<pairId>.store.json` y el directorio real `Sessions/SubBots`. Al completarse la vinculación, el agente escribe `database/multiserver-bots/<botId>.json`, conserva la sesión en el nodo y el controlador solo crea la asignación con `remoteSession`/`sessionMode: "node"`. La sesión no se exporta al principal y no se puede mover a otro nodo sin volver a vincular.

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
SUBBOT_SUPERVISOR_ENABLED=0
SUBBOT_BROWSER=ubuntu
```

`MULTISERVER_WORKER_COMMAND` es un override total por comando. `MULTISERVER_WORKER` vacío activa la selección automática; rellénalo solo para forzar un worker concreto.

## Seguridad

- Todas las rutas HTTP y el WebSocket exigen token.
- Usa un token distinto por servidor y rótalo si se filtra.
- El agente escucha HTTP normal; para Internet usa VPN, firewall o un proxy inverso con TLS. Nunca expongas HTTP sin TLS.
- No subas `database/multiserver-agent.json` a Git: contiene el token.
- El controlador principal debe usar `--secure` si el proxy termina TLS.

## API

Todas las rutas requieren `Authorization: Bearer <token>`:

- `GET /health`
- `GET /state` (incluye `realBots` y el estado de cada bot)
- `POST /assign` con `{ "botId": "...", "name": "...", "env": {}, "record": {}, "session": {} }`
- `GET /bots/:botId`
- `GET /bots/:botId/session` (registro y bundle de sesión)
- `POST /bots/:botId/stop`
- `POST /bots/:botId/restart`
- `POST /drain`
- `POST /pair` con `{ "method": "qr|code", "phone": "", "managerPhone": "", "ownerAccountId": "" }`
- `GET /pair/:sessionId` (estado QR/código o registro completado)
- `DELETE /pair/:sessionId?ownerAccountId=...` (cancela y limpia una vinculación pendiente)
- `WS /ws?token=<token>`
