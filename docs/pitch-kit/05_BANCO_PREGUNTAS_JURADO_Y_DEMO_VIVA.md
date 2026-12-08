# 05 · Banco de Preguntas del Jurado (5 min) y Libreto de Demo Viva — AgroPass 360

> **Propósito:** Respuestas contundentes de ~25 segundos cada una para defender el proyecto ante jurados técnicos, financieros e institucionales, más el libreto opcional de demostración en vivo (45 segundos).

---

## Parte A · 9 Preguntas Difíciles del Jurado y Respuestas Listas

### 1. ¿En qué se diferencia AgroPass 360 de un Excel o un ERP ganadero tradicional?
> *"Un Excel o un ERP tradicional es una base de datos privada editable que el comprador no puede auditar. AgroPass 360 valida documentalmente el activo antes de publicarlo, sella cada evento con firma criptográfica post-cuántica verificable públicamente en un segundo vía QR/NFC sin iniciar sesión, impide borrar retiros sanitarios con Hash-Chain y convierte ese historial en una Vitrina Comercial para vender directo."*

### 2. ¿Por qué criptografía post-cuántica (NIST ML-DSA-65) en el campo? ¿No es excesivo?
> *"Para el productor es totalmente invisible —solo pulsa un botón—, pero los datos sanitarios, genéticos y de exportación tienen valor durante años. Usar hoy el estándar oficial **NIST FIPS 204 (ML-DSA-65)** junto a **Ed25519** sobre **SHA3-256** agrega milisegundos imperceptibles en servidor, protege ante ataques futuros ('cosechar hoy, descifrar mañana') y posiciona a AgroPass 360 con un estándar de ciberseguridad soberana único en la región."*

### 3. ¿Cómo funciona en fincas rurales sin señal celular ni internet estable?
> *"Nació **offline-first**: la app PWA/TWA aloja llaves no extraíbles en el dispositivo (`extractable: false`), comprime fotos a WebP (~60–80 KB) en `IndexedDB`, firma eventos encadenados localmente y permite lectura/escritura NFC y QR en el corral sin red. Al recuperar señal, sincroniza de forma idempotente contra Turso y Cloudflare R2 sin duplicar datos."*

### 4. ¿Cómo encaja legalmente con la Ley de Infogobierno, la LOCTI y el INSAI?
> *"Con la **Ley de Infogobierno**, cumplimos interoperabilidad, seguridad de la información y estándares abiertos listos para articular vía API. Con la **LOCTI**, encuadramos como innovación tecnológica y ciberseguridad soberana, habilitando alianzas y aportes de I+D del sector agroindustrial. Con el **INSAI**, nuestra estructura de vacunas y días de retiro complementa y se prepara para homologarse con la guía sanitaria oficial, resguardando marca y software ante el **SAPI**."*

### 5. ¿Cómo aporta concretamente a las 7T y a los 14 Motores Productivos?
> *"Impactamos dos ejes directos de las **7T**: la **1T (Transformación Económica)**, aumentando la competitividad, reduciendo intermediación y habilitando trazabilidad para exportación; y la **Transformación Científica y Tecnológica**, desarrollando criptografía post-cuántica nacional. En los **14 Motores**, articulamos el **Motor Agroalimentario** con el **Motor Telecomunicaciones y Nuevas Tecnologías**."*

### 6. ¿Cómo adquirirán productores tradicionales que suelen ser reacios a la tecnología?
> *"Con cero fricción: acceso en un toque con Google, biometría o correo, tarjetas visuales con iconos por especie y rubro, y un **Plan Semilla gratuito**. Además aplicamos adquisición **B2B2C** a través de asociaciones ganaderas, veterinarios de campo y agroindustrias que incorporan decenas de fincas a la vez, manteniendo un CAC muy bajo."*

### 7. ¿Cómo proyectan el retorno de inversión (ROI) y la sostenibilidad financiera?
> *"Al correr sobre arquitectura serverless (Vercel, Turso y Cloudflare R2), nuestros costos fijos son mínimos. Con 150 a 200 fincas en suscripción Pro, 3 a 5 contratos anuales B2B con agroindustrias o asociaciones y la venta de kits NFC, alcanzamos punto de equilibrio dentro de los primeros 12 a 18 meses con márgenes SaaS superiores al 75 %."*

### 8. Si hoy la aplicación no cobra en línea, ¿cómo van a monetizar sin espantar a los usuarios?
> *"Aplicamos la lógica comprobada de un marketplace como Mercado Libre: la navegación, verificación de pasaportes y contacto directo son **100 % gratuitos y sin registro para todos los compradores**, garantizando tráfico y demanda constante. El cobro se activa exclusivamente para las fincas y empresas oferentes que publican y certifican volumen mediante suscripción Pro, recuperando su inversión desde la primera venta directa sin intermediarios."*

### 9. ¿Cómo evitan que una finca publique animales o cosechas ficticias para estafar compradores?
> *"Ningún ejemplar ni lote puede emitirse ni mostrarse en la vitrina pública sin superar antes un **filtro obligatorio de validación documental previa**: la finca debe cargar sus guías sanitarias, certificados de vacunación, hierro o constancias de propiedad y producción. Solo tras validar y vincular ese respaldo el sistema habilita el registro y lo sella con firma post-cuántica, garantizando existencia real ante el comprador."*

---

## Parte B · Libreto de Demo Viva (Opcional · 45 segundos)

Si el jurado pide ver el sistema funcionando en tiempo real:
1. **Abrir `https://agropass360.vercel.app`** (o el APK Android `AgroPass360.apk` en pantalla compartida).
2. **Emisión relámpago (`15 s`):** En **Registrar** (con sesión `SUPER_ADMIN`), pulsar **"✨ Autocompletar Caso Demo"** → *Toro Brahman Rojo (Carabobo)* o *Cacao Porcelana (Puerto Cabello)* → pulsar **Firmar y Emitir Pasaporte**.
3. **Verificación pública sin login (`15 s`):** Abrir el enlace `/v/:id` o escanear el QR en pantalla para mostrar la foto íntegra en R2 y desplegar el **"🛡️ Sello Híbrido Post-Cuántico Verificado · NIST ML-DSA-65 + Ed25519"** con huella `SHA3-256` y latencia real en ms.
4. **Defensa activa (`15 s`):** Entrar a **"Consola API & PQC"** y pulsar **"🚨 Simular Clonación QR/NFC"** (`HTTP 409`) o **"🛡️ Simular Alteración de Datos"** (`HTTP 422`) mostrando el bloqueo inmediato en el monitor de `auditoria_api_logs`.
