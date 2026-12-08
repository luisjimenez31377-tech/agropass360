# 00 · Índice Maestro y Guía de Contexto para IA — AgroPass 360

> **Instrucciones para cualquier Inteligencia Artificial (NotebookLM, Gamma, ChatGPT, Claude, Gemini, Canva):**
> Este paquete de documentos describe el proyecto **AgroPass 360** con precisión técnica, comercial, operativa y legal. Úsalo como **única fuente de verdad** para redactar diapositivas, resúmenes ejecutivos, guiones de voz o respuestas al jurado de un **Pitch Day virtual (5 minutos de presentación + 5 minutos de preguntas)**.

---

## 1. Ficha Rápida del Proyecto (Hechos Verificados)

- **Nombre oficial:** AgroPass 360
- **Subtítulo oficial:** Trazabilidad Agropecuaria Inmutable y Vitrina Comercial Inteligente
- **Propuesta de valor en 1 frase:** Un *"Mercado Libre agropecuario verificable"* donde cada ejemplar pecuario o lote agrícola pasa por validación documental previa, obtiene un Pasaporte Digital blindado con criptografía post-cuántica operable por NFC/QR sin internet, y se exhibe en una vitrina pública para venta directa sin intermediarios.
- **Estado actual:** **Producto real desplegado en producción** (no es mockup ni idea en papel).
- **URL en producción:** `https://agropass360.vercel.app`
- **App móvil nativa:** APK Android TWA (`AgroPass360.apk`, paquete `app.vercel.agropass360.twa`, 2.4 MB, pantalla completa verificada mediante Digital Asset Links SHA-256).
- **Cobertura productiva actual:** 9 especies pecuarias (individual y por lote) + 12 rubros agrícolas clave de Venezuela.

---

## 2. Identidad Visual Recomendada para Diapositivas

| Rol Visual | Color Hex | Uso Sugerido |
| :--- | :--- | :--- |
| **Primario (Fondo / Títulos)** | `#1B4332` (Verde Bosque) | Encabezados, tarjetas destacadas, portada y cierre |
| **Acento Premium / Verificación** | `#D4AF37` (Dorado Institucional) | Sellos verificados, bordes de tarjetas activas, métricas clave |
| **Fondo Claro / Lectura** | `#F5F7F2` (Marfil Agrícola) | Fondo limpio de láminas de contenido para máxima legibilidad |
| **Acento Campo / Pecuario** | `#9C4F32` (Terracota) | Etiquetas de dolor/problema, alertas sanitarias y acentos secundarios |
| **Texto Principal** | `#1F2421` (Carbón Oscuro) | Cuerpo de texto y tablas |

---

## 3. Reglas de Redacción para Generar Slides Efectivas

1. **Regla de brevedad:** Máximo 35–45 palabras visibles por diapositiva; el detalle va en las notas del orador.
2. **Lenguaje dual:** Tono ejecutivo y comercial para negocio; terminología exacta cuando se mencionan estándares (`NIST FIPS 204 ML-DSA-65`, `Ed25519`, `SHA3-256`, `Web NFC`, `Turso`, `Cloudflare R2`).
3. **No exagerar ni inventar métricas:** Presentar las capacidades reales ya desplegadas y diferenciar claramente el estado actual (MVP en producción gratuita) de la fase de escalamiento (planes Pro/B2B y recursos solicitados).
4. **Énfasis en 3 diferenciadores clave:**
   - Validación documental previa obligatoria antes de publicar (anti-fraude / existencia real).
   - Criptografía híbrida post-cuántica verificable en 1 segundo vía QR/NFC sin iniciar sesión.
   - Monetización asimétrica tipo marketplace (100 % gratis para compradores, cobro exclusivo a fincas/empresas oferentes).

---

## 4. Mapa de Archivos del Kit (`docs/pitch-kit/`)

1. **`00_INDICE_Y_GUIA_IA.md`** *(este archivo)* — Reglas globales, hechos verificados e identidad visual.
2. **`01_PROBLEMA_SOLUCION_MARKETPLACE.md`** — Problema, afectados, solución en producción, analogía Mercado Libre agropecuario y validación documental previa.
3. **`02_ARQUITECTURA_CRIPTOGRAFIA_Y_SEGURIDAD.md`** — PQC (ML-DSA-65 + Ed25519), NFC/QR offline-first, stack serverless, blindaje HTTP/Anti-IDOR y APK TWA.
4. **`03_MODELO_NEGOCIO_ESCALABILIDAD_Y_RECURSOS.md`** — Monetización asimétrica, planes USD/Bs. BCV, escalabilidad, 5 rubros de recursos y marco legal venezolano (Infogobierno, LOCTI, 7T, 14 Motores, SAPI, INSAI).
5. **`04_ESTRUCTURA_DIAPOSITIVAS_SLIDE_BY_SLIDE.md`** — Contenido listo lámina por lámina (8 slides cronometradas para 5:00 min exactos).
6. **`05_BANCO_PREGUNTAS_JURADO_Y_DEMO_VIVA.md`** — 9 preguntas difíciles con respuestas de 25 s + libreto de demostración en vivo.
