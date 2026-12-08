# AgroPass 360 — Documento Maestro para Pitch Day (Google NotebookLM)

> **Propósito del documento:** Fuente directa estructurada para generar **Slides visuales ejecutivas** y **guion de defensa oral** en Google NotebookLM para un Pitch Day virtual de **5 minutos de presentación + 5 minutos de preguntas del jurado**.
> **Producto en producción:** `https://agropass360.vercel.app` · **Aplicación Android nativa (TWA):** `AgroPass360.apk` (`app.vercel.agropass360.twa`, verificada mediante Digital Asset Links SHA-256).

---

## SLIDE 1 · Portada y Gancho de Apertura (`0:00 – 0:30 min`)

### Título de Diapositiva
**AgroPass 360 — Trazabilidad Agropecuaria Inmutable y Vitrina Comercial Inteligente**

### Propuesta en Una Frase (Tagline)
> *Pasaportes digitales con identidad criptográfica post-cuántica, NFC/QR offline-first y vitrina comercial directa para productores pecuarios y agrícolas.*

### Guion Oral de Apertura (30 segundos)
- *"Hoy, en el campo latinoamericano y venezolano, un animal de alta genética o un lote de cacao de exportación todavía viaja respaldado por un papel fácil de falsificar y sin trazabilidad verificable."*
- *"Presentamos **AgroPass 360**: una plataforma ya operativa en producción web y en aplicación Android que transforma cada ejemplar pecuario y cada lote agrícola en un **Pasaporte Digital inmutable**, blindado con criptografía post-cuántica, operable mediante NFC y QR en zonas sin internet, y conectado a una **Vitrina Comercial Pública** para vender directo del productor al comprador."*

---

## SLIDE 2 · El Problema (`0:30 – 1:15 min`)

### Título de Diapositiva
**El Campo Produce Valor Real, Pero Pierde Confianza y Margen en el Papel**

### Dolores Específicos del Sector
1. **Falsificación y adulteración documental:** Guías de movilización, registros de vacunación y certificados sanitarios en papel son vulnerables a clonación, omisión de períodos de retiro sanitario (antibióticos/tratamientos) y fraude en subastas o centros de acopio.
2. **Pérdida de historial productivo y genético:** Cuadernos físicos y hojas de cálculo desconectadas se deterioran o pierden, impidiendo demostrar trazabilidad de origen, peso, linaje y manejo fitosanitario.
3. **Intermediación excesiva que castiga al productor:** Sin una vitrina verificable que respalde la calidad de su finca, el pequeño y mediano productor depende de cadenas de intermediarios que absorben gran parte del margen comercial.
4. **Barrera de confianza para agroindustrias y exportación:** Compradores mayoristas, plantas procesadoras y mercados internacionales exigen pruebas auditables de inocuidad y origen que el esquema tradicional no puede garantizar en segundos.

### Actores Directamente Afectados
- **Pequeños y medianos productores** pecuarios y agrícolas (pérdida de rentabilidad y acceso limitado a mejores mercados).
- **Médicos veterinarios, ingenieros agrónomos y técnicos de campo** (carga operativa manual sin respaldo criptográfico de sus actos clínicos).
- **Compradores mayoristas y agroindustrias** (riesgo sanitario y financiero al comprar lotes sin historial verificable).
- **Entes sanitarios e inspectores** (dificultad para auditar en alcabalas o corrales sin conectividad estable).

### Guion Oral (`45 segundos`)
- *"El problema no es la falta de producción; es la falta de **confianza verificable**. Hoy el productor registra vacunas, pesos y cosechas en papel o en un Excel aislado. Eso genera cuatro pérdidas críticas: guías y certificados fáciles de adulterar, historial genético que se extravía, intermediarios que capturan el margen por falta de visibilidad directa, y compradores o agroindustrias que no pueden comprobar en segundos si un animal cumplió su retiro sanitario o de qué parcela exacta proviene un lote de cacao o maíz."*

