// Image Alpha Overlay Tool for Mini Tools Suite
// Incorporates code from: image-alpha-overlay-main (old repo)
// Follows minis repo patterns: Libadwaita styling, Haunted components

import { html, when } from "/vendor/lit-html.js";
import { component, useState, useEffect, useRef } from "/vendor/haunted.js";
import { lwBanner, lwCard } from "/components/libadwaita-ui.js";
import { canvasViewer } from "/components/action-components.js";

// Maximum output dimension in px (prevents huge canvases from crashing tabs)
const MAX_DIMENSION = 2000;

// Maximum accepted file size in bytes (10MB)
const MAX_FILE_SIZE = 10 * 1024 * 1024;

/**
 * Formats a byte count into a short human-readable string.
 * @param {number} n
 * @returns {string}
 */
function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Loads a File into an ImageBitmap.
 * @param {File} file
 * @returns {Promise<ImageBitmap>}
 */
async function loadImageBitmap(file) {
  return await createImageBitmap(file);
}

/**
 * Draws a bitmap (at natural or target size) to a canvas and returns RGBA data.
 * @param {ImageBitmap} bitmap
 * @param {number} [targetWidth]
 * @param {number} [targetHeight]
 * @returns {{data: Uint8ClampedArray, width: number, height: number}}
 */
function bitmapToRGBA(bitmap, targetWidth, targetHeight) {
  const width = targetWidth ?? bitmap.width;
  const height = targetHeight ?? bitmap.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, width, height);
  return {
    data: ctx.getImageData(0, 0, width, height).data,
    width,
    height,
  };
}

/**
 * Converts RGBA data to a PNG data URL.
 * @param {Uint8ClampedArray} data - RGBA data
 * @param {number} width
 * @param {number} height
 * @returns {string} data URL
 */
function rgbaToDataURL(data, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  // data may arrive as a Uint8ClampedArray transferred from the worker
  const rgba = data instanceof Uint8ClampedArray ? new Uint8ClampedArray(data) : new Uint8ClampedArray(data.buffer ?? data);
  ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
  return canvas.toDataURL("image/png");
}

/**
 * Haunted component for the Image Alpha Overlay tool
 */
