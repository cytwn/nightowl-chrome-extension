'use strict';

importScripts(
  '../shared/i18n.js',
  '../shared/constants.js',
  '../shared/schedule-utils.js',
  '../shared/storage-schema.js',
  'brain.js'
);

const I18n = globalThis.NightOwlI18n;
const Shared = globalThis.NightOwlShared;
const Brain = globalThis.NightOwlBrain;
const {
  ALARMS,
  AI_HOST_PATTERNS,
  ALL_SITES_ORIGINS,
  ALL_SITES_SCRIPT_ID,
  CONTENT_SCRIPT_FILES,
  MESSAGE_TYPES,
  ACTIONS,
  PLATFORMS,
  PLATFORM_ORDER,
} = Shared.constants;

// ---------------------------------------------------------------------------
// Storage Helpers (Stateless SW — never store state in module variables)
// ---------------------------------------------------------------------------

async function loadState(nowMs = Date.now()) {
  return Shared.readFullState(chrome.storage.local, nowMs);
}

async function saveState(partial) {
  const payload = {};
  if (partial.settings !== undefined) payload.settings = partial.settings;
  if (partial.usage !== undefined) payload.usage = partial.usage;
  if (partial.runtime !== undefined) payload.runtime = partial.runtime;
  if (Object.keys(payload).length > 0) {
    await chrome.storage.local.set(payload);
  }
}

// ---------------------------------------------------------------------------
// Alarms & Badge Synchronization
// ---------------------------------------------------------------------------

async function syncAlarms(settings, runtime, nowMs = Date.now()) {
  try {
    await chrome.alarms.create(ALARMS.TICK, { periodInMinutes: 1 });

    // Bedtime alarm
    const nextBedMs = Brain.getNextBedtimeAlarmEpoch(runtime, settings, nowMs);
    if (nextBedMs && nextBedMs > nowMs) {
      await chrome.alarms.create(ALARMS.BEDTIME, { when: Math.max(nowMs + 1000, nextBedMs) });
    } else {
      await chrome.alarms.clear(ALARMS.BEDTIME);
    }

    // Break alarm
    const nextBreakMs = (settings.enabled && settings.breakIntervalMin > 0)
      ? Brain.getNextBreakAt(runtime, nowMs)
      : null;
    if (nextBreakMs && nextBreakMs > nowMs) {
      await chrome.alarms.create(ALARMS.BREAK, { when: Math.max(nowMs + 1000, nextBreakMs) });
    } else {
      await chrome.alarms.clear(ALARMS.BREAK);
    }

    // Custom timer alarms
    const existingAlarms = await chrome.alarms.getAll();
    const activeTimerAlarmNames = new Set();
    for (const t of (runtime.timers || [])) {
      const name = `${ALARMS.TIMER_PREFIX}${t.id}`;
      activeTimerAlarmNames.add(name);
      if (t.at > nowMs) {
        await chrome.alarms.create(name, { when: Math.max(nowMs + 1000, t.at) });
      }
    }
    for (const alarm of existingAlarms) {
      if (alarm.name.startsWith(ALARMS.TIMER_PREFIX) && !activeTimerAlarmNames.has(alarm.name)) {
        await chrome.alarms.clear(alarm.name);
      }
    }
  } catch (err) {
    console.error('[NightOwl] syncAlarms failed:', err);
  }
}

async function syncBadge(settings, usage, runtime, nowMs = Date.now()) {
  try {
    const sleep = settings.sleep || {};
    const dayKey = Shared.getDayKey(nowMs, sleep.wakeTime || '05:00');
    const inActiveBedtime =
      settings.enabled &&
      sleep.enabled &&
      (
        (runtime.activeEvent && runtime.activeEvent.kind === 'bedtime') ||
        (Shared.isInBedtimeWindow(nowMs, sleep) &&
          (!runtime.bedtimeState || runtime.bedtimeState.dismissedDayKey !== dayKey))
      );

    if (inActiveBedtime) {
      await chrome.action.setBadgeText({ text: 'ZZZ' });
      await chrome.action.setBadgeBackgroundColor({ color: '#4F46E5' });
      return;
    }

    if (settings.dnd) {
      await chrome.action.setBadgeText({ text: 'DND' });
      await chrome.action.setBadgeBackgroundColor({ color: '#64748B' });
      return;
    }

    let hasCriticalQuota = false;
    for (const pid of PLATFORM_ORDER) {
      const snap = usage && usage[pid];
      const wk = snap ? Shared.getEffectiveWindowPct(snap.sevenDay, nowMs) : null;
      if (wk !== null && wk > 95) {
        hasCriticalQuota = true;
        break;
      }
    }

    if (hasCriticalQuota) {
      await chrome.action.setBadgeText({ text: '!' });
      await chrome.action.setBadgeBackgroundColor({ color: '#DC2626' });
      return;
    }

    await chrome.action.setBadgeText({ text: '' });
  } catch (err) {
    console.error('[NightOwl] syncBadge failed:', err);
  }
}

