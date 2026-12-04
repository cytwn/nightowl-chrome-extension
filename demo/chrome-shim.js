/**
 * Interactive Chrome Extension API Shim for local NightOwl Demo.
 * Runs the REAL shared/, background/brain.js, content/owl-*, popup/, and options/ code live.
 */
(function (root) {
  'use strict';

  const Shared = root.NightOwlShared;
  const Brain = root.NightOwlBrain;
  const ACTIONS = Shared.ACTIONS;
  const MESSAGE_TYPES = Shared.MESSAGE_TYPES;

  const now0 = Date.now();
  const state = {
    settings: Shared.sanitizeSettings({
      enabled: true,
      dnd: false,
      soundEnabled: true,
      soundVolume: 0.65,
      owlSize: 130,
      edgeAutoHide: true,
      allSitesEnabled: true,
      generalDisplayMode: 'auto',
      sleep: {
        enabled: true,
        bedtime: '23:00',
        useWeekendSchedule: true,
        weekendBedtime: '00:30',
        wakeTime: '05:00',
        preRemindMin: 15,
        repeatIntervalMin: 30,
        snoozeMin: 15,
        maxSnoozes: 2,
      },
    }),
    usage: {
      claude: {
        platform: 'claude',
        accountKey: 'demo-claude',
        accountLabel: '個人（Max）',
        quality: 'exact_api',
        fiveHour: { pctUsed: 22, resetsAt: now0 + (2 * 3600 + 38 * 60) * 1000 },
        sevenDay: { pctUsed: 34, resetsAt: now0 + 3 * 86400 * 1000 },
        updatedAt: now0 - 45000,
        sessionPromptsToday: 14,
        note: null,
      },
      codex: {
        platform: 'codex',
        accountKey: 'demo-codex',
        accountLabel: 'Plus（Codex）',
        quality: 'exact_api',
        fiveHour: { pctUsed: 44, resetsAt: now0 + (3 * 3600 + 12 * 60) * 1000 },
        sevenDay: { pctUsed: 58, resetsAt: now0 + 4 * 86400 * 1000 },
        updatedAt: now0 - 120000,
        sessionPromptsToday: 9,
        note: null,
      },
      gemini: {
        platform: 'gemini',
        accountKey: 'demo-gemini',
        accountLabel: 'AI Pro',
        quality: 'dom_sync',
        fiveHour: { pctUsed: 76, resetsAt: now0 + (1 * 3600 + 50 * 60) * 1000 },
        sevenDay: { pctUsed: 78, resetsAt: now0 + 2 * 86400 * 1000 },
        updatedAt: now0 - 240000,
        sessionPromptsToday: 11,
        note: null,
      },
    },
    runtime: Object.assign(
      Shared.createDefaultRuntime(now0, '05:00'),
      {
        openStartedAt: now0 - (2 * 3600 + 18 * 60) * 1000,
        activeSecToday: 12300,
        awayBreaksToday: 3,
        lastActivePlatform: 'codex',
        breakAnchorAt: now0 - 18 * 60 * 1000,
        breakNextAt: now0 + 42 * 60 * 1000,
        dailyStats: {
          platformSec: { codex: 4800, gemini: 2100, claude: 3000 },
          generalSec: 2400,
          prompts: { codex: 14, gemini: 6, claude: 8 },
          timersCompleted: 2,
          pomodorosCompleted: 1,
          lastHeartbeatAt: now0,
          isSystemIdle: false,
        },
        timers: [
          { id: 'demo-t1', at: now0 + 8 * 60 * 1000 + 38000, note: '準備開會', isPomodoro: false },
        ],
      }
    ),
  };

  let allSitesGranted = true;
  const storageListeners = new Set();
  const messageListeners = new Set();
  const permAddedListeners = new Set();
  const permRemovedListeners = new Set();
  const demoCallbacks = {
    onOpenOptions: null,
    onDemoNotice: null,
  };

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function emitStorageChanges(changes) {
    for (const fn of Array.from(storageListeners)) {
      try {
        fn(clone(changes), 'local');
      } catch (err) {
        console.warn('[DemoShim] storage listener error:', err);
      }
    }
  }

  function emitRuntimeMessage(msg) {
    for (const fn of Array.from(messageListeners)) {
      try {
        fn(clone(msg), {}, () => {});
      } catch (err) {
        console.warn('[DemoShim] message listener error:', err);
      }
    }
  }

  function commitState(patch) {
    const changes = {};
    if (patch.settings) {
      const oldVal = clone(state.settings);
      state.settings = clone(patch.settings);
      changes.settings = { oldValue: oldVal, newValue: clone(state.settings) };
    }
    if (patch.usage) {
      const oldVal = clone(state.usage);
      state.usage = clone(patch.usage);
      changes.usage = { oldValue: oldVal, newValue: clone(state.usage) };
    }
    if (patch.runtime) {
      const oldVal = clone(state.runtime);
      state.runtime = clone(patch.runtime);
      changes.runtime = { oldValue: oldVal, newValue: clone(state.runtime) };
    }
    if (Object.keys(changes).length > 0) {
      emitStorageChanges(changes);
    }
  }

  function playRealHoot(force) {
    if (!force && (!state.settings.soundEnabled || state.settings.dnd)) return;
    try {
      const audio = new Audio('/assets/sounds/hoot.wav');
      audio.volume = Math.max(0, Math.min(1, Number(state.settings.soundVolume ?? 0.7)));
      audio.play().catch(() => {});
    } catch (_e) {}
  }

  function notifyDemo(text) {
    if (typeof demoCallbacks.onDemoNotice === 'function') {
      demoCallbacks.onDemoNotice(text);
    }
  }

  async function handleAction(action, payload = {}) {
    const nowMs = Date.now();
    switch (action) {
      case ACTIONS.RESET_BREAK: {
        const nextRt = Brain.handleBreakReset(state.runtime, state.settings, nowMs);
        commitState({ runtime: nextRt });
        notifyDemo('已重新計算休息時間');
        return { ok: true, runtime: clone(state.runtime) };
      }
      case ACTIONS.SNOOZE_BREAK: {
        const nextRt = Brain.handleBreakSnooze(state.runtime, state.settings, nowMs);
        commitState({ runtime: nextRt });
        notifyDemo('休息提醒已延後 10 分鐘');
        return { ok: true, runtime: clone(state.runtime) };
      }
      case ACTIONS.DISMISS_EVENT: {
        const nextRt = clone(state.runtime);
        nextRt.activeEvent = null;
        commitState({ runtime: nextRt });
        return { ok: true, runtime: clone(state.runtime) };
      }
      case ACTIONS.BEDTIME_SLEEP: {
        const nextRt = Brain.handleBedtimeSleep(state.runtime, state.settings, nowMs);
        commitState({ runtime: nextRt });
        notifyDemo('晚安！睡覺提醒已收合');
        return { ok: true, runtime: clone(state.runtime) };
      }
      case ACTIONS.BEDTIME_SNOOZE: {
        const res = Brain.handleBedtimeSnooze(state.runtime, state.settings, nowMs);
        commitState({ runtime: res.runtime });
        notifyDemo(`睡覺提醒已延後 ${state.settings.sleep.snoozeMin || 15} 分鐘`);
        return { ok: res.snoozed, runtime: clone(state.runtime) };
      }
      case ACTIONS.TEST_BEDTIME: {
        const ev = Brain.createBedtimePreviewEvent(state.settings, nowMs);
        const nextRt = clone(state.runtime);
        nextRt.activeEvent = ev;
        commitState({ runtime: nextRt });
        playRealHoot(false);
        notifyDemo(`已觸發睡覺提醒預覽（排程 ${ev.bedtimeStr}）`);
        return { ok: true, event: ev, runtime: clone(state.runtime) };
      }
      case ACTIONS.TEST_FLIGHT: {
        playRealHoot(false);
        emitRuntimeMessage({ type: MESSAGE_TYPES.TRIGGER_FLIGHT_LOCAL });
        notifyDemo('貓頭鷹起飛巡航中！');
        return { ok: true };
      }
      case ACTIONS.START_SCREENSAVER: {
        emitRuntimeMessage({ type: MESSAGE_TYPES.START_SCREENSAVER });
        notifyDemo('已開啟貓頭鷹星空螢幕保護模式（按 Esc 或點擊畫面即可結束）');
        return { ok: true };
      }
      case ACTIONS.SHOW_SUMMARY: {
        const summary = Brain.buildDailySummary(state.runtime, state.settings, nowMs);
        const nextRt = clone(state.runtime);
        nextRt.activeEvent = summary;
        commitState({ runtime: nextRt });
        return { ok: true, summary, runtime: clone(state.runtime) };
      }
      case ACTIONS.TOGGLE_DND: {
        const nextDnd = typeof payload.dnd === 'boolean' ? payload.dnd : !state.settings.dnd;
        const nextSt = Shared.sanitizeSettings({ dnd: nextDnd }, state.settings);
        commitState({ settings: nextSt });
        notifyDemo(nextDnd ? '已開啟勿擾模式' : '已關閉勿擾模式');
        return { ok: true, settings: clone(state.settings) };
      }
      case ACTIONS.ADD_TIMER: {
        let atMs = Number(payload.at);
        if (!Number.isFinite(atMs) && Number.isFinite(Number(payload.minutes))) {
          atMs = nowMs + Math.max(1, Number(payload.minutes)) * 60 * 1000;
        }
        const res = Brain.handleAddTimer(state.runtime, atMs, payload.note || '', nowMs, {
          isPomodoro: Boolean(payload.isPomodoro),
        });
        if (!res.ok) return { ok: false, reason: res.reason };
        commitState({ runtime: res.runtime });
        notifyDemo(`已新增計時器：${res.timer.note || '定時提醒'}`);
        return { ok: true, timer: res.timer, runtime: clone(state.runtime) };
      }
      case ACTIONS.CANCEL_TIMER: {
        const nextRt = Brain.handleCancelTimer(state.runtime, payload.timerId || payload.id);
        commitState({ runtime: nextRt });
        notifyDemo('已取消計時器');
        return { ok: true, runtime: clone(state.runtime) };
      }
      case ACTIONS.PLAY_HOOT: {
        playRealHoot(true);
        notifyDemo('正在播放真實橫斑林鴞咕咕聲（CC BY-SA 4.0）');
        return { ok: true };
      }
      case ACTIONS.SYNC_ALL_SITES_SCRIPT: {
        if (typeof payload.allSitesEnabled === 'boolean') {
          const nextSt = Shared.sanitizeSettings({ allSitesEnabled: payload.allSitesEnabled }, state.settings);
          commitState({ settings: nextSt });
        }
        return { ok: true, granted: allSitesGranted, registered: allSitesGranted && state.settings.allSitesEnabled };
      }
      case ACTIONS.REQUEST_REFRESH: {
        const nextUsage = clone(state.usage);
        for (const k of ['claude', 'codex', 'gemini']) {
          if (nextUsage[k]) nextUsage[k].updatedAt = nowMs;
        }
        commitState({ usage: nextUsage });
        notifyDemo('已模擬重新同步各平台用量');
        return { ok: true };
      }
      case ACTIONS.OPEN_OPTIONS: {
        if (typeof demoCallbacks.onOpenOptions === 'function') {
          demoCallbacks.onOpenOptions();
        }
        return { ok: true };
      }
      case ACTIONS.RESET_ALL_DATA: {
        const nextSt = Shared.createDefaultSettings();
        const nextRt = Object.assign(Shared.createDefaultRuntime(nowMs, nextSt.sleep.wakeTime), {
          openStartedAt: nowMs - 3600000,
          awayBreaksToday: 1,
          lastActivePlatform: 'claude',
          breakNextAt: nowMs + 3600000,
        });
        commitState({ settings: nextSt, runtime: nextRt });
        notifyDemo('已還原預設設定');
        return { ok: true, settings: clone(state.settings), usage: clone(state.usage), runtime: clone(state.runtime) };
      }
      default:
        return { ok: false, error: `Unknown action: ${action}` };
    }
  }

  const chromeShim = {
    runtime: {
      getURL(path) {
        const clean = String(path || '').replace(/^\/+/, '');
        return `/${clean}`;
      },
      async sendMessage(message) {
        const nowMs = Date.now();
        if (!message || typeof message !== 'object') return { ok: false };
        switch (message.type) {
          case MESSAGE_TYPES.GET_STATE:
            return {
              ok: true,
              settings: clone(state.settings),
              usage: clone(state.usage),
              runtime: clone(state.runtime),
              allSitesGranted,
              nowMs,
            };
          case MESSAGE_TYPES.UPDATE_SETTINGS: {
            const patch = message.patch || message.settings || {};
            const nextSt = Shared.sanitizeSettings(patch, state.settings);
            let nextRt = clone(state.runtime);
            if (patch.breakIntervalMin !== undefined && patch.breakIntervalMin !== state.settings.breakIntervalMin) {
              nextRt = Brain.handleBreakReset(nextRt, nextSt, nowMs);
            }
            commitState({ settings: nextSt, runtime: nextRt });
            return { ok: true, settings: clone(state.settings), runtime: clone(state.runtime) };
          }
          case MESSAGE_TYPES.PING_ACTIVITY: {
            const nextRt = Brain.recordActivityHeartbeat(
              state.runtime,
              state.settings,
              {
                platform: message.platform || null,
                deltaSec: message.deltaSec || 0,
                promptIncrement: message.promptIncrement || 0,
              },
              nowMs
            );
            commitState({ runtime: nextRt });
            return { ok: true, runtime: clone(state.runtime) };
          }
          case MESSAGE_TYPES.TRIGGER_ACTION:
            return handleAction(message.action, message.payload || {});
          default:
            return { ok: true };
        }
      },
      onMessage: {
        addListener(fn) { messageListeners.add(fn); },
        removeListener(fn) { messageListeners.delete(fn); },
      },
      openOptionsPage() {
        if (typeof demoCallbacks.onOpenOptions === 'function') {
          demoCallbacks.onOpenOptions();
        }
        return Promise.resolve();
      },
    },
    storage: {
      local: {
        async get(keys) {
          if (!keys) return clone(state);
          const list = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(keys));
          const out = {};
          for (const k of list) {
            if (k in state) out[k] = clone(state[k]);
          }
          return out;
        },
        async set(obj) {
          commitState(obj);
        },
      },
      onChanged: {
        addListener(fn) { storageListeners.add(fn); },
        removeListener(fn) { storageListeners.delete(fn); },
      },
    },
    permissions: {
      async contains() {
        return allSitesGranted;
      },
      async request() {
        allSitesGranted = true;
        for (const fn of permAddedListeners) { try { fn(); } catch (_e) {} }
        notifyDemo('已模擬授與「所有 Chrome 網頁」選用權限');
        return true;
      },
      async remove() {
        allSitesGranted = false;
        for (const fn of permRemovedListeners) { try { fn(); } catch (_e) {} }
        notifyDemo('已模擬撤銷「所有 Chrome 網頁」選用權限');
        return true;
      },
      onAdded: { addListener(fn) { permAddedListeners.add(fn); } },
      onRemoved: { addListener(fn) { permRemovedListeners.add(fn); } },
    },
    tabs: {
      async create({ url }) {
        notifyDemo(`演示模式：正式版會開啟 ${url}`);
        return { id: 1, url };
      },
    },
  };

  root.chrome = chromeShim;
  root.__nightowlChrome = chromeShim;
  root.NightOwlDemoControl = {
    setCallbacks(cbs) {
      Object.assign(demoCallbacks, cbs);
    },
    setActivePlatform(pid) {
      if (!['claude', 'codex', 'gemini'].includes(pid)) return;
      const nextRt = clone(state.runtime);
      const nextSt = clone(state.settings);
      nextSt.generalDisplayMode = 'auto';
      nextSt.hiddenHosts = [];
      nextSt.enabled = true;
      nextRt.lastActivePlatform = pid;
      commitState({ settings: nextSt, runtime: nextRt });
      const snap = state.usage[pid];
      const fiveLeft = snap && snap.fiveHour ? Math.round(100 - snap.fiveHour.pctUsed) : '?';
      const wkUsed = snap && snap.sevenDay ? Math.round(snap.sevenDay.pctUsed) : '?';
      const names = { claude: 'Claude (CL)', codex: 'GPT Codex (CX)', gemini: 'Gemini (GM)' };
      notifyDemo(`已切換至 ${names[pid]}：週用量 ${wkUsed}%｜5h 電池剩 ${fiveLeft}%`);
    },
    setWeeklyUsedForCurrent(weekPctUsed) {
      const pid = state.runtime.lastActivePlatform || 'claude';
      const nextUsage = clone(state.usage);
      if (!nextUsage[pid]) return;
      nextUsage[pid].sevenDay = {
        pctUsed: weekPctUsed,
        resetsAt: Date.now() + 3 * 86400 * 1000,
      };
      nextUsage[pid].updatedAt = Date.now();
      commitState({ usage: nextUsage });
      const tierLabel = weekPctUsed > 95 ? '紅＋金光暈' : (weekPctUsed > 70 ? '紅色' : (weekPctUsed > 40 ? '橘色' : '海軍藍'));
      notifyDemo(`已設定目前平台「週用量 ${weekPctUsed}%」→ 貓頭鷹毛色變為「${tierLabel}」（5h 電池不變）`);
    },
    setFiveHourLeftForCurrent(fiveLeftPct) {
      const pid = state.runtime.lastActivePlatform || 'claude';
      const nextUsage = clone(state.usage);
      if (!nextUsage[pid]) return;
      nextUsage[pid].fiveHour = {
        pctUsed: Math.max(0, Math.min(100, 100 - fiveLeftPct)),
        resetsAt: Date.now() + (2 * 3600 + 30 * 60) * 1000,
      };
      nextUsage[pid].updatedAt = Date.now();
      commitState({ usage: nextUsage });
      notifyDemo(`已設定目前平台「5 小時剩餘 ${fiveLeftPct}%」→ 僅更新右腳小電池（毛色不變）`);
    },
    getSnapshotSummary() {
      const pid = state.runtime.lastActivePlatform || 'claude';
      const snap = state.usage[pid] || {};
      return {
        pid,
        weekUsed: snap.sevenDay ? Math.round(snap.sevenDay.pctUsed) : null,
        fiveLeft: snap.fiveHour ? Math.round(100 - snap.fiveHour.pctUsed) : null,
      };
    },
    triggerScene(kind) {
      const nowMs = Date.now();
      if (kind === 'flight') {
        return handleAction(ACTIONS.TEST_FLIGHT);
      }
      if (kind === 'bedtime') {
        return handleAction(ACTIONS.TEST_BEDTIME);
      }
      if (kind === 'summary') {
        return handleAction(ACTIONS.SHOW_SUMMARY);
      }
      if (kind === 'screensaver') {
        return handleAction(ACTIONS.START_SCREENSAVER);
      }
      if (kind === 'hoot') {
        return handleAction(ACTIONS.PLAY_HOOT);
      }
      const nextRt = clone(state.runtime);
      if (kind === 'break') {
        nextRt.activeEvent = {
          kind: 'break',
          id: `demo-break-${nowMs}`,
          intervalMin: state.settings.breakIntervalMin || 60,
          createdAt: nowMs,
          autoCloseMs: 60000,
        };
        commitState({ runtime: nextRt });
        playRealHoot(false);
        notifyDemo('已觸發「每小時休息提醒」：貓頭鷹飛一圈後跳出提醒卡片');
      } else if (kind === 'timer') {
        nextRt.activeEvent = {
          kind: 'timer',
          id: `demo-timer-${nowMs}`,
          timerId: 'demo-t1',
          note: '準備開會',
          at: nowMs,
          createdAt: nowMs,
          autoCloseMs: 60000,
        };
        commitState({ runtime: nextRt });
        playRealHoot(false);
        notifyDemo('已觸發「鬧鐘計時提醒」：170px 搖晃鬧鐘貓頭鷹');
      } else if (kind === 'cheer') {
        nextRt.activeEvent = {
          kind: 'five_reset',
          id: `demo-cheer-${nowMs}`,
          platform: state.runtime.lastActivePlatform || 'claude',
          at: nowMs,
          createdAt: nowMs,
          autoCloseMs: 45000,
        };
        commitState({ runtime: nextRt });
        playRealHoot(false);
        notifyDemo('已觸發「5 小時額度滿血復活」歡呼動畫！');
      }
    },
  };
})(window);
