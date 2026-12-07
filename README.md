# AgroPass 360 — Infraestructura Nacional de Trazabilidad y Sanidad Agropecuaria

**AgroPass 360** es una plataforma digital unificada bajo arquitectura **Offline-First** (primero sin conexión), diseñada para operar como un **pasaporte sanitario, productivo y comercial** para cosechas agrícolas y producción pecuaria multiespecie (bovina, bufalina, equina, porcina, ovina, caprina, avícola, cunícola y apícola) en toda Venezuela.

---

## 1. Propuesta de Valor

* **Cero dependencia de internet en campo:** Funciona al 100 % en modo avión mediante almacenamiento local (`SQLite` en navegador) y validación criptográfica offline.
* **Soporte Híbrido NFC + QR:** Lectura y escritura instantánea en etiquetas NFC (aretes ganaderos, precintos de cosecha, identificadores equinos o de lote) en dispositivos compatibles mediante **Web NFC**, con respaldo automático en **código QR** para cualquier teléfono.
* **Criptografía Endurecida por Hardware:** Llaves privadas no extraíbles protegidas por el elemento seguro del dispositivo (**WebAuthn / Web Crypto**), cadena de confianza delegada (**Mini-PKI**), encadenamiento de eventos (**Hash-Chain**) y vinculación al UID físico de fábrica del chip NFC para impedir clonaciones.
* **Unificación agropecuaria multiespecie:** Gestiona bajo una misma unidad de producción lotes agrícolas y módulos pecuarios para bovinos, búfalos, equinos, porcinos, ovinos, caprinos, aves, conejos y abejas, soportando registro `INDIVIDUAL` (arete/chip) o por `LOTE_ANIMAL` (camada/galpón) con atributos dinámicos (`metadatos_especie` en JSON), adaptable por ejes productivos (Llanos, Andes, Zulia, Centro y Oriente).
* **Evidencia fotográfica offline verificable:** Captura y compresión automática en el cliente a **WebP (~60–80 KB)** almacenada en `IndexedDB`, con hash `foto_sha256` incrustado en el payload firmado Ed25519 del QR/NFC para validar offline la autenticidad visual y soporte opcional de subida diferida a **Vercel Blob** (con Cloudflare R2 como alternativa de producción).
* **Control `SUPER_ADMIN` y Monetización SaaS configurable:** Rol `SUPER_ADMIN` con CRUD al 100 % sobre toda la plataforma e interruptor maestro de cobro (inicia desactivado/gratuito para el evento), con **1 Plan Semilla en `$0`** y hasta **3 planes mensuales configurables en USD** con conversión automática a Bolívares (`Bs.`) vía tasa oficial BCV.

---

## 2. Stack Tecnológico

| Capa | Tecnología | Propósito |
| :--- | :--- | :--- |
| **Frontend (PWA / APK)** | TypeScript + Vite + Tailwind + `vite-plugin-pwa` | Despliegue principal como PWA en **Vercel**, empaquetable a `.apk` nativo para Android mediante **Capacitor / TWA** sin reescribir código, con funcionamiento offline, Web NFC (`NDEFReader`) y escáner QR. |
| **Base de Datos Local** | SQLite WASM (`wa-sqlite` / `SQLocal` sobre OPFS) + `IndexedDB` | Persistencia relacional local, almacenamiento de evidencias WebP offline y última tasa BCV. |
| **Criptografía Offline** | WebAuthn + Web Crypto (`ECDSA P-256` / `Ed25519`) + `CBOR` | Protección de llaves en hardware, certificados delegados, `foto_sha256` y empaquetado binario compacto. |
| **Backend / Edge API** | **Vercel** (Serverless Functions en TypeScript) | Endpoints ligeros (`/api/sync`, `/api/pull`, `/api/cert`, `/api/tasa-bcv`) para sincronización diferencial, certificados y tasa oficial BCV. |
| **Base de Datos y Media Nube** | **Turso** (`@libsql/client`) + **Vercel Blob** (opcional) | Consolidación nacional en `libSQL` y almacenamiento diferido opcional de evidencias WebP en **Vercel Blob** (con Cloudflare R2 como alternativa de producción). |