// ---------------------------------------------------------------------------
// Dynamic All-Sites Content Script Management
// ---------------------------------------------------------------------------

async function injectIntoOpenTabs(urlPatterns) {
  if (!chrome.tabs || !chrome.tabs.query || !chrome.scripting || !chrome.scripting.executeScript) {
    return 0;
  }
  let injected = 0;
  try {
    const tabs = await chrome.tabs.query({ url: urlPatterns });
    for (const tab of tabs) {
      if (typeof tab.id !== 'number' || !tab.url) continue;
      if (/^https?:\/\/(chromewebstore\.google\.com|chrome\.google\.com)(\/|$)/i.test(tab.url)) {
        continue;
      }
      try {
        const check = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => Boolean(document.getElementById('nightowl-ext-root')),
        });
        if (check && check[0] && check[0].result) continue;
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: CONTENT_SCRIPT_FILES,
        });
        injected += 1;
      } catch (_ignored) {
        // Tab may be discarded, restricted, or closing
      }
    }
  } catch (err) {
    console.warn('[NightOwl] injectIntoOpenTabs failed:', err);
  }
  return injected;
}

async function syncAllSitesScript(settings) {
  try {
    const granted = await chrome.permissions.contains({ origins: ALL_SITES_ORIGINS });
    const existing = await chrome.scripting.getRegisteredContentScripts({
      ids: [ALL_SITES_SCRIPT_ID],
    });
    const isRegistered = existing.length > 0;

    if (granted && settings.allSitesEnabled && settings.enabled) {
      const scriptDef = {
        id: ALL_SITES_SCRIPT_ID,
        matches: ALL_SITES_ORIGINS,
        excludeMatches: AI_HOST_PATTERNS,
        js: CONTENT_SCRIPT_FILES,
        runAt: 'document_idle',
        persistAcrossSessions: true,
      };
      if (isRegistered) {
        await chrome.scripting.updateContentScripts([scriptDef]);
      } else {
        await chrome.scripting.registerContentScripts([scriptDef]);
      }
      await injectIntoOpenTabs(ALL_SITES_ORIGINS);
      return { granted: true, registered: true };
    }

    if (isRegistered) {
      await chrome.scripting.unregisterContentScripts({ ids: [ALL_SITES_SCRIPT_ID] });
    }

    if (!granted && settings.allSitesEnabled) {
      const updated = Shared.sanitizeSettings({ allSitesEnabled: false }, settings);
      await saveState({ settings: updated });
      return { granted: false, registered: false, settingsUpdated: true };
    }

    return { granted, registered: false };
  } catch (err) {
    console.error('[NightOwl] syncAllSitesScript failed:', err);
    return { granted: false, registered: false, error: String(err) };
  }
}

// ---------------------------------------------------------------------------
// Offscreen Audio Player (State-locked, MV3 Rule 14 & 16)
// ---------------------------------------------------------------------------

async function hasOffscreenDocument() {
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) return true;

  const { offscreenState = 'idle' } = await chrome.storage.session.get('offscreenState');
  if (offscreenState === 'creating') {
    // Wait briefly for in-flight creation
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 60));
      if (await hasOffscreenDocument()) return true;
    }
    return false;
  }

  await chrome.storage.session.set({ offscreenState: 'creating' });
  try {
    if (!(await hasOffscreenDocument())) {
      await chrome.offscreen.createDocument({
        url: 'offscreen/offscreen.html',
        reasons: ['AUDIO_PLAYBACK'],
        justification: 'Play gentle owl hoot chime for bedtime, break, and timer alerts.',
      });
    }
    await chrome.storage.session.set({ offscreenState: 'ready' });
    return true;
  } catch (err) {
    console.error('[NightOwl] createDocument failed:', err);
    await chrome.storage.session.set({ offscreenState: 'idle' });
    return false;
  }
}

