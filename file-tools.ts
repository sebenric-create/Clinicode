import type { LibraryNode } from "./model";

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function plainTextToHtml(value: string) {
  if (!value.trim()) return "";
  return value
    .replaceAll("\r\n", "\n")
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`)
    .join("");
}

export function htmlToPlainText(value: string) {
  if (!value) return "";
  if (typeof document !== "undefined") {
    const wrapper = document.createElement("div");
    wrapper.innerHTML = value
      .replace(/<hr[^>]*>/gi, "\n* * *\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "</p>\n\n");
    return (wrapper.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
  }
  return value
    .replace(/<hr[^>]*>/gi, "\n* * *\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}


export type ImportableTextFileResult = {
  html: string;
  name: string;
  source: "txt" | "docx";
};

function fileExtension(fileName: string) {
  const match = fileName.toLowerCase().match(/\.([^.]+)$/);
  return match?.[1] ?? "";
}

export async function readImportableTextFile(file: File): Promise<ImportableTextFileResult> {
  const extension = fileExtension(file.name);
  const baseName = file.name.replace(/\.(txt|docx|doc)$/i, "").trim() || "Documento importado";

  if (extension === "txt") {
    return {
      html: plainTextToHtml(await file.text()),
      name: baseName,
      source: "txt",
    };
  }

  if (extension === "docx") {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return {
      html: plainTextToHtml(result.value),
      name: baseName,
      source: "docx",
    };
  }

  if (extension === "doc") {
    throw new Error("legacy-doc");
  }

  throw new Error("unsupported-import");
}

export function safeFileName(value: string, fallback = "documento") {
  const cleaned = value
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 120);
  return cleaned || fallback;
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadText(text: string, fileName: string, type = "text/plain;charset=utf-8") {
  downloadBlob(new Blob([text], { type }), fileName);
}

function childrenOf(nodes: LibraryNode[], parentId: string | null) {
  return nodes
    .filter((node) => node.parentId === parentId)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

function uniqueName(used: Set<string>, candidate: string) {
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  let index = 2;
  while (used.has(`${candidate} (${index})`)) index += 1;
  const resolved = `${candidate} (${index})`;
  used.add(resolved);
  return resolved;
}

export async function exportTreeAsZip(nodes: LibraryNode[], rootId: string | null, archiveLabel: string) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();

  const addChildren = (parentId: string | null, path: string) => {
    const usedNames = new Set<string>();
    for (const node of childrenOf(nodes, parentId)) {
      const base = uniqueName(usedNames, safeFileName(node.name, node.type === "folder" ? "carpeta" : "documento"));
      if (node.type === "folder") {
        const folderPath = `${path}${base}/`;
        zip.folder(folderPath);
        addChildren(node.id, folderPath);
      } else {
        zip.file(`${path}${base}.txt`, `${htmlToPlainText(node.content ?? "")}\n`);
      }
    }
  };

  if (rootId) {
    const root = nodes.find((node) => node.id === rootId);
    if (!root) throw new Error("No encontramos el elemento que quieres exportar");
    if (root.type === "document") {
      zip.file(`${safeFileName(root.name)}.txt`, `${htmlToPlainText(root.content ?? "")}\n`);
    } else {
      const rootPath = `${safeFileName(root.name, "novela")}/`;
      zip.folder(rootPath);
      addChildren(root.id, rootPath);
    }
  } else {
    addChildren(null, "");
  }

  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
  downloadBlob(blob, `${safeFileName(archiveLabel, "Tinta")}.zip`);
}
