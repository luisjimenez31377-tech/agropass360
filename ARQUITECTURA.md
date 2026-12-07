# Arquitectura Técnica — AgroPass 360 (Criptografía Endurecida + Web NFC + Turso)

Este documento define el diseño técnico para garantizar operatividad total sin conexión a internet, resistencia a clonación física de etiquetas y autenticidad criptográfica verificable en cualquier punto del país. El despliegue principal del MVP es una **PWA en Vercel**, empaquetable a `.apk` nativo para Android mediante **Capacitor / TWA** sin reescribir código.

---

## 1. Criptografía Offline Endurecida

Para operar en alcabalas sanitarias, subastas ganaderas y centros de acopio sin depender de conexión a la nube, el sistema implementa cuatro capas de seguridad:

### A. Llaves Protegidas por Hardware (WebAuthn / Web Crypto)
* Las llaves privadas del productor o médico veterinario **nunca** se almacenan en `localStorage` ni en texto plano en `IndexedDB`.
* Se generan mediante **WebAuthn (Passkeys)** o `SubtleCrypto` con `extractable: false`, quedando alojadas dentro del elemento seguro / TEE del teléfono.
* Cada emisión de lote o evento sanitario requiere desbloqueo biométrico (huella/rostro) o PIN local del dispositivo.

### B. Cadena de Confianza Delegada (Mini-PKI Offline)
* **Llave Raíz Nacional:** Embebida como llave pública en el bundle estático de la PWA (`sw.js`).
* **Certificado de Delegación:** Cuando el productor, veterinario o administrador se autentica con red (ej. una vez cada 30 días), el endpoint `/api/cert` firma su llave pública de dispositivo con la Llave Raíz, incluyendo rol (`SUPER_ADMIN`, `PRODUCTOR`, `VETERINARIO`, `INSPECTOR`), código de estado y fecha de expiración (`exp`).
* **Auditoría sin internet:** Cualquier teléfono inspector verifica offline la cadena completa:
  $$\text{Llave Raíz} \rightarrow \text{Certificado del Emisor (vigente)} \rightarrow \text{Firma del Lote/Animal}$$

### C. Encadenamiento de Eventos (*Hash-Chain*)
* Cada evento registrado sobre un lote o animal incorpora el `SHA-256` del evento inmediato anterior (`prev_hash`) y un número de secuencia monotónico (`seq`).
* Impide que un actor malicioso borre tratamientos veterinarios recientes (como antibióticos con tiempo de retiro vigente) o presente una captura antigua como estado actual.

### D. Serialización Binaria Compacta (`CBOR` + `Base64URL`)
* Los certificados se codifican en formato binario **CBOR** (~200–230 bytes en total), incluyendo el resumen `foto_sha256` firmado con **Ed25519**, permitiendo caber holgadamente tanto en tags NFC económicos (**NTAG213 / NTAG215**) como en códigos QR de alta densidad y lectura rápida.

---

## 2. Integración Híbrida: Web NFC + Fallback QR

La capa `nfcQrBridge.ts` detecta automáticamente las capacidades físicas del dispositivo (`'NDEFReader' in window`):

### Flujo con NFC Nativo (Android compatible)
1. **Vinculación al UID físico anti-clonación:**
   * Al inicializar un arete bovino, identificador equino o precinto de cosecha, la app lee el número de serie de fábrica inmutable del chip (`message.serialNumber`, ej. `04:A2:3B:19:8F:21:80`).
   * Ese `nfc_uid` se incorpora dentro del bloque firmado criptográficamente.
   * **Detección de clonación offline:** Si alguien copia los bytes del tag a otra etiqueta NFC vacía, al acercar el teléfono el `serialNumber` leído por hardware diferirá del `nfc_uid` firmado, disparando una alerta crítica de **ETIQUETA CLONADA**.
2. **Operación en corral:** Lectura y actualización de ficha por aproximación en menos de 0.5 segundos, sin necesidad de cámara ni buena iluminación.

