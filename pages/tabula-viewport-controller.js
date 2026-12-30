/**
 * Standalone Canvas & Touch Interaction Controller for Tabula Table Extractor.
 *
 * Keeps all transient pointer/touch gesture state (crop dragging, handle
 * resizing, cut hovering/moving, optimistic cut placement) internal and local
 * to the viewport. Updates the DOM/canvas directly via requestAnimationFrame
 * and only commits final geometry to the host callbacks when a gesture ends.
 *
 * Listeners are bound at most once per canvasWrapper element (guarded by a
 * WeakSet) so repeated parent lit-html re-renders never stack duplicate
 * touchstart/touchmove/touchend handlers.
 */

const boundElements = new WeakSet();

// Modifier key state (tracked globally so cut shortcuts work without entering cuts mode)
let modifierKeys = { alt: false, shift: false, ctrl: false };

// Touch long-press timers
let touchLongPressTimer = null;
let touchStartCoords = { x: 0, y: 0 };
const TOUCH_LONG_PRESS_MS = 600;
const TOUCH_MOVE_THRESHOLD = 15;

// Track modifier keys globally
window.addEventListener('keydown', (e) => {
  if (e.key === 'Alt') modifierKeys.alt = true;
  if (e.key === 'Shift') modifierKeys.shift = true;
  if (e.key === 'Control') modifierKeys.ctrl = true;
});
window.addEventListener('keyup', (e) => {
  if (e.key === 'Alt') modifierKeys.alt = false;
  if (e.key === 'Shift') modifierKeys.shift = false;
  if (e.key === 'Control') modifierKeys.ctrl = false;
});

/**
 * Create a standalone viewport interaction controller
 *
 * @param {object} callbacks
 * @param {() => any} callbacks.getViewport
 * @param {() => { pageNum: number, mode: string, isEditCutsMode: boolean }} callbacks.getModeState
 * @param {(pageNum: number) => ({ x1: number, x2: number, y1: number, y2: number } | null)} callbacks.getCrop
 * @param {(pageNum: number) => number[]} callbacks.getCuts
 * @param {(draftCrop: { x1: number, x2: number, y1: number, y2: number } | null, draftCuts: number[] | null, hoveredIdx: number) => void} callbacks.onPreview
 * @param {(pageNum: number, crop: { x1: number, x2: number, y1: number, y2: number }) => void} callbacks.onCommitCrop
 * @param {(pageNum: number, cuts: number[], action: 'add' | 'move' | 'remove') => void} callbacks.onCommitCuts
 */
