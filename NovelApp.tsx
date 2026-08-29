"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { NovelEditor } from "@/components/NovelEditor";
import { NovelReference } from "@/components/NovelReference";
import type {
  AppState,
  DocumentVersion,
  EditorFontId,
  LibraryNode,
  NodeType,
  ThemeId,
  TrashItem,
} from "@/lib/model";
import { defaultState } from "@/lib/model";
import { metadataSignature, syncWithCloud, type CloudSyncMode } from "@/lib/cloud-sync";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { downloadText, exportTreeAsZip, htmlToPlainText, readImportableTextFile, safeFileName } from "@/lib/file-tools";
import {
  clearCommittedEmergencyDrafts,
  createDocumentVersion,
  createFullBackup,
  deleteDocumentContents,
  deleteVersionsForDocuments,
  initializeStorage,
  listDocumentVersions,
  maybeCreateDocumentVersion,
  saveState,
  stageEmergencyDraft,
  restoreFullBackup,
} from "@/lib/storage";

const themes: { id: ThemeId; name: string }[] = [
  { id: "carbon", name: "Carbón" },
  { id: "midnight", name: "Medianoche" },
  { id: "forest", name: "Bosque" },
  { id: "wine", name: "Vino" },
  { id: "plum", name: "Ciruela" },
  { id: "oled", name: "OLED" },
];

const fontOptions: { id: EditorFontId; name: string; sample: string }[] = [
  { id: "literary", name: "Literaria", sample: "Georgia" },
  { id: "classic", name: "Clásica", sample: "Palatino" },
  { id: "clean", name: "Limpia", sample: "Sistema" },
  { id: "mono", name: "Mono", sample: "Monoespaciada" },
];

