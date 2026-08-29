import type { AppState, DocumentVersion, LibraryNode, TrashItem } from "./model";
import { defaultState } from "./model";
import {
  createConflictVersion,
  deleteDocumentContents,
  getCloudSyncMeta,
  listAllDocumentVersions,
  replaceAllDocumentVersions,
  saveState,
  setCloudSyncMeta,
} from "./storage";
import { getSupabaseClient } from "./supabase/client";

type CloudNode = Omit<LibraryNode, "content" | "updatedAt">;
type CloudTrashItem = Omit<TrashItem, "nodes"> & { nodes: CloudNode[] };

export type CloudStatePayload = {
  schema: 1;
  nodes: CloudNode[];
  trash: CloudTrashItem[];
  theme: AppState["theme"];
  editorPreferences: AppState["editorPreferences"];
  favoriteIds: string[];
};

type CloudStateRow = {
  payload: CloudStatePayload;
  client_updated_at: string;
  updated_at: string;
};

type CloudDocumentRow = {
  id: string;
  content: string;
  client_updated_at: string;
};

type CloudVersionRow = {
  id: string;
  document_id: string;
  document_name: string;
  content: string;
  created_at: string;
  reason: DocumentVersion["reason"];
};

export type CloudSyncMode = "auto" | "use-cloud" | "use-device";
export type CloudSyncResult = {
  state: AppState;
  status: "synced" | "seeded" | "downloaded" | "needs-choice" | "metadata-conflict";
  message: string;
  conflicts: number;
  syncedAt?: string;
};

function stripNode(node: LibraryNode): CloudNode {
  const { content: _content, updatedAt: _updatedAt, ...metadata } = node;
  return metadata;
}

export function toCloudStatePayload(state: AppState): CloudStatePayload {
  return {
    schema: 1,
    nodes: state.nodes.map(stripNode),
    trash: state.trash.map((item) => ({ ...item, nodes: item.nodes.map(stripNode) })),
    theme: state.theme,
    editorPreferences: state.editorPreferences,
    favoriteIds: state.favoriteIds,
  };
}

export function metadataSignature(state: AppState) {
  return JSON.stringify(toCloudStatePayload(state));
}

function allDocuments(state: AppState) {
  return [
    ...state.nodes.filter((node) => node.type === "document"),
    ...state.trash.flatMap((item) => item.nodes.filter((node) => node.type === "document")),
  ];
}

function documentIdsFromPayload(payload: CloudStatePayload) {
  return new Set([
    ...payload.nodes.filter((node) => node.type === "document").map((node) => node.id),
    ...payload.trash.flatMap((item) => item.nodes.filter((node) => node.type === "document").map((node) => node.id)),
  ]);
}

function safePayload(value: unknown): CloudStatePayload | null {
  if (!value || typeof value !== "object") return null;
  const payload = value as Partial<CloudStatePayload>;
  if (payload.schema !== 1 || !Array.isArray(payload.nodes) || !Array.isArray(payload.trash)) return null;
  return {
    schema: 1,
    nodes: payload.nodes as CloudNode[],
    trash: payload.trash as CloudTrashItem[],
    theme: payload.theme ?? "carbon",
    editorPreferences: payload.editorPreferences ?? defaultState.editorPreferences,
    favoriteIds: Array.isArray(payload.favoriteIds) ? payload.favoriteIds.filter((id): id is string => typeof id === "string") : [],
  };
}

function applyMetadata(local: AppState, payload: CloudStatePayload): AppState {
  const localDocs = new Map(allDocuments(local).map((node) => [node.id, node]));
  const hydrateNode = (node: CloudNode): LibraryNode => {
    const localDocument = node.type === "document" ? localDocs.get(node.id) : undefined;
    return {
      ...node,
      ...(node.type === "document"
        ? { content: localDocument?.content ?? "", updatedAt: localDocument?.updatedAt }
        : {}),
    };
  };

  const nodes = payload.nodes.map(hydrateNode);
  const trash = payload.trash.map((item) => ({ ...item, nodes: item.nodes.map(hydrateNode) }));
  const validIds = new Set(nodes.map((node) => node.id));
  const selectedId = local.selectedId && validIds.has(local.selectedId) ? local.selectedId : nodes.find((node) => node.type === "document")?.id ?? null;

  return {
    ...local,
    nodes,
    trash,
    selectedId,
    expandedIds: local.expandedIds.filter((id) => validIds.has(id)),
    recentDocumentIds: local.recentDocumentIds.filter((id) => validIds.has(id)),
    favoriteIds: payload.favoriteIds.filter((id) => validIds.has(id)),
    theme: payload.theme,
    editorPreferences: payload.editorPreferences,
  };
}