async function playHoot(settings, force = false) {
  if (!force) {
    if (!settings || !settings.soundEnabled || settings.dnd) return { skipped: true };
  }
  const volume = settings ? settings.soundVolume : 0.7;
  try {
    const ready = await ensureOffscreenDocument();
    if (!ready) return { ok: false, error: 'offscreen_unavailable' };
    const resp = await chrome.runtime.sendMessage({
      type: MESSAGE_TYPES.OFFSCREEN_PLAY_HOOT,
      volume,
    });
    return resp || { ok: true };
  } catch (err) {
    console.warn('[NightOwl] playHoot failed:', err);
    return { ok: false, error: String(err) };
  }
}

// ---------------------------------------------------------------------------
// OS Notifications (Mandatory Rule 15: real iconUrl via runtime.getURL)
// ---------------------------------------------------------------------------

async function createEventNotification(ev, settings) {
  try {
    const iconUrl = chrome.runtime.getURL('icons/icon-128.png');
    const lang = I18n ? I18n.normalizeLang(settings && settings.language) : 'zh-TW';
    const tr = (key, params) => (I18n ? I18n.t(lang, key, params) : String(key));

    if (ev.kind === 'bedtime') {
      const snoozeMin = ev.snoozeMin || (settings && settings.sleep && settings.sleep.snoozeMin) || 15;
      const buttons = [{ title: tr('btnBedtimeSleep') }];
      if (ev.canSnooze) {
        buttons.push({ title: tr('btnBedtimeSnooze', { min: snoozeMin }) });
      }
      const notifPrefix = ev.isPreview ? 'nightowl-bedtime-preview-' : 'nightowl-bedtime-';
      await chrome.notifications.create(`${notifPrefix}${ev.createdAt}`, {
        type: 'basic',
        iconUrl,
        title: tr('notifBedtimeTitle'),
        message: ev.isPreview
          ? tr('notifBedtimePreviewMsg', { time: ev.bedtimeStr })
          : tr('notifBedtimeMsg', { time: ev.bedtimeStr }),
        priority: 2,
        requireInteraction: true,
        buttons,
      });
      return;
    }

    if (ev.kind === 'pre_bedtime') {
      await chrome.notifications.create(`nightowl-prebed-${ev.createdAt}`, {
        type: 'basic',
        iconUrl,
        title: tr('notifPreBedTitle'),
        message: tr('notifPreBedMsg', { time: ev.bedtimeStr, min: ev.preRemindMin }),
        priority: 1,
      });
      return;
    }

    if (ev.kind === 'break') {
      await chrome.notifications.create(`nightowl-break-${ev.createdAt}`, {
        type: 'basic',
        iconUrl,
        title: tr('notifBreakTitle'),
        message: tr('notifBreakMsg', { min: ev.intervalMin || 60 }),
        priority: 1,
        buttons: [
          { title: tr('btnBreakOk') },
          { title: tr('btnBreakSnooze') },
        ],
      });
      return;
    }

    if (ev.kind === 'timer') {
      const sep = (lang === 'zh-TW' || lang === 'zh-CN') ? '：' : ': ';
      const note = ev.note ? `${sep}${ev.note}` : '';
      await chrome.notifications.create(`nightowl-timer-${ev.createdAt}`, {
        type: 'basic',
        iconUrl,
        title: tr('notifTimerTitle'),
        message: tr('notifTimerMsg', { note }),
        priority: 2,
        requireInteraction: true,
      });
      return;
    }

    if (ev.kind === 'week_level') {
      const pname = (PLATFORMS[ev.platform] && PLATFORMS[ev.platform].name) || ev.platform;
      const pct = Math.round(ev.pct || ev.level);
      await chrome.notifications.create(`nightowl-week-${ev.platform}-${ev.createdAt}`, {
        type: 'basic',
        iconUrl,
        title: tr('notifWeekTitle', { plat: pname, pct }),
        message: ev.level >= 95
          ? tr('notifWeekMsgHigh', { plat: pname, pct })
          : tr('notifWeekMsgNorm', { plat: pname, pct }),
        priority: ev.level >= 95 ? 2 : 1,
      });
      return;
    }

    if (ev.kind === 'five_reset') {
      const pname = (PLATFORMS[ev.platform] && PLATFORMS[ev.platform].name) || ev.platform;
      await chrome.notifications.create(`nightowl-reset-${ev.platform}-${ev.createdAt}`, {
        type: 'basic',
        iconUrl,
        title: tr('notifFiveTitle', { plat: pname }),
        message: tr('notifFiveMsg', { plat: pname }),
        priority: 1,
      });
    }
  } catch (err) {
    console.error('[NightOwl] createEventNotification failed:', err);
  }
}

