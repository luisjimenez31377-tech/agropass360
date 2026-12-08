# 04 · Estructura de Diapositivas Lámina por Lámina (Pitch de 5 Minutos)

> **Uso directo para generadores de presentaciones (NotebookLM, Gamma, Canva, PowerPoint):**
> Cada bloque representa **1 diapositiva** con su tiempo exacto, texto corto visible en pantalla (limpio y escaneable), sugerencia visual y guion oral para el presentador.

---

## SLIDE 1 · Portada y Gancho (`0:00 – 0:30` · 30 s)

- **Título:** AgroPass 360
- **Subtítulo:** Trazabilidad Agropecuaria Inmutable y Vitrina Comercial Inteligente
- **Texto visible en pantalla (máx. 25 palabras):**
  - Pasaportes Digitales con Criptografía Post-Cuántica (`NIST ML-DSA-65`)
  - Operación NFC / QR Offline-First + Vitrina Comercial Directa
  - En producción: `agropass360.vercel.app` · App Android TWA
- **Elemento visual sugerido:** Logo oficial AgroPass 360 sobre fondo Verde Bosque `#1B4332` con detalle dorado `#D4AF37` y mockup de teléfono mostrando un pasaporte verificado.
- **Guion oral:** *"Hoy en el campo un animal de alta genética o un lote de cacao de exportación todavía viaja respaldado por un papel fácil de falsificar. Presentamos **AgroPass 360**, una plataforma ya en producción web y en app Android que convierte cada animal y cosecha en un Pasaporte Digital blindado con criptografía post-cuántica, operable por NFC y QR sin internet, y conectado a una vitrina comercial directa."*

---

## SLIDE 2 · El Problema (`0:30 – 1:15` · 45 s)

- **Título:** El Campo Produce Valor Real, Pero Pierde Confianza en el Papel
- **Bullets visibles en pantalla:**
  - **Falsificación documental:** Guías y certificados sanitarios fáciles de adulterar u omitir retiros.
  - **Historial perdido:** Registros genéticos y productivos dispersos en cuadernos o Excel.
  - **Exceso de intermediarios:** Baja visibilidad directa que castiga el margen del productor.
  - **Fricción para compradores:** Agroindustrias sin verificación rápida de origen e inocuidad.
- **Afectados (pie de lámina):** Productores · Veterinarios/Agrónomos · Mayoristas y Agroindustrias · Entes Sanitarios.
- **Elemento visual sugerido:** 4 iconos minimalistas en tarjetas claras con acento terracota `#9C4F32`.
- **Guion oral:** *"El problema no es falta de producción, sino falta de confianza verificable. Hoy vacunas, pesos y cosechas se llevan en papel o Excel aislado. Eso abre la puerta a guías falsificadas, pérdida de historial genético, intermediarios que capturan el margen del productor y compradores que no pueden verificar en segundos el origen ni el estado sanitario del lote."*

---

## SLIDE 3 · La Solución: "Mercado Libre Agropecuario Verificable" (`1:15 – 1:55` · 40 s)

- **Título:** Un "Mercado Libre Agropecuario" Donde Todo Activo Está Verificado
- **Bullets visibles en pantalla:**
  - **9 Especies Pecuarias + 12 Rubros Agrícolas** de Venezuela listos en producción.
  - **Filtro Documental Obligatorio (KYB):** Carga y validación de guías, hierros o constancias antes de publicar.
  - **Garantía de Existencia Real:** Sin respaldo documental, no se emite pasaporte ni entra a vitrina.
  - **Vitrina Pública Directa (`/empresa/:slug`):** Logo, catálogo certificado, GPS opcional y contacto directo.
- **Elemento visual sugerido:** Diagrama de 4 pasos horizontales: `1. Carga Documentos → 2. Validación → 3. Pasaporte PQC (QR/NFC) → 4. Vitrina Directa al Comprador`.
- **Guion oral:** *"AgroPass 360 funciona como un **Mercado Libre agropecuario verificable**. Pero a diferencia de un clasificado común, ninguna finca puede publicar un animal o cosecha sin pasar antes por una validación documental obligatoria de sus guías sanitarias, hierros o constancias de producción. Solo entonces se emite el Pasaporte Digital y se publica en la Vitrina Pública para vender directo sin intermediarios."*

---

## SLIDE 4 · Tecnología y Blindaje Post-Cuántico (`1:55 – 2:30` · 35 s)

- **Título:** Seguridad de Frontera Mundial en la Palma del Productor
- **Bullets visibles en pantalla:**
  - **Firma Híbrida Post-Cuántica:** `NIST FIPS 204 ML-DSA-65` + `Ed25519` sobre `SHA3-256`.
  - **NFC Universal (`NDEFReader`) + QR:** Enviar/recibir pasaportes y vitrinas en 1 segundo sin login.
  - **Offline-First + Hash-Chain:** Evidencia WebP en Cloudflare R2 (`foto_sha256`) y BD distribuida Turso.
  - **Defensa Activa:** Bloqueo de clonación (`409`), alteración (`422`), Anti-IDOR (`403`) y APK TWA verificado.
- **Elemento visual sugerido:** Captura real del sello verde oscuro **"🛡️ Sello Híbrido Post-Cuántico Verificado · NIST ML-DSA-65 + Ed25519"** y un código QR funcional de muestra.
- **Guion oral:** *"Detrás de una interfaz sencilla corre criptografía de frontera: cada pasaporte se sella con firma híbrida post-cuántica NIST ML-DSA-65 más Ed25519 sobre SHA3-256, operable por NFC y QR incluso con señal limitada. Cualquier comprador verifica autenticidad en un segundo sin iniciar sesión, y nuestro motor bloquea automáticamente clonaciones o alteraciones de datos."*