function setDocument(state: AppState, id: string, content: string, updatedAt: string): AppState {
  const patch = (node: LibraryNode) => node.id === id && node.type === "document" ? { ...node, content, updatedAt } : node;
  return {
    ...state,
    nodes: state.nodes.map(patch),
    trash: state.trash.map((item) => ({ ...item, nodes: item.nodes.map(patch) })),
  };
}

function parseTime(value?: string | null) {
  const time = value ? Date.parse(value) : 0;
  return Number.isFinite(time) ? time : 0;
}

function versionFromRow(row: CloudVersionRow): DocumentVersion {
  return {
    id: row.id,
    documentId: row.document_id,
    documentName: row.document_name,
    content: row.content,
    createdAt: row.created_at,
    reason: row.reason,
  };
}

async function fetchCloud(userId: string) {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase no está configurado");

  const [stateResult, docsResult, versionsResult] = await Promise.all([
    supabase.from("tinta_state").select("payload,client_updated_at,updated_at").eq("user_id", userId).maybeSingle(),
    supabase.from("tinta_documents").select("id,content,client_updated_at").eq("user_id", userId),
    supabase.from("tinta_versions").select("id,document_id,document_name,content,created_at,reason").eq("user_id", userId),
  ]);

  if (stateResult.error) throw stateResult.error;
  if (docsResult.error) throw docsResult.error;
  if (versionsResult.error) throw versionsResult.error;

  const state = stateResult.data
    ? { ...stateResult.data, payload: safePayload(stateResult.data.payload) } as Omit<CloudStateRow, "payload"> & { payload: CloudStatePayload | null }
    : null;
  if (stateResult.data && !state?.payload) throw new Error("La biblioteca de nube tiene un formato incompatible");

  return {
    state: state as CloudStateRow | null,
    documents: (docsResult.data ?? []) as CloudDocumentRow[],
    versions: (versionsResult.data ?? []) as CloudVersionRow[],
  };
}

async function upsertCloudState(userId: string, state: AppState) {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase no está configurado");
  const clientUpdatedAt = new Date().toISOString();
  const { data, error } = await supabase
    .from("tinta_state")
    .upsert(
      { user_id: userId, payload: toCloudStatePayload(state), client_updated_at: clientUpdatedAt },
      { onConflict: "user_id" },
    )
    .select("payload,client_updated_at,updated_at")
    .single();
  if (error) throw error;
  return data as CloudStateRow;
}

async function deleteMissingRows(table: "tinta_documents" | "tinta_versions", userId: string, cloudIds: string[], keepIds: Set<string>) {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase no está configurado");
  const missing = cloudIds.filter((id) => !keepIds.has(id));
  for (let index = 0; index < missing.length; index += 100) {
    const chunk = missing.slice(index, index + 100);
    if (!chunk.length) continue;
    const { error } = await supabase.from(table).delete().eq("user_id", userId).in("id", chunk);
    if (error) throw error;
  }
}

async function pushDocuments(userId: string, documents: LibraryNode[], cloudRows: CloudDocumentRow[]) {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase no está configurado");
  const rows = documents.map((document) => ({
    user_id: userId,
    id: document.id,
    content: document.content ?? "",
    client_updated_at: document.updatedAt ?? new Date().toISOString(),
  }));
  for (let index = 0; index < rows.length; index += 100) {
    const chunk = rows.slice(index, index + 100);
    if (!chunk.length) continue;
    const { error } = await supabase.from("tinta_documents").upsert(chunk, { onConflict: "user_id,id" });
    if (error) throw error;
  }
  await deleteMissingRows("tinta_documents", userId, cloudRows.map((row) => row.id), new Set(rows.map((row) => row.id)));
}

async function pushVersions(userId: string, versions: DocumentVersion[], cloudRows: CloudVersionRow[]) {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase no está configurado");
  const rows = versions.map((version) => ({
    user_id: userId,
    id: version.id,
    document_id: version.documentId,
    document_name: version.documentName,
    content: version.content,
    created_at: version.createdAt,
    reason: version.reason,
  }));
  for (let index = 0; index < rows.length; index += 100) {
    const chunk = rows.slice(index, index + 100);
    if (!chunk.length) continue;
    const { error } = await supabase.from("tinta_versions").upsert(chunk, { onConflict: "user_id,id" });
    if (error) throw error;
  }
  await deleteMissingRows("tinta_versions", userId, cloudRows.map((row) => row.id), new Set(rows.map((row) => row.id)));
}

function isPristineDemo(state: AppState) {
  const current = allDocuments(state).map((node) => [node.id, node.content ?? ""]).sort();
  const demo = allDocuments(defaultState).map((node) => [node.id, node.content ?? ""]).sort();
  return metadataSignature(state) === metadataSignature(defaultState) && JSON.stringify(current) === JSON.stringify(demo);
}

