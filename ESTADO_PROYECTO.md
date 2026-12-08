# Estado del Proyecto — AgroPass 360

- **URL Absoluta en QR y NFC (`buildPublicUrl`):** Todos los QR en pantalla, descargas PNG, enlaces copiables y escrituras `NDEFReader` codifican URLs completas (`https://agropass360.vercel.app/v/<id>` y `https://agropass360.vercel.app/empresa/<slug>`).
- **Endpoint y Vista Pública de Pasaporte (`/v/:id` y `GET /api/pasaporte`):** `api/pasaporte.ts` consulta animales y lotes en Turso con foto R2, historial de eventos, finca propietaria y verificación Hash-Chain sin requerir sesión.
- **Enrutamiento SPA en `vercel.json` y `src/main.ts`:** Rewrites configurados para `/api/pasaporte/:id`, `/api/empresa/:slug`, `/v/:id` y `/empresa/:slug`, renderizando `publicPasaporteView.ts` y `publicEmpresaView.ts` en solo lectura.
- **Onboarding y Vitrina Comercial:** Onboarding obligatorio tras Google OAuth, tarjeta comercial QR/NFC en `perfilView.ts` y enfoque 100 % online (`● En Línea · Turso + R2`).
