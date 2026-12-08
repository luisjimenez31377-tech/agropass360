# Estado del Proyecto — AgroPass 360

- **Paso 1 completado:** Migración idempotente en Turso (`usuarios` con `finca`, `ubicacion`, `telefono`, `correo_contacto`, `sitio_web`, `descripcion_empresa`, `empresa_slug`, `logo_empresa_url`, `rol`; `publico_vitrina` en `animales` y `lotes_cultivo`).
- **Onboarding obligatorio tras Google OAuth:** Si el usuario no tiene finca o ubicación en Turso, completa su Unidad de Producción dentro de `authView.ts` (generando `empresa_slug` único) antes de ingresar al panel.
- **Vitrina Pública `/empresa/<slug>`:** Endpoint `GET/POST /api/empresa` (con rewrite `/api/empresa/:slug` y SPA fallback en `vercel.json`) y vista pública glassmorphism sin login con botones de WhatsApp, Llamar, Correo, Sitio Web y catálogo R2.
- **Tarjeta Comercial QR / NFC en Perfil:** Generación de Código QR descargable, enlace copiable y grabación directa en Tag NFC (`NDEFReader` con respaldo visual) dentro de `perfilView.ts`.
- **Enfoque 100 % Online:** Limpieza de controles/banners de modo offline manual en `appShell.ts` y `authView.ts`, manteniendo el indicador `● En Línea · Turso + R2`.
