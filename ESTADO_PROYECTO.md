# Estado del Proyecto — AgroPass 360

- **QR Persistente en Inventario (`dashboardView.ts`):** Cada tarjeta de animal y lote incluye botón **"Ver QR / NFC"** que abre un modal de alto contraste con `https://agropass360.vercel.app/v/<id>`, descarga PNG, copiar enlace y grabación NFC (`NDEFReader`).
- **Selector de Foto Galería + Cámara (`registroView.ts`):** Doble botón **"Subir de Galería"** (`accept="image/*"`, sin `capture`) y **"Tomar Foto"** (`capture="environment"`), preservando la compresión automática WebP para Cloudflare R2.
- **Vitrina Pública y Pasaportes 100 % Online:** Onboarding obligatorio tras Google OAuth, endpoints públicos `/api/empresa/:slug` y `/api/pasaporte/:id`, y rutas SPA `/empresa/<slug>` y `/v/<id>` desplegadas en producción.