---

## SLIDE 3 · La Solución y Propuesta de Valor (`1:15 – 2:30 min`)

### Título de Diapositiva
**De la Finca al Comprador en Un Solo Escaneo: Criptografía Post-Cuántica + NFC/QR + Vitrina Pública**

### Funcionamiento Real en Producción (`https://agropass360.vercel.app` + APK Android TWA)
1. **Emisión Unificada de Pasaportes Digitales (Pecuario y Agrícola):**
   - Soporta **9 especies pecuarias** (Bovino, Bufalino, Equino, Porcino, Ovino, Caprino, Avícola, Cunícola y Apícola — en modalidad individual o por lote) y **12 rubros agrícolas venezolanos** (Maíz, Arroz, Café, Cacao, Caña de Azúcar, Plátano/Cambur, Papa, Yuca, Tomate, Cebolla, Pimentón y Aguacate).
   - Cada pasaporte integra fotografía comprimida WebP almacenada en **Cloudflare R2** con integridad `foto_sha256`, geolocalización GPS opcional autorizada y persistencia en base de datos distribuida **Turso (libSQL)**.
2. **Verificación Instantánea en Campo vía QR y NFC (`NDEFReader`) Offline-First:**
   - Permite **enviar y recibir pasaportes y vitrinas por NFC** (aproximando etiquetas NTAG215/216 o dispositivos Android compatibles) y respaldo universal por **código QR**.
   - Encadenamiento de eventos (*Hash-Chain*) y Mini-PKI con llaves hardware (`WebAuthn` / `extractable: false`) para operar en corrales o fincas con conectividad intermitente.
3. **Blindaje Criptográfico Híbrido Post-Cuántico Verificable sin Login:**
   - Cada pasaporte emitido y editado se sella en el servidor con firma híbrida **NIST FIPS 204 ML-DSA-65 (CRYSTALS-Dilithium) + Ed25519** sobre la huella canónica **SHA3-256** con `nonce_unico` anti-clonación.
   - Cualquier comprador o inspector escanea el QR/NFC y verifica en tiempo real el **"Sello Híbrido Post-Cuántico Verificado"** en `/v/:id` sin necesidad de crear cuenta ni iniciar sesión.
4. **Evolución Comercial — "Mercado Libre Agropecuario Verificable" y Validación Documental Previa (KYB):**
   - **Analogía Marketplace B2B/B2C Verificado:** AgroPass 360 opera como un **"Mercado Libre agropecuario verificable"**: conecta de forma abierta y directa a compradores, mayoristas y agroindustrias con fincas y empresas productoras a través de su **Vitrina Pública Verificada (`/empresa/:slug`)** con logotipo propio, catálogo vivo, mapa GPS opcional y contacto directo (WhatsApp/teléfono/correo), eliminando intermediarios.
   - **Filtro Obligatorio de Validación Documental Previa (Garantía de Existencia Real):** A diferencia de un clasificado común, ningún lote o ejemplar puede publicarse sin superar antes un **flujo de validación previa de confiabilidad**: antes de habilitar el registro de un animal o cosecha, la finca o empresa debe cargar sus documentos de respaldo (guías sanitarias, certificados de vacunación/hierro, títulos o constancias de propiedad/producción del lote). El sistema valida y vincula criptográficamente esa documentación antes de emitir el Pasaporte Digital post-cuántico, garantizando al comprador que el animal o la cosecha **realmente existen** y poseen respaldo legal y sanitario.

### Arquitectura de Seguridad Demostrable
- Cabeceras HTTP estrictas (`HSTS`, `CSP`, `X-Frame-Options: DENY`, `Permissions-Policy`), defensa **Anti-IDOR**, **Rate Limiting** (`429`), validación MIME + magic bytes en subidas (`415`), recuperación de contraseña con **OTP de 6 dígitos** (5 min) y una **Consola API & Simulador de Ataques** (exclusiva `SUPER_ADMIN`) capaz de demostrar en vivo el bloqueo de clonación QR/NFC (`HTTP 409`) y alteración de datos (`HTTP 422`).

