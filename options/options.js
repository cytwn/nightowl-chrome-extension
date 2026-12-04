(function () {
  'use strict';

  const Shared = globalThis.NightOwlShared || {};
  const ACTIONS = Shared.ACTIONS || {
    RESET_BREAK: 'reset_break',
    TEST_BEDTIME: 'test_bedtime',
    PLAY_HOOT: 'play_hoot',
    SYNC_ALL_SITES_SCRIPT: 'sync_all_sites_script',
    RESET_ALL_DATA: 'reset_all_data',
  };
  const MESSAGE_TYPES = Shared.MESSAGE_TYPES || {
    GET_STATE: 'GET_STATE',
    UPDATE_SETTINGS: 'UPDATE_SETTINGS',
    TRIGGER_ACTION: 'TRIGGER_ACTION',
  };
  const ALL_SITES_ORIGINS = Array.from(Shared.ALL_SITES_ORIGINS || ['https://*/*', 'http://*/*']);

  let currentState = null;
  let toastTimerId = null;
  let sizeSaveTimerId = null;
  let saveLabelTimerId = null;

  const els = {};

  function $(id) {
    return document.getElementById(id);
  }

  function showToast(text, durationMs = 2600) {
    if (!els.optionsToast) return;
    els.optionsToast.textContent = text;
    els.optionsToast.hidden = false;
    if (toastTimerId) clearTimeout(toastTimerId);
    toastTimerId = setTimeout(() => {
      els.optionsToast.hidden = true;
    }, durationMs);
  }

  function flashSaved(label = '已自動儲存') {
    if (!els.saveIndicatorText) return;
    els.saveIndicatorText.textContent = label;
    if (saveLabelTimerId) clearTimeout(saveLabelTimerId);
    saveLabelTimerId = setTimeout(() => {
      els.saveIndicatorText.textContent = '所有變更將自動儲存';
    }, 2400);
  }

  async function sendRuntimeMessage(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (err) {
      console.warn('[NightOwl options] sendMessage failed:', err);
      return null;
    }
  }

  async function loadState() {
    const res = await sendRuntimeMessage({ type: MESSAGE_TYPES.GET_STATE });
    if (res && res.settings && res.runtime) {
      return {
        settings: Shared.sanitizeSettings ? Shared.sanitizeSettings(res.settings) : res.settings,
        usage: Shared.sanitizeUsage ? Shared.sanitizeUsage(res.usage) : (res.usage || {}),
        runtime: Shared.sanitizeRuntime
          ? Shared.sanitizeRuntime(res.runtime, Date.now(), res.settings.sleep?.wakeTime)
          : res.runtime,
      };
    }
    if (Shared.readFullState) {
      return await Shared.readFullState(chrome.storage.local);
    }
    return {
      settings: Shared.createDefaultSettings ? Shared.createDefaultSettings() : {},
      usage: Shared.createDefaultUsage ? Shared.createDefaultUsage() : {},
      runtime: Shared.createDefaultRuntime ? Shared.createDefaultRuntime() : {},
    };
  }

  async function updateSettings(patch, quiet = false) {
    const res = await sendRuntimeMessage({
      type: MESSAGE_TYPES.UPDATE_SETTINGS,
      patch,
      settings: patch,
    });
    if (res && res.settings) {
      currentState = Object.assign({}, currentState, {
        settings: Shared.sanitizeSettings ? Shared.sanitizeSettings(res.settings) : res.settings,
      });
      if (res.runtime) currentState.runtime = res.runtime;
      renderAll();
      if (!quiet) flashSaved();
      return res;
    }
    // Fallback direct storage write
    const latest = await loadState();
    const merged = Shared.sanitizeSettings ? Shared.sanitizeSettings(patch, latest.settings) : Object.assign({}, latest.settings, patch);
    await chrome.storage.local.set({ settings: merged });
    currentState = Object.assign({}, latest, { settings: merged });
    renderAll();
    if (!quiet) flashSaved();
    return { ok: true, settings: merged };
  }

  async function triggerAction(action, payload = {}) {
    const res = await sendRuntimeMessage({
      type: MESSAGE_TYPES.TRIGGER_ACTION,
      action,
      payload,
      ...payload,
    });
    if (res && res.state) {
      currentState = res.state;
      renderAll();
    } else if (res && (res.settings || res.runtime)) {
      currentState = Object.assign({}, currentState, {
        settings: res.settings || currentState?.settings,
        usage: res.usage || currentState?.usage,
        runtime: res.runtime || currentState?.runtime,
      });
      renderAll();
    }
    return res;
  }

  function getActiveSpriteColor(settings, usage, runtime) {
    const nowMs = Date.now();
    const activePlatform = Shared.resolveDisplayPlatform
      ? Shared.resolveDisplayPlatform('', settings, usage, runtime, nowMs)
      : 'claude';
    const snap = usage ? usage[activePlatform] : null;
    const weekPct = snap && Shared.getEffectiveWindowPct
      ? Shared.getEffectiveWindowPct(snap.sevenDay, nowMs)
      : null;
    const tier = Shared.getWeekColorTier ? Shared.getWeekColorTier(weekPct) : 'navy';
    return Shared.tierToSpriteColor ? Shared.tierToSpriteColor(tier) : 'navy';
  }

  function renderSleepSection(settings) {
    const sleep = settings.sleep || {};
    els.optSleepEnabled.checked = Boolean(sleep.enabled);
    els.sleepFieldsWrap.classList.toggle('is-disabled', !sleep.enabled);

    els.optSleepBedtime.value = sleep.bedtime || '23:00';
    els.optSleepWeekendToggle.checked = Boolean(sleep.useWeekendSchedule);
    els.weekendBedtimeRow.hidden = !sleep.useWeekendSchedule;
    els.optSleepWeekendBedtime.value = sleep.weekendBedtime || '00:00';
    els.optSleepWaketime.value = sleep.wakeTime || '05:00';
    els.optSleepPreRemind.value = String(sleep.preRemindMin || 0);
    els.optSleepRepeat.value = String(sleep.repeatIntervalMin || 30);
    els.optSleepSnooze.value = String(sleep.snoozeMin || 15);
    els.optSleepMaxSnoozes.value = String(sleep.maxSnoozes !== undefined ? sleep.maxSnoozes : 2);

    // Real-time human-readable summary sentence
    if (!sleep.enabled) {
      els.sleepSummaryText.textContent = '睡覺提醒目前已關閉。開啟右上角開關即可自動守護您的夜間作息。';
      return;
    }

    const nowMs = Date.now();
    const nextEpoch = Shared.getNextBedtimeEpoch ? Shared.getNextBedtimeEpoch(nowMs, sleep) : null;
    const nextLabel = Shared.formatNextBedtimeLabel
      ? Shared.formatNextBedtimeLabel(nextEpoch, nowMs)
      : (sleep.bedtime || '23:00');
    const repeatMin = sleep.repeatIntervalMin || 30;
    const snoozeMin = sleep.snoozeMin || 15;
    const maxSnoozes = Number(sleep.maxSnoozes);
    const maxSnoozeStr = maxSnoozes < 0
      ? '不限次數'
      : (maxSnoozes === 0 ? '不可延後' : `最多 ${maxSnoozes} 次`);
    const preStr = Number(sleep.preRemindMin) > 0 ? `（睡前 ${sleep.preRemindMin} 分先預告）` : '';

    els.sleepSummaryText.textContent = `下次提醒：${nextLabel}${preStr}，每 ${repeatMin} 分鐘重複，可延後 ${snoozeMin} 分鐘（${maxSnoozeStr}）`;
  }

  function renderOwlPreview(sizePx, spriteColor = 'navy') {
    const clamped = Shared.clampOwlSize ? Shared.clampOwlSize(sizePx) : Math.max(72, Math.min(260, Number(sizePx) || 130));
    const scale = clamped / 130;

    els.optOwlSizeSlider.value = String(clamped);
    els.optOwlSizeNum.value = String(clamped);
    els.previewDimensionTag.textContent = `${clamped} × ${clamped} px`;

    els.previewOwlFigure.style.width = `${clamped}px`;
    els.previewOwlFigure.style.height = `${clamped}px`;

    // Scale mini badge & battery proportionally to match on-page renderer (2-letter CX / GM / CL)
    const badgeH = Math.max(17, Math.round(22 * scale));
    const badgeMinW = Math.max(24, Math.round(29 * scale));
    els.previewPlatBadge.style.minWidth = `${badgeMinW}px`;
    els.previewPlatBadge.style.width = 'auto';
    els.previewPlatBadge.style.height = `${badgeH}px`;
    els.previewPlatBadge.style.padding = `0 ${Math.max(4, Math.round(5 * scale))}px`;
    els.previewPlatBadge.style.fontSize = `${Math.max(8.5, Math.round(11 * scale))}px`;

    els.previewBatteryPill.style.fontSize = `${Math.max(9, Math.round(10.5 * scale))}px`;
    els.previewBatteryPill.style.padding = `${Math.max(1, Math.round(1 * scale))}px ${Math.max(4, Math.round(6 * scale))}px`;

    els.previewFootPill.style.fontSize = `${Math.max(9.5, Math.min(14, Math.round(11 * scale)))}px`;

    const imgUrl = chrome.runtime.getURL(`assets/owl/${spriteColor}/01_idle.webp`);
    if (els.previewOwlImg.dataset.src !== imgUrl) {
      els.previewOwlImg.dataset.src = imgUrl;
      els.previewOwlImg.src = imgUrl;
    }
    if (els.brandOwlImg.dataset.src !== imgUrl) {
      els.brandOwlImg.dataset.src = imgUrl;
      els.brandOwlImg.src = imgUrl;
    }

    for (const btn of els.presetBtns) {
      btn.classList.toggle('is-active', Number(btn.dataset.size) === clamped);
    }
  }

  function renderPlatformsSection(settings) {
    els.optGeneralMode.value = settings.generalDisplayMode || 'auto';
    els.pinnedPlatformRow.hidden = settings.generalDisplayMode !== 'pinned';
    els.optPinnedPlatform.value = settings.pinnedPlatform || 'codex';

    // Platform Display Order list
    if (els.platformOrderList) {
      const order = (Array.isArray(settings.platformOrder) && settings.platformOrder.length === 3)
        ? settings.platformOrder
        : ['codex', 'gemini', 'claude'];
      const metaMap = Shared.PLATFORMS || {
        codex: { name: 'GPT / Codex', shortLabel: 'CX', color: '#10A37F' },
        gemini: { name: 'Gemini', shortLabel: 'GM', color: '#4285F4' },
        claude: { name: 'Claude', shortLabel: 'CL', color: '#D97757' },
      };
      els.platformOrderList.textContent = '';
      order.forEach((pid, idx) => {
        const meta = metaMap[pid] || { name: pid, shortLabel: pid[0].toUpperCase(), color: '#64748B' };
        const li = document.createElement('li');
        li.className = 'platform-order-item';

        const left = document.createElement('div');
        left.className = 'platform-order-left';
        const rank = document.createElement('span');
        rank.className = 'platform-order-rank';
        rank.textContent = `#${idx + 1}`;
        const badge = document.createElement('span');
        badge.className = 'platform-order-badge';
        badge.style.background = meta.color;
        badge.textContent = meta.shortLabel;
        const name = document.createElement('span');
        name.className = 'platform-order-name';
        name.textContent = meta.name;
        left.append(rank, badge, name);

        const btns = document.createElement('div');
        btns.className = 'platform-order-btns';
        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'order-step-btn';
        upBtn.dataset.orderPid = pid;
        upBtn.dataset.orderDir = '-1';
        upBtn.disabled = idx === 0;
        upBtn.textContent = '↑ 上移';

        const downBtn = document.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'order-step-btn';
        downBtn.dataset.orderPid = pid;
        downBtn.dataset.orderDir = '1';
        downBtn.disabled = idx === order.length - 1;
        downBtn.textContent = '↓ 下移';

        btns.append(upBtn, downBtn);
        li.append(left, btns);
        els.platformOrderList.append(li);
      });
    }

    // Hidden hosts list
    const hosts = Array.isArray(settings.hiddenHosts) ? settings.hiddenHosts : [];
    els.hiddenHostsList.textContent = '';
    els.hiddenHostsEmpty.hidden = hosts.length > 0;

    for (const host of hosts) {
      const li = document.createElement('li');
      li.className = 'hidden-host-chip';

      const nameSpan = document.createElement('span');
      nameSpan.textContent = host;

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'hidden-host-remove';
      rmBtn.dataset.host = host;
      rmBtn.textContent = '恢復顯示';
      rmBtn.setAttribute('aria-label', `恢復在 ${host} 顯示貓頭鷹`);

      li.append(nameSpan, rmBtn);
      els.hiddenHostsList.append(li);
    }
  }

  function renderBreakAudioSection(settings) {
    els.optBreakInterval.value = String(settings.breakIntervalMin !== undefined ? settings.breakIntervalMin : 60);
    els.optSoundEnabled.checked = Boolean(settings.soundEnabled);
    const volPct = Math.round((Number(settings.soundVolume) || 0) * 100);
    els.optSoundVolume.value = String(volPct);
    els.optSoundVolumeReadout.textContent = `${volPct}%`;
    els.soundVolumeRow.style.opacity = settings.soundEnabled ? '1' : '0.55';
  }

  async function syncAllSitesPermissionUi() {
    try {
      const hasPerm = await chrome.permissions.contains({ origins: ALL_SITES_ORIGINS });
      const enabled = Boolean(hasPerm && currentState?.settings?.allSitesEnabled);
      els.optAllSites.checked = enabled;
      els.optAllSitesHelp.textContent = enabled
        ? '目前已授權在所有 Chrome 網頁顯示貓頭鷹。關閉此開關即可立即撤銷全站網站權限。'
        : '預設僅於三大 AI 平台網站（Claude、ChatGPT／Codex、Gemini）顯示；開啟時 Chrome 會跳出一次性的網站存取授權視窗，隨時可關閉並撤銷權限。';
    } catch (err) {
      console.warn('[NightOwl options] permissions.contains failed:', err);
    }
  }

  function renderAll() {
    if (!currentState) return;
    const { settings, usage, runtime } = currentState;
    const spriteColor = getActiveSpriteColor(settings, usage, runtime);

    renderSleepSection(settings);
    renderOwlPreview(settings.owlSize, spriteColor);
    if (els.optEdgeAutoHide) {
      els.optEdgeAutoHide.checked = settings.edgeAutoHide !== false;
    }
    renderPlatformsSection(settings);
    renderBreakAudioSection(settings);
  }

  function collectSleepPatch() {
    return {
      sleep: {
        enabled: els.optSleepEnabled.checked,
        bedtime: els.optSleepBedtime.value || '23:00',
        useWeekendSchedule: els.optSleepWeekendToggle.checked,
        weekendBedtime: els.optSleepWeekendBedtime.value || '00:00',
        wakeTime: els.optSleepWaketime.value || '05:00',
        preRemindMin: Number(els.optSleepPreRemind.value) || 0,
        repeatIntervalMin: Number(els.optSleepRepeat.value) || 30,
        snoozeMin: Number(els.optSleepSnooze.value) || 15,
        maxSnoozes: Number(els.optSleepMaxSnoozes.value),
      },
    };
  }

  function setupDialogLightDismissFallback(dialog) {
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutside(e);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close('');
      }
    });
  }

  function setupSectionNavHighlight() {
    const navLinks = Array.from(document.querySelectorAll('.nav-link'));
    const sections = navLinks
      .map((link) => document.querySelector(link.getAttribute('href')))
      .filter(Boolean);

    if (!('IntersectionObserver' in window) || sections.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = `#${entry.target.id}`;
          for (const link of navLinks) {
            link.classList.toggle('is-active', link.getAttribute('href') === id);
          }
        }
      },
      { rootMargin: '-20% 0px -65% 0px', threshold: 0.01 }
    );

    for (const sec of sections) observer.observe(sec);
  }

  function bindEvents() {
    // Section 1: Sleep schedule controls
    const sleepInputs = [
      els.optSleepEnabled,
      els.optSleepBedtime,
      els.optSleepWeekendToggle,
      els.optSleepWeekendBedtime,
      els.optSleepWaketime,
      els.optSleepPreRemind,
      els.optSleepRepeat,
      els.optSleepSnooze,
      els.optSleepMaxSnoozes,
    ];

    for (const input of sleepInputs) {
      input.addEventListener('change', async () => {
        await updateSettings(collectSleepPatch());
      });
    }

    if (els.btnOptScreensaver) {
      els.btnOptScreensaver.addEventListener('click', async () => {
        await triggerAction(ACTIONS.START_SCREENSAVER || 'start_screensaver');
        showToast('已啟動貓頭鷹螢幕保護模式（按 Esc 結束）');
      });
    }

    els.btnPreviewBedtime.addEventListener('click', async () => {
      await triggerAction(ACTIONS.TEST_BEDTIME);
      showToast('已觸發睡覺提醒預覽（同步顯示於開啟的網頁與系統通知）');
    });

    // Section 2: Owl size live preview & presets
    const handleLiveSize = (val) => {
      const clamped = Shared.clampOwlSize ? Shared.clampOwlSize(val) : Number(val);
      const color = currentState
        ? getActiveSpriteColor(currentState.settings, currentState.usage, currentState.runtime)
        : 'navy';
      renderOwlPreview(clamped, color);
      if (sizeSaveTimerId) clearTimeout(sizeSaveTimerId);
      sizeSaveTimerId = setTimeout(() => {
        updateSettings({ owlSize: clamped });
      }, 80);
    };

    els.optOwlSizeSlider.addEventListener('input', (e) => {
      handleLiveSize(e.currentTarget.value);
    });

    els.optOwlSizeSlider.addEventListener('change', async (e) => {
      if (sizeSaveTimerId) clearTimeout(sizeSaveTimerId);
      const clamped = Shared.clampOwlSize ? Shared.clampOwlSize(e.currentTarget.value) : Number(e.currentTarget.value);
      await updateSettings({ owlSize: clamped });
    });

    els.optOwlSizeNum.addEventListener('change', async (e) => {
      if (sizeSaveTimerId) clearTimeout(sizeSaveTimerId);
      const clamped = Shared.clampOwlSize ? Shared.clampOwlSize(e.currentTarget.value) : Number(e.currentTarget.value);
      await updateSettings({ owlSize: clamped });
    });

    for (const btn of els.presetBtns) {
      btn.addEventListener('click', async (e) => {
        if (sizeSaveTimerId) clearTimeout(sizeSaveTimerId);
        const sizeVal = Number(e.currentTarget.dataset.size);
        await updateSettings({ owlSize: sizeVal });
        showToast(`貓頭鷹尺寸已設為 ${sizeVal}px`);
      });
    }

    els.btnResetSizePos.addEventListener('click', async () => {
      await updateSettings({ owlSize: 130, owlPos: null });
      showToast('已重設貓頭鷹大小（130px）與預設右下角位置');
    });

    if (els.optEdgeAutoHide) {
      els.optEdgeAutoHide.addEventListener('change', async (e) => {
        const edgeAutoHide = e.currentTarget.checked;
        await updateSettings({ edgeAutoHide });
        showToast(edgeAutoHide ? '已開啟靠邊自動半透明收合' : '已關閉靠邊自動收合');
      });
    }

    // Section 3: Platforms & Site rules
    if (els.platformOrderList) {
      els.platformOrderList.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-order-pid]');
        if (!btn) return;
        const pid = btn.dataset.orderPid;
        const dir = Number(btn.dataset.orderDir);
        const curOrder = Array.isArray(currentState?.settings?.platformOrder)
          ? currentState.settings.platformOrder.slice()
          : ['codex', 'gemini', 'claude'];
        const idx = curOrder.indexOf(pid);
        const nextIdx = idx + dir;
        if (idx >= 0 && nextIdx >= 0 && nextIdx < curOrder.length) {
          const tmp = curOrder[idx];
          curOrder[idx] = curOrder[nextIdx];
          curOrder[nextIdx] = tmp;
          await updateSettings({ platformOrder: curOrder });
          showToast('已更新 AI 平台顯示順序');
        }
      });
    }

    if (els.btnResetPlatformOrder) {
      els.btnResetPlatformOrder.addEventListener('click', async () => {
        await updateSettings({ platformOrder: ['codex', 'gemini', 'claude'] });
        showToast('已還原預設順序（GPT Codex → Gemini → Claude）');
      });
    }

    els.optGeneralMode.addEventListener('change', async (e) => {
      await updateSettings({ generalDisplayMode: e.currentTarget.value });
    });

    els.optPinnedPlatform.addEventListener('change', async (e) => {
      await updateSettings({ pinnedPlatform: e.currentTarget.value });
    });

    // All-sites optional permission toggle (MUST invoke chrome.permissions.request synchronously with ZERO awaits before it!)
    els.optAllSites.addEventListener('change', async (e) => {
      const input = e.currentTarget;
      const wantEnable = input.checked;
      try {
        if (wantEnable) {
          const granted = await chrome.permissions.request({ origins: ALL_SITES_ORIGINS });
          if (!granted) {
            input.checked = false;
            showToast('未授予全站權限，維持僅於 AI 平台網站顯示');
            await syncAllSitesPermissionUi();
            return;
          }
          await updateSettings({ allSitesEnabled: true });
          await triggerAction(ACTIONS.SYNC_ALL_SITES_SCRIPT, { allSitesEnabled: true });
          await syncAllSitesPermissionUi();
          showToast('已授權在所有 Chrome 網頁顯示貓頭鷹');
        } else {
          await chrome.permissions.remove({ origins: ALL_SITES_ORIGINS });
          await updateSettings({ allSitesEnabled: false });
          await triggerAction(ACTIONS.SYNC_ALL_SITES_SCRIPT, { allSitesEnabled: false });
          await syncAllSitesPermissionUi();
          showToast('已關閉全站顯示並撤銷權限');
        }
      } catch (err) {
        console.error('[NightOwl options] all-sites permission error:', err);
        await syncAllSitesPermissionUi();
        showToast('切換全站權限失敗，請重試');
      }
    });

    els.hiddenHostsList.addEventListener('click', async (e) => {
      const rmBtn = e.target.closest('.hidden-host-remove');
      if (!rmBtn) return;
      const targetHost = rmBtn.dataset.host;
      if (!targetHost) return;
      const nextHosts = (currentState?.settings?.hiddenHosts || []).filter((h) => h !== targetHost);
      await updateSettings({ hiddenHosts: nextHosts });
      showToast(`已恢復在 ${targetHost} 顯示貓頭鷹`);
    });

    // Section 4: Break & Audio
    els.optBreakInterval.addEventListener('change', async (e) => {
      await updateSettings({ breakIntervalMin: Number(e.currentTarget.value) || 0 });
    });

    els.btnOptResetBreak.addEventListener('click', async () => {
      await triggerAction(ACTIONS.RESET_BREAK);
      showToast('休息提醒已重新計時');
    });

    els.optSoundEnabled.addEventListener('change', async (e) => {
      await updateSettings({ soundEnabled: e.currentTarget.checked });
    });

    els.optSoundVolume.addEventListener('input', (e) => {
      els.optSoundVolumeReadout.textContent = `${e.currentTarget.value}%`;
    });

    els.optSoundVolume.addEventListener('change', async (e) => {
      const vol = Number((Number(e.currentTarget.value) / 100).toFixed(2));
      await updateSettings({ soundVolume: vol });
    });

    els.btnTestHoot.addEventListener('click', async () => {
      await triggerAction(ACTIONS.PLAY_HOOT, { force: true });
      showToast('已播放貓頭鷹咕咕試聽音效');
    });

    // Section 5: Native <dialog> Reset Confirmation
    setupDialogLightDismissFallback(els.resetConfirmDialog);

    els.btnOpenResetDialog.addEventListener('click', () => {
      els.resetConfirmDialog.returnValue = '';
      els.resetConfirmDialog.showModal();
    });

    els.resetConfirmDialog.addEventListener('close', async () => {
      const choice = els.resetConfirmDialog.returnValue;
      els.resetConfirmDialog.returnValue = '';
      if (choice !== 'confirm') return;

      await triggerAction(ACTIONS.RESET_ALL_DATA);
      currentState = await loadState();
      renderAll();
      await syncAllSitesPermissionUi();
      showToast('已清除所有本機資料並還原出廠預設值');
      flashSaved('已還原預設');
    });

    // Keep synced when permissions or storage change in another tab/popup
    if (chrome.permissions?.onAdded) {
      chrome.permissions.onAdded.addListener(() => {
        syncAllSitesPermissionUi();
      });
    }
    if (chrome.permissions?.onRemoved) {
      chrome.permissions.onRemoved.addListener(() => {
        syncAllSitesPermissionUi();
      });
    }

    chrome.storage.onChanged.addListener(async (changes, areaName) => {
      if (areaName !== 'local') return;
      if (!changes.settings && !changes.usage && !changes.runtime) return;
      currentState = await loadState();
      renderAll();
      if (changes.settings) {
        await syncAllSitesPermissionUi();
      }
    });
  }

  function cacheElements() {
    els.brandOwlImg = $('brand-owl-img');
    els.saveIndicatorText = $('save-indicator-text');
    els.optionsToast = $('options-toast');

    els.optSleepEnabled = $('opt-sleep-enabled');
    els.sleepSummaryText = $('sleep-summary-text');
    els.btnOptScreensaver = $('btn-opt-screensaver');
    els.btnPreviewBedtime = $('btn-preview-bedtime');
    els.sleepFieldsWrap = $('sleep-fields-wrap');
    els.optSleepBedtime = $('opt-sleep-bedtime');
    els.optSleepWeekendToggle = $('opt-sleep-weekend-toggle');
    els.weekendBedtimeRow = $('weekend-bedtime-row');
    els.optSleepWeekendBedtime = $('opt-sleep-weekend-bedtime');
    els.optSleepWaketime = $('opt-sleep-waketime');
    els.optSleepPreRemind = $('opt-sleep-preremind');
    els.optSleepRepeat = $('opt-sleep-repeat');
    els.optSleepSnooze = $('opt-sleep-snooze');
    els.optSleepMaxSnoozes = $('opt-sleep-max-snoozes');

    els.previewDimensionTag = $('preview-dimension-tag');
    els.previewOwlFigure = $('preview-owl-figure');
    els.previewOwlImg = $('preview-owl-img');
    els.previewPlatBadge = $('preview-plat-badge');
    els.previewBatteryPill = $('preview-battery-pill');
    els.previewFootPill = $('preview-foot-pill');
    els.optOwlSizeSlider = $('opt-owl-size-slider');
    els.optOwlSizeNum = $('opt-owl-size-num');
    els.presetBtns = Array.from(document.querySelectorAll('.preset-btn'));
    els.btnResetSizePos = $('btn-reset-size-pos');
    els.optEdgeAutoHide = $('opt-edge-autohide');

    els.platformOrderList = $('platform-order-list');
    els.btnResetPlatformOrder = $('btn-reset-platform-order');
    els.optGeneralMode = $('opt-general-mode');
    els.pinnedPlatformRow = $('pinned-platform-row');
    els.optPinnedPlatform = $('opt-pinned-platform');
    els.optAllSites = $('opt-all-sites');
    els.optAllSitesHelp = $('opt-all-sites-help');
    els.hiddenHostsList = $('hidden-hosts-list');
    els.hiddenHostsEmpty = $('hidden-hosts-empty');

    els.optBreakInterval = $('opt-break-interval');
    els.btnOptResetBreak = $('btn-opt-reset-break');
    els.optSoundEnabled = $('opt-sound-enabled');
    els.soundVolumeRow = $('sound-volume-row');
    els.optSoundVolume = $('opt-sound-volume');
    els.optSoundVolumeReadout = $('opt-sound-volume-readout');
    els.btnTestHoot = $('btn-test-hoot');

    els.btnOpenResetDialog = $('btn-open-reset-dialog');
    els.resetConfirmDialog = $('reset-confirm-dialog');
  }

  async function init() {
    cacheElements();
    bindEvents();
    setupSectionNavHighlight();

    currentState = await loadState();
    renderAll();
    await syncAllSitesPermissionUi();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
