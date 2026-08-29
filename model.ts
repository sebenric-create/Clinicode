export type NodeType = "folder" | "document";

export type LibraryNode = {
  id: string;
  type: NodeType;
  name: string;
  parentId: string | null;
  order: number;
  /** Documents store sanitized editor HTML from v0.2 onward. */
  content?: string;
  /** Last meaningful document edit; used by crash recovery. */
  updatedAt?: string;
  /** Optional document shown alongside this document in Reference Mode. */
  referenceId?: string;
};

export type TrashItem = {
  id: string;
  rootId: string;
  rootName: string;
  rootType: NodeType;
  deletedAt: string;
  nodes: LibraryNode[];
};

export type DocumentVersionReason = "autosave" | "manual" | "before-restore" | "conflict";

export type DocumentVersion = {
  id: string;
  documentId: string;
  documentName: string;
  content: string;
  createdAt: string;
  reason: DocumentVersionReason;
};

export type ThemeId = "carbon" | "midnight" | "forest" | "wine" | "plum" | "oled";
export type EditorFontId = "literary" | "classic" | "clean" | "mono";

export type EditorPreferences = {
  font: EditorFontId;
  fontSize: number;
  lineHeight: number;
};

export type ReferencePreferences = {
  /** Percentage of the writing area reserved for the reference pane. */
  ratio: number;
  /** Keeps the link but hides the reference body. */
  collapsed: boolean;
};

export type AppState = {
  nodes: LibraryNode[];
  trash: TrashItem[];
  selectedId: string | null;
  expandedIds: string[];
  theme: ThemeId;
  editorPreferences: EditorPreferences;
  referencePreferences: ReferencePreferences;
  /** Pinned nodes shown as shortcuts in the library. */
  favoriteIds: string[];
  /** Most recently opened documents, newest first. */
  recentDocumentIds: string[];
};

export const defaultEditorPreferences: EditorPreferences = {
  font: "literary",
  fontSize: 19,
  lineHeight: 1.72,
};

export const defaultReferencePreferences: ReferencePreferences = {
  ratio: 34,
  collapsed: false,
};

export const defaultState: AppState = {
  selectedId: "doc-chapter-1",
  expandedIds: ["novel-1", "folder-manuscript", "folder-storyboard"],
  theme: "carbon",
  editorPreferences: defaultEditorPreferences,
  referencePreferences: defaultReferencePreferences,
  favoriteIds: ["doc-storyboard-1"],
  recentDocumentIds: ["doc-chapter-1", "doc-storyboard-1"],
  trash: [],
  nodes: [
    { id: "novel-1", type: "folder", name: "Mi primera novela", parentId: null, order: 0 },
    { id: "folder-manuscript", type: "folder", name: "Manuscrito", parentId: "novel-1", order: 0 },
    {
      id: "doc-chapter-1",
      type: "document",
      name: "Capítulo 01",
      parentId: "folder-manuscript",
      order: 0,
      content:
        "<p>Empieza a escribir aquí.</p><p>Tinta guarda tu trabajo automáticamente en este dispositivo, incluso cuando la conexión desaparece.</p>",
      referenceId: "doc-storyboard-1",
    },
    { id: "doc-chapter-2", type: "document", name: "Capítulo 02", parentId: "folder-manuscript", order: 1, content: "" },
    { id: "folder-storyboard", type: "folder", name: "Storyboard", parentId: "novel-1", order: 1 },
    {
      id: "doc-storyboard-1",
      type: "document",
      name: "Capítulo 01 · apuntes",
      parentId: "folder-storyboard",
      order: 0,
      content: "<p>• Apertura<br>• Conflicto<br>• Giro<br>• Cierre</p>",
    },
    { id: "folder-ideas", type: "folder", name: "Ideas", parentId: null, order: 1 },
  ],
};