async function dispatchEvents(events, settings) {
  if (!Array.isArray(events) || events.length === 0) return;
  let shouldSound = false;
  for (const ev of events) {
    await createEventNotification(ev, settings);
    if (
      ev.kind === 'bedtime' ||
      ev.kind === 'timer' ||
      ev.kind === 'break' ||
      ev.kind === 'five_reset' ||
      ev.kind === 'week_level'
    ) {
      shouldSound = true;
    }
  }
  if (shouldSound) {
    await playHoot(settings, false);
  }
}

// ---------------------------------------------------------------------------
// Broadcast Helpers (No "tabs" permission needed — safe try/catch per tabId)
// ---------------------------------------------------------------------------

async function broadcastToActiveTabs(message) {
  try {
    const tabs = await chrome.tabs.query({ active: true });
    for (const tab of tabs) {
      if (typeof tab.id !== 'number') continue;
      try {
        await chrome.tabs.sendMessage(tab.id, message);
      } catch (_ignored) {
        // Tab has no NightOwl content script (e.g., chrome:// or un-injected site)
      }
    }
  } catch (err) {
    console.warn('[NightOwl] broadcastToActiveTabs failed:', err);
  }
}

async function broadcastToAllTabs(message) {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (typeof tab.id !== 'number') continue;
      try {
        await chrome.tabs.sendMessage(tab.id, message);
      } catch (_ignored) {
        // Expected on tabs without content script
      }
    }
  } catch (err) {
    console.warn('[NightOwl] broadcastToAllTabs failed:', err);
  }
}

// ---------------------------------------------------------------------------
// Core Reconcile Runner
// ---------------------------------------------------------------------------

async function runReconcile(nowMs = Date.now(), opts = {}) {
  const state = await loadState(nowMs);
  const { runtime, events } = Brain.reconcileTick(state, nowMs, opts);
  await saveState({ runtime });
  await syncAlarms(state.settings, runtime, nowMs);
  await syncBadge(state.settings, state.usage, runtime, nowMs);
  if (events.length > 0) {
    await dispatchEvents(events, state.settings);
  }
  return { settings: state.settings, usage: state.usage, runtime, events };
}

// ---------------------------------------------------------------------------
// Multi-Monitor Fullscreen Owl Screensaver Orchestration
// ---------------------------------------------------------------------------

const SS_SESSION_KEY = 'nightowl_screensaver_window_ids';
let screensaverClosingAll = false;

async function readScreensaverWindowIds() {
  try {
    if (chrome.storage && chrome.storage.session) {
      const data = await chrome.storage.session.get(SS_SESSION_KEY);
      if (Array.isArray(data[SS_SESSION_KEY])) return data[SS_SESSION_KEY];
    }
  } catch (_err) {
    // Ignore
  }
  return [];
}

async function writeScreensaverWindowIds(ids) {
  try {
    if (chrome.storage && chrome.storage.session) {
      await chrome.storage.session.set({ [SS_SESSION_KEY]: ids });
    }
  } catch (_err) {
    // Ignore
  }
}

async function closeAllScreensaverWindows() {
  if (screensaverClosingAll) return { ok: true, closed: 0 };
  screensaverClosingAll = true;
  let closed = 0;
  try {
    const ids = await readScreensaverWindowIds();
    await writeScreensaverWindowIds([]);
    for (const winId of ids) {
      try {
        await chrome.windows.remove(winId);
        closed += 1;
      } catch (_alreadyClosed) {
        // Window already dismissed
      }
    }
  } finally {
    screensaverClosingAll = false;
  }
  return { ok: true, closed };
}