function uid(prefix: string) {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function childrenOf(nodes: LibraryNode[], parentId: string | null) {
  return nodes
    .filter((node) => node.parentId === parentId)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

function getParentForCreate(nodes: LibraryNode[], selectedId: string | null) {
  const selected = nodes.find((node) => node.id === selectedId);
  if (!selected) return null;
  return selected.type === "folder" ? selected.id : selected.parentId;
}

function collectDescendants(nodes: LibraryNode[], id: string): string[] {
  const ids = [id];
  for (const child of nodes.filter((node) => node.parentId === id)) {
    ids.push(...collectDescendants(nodes, child.id));
  }
  return ids;
}

function versionReasonLabel(version: DocumentVersion) {
  if (version.reason === "manual") return "Versión manual";
  if (version.reason === "before-restore") return "Antes de restaurar";
  if (version.reason === "conflict") return "Cambio alternativo de sincronización";
  return "Versión automática";
}

function formatVersionDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Fecha desconocida";
  return new Intl.DateTimeFormat("es-CL", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function textPreview(html: string) {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 105);
}

function documentPath(nodes: LibraryNode[], node: LibraryNode) {
  const parts = [node.name];
  let parentId = node.parentId;
  const seen = new Set<string>();
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = nodes.find((candidate) => candidate.id === parentId);
    if (!parent) break;
    parts.unshift(parent.name);
    parentId = parent.parentId;
  }
  return parts.join(" / ");
}

function cloudFingerprint(state: AppState) {
  const clocks = [
    ...state.nodes.filter((node) => node.type === "document"),
    ...state.trash.flatMap((item) => item.nodes.filter((node) => node.type === "document")),
  ]
    .map((node) => `${node.id}:${node.updatedAt ?? ""}`)
    .sort()
    .join("|");
  return `${metadataSignature(state)}::${clocks}`;
}

export function NovelApp() {
  const [state, setState] = useState<AppState>(defaultState);
  const [hydrated, setHydrated] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [itemMenuOpen, setItemMenuOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [referencePickerOpen, setReferencePickerOpen] = useState(false);
  const [referenceQuery, setReferenceQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [recentsOpen, setRecentsOpen] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [cloudEmail, setCloudEmail] = useState("");
  const [cloudPassword, setCloudPassword] = useState("");
  const [cloudAuthBusy, setCloudAuthBusy] = useState(false);
  const [cloudSyncBusy, setCloudSyncBusy] = useState(false);
  const [cloudMessage, setCloudMessage] = useState<string | null>(null);
  const [cloudDecision, setCloudDecision] = useState<"initial" | "metadata" | null>(null);
  const [cloudLastSync, setCloudLastSync] = useState<string | null>(null);
  const [transferBusy, setTransferBusy] = useState<string | null>(null);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [createType, setCreateType] = useState<NodeType>("document");
  const [newName, setNewName] = useState("");
  const [renameName, setRenameName] = useState("");
  const [saveLabel, setSaveLabel] = useState("Cargando…");
  const [online, setOnline] = useState(true);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [commandSignal, setCommandSignal] = useState<{ type: "undo" | "redo" | "find" | "scene"; nonce: number } | null>(null);

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stateRef = useRef<AppState>(defaultState);
  const snapshotLocks = useRef(new Set<string>());
  const pendingDocumentIds = useRef(new Set<string>());
  const commitSequence = useRef(0);
  const writingLayoutRef = useRef<HTMLDivElement | null>(null);
  const documentImportRef = useRef<HTMLInputElement | null>(null);
  const backupImportRef = useRef<HTMLInputElement | null>(null);
  const cloudSyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cloudSyncRunning = useRef(false);
  const cloudDirty = useRef(true);
  const lastCloudFingerprint = useRef<string | null>(null);
  const saveLabelRef = useRef(saveLabel);

  useEffect(() => {
    let cancelled = false;

    void initializeStorage()
      .then(({ state: loadedState, recoveredIds, migrated }) => {
        if (cancelled) return;
        stateRef.current = loadedState;
        setState(loadedState);
        setHydrated(true);
        setOnline(navigator.onLine);
        setSaveLabel(navigator.onLine ? "Guardado" : "Guardado local");
        if (recoveredIds.length) {
          setRecoveryNotice(
            recoveredIds.length === 1
              ? "Recuperamos cambios que no alcanzaron a guardarse."
              : `Recuperamos cambios en ${recoveredIds.length} documentos.`,
          );
        } else if (migrated) {
          setRecoveryNotice("Tus datos anteriores fueron migrados a almacenamiento seguro local.");
        }
      })
      .catch(() => {
        if (cancelled) return;
        setHydrated(true);
        setSaveLabel("Error de almacenamiento");
        setStorageError("Tinta no pudo abrir el almacenamiento local. No escribas contenido importante hasta recargar la app.");
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    void supabase.auth.getSession().then(({ data }) => {
      setCloudUser(data.session?.user ?? null);
      if (data.session?.user?.email) setCloudEmail(data.session.user.email);
    });

    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setCloudUser(session?.user ?? null);
      if (session?.user?.email) setCloudEmail(session.user.email);
      if (!session) {
        setCloudDecision(null);
        setCloudLastSync(null);
        setCloudMessage("La escritura local sigue disponible sin iniciar sesión.");
      }
    });

    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    saveLabelRef.current = saveLabel;
  }, [saveLabel]);

  useEffect(() => {
    if (!recoveryNotice) return;
    const timer = window.setTimeout(() => setRecoveryNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [recoveryNotice]);

  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      setSaveLabel((label) => (label === "Guardado local" ? "Guardado" : label));
    };
    const handleOffline = () => {
      setOnline(false);
      setSaveLabel((label) => (label === "Guardado" ? "Guardado local" : label));
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    void navigator.serviceWorker
      .register("/sw.js")
      .then(async (registration) => {
        await navigator.serviceWorker.ready;
        const urls = new Set<string>(["/"]);
        for (const entry of performance.getEntriesByType("resource")) {
          try {
            const url = new URL(entry.name);
            if (url.origin === window.location.origin) urls.add(`${url.pathname}${url.search}`);
          } catch {
            // Ignore non-URL performance entries.
          }
        }
        registration.active?.postMessage({ type: "CACHE_URLS", urls: [...urls] });
      })
      .catch(() => {
        // Offline caching is best-effort; IndexedDB autosave still works in the current session.
      });
  }, []);

  const commitNow = useCallback(async () => {
    if (!hydrated) return;
    const snapshot = stateRef.current;
    const documentIds = [...pendingDocumentIds.current];
    documentIds.forEach((id) => pendingDocumentIds.current.delete(id));
    const sequence = ++commitSequence.current;
    setSaveLabel("Guardando…");

    try {
      await saveState(snapshot, documentIds);
      clearCommittedEmergencyDrafts(snapshot);
      if (sequence === commitSequence.current && stateRef.current === snapshot) {
        setSaveLabel(navigator.onLine ? "Guardado" : "Guardado local");
      }
      setStorageError(null);
    } catch {
      documentIds.forEach((id) => pendingDocumentIds.current.add(id));
      if (sequence === commitSequence.current && stateRef.current === snapshot) setSaveLabel("Pendiente");
      setStorageError("No pudimos confirmar el guardado local. Tinta conservará un respaldo de emergencia e intentará nuevamente.");
    }
  }, [hydrated]);

  useEffect(() => {
    stateRef.current = state;
    if (!hydrated) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setSaveLabel("Guardando…");
    saveTimer.current = setTimeout(() => {
      void commitNow();
    }, 220);

    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [state, hydrated, commitNow]);

  useEffect(() => {
    if (!hydrated) return;

    const flush = () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      void commitNow();
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };

    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [hydrated, commitNow]);

  const selected = useMemo(
    () => state.nodes.find((node) => node.id === state.selectedId) ?? null,
    [state.nodes, state.selectedId],
  );

  const activeDocument = selected?.type === "document" ? selected : null;
  const referenceDocument = activeDocument?.referenceId
    ? state.nodes.find((node) => node.id === activeDocument.referenceId && node.type === "document") ?? null
    : null;

  const referenceCandidates = useMemo(() => {
    if (!activeDocument) return [];
    const query = referenceQuery.trim().toLocaleLowerCase();
    return state.nodes
      .filter((node) => node.type === "document" && node.id !== activeDocument.id)
      .filter((node) => !query || node.name.toLocaleLowerCase().includes(query) || documentPath(state.nodes, node).toLocaleLowerCase().includes(query))
      .sort((a, b) => documentPath(state.nodes, a).localeCompare(documentPath(state.nodes, b)));
  }, [activeDocument, referenceQuery, state.nodes]);

  const favoriteNodes = useMemo(() =>
    state.favoriteIds
      .map((id) => state.nodes.find((node) => node.id === id))
      .filter((node): node is LibraryNode => Boolean(node)),
  [state.favoriteIds, state.nodes]);

  const recentDocuments = useMemo(() =>
    state.recentDocumentIds
      .map((id) => state.nodes.find((node) => node.id === id && node.type === "document"))
      .filter((node): node is LibraryNode => Boolean(node)),
  [state.recentDocumentIds, state.nodes]);

  const searchResults = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase();
    if (!query) return [];
    return state.nodes
      .filter((node) => node.type === "document")
      .map((node) => {
        const text = htmlToPlainText(node.content ?? "");
        const haystack = `${node.name} ${documentPath(state.nodes, node)} ${text}`.toLocaleLowerCase();
        const index = haystack.indexOf(query);
        if (index < 0) return null;
        const textIndex = text.toLocaleLowerCase().indexOf(query);
        const start = Math.max(0, textIndex >= 0 ? textIndex - 55 : 0);
        const preview = text.slice(start, start + 150).trim();
        return { node, preview };
      })
      .filter((item): item is { node: LibraryNode; preview: string } => Boolean(item))
      .slice(0, 60);
  }, [searchQuery, state.nodes]);

  useEffect(() => {
    if (!hydrated) return;
    const fingerprint = cloudFingerprint(state);
    if (lastCloudFingerprint.current === null || fingerprint !== lastCloudFingerprint.current) {
      cloudDirty.current = true;
    }
  }, [hydrated, state]);

  const runCloudSync = useCallback(async (mode: CloudSyncMode = "auto") => {
    if (!hydrated || !cloudUser || !navigator.onLine || cloudSyncRunning.current) return;
    cloudSyncRunning.current = true;
    setCloudSyncBusy(true);
    setCloudMessage("Sincronizando…");
    try {
      if (saveLabelRef.current === "Guardando…" || saveLabelRef.current === "Pendiente") await commitNow();
      const result = await syncWithCloud(cloudUser.id, stateRef.current, mode);
      if (result.state !== stateRef.current) {
        stateRef.current = result.state;
        setState(result.state);
      }
      if (result.syncedAt) {
        setCloudLastSync(result.syncedAt);
        lastCloudFingerprint.current = cloudFingerprint(result.state);
        cloudDirty.current = false;
      }
      if (result.status === "needs-choice") {
        setCloudDecision("initial");
        setRecoveryNotice("La sincronización necesita una decisión en Ajustes → Nube.");
      } else if (result.status === "metadata-conflict") {
        setCloudDecision("metadata");
        setRecoveryNotice("Cambios de organización en dos dispositivos. Revisa Ajustes → Nube.");
      } else {
        setCloudDecision(null);
      }
      setCloudMessage(result.message);
      if (result.conflicts) setRecoveryNotice(result.message);
    } catch (error) {
      const message = error instanceof Error ? error.message : "No pudimos sincronizar con Supabase.";
      setCloudMessage(message);
    } finally {
      cloudSyncRunning.current = false;
      setCloudSyncBusy(false);
    }
  }, [cloudUser, commitNow, hydrated]);

  useEffect(() => {
    if (!hydrated || !cloudUser || !online || cloudDecision || !cloudDirty.current || saveLabel === "Guardando…") return;
    if (cloudSyncTimer.current) clearTimeout(cloudSyncTimer.current);
    cloudSyncTimer.current = setTimeout(() => {
      void runCloudSync("auto");
    }, 2600);
    return () => {
      if (cloudSyncTimer.current) clearTimeout(cloudSyncTimer.current);
    };
  }, [cloudDecision, cloudUser, hydrated, online, runCloudSync, saveLabel]);

  useEffect(() => {
    if (!hydrated || !cloudUser || !online) return;
    const interval = window.setInterval(() => {
      if (!document.hidden && !cloudDecision) void runCloudSync("auto");
    }, 45000);
    const onVisible = () => {
      if (document.visibilityState === "visible" && !cloudDecision) void runCloudSync("auto");
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [cloudDecision, cloudUser, hydrated, online, runCloudSync]);

  async function submitCloudAuth(mode: "signin" | "signup") {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setCloudMessage("Supabase todavía no está configurado en las variables de entorno.");
      return;
    }
    const email = cloudEmail.trim();
    if (!email || cloudPassword.length < 6) {
      setCloudMessage("Ingresa un email válido y una contraseña de al menos 6 caracteres.");
      return;
    }
    setCloudAuthBusy(true);
    setCloudMessage(mode === "signup" ? "Creando cuenta…" : "Entrando…");
    try {
      const result = mode === "signup"
        ? await supabase.auth.signUp({
            email,
            password: cloudPassword,
            options: { emailRedirectTo: window.location.origin },
          })
        : await supabase.auth.signInWithPassword({ email, password: cloudPassword });
      if (result.error) throw result.error;
      setCloudPassword("");
      if (mode === "signup" && !result.data.session) {
        setCloudMessage("Cuenta creada. Revisa tu correo para confirmar el acceso y luego vuelve a Tinta.");
      } else {
        setCloudMessage("Cuenta conectada. Preparando sincronización…");
      }
    } catch (error) {
      setCloudMessage(error instanceof Error ? error.message : "No pudimos completar el acceso.");
    } finally {
      setCloudAuthBusy(false);
    }
  }

  async function signOutCloud() {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    setCloudAuthBusy(true);
    const { error } = await supabase.auth.signOut();
    setCloudAuthBusy(false);
    setCloudMessage(error ? error.message : "Sesión cerrada. Tus textos siguen guardados en este dispositivo.");
  }

  function cloudLastSyncLabel() {
    if (!cloudLastSync) return "Todavía sin sincronizar";
    const date = new Date(cloudLastSync);
    if (Number.isNaN(date.getTime())) return "Sincronizado";
    return `Última sincronización ${new Intl.DateTimeFormat("es-CL", { hour: "2-digit", minute: "2-digit" }).format(date)}`;
  }

  function patchState(patch: Partial<AppState>) {
    setState((current) => ({ ...current, ...patch }));
  }

  function patchEditorPreferences(patch: Partial<AppState["editorPreferences"]>) {
    setState((current) => ({
      ...current,
      editorPreferences: { ...current.editorPreferences, ...patch },
    }));
  }

  function selectNode(node: LibraryNode) {
    setState((current) => {
      const expanded = new Set(current.expandedIds);
      if (node.type === "folder") {
        if (expanded.has(node.id)) expanded.delete(node.id);
        else expanded.add(node.id);
      } else {
        let parentId = node.parentId;
        const seen = new Set<string>();
        while (parentId && !seen.has(parentId)) {
          seen.add(parentId);
          expanded.add(parentId);
          parentId = current.nodes.find((candidate) => candidate.id === parentId)?.parentId ?? null;
        }
      }
      const recentDocumentIds = node.type === "document"
        ? [node.id, ...current.recentDocumentIds.filter((id) => id !== node.id)].slice(0, 20)
        : current.recentDocumentIds;
      return {
        ...current,
        selectedId: node.id,
        expandedIds: [...expanded],
        recentDocumentIds,
      };
    });
    if (window.matchMedia("(max-width: 760px)").matches && node.type === "document") {
      setDrawerOpen(false);
    }
  }

  function openCreate(type: NodeType) {
    setCreateType(type);
    setNewName(type === "folder" ? "Nueva carpeta" : "Nuevo documento");
    setCreateOpen(true);
  }

  function submitCreate(event: FormEvent) {
    event.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName) return;

    setState((current) => {
      const parentId = getParentForCreate(current.nodes, current.selectedId);
      const siblings = childrenOf(current.nodes, parentId);
      const now = new Date().toISOString();
      const node: LibraryNode = {
        id: uid(createType === "folder" ? "folder" : "doc"),
        type: createType,
        name: cleanName,
        parentId,
        order: siblings.length,
        ...(createType === "document" ? { content: "", updatedAt: now } : {}),
      };

      const expanded = new Set(current.expandedIds);
      if (parentId) expanded.add(parentId);

      return {
        ...current,
        nodes: [...current.nodes, node],
        selectedId: node.id,
        expandedIds: [...expanded],
      };
    });

    setNewName("");
    setCreateOpen(false);
  }

  function updateContent(content: string) {
    if (!activeDocument) return;
    const documentId = activeDocument.id;
    if (!snapshotLocks.current.has(documentId)) {
      snapshotLocks.current.add(documentId);
      void maybeCreateDocumentVersion(activeDocument).finally(() => snapshotLocks.current.delete(documentId));
    }
    const updatedAt = new Date().toISOString();
    stageEmergencyDraft(documentId, content, updatedAt);
    pendingDocumentIds.current.add(documentId);
    setState((current) => ({
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === documentId ? { ...node, content, updatedAt } : node,
      ),
    }));
  }

  function openItemMenu() {
    if (!selected) return;
    setRenameName(selected.name);
    setItemMenuOpen(true);
  }

  function renameSelected(event: FormEvent) {
    event.preventDefault();
    const cleanName = renameName.trim();
    if (!selected || !cleanName) return;
    setState((current) => ({
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === selected.id ? { ...node, name: cleanName } : node,
      ),
    }));
    setItemMenuOpen(false);
  }

  function moveSelected(targetParentId: string | null) {
    if (!selected) return;
    const blocked = new Set(selected.type === "folder" ? collectDescendants(state.nodes, selected.id) : [selected.id]);
    if (targetParentId && blocked.has(targetParentId)) return;

    setState((current) => {
      const siblings = childrenOf(current.nodes.filter((node) => node.id !== selected.id), targetParentId);
      const expanded = new Set(current.expandedIds);
      if (targetParentId) expanded.add(targetParentId);
      return {
        ...current,
        nodes: current.nodes.map((node) =>
          node.id === selected.id ? { ...node, parentId: targetParentId, order: siblings.length } : node,
        ),
        expandedIds: [...expanded],
      };
    });
    setMoveOpen(false);
    setItemMenuOpen(false);
  }

  function reorderSelected(direction: -1 | 1) {
    if (!selected) return;
    setState((current) => {
      const siblings = childrenOf(current.nodes, selected.parentId);
      const index = siblings.findIndex((node) => node.id === selected.id);
      const swapIndex = index + direction;
      if (index < 0 || swapIndex < 0 || swapIndex >= siblings.length) return current;
      const other = siblings[swapIndex];
      return {
        ...current,
        nodes: current.nodes.map((node) => {
          if (node.id === selected.id) return { ...node, order: other.order };
          if (node.id === other.id) return { ...node, order: selected.order };
          return node;
        }),
      };
    });
  }

  function deleteSelected() {
    if (!selected) return;
    const idsToDelete = new Set(collectDescendants(state.nodes, selected.id));
    const deletedNodes = state.nodes.filter((node) => idsToDelete.has(node.id));
    const remaining = state.nodes.filter((node) => !idsToDelete.has(node.id));
    const fallback = selected.parentId
      ? remaining.find((node) => node.id === selected.parentId)?.id ?? null
      : remaining.find((node) => node.type === "document")?.id ?? null;
    const trashItem: TrashItem = {
      id: uid("trash"),
      rootId: selected.id,
      rootName: selected.name,
      rootType: selected.type,
      deletedAt: new Date().toISOString(),
      nodes: deletedNodes,
    };

    setState((current) => ({
      ...current,
      nodes: current.nodes.filter((node) => !idsToDelete.has(node.id)),
      trash: [trashItem, ...current.trash],
      expandedIds: current.expandedIds.filter((id) => !idsToDelete.has(id)),
      favoriteIds: current.favoriteIds.filter((id) => !idsToDelete.has(id)),
      recentDocumentIds: current.recentDocumentIds.filter((id) => !idsToDelete.has(id)),
      selectedId: fallback,
    }));
    setItemMenuOpen(false);
    setRecoveryNotice("Movido a la papelera.");
  }

  function restoreTrashItem(item: TrashItem) {
    setState((current) => {
      const activeIds = new Set(current.nodes.map((node) => node.id));
      const restored = item.nodes.map((node) => {
        if (node.id !== item.rootId) return node;
        return node.parentId && !activeIds.has(node.parentId) ? { ...node, parentId: null } : node;
      });
      return {
        ...current,
        nodes: [...current.nodes, ...restored],
        trash: current.trash.filter((candidate) => candidate.id !== item.id),
        selectedId: item.rootId,
      };
    });
    setRecoveryNotice("Elemento restaurado.");
  }

  function deleteTrashItemForever(item: TrashItem) {
    if (!window.confirm(`Eliminar “${item.rootName}” definitivamente? Esta acción no se puede deshacer.`)) return;
    const documentIds = item.nodes.filter((node) => node.type === "document").map((node) => node.id);
    setState((current) => ({
      ...current,
      trash: current.trash.filter((candidate) => candidate.id !== item.id),
    }));
    void Promise.all([deleteVersionsForDocuments(documentIds), deleteDocumentContents(documentIds)]);
  }

  function sendEditorCommand(type: "undo" | "redo" | "find" | "scene") {
    setCommandSignal({ type, nonce: Date.now() });
    setItemMenuOpen(false);
  }

  function openAppearance() {
    setItemMenuOpen(false);
    setAppearanceOpen(true);
  }

  async function openVersions() {
    if (!activeDocument) return;
    setItemMenuOpen(false);
    setVersionsOpen(true);
    setVersionsLoading(true);
    try {
      setVersions(await listDocumentVersions(activeDocument.id));
    } finally {
      setVersionsLoading(false);
    }
  }

  async function createVersionNow() {
    if (!activeDocument) return;
    await commitNow();
    await createDocumentVersion(stateRef.current.nodes.find((node) => node.id === activeDocument.id) ?? activeDocument, "manual");
    cloudDirty.current = true;
    setRecoveryNotice("Versión guardada.");
    if (versionsOpen) setVersions(await listDocumentVersions(activeDocument.id));
    if (cloudUser && online && !cloudDecision) void runCloudSync("auto");
  }

  async function restoreVersion(version: DocumentVersion) {
    if (!activeDocument) return;
    const currentDocument = stateRef.current.nodes.find((node) => node.id === activeDocument.id) ?? activeDocument;
    await createDocumentVersion(currentDocument, "before-restore");
    const updatedAt = new Date().toISOString();
    stageEmergencyDraft(activeDocument.id, version.content, updatedAt);
    pendingDocumentIds.current.add(activeDocument.id);
    setState((current) => ({
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === activeDocument.id ? { ...node, content: version.content, updatedAt } : node,
      ),
    }));
    setVersionsOpen(false);
    setRecoveryNotice("Versión restaurada. Guardamos una copia del estado anterior.");
  }

  function openReferencePicker() {
    if (!activeDocument) return;
    setReferenceQuery("");
    setItemMenuOpen(false);
    setReferencePickerOpen(true);
  }

  function linkReference(referenceId: string) {
    if (!activeDocument) return;
    setState((current) => ({
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === activeDocument.id ? { ...node, referenceId } : node,
      ),
      referencePreferences: { ...current.referencePreferences, collapsed: false },
    }));
    setReferencePickerOpen(false);
    setRecoveryNotice("Referencia vinculada.");
  }

  function unlinkReference() {
    if (!activeDocument) return;
    setState((current) => ({
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === activeDocument.id ? { ...node, referenceId: undefined } : node,
      ),
    }));
    setReferencePickerOpen(false);
    setRecoveryNotice("Referencia desvinculada.");
  }

  function toggleReferenceCollapsed() {
    patchState({
      referencePreferences: {
        ...state.referencePreferences,
        collapsed: !state.referencePreferences.collapsed,
      },
    });
  }

  function openReferenceAsMain() {
    if (!referenceDocument) return;
    patchState({ selectedId: referenceDocument.id });
  }

  function setReferenceRatio(nextRatio: number) {
    const ratio = Math.min(55, Math.max(22, Math.round(nextRatio)));
    setState((current) => ({
      ...current,
      referencePreferences: { ...current.referencePreferences, ratio },
    }));
  }

  function beginReferenceResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (!writingLayoutRef.current || state.referencePreferences.collapsed) return;
    event.preventDefault();
    const layout = writingLayoutRef.current;
    const horizontal = window.matchMedia("(min-width: 900px)").matches;
    const onMove = (moveEvent: PointerEvent) => {
      const rect = layout.getBoundingClientRect();
      const raw = horizontal
        ? ((moveEvent.clientX - rect.left) / Math.max(rect.width, 1)) * 100
        : ((moveEvent.clientY - rect.top) / Math.max(rect.height, 1)) * 100;
      setReferenceRatio(raw);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.classList.remove("resizing-reference");
    };
    document.body.classList.add("resizing-reference");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
  }

  function handleReferenceDividerKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    const horizontal = window.matchMedia("(min-width: 900px)").matches;
    const decrease = horizontal ? "ArrowLeft" : "ArrowUp";
    const increase = horizontal ? "ArrowRight" : "ArrowDown";
    if (event.key !== decrease && event.key !== increase) return;
    event.preventDefault();
    setReferenceRatio(state.referencePreferences.ratio + (event.key === increase ? 4 : -4));
  }

  function toggleFavoriteSelected() {
    if (!selected) return;
    setState((current) => ({
      ...current,
      favoriteIds: current.favoriteIds.includes(selected.id)
        ? current.favoriteIds.filter((id) => id !== selected.id)
        : [selected.id, ...current.favoriteIds.filter((id) => id !== selected.id)].slice(0, 20),
    }));
    setItemMenuOpen(false);
  }

  function openSearch() {
    setSearchQuery("");
    setSearchOpen(true);
    setDrawerOpen(false);
  }

  function openSearchResult(node: LibraryNode) {
    selectNode(node);
    setSearchOpen(false);
  }

  function exportActiveDocument(format: "txt" | "html") {
    if (!activeDocument) return;
    const base = safeFileName(activeDocument.name);
    if (format === "html") {
      const body = `<!doctype html><html lang="es"><meta charset="utf-8"><title>Tinta</title><body>${activeDocument.content ?? ""}</body></html>`;
      downloadText(body, `${base}.html`, "text/html;charset=utf-8");
    } else {
      downloadText(`${htmlToPlainText(activeDocument.content ?? "")}\n`, `${base}.txt`);
    }
    setItemMenuOpen(false);
  }

  async function exportSelectionZip() {
    if (!selected) return;
    setTransferBusy("Preparando ZIP…");
    try {
      await exportTreeAsZip(stateRef.current.nodes, selected.id, selected.name);
      setRecoveryNotice("Exportación lista.");
      setItemMenuOpen(false);
    } catch {
      setRecoveryNotice("No pudimos crear el ZIP.");
    } finally {
      setTransferBusy(null);
    }
  }

  async function exportLibraryZip() {
    setTransferBusy("Preparando biblioteca…");
    try {
      await exportTreeAsZip(stateRef.current.nodes, null, `Tinta biblioteca ${new Date().toISOString().slice(0, 10)}`);
      setRecoveryNotice("Biblioteca exportada.");
    } catch {
      setRecoveryNotice("No pudimos exportar la biblioteca.");
    } finally {
      setTransferBusy(null);
    }
  }

  async function exportBackup() {
    setTransferBusy("Creando backup…");
    try {
      await commitNow();
      const backup = await createFullBackup(stateRef.current);
      downloadText(
        JSON.stringify(backup, null, 2),
        `Tinta-backup-${new Date().toISOString().replaceAll(":", "-").slice(0, 19)}.json`,
        "application/json;charset=utf-8",
      );
      setRecoveryNotice("Backup completo creado.");
    } catch {
      setRecoveryNotice("No pudimos crear el backup.");
    } finally {
      setTransferBusy(null);
    }
  }

  async function importDocuments(files: File[]) {
    if (!files.length) return;
    const targetParentId = selected?.type === "folder" ? selected.id : selected?.parentId ?? null;
    const imported: LibraryNode[] = [];
    const siblings = childrenOf(stateRef.current.nodes, targetParentId);
    let legacyDocCount = 0;
    let failedCount = 0;

    setTransferBusy(files.length === 1 ? "Importando documento…" : `Importando ${files.length} documentos…`);
    try {
      for (const file of files) {
        try {
          const parsed = await readImportableTextFile(file);
          const id = uid("doc");
          const updatedAt = new Date().toISOString();
          imported.push({
            id,
            type: "document",
            name: parsed.name,
            parentId: targetParentId,
            order: siblings.length + imported.length,
            content: parsed.html,
            updatedAt,
          });
          stageEmergencyDraft(id, parsed.html, updatedAt);
          pendingDocumentIds.current.add(id);
        } catch (error) {
          if (error instanceof Error && error.message === "legacy-doc") legacyDocCount += 1;
          else failedCount += 1;
        }
      }

      if (imported.length) {
        setState((current) => ({
          ...current,
          nodes: [...current.nodes, ...imported],
          selectedId: imported[0]?.id ?? current.selectedId,
          recentDocumentIds: [...imported.map((node) => node.id), ...current.recentDocumentIds].slice(0, 20),
          expandedIds: targetParentId ? Array.from(new Set([...current.expandedIds, targetParentId])) : current.expandedIds,
        }));
      }

      const notices: string[] = [];
      if (imported.length) notices.push(`${imported.length} ${imported.length === 1 ? "documento importado" : "documentos importados"}`);
      if (legacyDocCount) notices.push(`${legacyDocCount} archivo .doc antiguo omitido: guárdalo como .docx y vuelve a importarlo`);
      if (failedCount) notices.push(`${failedCount} archivo no pudo importarse`);
      setRecoveryNotice(notices.length ? `${notices.join(". ")}.` : "No encontramos archivos compatibles para importar.");
      if (imported.length) setDataOpen(false);
    } finally {
      setTransferBusy(null);
    }
  }

  async function importBackupFile(file: File | undefined) {
    if (!file) return;
    if (!window.confirm("Restaurar un backup reemplazará la biblioteca local actual de Tinta. ¿Continuar?")) return;
    setTransferBusy("Restaurando backup…");
    try {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      await commitNow();
      const parsed = JSON.parse(await file.text()) as unknown;
      const restored = await restoreFullBackup(parsed);
      stateRef.current = restored;
      pendingDocumentIds.current.clear();
      lastCloudFingerprint.current = null;
      cloudDirty.current = true;
      setState(restored);
      setDataOpen(false);
      setRecoveryNotice("Backup restaurado correctamente.");
    } catch {
      setRecoveryNotice("El archivo no es un backup válido de Tinta.");
    } finally {
      setTransferBusy(null);
    }
  }

  function resetDemo() {
    const fresh = structuredClone(defaultState);
    for (const node of fresh.nodes) {
      if (node.type === "document") pendingDocumentIds.current.add(node.id);
    }
    stateRef.current = fresh;
    lastCloudFingerprint.current = null;
    cloudDirty.current = true;
    setState(fresh);
    setSettingsOpen(false);
  }

  function renderTree(parentId: string | null, depth = 0): ReactNode {
    return childrenOf(state.nodes, parentId).map((node) => {
      const isFolder = node.type === "folder";
      const expanded = state.expandedIds.includes(node.id);
      const isSelected = state.selectedId === node.id;
      return (
        <div key={node.id}>
          <button
            type="button"
            className={`tree-row ${isSelected ? "selected" : ""}`}
            style={{ paddingLeft: `${12 + depth * 16}px` }}
            onClick={() => selectNode(node)}
            aria-expanded={isFolder ? expanded : undefined}
          >
            <span className="tree-mark" aria-hidden="true">
              {isFolder ? (expanded ? "⌄" : "›") : "·"}
            </span>
            <span className="tree-name">{node.name}{state.favoriteIds.includes(node.id) ? <small className="favorite-mark">fijado</small> : null}</span>
          </button>
          {isFolder && expanded ? renderTree(node.id, depth + 1) : null}
        </div>
      );
    });
  }

  return (
    <main className="app-shell" data-theme={state.theme}>
      <div className={`mobile-backdrop ${drawerOpen ? "show" : ""}`} onClick={() => setDrawerOpen(false)} />

      <aside className={`library-panel ${drawerOpen ? "open" : ""}`} aria-label="Biblioteca">
        <header className="library-header">
          <div>
            <p className="eyebrow">Biblioteca</p>
            <h1>Tinta</h1>
          </div>
          <button type="button" className="quiet-button close-mobile" onClick={() => setDrawerOpen(false)} aria-label="Cerrar biblioteca">
            ×
          </button>
        </header>

        <div className="library-actions">
          <button type="button" className="text-action" onClick={() => openCreate("document")}>+ Documento</button>
          <button type="button" className="text-action" onClick={() => openCreate("folder")}>+ Carpeta</button>
        </div>

        {favoriteNodes.length ? (
          <section className="pinned-section" aria-label="Fijados">
            <p>Fijados</p>
            {favoriteNodes.slice(0, 5).map((node) => (
              <button type="button" key={node.id} onClick={() => selectNode(node)} title={documentPath(state.nodes, node)}>
                {node.name}
              </button>
            ))}
          </section>
        ) : null}

        <nav className="tree" aria-label="Novelas y documentos">
          {renderTree(null)}
        </nav>

        <footer className="library-footer">
          <div className="footer-links">
            <button type="button" className="footer-action" onClick={openSearch}>Buscar</button>
            <button type="button" className="footer-action" onClick={() => setRecentsOpen(true)}>Recientes</button>
            <button type="button" className="footer-action" onClick={() => documentImportRef.current?.click()}>Importar</button>
            <button type="button" className="footer-action" onClick={() => setTrashOpen(true)}>
              Papelera{state.trash.length ? ` · ${state.trash.length}` : ""}
            </button>
            <button type="button" className="footer-action" onClick={() => setSettingsOpen(true)}>Ajustes</button>
          </div>
          <span className="save-status" aria-live="polite">{saveLabel}</span>
        </footer>
      </aside>

      <section className="workspace">
        <header className="workspace-header">
          <button type="button" className="quiet-button menu-mobile" onClick={() => setDrawerOpen(true)} aria-label="Abrir biblioteca">
            ☰
          </button>
          <div className="doc-heading">
            <p className="eyebrow">
              {activeDocument ? (online ? "Documento" : "Documento · offline") : selected?.type === "folder" ? "Carpeta" : "Biblioteca"}
            </p>
            <h2>{selected?.name ?? "Selecciona un documento"}</h2>
          </div>
          <button type="button" className="quiet-button" onClick={openItemMenu} disabled={!selected} aria-label="Acciones del elemento">
            ···
          </button>
        </header>

        {activeDocument ? (
          <div
            ref={writingLayoutRef}
            className={`writing-layout ${referenceDocument ? "has-reference" : ""} ${state.referencePreferences.collapsed ? "reference-collapsed" : ""}`}
            style={{ "--reference-ratio": `${state.referencePreferences.ratio}%` } as CSSProperties}
          >
            {referenceDocument ? (
              <>
                <aside className="reference-pane" aria-label={`Referencia: ${referenceDocument.name}`}>
                  <header className="reference-header">
                    <div className="reference-heading">
                      <span>Referencia</span>
                      <strong>{referenceDocument.name}</strong>
                    </div>
                    <div className="reference-actions">
                      <button type="button" onClick={openReferenceAsMain}>Abrir</button>
                      <button type="button" onClick={toggleReferenceCollapsed}>
                        {state.referencePreferences.collapsed ? "Mostrar" : "Ocultar"}
                      </button>
                    </div>
                  </header>
                  {!state.referencePreferences.collapsed ? (
                    <NovelReference
                      key={referenceDocument.id}
                      documentId={referenceDocument.id}
                      documentName={referenceDocument.name}
                      content={referenceDocument.content ?? ""}
                      preferences={state.editorPreferences}
                    />
                  ) : null}
                </aside>
                {!state.referencePreferences.collapsed ? (
                  <div
                    className="reference-divider"
                    role="separator"
                    aria-label="Cambiar tamaño de la referencia"
                    aria-valuemin={22}
                    aria-valuemax={55}
                    aria-valuenow={state.referencePreferences.ratio}
                    tabIndex={0}
                    onPointerDown={beginReferenceResize}
                    onKeyDown={handleReferenceDividerKey}
                  >
                    <span aria-hidden="true" />
                  </div>
                ) : null}
              </>
            ) : null}
            <div className="primary-writing-pane">
              <NovelEditor
                key={activeDocument.id}
                documentId={activeDocument.id}
                documentName={activeDocument.name}
                content={activeDocument.content ?? ""}
                preferences={state.editorPreferences}
                saveLabel={saveLabel}
                onChange={updateContent}
                onOpenAppearance={openAppearance}
                commandSignal={commandSignal}
              />
            </div>
          </div>
        ) : (
          <div className="empty-state">
            <p>{selected?.type === "folder" ? "Abre un documento de esta carpeta o crea uno nuevo." : "Elige un documento para comenzar."}</p>
            <button type="button" className="primary-action" onClick={() => openCreate("document")}>Nuevo documento</button>
          </div>
        )}
      </section>

      {recoveryNotice ? <div className="notice-toast" role="status">{recoveryNotice}</div> : null}
      {storageError ? <div className="storage-warning" role="alert">{storageError}</div> : null}

      {createOpen ? (
        <div className="sheet-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setCreateOpen(false)}>
          <section className="sheet" role="dialog" aria-modal="true" aria-label={`Crear ${createType === "folder" ? "carpeta" : "documento"}`}>
            <div className="sheet-handle" />
            <p className="eyebrow">Crear {createType === "folder" ? "carpeta" : "documento"}</p>
            <form onSubmit={submitCreate}>
              <input autoFocus value={newName} onChange={(event) => setNewName(event.target.value)} className="name-input" aria-label="Nombre" />
              <div className="sheet-actions">
                <button type="button" className="secondary-action" onClick={() => setCreateOpen(false)}>Cancelar</button>
                <button type="submit" className="primary-action">Crear</button>
              </div>
            </form>
          </section>
        </div>
      ) : null}

      {itemMenuOpen && selected ? (
        <div className="sheet-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setItemMenuOpen(false)}>
          <section className="sheet" role="dialog" aria-modal="true" aria-label="Acciones">
            <div className="sheet-handle" />
            <p className="eyebrow">{selected.type === "folder" ? "Carpeta" : "Documento"}</p>
            <form onSubmit={renameSelected}>
              <input value={renameName} onChange={(event) => setRenameName(event.target.value)} className="name-input" aria-label="Renombrar" />
              {selected.type === "document" ? (
                <div className="document-actions">
                  <button type="button" className="menu-line" onClick={() => sendEditorCommand("undo")}>Deshacer</button>
                  <button type="button" className="menu-line" onClick={() => sendEditorCommand("redo")}>Rehacer</button>
                  <button type="button" className="menu-line" onClick={() => sendEditorCommand("find")}>Buscar y reemplazar</button>
                  <button type="button" className="menu-line" onClick={() => sendEditorCommand("scene")}>Insertar separador de escena</button>
                  <button type="button" className="menu-line" onClick={openReferencePicker}>{referenceDocument ? "Cambiar referencia" : "Abrir referencia"}</button>
                  {referenceDocument ? <button type="button" className="menu-line" onClick={toggleReferenceCollapsed}>{state.referencePreferences.collapsed ? "Mostrar referencia" : "Ocultar referencia"}</button> : null}
                  <button type="button" className="menu-line" onClick={openAppearance}>Apariencia de escritura</button>
                  <button type="button" className="menu-line" onClick={() => void openVersions()}>Versiones</button>
                  <button type="button" className="menu-line" onClick={() => void createVersionNow()}>Guardar versión ahora</button>
                </div>
              ) : null}
              <div className="document-actions">
                <button type="button" className="menu-line" onClick={toggleFavoriteSelected}>
                  {state.favoriteIds.includes(selected.id) ? "Quitar de fijados" : "Fijar en biblioteca"}
                </button>
                {selected.type === "document" ? (
                  <>
                    <button type="button" className="menu-line" onClick={() => exportActiveDocument("txt")}>Exportar TXT</button>
                    <button type="button" className="menu-line" onClick={() => exportActiveDocument("html")}>Exportar HTML</button>
                  </>
                ) : null}
                <button type="button" className="menu-line" onClick={() => void exportSelectionZip()}>Exportar como ZIP</button>
              </div>
              <div className="compact-actions">
                <button type="button" className="secondary-action" onClick={() => reorderSelected(-1)}>Subir</button>
                <button type="button" className="secondary-action" onClick={() => reorderSelected(1)}>Bajar</button>
                <button type="button" className="secondary-action" onClick={() => setMoveOpen(true)}>Mover…</button>
              </div>
              <div className="sheet-actions">
                <button type="button" className="danger-action" onClick={deleteSelected}>Papelera</button>
                <button type="submit" className="primary-action">Renombrar</button>
              </div>
            </form>
          </section>
        </div>
      ) : null}

      {moveOpen && selected ? (
        <div className="sheet-backdrop nested" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setMoveOpen(false)}>
          <section className="sheet" role="dialog" aria-modal="true" aria-label="Mover elemento">
            <div className="sheet-handle" />
            <p className="eyebrow">Mover “{selected.name}”</p>
            <div className="move-list">
              <button type="button" className="move-choice" onClick={() => moveSelected(null)}>Raíz de la biblioteca</button>
              {state.nodes
                .filter((node) => node.type === "folder")
                .filter((node) => !collectDescendants(state.nodes, selected.id).includes(node.id))
                .map((folder) => (
                  <button type="button" className="move-choice" key={folder.id} onClick={() => moveSelected(folder.id)}>
                    {folder.name}
                  </button>
                ))}
            </div>
            <div className="sheet-actions">
              <button type="button" className="secondary-action" onClick={() => setMoveOpen(false)}>Cancelar</button>
            </div>
          </section>
        </div>
      ) : null}

      {referencePickerOpen && activeDocument ? (
        <div className="sheet-backdrop nested" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setReferencePickerOpen(false)}>
          <section className="sheet sheet-tall" role="dialog" aria-modal="true" aria-label="Elegir documento de referencia">
            <div className="sheet-handle" />
            <p className="eyebrow">Documento de referencia</p>
            <p className="sheet-note">Se mostrará junto a “{activeDocument.name}” para consultar apuntes mientras escribes.</p>
            <input
              value={referenceQuery}
              onChange={(event) => setReferenceQuery(event.target.value)}
              className="name-input"
              placeholder="Buscar documento…"
              aria-label="Buscar documento de referencia"
            />
            <div className="reference-picker-list">
              {referenceCandidates.length === 0 ? <p className="muted-message">No encontramos otro documento.</p> : null}
              {referenceCandidates.map((candidate) => (
                <button
                  type="button"
                  key={candidate.id}
                  className={`reference-choice ${activeDocument.referenceId === candidate.id ? "active" : ""}`}
                  onClick={() => linkReference(candidate.id)}
                >
                  <strong>{candidate.name}</strong>
                  <span>{documentPath(state.nodes, candidate)}</span>
                </button>
              ))}
            </div>
            <div className="sheet-actions single-row">
              {referenceDocument ? <button type="button" className="danger-action" onClick={unlinkReference}>Quitar referencia</button> : <span />}
              <button type="button" className="primary-action" onClick={() => setReferencePickerOpen(false)}>Cerrar</button>
            </div>
          </section>
        </div>
      ) : null}

      {versionsOpen && activeDocument ? (
        <div className="sheet-backdrop nested" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setVersionsOpen(false)}>
          <section className="sheet sheet-tall" role="dialog" aria-modal="true" aria-label="Versiones del documento">
            <div className="sheet-handle" />
            <p className="eyebrow">Versiones · {activeDocument.name}</p>
            <p className="sheet-note">Tinta crea copias automáticas espaciadas mientras escribes. Conserva hasta 30 por documento.</p>
            <div className="version-list">
              {versionsLoading ? <p className="muted-message">Cargando versiones…</p> : null}
              {!versionsLoading && versions.length === 0 ? <p className="muted-message">Aún no hay versiones anteriores.</p> : null}
              {versions.map((version) => (
                <div className="version-row" key={version.id}>
                  <button type="button" className="version-main" onClick={() => void restoreVersion(version)}>
                    <span>{formatVersionDate(version.createdAt)}</span>
                    <small>{versionReasonLabel(version)}</small>
                    <em>{textPreview(version.content) || "Documento vacío"}</em>
                  </button>
                  <button type="button" className="version-restore" onClick={() => void restoreVersion(version)}>Restaurar</button>
                </div>
              ))}
            </div>
            <div className="sheet-actions single-row">
              <button type="button" className="secondary-action" onClick={() => void createVersionNow()}>Guardar versión</button>
              <button type="button" className="primary-action" onClick={() => setVersionsOpen(false)}>Cerrar</button>
            </div>
          </section>
        </div>
      ) : null}

      {trashOpen ? (
        <div className="sheet-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setTrashOpen(false)}>
          <section className="sheet sheet-tall" role="dialog" aria-modal="true" aria-label="Papelera">
            <div className="sheet-handle" />
            <p className="eyebrow">Papelera</p>
            <p className="sheet-note">Nada se elimina definitivamente hasta que tú lo decidas.</p>
            <div className="trash-list">
              {state.trash.length === 0 ? <p className="muted-message">La papelera está vacía.</p> : null}
              {state.trash.map((item) => (
                <div className="trash-row" key={item.id}>
                  <div className="trash-copy">
                    <strong>{item.rootName}</strong>
                    <span>{item.rootType === "folder" ? "Carpeta" : "Documento"} · {formatVersionDate(item.deletedAt)}</span>
                  </div>
                  <div className="trash-actions">
                    <button type="button" className="secondary-action" onClick={() => restoreTrashItem(item)}>Restaurar</button>
                    <button type="button" className="danger-action" onClick={() => deleteTrashItemForever(item)}>Eliminar</button>
                  </div>
                </div>
              ))}
            </div>
            <div className="sheet-actions">
              <button type="button" className="primary-action" onClick={() => setTrashOpen(false)}>Cerrar</button>
            </div>
          </section>
        </div>
      ) : null}

      {searchOpen ? (
        <div className="sheet-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setSearchOpen(false)}>
          <section className="sheet sheet-tall" role="dialog" aria-modal="true" aria-label="Buscar en Tinta">
            <div className="sheet-handle" />
            <p className="eyebrow">Buscar en toda la biblioteca</p>
            <input
              autoFocus
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              className="name-input"
              placeholder="Personaje, frase, lugar…"
              aria-label="Buscar en toda la biblioteca"
            />
            <div className="global-search-results">
              {!searchQuery.trim() ? <p className="muted-message">Escribe algo para buscar en nombres y contenido.</p> : null}
              {searchQuery.trim() && searchResults.length === 0 ? <p className="muted-message">No encontramos coincidencias.</p> : null}
              {searchResults.map(({ node, preview }) => (
                <button type="button" className="search-result" key={node.id} onClick={() => openSearchResult(node)}>
                  <strong>{node.name}</strong>
                  <span>{documentPath(state.nodes, node)}</span>
                  <em>{preview || "Documento vacío"}</em>
                </button>
              ))}
            </div>
            <div className="sheet-actions"><button type="button" className="primary-action" onClick={() => setSearchOpen(false)}>Cerrar</button></div>
          </section>
        </div>
      ) : null}

      {recentsOpen ? (
        <div className="sheet-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setRecentsOpen(false)}>
          <section className="sheet sheet-tall" role="dialog" aria-modal="true" aria-label="Documentos recientes">
            <div className="sheet-handle" />
            <p className="eyebrow">Recientes</p>
            <div className="recent-list">
              {recentDocuments.length === 0 ? <p className="muted-message">Todavía no hay documentos recientes.</p> : null}
              {recentDocuments.map((node) => (
                <button type="button" className="recent-choice" key={node.id} onClick={() => { selectNode(node); setRecentsOpen(false); }}>
                  <strong>{node.name}</strong>
                  <span>{documentPath(state.nodes, node)}</span>
                </button>
              ))}
            </div>
            <div className="sheet-actions single-row">
              <button type="button" className="secondary-action" onClick={() => patchState({ recentDocumentIds: [] })}>Limpiar recientes</button>
              <button type="button" className="primary-action" onClick={() => setRecentsOpen(false)}>Cerrar</button>
            </div>
          </section>
        </div>
      ) : null}

      {dataOpen ? (
        <div className="sheet-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setDataOpen(false)}>
          <section className="sheet sheet-tall" role="dialog" aria-modal="true" aria-label="Importar y exportar">
            <div className="sheet-handle" />
            <p className="eyebrow">Tus archivos</p>
            <p className="sheet-note">Importa TXT o Word (.docx) como documentos editables. El ZIP sirve para sacar tus textos de Tinta y el backup JSON conserva además estructura, formato, preferencias, papelera y versiones.</p>
            <div className="data-actions">
              <button type="button" className="menu-line" onClick={() => documentImportRef.current?.click()}>Importar</button>
              <button type="button" className="menu-line" onClick={() => void exportLibraryZip()}>Exportar biblioteca como ZIP</button>
              <button type="button" className="menu-line" onClick={() => void exportBackup()}>Crear backup completo</button>
              <button type="button" className="menu-line" onClick={() => backupImportRef.current?.click()}>Restaurar backup</button>
            </div>
            {transferBusy ? <p className="transfer-status" role="status">{transferBusy}</p> : null}
            <div className="sheet-actions"><button type="button" className="primary-action" onClick={() => setDataOpen(false)}>Cerrar</button></div>
          </section>
        </div>
      ) : null}

      <input
        ref={documentImportRef}
        type="file"
        accept=".txt,.docx,.doc,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword"
        multiple
        hidden
        onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []) as File[]; event.currentTarget.value = ""; void importDocuments(files); }}
      />
      <input
        ref={backupImportRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => { void importBackupFile(event.target.files?.[0]); event.currentTarget.value = ""; }}
      />

      {cloudOpen ? (
        <div className="sheet-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setCloudOpen(false)}>
          <section className="sheet sheet-tall" role="dialog" aria-modal="true" aria-label="Nube y sincronización">
            <div className="sheet-handle" />
            <p className="eyebrow">Nube y sincronización</p>
            {!isSupabaseConfigured() ? (
              <>
                <p className="sheet-note">Tinta sigue funcionando 100% local. Para activar nube, agrega NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY en Vercel y ejecuta la migración SQL incluida.</p>
                <div className="cloud-status-card"><strong>Modo local</strong><span>La nube todavía no está configurada.</span></div>
              </>
            ) : cloudUser ? (
              <>
                <div className="cloud-status-card">
                  <strong>{cloudUser.email ?? "Cuenta conectada"}</strong>
                  <span>{online ? cloudLastSyncLabel() : "Offline · los cambios se sincronizarán al volver la conexión"}</span>
                </div>
                {cloudMessage ? <p className="cloud-message" role="status">{cloudMessage}</p> : null}
                {cloudDecision ? (
                  <div className="cloud-decision">
                    <strong>{cloudDecision === "initial" ? "Hay dos bibliotecas" : "Cambios de organización en dos dispositivos"}</strong>
                    <p>{cloudDecision === "initial" ? "Tinta encontró textos locales y una biblioteca ya existente en la nube. Para evitar pérdidas, elige cuál debe ser la base." : "Carpetas, nombres o referencias cambiaron en más de un dispositivo. Tinta no elegirá por ti."}</p>
                    <button type="button" className="menu-line" disabled={cloudSyncBusy} onClick={() => void runCloudSync("use-cloud")}>Usar biblioteca de la nube</button>
                    <button type="button" className="menu-line" disabled={cloudSyncBusy} onClick={() => void runCloudSync("use-device")}>Subir este dispositivo</button>
                  </div>
                ) : null}
                <div className="data-actions">
                  <button type="button" className="menu-line" disabled={cloudSyncBusy || !online} onClick={() => void runCloudSync("auto")}>{cloudSyncBusy ? "Sincronizando…" : "Sincronizar ahora"}</button>
                  <button type="button" className="menu-line" disabled={cloudAuthBusy} onClick={() => void signOutCloud()}>Cerrar sesión</button>
                </div>
              </>
            ) : (
              <>
                <p className="sheet-note">Inicia sesión para que IndexedDB siga siendo el guardado principal y Supabase funcione como copia sincronizada entre dispositivos.</p>
                <label className="cloud-field">
                  <span>Email</span>
                  <input className="name-input" type="email" autoComplete="email" value={cloudEmail} onChange={(event) => setCloudEmail(event.target.value)} />
                </label>
                <label className="cloud-field">
                  <span>Contraseña</span>
                  <input className="name-input" type="password" autoComplete="current-password" value={cloudPassword} onChange={(event) => setCloudPassword(event.target.value)} />
                </label>
                {cloudMessage ? <p className="cloud-message" role="status">{cloudMessage}</p> : null}
                <div className="sheet-actions single-row">
                  <button type="button" className="secondary-action" disabled={cloudAuthBusy} onClick={() => void submitCloudAuth("signup")}>Crear cuenta</button>
                  <button type="button" className="primary-action" disabled={cloudAuthBusy} onClick={() => void submitCloudAuth("signin")}>Entrar</button>
                </div>
              </>
            )}
            <div className="sheet-actions"><button type="button" className="primary-action" onClick={() => setCloudOpen(false)}>Cerrar</button></div>
          </section>
        </div>
      ) : null}

      {appearanceOpen ? (
        <div className="sheet-backdrop nested" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setAppearanceOpen(false)}>
          <section className="sheet" role="dialog" aria-modal="true" aria-label="Apariencia de escritura">
            <div className="sheet-handle" />
            <p className="eyebrow">Apariencia de escritura</p>
            <div className="font-list">
              {fontOptions.map((font) => (
                <button
                  type="button"
                  key={font.id}
                  className={`font-choice font-${font.id} ${state.editorPreferences.font === font.id ? "active" : ""}`}
                  onClick={() => patchEditorPreferences({ font: font.id })}
                >
                  <span>{font.name}</span>
                  <small>{font.sample}</small>
                </button>
              ))}
            </div>

            <label className="range-row">
              <span>Tamaño</span>
              <input
                type="range"
                min="16"
                max="26"
                step="1"
                value={state.editorPreferences.fontSize}
                onChange={(event) => patchEditorPreferences({ fontSize: Number(event.target.value) })}
              />
              <output>{state.editorPreferences.fontSize}px</output>
            </label>

            <label className="range-row">
              <span>Interlineado</span>
              <input
                type="range"
                min="1.45"
                max="2.05"
                step="0.05"
                value={state.editorPreferences.lineHeight}
                onChange={(event) => patchEditorPreferences({ lineHeight: Number(event.target.value) })}
              />
              <output>{state.editorPreferences.lineHeight.toFixed(2)}</output>
            </label>

            <div
              className={`appearance-preview font-${state.editorPreferences.font}`}
              style={{
                fontSize: `${state.editorPreferences.fontSize}px`,
                lineHeight: state.editorPreferences.lineHeight,
              }}
              aria-hidden="true"
            >
              <p>La noche era tranquila. Solo quedaban la página, el cursor y la historia.</p>
            </div>

            <div className="sheet-actions">
              <button type="button" className="primary-action" onClick={() => setAppearanceOpen(false)}>Listo</button>
            </div>
          </section>
        </div>
      ) : null}

      {settingsOpen ? (
        <div className="sheet-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setSettingsOpen(false)}>
          <section className="sheet" role="dialog" aria-modal="true" aria-label="Apariencia">
            <div className="sheet-handle" />
            <p className="eyebrow">Tema oscuro</p>
            <div className="theme-grid">
              {themes.map((theme) => (
                <button
                  type="button"
                  key={theme.id}
                  className={`theme-choice theme-${theme.id} ${state.theme === theme.id ? "active" : ""}`}
                  onClick={() => patchState({ theme: theme.id })}
                >
                  <span className="theme-swatch" aria-hidden="true" />
                  {theme.name}
                </button>
              ))}
            </div>
            <div className="settings-links">
              <button type="button" className="menu-line" onClick={() => { setSettingsOpen(false); setCloudOpen(true); }}>Nube y sincronización</button>
              <button type="button" className="menu-line" onClick={() => { setSettingsOpen(false); setDataOpen(true); }}>Importar, exportar y backups</button>
            </div>
            <div className="sheet-actions single-row">
              <button type="button" className="danger-action" onClick={resetDemo}>Restablecer demo</button>
              <button type="button" className="primary-action" onClick={() => setSettingsOpen(false)}>Listo</button>
            </div>
          </section>
        </div>
      ) : null}
    </main>
  );
}
