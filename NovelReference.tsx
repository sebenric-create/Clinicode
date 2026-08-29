"use client";

import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useMemo } from "react";
import type { CSSProperties } from "react";
import type { EditorFontId, EditorPreferences } from "@/lib/model";

const fontFamilies: Record<EditorFontId, string> = {
  literary: 'Georgia, "Times New Roman", serif',
  classic: '"Palatino Linotype", Palatino, "Book Antiqua", serif',
  clean: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  mono: '"SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace',
};

type NovelReferenceProps = {
  documentId: string;
  documentName: string;
  content: string;
  preferences: EditorPreferences;
};

export function NovelReference({ documentId, documentName, content, preferences }: NovelReferenceProps) {
  const editor = useEditor({
    immediatelyRender: false,
    editable: false,
    extensions: [
      StarterKit.configure({
        blockquote: false,
        bulletList: false,
        code: false,
        codeBlock: false,
        heading: false,
        horizontalRule: false,
        link: false,
        listItem: false,
        orderedList: false,
        strike: false,
      }),
    ],
    content,
    editorProps: {
      attributes: {
        class: "reference-prose",
        "aria-label": `Referencia ${documentName}`,
      },
    },
  });

  useEffect(() => {
    if (!editor) return;
    if (editor.getHTML() !== content) editor.commands.setContent(content, { emitUpdate: false });
  }, [content, editor]);

  const style = useMemo(
    () =>
      ({
        "--writer-font": fontFamilies[preferences.font],
        "--writer-size": `${Math.max(15, preferences.fontSize - 2)}px`,
        "--writer-leading": String(Math.max(1.45, preferences.lineHeight - 0.08)),
      }) as CSSProperties,
    [preferences],
  );

  if (!editor) return <div className="reference-loading">Cargando referencia…</div>;

  return (
    <div className="reference-document" style={style} data-document-id={documentId}>
      <EditorContent editor={editor} />
    </div>
  );
}
