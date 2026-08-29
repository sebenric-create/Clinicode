# Tinta v1.0.2 — Project Status

Estado: **candidata v1.0.2 local-first + cloud + importación**

## Implementado

### Local
- IndexedDB DB version 3.
- Store `state`.
- Store `documents`.
- Store `versions`.
- Store `sync` para metadatos de sincronización por usuario.
- Emergency draft mirror.
- Autosave y versiones.

### Supabase
- Cliente opcional con publishable key.
- Email/password Auth.
- `tinta_state`: metadatos de biblioteca y preferencias compartidas.
- `tinta_documents`: cuerpo por documento y reloj de edición del cliente.
- `tinta_versions`: historial sincronizado.
- RLS para que cada usuario acceda solo a sus filas.
- SQL idempotente incluido.

### Estrategia de conflictos
- Baseline por documento guardado en IndexedDB (`documentClocks`).
- Solo local cambió → upload.
- Solo nube cambió → download.
- Ambos cambiaron → gana el `client_updated_at` más reciente y la alternativa se guarda como versión `conflict`.
- Metadatos cambiaron en ambos dispositivos → no se resuelve automáticamente.

### Triggers del sync
- Tras guardado local con debounce.
- Al volver online.
- Al volver visible la app.
- Sondeo liviano cada 45 segundos mientras la app está visible.
- Manual desde Ajustes.

## Configuración pendiente del propietario

1. Crear proyecto Supabase.
2. Ejecutar `supabase/migrations/001_tinta_sync.sql`.
3. Configurar Auth URLs.
4. Agregar `NEXT_PUBLIC_SUPABASE_URL`.
5. Agregar `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
6. Ejecutar `npm install`.
7. Ejecutar `npm run build`.
8. Deploy Vercel.

## Validación realizada en este entorno

- TypeScript/TSX: transpile sintáctico OK.
- Service worker: `node --check` OK.
- JSON de package/manifest: validable.
- Integración completa con Supabase real: no ejecutada porque no hay credenciales/proyecto del usuario conectado.
- `npm install`: intentado, pero el registro npm agotó el tiempo en este entorno.

## Riesgos conocidos / decisiones conscientes

- Los timestamps de contenido usan reloj del dispositivo para decidir el ganador de un conflicto simultáneo. La versión perdedora se conserva, reduciendo el riesgo de pérdida aunque un reloj esté desajustado.
- Cambios simultáneos de estructura no se fusionan automáticamente en v1.0.
- La v1.0 prioriza integridad y simplicidad sobre colaboración en tiempo real.


### Importación de manuscritos
- Botón único `Importar` en biblioteca y panel de archivos.
- TXT y DOCX se convierten en documentos editables.
- Importación múltiple soportada.
- `.doc` binario antiguo se rechaza de forma explícita para evitar conversiones poco fiables; convertir a `.docx`.
- `mammoth` 1.12.1 se carga solo al importar DOCX.