### Fallback Automático a QR (Dispositivos sin NFC o iOS)
* Genera y escanea un código QR que transporta exactamente el mismo payload binario CBOR firmado (con `nfc_uid = null`), manteniendo compatibilidad universal entre productores, transportistas y agroindustrias.

---

## 3. Sincronización Diferencial Idempotente (*Delta Sync*)

1. **Cola Local (`sync_outbox`):** Cada operación inserta el registro en SQLite local y encola el evento firmado con su `event_id` (`UUIDv7`).
2. **`POST /api/sync` (Vercel → Turso):**
   * Valida la cadena de certificados Mini-PKI, la firma del dispositivo y la continuidad del `prev_hash`.
   * Ejecuta inserciones por lotes en **Turso** usando `INSERT OR IGNORE` sobre `event_id` para garantizar idempotencia ante cortes de señal.
3. **`GET /api/pull` (Turso → PWA):** Descarga únicamente las actualizaciones incrementales posteriores a `last_pulled_at` filtradas por unidad productiva o estado.

---

## 4. Evidencia Fotográfica Offline (`IndexedDB` + Vercel Blob Opcional)

1. **Compresión en el cliente:** Al capturar una foto del animal, lote pecuario (`INDIVIDUAL` o `LOTE_ANIMAL`) o cultivo en modo avión, la PWA comprime la imagen automáticamente en navegador a **WebP (~60–80 KB)** y la almacena localmente en `IndexedDB`.
2. **Integridad criptográfica (`foto_sha256`):** Se calcula el hash SHA-256 del binario WebP y se incrusta en el payload firmado **Ed25519** del QR/NFC, permitiendo validar offline que la fotografía mostrada corresponde exactamente al animal o lote auditado.
3. **Subida diferida opcional:** Para el MVP, el almacenamiento principal opera en `IndexedDB` local con soporte opcional de subida diferida a **Vercel Blob** (`BLOB_READ_WRITE_TOKEN`), dejando **Cloudflare R2** como alternativa de producción en `.env.example` y manteniendo la base de datos ligera (solo URL + `foto_sha256` en Turso).

---

## 5. Rol `SUPER_ADMIN`, Monetización SaaS y Endpoint `/api/tasa-bcv`

* **Permisos `SUPER_ADMIN`:** Posee acceso **CRUD al 100 %** (Crear, Leer, Actualizar y Eliminar) sobre usuarios/credenciales, unidades de producción, animales multiespecie, cultivos, certificados Mini-PKI, planes de suscripción y configuración global del sistema.
* **Interruptor maestro de cobro:** Controlado por `SUPER_ADMIN` en `configuracion_sistema` (`cobro_activo = 0` por defecto al inicio para el evento y despliegue inicial, operando de forma gratuita).
* **Esquema de planes:** **1 Plan Semilla en `$0`** (gratuito) más **hasta 3 planes mensuales adicionales configurables en USD** por el `SUPER_ADMIN`.
* **Endpoint `GET /api/tasa-bcv`:** Consulta la API oficial del Dólar BCV (`BCV_API_URL`, por defecto `https://ve.dolarapi.com/v1/dolares/oficial`) para calcular en tiempo real el equivalente en Bolívares (`Bs.`) de cada plan. La PWA guarda la última tasa obtenida en `IndexedDB` para consulta y visualización offline.

---

## 6. Desarrollo Local sin Credenciales Nube

Todas las credenciales externas (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `BLOB_READ_WRITE_TOKEN`, `ROOT_PRIVATE_KEY`, `SUPER_ADMIN_*` y `BCV_API_URL`, además de las variables opcionales de Cloudflare R2 como alternativa de producción) se documentan en `.env.example` y se configuran de forma diferida mediante `.env` antes del despliegue en **Vercel**. Durante el desarrollo local, la PWA opera al 100 % con SQLite local, `IndexedDB` y mocks/caché local sin requerir cuentas activas en la nube.