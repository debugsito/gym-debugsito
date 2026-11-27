# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated: Vite + TypeScript SPA estática (sin backend). Motivo: sesión de gym offline-friendly, deploy idéntico a grifos (Caddy + rsync) en `gym.debugsito.click`. Datos de ejercicios curados desde [yuhonas/free-exercise-db](https://github.com/yuhonas/free-exercise-db) (Unlicense).

## Users

Persona primaria: Chapman (u otra persona de la comunidad debugsito) que va al gym a bajar de grasa/peso y no quiere improvisar la rutina en el piso. Contexto: móvil en el gym, manos ocupadas, poco tiempo entre series. Job: “dime qué hago hoy, cómo lo hago, y registra lo que levanté”.

## Product Purpose

Entrenamiento estructurado para déficit calórico / recomposición: programas semanales, sesión del día con ejercicios intercambiables, timer de descanso y bitácora local de series. Éxito = llegar al gym, abrir la web y ejecutar la sesión sin dudar.

## Positioning

No es una red social fitness ni un coach IA. Es una **hoja de ruta de sesión** alimentada por un dataset abierto de ejercicios, con progreso solo en el dispositivo.

## Constraints

- Onboarding mínimo (nombre/talla/peso); progreso local + API liviana (`/api`) para sync, amigos por código y ranking.
- No consejo médico; disclaimer visible.
- Externals (imágenes del dataset) desde GitHub raw / CDN; fallback sin imagen.
- Español e inglés (toggle ES/EN); copy de programas sigue en ES.
- Accesible en móvil (targets ≥44px, contraste).

## Evidence / sources

- Ejercicios: free-exercise-db (Unlicense).
- Programas: plantillas clásicas de fuerza en déficit (Full Body 3×, Upper/Lower 4×, PPL) con cardio opcional — asumido del brief “bajar de peso + gym”.

## Assumptions (inferred from brief)

- Subdominio: `gym.debugsito.click`.
- Público en el rack debugsito; DNS Cloudflare lo crea Chapman.
- “Quiénes” del progreso = solo localStorage del dispositivo.