function ImageAlphaOverlayApp() {
  const [status, setStatus] = useState("Ready");
  const [srcFile, setSrcFile] = useState(null);
  const [destFile, setDestFile] = useState(null);
  const [result, setResult] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [dragSide, setDragSide] = useState(null); // "src" | "dest" | null
  const [srcPreviewUrl, setSrcPreviewUrl] = useState(null);
  const [destPreviewUrl, setDestPreviewUrl] = useState(null);

  const workerRef = useRef(null);
  const srcFileRef = useRef(null);
  const destFileRef = useRef(null);
  const isProcessingRef = useRef(false);

  // Object URLs for file previews (revoked on change/unmount)
  useEffect(() => {
    if (!srcFile) { setSrcPreviewUrl(null); return; }
    const url = URL.createObjectURL(srcFile);
    setSrcPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [srcFile]);

  useEffect(() => {
    if (!destFile) { setDestPreviewUrl(null); return; }
    const url = URL.createObjectURL(destFile);
    setDestPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [destFile]);

  const processImages = async () => {
    const srcFile = srcFileRef.current;
    const destFile = destFileRef.current;
    if (!srcFile || !destFile || isProcessingRef.current) return;

    isProcessingRef.current = true;
    setIsProcessing(true);
    setStatus("Processing images...");

    try {
      // Destination determines the output dimensions (capped to protect low-memory tabs)
      const destBitmap = await loadImageBitmap(destFile);
      let width = destBitmap.width;
      let height = destBitmap.height;
      const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
      if (scale < 1) {
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }

      // Source is drawn scaled onto the destination dimensions via
      // createImageBitmap's native resize (as done in the original tool)
      const srcBitmap = await createImageBitmap(srcFile, {
        resizeWidth: width,
        resizeHeight: height,
        resizeQuality: "high",
      });

      const destData = bitmapToRGBA(destBitmap, width, height);
      const srcData = bitmapToRGBA(srcBitmap);

      const worker = workerRef.current;
      if (!worker) throw new Error("Worker not initialized");

      const response = await new Promise((resolve, reject) => {
        const onMessage = (e) => {
          cleanup();
          resolve(e.data);
        };
        const onError = (e) => {
          cleanup();
          reject(new Error(e?.message || "Worker error"));
        };
        const timeoutId = setTimeout(() => {
          cleanup();
          reject(new Error("Worker timeout"));
        }, 30000);
        const cleanup = () => {
          clearTimeout(timeoutId);
          worker.removeEventListener("message", onMessage);
          worker.removeEventListener("error", onError);
        };
        worker.addEventListener("message", onMessage);
        worker.addEventListener("error", onError);
        worker.postMessage(
          { srcData: srcData.data, destData: destData.data, width, height },
          [srcData.data.buffer, destData.data.buffer]
        );
      });

      if (response?.error) {
        setStatus("Error: " + response.error);
      } else if (response?.data) {
        const dataURL = rgbaToDataURL(response.data, response.width, response.height);
        setResult({ dataURL, width: response.width, height: response.height });
        setStatus("Done");
      } else {
        setStatus("Error processing images");
      }
    } catch (err) {
      console.error("Error processing images:", err);
      setStatus("Error processing images");
    } finally {
      isProcessingRef.current = false;
      setIsProcessing(false);
    }
  };

  // Initialize the Web Worker
  useEffect(() => {
    const worker = new Worker("/alpha-worker.js");
    workerRef.current = worker;
    return () => worker.terminate();
  }, []);

  /**
   * Opens the native file picker for one side — works on desktop and mobile touch.
   * @param {"src"|"dest"} side
   */
  const openPicker = (side) => {
    const input = document.querySelector(`input[data-side="${side}"]`);
    if (input) input.click();
  };

  /**
   * Validates and stores a file — processes when both sides are ready.
   * @param {"src"|"dest"} side
   * @param {File} file
   */
  const selectFile = (side, file) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setStatus("Please select an image file");
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setStatus("File too large (max 10MB)");
      return;
    }
    if (side === "src") { srcFileRef.current = file; setSrcFile(file); }
    else { destFileRef.current = file; setDestFile(file); }
    setResult(null);
    setStatus(side === "src" ? "Source image loaded" : "Destination image loaded");
    if (srcFileRef.current && destFileRef.current && !isProcessingRef.current) {
      processImages();
    }
  };

  /**
   * Clears one side's file, preview and result.
   * @param {"src"|"dest"} side
   */
  const clearFile = (side) => {
    const input = document.querySelector(`input[data-side="${side}"]`);
    if (input) input.value = "";
    if (side === "src") { srcFileRef.current = null; setSrcFile(null); }
    else { destFileRef.current = null; setDestFile(null); }
    setResult(null);
    setStatus("Ready");
  };

  const handleFileInputChange = (side) => (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) selectFile(side, file);
    e.target.value = ""; // allow re-selecting the same file later
  };

  const handleDragEnter = (side) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragSide(side);
  };

  const handleDragOver = (side) => (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragLeave = (side) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.currentTarget.contains(e.relatedTarget)) setDragSide(null);
  };

  const handleDrop = (side) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragSide(null);
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) selectFile(side, file);
  };

  /**
   * Renders one dropzone with preview/remove affordances.
   * @param {"src"|"dest"} side
   * @param {string} title
   * @param {File|null} file
   * @param {string|null} previewUrl
   */
  const renderDropzone = (side, title, file, previewUrl) => html`
    <div>
      <div class="text-sm font-medium text-slate-600 block mb-2">${title}</div>
      <div
        class="dropzone ${dragSide === side ? "drag-over" : ""}"
        @click="${() => openPicker(side)}"
        @dragenter="${handleDragEnter(side)}"
        @dragover="${handleDragOver(side)}"
        @dragleave="${handleDragLeave(side)}"
        @drop="${handleDrop(side)}"
      >
        ${file ? html`
          <img class="dropzone-preview" src="${previewUrl}" alt="${title} preview" />
          <div class="dropzone-meta">${file.name} &middot; ${formatBytes(file.size)}</div>
          <button
            type="button"
            class="btn btn-secondary"
            @click="${(e) => { e.stopPropagation(); clearFile(side); }}"
          >
            Remove
          </button>
        ` : html`
          <p class="dz-message">Supported: JPEG, PNG, WebP (max 10MB)</p>
          <button
            type="button"
            class="btn btn-secondary"
            @click="${(e) => { e.stopPropagation(); openPicker(side); }}"
          >
            Browse files
          </button>
        `}
      </div>
      <input
        type="file"
        accept="image/*"
        data-side="${side}"
        hidden
        @change="${handleFileInputChange(side)}"
      />
      <div class="text-xs text-slate-500 mt-1">
        ${file ? file.name : "No file selected"}
      </div>
    </div>
  `;

  const downloadResult = () => {
    if (!result) return;
    const link = document.createElement("a");
    link.href = result.dataURL;
    link.download = "alpha-overlay.png";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return html`
    <app-layout title="Image Alpha Overlay">
      <div class="max-w-4xl mx-auto p-6 space-y-8">
        <div class="p-6 rounded-xl border border-slate-200 divide-y divide-slate-100 shadow-sm">
          <h2 class="text-xl font-bold text-slate-900 tracking-tight">Alpha Channel Overlay</h2>
          <p class="text-slate-500 font-medium mt-2">
            Overlay the alpha channel of one image on top of another. Useful for
            combining images edited on sites like remove.bg with higher-quality
            originals.
          </p>
        </div>

        <!-- Drop Zone Section -->
        <div class="space-y-6">
          <!-- Source Image Drop Zone -->
          ${renderDropzone("src", "Source Image (alpha will be applied)", srcFile, srcPreviewUrl)}

          <!-- Destination Image Drop Zone -->
          ${renderDropzone("dest", "Destination Image (base)", destFile, destPreviewUrl)}
        </div>

        <!-- Status -->
        <div class="text-sm text-slate-500">${status}</div>

        <!-- Results Section -->
        ${when(result, () => html`
          <div class="space-y-6">
            <h3 class="text-sm font-bold text-slate-500 uppercase tracking-wider">Result</h3>
            ${lwCard(canvasViewer({
              content: html`
                <img
                  src="${result.dataURL}"
                  alt="Alpha overlay result"
                />
              `,
              naturalWidth: result.width,
              maxZoom: 2,
              stageClass: "alpha-overlay-stage",
              ariaLabel: "Alpha overlay result preview",
            }))}
            <div class="flex justify-end space-x-3">
              <button class="btn btn-secondary" @click="${() => setResult(null)}">
                Clear
              </button>
              <button
                class="btn btn-primary"
                @click="${downloadResult}"
                disabled="${isProcessing}"
              >
                ${isProcessing ? "Processing..." : "Download Result"}
              </button>
            </div>
          </div>
        `)}

        <!-- Processing Banner -->
        ${when(isProcessing, () => lwBanner("Processing images... please wait.", "info"))}
      </div>
    </app-layout>
  `;
}

// Export the component
customElements.define(
  "image-alpha-overlay-app",
  component(ImageAlphaOverlayApp, { useShadowDOM: false })
);