export function createViewportController(callbacks) {
  let dragAction = 'none'; // 'none' | 'createCrop' | 'resizeCrop' | 'moveCut'
  let activeHandle = null;
  let dragCutIdx = -1;
  let hoveredCutIdx = -1;
  let dragStartX = 0;
  let dragStartY = 0;
  let initialCropState = null;
  let draftCrop = null;
  let draftCuts = null;
  let rafId = null;

  let currentWrapper = null;
  let currentCropBox = null;
  let currentCleanups = [];
  let lastTapTime = 0;
  let lastTapCutIdx = -1;
  let didJustAddOrMoveCut = false;
  const DOUBLE_TAP_MS = 320;

  function getEventCoords(e, wrapper) {
    const rect = wrapper.getBoundingClientRect();
    const touch = (e.touches && e.touches.length > 0)
      ? e.touches[0]
      : (e.changedTouches && e.changedTouches.length > 0 ? e.changedTouches[0] : null);
    const clientX = touch ? touch.clientX : e.clientX;
    const clientY = touch ? touch.clientY : e.clientY;
    return {
      x: Math.max(0, Math.min(rect.width, clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, clientY - rect.top)),
      isTouch: Boolean(touch),
    };
  }

  function findNearestCut(cuts, vp, cursorX, hitRadius) {
    let nearestIdx = -1;
    let minDist = hitRadius;
    for (let i = 0; i < cuts.length; i++) {
      const [px] = vp.convertToViewportPoint(cuts[i], 0);
      const dist = Math.abs(px - cursorX);
      if (dist < minDist) {
        minDist = dist;
        nearestIdx = i;
      }
    }
    return nearestIdx;
  }

  function schedulePreview(nextCrop, nextCuts, nextHover) {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      callbacks.onPreview(nextCrop, nextCuts, nextHover);
    });
  }

  function cancelPendingPreview() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function resetGesture() {
    dragAction = 'none';
    activeHandle = null;
    dragCutIdx = -1;
    initialCropState = null;
    draftCrop = null;
    draftCuts = null;
    cancelPendingPreview();
  }

  function handleDragStart(e, wrapper, cropBox) {
    const vp = callbacks.getViewport();
    if (!vp) return;

    const coords = getEventCoords(e, wrapper);
    const { pageNum, mode, isEditCutsMode } = callbacks.getModeState();
    const existingCrop = callbacks.getCrop(pageNum);
    const cuts = callbacks.getCuts(pageNum) || [];

    // 1. Resize existing crop box handle
    const handleTarget = e.target && e.target.closest ? e.target.closest('.crop-handle') : null;
    if (handleTarget && existingCrop) {
      dragAction = 'resizeCrop';
      activeHandle = handleTarget.dataset.handle;
      initialCropState = { ...existingCrop };
      draftCrop = { ...existingCrop };
      dragStartX = coords.x;
      dragStartY = coords.y;
      if (e.stopPropagation) e.stopPropagation();
      return;
    }

    // Modifier key check: Alt enables cut operations without entering cuts mode
    const modifierCut = modifierKeys.alt || modifierKeys.shift || modifierKeys.ctrl;

    // 2. Hit-test existing vertical cut divider (wider radius for touch)
    const hitRadius = coords.isTouch ? 18 : 8;
    const hitIdx = (mode === 'stream' || cuts.length > 0)
      ? findNearestCut(cuts, vp, coords.x, hitRadius)
      : -1;

    const canEditCuts = isEditCutsMode || modifierCut;

    if (hitIdx !== -1 && (canEditCuts || hoveredCutIdx !== -1)) {
      hoveredCutIdx = hitIdx;
      dragAction = 'moveCut';
      dragCutIdx = hitIdx;
      draftCuts = [...cuts];
      dragStartX = coords.x;
      dragStartY = coords.y;
      if (e.stopPropagation) e.stopPropagation();
      callbacks.onPreview(null, draftCuts, hoveredCutIdx);
      return;
    }

    // 3. Optimistic cut addition (Alt+click to add without entering cuts mode)
    if (canEditCuts) {
      const [pdfX] = vp.convertToPdfPoint(coords.x, coords.y);
      const nextCuts = [...cuts, pdfX];
      hoveredCutIdx = nextCuts.length - 1;
      callbacks.onPreview(null, nextCuts, hoveredCutIdx);
      callbacks.onCommitCuts(pageNum, nextCuts, 'add');
      return;
    }

    // 4. Create new crop box (DOM-only preview until drag end)
    dragAction = 'createCrop';
    dragStartX = coords.x;
    dragStartY = coords.y;
    cropBox.style.left = `${dragStartX}px`;
    cropBox.style.top = `${dragStartY}px`;
    cropBox.style.width = '0px';
    cropBox.style.height = '0px';
    cropBox.style.display = 'block';
  }

  function handleDragMove(e, wrapper, cropBox) {
    const vp = callbacks.getViewport();
    if (!vp) return;

    const coords = getEventCoords(e, wrapper);
    const { pageNum, mode, isEditCutsMode } = callbacks.getModeState();

    if (dragAction === 'none') {
      // Hover detection is mouse-only (touch already hit-tests in dragStart)
      if (!coords.isTouch) {
        const cuts = callbacks.getCuts(pageNum) || [];
        const nearestIdx = (mode === 'stream' || cuts.length > 0) && cuts.length > 0
          ? findNearestCut(cuts, vp, coords.x, 8)
          : -1;
        if (nearestIdx !== hoveredCutIdx) {
          hoveredCutIdx = nearestIdx;
          wrapper.style.cursor = hoveredCutIdx !== -1
            ? 'col-resize'
            : (isEditCutsMode ? 'crosshair' : 'default');
          schedulePreview(null, null, hoveredCutIdx);
        }
      }
      return;
    }

    if (e.preventDefault) e.preventDefault();

    if (dragAction === 'resizeCrop' && initialCropState && activeHandle) {
      const [pdfX1, pdfY1] = vp.convertToPdfPoint(dragStartX, dragStartY);
      const [pdfX2, pdfY2] = vp.convertToPdfPoint(coords.x, coords.y);
      const dx = pdfX2 - pdfX1;
      const dy = pdfY2 - pdfY1;

      let { x1, y1, x2, y2 } = initialCropState;
      if (activeHandle.includes('w')) x1 += dx;
      if (activeHandle.includes('e')) x2 += dx;
      if (activeHandle.includes('s')) y1 += dy;
      if (activeHandle.includes('n')) y2 += dy;

      draftCrop = {
        x1: Math.min(x1, x2 - 10),
        x2: Math.max(x2, x1 + 10),
        y1: Math.min(y1, y2 - 10),
        y2: Math.max(y2, y1 + 10),
      };
      schedulePreview(draftCrop, null, hoveredCutIdx);
    } else if (dragAction === 'moveCut' && dragCutIdx !== -1 && draftCuts) {
      const [pdfX] = vp.convertToPdfPoint(coords.x, coords.y);
      draftCuts[dragCutIdx] = pdfX;
      schedulePreview(null, draftCuts, hoveredCutIdx);
    } else if (dragAction === 'createCrop' && cropBox) {
      const left = Math.min(dragStartX, coords.x);
      const top = Math.min(dragStartY, coords.y);
      const width = Math.abs(coords.x - dragStartX);
      const height = Math.abs(coords.y - dragStartY);
      cropBox.style.left = `${left}px`;
      cropBox.style.top = `${top}px`;
      cropBox.style.width = `${width}px`;
      cropBox.style.height = `${height}px`;
    }
  }

  function handleDragEnd(e, wrapper) {
    if (dragAction === 'none') return;
    const vp = callbacks.getViewport();
    if (!vp) {
      resetGesture();
      return;
    }

    const coords = getEventCoords(e, wrapper);
    const { pageNum } = callbacks.getModeState();
    const action = dragAction;
    const committedCrop = draftCrop ? { ...draftCrop } : null;
    const committedCuts = draftCuts ? [...draftCuts] : null;
    const movedDistance = Math.hypot(coords.x - dragStartX, coords.y - dragStartY);

    resetGesture();

    if (action === 'createCrop' && Math.abs(coords.x - dragStartX) > 20 && Math.abs(coords.y - dragStartY) > 20) {
      const [pdfX1, pdfY1] = vp.convertToPdfPoint(Math.min(dragStartX, coords.x), Math.max(dragStartY, coords.y));
      const [pdfX2, pdfY2] = vp.convertToPdfPoint(Math.max(dragStartX, coords.x), Math.min(dragStartY, coords.y));
      callbacks.onCommitCrop(pageNum, {
        x1: Math.min(pdfX1, pdfX2),
        x2: Math.max(pdfX1, pdfX2),
        y1: Math.min(pdfY1, pdfY2),
        y2: Math.max(pdfY1, pdfY2),
      });
    } else if (action === 'resizeCrop' && committedCrop) {
      callbacks.onCommitCrop(pageNum, committedCrop);
    } else if (action === 'moveCut' && committedCuts) {
      // Only re-extract if the user actually moved the divider
      if (movedDistance >= 1) {
        callbacks.onCommitCuts(pageNum, committedCuts, 'move');
      }
    }
  }

  function removeHoveredCut(e) {
    if (hoveredCutIdx === -1) return false;
    if (e && e.preventDefault) e.preventDefault();
    const { pageNum } = callbacks.getModeState();
    const cuts = [...(callbacks.getCuts(pageNum) || [])];
    if (hoveredCutIdx < 0 || hoveredCutIdx >= cuts.length) return false;
    cuts.splice(hoveredCutIdx, 1);
    hoveredCutIdx = -1;
    callbacks.onPreview(null, cuts, hoveredCutIdx);
    callbacks.onCommitCuts(pageNum, cuts, 'remove');
    return true;
  }

  function bind(wrapper, cropBox) {
    if (!wrapper || !cropBox) return;
    if (currentWrapper === wrapper && boundElements.has(wrapper)) {
      currentCropBox = cropBox;
      return;
    }

    destroy();
    if (boundElements.has(wrapper)) return;

    currentWrapper = wrapper;
    currentCropBox = cropBox;
    boundElements.add(wrapper);

    const onMouseDown = (e) => handleDragStart(e, wrapper, currentCropBox);
    const onMouseMove = (e) => handleDragMove(e, wrapper, currentCropBox);
    const onMouseUp = (e) => handleDragEnd(e, wrapper);

    const onContextMenu = (e) => {
      if (modifierKeys.alt) {
        e.preventDefault();
        removeHoveredCut(e);
      }
    };
    const onDblClick = (e) => {
      if (modifierKeys.alt) {
        e.preventDefault();
        removeHoveredCut(e);
      }
    };

    // Touch long-press for adding cuts (touchscreen alternative to Alt+click)
    const onTouchStart = (e) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      touchStartCoords = { x: touch.clientX, y: touch.clientY };
      didJustAddOrMoveCut = false;
      const { isEditCutsMode } = callbacks.getModeState();
      const prevHovered = hoveredCutIdx;
      handleDragStart(e, wrapper, currentCropBox);
      if (dragAction !== 'none' || hoveredCutIdx !== prevHovered) {
        didJustAddOrMoveCut = true;
      }

      // Only start long-press timer when NOT already in Cuts mode and NOT dragging a handle/cut
      if (!isEditCutsMode && dragAction === 'createCrop') {
        touchLongPressTimer = setTimeout(() => {
          touchLongPressTimer = null;
          const rect = wrapper.getBoundingClientRect();
          const cx = touch.clientX - rect.left;
          const cy = touch.clientY - rect.top;
          const vp = callbacks.getViewport();
          if (!vp) return;
          const { pageNum, mode } = callbacks.getModeState();
          const cuts = callbacks.getCuts(pageNum) || [];
          if (mode !== 'stream' && cuts.length === 0) return;
          const [pdfX] = vp.convertToPdfPoint(cx, cy);
          const nextCuts = [...cuts, pdfX];
          hoveredCutIdx = nextCuts.length - 1;
          didJustAddOrMoveCut = true;
          callbacks.onPreview(null, nextCuts, hoveredCutIdx);
          callbacks.onCommitCuts(pageNum, nextCuts, 'add');
        }, TOUCH_LONG_PRESS_MS);
      }
    };
    const onTouchMove = (e) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = Math.abs(touch.clientX - touchStartCoords.x);
      const dy = Math.abs(touch.clientY - touchStartCoords.y);
      // Cancel long-press if finger moves too much
      if (dx > TOUCH_MOVE_THRESHOLD || dy > TOUCH_MOVE_THRESHOLD) {
        clearTimeout(touchLongPressTimer);
        touchLongPressTimer = null;
      }
      e.preventDefault();
      handleDragMove(e, wrapper, currentCropBox);
    };
    const onTouchEnd = (e) => {
      clearTimeout(touchLongPressTimer);
      touchLongPressTimer = null;
      // Double-tap on an existing cut to remove it (never remove on the same tap that added/moved it)
      if (!didJustAddOrMoveCut && e.changedTouches && e.changedTouches.length > 0) {
        const touch = e.changedTouches[0];
        const rect = wrapper.getBoundingClientRect();
        const cx = touch.clientX - rect.left;
        const vp = callbacks.getViewport();
        if (vp && hoveredCutIdx !== -1) {
          const { pageNum: tpPageNum } = callbacks.getModeState();
          const cuts = callbacks.getCuts(tpPageNum) || [];
          const cutVal = cuts[hoveredCutIdx];
          if (cutVal !== undefined) {
            const [px] = vp.convertToViewportPoint(cutVal, 0);
            if (Math.abs(px - cx) < 20) {
              const now = Date.now();
              if (lastTapCutIdx === hoveredCutIdx && now - lastTapTime <= DOUBLE_TAP_MS) {
                lastTapTime = 0;
                lastTapCutIdx = -1;
                removeHoveredCut(e);
                return;
              }
              lastTapTime = now;
              lastTapCutIdx = hoveredCutIdx;
            }
          }
        }
      }
      didJustAddOrMoveCut = false;
      handleDragEnd(e, wrapper);
    };
    const onTouchCancel = () => {
      clearTimeout(touchLongPressTimer);
      touchLongPressTimer = null;
      resetGesture();
    };

    let pageNumForTouch = 0;

    wrapper.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    wrapper.addEventListener('touchstart', onTouchStart, { passive: false });
    wrapper.addEventListener('touchmove', onTouchMove, { passive: false });
    wrapper.addEventListener('touchend', onTouchEnd, { passive: true });
    wrapper.addEventListener('touchcancel', onTouchCancel, { passive: true });

    wrapper.addEventListener('contextmenu', onContextMenu);
    wrapper.addEventListener('dblclick', onDblClick);

    currentCleanups = [
      () => wrapper.removeEventListener('mousedown', onMouseDown),
      () => window.removeEventListener('mousemove', onMouseMove),
      () => window.removeEventListener('mouseup', onMouseUp),
      () => wrapper.removeEventListener('touchstart', onTouchStart),
      () => wrapper.removeEventListener('touchmove', onTouchMove),
      () => wrapper.removeEventListener('touchend', onTouchEnd),
      () => wrapper.removeEventListener('touchcancel', onTouchCancel),
      () => wrapper.removeEventListener('contextmenu', onContextMenu),
      () => wrapper.removeEventListener('dblclick', onDblClick),
    ];
  }

  function destroy() {
    resetGesture();
    for (const cleanup of currentCleanups) cleanup();
    currentCleanups = [];
    if (currentWrapper) {
      boundElements.delete(currentWrapper);
      currentWrapper = null;
    }
    currentCropBox = null;
  }

  return {
    bind,
    destroy,
    getHoveredCutIdx: () => hoveredCutIdx,
    clearHover: () => { hoveredCutIdx = -1; },
  };
}
