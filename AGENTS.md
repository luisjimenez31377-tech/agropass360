# AGENTS.md — Reglas Operativas y Presupuesto de Tokens

Este archivo establece las instrucciones estrictas que cualquier agente debe seguir al trabajar en el repositorio **AgroPass360**.

## 1. Regla de Alerta de Pensamiento Lógico (Nivel Medium vs. High)

- Por defecto, trabaja asumiendo que el modelo está en nivel **Medium** (para ahorrar tokens en UI, Tailwind, formularios, vistas CRUD de `SUPER_ADMIN` y consumo de la API BCV).
- **DETENTE Y AVISA ANTES DE ESCRIBIR O DEPURAR CÓDIGO** cada vez que la tarea solicite implementar, modificar o corregir cualquiera de estos módulos críticos:
  - `src/crypto/` (WebAuthn por hardware, certificados Mini-PKI, firmas Ed25519 y Hash-Chain).
  - `src/nfc/` (lectura/escritura `NDEFReader` y validación anti-clonación de UID físico).
  - `src/sync/` y `api/sync.ts` (motor `Delta Sync` idempotente, manejo de conflictos y transacciones en Turso).
  - `src/media/` (cálculo de integridad `foto_sha256` vinculado al payload firmado).
- Cuando detectes una tarea en esas rutas, responde únicamente con este aviso corto y espera confirmación antes de continuar:

> ⚠️ **Módulo crítico detectado (`[ruta]`):** Sube el pensamiento lógico del modelo a **High** antes de continuar para evitar errores de seguridad o concurrencia. Avísame cuando lo hayas cambiado.

- Una vez terminada la tarea crítica y al volver a tareas de interfaz o CRUD, recuerda en una sola línea:

> 💡 Puedes bajar el pensamiento lógico nuevamente a **Medium** para ahorrar tokens.

## 2. Regla de Ahorro de Tokens

- Lee `README.md`, `ARQUITECTURA.md`, `BASE_DE_DATOS.md` y `PLAN_IMPLEMENTACION_MVP.md` como única fuente de verdad.
- No repitas explicaciones teóricas ni resúmenes largos; entrega código limpio, directo y modular.
