# 03 · Modelo de Negocio, Escalabilidad, Recursos y Marco Legal Nacional — AgroPass 360

> **Sección del Pitch:** Minuto `2:30` a `4:40` (Modelo de Negocio + Mercado + Recursos + Marco Normativo).

---

## 1. Mercado Objetivo

- **Segmento Primario (Venezuela):** Productores ganaderos y agrícolas (pequeños y medianos), fincas familiares, asociaciones ganaderas y agrícolas (Carabobo, Guárico, Zulia, Barinas, Portuguesa, Lara, Apure, Táchira, Mérida, Monagas), médicos veterinarios y técnicos de campo.
- **Segmento B2B / Expansión Regional (LATAM):** Agroindustrias (frigoríficos, queseras, torrefactoras de café, procesadoras de cacao fino, centrales azucareros), casas comerciales de agroinsumos, subastas/ferias ganaderas y exportadores.

---

## 2. Monetización Asimétrica (Modelo Marketplace)

### Estado Actual (MVP en Producción)
- Hoy la plataforma opera con el interruptor de cobro desactivado (`cobro_activo = 0`) para priorizar **adopción temprana en fincas piloto** y la **validación técnica en el Pitch Day**.
- La infraestructura comercial ya soporta planes en USD y conversión automática a Bolívares en tiempo real consultando la **API oficial de tasa BCV** (`GET /api/tasa-bcv`), con caché offline.

### Principio Clave: 100 % Gratis para Compradores · Cobro Exclusivo a Oferentes
1. **Compradores y público general (`$0`, sin registro obligatorio):** Cualquier comprador particular, mayorista o agroindustria entra libremente a la vitrina pública (`/empresa/:slug`), escanea pasaportes (`/v/:id`), verifica firmas post-cuánticas y contacta directamente a la finca. Esto maximiza tráfico y liquidez comercial (misma lógica de adopción que Mercado Libre).
2. **Fincas y empresas productoras (lado oferente):** Solo paga quien registra, valida documentalmente y certifica volumen de producción en la plataforma. El productor recupera la suscripción desde su primera venta directa sin intermediarios.

### Estructura de Planes SaaS

| Plan | Precio / Modalidad | Dirigido a | Incluye |
| :--- | :--- | :--- | :--- |
| **Plan Semilla (Freemium)** | `$0 / mes` | Productor individual / prueba inicial | Pasaportes básicos con QR/NFC, historial sanitario y vitrina pública inicial |
| **Plan Pro / Finca** | Suscripción mensual USD (o equivalente Bs. BCV) | Fincas comerciales y criadores | Volumen ampliado de pasaportes, **validación documental prioritaria**, analítica productiva, kits de etiquetas NFC y posicionamiento destacado en vitrina |
| **Plan Institucional / Agroindustria (B2B)** | Licencia anual B2B | Agroindustrias, asociaciones, frigoríficos y exportadores | Auditoría masiva de proveedores, API de verificación criptográfica PQC, trazabilidad de cadena de suministro y soporte dedicado |

### Escalabilidad y Punto de Equilibrio Estimado
- **Costo marginal mínimo:** Al operar sobre arquitectura serverless (Vercel + Turso + Cloudflare R2 sin cobro de egreso), incorporar miles de nuevos registros no exige servidores dedicados costosos.
- **Punto de equilibrio proyectado (12–18 meses):** Alcanzable con **150–200 fincas en Plan Pro** + **3–5 contratos B2B** con agroindustrias/asociaciones + venta de kits físicos NFC, manteniendo márgenes SaaS > 75 %.

---

## 3. Requerimientos de Recursos Desglosados (5 Rubros del Jurado)

### Rubro 1 · Equipos y Tecnología
- Dispositivos móviles Android con chip NFC para pruebas de campo y brigadas de onboarding.
- Lote inicial de etiquetas, tarjetas y crotales **NFC NTAG215/216** resistentes a sol, lluvia y manejo en corral.
- Escalamiento de infraestructura cloud (**Vercel Pro**, **Turso** y **Cloudflare R2**).
- Estaciones de desarrollo para evolución de software y auditoría criptográfica.

### Rubro 2 · Talento Humano
- **Ingenieros Full-Stack y Seguridad Criptográfica** (evolución PQC, APIs B2B, sincronización offline y PWA/TWA).
- **Especialista en UX Móvil / Campo** (diseño ergonómico para uso bajo sol, con una mano y conectividad limitada).
- **Asesor Médico Veterinario / Ingeniero Agrónomo** (validación de protocolos sanitarios, vacunas, días de retiro y rubros).
- **Ejecutivo Comercial y Alianzas Agropecuarias** (relación con asociaciones de productores, ferias y agroindustrias).

### Rubro 3 · Servicios Externos
- Marketing digital y pauta segmentada al sector agropecuario nacional.
- Integración de pasarelas de pago nacionales (Pago Móvil / banca nacional) e internacionales.
- Consultoría legal en propiedad intelectual y registro de software.
- Logística nacional de distribución de kits de etiquetas/crotales NFC.

### Rubro 4 · Registros y Aspectos Legales (Marco Normativo y Estratégico de Venezuela)
1. **Ley de Infogobierno:** Alineación plena con los principios de interoperabilidad, acceso electrónico, transparencia, seguridad de la información y uso de tecnologías y estándares abiertos, facilitando la articulación documental y auditoría digital ante entes públicos y sanitarios.
2. **Ley Orgánica de Ciencia, Tecnología e Innovación (LOCTI):** Encuadre como proyecto de innovación tecnológica aplicada y soberanía científica nacional, habilitando convenios de I+D, financiamiento y aportes LOCTI procedentes del sector agroindustrial.
3. **Las 7 Grandes Transformaciones (7T):**
   - **1T (Transformación Económica):** Modernización productiva, reducción de intermediación, aumento de competitividad y habilitación de trazabilidad verificable para exportación agropecuaria.
   - **Transformación Científica y Tecnológica (4T / Eje Ciencia y Tecnología):** Desarrollo de software soberano y adopción de criptografía post-cuántica certificada en el país.
4. **Los 14 Motores Productivos:**
   - **Motor Agroalimentario:** Fortalecimiento de la seguridad sanitaria, genética y comercialización directa del campo a la mesa/industria.
   - **Motor Telecomunicaciones y Nuevas Tecnologías:** Digitalización rural offline-first, conectividad NFC/QR y ciberseguridad avanzada.
5. **Registros Formales e Institucionales:**
   - Constitución mercantil de la empresa tecnológica.
   - Registro de marca y derechos de autor del software ante el **SAPI** (Servicio Autónomo de la Propiedad Intelectual).
   - Articulación y homologación técnica de trazabilidad sanitaria ante el **INSAI** (Instituto Nacional de Salud Agrícola Integral).
   - Políticas de privacidad, términos de uso y protección de datos de los productores.

### Rubro 5 · Otros Rubros Operativos
- Capital de trabajo para **pruebas piloto en fincas aliadas** (Carabobo, eje llanero y andino).
- Traslados, stands y demostraciones en vivo en ferias ganaderas, exposiciones y asociaciones agropecuarias.
- Material promocional físico con etiquetas QR/NFC reales para demostraciones táctiles.
- Fondo de contingencia operativa (10–15 %).
