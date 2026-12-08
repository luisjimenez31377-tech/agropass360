# Estado del Proyecto — AgroPass 360

- **Auto-registro (`Upsert`) universal con Google OAuth (`api/auth/google.ts`, `authView.ts`):** Cualquier correo nuevo de Google (incluyendo modo incógnito) se registra automáticamente en `usuarios` de Turso con `needsOnboarding: true` (`SUPER_ADMIN` para el correo administrador y `PRODUCTOR` por defecto), y Huella/Face ID sin llave vinculada guía a iniciar sesión primero con Google.
- **Resolución jerárquica de llaves foráneas en Turso (`api/pasaporte.ts`):** `POST /api/pasaporte` garantiza automáticamente las filas padre en orden estricto (`usuarios` → `unidades_produccion` → `credenciales_dispositivo` → `animales`/`lotes_cultivo` → `eventos_trazabilidad` y `evidencias_multimedia`), eliminando `SQLITE_CONSTRAINT: FOREIGN KEY constraint failed`.
- **Persistencia 100 % real en Turso y R2:** Diagnóstico `GET /api/health` verificado en producción, cero fallback local para datos de negocio y consulta pública `/v/:id` sin caché local.
- **QR/NFC, Imágenes `object-contain` y Vitrina Pública:** URLs absolutas `https://agropass360.vercel.app/v/<token>` y `/empresa/<slug>`, QR persistente, selector Galería/Cámara y envío directo Web Share + NFC.
