# Roadmap — Tinta

## ✅ v0.1 — Library
- Carpetas, subcarpetas y documentos.
- Organización libre.
- UI mobile-first oscura.

## ✅ v0.2 — Writing
- Editor Tiptap.
- B / I / U / Aa.
- Tipografía, tamaño e interlineado.
- Undo/redo, buscar/reemplazar y separador de escena.

## ✅ v0.3 — Safe Writing
- IndexedDB.
- Autosave local-first.
- Recuperación de emergencia.
- Offline.
- Papelera.
- Versiones.

## ✅ v0.4 — Reference Mode
- Storyboard/apuntes junto al manuscrito.
- Vista vertical en móvil y lateral en escritorio.
- Divisor ajustable.
- Referencias persistentes.

## ✅ v0.5 — Professional Local
- Búsqueda global.
- Recientes y fijados.
- Importación TXT.
- Exportación TXT/HTML/ZIP.
- Backup y restauración JSON.
- PWA completa.

## ✅ v1.0 — Supabase Sync
- Cuenta por email + contraseña.
- Supabase opcional: modo local sigue funcionando sin configuración.
- Tablas separadas para estado, cuerpos de documentos y versiones.
- RLS por `auth.uid()`.
- Sincronización tras autosave, al recuperar conexión, al volver a la app y cada 45 s mientras está activa.
- Reloj por documento para distinguir cambios locales/remotos desde el último sync.
- Conflictos de texto conservados en Versiones.
- Conflictos de organización requieren decisión humana.
- Primera conexión segura: nunca sobrescribe dos bibliotecas reales silenciosamente.

## Candidatos posteriores — no forman parte del núcleo

### v1.1 — Hardening
- Pruebas automatizadas de sync con dos clientes.
- Telemetría técnica opt-in de errores, sin contenido del manuscrito.
- Reintentos/backoff persistentes.
- Herramienta de diagnóstico de IndexedDB/Supabase.

### v1.2 — Export editorial
- DOCX.
- PDF de manuscrito.
- EPUB si aparece una necesidad real.

### v1.3 — Escritorio
- Atajos adicionales.
- Mejoras específicas para pantallas grandes.

## Regla permanente

> Una nueva función puede aumentar la potencia interna de Tinta, pero no puede aumentar el ruido de la pantalla de escritura salvo que sea indispensable para escribir.

## ✅ v1.0.2 — Importación de manuscritos

- Opción única **Importar** visible desde la biblioteca.
- Importación múltiple de TXT.
- Importación de Word `.docx` como documento editable.
- Detección de `.doc` legacy con aviso para convertirlo a `.docx`.
- Los documentos importados heredan autosave, versiones, IndexedDB y sincronización.