### Guion Oral (`1 min 15 seg`)
- *"AgroPass 360 ya no es un prototipo en papel: está desplegado en producción en `agropass360.vercel.app` y empaquetado como APK nativo Android verificado."*
- *"En menos de 30 segundos, un productor registra un ejemplar de 9 especies pecuarias o un lote de 12 rubros agrícolas venezolanos, adjunta evidencia fotográfica en Cloudflare R2 y emite un Pasaporte Digital único."*
- *"Ese pasaporte queda sellado con **criptografía híbrida post-cuántica —NIST ML-DSA-65 más Ed25519 sobre SHA3-256—** y se transfiere al instante por código QR o tocando una etiqueta NFC. Cualquier comprador o inspector puede escanearlo sin iniciar sesión y comprobar su integridad matemática al momento."*
- *"Además, AgroPass 360 funciona como un **Mercado Libre agropecuario verificable**: a diferencia de un clasificado común, ninguna finca puede publicar un ejemplar o cosecha sin pasar antes por una validación documental obligatoria de sus guías, hierros o constancias de producción. Eso garantiza al comprador que el activo existe realmente y permite concretar ventas directas desde la Vitrina Pública sin intermediarios."*

---

## SLIDE 4 · Modelo de Negocio, Mercado Objetivo y Escalabilidad (`2:30 – 3:30 min`)

### Título de Diapositiva
**SaaS Agroindustrial de Bajo Costo Marginal con Escalabilidad Regional**

### Mercado Objetivo
- **Primario (Venezuela):** Productores ganaderos y agrícolas, fincas familiares y medianas, asociaciones de ganaderos (ej. eje Carabobo, Guárico, Zulia, Barinas, Portuguesa, Lara, Apure, Andes), médicos veterinarios y técnicos de campo.
- **Secundario (B2B / Expansión LATAM):** Agroindustrias (centrales azucareros, torrefactoras de café, chocolateras de cacao fino de aroma, frigoríficos), casas comerciales de agroinsumos, ferias ganaderas y entes de certificación.

### Estrategia de Monetización Asimétrica (Modelo Marketplace: Gratis para Compradores, Cobro Exclusivo a Oferentes)
- **Por qué hoy no hay pasarela de cobro activa:** La plataforma en producción opera actualmente en **fase MVP validada** con el interruptor de cobro desactivado (`cobro_activo = 0`) para priorizar la adopción temprana de fincas piloto y la validación técnica integral en este Pitch Day; la arquitectura ya integra los planes en USD y la conversión automática a Bolívares vía API oficial BCV.
- **Acceso 100 % gratuito para compradores y público general:** Cualquier comprador particular, mayorista o agroindustria puede explorar la vitrina pública, auditar pasaportes, verificar firmas post-cuánticas y contactar directamente a las fincas **sin pagar ni registrarse**, maximizando el tráfico y las oportunidades reales de venta (igual que la navegación libre en un marketplace como Mercado Libre).
- **Cobro exclusivo al lado oferente (Fincas y Empresas Agropecuarias):** La monetización recae únicamente sobre quienes registran, certifican y publican producción en la plataforma, asegurando que el productor recupere con creces la suscripción al vender directo sin intermediarios:

