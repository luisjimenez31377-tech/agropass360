# Estado del Proyecto — AgroPass 360

- **Subida directa de Logo en Perfil (`perfilView.ts`):** Avatar circular interactivo (88×88px con borde dorado) acompañado de los botones táctiles **"🖼️ Subir Logo (Galería)"** y **"📸 Tomar Foto del Logo"**, con vista previa inmediata, indicador `Subiendo logo a R2...` y guardado automático en Turso (`POST /api/empresa`).
- **Vitrina Pública Sincronizada (`publicEmpresaView.ts`, `api/empresa.ts`):** `GET /api/empresa` responde con `Cache-Control: no-store` y `logo_empresa_url`, mostrando el logotipo real en el avatar circular dorado con respaldo automático a iniciales solo si falla la carga de la imagen.
- **Fase 1 Completa en Producción:** Google OAuth con upsert automático + `SUPER_ADMIN`, persistencia 100 % en Turso + Cloudflare R2, GPS opcional autorizado y pasaportes públicos QR/NFC (`/v/:id` y `/empresa/:slug`).