async function launchMultiMonitorScreensaver() {
  await closeAllScreensaverWindows();
  if (!chrome.windows || !chrome.windows.create) {
    await broadcastToActiveTabs({ type: MESSAGE_TYPES.START_SCREENSAVER });
    return { ok: true, mode: 'tab_overlay', count: 1 };
  }

  let displays = [];
  try {
    if (chrome.system && chrome.system.display && chrome.system.display.getInfo) {
      const raw = await chrome.system.display.getInfo();
      displays = (raw || []).filter((d) => d && d.isEnabled !== false && d.bounds);
      displays.sort((a, b) => {
        if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) return a.isPrimary ? -1 : 1;
        return (a.bounds.left || 0) - (b.bounds.left || 0);
      });
    }
  } catch (err) {
    console.warn('[NightOwl] system.display.getInfo failed, falling back to single window:', err);
  }

  const targets = displays.length > 0 ? displays : [null];
  const createdIds = [];

  for (let i = 0; i < targets.length; i++) {
    const disp = targets[i];
    const sceneIdx = i % 4;
    const url = chrome.runtime.getURL(
      `screensaver/screensaver.html?scene=${sceneIdx}&display=${i + 1}&total=${targets.length}`
    );
    const createOpts = {
      url,
      type: 'popup',
      focused: i === 0,
    };
    if (disp && disp.bounds) {
      createOpts.left = Math.round(disp.bounds.left);
      createOpts.top = Math.round(disp.bounds.top);
      createOpts.width = Math.max(480, Math.min(1080, Math.round(disp.bounds.width * 0.75)));
      createOpts.height = Math.max(360, Math.min(720, Math.round(disp.bounds.height * 0.75)));
    }
    try {
      const win = await chrome.windows.create(createOpts);
      if (win && typeof win.id === 'number') {
        createdIds.push(win.id);
        try {
          await chrome.windows.update(win.id, { state: 'fullscreen', focused: i === 0 });
        } catch (_fsErr) {
          // Keep maximized popup if OS blocks fullscreen on a secondary display
          try {
            await chrome.windows.update(win.id, { state: 'maximized' });
          } catch (_maxErr) {
            // Ignore
          }
        }
      }
    } catch (err) {
      console.error('[NightOwl] Failed to create screensaver window on display', i, err);
    }
  }

  if (createdIds.length === 0) {
    await broadcastToActiveTabs({ type: MESSAGE_TYPES.START_SCREENSAVER });
    return { ok: true, mode: 'tab_overlay', count: 1 };
  }

  await writeScreensaverWindowIds(createdIds);
  return { ok: true, mode: 'multi_window', count: createdIds.length };
}

chrome.windows.onRemoved.addListener(async (removedWinId) => {
  if (screensaverClosingAll) return;
  try {
    const ids = await readScreensaverWindowIds();
    if (ids.includes(removedWinId)) {
      await closeAllScreensaverWindows();
    }
  } catch (_err) {
    // Ignore
  }
});

// ---------------------------------------------------------------------------
// Action Dispatcher
// ---------------------------------------------------------------------------

