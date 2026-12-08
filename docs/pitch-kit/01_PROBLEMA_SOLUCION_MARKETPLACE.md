# 01 · El Problema, la Solución y el Marketplace Verificable — AgroPass 360

> **Sección del Pitch:** Minuto `0:30` a `2:30` (Problema + Solución + Propuesta de Valor).

---

## 1. El Problema Real en el Campo

El sector agropecuario venezolano y latinoamericano produce activos de alto valor (ganado de genética, rebaños de carne y leche, cacao fino de aroma, café, maíz, hortalizas), pero su cadena documental y comercial sigue anclada al papel o a hojas de cálculo desconectadas.

### Cuatro Dolores Críticos
1. **Falsificación y adulteración documental:** Guías de movilización, registros de vacunas y certificados sanitarios en papel son fáciles de clonar o alterar, ocultando períodos de retiro sanitario de antibióticos o medicamentos.
2. **Pérdida de historial productivo y genético:** Cuadernos de campo se dañan o extravían, haciendo imposible demostrar peso, linaje, fecha de siembra, tratamientos o trazabilidad de origen.
3. **Intermediación excesiva que reduce la rentabilidad:** Sin una forma confiable y pública de exhibir producción verificada, el pequeño y mediano productor depende de intermediarios que capturan la mayor parte del margen.
4. **Falta de confianza verificable para compradores y agroindustrias:** Compradores mayoristas, plantas procesadoras y exportadores no pueden comprobar en segundos si un animal o cosecha existe realmente ni si cumple los requisitos sanitarios.

### Actores Afectados
- **Pequeños y medianos productores** pecuarios y agrícolas.
- **Médicos veterinarios, ingenieros agrónomos y técnicos de campo.**
- **Compradores mayoristas, frigoríficos y agroindustrias.**
- **Entes sanitarios e inspectores** que auditan en alcabalas, ferias y centros de acopio.

---

## 2. La Solución: Un "Mercado Libre Agropecuario Verificable"

**AgroPass 360** combina **trazabilidad criptográfica inmutable** con una **vitrina comercial pública directa**, funcionando como un **"Mercado Libre agropecuario verificable"**:

- Conecta de manera abierta y directa a compradores, mayoristas y agroindustrias con fincas y empresas productoras verificadas.
- **Diferencia radical frente a un clasificado común:** En AgroPass 360 **ningún animal ni lote agrícola puede publicarse sin superar antes un filtro obligatorio de validación documental**.

---

## 3. Flujo de Validación Documental Previa (KYB / Garantía de Existencia Real)

Para erradicar publicaciones ficticias y estafas comerciales, el flujo de alta sigue cuatro pasos estrictos:

1. **Identificación de la Finca / Empresa:** El productor registra su unidad de producción (nombre comercial, ubicación, contacto, logotipo oficial y GPS opcional).
2. **Carga Obligatoria de Documentos de Respaldo:** Antes de habilitar la emisión de un pasaporte o su publicación en vitrina, la finca debe cargar la documentación que prueba la existencia y legalidad del activo:
   - **Pecuario:** Guías sanitarias, certificados de vacunación, registro de hierro/marca o constancia de propiedad del rebaño.
   - **Agrícola:** Constancias de producción, propiedad/tenencia de la parcela, ficha de siembra o soporte fitosanitario del lote.
3. **Validación y Vinculación Criptográfica:** El sistema verifica el respaldo documental y lo vincula al registro en la base de datos.
4. **Emisión del Pasaporte Digital Inmutable:** Solo tras esa validación se sella el registro con firma híbrida post-cuántica (**NIST ML-DSA-65 + Ed25519**) y se habilita su publicación en la **Vitrina Pública (`/empresa/:slug`)** y su ficha verificable (`/v/:id`).

---

## 4. Capacidades Reales Operativas Hoy en Producción (`https://agropass360.vercel.app`)

- **Módulo Pecuario (9 especies):** Bovino, Bufalino, Equino, Porcino, Ovino, Caprino, Avícola, Cunícola y Apícola (registro individual o por lote animal), con vacunas, dosis, días de retiro sanitario y metadatos por especie.
- **Módulo Agrícola (12 rubros venezolanos):** Maíz, Arroz, Café, Cacao, Caña de Azúcar, Plátano/Cambur, Papa, Yuca, Tomate, Cebolla, Pimentón y Aguacate, con código de parcela, variedad, superficie en hectáreas, siembra/cosecha y agroinsumos.
- **Pasaporte Público sin Login (`/v/:id`):** Cualquier comprador escanea el **QR** o acerca su teléfono por **NFC** y visualiza al instante la fotografía íntegra (Cloudflare R2), ficha técnica, historial encadenado (*Hash-Chain*), datos de la finca y el **"Sello Híbrido Post-Cuántico Verificado"**.
- **Vitrina Pública de Empresa (`/empresa/:slug`):** Tarjeta comercial con logo circular, catálogo filtrado de animales y cosechas activas, ubicación GPS opcional y botones de contacto directo por WhatsApp, llamada o correo.
- **NFC Universal Enviar/Recibir:** Desde cualquier tarjeta de pasaporte o desde la vitrina comercial, el usuario despliega **"📡 Enviar o recibir por NFC"** para transferir o leer pasaportes en segundos (con respaldo automático QR y Compartir).
