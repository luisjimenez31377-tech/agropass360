# Estado del Proyecto — AgroPass 360

- **Persistencia 100 % real en Turso (`api/health.ts`, `api/pasaporte.ts`, `api/empresa.ts`):** Eliminado el respaldo local de datos de negocio (`dashboardView.ts`, `registroView.ts`, `publicPasaporteView.ts`); todas las lecturas y escrituras pasan por `api/*` contra Turso y Cloudflare R2, mostrando errores reales del servidor si falla la conexión.
- **Diagnóstico `GET /api/health` y Variables Verificadas:** Verificadas en Vercel Production todas las variables de Turso (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`), Cloudflare R2 y Google OAuth, con limpieza de comillas/espacios y soporte `libsql://` / `https://`.
- **Google OAuth Unificado con `SUPER_ADMIN` Automático (`api/auth/google.ts`):** `luisjimenez31377@gmail.com` recibe automáticamente el rol `SUPER_ADMIN` en Turso desde cualquier dispositivo o modo incógnito sin depender de credenciales locales del navegador.
- **QR/NFC, Imágenes y Vitrina Pública:** URL absoluta `https://agropass360.vercel.app/v/<token>`, imágenes `object-contain`, flujo completo NFC/Web Share, QR persistente y vitrina pública `/empresa/<slug>`.