async function handleAction(action, payload = {}, nowMs = Date.now()) {
  const state = await loadState(nowMs);
  let { settings, usage, runtime } = state;

  switch (action) {
    case ACTIONS.RESET_BREAK: {
      runtime = Brain.handleBreakReset(runtime, settings, nowMs);
      await saveState({ runtime });
      await syncAlarms(settings, runtime, nowMs);
      return { ok: true, runtime };
    }

    case ACTIONS.SNOOZE_BREAK: {
      runtime = Brain.handleBreakSnooze(runtime, settings, nowMs);
      await saveState({ runtime });
      await syncAlarms(settings, runtime, nowMs);
      return { ok: true, runtime };
    }

    case ACTIONS.DISMISS_EVENT: {
      runtime = Object.assign({}, runtime, { activeEvent: null });
      await saveState({ runtime });
      await syncBadge(settings, usage, runtime, nowMs);
      return { ok: true, runtime };
    }

    case ACTIONS.BEDTIME_SLEEP: {
      if (runtime.activeEvent && runtime.activeEvent.kind === 'bedtime' && runtime.activeEvent.isPreview) {
        runtime = Object.assign({}, runtime, { activeEvent: null });
        await saveState({ runtime });
        await syncBadge(settings, usage, runtime, nowMs);
        return { ok: true, isPreview: true, runtime };
      }
      runtime = Brain.handleBedtimeSleep(runtime, settings, nowMs);
      await saveState({ runtime });
      await syncAlarms(settings, runtime, nowMs);
      await syncBadge(settings, usage, runtime, nowMs);
      return { ok: true, runtime };
    }

    case ACTIONS.BEDTIME_SNOOZE: {
      if (runtime.activeEvent && runtime.activeEvent.kind === 'bedtime' && runtime.activeEvent.isPreview) {
        runtime = Object.assign({}, runtime, { activeEvent: null });
        await saveState({ runtime });
        await syncBadge(settings, usage, runtime, nowMs);
        return { ok: true, isPreview: true, runtime };
      }
      const res = Brain.handleBedtimeSnooze(runtime, settings, nowMs);
      runtime = res.runtime;
      await saveState({ runtime });
      await syncAlarms(settings, runtime, nowMs);
      await syncBadge(settings, usage, runtime, nowMs);
      return { ok: res.snoozed, reason: res.reason || null, runtime };
    }

    case ACTIONS.TEST_BEDTIME: {
      const preview = Brain.createBedtimePreviewEvent(settings, nowMs);
      runtime = Object.assign({}, runtime, { activeEvent: preview });
      await saveState({ runtime });
      await syncBadge(settings, usage, runtime, nowMs);
      await createEventNotification(preview, settings);
      await playHoot(settings, false);
      return { ok: true, event: preview, runtime };
    }

    case ACTIONS.TEST_FLIGHT: {
      await broadcastToActiveTabs({ type: MESSAGE_TYPES.TRIGGER_FLIGHT_LOCAL });
      return { ok: true };
    }

    case ACTIONS.START_SCREENSAVER: {
      return await launchMultiMonitorScreensaver();
    }

    case ACTIONS.CLOSE_SCREENSAVER: {
      return await closeAllScreensaverWindows();
    }

    case ACTIONS.SHOW_SUMMARY: {
      const summary = Brain.buildDailySummary(runtime, settings, nowMs);
      runtime = Object.assign({}, runtime, { activeEvent: summary });
      await saveState({ runtime });
      return { ok: true, summary, runtime };
    }

    case ACTIONS.TOGGLE_DND: {
      const nextDnd = typeof payload.dnd === 'boolean' ? payload.dnd : !settings.dnd;
      settings = Shared.sanitizeSettings({ dnd: nextDnd }, settings);
      await saveState({ settings });
      await syncBadge(settings, usage, runtime, nowMs);
      return { ok: true, settings };
    }

    case ACTIONS.ADD_TIMER: {
      let atMs = Number(payload.at);
      if (!Number.isFinite(atMs) && Number.isFinite(Number(payload.minutes))) {
        atMs = nowMs + Math.max(1, Number(payload.minutes)) * 60 * 1000;
      }
      const res = Brain.handleAddTimer(runtime, atMs, payload.note || '', nowMs, {
        isPomodoro: Boolean(payload.isPomodoro),
      });
      if (!res.ok) return { ok: false, reason: res.reason };
      runtime = res.runtime;
      await saveState({ runtime });
      await syncAlarms(settings, runtime, nowMs);
      return { ok: true, timer: res.timer, runtime };
    }

    case ACTIONS.CANCEL_TIMER: {
      runtime = Brain.handleCancelTimer(runtime, payload.timerId || payload.id);
      await saveState({ runtime });
      await syncAlarms(settings, runtime, nowMs);
      return { ok: true, runtime };
    }

    case ACTIONS.PLAY_HOOT: {
      const force = payload.force !== false;
      const audioRes = await playHoot(settings, force);
      return Object.assign({ ok: true }, audioRes);
    }

    case ACTIONS.SYNC_ALL_SITES_SCRIPT: {
      if (typeof payload.allSitesEnabled === 'boolean') {
        settings = Shared.sanitizeSettings({ allSitesEnabled: payload.allSitesEnabled }, settings);
        await saveState({ settings });
      }
      const syncRes = await syncAllSitesScript(settings);
      return Object.assign({ ok: true }, syncRes);
    }

    case ACTIONS.REQUEST_REFRESH: {
      await broadcastToAllTabs({ type: MESSAGE_TYPES.REQUEST_REFRESH });
      return { ok: true };
    }

    case ACTIONS.OPEN_OPTIONS: {
      await chrome.runtime.openOptionsPage();
      return { ok: true };
    }

    case ACTIONS.RESET_ALL_DATA: {
      const defaultSettings = Shared.createDefaultSettings();
      const defaultUsage = Shared.createDefaultUsage();
      const defaultRuntime = Shared.createDefaultRuntime(nowMs, defaultSettings.sleep.wakeTime);
      await chrome.storage.local.clear();
      await saveState({
        settings: defaultSettings,
        usage: defaultUsage,
        runtime: defaultRuntime,
      });
      await syncAllSitesScript(defaultSettings);
      await syncAlarms(defaultSettings, defaultRuntime, nowMs);
      await syncBadge(defaultSettings, defaultUsage, defaultRuntime, nowMs);
      return {
        ok: true,
        settings: defaultSettings,
        usage: defaultUsage,
        runtime: defaultRuntime,
      };
    }

    default:
      return { ok: false, error: `Unknown action: ${String(action)}` };
  }
}

// ---------------------------------------------------------------------------
// Top-level Synchronous MV3 Event Listeners
// ---------------------------------------------------------------------------

try {
  chrome.idle.setDetectionInterval(300);
} catch (_ignored) {
  // Handled again in onInstalled/onStartup
}

