# 02 · Arquitectura Técnica, Criptografía Post-Cuántica y Seguridad — AgroPass 360

> **Propósito:** Respaldo técnico exacto para diapositivas de tecnología/arquitectura y para responder preguntas profundas del jurado técnico.

---

## 1. Stack Tecnológico Serverless y Móvil

| Capa | Tecnología en Producción | Por Qué Se Eligió |
| :--- | :--- | :--- |
| **Frontend & PWA** | TypeScript + Vite + Tailwind CSS + Workbox SW | Ultra rápido, instalable, funciona con conectividad limitada |
| **App Nativa Android** | APK **TWA** (`AgroPass360.apk`, 2.4 MB) | Pantalla completa sin barra de navegador, peso mínimo y un solo código base |
| **Backend Serverless** | Vercel Serverless Functions (Node ESM) | Escala automáticamente a demanda con costo fijo cercano a cero |
| **Base de Datos** | **Turso (libSQL)** distribuida en la nube + `IndexedDB` local | Baja latencia global, SQL relacional e idempotencia offline-first |
| **Almacenamiento Media** | **Cloudflare R2** (compatible S3, cero costo de egreso) | Fotos comprimidas automáticamente a WebP (~60–80 KB) y logos de finca |
| **Identidad y Acceso** | Google OAuth + Contraseña (`scrypt`) + OTP 6 dígitos (SMTP) + Biometría local (`WebAuthn` / Face ID) | Máxima accesibilidad en campo sin sacrificar seguridad |

---

## 2. Diferenciador Criptográfico: Firma Híbrida Post-Cuántica

A diferencia de aplicaciones tradicionales que solo guardan filas editables en una base de datos, cada pasaporte emitido o actualizado en AgroPass 360 pasa por un sellado criptográfico dual en `api/lib/pqc.ts`:

1. **Payload Canónico + Huella `SHA3-256`:** Los campos críticos del animal o lote y un **`nonce_unico`** irrepetible se serializan de forma determinista y se calcula su resumen `SHA3-256` (`@noble/hashes`).
2. **Firma Clásica `Ed25519` (64 bytes):** Garantiza autenticidad e integridad clásica de ultra baja latencia (`@noble/curves`).
3. **Firma Post-Cuántica Estándar `NIST FIPS 204 ML-DSA-65` (3,309 bytes):** Algoritmo basado en retículos (CRYSTALS-Dilithium, `@noble/post-quantum`) resistente a computación cuántica futura.
4. **Verificación Pública en Tiempo Real:** Al abrir `/v/:id`, el servidor recalcula la huella `SHA3-256` y verifica en milisegundos ambas firmas (`Ed25519` y `ML-DSA-65`), mostrando el sello desplegable verificado al comprador.

---

## 3. Operación Offline-First, NFC (`NDEFReader`) y Anti-Clonación

- **Llaves Hardware (`WebAuthn` / `extractable: false`):** Las llaves locales del dispositivo no son extraíbles y los eventos sanitarios se encadenan con **Hash-Chain** (`prev_hash` + secuencia monotónica `seq`), impidiendo borrar vacunas o períodos de retiro.
- **Integridad Fotográfica (`foto_sha256`):** Cada foto comprimida a WebP vincula su hash SHA-256 al registro firmado.
- **Web NFC Universal + Fallback QR:** Lectura y escritura directa de registros NDEF (`NDEFReader`) para transferir URLs de pasaportes y vitrinas en menos de 1 segundo, con respaldo automático de **Código QR** de alto contraste para iOS o equipos sin chip NFC.
- **Consola API & Simulador de Ataques (Exclusiva `SUPER_ADMIN`):** Permite demostrar en vivo ante auditores o jurados:
  - **Bloqueo de Clonación QR/NFC (`HTTP 409 Conflict · REPLAY_ATTACK_DETECTED`):** Detecta reutilización de `nonce_unico`.
  - **Bloqueo de Alteración de Datos (`HTTP 422 Unprocessable Entity · PQC_SIGNATURE_MISMATCH`):** Detecta cualquier cambio de peso o estado sanitario no re-firmado.
  - **Auditoría Forense en Tiempo Real:** Tabla `auditoria_api_logs` en Turso con código HTTP, latencia en ms y severidad.

---

## 4. Endurecimiento de Seguridad Integral en Producción

- **Cabeceras HTTP Estrictas (`vercel.json`):** `Strict-Transport-Security` (HSTS 2 años + preload), `Content-Security-Policy` (CSP), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` y `Permissions-Policy`.
- **Defensa de Endpoints (`api/lib/security.ts`):**
  - **Rate Limiting (`HTTP 429`):** 60 req/min lectura pública y 20 req/min escritura.
  - **Anti-IDOR Estricto (`HTTP 403`):** Verifica en Turso la propiedad real del recurso (`unidad_id` / `usuario_id`) antes de permitir ediciones o eliminaciones (bypass auditado solo para `SUPER_ADMIN`).
  - **Validación MIME + Magic Bytes (`HTTP 415`):** Acepta exclusivamente `image/webp`, `image/jpeg` e `image/png` hasta `2 MB`, rechazando archivos disfrazados.
  - **Sanitización Anti-XSS:** Limpieza de etiquetas `<script>` y caracteres `< >` en todas las entradas.
- **Recuperación de Contraseña Segura:** Hashing `crypto.scryptSync` + salt aleatorio, código OTP numérico de 6 dígitos con expiración estricta de **5 minutos** y `reset_token` de un solo uso.
- **Blindaje del APK Android TWA:** Vinculación criptográfica mediante `/.well-known/assetlinks.json` (SHA-256 verificado), permisos mínimos estrictos (`INTERNET`, `CAMERA`, `ACCESS_FINE_LOCATION`, `NFC`), cero secretos en el cliente y llaves de firma fuera de Git.
