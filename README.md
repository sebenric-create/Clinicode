# Tinta v1.0.2 — Local-first + Supabase Sync

Tinta es una web app/PWA minimalista para escribir y organizar novelas desde el celular. La regla de arquitectura sigue siendo la misma: **el texto se guarda primero en el dispositivo y la nube sincroniza después**.

## Qué incluye v1.0.2

- Biblioteca con carpetas, subcarpetas y documentos.
- Editor Tiptap minimalista con negrita, cursiva, subrayado y apariencia de escritura.
- Temas 100% oscuros.
- IndexedDB como fuente de verdad local.
- Autosave y recuperación de emergencia.
- Escritura offline/PWA.
- Papelera e historial de versiones.
- Documento de referencia / storyboard simultáneo.
- Búsqueda global, recientes y fijados.
- Importación TXT, exportación TXT/HTML/ZIP y backup JSON.
- Supabase Auth con email + contraseña.
- Sincronización automática entre dispositivos.
- Resolución conservadora de conflictos.
- RLS por usuario en Supabase.

## Filosofía del sync

```
Editor
  ↓
IndexedDB
  ↓
Autosave confirmado
  ↓
cola/debounce de sync
  ↓
Supabase
```

Supabase nunca está en el camino crítico de la escritura. Si no hay internet, Tinta continúa guardando localmente. Al volver la conexión intenta sincronizar.

### Conflictos de texto

Tinta guarda un reloj de sincronización por documento. Si un capítulo cambia solo en un dispositivo, ese cambio se propaga. Si el mismo capítulo cambia en dos dispositivos desde la última sincronización, Tinta conserva la alternativa perdedora dentro de **Versiones** con la etiqueta “Cambio alternativo de sincronización”.

### Conflictos de organización

Carpetas, nombres, referencias y favoritos se sincronizan como metadatos. Si esa organización cambia en dos dispositivos antes de sincronizar, Tinta **no sobrescribe automáticamente**: pide elegir entre la biblioteca de nube o la de este dispositivo.

## Desarrollo local

Requiere Node 22 o superior.

```bash
npm install
npm run dev
```

Abrir `http://localhost:3000`.

Sin variables de Supabase la app funciona normalmente en modo local.

## Activar Supabase

### 1. Crear el proyecto

Crea un proyecto en Supabase.

### 2. Ejecutar la migración

En **SQL Editor**, ejecuta:

`supabase/migrations/001_tinta_sync.sql`

Crea:

- `tinta_state`
- `tinta_documents`
- `tinta_versions`
- índices
- políticas RLS
- triggers `updated_at`

### 3. Variables de entorno

Copia `.env.example` a `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://TU-PROYECTO.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

En Vercel agrega las mismas dos variables en **Project Settings → Environment Variables**.

### 4. Auth

Tinta usa email + contraseña. Si Supabase tiene confirmación de email activada, configura también en Authentication las URLs válidas del proyecto Vercel y de desarrollo local.

## Primera conexión de un dispositivo

- Si la nube está vacía: Tinta sube la biblioteca local.
- Si el dispositivo contiene solo la demo y la nube tiene datos: descarga la nube.
- Si hay textos reales en ambos lados: Tinta pide elegir antes de sobrescribir.

Antes de una elección destructiva importante, sigue siendo recomendable crear un **backup JSON** desde Ajustes → Importar, exportar y backups.

## Deploy en GitHub + Vercel

1. Sube esta carpeta a GitHub.
2. Importa el repositorio en Vercel.
3. Usa Node 22+.
4. Agrega las variables de Supabase si quieres activar nube.
5. Ejecuta la migración SQL una sola vez en Supabase.
6. Deploy.

La app puede desplegarse sin Supabase y conectarse más adelante sin migrar los textos locales manualmente.

## Archivos de nube

- `src/lib/supabase/client.ts`: cliente Supabase opcional.
- `src/lib/cloud-sync.ts`: motor local-first y resolución de conflictos.
- `supabase/migrations/001_tinta_sync.sql`: esquema + RLS.
- `.env.example`: variables requeridas.

## Nota de validación

Este paquete pasó validación sintáctica local de TypeScript/TSX y JavaScript. En el entorno de generación el acceso al registro npm agotó el tiempo, por lo que debe ejecutarse `npm install && npm run build` en un entorno con acceso normal a npm antes del deploy definitivo.

## Importar documentos

En la biblioteca hay una opción única **Importar**. Puedes seleccionar uno o varios archivos:

- `.txt`: se importa directamente.
- `.docx`: Tinta extrae el texto del documento Word y lo convierte en un documento editable normal.
- `.doc` antiguo: se detecta, pero no se procesa; debes abrirlo en Word/LibreOffice/Pages y guardarlo como `.docx` antes de importarlo.

Los documentos importados quedan dentro de la carpeta seleccionada (o junto al documento seleccionado), entran en Recientes y usan el mismo autosave/IndexedDB/sync que cualquier documento creado en Tinta.

La importación `.docx` usa Mammoth en el navegador y extrae el texto del Word; el objetivo es traer el manuscrito de forma limpia, no reproducir el diseño completo de Word.