chrome.runtime.onInstalled.addListener(async () => {
  try {
    chrome.idle.setDetectionInterval(300);
    const nowMs = Date.now();
    const state = await loadState(nowMs);
    await saveState(state);
    await syncAllSitesScript(state.settings);
    await runReconcile(nowMs, { isUserActive: true });
    if (state.settings && state.settings.enabled) {
      await injectIntoOpenTabs(AI_HOST_PATTERNS);
    }
  } catch (err) {
    console.error('[NightOwl] onInstalled failed:', err);
  }
});

chrome.runtime.onStartup.addListener(async () => {
  try {
    chrome.idle.setDetectionInterval(300);
    const nowMs = Date.now();
    const state = await loadState(nowMs);
    await syncAllSitesScript(state.settings);
    await runReconcile(nowMs, { isUserActive: true });
  } catch (err) {
    console.error('[NightOwl] onStartup failed:', err);
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!alarm || !alarm.name || !alarm.name.startsWith('nightowl-')) return;
  try {
    await runReconcile(Date.now(), { isUserActive: false });
  } catch (err) {
    console.error('[NightOwl] onAlarm failed:', err);
  }
});

chrome.idle.onStateChanged.addListener(async (newState) => {
  try {
    const nowMs = Date.now();
    const state = await loadState(nowMs);
    const runtime = Brain.handleIdleStateChange(state.runtime, state.settings, newState, nowMs);
    await saveState({ runtime });
    await syncAlarms(state.settings, runtime, nowMs);
  } catch (err) {
    console.error('[NightOwl] idle.onStateChanged failed:', err);
  }
});

chrome.notifications.onButtonClicked.addListener(async (notificationId, buttonIndex) => {
  try {
    await chrome.notifications.clear(notificationId);
    if (notificationId.startsWith('nightowl-bedtime-preview-')) {
      await handleAction(ACTIONS.DISMISS_EVENT);
    } else if (notificationId.startsWith('nightowl-bedtime-')) {
      if (buttonIndex === 0) {
        await handleAction(ACTIONS.BEDTIME_SLEEP);
      } else if (buttonIndex === 1) {
        await handleAction(ACTIONS.BEDTIME_SNOOZE);
      }
    } else if (notificationId.startsWith('nightowl-break-')) {
      if (buttonIndex === 0) {
        await handleAction(ACTIONS.RESET_BREAK);
      } else if (buttonIndex === 1) {
        await handleAction(ACTIONS.SNOOZE_BREAK);
      }
    }
  } catch (err) {
    console.error('[NightOwl] notifications.onButtonClicked failed:', err);
  }
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  try {
    await chrome.notifications.clear(notificationId);
    if (notificationId.startsWith('nightowl-timer-') || notificationId.startsWith('nightowl-week-') || notificationId.startsWith('nightowl-reset-')) {
      await handleAction(ACTIONS.DISMISS_EVENT);
    }
  } catch (err) {
    console.error('[NightOwl] notifications.onClicked failed:', err);
  }
});