async function rememberSync(
  userId: string,
  state: AppState,
  cloudStateUpdatedAt: string | null,
  cloudDocuments: CloudDocumentRow[],
) {
  const syncedAt = new Date().toISOString();
  const remoteMap = new Map(cloudDocuments.map((row) => [row.id, row.client_updated_at]));
  const documentClocks = Object.fromEntries(
    allDocuments(state).map((document) => [
      document.id,
      {
        localUpdatedAt: document.updatedAt ?? null,
        cloudUpdatedAt: remoteMap.get(document.id) ?? document.updatedAt ?? null,
      },
    ]),
  );
  await setCloudSyncMeta({
    userId,
    lastCloudStateUpdatedAt: cloudStateUpdatedAt,
    lastSyncedMetadataSignature: metadataSignature(state),
    lastSyncAt: syncedAt,
    documentClocks,
  });
  return syncedAt;
}

async function useCloud(userId: string, localState: AppState, cloud: Awaited<ReturnType<typeof fetchCloud>>): Promise<CloudSyncResult> {
  if (!cloud.state) throw new Error("No hay biblioteca en la nube");
  let state = applyMetadata(localState, cloud.state.payload);
  const documentIds = documentIdsFromPayload(cloud.state.payload);
  const cloudDocs = new Map(cloud.documents.map((row) => [row.id, row]));
  for (const id of documentIds) {
    const row = cloudDocs.get(id);
    state = setDocument(state, id, row?.content ?? "", row?.client_updated_at ?? new Date(0).toISOString());
  }

  const oldDocumentIds = new Set(allDocuments(localState).map((node) => node.id));
  const removedLocalIds = [...oldDocumentIds].filter((id) => !documentIds.has(id));
  if (removedLocalIds.length) await deleteDocumentContents(removedLocalIds);
  await saveState(state);

  const versions = cloud.versions
    .map(versionFromRow)
    .filter((version) => documentIds.has(version.documentId));
  await replaceAllDocumentVersions(versions);
  const syncedAt = await rememberSync(userId, state, cloud.state.updated_at, cloud.documents);
  return { state, status: "downloaded", message: "Biblioteca descargada desde la nube.", conflicts: 0, syncedAt };
}

async function useDevice(userId: string, localState: AppState, cloud: Awaited<ReturnType<typeof fetchCloud>>): Promise<CloudSyncResult> {
  const cloudState = await upsertCloudState(userId, localState);
  const documents = allDocuments(localState);
  const versions = (await listAllDocumentVersions()).filter((version) => documents.some((doc) => doc.id === version.documentId));
  await pushDocuments(userId, documents, cloud.documents);
  await pushVersions(userId, versions, cloud.versions);
  const uploadedClocks = documents.map((document) => ({
    id: document.id,
    content: document.content ?? "",
    client_updated_at: document.updatedAt ?? new Date().toISOString(),
  }));
  const syncedAt = await rememberSync(userId, localState, cloudState.updated_at, uploadedClocks);
  return { state: localState, status: cloud.state ? "synced" : "seeded", message: cloud.state ? "Este dispositivo se subió a la nube." : "Nube inicializada con tu biblioteca local.", conflicts: 0, syncedAt };
}

