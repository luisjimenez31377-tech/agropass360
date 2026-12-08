# Estado del Proyecto — AgroPass 360

- **Persistencia obligatoria en Turso antes del QR (`POST /api/pasaporte`):** Al crear un animal, lote o evento en `registroView.ts`, el registro se guarda en Turso con `publico_vitrina = 1` (y su foto WebP en Cloudflare R2) antes de emitir el QR con el ID/token real confirmado por Turso.
- **Consulta pública multi-identificador sin caché local (`GET /api/pasaporte`):** Busca por `id`, `identificador_visual` / `codigo_lote` y `token_publico` con `Cache-Control: no-store`, sin falsos 404 y sin depender de `localStorage` ni `IndexedDB` en `/v/:id`.
- **Imágenes `object-contain` y Flujo NFC/Share:** Fotografías completas sin recorte en `/v/:id` y `/empresa/:slug`, QR persistente en inventario, selector Galería/Cámara y botones de envío directo / grabación / lectura NFC.
