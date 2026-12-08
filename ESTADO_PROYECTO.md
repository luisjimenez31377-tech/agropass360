# Estado del Proyecto — AgroPass 360

- **FASE 1 COMPLETADA:** CRUD completo (`GET`/`POST`/`PUT`/`DELETE` en `api/pasaporte.ts`), preservación de formulario en `registroView.ts`, logo circular en Cloudflare R2 + GPS opcional (`perfilView.ts`, `publicEmpresaView.ts`, `api/empresa.ts`) y pasaportes públicos 100 % en Turso.
- **PASO 2 COMPLETADO — Firma Híbrida Post-Cuántica (`api/lib/pqc.ts`, `api/pasaporte.ts`):** Firma dual real **NIST FIPS 204 ML-DSA-65 + Ed25519** sobre huella `SHA3-256` con `nonce_unico` persistidos en Turso, verificación en tiempo real al abrir `/v/:id` y sello desplegable en `publicPasaporteView.ts`.
- **Consola API & Simulador de Ataques (`api/admin-pqc.ts`, `pqcConsoleView.ts`, `appShell.ts`):** Pestaña **"Consola API & PQC"** exclusiva para `SUPER_ADMIN` (HTTP 403 a terceros) con monitor en vivo de `auditoria_api_logs`, banco de firma PQC y simuladores de clonación QR/NFC (`409 Conflict`) y alteración de datos (`422 Unprocessable Entity`).
- **Producción:** Compilado sin errores (`tsc && vite build`), publicado en `origin main` y desplegado en `https://agropass360.vercel.app`.
- **Fix Conexión Turso y ESM (`api/pasaporte.ts`, `api/admin-pqc.ts`, `dashboardView.ts`):** Importación ESM explícita (`./lib/pqc.js`), migración PQC idempotente en `GET /api/pasaporte` y serialización segura de errores (elimina `[object Object]`).
