# Tensura Multi-Server · Agente remoto

Paquete autónomo para ejecutar el **agente** de Tensura Multi-Server en otro servidor. Copia esta carpeta completa al servidor remoto; no necesita el resto del repositorio para funcionar con el worker de prueba.

```text
Servidor principal                 Servidor remoto
  controller.ts                      remote-agent/
    WebSocket + HTTP + token  --->     agent.ts
                                       worker.ts
```

## Copiar al servidor remoto

Copia la carpeta `remote-agent` completa, por ejemplo:

```bash
scp -r remote-agent usuario@203.0.113.10:/opt/tensura-agent
```

Dentro del servidor remoto:

```bash
cd /opt/tensura-agent
npm install
cp .env.example .env
```

Edita `.env` o pasa las opciones por línea de comandos. Si no defines `MULTISERVER_TOKEN`, el agente genera uno y lo guarda en `database/multiserver-agent.json` con permisos `600`.

## Iniciar

```bash
npm start -- \
  --host 0.0.0.0 \
  --port 4100 \
  --name node-1 \
  --max-bots 10 \
  --reserve-mem-mb 512 \
  --max-load-per-core 1.2
```

El agente imprime el `nodeId`, el token y el puerto. Abre ese puerto TCP en el firewall y en la asignación de Pterodactyl. En el servidor principal agrégalo con:

```text
#addserver <ip> <puerto> <token> [nombre]
```

o desde el CLI del controlador:

```bash
npm run ms:controller -- --add 203.0.113.10:4100 --token TOKEN --name node-1
```

## Worker

Por defecto se ejecuta `worker.ts`, un proceso de prueba que no conecta WhatsApp. Sirve para validar el reparto, los heartbeats y las métricas.

Para usar un comando propio:

```bash
MULTISERVER_WORKER_COMMAND="node mi-worker.js" npm start
```

El agente agrega `MULTISERVER_BOT_ID`, `MULTISERVER_BOT_NAME`, `MULTISERVER_NODE_ID` y `MULTISERVER_NODE_NAME` al entorno del worker.

## Sub bots reales

Este paquete no incluye el bot completo ni las sesiones de WhatsApp. Si el servidor remoto tiene una copia de Tensura con `core/subbots/manager.ts`, `database/subbots.json` y `Sessions/SubBots/`, puedes usar:

```bash
MULTISERVER_BOT_ROOT=/opt/tensura \
MULTISERVER_WORKER_COMMAND="node --import tsx subbot-worker.ts" \
npm start
```

`subbot-worker.ts` carga el manager desde `MULTISERVER_BOT_ROOT` y arranca el sub bot indicado. No hay sincronización automática de sesiones ni de la base entre servidores; varios procesos escribiendo el mismo `subbots.json` pueden pisarse.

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
MULTISERVER_WORKER=worker.ts
MULTISERVER_AGENT_STORE=database/multiserver-agent.json
MULTISERVER_BOT_ROOT=
```

## Seguridad

- Todas las rutas HTTP y el WebSocket exigen token.
- Usa un token distinto por servidor y rótalo si se filtra.
- El agente escucha HTTP normal; para Internet usa VPN, firewall o un proxy inverso con TLS.
- No subas `database/multiserver-agent.json` a Git: contiene el token.
- El controlador principal debe usar `--secure` si el proxy termina TLS.

## API

Todas las rutas requieren `Authorization: Bearer <token>`:

- `GET /health`
- `GET /state`
- `POST /assign`
- `GET /bots/:botId`
- `POST /bots/:botId/stop`
- `POST /bots/:botId/restart`
- `POST /drain`
- `WS /ws?token=<token>`