export async function syncWithCloud(userId: string, localState: AppState, mode: CloudSyncMode = "auto"): Promise<CloudSyncResult> {
  const cloud = await fetchCloud(userId);
  const meta = await getCloudSyncMeta(userId);

  if (mode === "use-cloud") return useCloud(userId, localState, cloud);
  if (mode === "use-device") return useDevice(userId, localState, cloud);

  if (!cloud.state) return useDevice(userId, localState, cloud);

  if (!meta) {
    if (isPristineDemo(localState)) return useCloud(userId, localState, cloud);
    return {
      state: localState,
      status: "needs-choice",
      message: "Hay textos en este dispositivo y también en la nube. Elige cuál biblioteca debe ser la base inicial.",
      conflicts: 0,
    };
  }

  const localSignature = metadataSignature(localState);
  const localMetadataChanged = localSignature !== meta.lastSyncedMetadataSignature;
  const cloudMetadataChanged = cloud.state.updated_at !== meta.lastCloudStateUpdatedAt;

  if (localMetadataChanged && cloudMetadataChanged) {
    return {
      state: localState,
      status: "metadata-conflict",
      message: "La organización cambió en este dispositivo y en otro. Tinta no sobrescribirá carpetas automáticamente.",
      conflicts: 0,
    };
  }

  const metadataSource = cloudMetadataChanged ? "cloud" : localMetadataChanged ? "local" : "same";
  let state = metadataSource === "cloud" ? applyMetadata(localState, cloud.state.payload) : localState;
  let conflicts = 0;
  const authoritativePayload = metadataSource === "cloud" ? cloud.state.payload : toCloudStatePayload(state);
  const documentIds = documentIdsFromPayload(authoritativePayload);
  const localDocs = new Map(allDocuments(localState).map((node) => [node.id, node]));
  const cloudDocs = new Map(cloud.documents.map((row) => [row.id, row]));
  const documentsToUpload: LibraryNode[] = [];

  for (const id of documentIds) {
    const local = localDocs.get(id);
    const remote = cloudDocs.get(id);
    if (local && remote) {
      const localContent = local.content ?? "";
      if (localContent === remote.content) {
        const updatedAt = parseTime(local.updatedAt) >= parseTime(remote.client_updated_at) ? local.updatedAt ?? remote.client_updated_at : remote.client_updated_at;
        state = setDocument(state, id, localContent, updatedAt);
        continue;
      }

      const baseline = meta.documentClocks?.[id];
      const localChanged = !baseline || (local.updatedAt ?? null) !== baseline.localUpdatedAt;
      const remoteChanged = !baseline || remote.client_updated_at !== baseline.cloudUpdatedAt;

      if (remoteChanged && !localChanged) {
        state = setDocument(state, id, remote.content, remote.client_updated_at);
      } else if (localChanged && !remoteChanged) {
        state = setDocument(state, id, localContent, local.updatedAt ?? new Date().toISOString());
        const current = allDocuments(state).find((node) => node.id === id);
        if (current) documentsToUpload.push(current);
      } else if (parseTime(remote.client_updated_at) > parseTime(local.updatedAt)) {
        await createConflictVersion({ documentId: id, documentName: local.name, content: localContent, createdAt: local.updatedAt });
        conflicts += 1;
        state = setDocument(state, id, remote.content, remote.client_updated_at);
      } else {
        await createConflictVersion({ documentId: id, documentName: local.name, content: remote.content, createdAt: remote.client_updated_at });
        conflicts += 1;
        state = setDocument(state, id, localContent, local.updatedAt ?? new Date().toISOString());
        const current = allDocuments(state).find((node) => node.id === id);
        if (current) documentsToUpload.push(current);
      }
    } else if (local) {
      state = setDocument(state, id, local.content ?? "", local.updatedAt ?? new Date().toISOString());
      const current = allDocuments(state).find((node) => node.id === id);
      if (current) documentsToUpload.push(current);
    } else if (remote) {
      state = setDocument(state, id, remote.content, remote.client_updated_at);
    }
  }

  const oldLocalIds = new Set(allDocuments(localState).map((node) => node.id));
  const removedLocalIds = [...oldLocalIds].filter((id) => !documentIds.has(id));
  if (metadataSource === "cloud" && removedLocalIds.length) await deleteDocumentContents(removedLocalIds);

  if (metadataSource === "local") {
    await upsertCloudState(userId, state);
  }

  if (documentsToUpload.length) {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error("Supabase no está configurado");
    const rows = documentsToUpload.map((document) => ({
      user_id: userId,
      id: document.id,
      content: document.content ?? "",
      client_updated_at: document.updatedAt ?? new Date().toISOString(),
    }));
    const { error } = await supabase.from("tinta_documents").upsert(rows, { onConflict: "user_id,id" });
    if (error) throw error;
  }

  // The authoritative library controls which document bodies and versions may exist.
  await deleteMissingRows("tinta_documents", userId, cloud.documents.map((row) => row.id), documentIds);

  const localVersions = await listAllDocumentVersions();
  const remoteVersions = cloud.versions.map(versionFromRow);
  const versionMap = new Map<string, DocumentVersion>();
  for (const version of [...remoteVersions, ...localVersions]) {
    if (documentIds.has(version.documentId)) versionMap.set(version.id, version);
  }
  const mergedVersions = [...versionMap.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  await replaceAllDocumentVersions(mergedVersions);
  await pushVersions(userId, mergedVersions, cloud.versions);

  await saveState(state);

  const freshCloud = await fetchCloud(userId);
  const syncedAt = await rememberSync(userId, state, freshCloud.state?.updated_at ?? cloud.state.updated_at, freshCloud.documents);
  return {
    state,
    status: "synced",
    message: conflicts ? `Sincronizado. Conservamos ${conflicts} cambio${conflicts === 1 ? "" : "s"} alternativo${conflicts === 1 ? "" : "s"} en Versiones.` : "Sincronizado.",
    conflicts,
    syncedAt,
  };
}
