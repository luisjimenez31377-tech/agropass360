# Plan de Implementación del MVP — Innova Agrotech (Valencia)

Hoja de ruta dividida en 4 fases para construir un prototipo funcional, desplegado en **Vercel + Turso**, listo para demostrar en vivo con **criptografía endurecida por hardware**, **Web NFC** y respaldo **QR offline**.

---

## Fase 1: Base de Datos y Entorno Nube (Día 1)

* **Objetivo:** Tener la base de datos nacional operativa en Turso y el proyecto base en Vercel con HTTPS habilitado (requisito obligatorio del navegador para WebAuthn y Web NFC).
* **Tareas:**
  1. Crear base de datos en Turso (`turso db create agropass360-nacional`).
  2. Aplicar `src/db/schema.sql` en Turso.
  3. Inicializar proyecto TypeScript/Vite con `vite-plugin-pwa` y codificación `cbor-x`.
  4. Generar el par de llaves de la **Autoridad Raíz Nacional** y configurar `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` y `ROOT_PKI_PRIVATE_KEY` en Vercel.

---

## Fase 2: Criptografía de Hardware y Puente NFC/QR (Días 2–3)

* **Objetivo:** Blindar la emisión offline mediante hardware del teléfono y habilitar lectura/escritura híbrida NFC + QR.
* **Tareas:**
  1. Implementar `src/crypto/hardwareSigner.ts` usando **WebAuthn / Web Crypto** (`extractable: false`) para vincular la firma a la biometría/PIN del teléfono.
  2. Implementar `src/crypto/pkiVerifier.ts` para verificar sin internet:
     * Validez del Certificado de Delegación contra la Llave Raíz embebida.
     * Integridad de la `Hash-Chain` (`prev_hash` y `seq`).
     * Coincidencia exacta del `nfc_uid` físico contra el payload firmado.
  3. Implementar `src/hardware/nfcQrBridge.ts` usando `NDEFReader` (Web NFC) cuando esté disponible en el dispositivo y conmutación automática a cámara/generador QR en equipos sin NFC.

---

## Fase 3: Motor de Sincronización (`syncEngine.ts` + API Vercel) (Día 4)

* **Objetivo:** Sincronización diferencial idempotente al recuperar señal móvil o Wi-Fi.
* **Tareas:**
  1. Crear `api/cert.ts` para emitir certificados delegados de 30 días a productores y veterinarios autenticados.
  2. Crear `api/sync.ts` en Vercel para validar firmas, verificar `prev_hash` y ejecutar lotes `INSERT OR IGNORE` en **Turso**.
  3. Crear `api/pull.ts` para descargar deltas por estado (`VE-G`, `VE-J`, etc.).

---

## Fase 4: Interfaz de Usuario y Guion de Demo en Vivo (Días 5–6)

* **Objetivo:** Pulir la interfaz móvil y preparar una demostración de alto impacto técnico para el jurado.
* **Pantallas indispensables del MVP:**
  1. **Panel de Unidad Productiva:** Indicador de seguridad de hardware activo, estado de conectividad (`MODO AVIÓN / OFFLINE` vs `NUBE TURSO SINCRONIZADA`), lotes activos, rebaño bovino y caballeriza.
  2. **Registro Rápido con Firma Biométrica:** Alta de cosecha o aplicación de vacuna/herraje firmada con huella/PIN y grabación directa en tag NFC (o generación de QR).
  3. **Auditoría Híbrida (NFC + QR) Anti-Clonación:**
     * Muestra sello verde cuando el certificado Mini-PKI, la cadena de eventos y el UID físico NFC son auténticos.
     * Dispara alerta roja inmediata ante: **Etiqueta NFC clonada** (cambio de UID físico), **Payload alterado** o **Animal en período de retiro sanitario**.
  4. **Consola Nacional (Turso):** Vista consolidada por estados de Venezuela que se actualiza en vivo al reconectar los teléfonos.