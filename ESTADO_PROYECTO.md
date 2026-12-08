# Estado del Proyecto — AgroPass 360

- **Imágenes íntegras sin recorte (`object-contain`):** Fotografías de animales y cultivos en pasaporte público (`/v/:id`), vitrina de empresa (`/empresa/:slug`) y vista previa de registro con `object-contain`, fondo suave `rgba(15, 61, 36, 0.06)` y bordes redondeados (`16px`).
- **Transferencia directa y flujo completo NFC (`shareNfcHelper.ts`):** Botones **Enviar / Pasar Pasaporte** (Web Share API con respaldo de portapapeles), **Grabar en Tag / Arete NFC** (`NDEFReader().write`) y **Recibir / Leer Tag NFC** (`NDEFReader().scan`) integrados en modal QR, pasaporte emitido y perfil de empresa.
- **Vitrina Pública, QR Persistente y Galería/Cámara:** Onboarding obligatorio tras Google OAuth, QR persistente en inventario, selector dual Galería/Cámara y enfoque 100 % online (`● En Línea · Turso + R2`).
