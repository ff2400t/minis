/**
 * Shared browser & DOM utilities for mini-tools:
 * - File downloads (Blob / text)
 * - Clipboard writes with legacy fallback
 * - Safe localStorage JSON read/write
 * - Window-level drag-and-drop file listener
 */

/**
 * Trigger a browser download for a Blob or text/binary content.
 * @param {Blob | string | ArrayBuffer | Uint8Array} content
 * @param {string} filename
 * @param {string} [mimeType='application/octet-stream']
 */
export function downloadBlob(content, filename, mimeType = "application/octet-stream") {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 100);
}

/**
 * Copy text to the system clipboard with a textarea fallback for restricted contexts.
 * @param {string} text
 * @returns {Promise<void>}
 */
export async function copyToClipboard(text) {
  const value = text == null ? "" : String(text);
  if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Fall through to legacy execCommand fallback
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand("copy");
  } finally {
    textarea.remove();
  }
}

/**
 * Safely read and parse a JSON value from localStorage.
 * @template T
 * @param {string} key
 * @param {T} fallback
 * @returns {T}
 */
export function readStorageJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return /** @type {T} */ (JSON.parse(raw));
  } catch {
    return fallback;
  }
}

/**
 * Safely serialize and write a JSON value to localStorage.
 * @param {string} key
 * @param {any} value
 * @returns {boolean}
 */
export function writeStorageJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/**
 * Attach window-level file drag-and-drop listeners with flicker-free depth tracking.
 * @param {Object} handlers
 * @param {(isDragging: boolean) => void} [handlers.onDragStateChange]
 * @param {(files: FileList) => void} handlers.onFiles
 * @returns {() => void} Cleanup function to remove all listeners
 */
export function setupWindowFileDrop({ onDragStateChange, onFiles }) {
  let dragDepth = 0;

  /** @param {DragEvent} e */
  const hasFiles = (e) => {
    const types = e.dataTransfer && e.dataTransfer.types;
    return Boolean(types && Array.from(types).includes("Files"));
  };

  /** @param {DragEvent} e */
  const onDragEnter = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    if (dragDepth === 1 && onDragStateChange) onDragStateChange(true);
  };

  /** @param {DragEvent} e */
  const onDragOver = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  };

  /** @param {DragEvent} e */
  const onDragLeave = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 && onDragStateChange) onDragStateChange(false);
  };

  /** @param {DragEvent} e */
  const onDrop = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    if (onDragStateChange) onDragStateChange(false);
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFiles(e.dataTransfer.files);
    }
  };

  window.addEventListener("dragenter", onDragEnter);
  window.addEventListener("dragover", onDragOver);
  window.addEventListener("dragleave", onDragLeave);
  window.addEventListener("drop", onDrop);

  return () => {
    window.removeEventListener("dragenter", onDragEnter);
    window.removeEventListener("dragover", onDragOver);
    window.removeEventListener("dragleave", onDragLeave);
    window.removeEventListener("drop", onDrop);
  };
}
