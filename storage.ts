import type { AppState, DocumentVersion, DocumentVersionReason, LibraryNode } from "./model";
import { defaultEditorPreferences, defaultReferencePreferences, defaultState } from "./model";

const DB_NAME = "tinta";
const DB_VERSION = 3;
const STATE_STORE = "state";
const DOCUMENT_STORE = "documents";
const VERSION_STORE = "versions";
const SYNC_STORE = "sync";
const STATE_KEY = "app";
const LEGACY_KEYS = ["tinta:v0.2:state", "tinta:v0.1:state"];
const EMERGENCY_PREFIX = "tinta:emergency:";
const VERSION_INTERVAL_MS = 5 * 60 * 1000;
const MAX_VERSIONS_PER_DOCUMENT = 30;

let databasePromise: Promise<IDBDatabase> | null = null;

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function plainTextToHtml(value: string) {
  if (!value.trim()) return "";
  return value
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`)
    .join("");
}

function looksLikeHtml(value: string) {
  return /<\/?(?:p|br|strong|em|u)\b/i.test(value);
}

function normalizeNode(node: LibraryNode): LibraryNode {
  return {
    ...node,
    content:
      node.type === "document" && typeof node.content === "string" && !looksLikeHtml(node.content)
        ? plainTextToHtml(node.content)
        : node.content,
  };
}

function normalizeState(parsed: Partial<AppState>): AppState {
  if (!Array.isArray(parsed.nodes)) return structuredClone(defaultState);

  return {
    nodes: parsed.nodes.map((node) => normalizeNode(node)),
    trash: Array.isArray(parsed.trash)
      ? parsed.trash.map((item) => ({ ...item, nodes: item.nodes.map((node) => normalizeNode(node)) }))
      : [],
    selectedId: parsed.selectedId ?? null,
    expandedIds: Array.isArray(parsed.expandedIds) ? parsed.expandedIds : [],
    theme: parsed.theme ?? "carbon",
    editorPreferences: {
      ...defaultEditorPreferences,
      ...(parsed.editorPreferences ?? {}),
    },
    referencePreferences: {
      ...defaultReferencePreferences,
      ...(parsed.referencePreferences ?? {}),
      ratio: Math.min(55, Math.max(22, parsed.referencePreferences?.ratio ?? defaultReferencePreferences.ratio)),
    },
    favoriteIds: Array.isArray(parsed.favoriteIds) ? parsed.favoriteIds.filter((id): id is string => typeof id === "string") : [],
    recentDocumentIds: Array.isArray(parsed.recentDocumentIds)
      ? parsed.recentDocumentIds.filter((id): id is string => typeof id === "string").slice(0, 20)
      : [],
  };
}

function allDocumentNodes(state: AppState): LibraryNode[] {
  return [
    ...state.nodes.filter((node) => node.type === "document"),
    ...state.trash.flatMap((item) => item.nodes.filter((node) => node.type === "document")),
  ];
}

function stripContent(state: AppState): AppState {
  return {
    ...state,
    nodes: state.nodes.map(({ content: _content, ...node }) => node),
    trash: state.trash.map((item) => ({
      ...item,
      nodes: item.nodes.map(({ content: _content, ...node }) => node),
    })),
  } as AppState;
}

function mergeDocumentContent(state: AppState, records: { id: string; content: string }[]): AppState {
  const contents = new Map(records.map((record) => [record.id, record.content]));
  const mergeNode = (node: LibraryNode): LibraryNode =>
    node.type === "document" ? { ...node, content: contents.get(node.id) ?? node.content ?? "" } : node;

  return {
    ...state,
    nodes: state.nodes.map(mergeNode),
    trash: state.trash.map((item) => ({ ...item, nodes: item.nodes.map(mergeNode) })),
  };
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof window === "undefined") return Promise.reject(new Error("IndexedDB is only available in the browser"));
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STATE_STORE)) {
        db.createObjectStore(STATE_STORE);
      }
      if (!db.objectStoreNames.contains(DOCUMENT_STORE)) {
        db.createObjectStore(DOCUMENT_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(VERSION_STORE)) {
        const versions = db.createObjectStore(VERSION_STORE, { keyPath: "id" });
        versions.createIndex("documentId", "documentId", { unique: false });
        versions.createIndex("documentIdCreatedAt", ["documentId", "createdAt"], { unique: false });
      }
      if (!db.objectStoreNames.contains(SYNC_STORE)) {
        db.createObjectStore(SYNC_STORE);
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error("Unable to open IndexedDB"));
    request.onblocked = () => reject(new Error("IndexedDB upgrade blocked by another Tinta tab"));
  });

  return databasePromise;
}

function readLegacyState(): AppState | null {
  if (typeof window === "undefined") return null;
  for (const key of LEGACY_KEYS) {
    const raw = window.localStorage.getItem(key);
    if (!raw) continue;
    try {
      return normalizeState(JSON.parse(raw) as Partial<AppState>);
    } catch {
      // Try the next legacy copy.
    }
  }
  return null;
}

type EmergencyDraft = {
  documentId: string;
  content: string;
  updatedAt: string;
};

function readEmergencyDrafts(): EmergencyDraft[] {
  if (typeof window === "undefined") return [];
  const drafts: EmergencyDraft[] = [];
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (!key?.startsWith(EMERGENCY_PREFIX)) continue;
    const raw = window.localStorage.getItem(key);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as Partial<EmergencyDraft>;
      if (typeof parsed.documentId === "string" && typeof parsed.content === "string" && typeof parsed.updatedAt === "string") {
        drafts.push(parsed as EmergencyDraft);
      }
    } catch {
      // Ignore malformed emergency entries.
    }
  }
  return drafts;
}

function applyEmergencyDrafts(state: AppState) {
  const drafts = readEmergencyDrafts();
  const recoveredIds: string[] = [];
  if (!drafts.length) return { state, recoveredIds };

  const draftMap = new Map(drafts.map((draft) => [draft.documentId, draft]));
  const nodes = state.nodes.map((node) => {
    if (node.type !== "document") return node;
    const draft = draftMap.get(node.id);
    if (!draft || draft.content === (node.content ?? "")) return node;
    const currentTime = node.updatedAt ? Date.parse(node.updatedAt) : 0;
    const draftTime = Date.parse(draft.updatedAt);
    if (!Number.isFinite(draftTime) || draftTime < currentTime) return node;
    recoveredIds.push(node.id);
    return { ...node, content: draft.content, updatedAt: draft.updatedAt };
  });

  return { state: { ...state, nodes }, recoveredIds };
}

export async function initializeStorage(): Promise<{ state: AppState; recoveredIds: string[]; migrated: boolean }> {
  if (typeof window === "undefined") {
    return { state: structuredClone(defaultState), recoveredIds: [], migrated: false };
  }

  const db = await openDatabase();
  const tx = db.transaction([STATE_STORE, DOCUMENT_STORE], "readonly");
  const done = transactionDone(tx);
  const storedRequest = tx.objectStore(STATE_STORE).get(STATE_KEY);
  const documentsRequest = tx.objectStore(DOCUMENT_STORE).getAll();
  const [stored, documents] = await Promise.all([
    requestToPromise(storedRequest),
    requestToPromise(documentsRequest),
  ]);
  await done;

  let migrated = false;
  let state: AppState;

  if (stored) {
    state = mergeDocumentContent(normalizeState(stored as Partial<AppState>), documents as { id: string; content: string }[]);
  } else {
    const legacyState = readLegacyState();
    state = legacyState ?? structuredClone(defaultState);
    migrated = Boolean(legacyState);
  }

  const recovered = applyEmergencyDrafts(state);
  state = recovered.state;

  // This also upgrades a previous full-state IndexedDB record into separate document records.
  await saveState(state);
  clearCommittedEmergencyDrafts(state);

  return { state, recoveredIds: recovered.recoveredIds, migrated };
}

/**
 * Persists lightweight library metadata plus only the changed document bodies.
 * Passing documentIds as undefined writes every document body (used during migration/bootstrap).
 */
export async function saveState(state: AppState, documentIds?: string[]): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction([STATE_STORE, DOCUMENT_STORE], "readwrite");
  const done = transactionDone(tx);
  tx.objectStore(STATE_STORE).put(stripContent(state), STATE_KEY);

  const documents = allDocumentNodes(state);
  const selectedIds = documentIds === undefined ? null : new Set(documentIds);
  const documentStore = tx.objectStore(DOCUMENT_STORE);
  for (const document of documents) {
    if (selectedIds && !selectedIds.has(document.id)) continue;
    documentStore.put({ id: document.id, content: document.content ?? "", updatedAt: document.updatedAt ?? new Date().toISOString() });
  }

  await done;
}

export function stageEmergencyDraft(documentId: string, content: string, updatedAt: string) {
  if (typeof window === "undefined") return;
  const draft: EmergencyDraft = { documentId, content, updatedAt };
  try {
    window.localStorage.setItem(`${EMERGENCY_PREFIX}${documentId}`, JSON.stringify(draft));
  } catch {
    // IndexedDB remains the primary store; this mirror is best-effort only.
  }
}

export function clearCommittedEmergencyDrafts(state: AppState) {
  if (typeof window === "undefined") return;
  const drafts = readEmergencyDrafts();
  const allNodes = allDocumentNodes(state);
  for (const draft of drafts) {
    const node = allNodes.find((candidate) => candidate.id === draft.documentId);
    if (!node || (node.content ?? "") === draft.content) {
      window.localStorage.removeItem(`${EMERGENCY_PREFIX}${draft.documentId}`);
    }
  }
}

function createVersionId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return `version-${crypto.randomUUID()}`;
  return `version-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function getLatestVersion(documentId: string): Promise<DocumentVersion | null> {
  const db = await openDatabase();
  const tx = db.transaction(VERSION_STORE, "readonly");
  const done = transactionDone(tx);
  const index = tx.objectStore(VERSION_STORE).index("documentIdCreatedAt");
  const range = IDBKeyRange.bound([documentId, ""], [documentId, "\uffff"]);
  const request = index.openCursor(range, "prev");
  const cursor = await requestToPromise(request);
  await done;
  return cursor?.value ? (cursor.value as DocumentVersion) : null;
}

export async function createDocumentVersion(
  document: LibraryNode,
  reason: DocumentVersionReason = "manual",
): Promise<DocumentVersion | null> {
  if (document.type !== "document") return null;

  const version: DocumentVersion = {
    id: createVersionId(),
    documentId: document.id,
    documentName: document.name,
    content: document.content ?? "",
    createdAt: new Date().toISOString(),
    reason,
  };

  const db = await openDatabase();
  const tx = db.transaction(VERSION_STORE, "readwrite");
  const done = transactionDone(tx);
  tx.objectStore(VERSION_STORE).put(version);
  await done;
  await pruneDocumentVersions(document.id);
  return version;
}

export async function maybeCreateDocumentVersion(document: LibraryNode): Promise<DocumentVersion | null> {
  if (document.type !== "document") return null;
  const latest = await getLatestVersion(document.id);
  if (latest?.content === (document.content ?? "")) return null;

  if (latest) {
    const elapsed = Date.now() - Date.parse(latest.createdAt);
    if (Number.isFinite(elapsed) && elapsed < VERSION_INTERVAL_MS) return null;
  }

  return createDocumentVersion(document, "autosave");
}

export async function listDocumentVersions(documentId: string, limit = MAX_VERSIONS_PER_DOCUMENT): Promise<DocumentVersion[]> {
  const db = await openDatabase();
  const tx = db.transaction(VERSION_STORE, "readonly");
  const done = transactionDone(tx);
  const index = tx.objectStore(VERSION_STORE).index("documentIdCreatedAt");
  const range = IDBKeyRange.bound([documentId, ""], [documentId, "\uffff"]);
  const versions: DocumentVersion[] = [];

  await new Promise<void>((resolve, reject) => {
    const request = index.openCursor(range, "prev");
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || versions.length >= limit) {
        resolve();
        return;
      }
      versions.push(cursor.value as DocumentVersion);
      cursor.continue();
    };
    request.onerror = () => reject(request.error ?? new Error("Unable to read versions"));
  });
  await done;
  return versions;
}

