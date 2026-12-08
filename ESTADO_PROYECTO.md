# Estado del Proyecto — AgroPass 360

- **FASE 1 COMPLETADA:** Onboarding obligatorio de Unidad Productiva tras Google OAuth, persistencia 100 % en Turso + Cloudflare R2 (`GET /api/health` verificado), resolución automática de llaves foráneas y rol `SUPER_ADMIN` unificado.
- **Logo Circular Personalizado de Finca/Empresa:** Selector opcional (Galería y Cámara) en onboarding (`authView.ts`) y perfil (`perfilView.ts`) con compresión automática a WebP cuadrado en Cloudflare R2 (`logo_empresa_url`) y avatar circular con borde dorado `#d4af37` en `/empresa/:slug`.
- **Geolocalización GPS Opcional Autorizada:** Columnas `latitud`, `longitud` y `ubicacion_publica` en Turso, botón **"Capturar Ubicación GPS Actual"** (`enableHighAccuracy: true`) e interruptor de autorización pública; botón **"Ver Ubicación en Mapa"** (Google Maps) visible únicamente cuando `ubicacion_publica === 1`.
- **Pasaportes QR / NFC Públicos:** URLs absolutas `https://agropass360.vercel.app/v/<token>` y `/empresa/<slug>`, imágenes `object-contain` sin recorte, QR persistente en inventario y flujo completo Web Share + NFC.