| Plan / Nivel | Público Objetivo | Qué Incluye | Valor Estratégico |
| :--- | :--- | :--- | :--- |
| **1. Plan Semilla (Freemium · \$0)** | Productores individuales y pequeños hatos | Emisión inicial de pasaportes digitales con QR/NFC, historial sanitario y vitrina pública de prueba | Adopción masiva sin barrera de entrada y efecto red orgánico |
| **2. Plan Pro / Finca (Suscripción USD / Bs. BCV)** | Fincas medianas, criadores y empresas productoras | Volumen ampliado de pasaportes emitidos, **validación documental prioritaria**, kits de etiquetas/crotales NFC vinculados, analítica productiva y posicionamiento destacado en vitrina | Ingreso recurrente mensual (MRR) cobrado solo a oferentes, adaptado en tiempo real a tasa oficial BCV |
| **3. Licenciamiento Institucional / Agroindustria (B2B)** | Agroindustrias, asociaciones, frigoríficos y exportadores | Auditoría masiva de proveedores, API de verificación criptográfica PQC, trazabilidad de cadena de suministro y soporte dedicado | Contratos anuales de alto ticket y validación institucional del ecosistema |

### Escalabilidad Técnica y Financiera
- **Arquitectura Serverless de Costo Marginal Cercano a Cero:** Frontend PWA/TWA + funciones serverless en **Vercel**, base de datos distribuida **Turso (libSQL)** y almacenamiento sin cobro por egreso en **Cloudflare R2** (imágenes optimizadas a ~60–80 KB WebP).
- **Distribución Ligera:** Un solo código base alimenta la web pública y el **APK Android TWA (~2.4 MB)**, eliminando costos duplicados de desarrollo móvil nativo y permitiendo escalar a miles de fincas en Venezuela y Latinoamérica.

### Guion Oral (`1 minuto`)
- *"Nuestro modelo de negocio aplica una **monetización asimétrica tipo marketplace**: hoy operamos en fase MVP gratuita para acelerar adopción temprana, pero al activar el cobro el acceso sigue siendo **100 % gratuito y sin registro para compradores y agroindustrias**, maximizando el tráfico y las oportunidades de compra."*
- *"El cobro recae **exclusivamente sobre las fincas y empresas que publican y certifican producción**: un **Plan Semilla gratuito** de entrada, una **Suscripción Pro para Fincas** por volumen de pasaportes, validación documental prioritaria, kits NFC y posicionamiento destacado —convertida automáticamente a bolívares vía tasa oficial BCV—, y **Licenciamiento B2B para Agroindustrias**. El productor recupera la inversión desde su primera venta directa sin intermediarios."*
- *"Gracias a nuestra arquitectura serverless sobre Vercel, Turso y Cloudflare R2, el costo marginal por cada nuevo productor incorporado es mínimo, permitiendo escalar de Venezuela hacia toda Latinoamérica."*

---

## SLIDE 5 · Requerimientos de Recursos y Marco Legal Nacional (`3:30 – 4:40 min`)

### Título de Diapositiva
**Hoja de Ruta de Recursos y Alineación Estratégica con el Marco Legal Venezolano**

### Matriz de Requerimientos para Impulsar y Escalar AgroPass 360

