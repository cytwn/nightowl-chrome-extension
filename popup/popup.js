(function () {
  'use strict';

  const Shared = globalThis.NightOwlShared || {};
  const ACTIONS = Shared.ACTIONS || {
    RESET_BREAK: 'reset_break',
    SNOOZE_BREAK: 'snooze_break',
    DISMISS_EVENT: 'dismiss_event',
    BEDTIME_SLEEP: 'bedtime_sleep',
    BEDTIME_SNOOZE: 'bedtime_snooze',
    TEST_FLIGHT: 'test_flight',
    START_SCREENSAVER: 'start_screensaver',
    SHOW_SUMMARY: 'show_summary',
    TOGGLE_DND: 'toggle_dnd',
    ADD_TIMER: 'add_timer',
    CANCEL_TIMER: 'cancel_timer',
    SYNC_ALL_SITES_SCRIPT: 'sync_all_sites_script',
    REQUEST_REFRESH: 'request_refresh',
  };
  const MESSAGE_TYPES = Shared.MESSAGE_TYPES || {
    GET_STATE: 'GET_STATE',
    UPDATE_SETTINGS: 'UPDATE_SETTINGS',
    TRIGGER_ACTION: 'TRIGGER_ACTION',
  };
  const ALL_SITES_ORIGINS = Array.from(Shared.ALL_SITES_ORIGINS || ['https://*/*', 'http://*/*']);
  const QUALITY_LABELS = Shared.QUALITY_LABELS || {
    exact_api: '實測',
    dom_sync: '頁面同步',
    unavailable: '待同步',
    manual: '桌面模式',
  };

  let currentState = null;
  let reorderMode = false;
  let toastTimerId = null;
  let sizeCommitTimerId = null;
  let tickTimerId = null;

  const els = {};

  function $(id) {
    return document.getElementById(id);
  }

  function showToast(text, durationMs = 2200) {
    if (!els.toastBar) return;
    els.toastBar.textContent = text;
    els.toastBar.hidden = false;
    if (toastTimerId) clearTimeout(toastTimerId);
    toastTimerId = setTimeout(() => {
      els.toastBar.hidden = true;
    }, durationMs);
  }

  async function sendRuntimeMessage(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (err) {
      console.warn('[NightOwl popup] sendMessage failed:', err);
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

  async function updateSettings(patch) {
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
      return res;
    }
    // Fallback direct storage write if SW wasn't reachable
    const latest = await loadState();
    const merged = Shared.sanitizeSettings ? Shared.sanitizeSettings(patch, latest.settings) : Object.assign({}, latest.settings, patch);
    await chrome.storage.local.set({ settings: merged });
    currentState = Object.assign({}, latest, { settings: merged });
    renderAll();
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

  function formatCompactCountdown(msRemaining) {
    const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
    return `${pad(m)}:${pad(s)}`;
  }

  function formatShortReset(resetsAtMs, nowMs) {
    if (typeof resetsAtMs !== 'number' || !Number.isFinite(resetsAtMs)) return '';
    const diffSec = (resetsAtMs - nowMs) / 1000;
    if (diffSec <= 0) return '已重置';
    const totalMin = Math.round(diffSec / 60);
    const d = Math.floor(totalMin / 1440);
    const h = Math.floor((totalMin % 1440) / 60);
    const m = totalMin % 60;
    if (d > 0) return `${d}天${h}時後重置`;
    if (h > 0 && m > 0) return `${h}時${m}分後重置`;
    if (h > 0) return `${h}小時後重置`;
    return `${Math.max(1, m)}分後重置`;
  }

  function isBedtimeCurrentlyActive(settings, runtime, nowMs) {
    if (!settings || !settings.enabled || !settings.sleep || !settings.sleep.enabled) return false;
    if (runtime?.activeEvent?.kind === 'bedtime') return true;
    if (!Shared.isInBedtimeWindow || !Shared.isInBedtimeWindow(nowMs, settings.sleep)) return false;
    const dayKey = Shared.getDayKey ? Shared.getDayKey(nowMs, settings.sleep.wakeTime) : '';
    const bs = runtime?.bedtimeState || {};
    if (bs.dismissedDayKey === dayKey) return false;
    if (typeof bs.snoozeUntil === 'number' && bs.snoozeUntil > nowMs) return false;
    return true;
  }

  function renderHeader(settings, usage, runtime, nowMs) {
    const activePlatform = Shared.resolveDisplayPlatform
      ? Shared.resolveDisplayPlatform('', settings, usage, runtime, nowMs)
      : 'claude';
    const activeSnap = usage ? usage[activePlatform] : null;
    const weekPct = activeSnap && Shared.getEffectiveWindowPct
      ? Shared.getEffectiveWindowPct(activeSnap.sevenDay, nowMs)
      : null;

    const tier = Shared.getWeekColorTier ? Shared.getWeekColorTier(weekPct) : 'navy';
    let spriteColor = Shared.tierToSpriteColor ? Shared.tierToSpriteColor(tier) : 'navy';
    if (!settings.enabled) spriteColor = 'gray';

    const bedtimeActive = isBedtimeCurrentlyActive(settings, runtime, nowMs);

    let pose = '01_idle';
    if (bedtimeActive) {
      pose = '08_bedtime_v2';
    } else if (settings.dnd) {
      pose = '07_sleep';
    }

    const imgUrl = chrome.runtime.getURL(`assets/owl/${spriteColor}/${pose}.webp`);
    if (els.owlPreviewImg.dataset.src !== imgUrl) {
      els.owlPreviewImg.dataset.src = imgUrl;
      els.owlPreviewImg.src = imgUrl;
    }

    const showHalo = settings.enabled && Shared.hasWeekHalo && Shared.hasWeekHalo(weekPct);
    els.owlAvatarWrap.classList.toggle('has-halo', Boolean(showHalo));

    if (!settings.enabled) {
      els.statusBadge.textContent = '已停用';
      els.statusBadge.dataset.state = 'disabled';
    } else if (bedtimeActive) {
      els.statusBadge.textContent = '睡覺提醒中';
      els.statusBadge.dataset.state = 'bedtime';
    } else if (settings.dnd) {
      els.statusBadge.textContent = '勿擾中';
      els.statusBadge.dataset.state = 'dnd';
    } else {
      els.statusBadge.textContent = '正常';
      els.statusBadge.dataset.state = 'normal';
    }

    // Header subtitle: honest active focus time (AI-only vs all-sites) & away breaks
    const stats = (runtime && runtime.dailyStats) || {};
    const pSec = stats.platformSec || { codex: 0, gemini: 0, claude: 0 };
    const aiSec = (pSec.codex || 0) + (pSec.gemini || 0) + (pSec.claude || 0);
    const totalSec = aiSec + (stats.generalSec || 0);
    const awayCount = (runtime && runtime.awayBreaksToday) || 0;
    const focusLabel = settings.allSitesEnabled ? '今日活躍' : '今日 AI 專注';
    const shownSec = settings.allSitesEnabled ? totalSec : aiSec;
    const durText = Shared.formatDuration ? Shared.formatDuration(shownSec) : '0 分';
    els.headerSubtitle.textContent = `${focusLabel} ${durText}｜離開休息 ${awayCount} 次`;

    // DND button state
    els.btnDnd.setAttribute('aria-pressed', String(Boolean(settings.dnd)));
    els.btnDndLabel.textContent = settings.dnd ? '勿擾中' : '勿擾';
  }

  function renderSleepStrip(settings, runtime, nowMs) {
    const sleep = settings.sleep || {};
    els.toggleSleepEnabled.checked = Boolean(sleep.enabled);

    const bedtimeActive = isBedtimeCurrentlyActive(settings, runtime, nowMs);
    els.sleepStrip.classList.toggle('is-active-bedtime', bedtimeActive);

    if (!sleep.enabled) {
      els.sleepNextText.textContent = '睡覺提醒已關閉';
      els.sleepMetaText.textContent = '開啟右側開關即可啟用夜間守護';
    } else if (bedtimeActive) {
      const ev = runtime?.activeEvent?.kind === 'bedtime' ? runtime.activeEvent : null;
      const bedStr = ev?.bedtimeStr || sleep.bedtime || '23:00';
      els.sleepNextText.textContent = `已達就寢時間（${bedStr}）`;
      els.sleepMetaText.textContent = '夜梟提醒您放下螢幕休息一下';
    } else {
      const nextEpoch = Shared.getNextBedtimeEpoch
        ? Shared.getNextBedtimeEpoch(nowMs, sleep)
        : null;
      const label = Shared.formatNextBedtimeLabel
        ? Shared.formatNextBedtimeLabel(nextEpoch, nowMs)
        : `${sleep.bedtime || '23:00'}`;
      els.sleepNextText.textContent = `${label} 睡覺提醒`;
      const repeatMin = sleep.repeatIntervalMin || 30;
      const snoozeMin = sleep.snoozeMin || 15;
      els.sleepMetaText.textContent = `每 ${repeatMin} 分重複｜延後 ${snoozeMin} 分`;
    }

    // Active bedtime fallback controls (critical for chrome:// tabs)
    if (bedtimeActive) {
      const ev = runtime?.activeEvent?.kind === 'bedtime' ? runtime.activeEvent : null;
      const snoozeMin = ev?.snoozeMin || sleep.snoozeMin || 15;
      const maxSnoozes = Number(sleep.maxSnoozes);
      const snoozeCount = runtime?.bedtimeState?.snoozeCount || 0;
      const canSnooze = ev ? Boolean(ev.canSnooze) : (maxSnoozes < 0 || snoozeCount < maxSnoozes);

      els.bedtimeActiveMsg.textContent = ev?.isPreview
        ? '睡覺提醒預覽：夜深了，該準備休息囉！'
        : '夜深了，該準備休息囉！';
      els.btnBedtimeSnooze.textContent = `再 ${snoozeMin} 分鐘`;
      els.btnBedtimeSnooze.hidden = !canSnooze;
      els.bedtimeActiveBar.hidden = false;
      els.otherEventBar.hidden = true;
      return;
    }

    els.bedtimeActiveBar.hidden = true;

    // Show non-bedtime active event fallback if any
    const ev = runtime?.activeEvent;
    if (ev && ev.kind && ev.kind !== 'bedtime') {
      els.otherEventBar.hidden = false;
      els.btnEventSecondary.hidden = true;
      els.btnEventPrimary.dataset.action = ACTIONS.DISMISS_EVENT;
      els.btnEventPrimary.textContent = '知道了';

      if (ev.kind === 'break') {
        els.otherEventMsg.textContent = `已經專注 ${ev.intervalMin || 60} 分鐘囉，起身喝水走走吧！`;
        els.btnEventPrimary.textContent = '好，去走走';
        els.btnEventPrimary.dataset.action = ACTIONS.RESET_BREAK;
        els.btnEventSecondary.textContent = '10 分鐘後提醒';
        els.btnEventSecondary.dataset.action = ACTIONS.SNOOZE_BREAK;
        els.btnEventSecondary.hidden = false;
      } else if (ev.kind === 'timer') {
        const noteText = ev.note ? `「${ev.note}」` : '';
        els.otherEventMsg.textContent = `⏰ 計時器時間到了！${noteText}`;
      } else if (ev.kind === 'pre_bedtime') {
        els.otherEventMsg.textContent = `再 ${ev.preRemindMin || 15} 分鐘就要到就寢時間（${ev.bedtimeStr || ''}）囉，準備收尾吧。`;
      } else if (ev.kind === 'week_level') {
        const platName = Shared.PLATFORMS?.[ev.platform]?.name || ev.platform;
        els.otherEventMsg.textContent = `${platName} 本週額度已使用 ${Math.round(ev.pct || ev.level)}%，請留意分配。`;
      } else if (ev.kind === 'five_reset') {
        const platName = Shared.PLATFORMS?.[ev.platform]?.name || ev.platform;
        els.otherEventMsg.textContent = `🎉 ${platName} 5 小時額度已滿血重置！`;
      } else if (ev.kind === 'summary') {
        els.otherEventMsg.textContent = ev.text || '今日使用總結已更新';
      } else {
        els.otherEventBar.hidden = true;
      }
    } else {
      els.otherEventBar.hidden = true;
    }
  }

  function renderPlatformCards(settings, usage, runtime, nowMs) {
    const activePlatform = Shared.resolveDisplayPlatform
      ? Shared.resolveDisplayPlatform('', settings, usage, runtime, nowMs)
      : 'codex';

    const orderedPlatforms = (settings && Array.isArray(settings.platformOrder) && settings.platformOrder.length === 3)
      ? settings.platformOrder
      : ['codex', 'gemini', 'claude'];
    orderedPlatforms.forEach((pid, idx) => {
      const card = $(`card-${pid}`);
      if (!card) return;
      els.platformGrid.appendChild(card);
      card.classList.toggle('is-active-platform', activePlatform === pid);

      const orderBar = card.querySelector('[data-role="order-bar"]');
      if (orderBar) {
        orderBar.hidden = !reorderMode;
        const rankTag = orderBar.querySelector('[data-role="rank-tag"]');
        if (rankTag) rankTag.textContent = `#${idx + 1}`;
        const prevBtn = orderBar.querySelector('[data-move-dir="-1"]');
        const nextBtn = orderBar.querySelector('[data-move-dir="1"]');
        if (prevBtn) prevBtn.disabled = idx === 0;
        if (nextBtn) nextBtn.disabled = idx === orderedPlatforms.length - 1;
      }

      const snap = usage ? usage[pid] : null;
      const freshnessEl = card.querySelector('[data-role="freshness"]');
      const fiveFillEl = card.querySelector('[data-role="five-fill"]');
      const fiveValEl = card.querySelector('[data-role="five-val"]');
      const weekFillEl = card.querySelector('[data-role="week-fill"]');
      const weekValEl = card.querySelector('[data-role="week-val"]');
      const tierDotEl = card.querySelector('[data-role="tier-dot"]');
      const resetTextEl = card.querySelector('[data-role="reset-text"]');

      const quality = snap?.quality || 'unavailable';
      freshnessEl.dataset.quality = quality;
      freshnessEl.textContent = QUALITY_LABELS[quality] || '待同步';

      const fiveUsed = snap && Shared.getEffectiveWindowPct
        ? Shared.getEffectiveWindowPct(snap.fiveHour, nowMs)
        : null;
      if (fiveUsed !== null) {
        const rem = Math.max(0, Math.min(100, Math.round(100 - fiveUsed)));
        fiveFillEl.style.width = `${rem}%`;
        fiveFillEl.classList.toggle('is-critical', rem <= 10);
        fiveFillEl.classList.toggle('is-low', rem > 10 && rem <= 25);
        fiveValEl.textContent = `${rem}%`;
      } else {
        fiveFillEl.style.width = '0%';
        fiveFillEl.classList.remove('is-critical', 'is-low');
        fiveValEl.textContent = '?';
      }

      const weekUsed = snap && Shared.getEffectiveWindowPct
        ? Shared.getEffectiveWindowPct(snap.sevenDay, nowMs)
        : null;
      if (weekUsed !== null) {
        const wk = Math.max(0, Math.min(100, Math.round(weekUsed)));
        const tier = Shared.getWeekColorTier ? Shared.getWeekColorTier(wk) : 'navy';
        weekFillEl.style.width = `${wk}%`;
        weekFillEl.dataset.tier = tier;
        tierDotEl.dataset.tier = tier;
        weekValEl.textContent = `${wk}%`;
      } else {
        weekFillEl.style.width = '0%';
        weekFillEl.dataset.tier = 'gray';
        tierDotEl.dataset.tier = 'gray';
        weekValEl.textContent = '?';
      }

      const fiveReset = formatShortReset(snap?.fiveHour?.resetsAt, nowMs);
      const weekReset = formatShortReset(snap?.sevenDay?.resetsAt, nowMs);
      if (fiveReset) {
        resetTextEl.textContent = `5h ${fiveReset}`;
      } else if (weekReset) {
        resetTextEl.textContent = `7d ${weekReset}`;
      } else if (snap && snap.updatedAt && quality !== 'unavailable') {
        const ago = Shared.formatAgo ? Shared.formatAgo((nowMs - snap.updatedAt) / 1000) : '已同步';
        resetTextEl.textContent = `更新於 ${ago}`;
      } else {
        resetTextEl.textContent = pid === 'gemini' ? '開啟用量頁同步' : '開啟頁面自動同步';
      }
    });
  }

  function renderOwlSize(owlSize) {
    const clamped = Shared.clampOwlSize ? Shared.clampOwlSize(owlSize) : Math.max(72, Math.min(260, Number(owlSize) || 130));
    els.sliderOwlSize.value = String(clamped);
    els.owlSizeReadout.textContent = `${clamped}px`;

    for (const btn of els.sizePresetBtns) {
      const preset = Number(btn.dataset.sizePreset);
      btn.classList.toggle('is-active', preset === clamped);
    }
  }

  function renderTimers(runtime, nowMs) {
    const timers = Array.isArray(runtime?.timers) ? runtime.timers : [];
    els.timerList.textContent = '';

    for (const t of timers.slice(0, 3)) {
      const li = document.createElement('li');
      li.className = 'timer-item';

      const left = document.createElement('div');
      left.className = 'timer-item-left';

      const countdown = document.createElement('span');
      countdown.className = 'timer-countdown';
      const remainMs = Math.max(0, t.at - nowMs);
      countdown.textContent = `⏰ ${formatCompactCountdown(remainMs)}`;

      const note = document.createElement('span');
      note.className = 'timer-note-text';
      const targetDate = new Date(t.at);
      const hhmm = `${String(targetDate.getHours()).padStart(2, '0')}:${String(targetDate.getMinutes()).padStart(2, '0')}`;
      note.textContent = t.note ? `${t.note} (${hhmm})` : `目標 ${hhmm}`;

      left.append(countdown, note);

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'timer-cancel-btn';
      cancelBtn.dataset.timerId = t.id;
      cancelBtn.setAttribute('aria-label', `取消計時器 ${t.note || hhmm}`);
      cancelBtn.textContent = '✕';

      li.append(left, cancelBtn);
      els.timerList.append(li);
    }
  }

  async function syncAllSitesPermissionUi() {
    try {
      const hasPerm = await chrome.permissions.contains({ origins: ALL_SITES_ORIGINS });
      const enabled = Boolean(hasPerm && currentState?.settings?.allSitesEnabled);
      els.toggleAllSites.checked = enabled;
      els.allSitesDesc.textContent = enabled
        ? '已授權：貓頭鷹可顯示於一般 Chrome 網頁'
        : '僅於 AI 平台顯示；開啟時將請求一次性授權';
    } catch (err) {
      console.warn('[NightOwl popup] permissions.contains failed:', err);
    }
  }

  function renderAll() {
    if (!currentState) return;
    const nowMs = Date.now();
    const { settings, usage, runtime } = currentState;

    renderHeader(settings, usage, runtime, nowMs);
    renderSleepStrip(settings, runtime, nowMs);
    renderPlatformCards(settings, usage, runtime, nowMs);
    renderOwlSize(settings.owlSize);
    els.toggleOwlEnabled.checked = Boolean(settings.enabled);
    if (els.toggleEdgeAutoHide) {
      els.toggleEdgeAutoHide.checked = settings.edgeAutoHide !== false;
    }
    renderTimers(runtime, nowMs);
  }

  function parseTimerInput(rawValue, nowMs) {
    const trimmed = String(rawValue || '').trim();
    if (!trimmed) return null;

    // Format 1: HH:mm (24h clock)
    const hhmmMatch = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
    if (hhmmMatch) {
      const h = Number(hhmmMatch[1]);
      const m = Number(hhmmMatch[2]);
      if (h < 0 || h > 23 || m < 0 || m > 59) return null;
      const d = new Date(nowMs);
      const target = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0, 0);
      if (target.getTime() <= nowMs) {
        target.setDate(target.getDate() + 1);
      }
      return target.getTime();
    }

    // Format 2: positive minutes (e.g. 25, 1.5)
    const minutes = Number(trimmed);
    if (Number.isFinite(minutes) && minutes > 0 && minutes <= 720) {
      return nowMs + Math.round(minutes * 60 * 1000);
    }
    return null;
  }

  function bindEvents() {
    els.btnOpenOptions.addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });

    els.btnEditSleep.addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });

    els.btnDnd.addEventListener('click', async () => {
      await triggerAction(ACTIONS.TOGGLE_DND);
      const isDnd = Boolean(currentState?.settings?.dnd);
      showToast(isDnd ? '已開啟勿擾模式' : '已關閉勿擾模式');
    });

    els.toggleSleepEnabled.addEventListener('change', async (e) => {
      const checked = e.currentTarget.checked;
      const nextSleep = Object.assign({}, currentState?.settings?.sleep || {}, { enabled: checked });
      await updateSettings({ sleep: nextSleep });
      showToast(checked ? '已啟用睡覺提醒' : '已關閉睡覺提醒');
    });

    els.btnBedtimeSleep.addEventListener('click', async () => {
      await triggerAction(ACTIONS.BEDTIME_SLEEP);
      showToast('晚安！今晚不再重複提醒');
    });

    els.btnBedtimeSnooze.addEventListener('click', async () => {
      const res = await triggerAction(ACTIONS.BEDTIME_SNOOZE);
      if (res && res.ok === false) {
        showToast('今晚延後次數已達上限，該去睡覺囉');
      } else {
        const min = currentState?.settings?.sleep?.snoozeMin || 15;
        showToast(`已延後 ${min} 分鐘後再提醒`);
      }
    });

    els.btnEventPrimary.addEventListener('click', async (e) => {
      const action = e.currentTarget.dataset.action || ACTIONS.DISMISS_EVENT;
      await triggerAction(action);
      if (action === ACTIONS.RESET_BREAK) {
        showToast('休息計時已重新開始');
      }
    });

    els.btnEventSecondary.addEventListener('click', async (e) => {
      const action = e.currentTarget.dataset.action || ACTIONS.SNOOZE_BREAK;
      await triggerAction(action);
      showToast('將於 10 分鐘後再次提醒休息');
    });

    els.btnRefreshUsage.addEventListener('click', async () => {
      els.btnRefreshUsage.disabled = true;
      try {
        await triggerAction(ACTIONS.REQUEST_REFRESH);
        showToast('已向開啟中的 AI 分頁送出更新請求');
      } finally {
        setTimeout(() => {
          els.btnRefreshUsage.disabled = false;
        }, 600);
      }
    });

    // Toggle platform reorder mode
    if (els.btnReorderPlatforms) {
      els.btnReorderPlatforms.addEventListener('click', () => {
        reorderMode = !reorderMode;
        els.btnReorderPlatforms.setAttribute('aria-pressed', String(reorderMode));
        if (els.btnReorderLabel) {
          els.btnReorderLabel.textContent = reorderMode ? '完成排序' : '調整順序';
        }
        renderAll();
      });
    }

    // Platform quick open links + reorder move buttons
    els.platformGrid.addEventListener('click', async (e) => {
      const moveBtn = e.target.closest('[data-move-dir]');
      if (moveBtn) {
        const pid = moveBtn.dataset.platformId;
        const dir = Number(moveBtn.dataset.moveDir);
        const curOrder = Array.isArray(currentState?.settings?.platformOrder)
          ? currentState.settings.platformOrder.slice()
          : ['codex', 'gemini', 'claude'];
        const idx = curOrder.indexOf(pid);
        const targetIdx = idx + dir;
        if (idx >= 0 && targetIdx >= 0 && targetIdx < curOrder.length) {
          const tmp = curOrder[idx];
          curOrder[idx] = curOrder[targetIdx];
          curOrder[targetIdx] = tmp;
          await updateSettings({ platformOrder: curOrder });
          showToast('已更新平台顯示順序');
        }
        return;
      }
      const linkBtn = e.target.closest('[data-open-url]');
      if (!linkBtn) return;
      const url = linkBtn.dataset.openUrl;
      if (url) {
        await chrome.tabs.create({ url });
      }
    });

    // Owl size live slider + presets
    const commitOwlSize = (sizeVal) => {
      const clamped = Shared.clampOwlSize ? Shared.clampOwlSize(sizeVal) : Number(sizeVal);
      renderOwlSize(clamped);
      if (sizeCommitTimerId) clearTimeout(sizeCommitTimerId);
      sizeCommitTimerId = setTimeout(() => {
        updateSettings({ owlSize: clamped });
      }, 60);
    };

    els.sliderOwlSize.addEventListener('input', (e) => {
      commitOwlSize(e.currentTarget.value);
    });

    els.sliderOwlSize.addEventListener('change', async (e) => {
      if (sizeCommitTimerId) clearTimeout(sizeCommitTimerId);
      const clamped = Shared.clampOwlSize ? Shared.clampOwlSize(e.currentTarget.value) : Number(e.currentTarget.value);
      await updateSettings({ owlSize: clamped });
    });

    for (const btn of els.sizePresetBtns) {
      btn.addEventListener('click', async (e) => {
        const sizeVal = Number(e.currentTarget.dataset.sizePreset);
        if (sizeCommitTimerId) clearTimeout(sizeCommitTimerId);
        renderOwlSize(sizeVal);
        await updateSettings({ owlSize: sizeVal });
      });
    }

    // Global Owl On/Off
    els.toggleOwlEnabled.addEventListener('change', async (e) => {
      const enabled = e.currentTarget.checked;
      await updateSettings({ enabled });
      showToast(enabled ? '已開啟浮動貓頭鷹' : '已隱藏浮動貓頭鷹');
    });

    // Edge Auto-Hide toggle
    if (els.toggleEdgeAutoHide) {
      els.toggleEdgeAutoHide.addEventListener('change', async (e) => {
        const edgeAutoHide = e.currentTarget.checked;
        await updateSettings({ edgeAutoHide });
        showToast(edgeAutoHide ? '已開啟靠邊自動半透明收合' : '已關閉靠邊自動收合');
      });
    }

    // All-sites optional permission toggle (MUST invoke chrome.permissions.request synchronously with ZERO awaits before it!)
    els.toggleAllSites.addEventListener('change', async (e) => {
      const input = e.currentTarget;
      const wantEnable = input.checked;
      try {
        if (wantEnable) {
          const granted = await chrome.permissions.request({ origins: ALL_SITES_ORIGINS });
          if (!granted) {
            input.checked = false;
            showToast('未授予全站權限，維持僅於 AI 平台顯示');
            await syncAllSitesPermissionUi();
            return;
          }
          await updateSettings({ allSitesEnabled: true });
          await triggerAction(ACTIONS.SYNC_ALL_SITES_SCRIPT, { allSitesEnabled: true });
          await syncAllSitesPermissionUi();
          showToast('已開啟在所有 Chrome 網頁顯示貓頭鷹');
        } else {
          await chrome.permissions.remove({ origins: ALL_SITES_ORIGINS });
          await updateSettings({ allSitesEnabled: false });
          await triggerAction(ACTIONS.SYNC_ALL_SITES_SCRIPT, { allSitesEnabled: false });
          await syncAllSitesPermissionUi();
          showToast('已關閉全站顯示並撤銷權限');
        }
      } catch (err) {
        console.error('[NightOwl popup] all-sites permission toggle error:', err);
        await syncAllSitesPermissionUi();
        showToast('切換全站權限時發生錯誤');
      }
    });

    // Quick Action Tiles
    els.btnResetBreak.addEventListener('click', async () => {
      await triggerAction(ACTIONS.RESET_BREAK);
      showToast('休息倒數已重新計時');
    });

    els.btnTestFlight.addEventListener('click', async () => {
      await triggerAction(ACTIONS.TEST_FLIGHT);
      showToast('貓頭鷹起飛測試！');
    });

    els.btnDailySummary.addEventListener('click', async () => {
      const res = await triggerAction(ACTIONS.SHOW_SUMMARY);
      const summaryText = res?.summary?.text || currentState?.runtime?.activeEvent?.text;
      showToast(summaryText || '已顯示今日使用總結', 3200);
    });

    const launchScreensaver = async () => {
      await triggerAction(ACTIONS.START_SCREENSAVER);
      showToast('已啟動貓頭鷹螢幕保護模式（按 Esc 結束）');
    };

    if (els.btnScreensaver) {
      els.btnScreensaver.addEventListener('click', launchScreensaver);
    }
    if (els.btnHeaderScreensaver) {
      els.btnHeaderScreensaver.addEventListener('click', launchScreensaver);
    }

    // One-click timer presets (5m / 15m / 25m Pomodoro / 45m)
    for (const btn of els.timerPresetBtns) {
      btn.addEventListener('click', async (e) => {
        const minutes = Number(e.currentTarget.dataset.timerMin);
        if (!Number.isFinite(minutes) || minutes <= 0) return;
        const customNote = els.timerNote.value.trim();
        const note = customNote || e.currentTarget.dataset.timerNote || `${minutes} 分鐘提醒`;
        const targetMs = Date.now() + minutes * 60 * 1000;
        const res = await triggerAction(ACTIONS.ADD_TIMER, {
          at: targetMs,
          note,
          isPomodoro: minutes === 25,
        });
        if (res && res.ok === false) {
          showToast(res.reason === 'max_timers_reached' ? '最多只能同時設定 3 個計時器' : '計時器設定失敗');
          return;
        }
        els.timerNote.value = '';
        showToast(`已開始 ${e.currentTarget.textContent.trim()} 計時`);
      });
    }

    // Quick Custom Timer form
    els.timerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nowMs = Date.now();
      const targetMs = parseTimerInput(els.timerInput.value, nowMs);
      if (!targetMs) {
        showToast('請輸入有效分鐘數（如 25）或時間（如 17:30）');
        els.timerInput.focus();
        return;
      }
      const note = els.timerNote.value.trim();
      const res = await triggerAction(ACTIONS.ADD_TIMER, { at: targetMs, note });
      if (res && res.ok === false) {
        if (res.reason === 'max_timers_reached') {
          showToast('最多只能同時設定 3 個計時器');
        } else {
          showToast('計時器時間無效，請重新輸入');
        }
        return;
      }
      els.timerInput.value = '';
      els.timerNote.value = '';
      showToast('已新增計時器');
    });

    // Cancel individual timer
    els.timerList.addEventListener('click', async (e) => {
      const cancelBtn = e.target.closest('.timer-cancel-btn');
      if (!cancelBtn) return;
      const timerId = cancelBtn.dataset.timerId;
      if (!timerId) return;
      await triggerAction(ACTIONS.CANCEL_TIMER, { timerId });
      showToast('已取消計時器');
    });

    // Cross-context live sync via chrome.storage.onChanged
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
    els.owlAvatarWrap = $('owl-avatar-wrap');
    els.owlPreviewImg = $('owl-preview-img');
    els.statusBadge = $('status-badge');
    els.headerSubtitle = $('header-subtitle');
    els.btnHeaderScreensaver = $('btn-header-screensaver');
    els.btnDnd = $('btn-dnd');
    els.btnDndLabel = $('btn-dnd-label');
    els.btnOpenOptions = $('btn-open-options');

    els.sleepStrip = $('sleep-strip');
    els.sleepNextText = $('sleep-next-text');
    els.sleepMetaText = $('sleep-meta-text');
    els.btnEditSleep = $('btn-edit-sleep');
    els.toggleSleepEnabled = $('toggle-sleep-enabled');
    els.bedtimeActiveBar = $('bedtime-active-bar');
    els.bedtimeActiveMsg = $('bedtime-active-msg');
    els.btnBedtimeSleep = $('btn-bedtime-sleep');
    els.btnBedtimeSnooze = $('btn-bedtime-snooze');
    els.otherEventBar = $('other-event-bar');
    els.otherEventMsg = $('other-event-msg');
    els.btnEventPrimary = $('btn-event-primary');
    els.btnEventSecondary = $('btn-event-secondary');

    els.btnReorderPlatforms = $('btn-reorder-platforms');
    els.btnReorderLabel = $('btn-reorder-label');
    els.btnRefreshUsage = $('btn-refresh-usage');
    els.platformGrid = $('platform-grid');

    els.sliderOwlSize = $('slider-owl-size');
    els.owlSizeReadout = $('owl-size-readout');
    els.sizePresetBtns = Array.from(document.querySelectorAll('[data-size-preset]'));

    els.toggleOwlEnabled = $('toggle-owl-enabled');
    els.toggleEdgeAutoHide = $('toggle-edge-autohide');
    els.toggleAllSites = $('toggle-all-sites');
    els.allSitesDesc = $('all-sites-desc');
    els.btnResetBreak = $('btn-reset-break');
    els.btnTestFlight = $('btn-test-flight');
    els.btnDailySummary = $('btn-daily-summary');
    els.btnScreensaver = $('btn-screensaver');

    els.timerPresetBtns = Array.from(document.querySelectorAll('[data-timer-min]'));
    els.timerForm = $('timer-form');
    els.timerInput = $('timer-input');
    els.timerNote = $('timer-note');
    els.timerList = $('timer-list');
    els.toastBar = $('toast-bar');
  }

  async function init() {
    cacheElements();
    bindEvents();

    currentState = await loadState();
    renderAll();
    await syncAllSitesPermissionUi();

    // 1-second lightweight UI ticker for active timers
    tickTimerId = setInterval(() => {
      if (!currentState) return;
      const nowMs = Date.now();
      const hasTimers = Array.isArray(currentState.runtime?.timers) && currentState.runtime.timers.length > 0;
      if (hasTimers) renderTimers(currentState.runtime, nowMs);
    }, 1000);

    window.addEventListener('unload', () => {
      if (tickTimerId) clearInterval(tickTimerId);
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