async function pruneDocumentVersions(documentId: string) {
  const versions = await listDocumentVersions(documentId, 200);
  if (versions.length <= MAX_VERSIONS_PER_DOCUMENT) return;
  const idsToDelete = versions.slice(MAX_VERSIONS_PER_DOCUMENT).map((version) => version.id);
  const db = await openDatabase();
  const tx = db.transaction(VERSION_STORE, "readwrite");
  const done = transactionDone(tx);
  const store = tx.objectStore(VERSION_STORE);
  idsToDelete.forEach((id) => store.delete(id));
  await done;
}

export async function deleteVersionsForDocuments(documentIds: string[]) {
  if (!documentIds.length) return;
  const targetIds = new Set(documentIds);
  const db = await openDatabase();
  const tx = db.transaction(VERSION_STORE, "readwrite");
  const done = transactionDone(tx);
  const store = tx.objectStore(VERSION_STORE);

  await new Promise<void>((resolve, reject) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve();
        return;
      }
      const version = cursor.value as DocumentVersion;
      if (targetIds.has(version.documentId)) cursor.delete();
      cursor.continue();
    };
    request.onerror = () => reject(request.error ?? new Error("Unable to delete versions"));
  });
  await done;
}

export async function deleteDocumentContents(documentIds: string[]) {
  if (!documentIds.length) return;
  const db = await openDatabase();
  const tx = db.transaction(DOCUMENT_STORE, "readwrite");
  const done = transactionDone(tx);
  const store = tx.objectStore(DOCUMENT_STORE);
  documentIds.forEach((id) => store.delete(id));
  await done;
}