| Rubro Estratégico | Recursos Concretos Requeridos | Impacto en el Escalamiento |
| :--- | :--- | :--- |
| **1. Equipos y Tecnología** | • Teléfonos Android con chip NFC para pruebas y brigadas de campo.<br>• Lote inicial de etiquetas, tarjetas y crotales **NFC NTAG215/216** resistentes a intemperie.<br>• Infraestructura cloud escalable (**Vercel Pro, Turso, Cloudflare R2**).<br>• Estaciones de trabajo para desarrollo y auditoría criptográfica. | Permite validar en corrales reales, distribuir kits llave en mano y sostener miles de escaneos concurrentes. |
| **2. Talento Humano** | • **Ingenieros Full-Stack y Seguridad Criptográfica** (evolución PQC, APIs y PWA/TWA).<br>• **Especialista UX Móvil/Campo** (usabilidad bajo sol, una sola mano y baja conectividad).<br>• **Asesor Médico Veterinario / Ingeniero Agrónomo** (validación técnica sanitaria y fitosanitaria).<br>• **Ejecutivo Comercial / Alianzas Agropecuarias** (cierre con asociaciones y agroindustrias). | Asegura rigor técnico-científico, adopción real por el productor y tracción comercial B2B. |
| **3. Servicios Externos** | • Marketing digital y pauta hiper-segmentada al sector agropecuario.<br>• Integración de pasarelas de pago nacionales (Pago Móvil / banca local) e internacionales.<br>• Consultoría en propiedad intelectual y registro de software.<br>• Logística nacional de distribución de kits NFC y soporte posventa. | Acelera la adquisición de usuarios (CAC controlado) y habilita el cobro automatizado en todo el país. |
| **4. Registros y Aspectos Legales (Marco Nacional)** | • **Ley de Infogobierno:** Interoperabilidad, acceso electrónico, seguridad de la información y estándares abiertos para articulación documental ante entes públicos.<br>• **LOCTI:** Encuadre como proyecto de innovación tecnológica y soberanía científica, habilitando alianzas de I+D y financiamiento/aportes LOCTI del sector agroindustrial.<br>• **Las 7 Grandes Transformaciones (7T):** Aporte directo a la **1T (Transformación Económica)** impulsando exportación y productividad agropecuaria, y a la **4T / Transformación Científica y Tecnológica** mediante soberanía digital y criptografía post-cuántica.<br>• **Los 14 Motores Productivos:** Impacto simultáneo en el **Motor Agroalimentario** (trazabilidad sanitaria/genética sin intermediarios) y el **Motor Telecomunicaciones y Nuevas Tecnologías** (digitalización rural offline-first, NFC y ciberseguridad).<br>• **Registros formales:** Constitución mercantil, registro de marca y derechos de autor de software ante el **SAPI**, homologación técnica de trazabilidad sanitaria ante el **INSAI** y políticas de protección de datos de productores. | Blindaje jurídico, habilitación para financiamiento público-privado (LOCTI) y legitimidad institucional en ferias, alcabalas y exportación. |
| **5. Otros Rubros Operativos** | • Capital de trabajo para **pruebas piloto en fincas aliadas** (Carabobo y eje llanero/andino).<br>• Traslados y presencia activa en ferias ganaderas, exposiciones y asociaciones agropecuarias.<br>• Material promocional físico con demostraciones vivas en QR/NFC.<br>• Fondo de contingencia operativa (10–15 %). | Garantiza validación en terreno, casos de éxito medibles y continuidad operativa durante el despliegue inicial. |

### Guion Oral (`1 min 10 seg`)
- *"Para llevar AgroPass 360 de nuestra versión operativa actual a una adopción masiva nacional, estructuramos nuestros requerimientos en cinco frentes claros:"*
- *"Primero, **equipos y tecnología**: dispositivos Android con NFC, lotes de crotales y etiquetas NTAG215/216, y escalamiento de nuestra nube Vercel, Turso y Cloudflare R2."*
- *"Segundo, **talento humano**: ingenieros Full-Stack y criptografía, diseño UX de campo, asesoría veterinaria y agronómica, y gestión comercial para asociaciones."*
- *"Tercero, **servicios externos**: marketing segmentado al agro, pasarelas de pago nacionales e internacionales, propiedad intelectual y logística de kits NFC."*
- *"Cuarto —y clave para nuestra sostenibilidad institucional— el **marco legal y estratégico nacional**: AgroPass 360 se alinea con la **Ley de Infogobierno** mediante estándares abiertos e interoperabilidad segura; encuadra en la **LOCTI** como innovación tecnológica soberana apta para alianzas y aportes de I+D del sector agroindustrial; impulsa directamente la **1T (Transformación Económica)** y la **Transformación Científica y Tecnológica** dentro de las **7T**; dinamiza el **Motor Agroalimentario** y el **Motor Telecomunicaciones y Nuevas Tecnologías** de los **14 Motores Productivos**; y contempla registro formal mercantil, protección de marca y software ante el **SAPI** y homologación sanitaria ante el **INSAI**."*
- *"Finalmente, **rubros operativos** para pruebas piloto en fincas aliadas, presencia en ferias ganaderas y contingencia operativa."*

