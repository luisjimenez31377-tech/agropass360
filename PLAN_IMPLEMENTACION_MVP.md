# Plan de Implementación del MVP — Innova Agrotech (Valencia)

Hoja de ruta dividida en 4 fases para construir un prototipo funcional, desplegado en **Vercel + Turso**, listo para demostrar en vivo con **criptografía endurecida por hardware**, **Web NFC** y respaldo **QR offline**.

---

## Fase 1: Base de Datos y Entorno Nube (Día 1)

* **Objetivo:** Tener la base de datos nacional operativa en Turso y el proyecto base en Vercel con HTTPS habilitado (requisito obligatorio del navegador para WebAuthn y Web NFC).
* **Tareas:**
  1. Crear base de datos local SQLite/IndexedDB y preparar la base nacional en Turso (`turso db create agropass360-nacional`).
  2. Aplicar `src/db/schema.sql` (con soporte multiespecie, `evidencias_multimedia`, `configuracion_sistema`, `planes_suscripcion` y `suscripciones_unidad`).
  3. Inicializar proyecto TypeScript/Vite con `vite-plugin-pwa` y codificación `cbor-x`.
  4. Documentar `.env.example` para desarrollo local 100 % operativo sin cuentas nube activas; las credenciales de Turso (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`), Cloudflare R2 (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_URL`), `ROOT_PRIVATE_KEY` y `BCV_API_URL` se configurarán vía `.env` antes del despliegue en Vercel.

---

## Fase 2: Criptografía de Hardware y Puente NFC/QR (Días 2–3)

* **Objetivo:** Blindar la emisión offline mediante hardware del teléfono y habilitar lectura/escritura híbrida NFC + QR.
* **Tareas:**
  1. Implementar `src/crypto/hardwareSigner.ts` usando **WebAuthn / Web Crypto** (`extractable: false`) para vincular la firma a la biometría/PIN del teléfono.
  2. Implementar `src/crypto/pkiVerifier.ts` para verificar sin internet:
     * Validez del Certificado de Delegación contra la Llave Raíz embebida.
     * Integridad de la `Hash-Chain` (`prev_hash` y `seq`).
     * Coincidencia exacta del `nfc_uid` físico y del `foto_sha256` incrustado en el payload firmado Ed25519 del QR/NFC.
  3. Implementar `src/hardware/nfcQrBridge.ts` usando `NDEFReader` (Web NFC) cuando esté disponible en el dispositivo y conmutación automática a cámara/generador QR en equipos sin NFC.
  4. Implementar captura y compresión automática en el cliente a **WebP (~60–80 KB)** almacenada en `IndexedDB` para operación en modo avión.

---

## Fase 3: Motor de Sincronización (`syncEngine.ts` + API Vercel) (Día 4)

* **Objetivo:** Sincronización diferencial idempotente al recuperar señal móvil o Wi-Fi.
* **Tareas:**
  1. Crear `api/cert.ts` para emitir certificados delegados de 30 días a usuarios autenticados (`SUPER_ADMIN`, `PRODUCTOR`, `VETERINARIO`, `INSPECTOR`).
  2. Crear `api/sync.ts` en Vercel para validar firmas, verificar `prev_hash`, subir evidencias WebP diferidas a **Cloudflare R2** (guardando URL + `foto_sha256` en Turso) y ejecutar lotes `INSERT OR IGNORE`.
  3. Crear `api/pull.ts` para descargar deltas por estado (`VE-G`, `VE-J`, etc.).
  4. Crear `api/tasa-bcv.ts` conectado a `https://ve.dolarapi.com/v1/dolares/oficial` para calcular montos en `Bs.` y guardar la última tasa en `IndexedDB`.

---

## Fase 4: Interfaz de Usuario y Guion de Demo en Vivo (Días 5–6)

* **Objetivo:** Pulir la interfaz móvil y preparar una demostración de alto impacto técnico para el jurado.
* **Pantallas indispensables del MVP:**
  1. **Panel de Unidad Productiva:** Indicador de seguridad de hardware activo, estado de conectividad (`MODO AVIÓN / OFFLINE` vs `NUBE TURSO SINCRONIZADA`), lotes agrícolas activos y selector pecuario multiespecie (bovino, bufalino, equino, porcino, ovino, caprino, avícola, cunícola y apícola).
  2. **Registro Rápido Multiespecie + Captura de Fotos Offline:** Alta de cosecha o registro `INDIVIDUAL` (arete/chip) / `LOTE_ANIMAL` (camada/galpón) con `metadatos_especie`, captura fotográfica comprimida a WebP (~60–80 KB) en `IndexedDB`, firma biométrica (`foto_sha256` incluido) y grabación en tag NFC o QR.
  3. **Auditoría Híbrida (NFC + QR) Anti-Clonación:**
     * Muestra sello verde cuando el certificado Mini-PKI, la cadena de eventos, el UID físico NFC y el `foto_sha256` de la evidencia son auténticos.
     * Dispara alerta roja inmediata ante: **Etiqueta NFC clonada** (cambio de UID físico), **Payload o foto alterada** o **Animal en período de retiro sanitario**.
  4. **Panel CRUD `SUPER_ADMIN` y Gestor de Planes / Tasa BCV:** Gestión completa (Crear, Leer, Actualizar, Eliminar) sobre usuarios, unidades de producción, animales, cultivos, certificados, interruptor maestro de cobro (iniciado desactivado/gratuito), Plan Semilla `$0` + hasta 3 planes mensuales configurables en USD y conversión en tiempo real a `Bs.` con tasa oficial BCV.
  5. **Consola Nacional (Turso):** Vista consolidada por estados de Venezuela que se actualiza en vivo al reconectar los teléfonos.