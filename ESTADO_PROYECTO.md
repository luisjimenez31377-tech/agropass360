# Estado del Proyecto — AgroPass 360

- **Preservación de formulario al subir fotos (`registroView.ts`):** Botones de Galería/Cámara con `type="button"` y `e.preventDefault()`, actualización exclusiva del contenedor de vista previa `#registro-photo-status` sin re-renderizar el formulario y respaldo automático en `sessionStorage` (`agropass_draft_registro`) que se limpia solo al guardar en Turso.
- **Subida visible y persistente de Logo de Empresa (`perfilView.ts`, `publicEmpresaView.ts`, `api/empresa.ts`):** Avatar circular interactivo + botones **"🖼️ Subir Logo (Galería)"** y **"📸 Tomar Foto del Logo"** con actualización instantánea de vista previa sin recargar ni cambiar de pestaña, guardado en R2 y Turso, y sincronización en `/empresa/:slug`.
- **Fase 1 Estable en Producción:** Google OAuth universal con `SUPER_ADMIN`, persistencia 100 % en Turso + Cloudflare R2, GPS opcional autorizado y pasaportes públicos QR/NFC (`/v/:id` y `/empresa/:slug`).