---

## SLIDE 6 · Cierre de Impacto (`4:40 – 5:00 min`)

### Título de Diapositiva
**Tecnología Soberana al Servicio del Productor Real**

### Mensaje Clave de Cierre (20 segundos)
- *"AgroPass 360 demuestra que Venezuela puede desarrollar software de frontera mundial —con criptografía post-cuántica certificada por estándares NIST y operación NFC/QR— puesto directamente en la palma de la mano del productor rural."*
- *"No vendemos una promesa futura: la plataforma ya está viva en `agropass360.vercel.app` y en APK Android. Con los recursos y alianzas adecuados, convertiremos la trazabilidad verificable en el nuevo estándar de confianza y rentabilidad del campo. Muchas gracias; quedamos atentos a sus preguntas."*

---

## BLOQUE EXTRA · Preparación Ronda de Preguntas del Jurado (`5 minutos · Respuestas de ~25 seg`)

### 1. ¿En qué se diferencia AgroPass 360 de llevar el inventario en Excel o de un ERP ganadero tradicional?
> **Respuesta (25 seg):** *"Un Excel o un ERP tradicional es una base de datos privada que cualquiera puede editar después y que el comprador no puede auditar. AgroPass 360 sella cada registro y vacuna con una firma criptográfica híbrida verificable públicamente en un segundo mediante QR o NFC sin iniciar sesión, impide borrar retiros sanitarios mediante Hash-Chain y además convierte ese historial certificado en una Vitrina Comercial para vender directo sin intermediarios."*

### 2. ¿Por qué usar criptografía post-cuántica (NIST ML-DSA-65) en el sector agropecuario? ¿No es excesivo para el campo?
> **Respuesta (25 seg):** *"Al contrario: el productor no ve ninguna complejidad técnica —para él es solo pulsar un botón—, pero los datos genéticos, de exportación y sanitarios tienen vida útil de años. Adoptar hoy el estándar oficial **NIST FIPS 204 (ML-DSA-65)** combinado con **Ed25519** sobre **SHA3-256** nos protege frente a ataques futuros ('cosechar hoy, descifrar mañana'), agrega milisegundos imperceptibles en servidor y posiciona a AgroPass 360 con un estándar de ciberseguridad soberana único en la región."*

### 3. ¿Cómo funciona realmente en fincas rurales donde no hay señal celular ni internet estable?
> **Respuesta (25 seg):** *"La arquitectura nació **offline-first**. La aplicación es una PWA/TWA que almacena llaves criptográficas no extraíbles en el dispositivo (`extractable: false`), comprime fotografías a WebP (~60–80 KB) en `IndexedDB`, firma eventos encadenados localmente y permite lectura/escritura NFC y QR en el corral sin conexión. Cuando el teléfono recupera señal, sincroniza de forma idempotente contra Turso y Cloudflare R2 sin duplicar registros."*

### 4. ¿Cómo encaja legalmente AgroPass 360 con la Ley de Infogobierno, la LOCTI y el INSAI?
> **Respuesta (25 seg):** *"Con la **Ley de Infogobierno**, cumplimos sus pilares de seguridad de la información, trazabilidad electrónica y estándares abiertos listos para interoperar vía API. Con la **LOCTI**, encuadramos como proyecto de innovación tecnológica aplicada y ciberseguridad soberana, lo que nos habilita para recibir financiamiento o aportes de I+D de empresas agroindustriales. Y respecto al **INSAI**, nuestra estructura de eventos sanitarios, vacunas y días de retiro está diseñada para complementar y homologarse con la guía sanitaria oficial, mientras protegemos nuestra propiedad intelectual ante el **SAPI**."*