chrome.permissions.onRemoved.addListener(async () => {
  try {
    const state = await loadState(Date.now());
    await syncAllSitesScript(state.settings);
  } catch (err) {
    console.error('[NightOwl] permissions.onRemoved failed:', err);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;
  if (message.type === MESSAGE_TYPES.OFFSCREEN_PLAY_HOOT) return false;

  (async () => {
    const nowMs = Date.now();
    try {
      switch (message.type) {
        case MESSAGE_TYPES.GET_STATE: {
          const state = await loadState(nowMs);
          const allSitesGranted = await chrome.permissions.contains({ origins: ALL_SITES_ORIGINS });
          sendResponse({
            ok: true,
            settings: state.settings,
            usage: state.usage,
            runtime: state.runtime,
            allSitesGranted,
            nowMs,
          });
          return;
        }

        case MESSAGE_TYPES.UPDATE_SETTINGS: {
          const state = await loadState(nowMs);
          const patch = message.patch || message.settings || {};
          const nextSettings = Shared.sanitizeSettings(patch, state.settings);
          let nextRuntime = state.runtime;

          // If break interval changed, re-anchor next break cleanly
          if (patch.breakIntervalMin !== undefined && patch.breakIntervalMin !== state.settings.breakIntervalMin) {
            nextRuntime = Brain.handleBreakReset(nextRuntime, nextSettings, nowMs);
          }

          // If sleep schedule times or enablement changed, reset tonight's firing guard
          if (patch.sleep && typeof patch.sleep === 'object') {
            const prevSleep = state.settings.sleep || {};
            const nextSleep = nextSettings.sleep || {};
            const scheduleChanged =
              prevSleep.bedtime !== nextSleep.bedtime ||
              prevSleep.weekendBedtime !== nextSleep.weekendBedtime ||
              prevSleep.useWeekendSchedule !== nextSleep.useWeekendSchedule ||
              prevSleep.wakeTime !== nextSleep.wakeTime ||
              prevSleep.enabled !== nextSleep.enabled;
            if (scheduleChanged) {
              nextRuntime = Object.assign({}, nextRuntime, {
                bedtimeState: {
                  dismissedDayKey: null,
                  snoozeCount: 0,
                  snoozeUntil: null,
                  lastFiredAt: null,
                  preRemindedDayKey: null,
                },
              });
            }
          }

          await saveState({ settings: nextSettings, runtime: nextRuntime });
          if (patch.allSitesEnabled !== undefined || patch.enabled !== undefined) {
            await syncAllSitesScript(nextSettings);
          }
          await syncAlarms(nextSettings, nextRuntime, nowMs);
          await syncBadge(nextSettings, state.usage, nextRuntime, nowMs);
          sendResponse({ ok: true, settings: nextSettings, runtime: nextRuntime });
          return;
        }

        case MESSAGE_TYPES.USAGE_REPORT: {
          const state = await loadState(nowMs);
          const sanitized = Shared.sanitizeUsageSnapshot(message.snapshot, nowMs);
          if (!sanitized) {
            sendResponse({ ok: false, error: 'invalid_snapshot' });
            return;
          }

          const nextUsage = Object.assign({}, state.usage);
          const prev = nextUsage[sanitized.platform];
          const preservePreviousData =
            sanitized.quality === 'unavailable' &&
            !sanitized.fiveHour &&
            !sanitized.sevenDay &&
            prev &&
            (prev.quality === 'dom_sync' || prev.quality === 'exact_api') &&
            (nowMs - (prev.updatedAt || 0) < 12 * 3600 * 1000) &&
            !(message.snapshot && message.snapshot.forceReplace);

          if (!preservePreviousData) {
            nextUsage[sanitized.platform] = sanitized;
          }

          const nextRuntime = Object.assign({}, state.runtime);
          if (!(message.snapshot && message.snapshot.passive)) {
            nextRuntime.lastActivePlatform = sanitized.platform;
          }

          const reconciled = Brain.reconcileTick(
            { settings: state.settings, usage: nextUsage, runtime: nextRuntime },
            nowMs,
            { isUserActive: true }
          );

          await saveState({ usage: nextUsage, runtime: reconciled.runtime });
          await syncAlarms(state.settings, reconciled.runtime, nowMs);
          await syncBadge(state.settings, nextUsage, reconciled.runtime, nowMs);
          if (reconciled.events.length > 0) {
            await dispatchEvents(reconciled.events, state.settings);
          }
          sendResponse({ ok: true, usage: nextUsage, runtime: reconciled.runtime });
          return;
        }

        case MESSAGE_TYPES.PING_ACTIVITY: {
          const state = await loadState(nowMs);
          let nextRuntime = Brain.recordActivityHeartbeat(
            state.runtime,
            state.settings,
            {
              platform: message.platform || null,
              deltaSec: message.deltaSec || 0,
              promptIncrement: message.promptIncrement || 0,
            },
            nowMs
          );
          const reconciled = Brain.reconcileTick(
            { settings: state.settings, usage: state.usage, runtime: nextRuntime },
            nowMs,
            { isUserActive: true }
          );
          await saveState({ runtime: reconciled.runtime });
          await syncAlarms(state.settings, reconciled.runtime, nowMs);
          await syncBadge(state.settings, state.usage, reconciled.runtime, nowMs);
          if (reconciled.events.length > 0) {
            await dispatchEvents(reconciled.events, state.settings);
          }
          sendResponse({ ok: true, runtime: reconciled.runtime });
          return;
        }

        case MESSAGE_TYPES.TRIGGER_ACTION: {
          const result = await handleAction(message.action, message.payload || {}, nowMs);
          sendResponse(result);
          return;
        }

        default:
          sendResponse({ ok: false, error: `Unhandled message type: ${String(message.type)}` });
      }
    } catch (err) {
      console.error('[NightOwl] onMessage error:', err);
      sendResponse({ ok: false, error: String(err) });
    }
  })();

  return true;
});
