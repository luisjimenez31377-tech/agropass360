# AgroPass 360 — Infraestructura Nacional de Trazabilidad y Sanidad Agropecuaria

**AgroPass 360** es una plataforma digital unificada bajo arquitectura **Offline-First** (primero sin conexión), diseñada para operar como un **pasaporte sanitario, productivo y comercial** para cosechas agrícolas, ganado bovino y equinos en toda Venezuela.

---

## 1. Propuesta de Valor

* **Cero dependencia de internet en campo:** Funciona al 100 % en modo avión mediante almacenamiento local (`SQLite` en navegador) y validación criptográfica offline.
* **Soporte Híbrido NFC + QR:** Lectura y escritura instantánea en etiquetas NFC (aretes ganaderos, precintos de cosecha, identificadores equinos) en dispositivos compatibles mediante **Web NFC**, con respaldo automático en **código QR** para cualquier teléfono.
* **Criptografía Endurecida por Hardware:** Llaves privadas no extraíbles protegidas por el elemento seguro del dispositivo (**WebAuthn / Web Crypto**), cadena de confianza delegada (**Mini-PKI**), encadenamiento de eventos (**Hash-Chain**) y vinculación al UID físico de fábrica del chip NFC para impedir clonaciones.
* **Unificación agropecuaria nacional:** Gestiona bajo una misma unidad de producción tanto lotes agrícolas como fichas individuales de bovinos y equinos, adaptable por ejes productivos (Llanos, Andes, Zulia, Centro y Oriente).

---

## 2. Stack Tecnológico

| Capa | Tecnología | Propósito |
| :--- | :--- | :--- |
| **Frontend (PWA)** | TypeScript + HTML5/CSS3 + Service Worker | Aplicación instalable, funcionamiento offline, Web NFC (`NDEFReader`) y escáner QR. |
| **Base de Datos Local** | SQLite WASM (`wa-sqlite` / `SQLocal` sobre OPFS) | Persistencia relacional local en el dispositivo móvil con simetría SQL. |
| **Criptografía Offline** | WebAuthn + Web Crypto (`ECDSA P-256` / `Ed25519`) + `CBOR` | Protección de llaves en hardware, certificados delegados y empaquetado binario compacto. |
| **Backend / Edge API** | **Vercel** (Serverless Functions en TypeScript) | Endpoints ligeros (`/api/sync`, `/api/pull`, `/api/cert`) para sincronización diferencial y emisión de certificados. |
| **Base de Datos Nube** | **Turso** (`@libsql/client`) | Consolidación nacional en `libSQL` compartiendo el mismo esquema SQLite del cliente. |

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
│   └── health.ts                   # Verificación de estado del servicio
├── src/
│   ├── db/
│   │   ├── schema.sql              # DDL único (SQLite local + Turso nube)
│   │   ├── localDb.ts              # Inicialización y consultas en navegador
│   │   └── tursoClient.ts          # Conexión segura a Turso desde Vercel
│   ├── crypto/
│   │   ├── hardwareSigner.ts       # WebAuthn / Web Crypto no extraíble + Hash-Chain
│   │   └── pkiVerifier.ts          # Validación offline de Mini-PKI, payload CBOR y UID NFC
│   ├── hardware/
│   │   └── nfcQrBridge.ts          # Abstracción híbrida Web NFC (NDEFReader) + Fallback QR
│   ├── sync/
│   │   └── syncEngine.ts           # Cola de eventos pendientes y Delta Sync idempotente
│   └── ui/                         # Vistas: Cultivos, Bovinos, Equinos, Lector NFC/QR
├── public/
│   ├── manifest.json               # Manifiesto PWA instalable
│   └── sw.js                       # Service Worker para caché estático
├── .env.example                    # Variables de entorno requeridas
├── package.json
└── vercel.json
```

---

## 4. Configuración Rápida

### Variables de Entorno (`.env`)
```env
TURSO_DATABASE_URL="libsql://agropass360-nacional-usuario.turso.io"
TURSO_AUTH_TOKEN="tu_token_de_turso"
ROOT_PKI_PRIVATE_KEY="llave_privada_raiz_para_firmar_delegaciones"
ROOT_PKI_PUBLIC_KEY="llave_publica_raiz_embebida_en_pwa"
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