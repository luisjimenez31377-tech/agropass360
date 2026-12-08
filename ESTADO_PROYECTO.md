# Estado del Proyecto — AgroPass 360

- **FASE 1 COMPLETADA Y DESPLEGADA:** CRUD completo en Turso (`GET`/`POST`/`PUT`/`DELETE` en `api/pasaporte.ts`), logo circular en Cloudflare R2 + GPS opcional (`api/empresa.ts`, `perfilView.ts`), preservación de formulario (`registroView.ts`) y pasaportes/vitrinas públicos 100 % en la nube.
- **FASE 2 COMPLETADA Y DESPLEGADA:** Firma híbrida post-cuántica real **NIST FIPS 204 ML-DSA-65 + Ed25519** sobre `SHA3-256` (`api/lib/pqc.ts`, `api/pasaporte.ts`), sello desplegable verificado en `/v/:id` y Consola API & Simulador Anti-Clonación (`409` / `422`) exclusiva `SUPER_ADMIN` (`api/admin-pqc.ts`, `pqcConsoleView.ts`).
- **FASE 3 COMPLETADA Y DESPLEGADA:** Cabeceras estrictas HSTS/CSP/XFO/Permissions-Policy en `vercel.json`, blindaje integral (`api/lib/security.ts`: rate limiting `60/20 rpm` con `429`, Anti-IDOR estricto en Turso con bypass auditado para `SUPER_ADMIN`, validación MIME+magic bytes `<= 2 MB` con `415` en `upload-media.ts`, sanitización XSS) y **Modo Demo Guiado en Vivo** (`registroView.ts`).
- **Producción:** Compilado sin errores (`tsc && vite build`), publicado en `origin main` y desplegado en `https://agropass360.vercel.app`.
