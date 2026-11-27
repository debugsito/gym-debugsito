# RUTA · gym.debugsito.click

Entrenamiento para bajar de peso / recomposición: programas, sesión del día, timer y bitácora local.

## Datos

Ejercicios curados desde [yuhonas/free-exercise-db](https://github.com/yuhonas/free-exercise-db) (Unlicense).

## Dev

```bash
npm install
npm run dev
```

## Deploy

```bash
./deploy.sh
./scripts/smoke.sh          # health, pulse, PWA, exercises
./scripts/smoke.sh http://127.0.0.1:5173   # local preview
```

Backlog del día: [BACKLOG.md](./BACKLOG.md).

## DNS (Cloudflare)

Crear registro para la zona `debugsito.click`:

| Type | Name | Target | Proxy |
|---|---|---|---|
| CNAME | `gym` | *(el mismo que `grifos` / `salarios`)* | Proxied (naranja) |

O A/AAAA al mismo origen del rack si no usás CNAME en apex-style subdominios.
