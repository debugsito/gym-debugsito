# Design

<!-- impeccable:design-schema 1 -->

## World

**RUTA** — wayfinding de aeropuerto (Schiphol yellow) aplicado a sesión de gym: el próximo ejercicio es el “gate”, el descanso es el reloj del andén. Amarillo solo para orientación; nunca como relleno decorativo.

## Palette

| Token | Value | Role |
|---|---|---|
| `--yellow` | `#F5C400` | Banda sticky, CTA primario, dígitos de descanso |
| `--yellow-ink` | `#111111` | Texto sobre amarillo |
| `--ink` | `#111111` | Texto |
| `--paper` | `#F3F1EA` | Fondo cálido industrial |
| `--graphite` | `#1A1C1E` | Nav, timer dock |
| `--muted` | `#6B6E73` | Meta |

## Type

- Display: **Anybody** (variable width) — números de gate monumentales
- UI: **Sora** — instrucciones y controles

## Signature move

Banda amarilla sticky con mensaje de destino + timer graphite con dígitos amarillos al estilo pace clock / split-flap.

## Density

Una decisión por banda. Lista de gates, no cards. Nav inferior fija de 4 destinos.
