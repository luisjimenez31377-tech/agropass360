# Modelo de Base de Datos Unificado (`schema.sql`)

Este esquema es compatible tanto con **SQLite local** (en el dispositivo) como con **Turso (`libSQL`)** en la nube. Incorpora soporte para identificadores físicos **NFC UID**, certificados delegados **Mini-PKI** y encadenamiento criptográfico **Hash-Chain**.

---

## 1. Script DDL (`src/db/schema.sql`)

```sql
PRAGMA foreign_keys = ON;

-- 1. Unidades de Producción (Fincas, Hatos, Caballerizas)
CREATE TABLE IF NOT EXISTS unidades_produccion (
    id TEXT PRIMARY KEY,                  -- UUIDv7
    nombre TEXT NOT NULL,
    codigo_estado TEXT NOT NULL,          -- Ej: VE-G (Carabobo), VE-J (Guárico), VE-V (Zulia)
    municipio TEXT NOT NULL,
    vocacion TEXT NOT NULL,               -- AGRICOLA | PECUARIA | MIXTA | EQUINA
    propietario_nombre TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 2. Dispositivos Autorizados y Certificados Mini-PKI
CREATE TABLE IF NOT EXISTS credenciales_dispositivo (
    credential_id TEXT PRIMARY KEY,       -- ID de credencial WebAuthn / Dispositivo
    unidad_id TEXT NOT NULL,
    rol TEXT NOT NULL CHECK (rol IN ('PRODUCTOR', 'VETERINARIO', 'INSPECTOR')),
    titular_nombre TEXT NOT NULL,
    registro_colegio TEXT,                -- Nro. de colegio médico veterinario / agrónomo (opcional)
    public_key_spki TEXT NOT NULL,        -- Llave pública del dispositivo en Base64
    delegation_cert TEXT NOT NULL,        -- Certificado firmado por la Llave Raíz Nacional
    expires_at TEXT NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (unidad_id) REFERENCES unidades_produccion(id)
);

-- 3. Lotes de Cultivo (Módulo Agrícola)
CREATE TABLE IF NOT EXISTS lotes_cultivo (
    id TEXT PRIMARY KEY,                  -- UUIDv7
    unidad_id TEXT NOT NULL,
    codigo_lote TEXT NOT NULL,
    nfc_uid TEXT UNIQUE,                  -- UID físico del precinto NFC (opcional)
    rubro TEXT NOT NULL,                  -- Ej: Maiz Blanco, Cafe, Citricos, Papa
    variedad TEXT,
    superficie_ha REAL NOT NULL,
    fecha_siembra TEXT NOT NULL,
    fecha_cosecha_estimada TEXT,
    estado_lote TEXT NOT NULL DEFAULT 'ACTIVO', -- ACTIVO | COSECHADO | DESPACHADO
    ultimo_hash TEXT NOT NULL,            -- Cabeza actual de la Hash-Chain
    seq_actual INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (unidad_id) REFERENCES unidades_produccion(id)
);

-- 4. Animales (Módulo Bovino y Equino Unificado)
CREATE TABLE IF NOT EXISTS animales (
    id TEXT PRIMARY KEY,                  -- UUIDv7
    unidad_id TEXT NOT NULL,
    especie TEXT NOT NULL CHECK (especie IN ('BOVINO', 'EQUINO')),
    identificador_visual TEXT NOT NULL,   -- Arete, hierro o tatuaje
    nfc_uid TEXT UNIQUE,                  -- UID físico de fábrica del arete/chip NFC (anti-clonación)
    nombre TEXT,
    raza TEXT NOT NULL,
    sexo TEXT NOT NULL CHECK (sexo IN ('M', 'H')),
    fecha_nacimiento TEXT,
    proposito TEXT NOT NULL,              -- LECHE | CEBA | CRIA | DEPORTE | TRABAJO
    peso_actual_kg REAL,
    estado_sanitario TEXT NOT NULL DEFAULT 'APTO', -- APTO | EN_RETIRO | CUARENTENA
    fecha_fin_retiro TEXT,                -- Control estricto de retiro de medicamentos
    ultimo_hash TEXT NOT NULL,            -- Cabeza actual de la Hash-Chain
    seq_actual INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (unidad_id) REFERENCES unidades_produccion(id)
);

-- 5. Eventos de Trazabilidad, Sanidad y Movilización (Libro Mayor Encadenado)
CREATE TABLE IF NOT EXISTS eventos_trazabilidad (
    event_id TEXT PRIMARY KEY,            -- UUIDv7 (clave de idempotencia)
    unidad_id TEXT NOT NULL,
    credential_id TEXT NOT NULL,          -- Dispositivo que firmó el evento
    entidad_tipo TEXT NOT NULL CHECK (entidad_tipo IN ('LOTE', 'ANIMAL')),
    entidad_id TEXT NOT NULL,
    seq INTEGER NOT NULL,                 -- Número secuencial en la cadena de la entidad
    prev_hash TEXT NOT NULL,              -- SHA-256 del evento anterior
    event_hash TEXT NOT NULL,             -- SHA-256 del evento actual
    categoria_evento TEXT NOT NULL,       -- VACUNA | DESPARASITACION | HERRAJE | COSECHA | INSUMO | MOVILIZACION
    descripcion TEXT NOT NULL,
    producto_aplicado TEXT,
    dosis TEXT,
    dias_retiro INTEGER DEFAULT 0,
    firma_hardware TEXT NOT NULL,         -- Firma criptográfica generada por WebAuthn / Web Crypto
    fecha_evento TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (unidad_id) REFERENCES unidades_produccion(id),
    FOREIGN KEY (credential_id) REFERENCES credenciales_dispositivo(credential_id)
);

-- 6. Tabla Exclusiva del Cliente PWA: Cola de Sincronización Offline
CREATE TABLE IF NOT EXISTS sync_outbox (
    event_id TEXT PRIMARY KEY,
    tabla_destino TEXT NOT NULL,
    operacion TEXT NOT NULL CHECK (operacion IN ('INSERT', 'UPDATE')),
    payload_cbor_b64 TEXT NOT NULL,       -- Payload binario compacto listo para envío
    firma_hardware TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SYNCED', 'ERROR')),
    intentos INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

-- Índices para consultas rápidas por región, NFC y cadena de eventos
CREATE INDEX IF NOT EXISTS idx_unidades_estado ON unidades_produccion(codigo_estado);
CREATE INDEX IF NOT EXISTS idx_lotes_unidad ON lotes_cultivo(unidad_id);
CREATE INDEX IF NOT EXISTS idx_animales_unidad ON animales(unidad_id, especie);
CREATE INDEX IF NOT EXISTS idx_animales_nfc ON animales(nfc_uid);
CREATE INDEX IF NOT EXISTS idx_eventos_entidad ON eventos_trazabilidad(entidad_tipo, entidad_id, seq);
```