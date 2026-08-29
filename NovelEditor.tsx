"use client";

import { EditorContent, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import type { Mark } from "@tiptap/pm/model";
import type { EditorFontId, EditorPreferences } from "@/lib/model";

const fontFamilies: Record<EditorFontId, string> = {
  literary: 'Georgia, "Times New Roman", serif',
  classic: '"Palatino Linotype", Palatino, "Book Antiqua", serif',
  clean: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  mono: '"SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace',
};

type NovelEditorProps = {
  documentId: string;
  documentName: string;
  content: string;
  preferences: EditorPreferences;
  saveLabel: string;
  onChange: (html: string) => void;
  onOpenAppearance: () => void;
  commandSignal: { type: "undo" | "redo" | "find" | "scene"; nonce: number } | null;
};

export function NovelEditor({
  documentId,
  documentName,
  content,
  preferences,
  saveLabel,
  onChange,
  onOpenAppearance,
  commandSignal,
}: NovelEditorProps) {
  const [wordCount, setWordCount] = useState(0);
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [matchCount, setMatchCount] = useState(0);

  const editor = useEditor({
    immediatelyRender: false,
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
        class: "novel-prose",
        "aria-label": `Contenido de ${documentName}`,
        spellcheck: "true",
      },
    },
    onUpdate: ({ editor: currentEditor }) => {
      onChange(currentEditor.getHTML());
      const text = currentEditor.getText().trim();
      setWordCount(text ? text.split(/\s+/).length : 0);
    },
    onCreate: ({ editor: currentEditor }) => {
      const text = currentEditor.getText().trim();
      setWordCount(text ? text.split(/\s+/).length : 0);
    },
  });


  useEffect(() => {
    if (!editor) return;
    const current = editor.getHTML();
    if (current !== content) {
      editor.commands.setContent(content, { emitUpdate: false });
      const text = editor.getText().trim();
      setWordCount(text ? text.split(/\s+/).length : 0);
    }
  }, [content, editor]);

  useEffect(() => {
    if (!editor || !commandSignal) return;
    if (commandSignal.type === "undo") editor.chain().focus().undo().run();
    if (commandSignal.type === "redo") editor.chain().focus().redo().run();
    if (commandSignal.type === "find") setFindOpen(true);
    if (commandSignal.type === "scene") {
      editor.chain().focus().insertContent("<p>* * *</p><p></p>").run();
    }
  }, [commandSignal, editor]);

  useEffect(() => {
    if (!editor || !findText) {
      setMatchCount(0);
      return;
    }
    const haystack = editor.getText().toLocaleLowerCase();
    const needle = findText.toLocaleLowerCase();
    let count = 0;
    let cursor = 0;
    while (needle && (cursor = haystack.indexOf(needle, cursor)) !== -1) {
      count += 1;
      cursor += Math.max(needle.length, 1);
    }
    setMatchCount(count);
  }, [editor, findText, content]);

  function replaceAll() {
    if (!editor || !findText) return;
    const needle = findText.toLocaleLowerCase();
    const replacements: { from: number; to: number; marks: readonly Mark[] }[] = [];

    editor.state.doc.descendants((node, pos) => {
      if (!node.isText || !node.text) return;
      const lower = node.text.toLocaleLowerCase();
      let cursor = 0;
      while ((cursor = lower.indexOf(needle, cursor)) !== -1) {
        replacements.push({
          from: pos + cursor,
          to: pos + cursor + findText.length,
          marks: node.marks,
        });
        cursor += Math.max(findText.length, 1);
      }
    });

    if (!replacements.length) return;
    let transaction = editor.state.tr;
    for (const replacement of replacements.reverse()) {
      if (replaceText) {
        transaction = transaction.replaceWith(
          replacement.from,
          replacement.to,
          editor.state.schema.text(replaceText, replacement.marks),
        );
      } else {
        transaction = transaction.delete(replacement.from, replacement.to);
      }
    }
    editor.view.dispatch(transaction);
    editor.commands.focus();
  }

  const editorStyle = useMemo(
    () =>
      ({
        "--writer-font": fontFamilies[preferences.font],
        "--writer-size": `${preferences.fontSize}px`,
        "--writer-leading": String(preferences.lineHeight),
      }) as CSSProperties,
    [preferences],
  );

  if (!editor) {
    return <div className="editor-loading">Preparando página…</div>;
  }

  return (
    <div className="editor-wrap" style={editorStyle} data-document-id={documentId}>
      {findOpen ? (
        <div className="find-panel" aria-label="Buscar y reemplazar">
          <input
            autoFocus
            value={findText}
            onChange={(event) => setFindText(event.target.value)}
            placeholder="Buscar"
            aria-label="Texto a buscar"
          />
          <input
            value={replaceText}
            onChange={(event) => setReplaceText(event.target.value)}
            placeholder="Reemplazar por"
            aria-label="Texto de reemplazo"
          />
          <span className="find-count">{matchCount} coincidencias</span>
          <button type="button" onClick={replaceAll} disabled={!findText || matchCount === 0}>Reemplazar todas</button>
          <button type="button" className="find-close" onClick={() => setFindOpen(false)} aria-label="Cerrar búsqueda">×</button>
        </div>
      ) : null}
      <div className="editor-surface">
        <BubbleMenu
          editor={editor}
          options={{ placement: "top", offset: 10 }}
          shouldShow={({ editor: currentEditor, state }) => {
            const { from, to } = state.selection;
            return currentEditor.isEditable && from !== to;
          }}
        >
          <div className="format-bubble" aria-label="Formato de texto">
            <button
              type="button"
              className={editor.isActive("bold") ? "active" : ""}
              onClick={() => editor.chain().focus().toggleBold().run()}
              aria-label="Negrita"
              aria-pressed={editor.isActive("bold")}
            >
              B
            </button>
            <button
              type="button"
              className={editor.isActive("italic") ? "active italic-label" : "italic-label"}
              onClick={() => editor.chain().focus().toggleItalic().run()}
              aria-label="Cursiva"
              aria-pressed={editor.isActive("italic")}
            >
              I
            </button>
            <button
              type="button"
              className={editor.isActive("underline") ? "active underline-label" : "underline-label"}
              onClick={() => editor.chain().focus().toggleUnderline().run()}
              aria-label="Subrayado"
              aria-pressed={editor.isActive("underline")}
            >
              U
            </button>
            <button type="button" onClick={onOpenAppearance} aria-label="Apariencia de escritura">
              Aa
            </button>
          </div>
        </BubbleMenu>

        <EditorContent editor={editor} />
      </div>

      <div className="editor-foot">
        <span>{wordCount} palabras</span>
        <span className="writing-hint">Selecciona texto para B · I · U</span>
        <span>{saveLabel}</span>
      </div>
    </div>
  );
}
