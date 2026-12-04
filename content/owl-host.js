/**
 * NightOwl Content Host — Shadow DOM mount, Drag-to-Move, Drag-to-Resize,
 * Cross-tab chrome.storage.onChanged sync, Visibility-aware animation loop, and Adapter Lifecycle.
 */
(function (root) {
  'use strict';

  const ROOT_ID = 'nightowl-ext-root';

  // Idempotent mount guard + skip restricted Chrome/WebStore origins
  if (document.getElementById(ROOT_ID)) return;
  const proto = location.protocol;
  if (proto !== 'http:' && proto !== 'https:') return;
  const hostLower = location.hostname.toLowerCase();
  if (hostLower === 'chromewebstore.google.com' || hostLower === 'chrome.google.com') return;

  const shared = root.NightOwlShared || {};
  const flightApi = root.NightOwlFlight;
  const rendererApi = root.NightOwlRenderer;
  if (!rendererApi) return;

  // Create Shadow DOM host
  const hostEl = document.createElement('div');
  hostEl.id = ROOT_ID;
  hostEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
  const shadow = hostEl.attachShadow({ mode: 'open' });
  (document.documentElement || document.body).appendChild(hostEl);

  let state = null;
  let activeAdapter = null;
  let lastSeenEventId = null;
  let owlX = 0;
  let owlY = 0;
  let posInitialized = false;
  let blinkTimerId = null;
  let tickTimerId = null;
  let heartbeatTimerId = null;
  let destroyed = false;

  async function sendMsg(payload) {
    try {
      return await chrome.runtime.sendMessage(payload);
    } catch (_err) {
      return null;
    }
  }

  async function updateSettings(patch) {
    await sendMsg({ type: 'UPDATE_SETTINGS', patch });
  }

  async function triggerAction(action, payload = {}) {
    return sendMsg({ type: 'TRIGGER_ACTION', action, payload });
  }

  const renderer = rendererApi.createOwlRenderer(shadow, {
    onRefresh: async () => {
      if (activeAdapter && activeAdapter.refresh) {
        await activeAdapter.refresh();
      } else {
        await triggerAction('request_refresh');
      }
    },
    onAction: (action, payload) => {
      void triggerAction(action, payload);
    },
    onResizeCommit: (newSize) => {
      clampAndApplyPos(owlX, owlY);
      void updateSettings({ owlSize: newSize });
      scheduleEdgeTuck();
    },
    onToggleEdgeAutoHide: (enabled) => {
      void updateSettings({ edgeAutoHide: enabled });
    },
    onToggleSound: (nextEnabled) => {
      void updateSettings({ soundEnabled: nextEnabled });
    },
    onHideHost: (hostname) => {
      const prev = (state && state.settings && Array.isArray(state.settings.hiddenHosts))
        ? state.settings.hiddenHosts.slice()
        : [];
      const h = String(hostname || '').toLowerCase();
      if (h && !prev.includes(h)) prev.push(h);
      void updateSettings({ hiddenHosts: prev });
    },
    onDisableOwl: () => {
      void updateSettings({ enabled: false });
    },
    onStartScreensaver: async (wantFullscreen) => {
      const res = await triggerAction('start_screensaver');
      if (res && res.mode === 'multi_window') {
        return;
      }
      renderer.openScreensaver(Boolean(wantFullscreen));
    },
    onOpenOptions: async () => {
      const res = await triggerAction('open_options');
      if (!res || !res.ok) {
        const i18nApi = root.NightOwlI18n || (shared && shared.i18n);
        const lang = (state && state.settings && state.settings.language) || 'zh-TW';
        const msg = i18nApi && i18nApi.t
          ? i18nApi.t(lang, 'owlToastOpenOptions')
          : '請點工具列夜梟圖示 → 齒輪開啟完整設定';
        renderer.showToast(msg);
      }
    },
  });

  // ---- Viewport Positioning & Clamping ----

  function getOwlBounds() {
    const S = renderer.getCurrentSize();
    const w = Math.max(S + 32, renderer.owlWrap.offsetWidth || S + 32);
    const h = Math.max(S + 26, renderer.owlWrap.offsetHeight || S + 26);
    return { w, h };
  }

  function clampAndApplyPos(x, y) {
    const { w, h } = getOwlBounds();
    const maxX = Math.max(8, window.innerWidth - w - 8);
    const maxY = Math.max(8, window.innerHeight - h - 8);
    owlX = Math.max(8, Math.min(Math.round(x), maxX));
    owlY = Math.max(8, Math.min(Math.round(y), maxY));
    renderer.owlWrap.style.left = `${owlX}px`;
    renderer.owlWrap.style.top = `${owlY}px`;
  }

  function applySavedPos(owlPos) {
    const { w, h } = getOwlBounds();
    if (owlPos && typeof owlPos === 'object') {
      if (typeof owlPos.xRatio === 'number' && typeof owlPos.yRatio === 'number') {
        const availW = Math.max(1, window.innerWidth - w - 16);
        const availH = Math.max(1, window.innerHeight - h - 16);
        clampAndApplyPos(8 + owlPos.xRatio * availW, 8 + owlPos.yRatio * availH);
        posInitialized = true;
        return;
      }
      if (typeof owlPos.rightOffset === 'number' && typeof owlPos.bottomOffset === 'number') {
        clampAndApplyPos(window.innerWidth - w - owlPos.rightOffset, window.innerHeight - h - owlPos.bottomOffset);
        posInitialized = true;
        return;
      }
      if (typeof owlPos.x === 'number' && typeof owlPos.y === 'number') {
        clampAndApplyPos(owlPos.x, owlPos.y);
        posInitialized = true;
        return;
      }
    }
    // Default bottom-right corner matching original owl_ui.py
    clampAndApplyPos(window.innerWidth - w - 36, window.innerHeight - h - 96);
    posInitialized = true;
  }

  function buildPosSnapshot() {
    const { w, h } = getOwlBounds();
    const availW = Math.max(1, window.innerWidth - w - 16);
    const availH = Math.max(1, window.innerHeight - h - 16);
    return {
      xRatio: Number(Math.max(0, Math.min(1, (owlX - 8) / availW)).toFixed(4)),
      yRatio: Number(Math.max(0, Math.min(1, (owlY - 8) / availH)).toFixed(4)),
      rightOffset: Math.max(0, Math.round(window.innerWidth - w - owlX)),
      bottomOffset: Math.max(0, Math.round(window.innerHeight - h - owlY)),
    };
  }

  // ---- Edge Auto-Hide (靠邊自動半透明收合) ----

  const EDGE_SNAP_THRESHOLD = 48;
  const EDGE_TUCK_DELAY_MS = 2500;
  let isPointerOnOwl = false;
  let edgeTuckTimerId = null;

  function untuckFromEdge() {
    if (edgeTuckTimerId) {
      clearTimeout(edgeTuckTimerId);
      edgeTuckTimerId = null;
    }
    renderer.owlWrap.classList.remove('edge-tucked-left', 'edge-tucked-right');
  }

  function getNearestEdgeSide() {
    const { w } = getOwlBounds();
    const distLeft = owlX;
    const distRight = window.innerWidth - (owlX + w);
    if (distRight <= EDGE_SNAP_THRESHOLD && distRight <= distLeft) return 'right';
    if (distLeft <= EDGE_SNAP_THRESHOLD) return 'left';
    return null;
  }

  function applyEdgeTuckNow() {
    const st = (state && state.settings) || {};
    if (st.edgeAutoHide === false || isPointerOnOwl || moveDrag || resizeDrag || document.hidden) {
      untuckFromEdge();
      return;
    }
    if (renderer.isSceneBusy && renderer.isSceneBusy()) {
      untuckFromEdge();
      return;
    }
    const side = getNearestEdgeSide();
    if (side === 'right') {
      renderer.owlWrap.classList.remove('edge-tucked-left');
      renderer.owlWrap.classList.add('edge-tucked-right');
    } else if (side === 'left') {
      renderer.owlWrap.classList.remove('edge-tucked-right');
      renderer.owlWrap.classList.add('edge-tucked-left');
    } else {
      untuckFromEdge();
    }
  }

  function scheduleEdgeTuck(delayMs = EDGE_TUCK_DELAY_MS) {
    if (edgeTuckTimerId) {
      clearTimeout(edgeTuckTimerId);
      edgeTuckTimerId = null;
    }
    const st = (state && state.settings) || {};
    if (st.edgeAutoHide === false || isPointerOnOwl || moveDrag || resizeDrag || document.hidden) {
      untuckFromEdge();
      return;
    }
    if (!getNearestEdgeSide()) {
      untuckFromEdge();
      return;
    }
    edgeTuckTimerId = setTimeout(() => {
      edgeTuckTimerId = null;
      applyEdgeTuckNow();
    }, delayMs);
  }

  // ---- Drag-to-Move & Click / Context Menu ----

  let moveDrag = null;
  let moveRafPending = false;
  let pendingMovePos = null;

  renderer.owlWrap.addEventListener('pointerdown', (e) => {
    untuckFromEdge();
    if (e.button === 2) {
      e.preventDefault();
      renderer.showMenu(e.clientX, e.clientY);
      return;
    }
    if (e.button !== 0) return;
    // Ignore if press started on resize handle or quick exterior buttons
    if (e.target === renderer.resizeHandle || renderer.resizeHandle.contains(e.target)) return;
    if (renderer.ssQuickBtn && (e.target === renderer.ssQuickBtn || renderer.ssQuickBtn.contains(e.target))) return;
    if (renderer.muteQuickBtn && (e.target === renderer.muteQuickBtn || renderer.muteQuickBtn.contains(e.target))) return;

    moveDrag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: owlX,
      originY: owlY,
      moved: false,
    };
    try {
      renderer.owlWrap.setPointerCapture(e.pointerId);
    } catch (_err) {
      // Ignore
    }
  });

  renderer.owlWrap.addEventListener('pointermove', (e) => {
    if (!moveDrag || e.pointerId !== moveDrag.pointerId) return;
    const dx = e.clientX - moveDrag.startX;
    const dy = e.clientY - moveDrag.startY;
    if (!moveDrag.moved && Math.abs(dx) + Math.abs(dy) > 4) {
      moveDrag.moved = true;
      renderer.owlWrap.classList.add('dragging');
      renderer.hideInfoBubble();
      renderer.hideMenu();
    }
    if (moveDrag.moved) {
      pendingMovePos = [moveDrag.originX + dx, moveDrag.originY + dy];
      if (!moveRafPending) {
        moveRafPending = true;
        requestAnimationFrame(() => {
          moveRafPending = false;
          if (pendingMovePos) {
            clampAndApplyPos(pendingMovePos[0], pendingMovePos[1]);
            pendingMovePos = null;
          }
        });
      }
    }
  });

  function finishMoveDrag(e) {
    if (!moveDrag || e.pointerId !== moveDrag.pointerId) return;
    const wasMoved = moveDrag.moved;
    const cx = e.clientX;
    const cy = e.clientY;
    try {
      renderer.owlWrap.releasePointerCapture(e.pointerId);
    } catch (_err) {
      // Ignore
    }
    renderer.owlWrap.classList.remove('dragging');
    moveDrag = null;

    if (wasMoved) {
      void updateSettings({ owlPos: buildPosSnapshot() });
      scheduleEdgeTuck();
    } else {
      renderer.showMenu(cx, cy);
    }
  }

  renderer.owlWrap.addEventListener('pointerup', finishMoveDrag);
  renderer.owlWrap.addEventListener('pointercancel', finishMoveDrag);

  renderer.owlWrap.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    renderer.showMenu(e.clientX, e.clientY);
  });

  renderer.owlWrap.addEventListener('mouseenter', () => {
    isPointerOnOwl = true;
    untuckFromEdge();
    if (!moveDrag && !resizeDrag) renderer.showInfoBubble();
  });
  renderer.owlWrap.addEventListener('mouseleave', () => {
    isPointerOnOwl = false;
    renderer.scheduleHideInfoBubble();
    scheduleEdgeTuck();
  });

  // ---- Corner Drag-to-Resize (72..260px live proportional scaling) ----

  let resizeDrag = null;
  let resizeRafPending = false;
  let pendingResizeSize = null;

  renderer.resizeHandle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    untuckFromEdge();
    e.stopPropagation();
    e.preventDefault();
    renderer.hideInfoBubble();
    renderer.hideMenu();

    resizeDrag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startSize: renderer.getCurrentSize(),
    };
    renderer.owlWrap.classList.add('resizing');
    try {
      renderer.resizeHandle.setPointerCapture(e.pointerId);
    } catch (_err) {
      // Ignore
    }
  });

  renderer.resizeHandle.addEventListener('pointermove', (e) => {
    if (!resizeDrag || e.pointerId !== resizeDrag.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - resizeDrag.startX;
    const dy = e.clientY - resizeDrag.startY;
    const delta = (dx + dy) * 0.7;
    const minSz = (shared.OWL_SIZE && shared.OWL_SIZE.MIN) || 72;
    const maxSz = (shared.OWL_SIZE && shared.OWL_SIZE.MAX) || 260;
    const nextSize = Math.max(minSz, Math.min(maxSz, Math.round((resizeDrag.startSize + delta) / 2) * 2));
    pendingResizeSize = nextSize;

    if (!resizeRafPending) {
      resizeRafPending = true;
      requestAnimationFrame(() => {
        resizeRafPending = false;
        if (pendingResizeSize !== null) {
          renderer.applySize(pendingResizeSize);
          clampAndApplyPos(owlX, owlY);
          pendingResizeSize = null;
        }
      });
    }
  });

  function finishResizeDrag(e) {
    if (!resizeDrag || e.pointerId !== resizeDrag.pointerId) return;
    e.stopPropagation();
    try {
      renderer.resizeHandle.releasePointerCapture(e.pointerId);
    } catch (_err) {
      // Ignore
    }
    renderer.owlWrap.classList.remove('resizing');
    resizeDrag = null;
    if (pendingResizeSize !== null) {
      renderer.applySize(pendingResizeSize);
      pendingResizeSize = null;
    }
    const finalSize = renderer.getCurrentSize();
    clampAndApplyPos(owlX, owlY);
    void updateSettings({ owlSize: finalSize, owlPos: buildPosSnapshot() });
    scheduleEdgeTuck();
  }

  renderer.resizeHandle.addEventListener('pointerup', finishResizeDrag);
  renderer.resizeHandle.addEventListener('pointercancel', finishResizeDrag);

  // Close menu/modal on outside click
  document.addEventListener('mousedown', (e) => {
    const path = e.composedPath ? e.composedPath() : [];
    if (!path.includes(renderer.menuEl) && !path.includes(renderer.owlWrap)) {
      renderer.hideMenu();
      scheduleEdgeTuck();
    }
    if (!path.includes(renderer.timerModal) && !path.includes(renderer.menuEl)) {
      renderer.hideTimerModal();
      scheduleEdgeTuck();
    }
  }, true);

  // Keep anchored/clamped and refresh edge-tuck state on window resize
  window.addEventListener('resize', () => {
    if (posInitialized && state && state.settings) {
      applySavedPos(state.settings.owlPos);
      scheduleEdgeTuck();
    }
  });

  // ---- Visibility & State Sync ----

  function shouldShowOnThisPage(st) {
    if (!st || st.enabled === false) return false;
    const isAiSite = Boolean(shared.detectPlatformFromHost && shared.detectPlatformFromHost(hostLower));
    const isLocalDemo = (hostLower === '127.0.0.1' || hostLower === 'localhost') && location.pathname.startsWith('/demo/');
    if (!isAiSite && !isLocalDemo && st.allSitesEnabled === false) return false;
    const hidden = Array.isArray(st.hiddenHosts) ? st.hiddenHosts : [];
    return !hidden.includes(hostLower);
  }

  function applyState(nextState, { isInitial = false } = {}) {
    if (!nextState) return;
    state = nextState;
    const st = state.settings || {};
    const rt = state.runtime || {};

    const visible = shouldShowOnThisPage(st);
    hostEl.style.display = visible ? '' : 'none';
    if (!visible) {
      if (renderer.cancelEventScene) {
        renderer.cancelEventScene();
      } else {
        renderer.stopFlight();
        renderer.clearActiveCard();
      }
      return;
    }

    renderer.updateView(state);
    if (isInitial || !posInitialized || (!moveDrag && !resizeDrag)) {
      applySavedPos(st.owlPos);
    }

    if (st.edgeAutoHide === false) {
      untuckFromEdge();
    } else if (!isPointerOnOwl && !moveDrag && !resizeDrag) {
      scheduleEdgeTuck();
    }

    // Trigger activeEvent scene once per unique event id (only on visible tab)
    const ev = rt.activeEvent;
    if (ev && ev.id && ev.id !== lastSeenEventId) {
      lastSeenEventId = ev.id;
      if (!document.hidden) {
        untuckFromEdge();
        renderer.runEventScene(ev, state);
      }
    } else if (!ev) {
      if (lastSeenEventId !== null) {
        lastSeenEventId = null;
        if (renderer.cancelEventScene) {
          renderer.cancelEventScene();
        } else {
          renderer.clearActiveCard();
        }
      } else {
        renderer.clearActiveCard();
      }
      scheduleEdgeTuck();
    }
  }

  // Zero-polling cross-tab sync via chrome.storage.onChanged
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || destroyed) return;
    if (!changes.settings && !changes.usage && !changes.runtime) return;
    const merged = {
      settings: changes.settings ? changes.settings.newValue : (state && state.settings),
      usage: changes.usage ? changes.usage.newValue : (state && state.usage),
      runtime: changes.runtime ? changes.runtime.newValue : (state && state.runtime),
    };
    if (merged.settings && merged.usage && merged.runtime) {
      applyState(merged);
    } else {
      void refreshFullState();
    }
  });

  // Listen to messages from Service Worker / Popup
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'REQUEST_REFRESH') {
      (async () => {
        if (activeAdapter && activeAdapter.refresh) {
          const snap = await activeAdapter.refresh();
          sendResponse({ ok: true, snapshot: snap });
        } else {
          sendResponse({ ok: false });
        }
      })();
      return true;
    }
    if (msg.type === 'TRIGGER_FLIGHT_LOCAL') {
      if (!document.hidden && hostEl.style.display !== 'none') {
        renderer.runDemoFlight();
      }
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'START_SCREENSAVER') {
      if (!document.hidden && renderer.openScreensaver) {
        renderer.openScreensaver(false);
      }
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  // Pause blink/clock ticks when tab is hidden
  function startTimers() {
    if (!blinkTimerId) {
      blinkTimerId = setInterval(() => {
        if (!document.hidden && hostEl.style.display !== 'none') {
          renderer.renderCurrentPose(performance.now());
        }
      }, 120);
    }
    if (!tickTimerId) {
      tickTimerId = setInterval(() => {
        if (!document.hidden && state && hostEl.style.display !== 'none') {
          renderer.updateView(state);
        }
      }, 1000);
    }
    if (!heartbeatTimerId) {
      heartbeatTimerId = setInterval(() => {
        if (!document.hidden && document.visibilityState === 'visible') {
          const detected = shared.detectPlatformFromHost
            ? shared.detectPlatformFromHost(location.hostname)
            : null;
          void sendMsg({ type: 'PING_ACTIVITY', platform: detected, deltaSec: 30 });
        }
      }, 30000);
    }
  }

  function stopTimers() {
    if (blinkTimerId) {
      clearInterval(blinkTimerId);
      blinkTimerId = null;
    }
    if (tickTimerId) {
      clearInterval(tickTimerId);
      tickTimerId = null;
    }
    if (heartbeatTimerId) {
      clearInterval(heartbeatTimerId);
      heartbeatTimerId = null;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopTimers();
    } else {
      startTimers();
      if (state) renderer.updateView(state);
    }
  });

  async function refreshFullState(isInitial = false) {
    const res = await sendMsg({ type: 'GET_STATE' });
    if (res && (res.settings || res.state)) {
      const normalized = res.settings
        ? { settings: res.settings, usage: res.usage || {}, runtime: res.runtime || {} }
        : res.state;
      applyState(normalized, { isInitial });
      return normalized;
    }
    // Fallback direct read if SW was waking up
    try {
      const raw = await chrome.storage.local.get(['settings', 'usage', 'runtime']);
      if (raw && raw.settings) {
        const normalized = { settings: raw.settings, usage: raw.usage || {}, runtime: raw.runtime || {} };
        applyState(normalized, { isInitial });
        return normalized;
      }
    } catch (_err) {
      // Ignore
    }
    return null;
  }

  async function boot() {
    const initial = await refreshFullState(true);
    if (!document.hidden) startTimers();

    // Activate matching AI platform adapter (if any)
    const adapters = root.NightOwlAdapters || {};
    for (const key of Object.keys(adapters)) {
      const factory = adapters[key];
      if (typeof factory !== 'function') continue;
      const inst = factory();
      if (inst && inst.matches && inst.matches(location.hostname)) {
        activeAdapter = inst;
        const cached = initial && initial.usage ? initial.usage[inst.platform] : null;
        void inst.init(cached);
        break;
      }
    }

    if (!activeAdapter) {
      void sendMsg({ type: 'PING_ACTIVITY', platform: null });
    }
  }

  void boot();
})(typeof globalThis !== 'undefined' ? globalThis : self);
