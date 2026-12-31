/* Global image & avatar lightbox with FLIP open/close animations, swipe-down dismiss, double-tap & pinch zoom */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  function openImageViewer(src, title = '', sourceEl = null) {
    const cleanSrc = typeof src === 'string' ? src.trim() : '';
    if (!cleanSrc || /^javascript:/i.test(cleanSrc)) return;
    let dialog = document.getElementById('globalImageViewer');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'globalImageViewer';
      dialog.className = 'image-viewer-dialog';
      dialog.setAttribute('aria-label', '檢視圖片');
      const scrim = document.createElement('div');
      scrim.className = 'image-viewer-scrim';
      scrim.setAttribute('aria-hidden', 'true');
      const shell = document.createElement('div');
      shell.className = 'image-viewer-shell';
      const bar = document.createElement('div');
      bar.className = 'image-viewer-bar';
      const caption = document.createElement('p');
      caption.className = 'image-viewer-caption';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'image-viewer-close';
      closeBtn.setAttribute('aria-label', '關閉圖片檢視');
      closeBtn.textContent = '✕';
      bar.append(caption, closeBtn);
      const stage = document.createElement('div');
      stage.className = 'image-viewer-stage';
      const img = document.createElement('img');
      img.className = 'image-viewer-img';
      img.draggable = false;
      stage.append(img);
      const hint = document.createElement('p');
      hint.className = 'image-viewer-hint';
      hint.textContent = '雙擊或兩指縮放，下滑或點擊空白處關閉';
      shell.append(bar, stage, hint);
      dialog.append(scrim, shell);
      document.body.append(dialog);

      const MIN_SCALE = 1;
      const MAX_SCALE = 4;
      const DISMISS_DISTANCE = 92;
      const DISMISS_VELOCITY = 0.45;
      const CLOSE_DURATION_MS = 240;
      let scale = 1;
      let tx = 0;
      let ty = 0;
      let gestureMode = 'none'; // 'none' | 'pinch' | 'pan' | 'mouse-pan' | 'swipe-dismiss' | 'mouse-dismiss'
      let startDist = 0;
      let startMidX = 0;
      let startMidY = 0;
      let startScale = 1;
      let startTx = 0;
      let startTy = 0;
      let panStartX = 0;
      let panStartY = 0;
      let panMoved = false;
      let dismissStartX = 0;
      let dismissStartY = 0;
      let dismissLastY = 0;
      let dismissLastTime = 0;
      let dismissDy = 0;
      let dismissDx = 0;
      let dismissVelocity = 0;
      let suppressCloseClickUntil = 0;
      let isClosing = false;
      let closeTimer = 0;
      let openRaf = 0;
      let lastSourceEl = null;

      const clamp = (val, min, max) => Math.min(max, Math.max(min, val));
      const prefersReducedMotion = () => {
        try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
      };
      const getStageCenter = () => {
        const rect = stage.getBoundingClientRect();
        return { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
      };
      const getSourceTransform = (el) => {
        if (!(el instanceof Element) || !el.isConnected) return null;
        const srcRect = el.getBoundingClientRect();
        if (srcRect.width < 8 || srcRect.height < 8) return null;
        const vw = window.innerWidth || document.documentElement.clientWidth || 0;
        const vh = window.innerHeight || document.documentElement.clientHeight || 0;
        if (srcRect.bottom < 0 || srcRect.top > vh || srcRect.right < 0 || srcRect.left > vw) return null;
        const imgRect = img.getBoundingClientRect();
        const targetW = img.offsetWidth || imgRect.width || Math.min(vw * 0.84, 360);
        const targetH = img.offsetHeight || imgRect.height || Math.min(vh * 0.6, 360);
        if (targetW < 8 || targetH < 8) return null;
        const { cx, cy } = getStageCenter();
        const srcCx = srcRect.left + srcRect.width / 2;
        const srcCy = srcRect.top + srcRect.height / 2;
        const scaleX = srcRect.width / targetW;
        const scaleY = srcRect.height / targetH;
        const s = clamp(Math.max(scaleX, scaleY), 0.08, 0.95);
        return {
          dx: srcCx - cx,
          dy: srcCy - cy,
          scale: s
        };
      };
      const clampTranslation = (nextTx, nextTy, nextScale) => {
        if (nextScale <= 1.001) return { x: 0, y: 0 };
        const baseW = img.offsetWidth || 0;
        const baseH = img.offsetHeight || 0;
        const stageW = stage.clientWidth || 0;
        const stageH = stage.clientHeight || 0;
        const maxX = Math.max(0, (baseW * nextScale - stageW) / 2);
        const maxY = Math.max(0, (baseH * nextScale - stageH) / 2);
        return { x: clamp(nextTx, -maxX, maxX), y: clamp(nextTy, -maxY, maxY) };
      };
      const clearDragVisuals = () => {
        dialog.classList.remove('is-dragging');
        dialog.style.removeProperty('--viewer-backdrop-alpha');
        dialog.style.removeProperty('--viewer-chrome-alpha');
      };
      const applyDismissDrag = (dx, dy) => {
        const clampedDy = dy < 0 ? dy * 0.22 : dy;
        const progress = clamp(Math.max(0, clampedDy) / 280, 0, 1);
        const dragScale = 1 - progress * 0.16;
        const dragOpacity = 1 - progress * 0.25;
        const backdropAlpha = 1 - progress * 0.85;
        const chromeAlpha = 1 - progress * 1.4;
        dialog.classList.add('is-dragging');
        dialog.style.setProperty('--viewer-backdrop-alpha', clamp(backdropAlpha, 0.08, 1).toFixed(3));
        dialog.style.setProperty('--viewer-chrome-alpha', clamp(chromeAlpha, 0, 1).toFixed(3));
        img.classList.add('is-gesturing');
        img.style.transform = `translate3d(${(dx * 0.28).toFixed(2)}px, ${clampedDy.toFixed(2)}px, 0) scale(${dragScale.toFixed(4)})`;
        img.style.opacity = dragOpacity.toFixed(3);
      };
      const applyTransform = (animate = false) => {
        img.classList.toggle('is-gesturing', !animate);
        img.classList.toggle('is-zoomed', scale > 1.02);
        img.dataset.zoomScale = scale.toFixed(2);
        if (scale === 1 && tx === 0 && ty === 0) {
          img.style.transform = '';
          img.style.opacity = '';
        } else {
          img.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
        }
      };
      const resetZoom = (animate = false) => {
        gestureMode = 'none';
        scale = 1;
        tx = 0;
        ty = 0;
        dismissDx = 0;
        dismissDy = 0;
        dismissVelocity = 0;
        clearDragVisuals();
        img.style.opacity = '';
        applyTransform(animate);
      };
      const settleZoom = () => {
        gestureMode = 'none';
        if (scale <= 1.02) {
          scale = 1;
          tx = 0;
          ty = 0;
        } else {
          scale = clamp(scale, MIN_SCALE, MAX_SCALE);
          const clamped = clampTranslation(tx, ty, scale);
          tx = clamped.x;
          ty = clamped.y;
        }
        applyTransform(true);
      };
      const finishClose = () => {
        if (closeTimer) {
          clearTimeout(closeTimer);
          closeTimer = 0;
        }
        isClosing = false;
        dialog.classList.remove('is-closing', 'is-open', 'is-dragging');
        img.classList.remove('is-closing', 'is-gesturing');
        clearDragVisuals();
        img.style.transition = '';
        img.style.transform = '';
        img.style.opacity = '';
        lastSourceEl = null;
        if (dialog.open) dialog.close();
      };
      const closeViewer = (reason = 'default') => {
        if (!dialog.open || isClosing) return;
        if (openRaf) {
          cancelAnimationFrame(openRaf);
          openRaf = 0;
        }
        isClosing = true;
        gestureMode = 'none';
        if (prefersReducedMotion()) {
          finishClose();
          return;
        }
        dialog.classList.remove('is-dragging');
        dialog.classList.add('is-closing');
        dialog.classList.remove('is-open');
        dialog.style.removeProperty('--viewer-backdrop-alpha');
        dialog.style.removeProperty('--viewer-chrome-alpha');
        img.classList.remove('is-gesturing');
        img.classList.add('is-closing');
        if (reason === 'swipe') {
          const flyY = Math.max(260, (window.innerHeight || 640) * 0.55);
          img.style.transform = `translate3d(${(dismissDx * 0.35).toFixed(2)}px, ${flyY.toFixed(2)}px, 0) scale(0.78)`;
          img.style.opacity = '0';
        } else {
          const from = scale <= 1.02 ? getSourceTransform(lastSourceEl) : null;
          if (from) {
            img.style.transform = `translate3d(${from.dx.toFixed(2)}px, ${from.dy.toFixed(2)}px, 0) scale(${from.scale.toFixed(4)})`;
            img.style.opacity = '0.2';
          } else {
            img.style.transform = 'translate3d(0, 12px, 0) scale(0.86)';
            img.style.opacity = '0';
          }
        }
        closeTimer = setTimeout(finishClose, CLOSE_DURATION_MS + 20);
      };
      const runOpenAnimation = (el) => {
        if (closeTimer) {
          clearTimeout(closeTimer);
          closeTimer = 0;
        }
        if (openRaf) {
          cancelAnimationFrame(openRaf);
          openRaf = 0;
        }
        isClosing = false;
        lastSourceEl = el instanceof Element ? el : null;
        dialog.classList.remove('is-closing', 'is-dragging', 'is-open');
        clearDragVisuals();
        img.classList.remove('is-closing');
        if (prefersReducedMotion()) {
          img.classList.remove('is-gesturing');
          img.style.transform = '';
          img.style.opacity = '';
          dialog.classList.add('is-open');
          return;
        }
        const from = getSourceTransform(lastSourceEl);
        img.classList.add('is-gesturing');
        if (from) {
          img.style.transform = `translate3d(${from.dx.toFixed(2)}px, ${from.dy.toFixed(2)}px, 0) scale(${from.scale.toFixed(4)})`;
          img.style.opacity = '0.35';
        } else {
          img.style.transform = 'translate3d(0, 16px, 0) scale(0.88)';
          img.style.opacity = '0';
        }
        void img.offsetWidth;
        openRaf = requestAnimationFrame(() => {
          openRaf = requestAnimationFrame(() => {
            openRaf = 0;
            if (isClosing || !dialog.open) return;
            img.classList.remove('is-gesturing');
            img.style.transform = '';
            img.style.opacity = '';
            dialog.classList.add('is-open');
          });
        });
      };
      const touchDistance = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const touchMidpoint = (t1, t2) => ({ x: (t1.clientX + t2.clientX) / 2, y: (t1.clientY + t2.clientY) / 2 });

      const beginDismissGesture = (x, y, mode) => {
        gestureMode = mode;
        dismissStartX = x;
        dismissStartY = y;
        dismissLastY = y;
        dismissLastTime = performance.now();
        dismissDx = 0;
        dismissDy = 0;
        dismissVelocity = 0;
        panMoved = false;
      };
      const updateDismissGesture = (x, y) => {
        const dx = x - dismissStartX;
        const dy = y - dismissStartY;
        const now = performance.now();
        const dt = Math.max(1, now - dismissLastTime);
        dismissVelocity = (y - dismissLastY) / dt;
        dismissLastY = y;
        dismissLastTime = now;
        dismissDx = dx;
        dismissDy = dy;
        if (!panMoved && Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
        panMoved = true;
        suppressCloseClickUntil = Date.now() + 400;
        applyDismissDrag(dx, dy);
      };
      const endDismissGesture = () => {
        const moved = panMoved;
        const shouldClose = dismissDy > DISMISS_DISTANCE || (dismissDy > 40 && dismissVelocity > DISMISS_VELOCITY);
        gestureMode = 'none';
        if (moved) suppressCloseClickUntil = Date.now() + 400;
        if (shouldClose) {
          closeViewer('swipe');
        } else {
          clearDragVisuals();
          dismissDx = 0;
          dismissDy = 0;
          dismissVelocity = 0;
          img.classList.remove('is-gesturing');
          img.style.transform = '';
          img.style.opacity = '';
        }
      };

      stage.addEventListener('touchstart', (e) => {
        if (isClosing) return;
        if (e.touches.length === 2) {
          e.preventDefault();
          if (gestureMode === 'swipe-dismiss') {
            clearDragVisuals();
            img.style.opacity = '';
          }
          const [t1, t2] = [e.touches[0], e.touches[1]];
          const mid = touchMidpoint(t1, t2);
          const { cx, cy } = getStageCenter();
          gestureMode = 'pinch';
          startDist = Math.max(10, touchDistance(t1, t2));
          startMidX = mid.x - cx;
          startMidY = mid.y - cy;
          startScale = scale;
          startTx = tx;
          startTy = ty;
          suppressCloseClickUntil = Date.now() + 400;
          img.classList.add('is-gesturing');
        } else if (e.touches.length === 1 && scale > 1.02) {
          e.preventDefault();
          gestureMode = 'pan';
          panStartX = e.touches[0].clientX;
          panStartY = e.touches[0].clientY;
          startTx = tx;
          startTy = ty;
          panMoved = false;
          img.classList.add('is-gesturing');
        } else if (e.touches.length === 1) {
          beginDismissGesture(e.touches[0].clientX, e.touches[0].clientY, 'swipe-dismiss');
        }
      }, { passive: false });

      stage.addEventListener('touchmove', (e) => {
        if (isClosing) return;
        if (gestureMode === 'pinch' && e.touches.length === 2) {
          e.preventDefault();
          const [t1, t2] = [e.touches[0], e.touches[1]];
          const dist = Math.max(10, touchDistance(t1, t2));
          const mid = touchMidpoint(t1, t2);
          const { cx, cy } = getStageCenter();
          const curMidX = mid.x - cx;
          const curMidY = mid.y - cy;
          const nextScale = clamp(startScale * (dist / startDist), 0.85, MAX_SCALE + 0.5);
          const ratio = nextScale / startScale;
          scale = nextScale;
          tx = curMidX - (startMidX - startTx) * ratio;
          ty = curMidY - (startMidY - startTy) * ratio;
          if (scale > 1.001) {
            const clamped = clampTranslation(tx, ty, Math.min(scale, MAX_SCALE));
            tx = clamped.x;
            ty = clamped.y;
          }
          suppressCloseClickUntil = Date.now() + 400;
          applyTransform(false);
        } else if (gestureMode === 'pan' && e.touches.length === 1 && scale > 1.02) {
          e.preventDefault();
          const dx = e.touches[0].clientX - panStartX;
          const dy = e.touches[0].clientY - panStartY;
          if (Math.hypot(dx, dy) > 6) {
            panMoved = true;
            suppressCloseClickUntil = Date.now() + 400;
          }
          const clamped = clampTranslation(startTx + dx, startTy + dy, scale);
          tx = clamped.x;
          ty = clamped.y;
          applyTransform(false);
        } else if (gestureMode === 'swipe-dismiss' && e.touches.length === 1) {
          e.preventDefault();
          updateDismissGesture(e.touches[0].clientX, e.touches[0].clientY);
        }
      }, { passive: false });

      let lastTapTime = 0;
      let lastTapX = 0;
      let lastTapY = 0;
      const toggleZoomAtPoint = (clientX, clientY) => {
        if (isClosing) return;
        if (scale > 1.02) {
          resetZoom(true);
          return;
        }
        const targetScale = 2.5;
        const { cx, cy } = getStageCenter();
        const cursorX = clientX - cx;
        const cursorY = clientY - cy;
        scale = targetScale;
        const clamped = clampTranslation(cursorX - cursorX * targetScale, cursorY - cursorY * targetScale, targetScale);
        tx = clamped.x;
        ty = clamped.y;
        applyTransform(true);
      };
      const onTouchEnd = (e) => {
        if (gestureMode === 'pinch') {
          suppressCloseClickUntil = Date.now() + 400;
          if (e.touches.length === 1 && scale > 1.02) {
            scale = clamp(scale, MIN_SCALE, MAX_SCALE);
            const clamped = clampTranslation(tx, ty, scale);
            tx = clamped.x;
            ty = clamped.y;
            gestureMode = 'pan';
            panStartX = e.touches[0].clientX;
            panStartY = e.touches[0].clientY;
            startTx = tx;
            startTy = ty;
            panMoved = true;
            applyTransform(false);
          } else if (e.touches.length === 0) {
            settleZoom();
          }
        } else if (gestureMode === 'pan' && e.touches.length === 0) {
          if (panMoved) {
            suppressCloseClickUntil = Date.now() + 400;
            lastTapTime = 0;
          } else if (e.changedTouches.length === 1) {
            const touch = e.changedTouches[0];
            const now = Date.now();
            if (now - lastTapTime < 280 && Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY) < 28) {
              lastTapTime = 0;
              suppressCloseClickUntil = now + 350;
              toggleZoomAtPoint(touch.clientX, touch.clientY);
              return;
            }
            lastTapTime = now;
            lastTapX = touch.clientX;
            lastTapY = touch.clientY;
          }
          settleZoom();
        } else if (gestureMode === 'swipe-dismiss' && e.touches.length === 0) {
          if (!panMoved && e.changedTouches.length === 1 && (e.target === img || img.contains(e.target))) {
            const touch = e.changedTouches[0];
            const now = Date.now();
            if (now - lastTapTime < 280 && Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY) < 28) {
              lastTapTime = 0;
              gestureMode = 'none';
              suppressCloseClickUntil = now + 350;
              toggleZoomAtPoint(touch.clientX, touch.clientY);
              return;
            }
            lastTapTime = now;
            lastTapX = touch.clientX;
            lastTapY = touch.clientY;
          } else if (panMoved) {
            lastTapTime = 0;
          }
          endDismissGesture();
        }
      };
      const onTouchCancel = () => {
        if (gestureMode === 'swipe-dismiss') {
          gestureMode = 'none';
          dismissDx = 0;
          dismissDy = 0;
          dialog.classList.remove('is-dragging');
          clearDragVisuals();
          img.classList.remove('is-gesturing');
          img.style.transition = '';
          img.style.transform = '';
          img.style.opacity = '';
          return;
        }
        if (gestureMode !== 'none') {
          gestureMode = 'none';
          settleZoom();
        }
      };
      stage.addEventListener('touchend', onTouchEnd, { passive: true });
      stage.addEventListener('touchcancel', onTouchCancel, { passive: true });

      stage.addEventListener('wheel', (e) => {
        if (isClosing) return;
        e.preventDefault();
        const factor = Math.exp(-e.deltaY * 0.0025);
        const nextScale = clamp(scale * factor, MIN_SCALE, MAX_SCALE);
        if (nextScale <= 1.02) {
          resetZoom(true);
          return;
        }
        const { cx, cy } = getStageCenter();
        const cursorX = e.clientX - cx;
        const cursorY = e.clientY - cy;
        const ratio = nextScale / scale;
        const nextTx = cursorX - (cursorX - tx) * ratio;
        const nextTy = cursorY - (cursorY - ty) * ratio;
        scale = nextScale;
        const clamped = clampTranslation(nextTx, nextTy, scale);
        tx = clamped.x;
        ty = clamped.y;
        applyTransform(false);
      }, { passive: false });

      stage.addEventListener('mousedown', (e) => {
        if (isClosing || e.button !== 0) return;
        if (scale > 1.02) {
          e.preventDefault();
          gestureMode = 'mouse-pan';
          panStartX = e.clientX;
          panStartY = e.clientY;
          startTx = tx;
          startTy = ty;
          panMoved = false;
          img.classList.add('is-gesturing');
        } else {
          beginDismissGesture(e.clientX, e.clientY, 'mouse-dismiss');
        }
      });
      window.addEventListener('mousemove', (e) => {
        if (gestureMode === 'mouse-pan') {
          const dx = e.clientX - panStartX;
          const dy = e.clientY - panStartY;
          if (Math.hypot(dx, dy) > 6) {
            panMoved = true;
            suppressCloseClickUntil = Date.now() + 300;
          }
          const clamped = clampTranslation(startTx + dx, startTy + dy, scale);
          tx = clamped.x;
          ty = clamped.y;
          applyTransform(false);
        } else if (gestureMode === 'mouse-dismiss') {
          updateDismissGesture(e.clientX, e.clientY);
        }
      });
      window.addEventListener('mouseup', () => {
        if (gestureMode === 'mouse-pan') {
          if (panMoved) suppressCloseClickUntil = Date.now() + 300;
          settleZoom();
        } else if (gestureMode === 'mouse-dismiss') {
          endDismissGesture();
        }
      });

      dialog._resetViewerZoom = resetZoom;
      dialog._playOpenAnimation = runOpenAnimation;
      dialog._closeViewer = closeViewer;
      closeBtn.addEventListener('click', () => closeViewer('button'));
      img.addEventListener('click', (e) => {
        e.stopPropagation();
      });
      img.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleZoomAtPoint(e.clientX, e.clientY);
      });
      dialog.addEventListener('click', (e) => {
        if (Date.now() < suppressCloseClickUntil) return;
        if (e.target === dialog || e.target === shell || e.target === stage || e.target === bar || e.target === hint) {
          closeViewer('backdrop');
        }
      });
      dialog.addEventListener('cancel', (e) => {
        e.preventDefault();
        closeViewer('cancel');
      });
      dialog.addEventListener('close', () => {
        if (closeTimer) {
          clearTimeout(closeTimer);
          closeTimer = 0;
        }
        if (openRaf) {
          cancelAnimationFrame(openRaf);
          openRaf = 0;
        }
        isClosing = false;
        dialog.classList.remove('is-closing', 'is-open', 'is-dragging');
        img.classList.remove('is-closing', 'is-gesturing');
        img.style.transition = '';
        lastSourceEl = null;
        resetZoom(false);
      });
    }
    const img = dialog.querySelector('.image-viewer-img');
    const caption = dialog.querySelector('.image-viewer-caption');
    if (typeof dialog._resetViewerZoom === 'function') dialog._resetViewerZoom(false);
    img.src = cleanSrc;
    img.alt = title || '圖片檢視';
    caption.textContent = title || '';
    const wasOpen = dialog.open;
    if (!wasOpen) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    if (typeof dialog._playOpenAnimation === 'function') dialog._playOpenAnimation(sourceEl);
  }
  window.openImageViewer = openImageViewer;
  function resolveViewableImageTarget(target) {
    if (!(target instanceof Element)) return null;
    if (target.closest('#globalImageViewer, #posterImagePreviewOverlay, #sharedEditorProfileSettings, .shared-member-avatar')) return null;
    const avatarBox = target.closest('#avatarPreviewBox');
    if (avatarBox) {
      const previewImg = avatarBox.querySelector('#previewImageEl');
      const previewSrc = previewImg ? (previewImg.currentSrc || previewImg.getAttribute('src') || '') : '';
      if (previewImg && previewSrc && previewImg.style.display !== 'none' && getComputedStyle(previewImg).display !== 'none') {
        const itemTitle = $('itemNameInput')?.value?.trim() || '物品相片';
        return { src: previewSrc, title: itemTitle, el: previewImg };
      }
      return null;
    }
    let img = target.tagName === 'IMG' ? target : null;
    let container = null;
    if (img) {
      if (img.matches('#nlpConfirmImagePreview, #aiScanPreviewImg')) {
        container = img;
      } else {
        container = img.closest('.card-icon-box, #sheetEmoji, .shared-photo-preview, .shared-editor-avatar, .trips-avatar-circle, .trips-cover-circle, .trips-cover-swatch[data-cover-val="custom"]');
        if (!container) return null;
      }
    } else {
      container = target.closest('.card-icon-box, #sheetEmoji, .shared-photo-preview, .shared-editor-avatar, .trips-avatar-circle, .trips-cover-circle, .trips-cover-swatch[data-cover-val="custom"]');
      if (!container) return null;
      img = container.querySelector(':scope > img');
    }
    if (!img) return null;
    const src = img.currentSrc || img.getAttribute('src') || '';
    if (!src || img.style.display === 'none' || getComputedStyle(img).display === 'none') return null;
    let title = (img.getAttribute('alt') || '').trim();
    if (!title || title === '縮圖預覽' || title === '物品相片縮圖' || title === '拍攝影像預覽') {
      const containerTitle = (container.getAttribute('title') || container.getAttribute('aria-label') || '').replace(/^編輯人：/, '').trim();
      title = containerTitle
        || container.closest('.ios-item-card')?.querySelector('.card-item-title')?.textContent?.trim()
        || (container.closest('#actionSheet') ? $('sheetTitle')?.textContent?.trim() : '')
        || container.closest('.trips-list-card')?.querySelector('.trips-list-card-title')?.textContent?.trim()
        || (container.closest('#tripsDetailView') ? $('tripsActiveTitle')?.textContent?.trim() : '')
        || '';
    }
    return { src, title, el: img };
  }
  document.addEventListener('pointerdown', (event) => {
    if ($('globalImageViewer')?.open) return;
    if (event.target instanceof Element && event.target.closest('#avatarPreviewBox') && resolveViewableImageTarget(event.target)) {
      event.preventDefault();
    }
  }, true);
  document.addEventListener('click', (event) => {
    if ($('viewsSliderViewport')?.classList.contains('is-swiping')) return;
    if ($('globalImageViewer')?.open) return;
    const found = resolveViewableImageTarget(event.target);
    if (!found) return;
    event.preventDefault();
    event.stopPropagation();
    if (document.activeElement?.id === 'itemIconText') document.activeElement.blur();
    openImageViewer(found.src, found.title, found.el);
  }, true);
})();