export type CloudSyncMeta = {
  userId: string;
  lastCloudStateUpdatedAt: string | null;
  lastSyncedMetadataSignature: string | null;
  lastSyncAt: string | null;
  documentClocks?: Record<string, { localUpdatedAt: string | null; cloudUpdatedAt: string | null }>;
};

function syncMetaKey(userId: string) {
  return `user:${userId}`;
}

export async function getCloudSyncMeta(userId: string): Promise<CloudSyncMeta | null> {
  const db = await openDatabase();
  const tx = db.transaction(SYNC_STORE, "readonly");
  const done = transactionDone(tx);
  const value = await requestToPromise(tx.objectStore(SYNC_STORE).get(syncMetaKey(userId)));
  await done;
  return value ? (value as CloudSyncMeta) : null;
}

export async function setCloudSyncMeta(meta: CloudSyncMeta): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(SYNC_STORE, "readwrite");
  const done = transactionDone(tx);
  tx.objectStore(SYNC_STORE).put(meta, syncMetaKey(meta.userId));
  await done;
}

export async function upsertDocumentVersions(versions: DocumentVersion[]): Promise<void> {
  if (!versions.length) return;
  const db = await openDatabase();
  const tx = db.transaction(VERSION_STORE, "readwrite");
  const done = transactionDone(tx);
  const store = tx.objectStore(VERSION_STORE);
  for (const version of versions) store.put(version);
  await done;
}

