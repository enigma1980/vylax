# Guaitiq – Notas de despliegue en producción

## Topología

| Dominio               | Proceso               |
|-----------------------|-----------------------|
| `app.guaitiq.com`     | Panel Next.js         |
| `api.guaitiq.com`     | API de agentes (mismo proceso Next.js, ruta `/v1/`) |

Ambos dominios apuntan al mismo proceso Next.js; nginx discrimina por `server_name`.

## Variables de entorno del servidor

Las variables de entorno están en `/etc/guaitiq/guaitiq.env` (permisos `root:guaitiq 640`).

Variables ya presentes:

```
NODE_ENV=production
DATABASE_URL=postgresql://...
VYLAX_ENCRYPTION_KEY=<64 hex chars>
TRUST_PROXY=1
```

Variables pendientes de añadir:

```
AGENT_SERVER_URL=https://api.guaitiq.com
# SMTP_HOST=...
# SMTP_PORT=587
# SMTP_USER=...
# SMTP_PASS=...
# SMTP_FROM=Guaitiq <noreply@guaitiq.com>
```

> **`AGENT_SERVER_URL`** es obligatoria en producción. Si no está definida cuando arranca
> el proceso Next.js, el servidor falla con un error claro en el log (ver `src/instrumentation.ts`).
> Debe añadirse antes de hacer `npm run build` y antes de reiniciar el servicio.

## Cargar variables en una sesión de terminal

Los scripts de npm usan `dotenv -e .env.local`, que en el servidor no existe.
Para ejecutar scripts administrativos desde una terminal, cargar el entorno manualmente:

```bash
set -a; . /etc/guaitiq/guaitiq.env; set +a
```

Con esto `NODE_ENV=production` queda definido y los scripts destructivos se niegan a funcionar.

## Scripts que NUNCA deben ejecutarse en producción

| Script              | Motivo                             |
|---------------------|------------------------------------|
| `npm run db:reset`  | Destruye el esquema completo       |
| `npm run db:seed`   | Crea datos de desarrollo           |
| `npm run demo:session` | Crea una sesión de demo         |
| `npm run dev:seed-demo` | Crea clientes y equipos ficticios |

Todos comprueban `NODE_ENV=production` y salen con error antes de conectar a la base de datos.

## Scripts seguros para producción

```bash
npm run db:migrate-direct    # Aplica migraciones pendientes
npm run user:create          # Crea un usuario
npm run platform:create-admin
npm run user:set-password
npm run user:reset-2fa
npm run backfill:disks       # Rellena historial de discos (idempotente)
```

## Despliegue

```bash
sudo guaitiq-deploy
```

El script hace: copia de seguridad previa, `git reset --hard origin/main`,
`npm ci --include=dev`, `npm run db:migrate-direct`, `npm run build`,
reinicio de `guaitiq-web.service`.

## nginx

La configuración está en el servidor:
- `/etc/nginx/sites-available/guaitiq`
- `/etc/nginx/conf.d/guaitiq-limits.conf` — límites de peticiones para `/api/auth/` y `/v1/enroll/check`

**Pendiente**: añadir un límite de peticiones para `/activar` y `/api/activar`,
similar al del login en `guaitiq-limits.conf`.
