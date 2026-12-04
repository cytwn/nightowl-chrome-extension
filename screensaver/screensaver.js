/**
 * NightOwl Standalone Multi-Monitor Fullscreen Screensaver Page.
 * Each connected display receives its own fullscreen window; closing or pressing Esc
 * on ANY monitor notifies the background service worker to dismiss ALL screensaver windows together.
 */
(function () {
  'use strict';

  const stage = document.getElementById('screensaver-stage');
  const api = globalThis.NightOwlScreensaver;
  const Shared = globalThis.NightOwlShared || {};
  if (!stage || !api || !api.createScreensaverController) return;

  const params = new URLSearchParams(location.search);
  const sceneIdx = Math.max(0, Number.parseInt(params.get('scene') || '0', 10) || 0);
  const displayNum = Math.max(1, Number.parseInt(params.get('display') || '1', 10) || 1);
  const totalDisplays = Math.max(1, Number.parseInt(params.get('total') || '1', 10) || 1);

  let closing = false;
  async function closeAllDisplays() {
    if (closing) return;
    closing = true;
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        await chrome.runtime.sendMessage({
          type: (Shared.MESSAGE_TYPES && Shared.MESSAGE_TYPES.TRIGGER_ACTION) || 'TRIGGER_ACTION',
          action: (Shared.ACTIONS && Shared.ACTIONS.CLOSE_SCREENSAVER) || 'close_screensaver',
        });
      }
    } catch (_err) {
      // Fall back to direct window close
    }
    try {
      window.close();
    } catch (_err) {
      // Ignore
    }
  }

  const displayBadge = totalDisplays > 1
    ? `螢幕 ${displayNum} / ${totalDisplays} · 多螢幕同步守護中（按 Esc 全部解除）`
    : '';

  const ctrl = api.createScreensaverController(stage, {
    onClose: () => {
      void closeAllDisplays();
    },
  });

  ctrl.open(false, sceneIdx, {
    displayBadge,
    isStandaloneWindow: true,
  });
})();