---

## 3. Estructura del Repositorio

```text
agropass-360/
├── docs/
│   ├── ARQUITECTURA.md             # Diseño offline-first, Mini-PKI, Hash-Chain y Web NFC
│   ├── BASE_DE_DATOS.md            # Esquema SQLite/Turso con soporte de UID NFC y certificados
│   └── PLAN_IMPLEMENTACION_MVP.md  # Hoja de ruta para la demo en Innova Agrotech
├── api/                            # Serverless Functions para Vercel
│   ├── sync.ts                     # Recepción de eventos offline, verificación de cadena y escritura en Turso
│   ├── pull.ts                     # Descarga incremental de cambios por finca/región
│   ├── cert.ts                     # Emisión/renovación de Certificados de Delegación (Mini-PKI)
│   ├── tasa-bcv.ts                 # Consulta y caché de tasa oficial USD/Bs. (BCV)
│   └── health.ts                   # Verificación de estado del servicio
├── src/
│   ├── db/
│   │   ├── schema.sql              # DDL único (SQLite local + Turso nube)
│   │   ├── localDb.ts              # Inicialización y consultas en navegador
│   │   └── tursoClient.ts          # Conexión segura a Turso desde Vercel
│   ├── crypto/
│   │   ├── hardwareSigner.ts       # WebAuthn / Web Crypto no extraíble + Hash-Chain
│   │   └── pkiVerifier.ts          # Validación offline de Mini-PKI, payload CBOR, foto_sha256 y UID NFC
│   ├── hardware/
│   │   └── nfcQrBridge.ts          # Abstracción híbrida Web NFC (NDEFReader) + Fallback QR
│   ├── sync/
│   │   └── syncEngine.ts           # Cola de eventos pendientes, subida diferida a R2 y Delta Sync
│   └── ui/                         # Vistas: Cultivos, Multiespecie, Captura WebP, Lector NFC/QR, Super Admin
├── public/
│   ├── manifest.json               # Manifiesto PWA instalable
│   └── sw.js                       # Service Worker para caché estático
├── .env.example                    # Variables de entorno requeridas
├── package.json
└── vercel.json
```

---

## 4. Configuración Rápida

### Variables de Entorno (`.env.example` / Configuración Diferida)

Las credenciales en la nube se configurarán posteriormente mediante `.env` antes del despliegue en Vercel; **el desarrollo local es 100 % operativo sin cuentas activas en la nube** (usando SQLite local + `IndexedDB` + caché local).

```env
# Turso (libSQL en la nube - diferido)
TURSO_DATABASE_URL="libsql://agropass360-nacional-usuario.turso.io"
TURSO_AUTH_TOKEN="tu_token_de_turso"

# Vercel Blob (Almacenamiento WebP opcional para MVP - diferido)
BLOB_READ_WRITE_TOKEN=""

# Cloudflare R2 (Alternativa de producción - diferido)
R2_ACCOUNT_ID=""
R2_ACCESS_KEY_ID=""
R2_SECRET_ACCESS_KEY=""
R2_BUCKET_NAME="agropass360-evidencias"
R2_PUBLIC_URL=""

# Criptografía Mini-PKI y Tasa BCV
ROOT_PRIVATE_KEY="llave_privada_raiz_para_firmar_delegaciones"
ROOT_PKI_PUBLIC_KEY="llave_publica_raiz_embebida_en_pwa"
BCV_API_URL="https://ve.dolarapi.com/v1/dolares/oficial"
```

### Comandos Principales
```bash
# Instalar dependencias
npm install

# Ejecutar entorno local (PWA + funciones Vercel con HTTPS local para WebAuthn y Web NFC)
npx vercel dev

# Aplicar esquema SQL en Turso
turso db shell agropass360-nacional < src/db/schema.sql
```