export async function replaceAllDocumentVersions(versions: DocumentVersion[]): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(VERSION_STORE, "readwrite");
  const done = transactionDone(tx);
  const store = tx.objectStore(VERSION_STORE);
  store.clear();
  for (const version of versions) store.put(version);
  await done;
}

export async function createConflictVersion(input: {
  documentId: string;
  documentName: string;
  content: string;
  createdAt?: string;
}): Promise<DocumentVersion> {
  const version: DocumentVersion = {
    id: createVersionId(),
    documentId: input.documentId,
    documentName: input.documentName,
    content: input.content,
    createdAt: input.createdAt ?? new Date().toISOString(),
    reason: "conflict",
  };
  await upsertDocumentVersions([version]);
  await pruneDocumentVersions(input.documentId);
  return version;
}


export type TintaBackup = {
  format: "tinta-backup";
  version: 1;
  exportedAt: string;
  state: AppState;
  versions: DocumentVersion[];
};

export async function listAllDocumentVersions(): Promise<DocumentVersion[]> {
  const db = await openDatabase();
  const tx = db.transaction(VERSION_STORE, "readonly");
  const done = transactionDone(tx);
  const versions = await requestToPromise(tx.objectStore(VERSION_STORE).getAll());
  await done;
  return (versions as DocumentVersion[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createFullBackup(state: AppState): Promise<TintaBackup> {
  return {
    format: "tinta-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    state: structuredClone(state),
    versions: await listAllDocumentVersions(),
  };
}

export async function restoreFullBackup(payload: unknown): Promise<AppState> {
  if (!payload || typeof payload !== "object") throw new Error("Backup inválido");
  const candidate = payload as Partial<TintaBackup>;
  if (candidate.format !== "tinta-backup" || candidate.version !== 1 || !candidate.state) {
    throw new Error("Este archivo no es un backup compatible de Tinta");
  }

  const restored = normalizeState(candidate.state);
  const versions = Array.isArray(candidate.versions) ? candidate.versions : [];
  const db = await openDatabase();
  const tx = db.transaction([STATE_STORE, DOCUMENT_STORE, VERSION_STORE], "readwrite");
  const done = transactionDone(tx);
  const stateStore = tx.objectStore(STATE_STORE);
  const documentStore = tx.objectStore(DOCUMENT_STORE);
  const versionStore = tx.objectStore(VERSION_STORE);

  stateStore.clear();
  documentStore.clear();
  versionStore.clear();
  stateStore.put(stripContent(restored), STATE_KEY);
  for (const document of allDocumentNodes(restored)) {
    documentStore.put({ id: document.id, content: document.content ?? "", updatedAt: document.updatedAt ?? new Date().toISOString() });
  }
  for (const version of versions) {
    if (!version || typeof version !== "object") continue;
    const item = version as DocumentVersion;
    if (typeof item.id !== "string" || typeof item.documentId !== "string" || typeof item.content !== "string") continue;
    versionStore.put(item);
  }
  await done;
  clearCommittedEmergencyDrafts(restored);
  return restored;
}