### 5. ¿Cómo contribuye concretamente el proyecto a las 7 Grandes Transformaciones (7T) y a los 14 Motores Productivos?
> **Respuesta (25 seg):** *"Impactamos de forma directa dos ejes críticos de las **7T**: la **1T (Transformación Económica)**, al darle al productor herramientas para certificar calidad, reducir intermediación y abrir puertas a la exportación; y la **Transformación Científica y Tecnológica**, desarrollando criptografía post-cuántica y software nacional. En los **14 Motores**, articulamos el **Motor Agroalimentario** con el **Motor Telecomunicaciones y Nuevas Tecnologías**, llevando digitalización real al campo."*

### 6. ¿Cuál es su estrategia y costo estimado para adquirir productores que suelen ser reacios a la tecnología?
> **Respuesta (25 seg):** *"Reducimos la fricción a cero con dos palancas: primero, un **Plan Semilla gratuito** con acceso en un toque vía Google, biometría o correo y una interfaz visual de tarjetas por especie y rubro; segundo, adquisición **B2B2C** a través de asociaciones ganaderas, médicos veterinarios de campo y agroindustrias, que traen decenas o cientos de productores a la vez, manteniendo el Costo de Adquisición (CAC) muy bajo."*

### 7. ¿Cómo visualizan el retorno de inversión (ROI) y la sostenibilidad financiera en los primeros 12 a 18 meses?
> **Respuesta (25 seg):** *"Al operar sobre infraestructura serverless (Vercel, Turso, Cloudflare R2), nuestros costos fijos iniciales son sumamente bajos. Con apenas 150 a 200 fincas en suscripción Pro y 3 a 5 contratos anuales con agroindustrias o asociaciones —apoyados por la venta de kits NFC—, alcanzamos punto de equilibrio operativo dentro del primer año, manteniendo márgenes SaaS superiores al 75 % para reinvertir en expansión comercial."*

### 8. Si hoy la aplicación no cobra en línea, ¿cómo van a monetizar sin espantar a los usuarios?
> **Respuesta (25 seg):** *"Precisamente porque aplicamos la misma lógica que un marketplace como Mercado Libre: la navegación, verificación de pasaportes y contacto directo son **100 % gratuitos y sin barreras para todos los compradores**, garantizando tráfico y demanda constante. El cobro se activa únicamente para las fincas y empresas oferentes que publican y certifican volumen de lotes mediante suscripción Pro, quienes recuperan con creces esa mensualidad desde su primera venta directa sin intermediarios."*

### 9. ¿Cómo evitan que una finca publique animales o cosechas ficticias para estafar compradores?
> **Respuesta (25 seg):** *"A diferencia de un clasificado abierto, ningún lote ni ejemplar puede emitirse ni mostrarse en la vitrina sin pasar antes por un **filtro obligatorio de validación documental previa**: la finca debe cargar sus guías sanitarias, certificados de vacunación, hierro o constancias de propiedad y producción. Solo tras validar y vincular ese respaldo documental el sistema habilita el registro y lo sella con firma híbrida post-cuántica, garantizando existencia real ante cualquier comprador."*

---

## Notas Rápidas para Google NotebookLM (Generación de Slides)
- **Cantidad recomendada de diapositivas:** 7 slides (Portada · Problema · Solución & Demo Viva · Criptografía & Seguridad · Modelo de Negocio · Recursos & Marco Legal Nacional · Cierre & Llamado a la Acción).
- **Paleta visual sugerida para las láminas:** Verde Bosque (`#1B4332`), Dorado Institucional (`#D4AF37`), Marfil Claro (`#F5F7F2`) y Terracota (`#9C4F32`) como acento agropecuario.
- **Evidencia demostrable en vivo durante el Pitch:** URL pública `https://agropass360.vercel.app`, escaneo de QR en pantalla hacia `/v/:id` mostrando el sello **NIST ML-DSA-65 + Ed25519**, y demostración rápida de la Consola API & Simulador Anti-Clonación (`409`/`422`).