---

## SLIDE 5 · Modelo de Negocio Asimétrico y Escalabilidad (`2:30 – 3:30` · 60 s)

- **Título:** Gratis para Compradores · Suscripción Exclusiva para Fincas Oferentes
- **Bullets visibles en pantalla:**
  - **Compradores (100 % Gratis y sin registro):** Máximo tráfico y liquidez en la vitrina pública.
  - **Plan Semilla (`$0`):** Adopción masiva sin barrera para pequeños productores.
  - **Plan Pro / Finca (USD / Bs. BCV):** Volumen de pasaportes, validación prioritaria, kits NFC y vitrina destacada.
  - **Licencia Agroindustria (B2B):** API de verificación PQC y auditoría de proveedores.
  - **Arquitectura Serverless:** Vercel + Turso + R2 = costo marginal mínimo y alta escalabilidad regional.
- **Elemento visual sugerido:** Dos columnas contrastadas (`Demanda: 100 % Gratis` vs `Oferta: Planes Pro + B2B`) + barra de escalabilidad serverless.
- **Guion oral:** *"Hoy operamos en fase MVP gratuita para validación temprana, pero nuestra monetización sigue una lógica asimétrica tipo marketplace: el acceso siempre es 100 % gratuito para compradores y agroindustrias, maximizando la demanda. El cobro recae solo sobre las fincas y empresas que publican volumen —con conversión automática a bolívares vía tasa BCV— y licencias B2B para agroindustrias. Gracias al stack serverless, el costo por nuevo productor es mínimo."*

---

## SLIDE 6 · Requerimientos de Recursos para Escalar (`3:30 – 4:10` · 40 s)

- **Título:** Recursos Estratégicos para Acelerar el Despliegue Nacional
- **Tabla / 4 bloques visibles en pantalla:**
  - **Equipos y Tecnología:** Android con NFC, lotes de crotales/etiquetas NTAG215/216, nube escalable (Vercel Pro, Turso, R2).
  - **Talento Humano:** Full-Stack/Criptografía, UX Móvil/Campo, Asesor Veterinario/Agrónomo y Comercial Agro.
  - **Servicios Externos:** Marketing agro segmentado, pasarelas de pago nacionales/internacionales, propiedad intelectual y logística NFC.
  - **Operativos:** Pilotos en fincas aliadas, presencia en ferias/asociaciones, kits demo y contingencia.
- **Elemento visual sugerido:** Cuadrícula de 4 tarjetas limpias con iconos vectoriales en verde bosque y dorado.
- **Guion oral:** *"Para escalar nuestra plataforma ya operativa a todo el país, estructuramos la inversión en equipos NFC y nube escalable, talento técnico y veterinario-agronómico, servicios externos de pagos y logística de kits NFC, y capital operativo para pilotos en fincas aliadas y ferias ganaderas."*

---

## SLIDE 7 · Marco Legal, Normativo y Alineación Nacional (`4:10 – 4:40` · 30 s)

- **Título:** Blindaje Jurídico y Alineación Estratégica Nacional
- **Bullets visibles en pantalla:**
  - **Ley de Infogobierno:** Estándares abiertos, seguridad e interoperabilidad digital ante entes públicos.
  - **LOCTI:** Innovación tecnológica soberana habilitada para alianzas y aportes I+D agroindustriales.
  - **7 Grandes Transformaciones (7T):** Impulso a **1T (Económica / Exportación)** y **Transformación Científica y Tecnológica**.
  - **14 Motores Productivos:** Articulación del **Motor Agroalimentario** + **Motor Telecomunicaciones y Nuevas Tecnologías**.
  - **Registros Formales:** Constitución mercantil, marca y software en **SAPI**, y homologación sanitaria ante **INSAI**.
- **Elemento visual sugerido:** Diagrama institucional en 5 insignias doradas/verdes conectadas al escudo de AgroPass 360.
- **Guion oral:** *"Institucionalmente, AgroPass 360 se alinea con la **Ley de Infogobierno** en interoperabilidad y seguridad; encuadra en la **LOCTI** para aportes de I+D agroindustrial; impulsa la **1T Económica** y la **Transformación Científica** de las **7T**; dinamiza los **Motores Agroalimentario y Telecomunicaciones**; y contempla registro formal en **SAPI** y homologación sanitaria ante el **INSAI**."*

---

## SLIDE 8 · Cierre de Impacto (`4:40 – 5:00` · 20 s)

- **Título:** Tecnología Soberana al Servicio del Productor Real
- **Texto visible en pantalla:**
  - Ya operativo hoy: **`https://agropass360.vercel.app`** + **`AgroPass360.apk`**
  - Confianza matemática en el campo · Ventas directas sin intermediarios
  - **¡Gracias! Escanea y verifica en vivo.**
- **Elemento visual sugerido:** Código QR grande de `https://agropass360.vercel.app` (o de un pasaporte verificado) sobre fondo Verde Bosque `#1B4332` con borde dorado `#D4AF37`.
- **Guion oral:** *"AgroPass 360 demuestra que podemos crear tecnología soberana de estándar mundial —criptografía post-cuántica, NFC y trazabilidad offline— en manos del productor venezolano. La plataforma ya está viva hoy en producción y en APK Android. Con su impulso, haremos de la trazabilidad verificable el nuevo estándar del campo. Muchas gracias; atentos a sus preguntas."*
