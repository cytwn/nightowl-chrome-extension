(function (root) {
  'use strict';

  const shared = root.NightOwlShared || {};
  const constants = shared.constants || (typeof require === 'function' ? require('../shared/constants.js') : {});
  const utils = shared.scheduleUtils || (typeof require === 'function' ? require('../shared/schedule-utils.js') : {});
  const schema = shared.storageSchema || (typeof require === 'function' ? require('../shared/storage-schema.js') : {});
  const i18n = root.NightOwlI18n || shared.i18n || (typeof require === 'function' ? require('../shared/i18n.js') : null);

  const EVENT_PRIORITY = {
    bedtime: 6,
    timer: 5,
    break: 4,
    week_level: 3,
    five_reset: 2,
    pre_bedtime: 1,
    summary: 0,
  };

  const THRESHOLDS = constants.THRESHOLDS || {
    WEEK_ALERTS: [70, 95],
    BREAK_SNOOZE_MIN: 10,
    BREAK_LATE_SEC: 120,
    RESET_FRESH_SEC: 600,
    MAX_TIMERS: 3,
  };

  function cloneRuntime(runtime) {
    return JSON.parse(JSON.stringify(runtime));
  }

  /**
   * Roll over daily runtime counters when local logical dayKey changes at wakeTime.
   */
  function rollDayIfNeeded(runtime, settings, nowMs) {
    const wakeTime = (settings && settings.sleep && settings.sleep.wakeTime) || '05:00';
    const currentKey = utils.getDayKey(nowMs, wakeTime);
    if (runtime.dayKey === currentKey) return false;

    runtime.dayKey = currentKey;
    runtime.openStartedAt = null;
    runtime.activeSecToday = 0;
    runtime.awayBreaksToday = 0;
    runtime.breakAnchorAt = null;
    runtime.breakNextAt = null;
    runtime.breakSnoozeUntil = null;
    runtime.idleAwayCounted = true;
    runtime.dailyStats = schema.createDefaultDailyStats
      ? schema.createDefaultDailyStats()
      : {
        platformSec: { codex: 0, gemini: 0, claude: 0 },
        generalSec: 0,
        prompts: { codex: 0, gemini: 0, claude: 0 },
        timersCompleted: 0,
        pomodorosCompleted: 0,
        lastHeartbeatAt: null,
        isSystemIdle: false,
      };

    if (runtime.bedtimeState && runtime.bedtimeState.dismissedDayKey !== currentKey) {
      runtime.bedtimeState.snoozeCount = 0;
      runtime.bedtimeState.snoozeUntil = null;
      runtime.bedtimeState.lastFiredAt = null;
      runtime.bedtimeState.preRemindedDayKey = null;
    }

    return true;
  }

  /**
   * Ensure the daily open clock and hourly break schedule are anchored.
   */
  function ensureSessionClock(runtime, settings, nowMs) {
    if (runtime.openStartedAt === null) {
      runtime.openStartedAt = nowMs;
    }
    const intervalMin = settings ? Number(settings.breakIntervalMin) : 60;
    if (intervalMin > 0) {
      if (runtime.breakAnchorAt === null) {
        runtime.breakAnchorAt = runtime.openStartedAt;
      }
      if (runtime.breakNextAt === null) {
        runtime.breakNextAt = utils.getNextBreakEpoch(runtime.breakAnchorAt, nowMs, intervalMin);
      }
    } else {
      runtime.breakNextAt = null;
      runtime.breakSnoozeUntil = null;
    }
  }

  /**
   * Evaluate 7-day threshold crossings (70%, 95%) and 5-hour reset cheers across all platforms.
   */
  function evaluateUsageEvents(runtime, usage, settings, nowMs) {
    const events = [];
    if (!usage || typeof usage !== 'object') return events;
    const enabled = !settings || settings.enabled !== false;

    const platforms = constants.PLATFORM_ORDER || ['claude', 'codex', 'gemini'];
    for (const pid of platforms) {
      const snap = usage[pid];
      if (!snap || typeof snap !== 'object') continue;

      // 1) Weekly 70% / 95% threshold alerts (once per reset window per platform)
      if (snap.sevenDay) {
        const wkPct = utils.getEffectiveWindowPct(snap.sevenDay, nowMs);
        const resetKey = snap.sevenDay.resetsAt ? String(snap.sevenDay.resetsAt) : (snap.accountLabel || 'default');
        const prev = runtime.alertedThresholds[pid];
        const entry = (prev && prev.resetKey === resetKey)
          ? prev
          : { resetKey, levels: [] };
        runtime.alertedThresholds[pid] = entry;

        if (wkPct !== null) {
          const crossed = THRESHOLDS.WEEK_ALERTS.filter(
            (lv) => wkPct >= lv && !entry.levels.includes(lv)
          );
          if (crossed.length > 0) {
            entry.levels.push(...crossed);
            if (enabled) {
              events.push({
                kind: 'week_level',
                id: `week-${pid}-${Math.max(...crossed)}-${nowMs}`,
                platform: pid,
                level: Math.max(...crossed),
                pct: wkPct,
                resetsAt: snap.sevenDay.resetsAt || null,
                accountLabel: snap.accountLabel || null,
                createdAt: nowMs,
                autoCloseMs: 60000,
              });
            }
          }
        }
      }

      // 2) 5-hour quota reset cheer (only within 10m of reset and if prior usage > 0)
      if (snap.fiveHour && typeof snap.fiveHour.resetsAt === 'number') {
        const resetAt = snap.fiveHour.resetsAt;
        if (nowMs >= resetAt && runtime.lastFiveResetCheer[pid] !== resetAt) {
          runtime.lastFiveResetCheer[pid] = resetAt;
          const freshWindowMs = THRESHOLDS.RESET_FRESH_SEC * 1000;
          if (enabled && (nowMs - resetAt) <= freshWindowMs && snap.fiveHour.pctUsed > 0) {
            events.push({
              kind: 'five_reset',
              id: `five-reset-${pid}-${resetAt}`,
              platform: pid,
              at: resetAt,
              accountLabel: snap.accountLabel || null,
              createdAt: nowMs,
              autoCloseMs: 45000,
            });
          }
        }
      }
    }

    return events;
  }

  /**
   * Main periodic/alarm reconcile step. Pure function: returns { runtime, events }.
   */
  function reconcileTick(state, nowMs = Date.now(), opts = {}) {
    const settings = (state && state.settings) || schema.createDefaultSettings();
    const usage = (state && state.usage) || schema.createDefaultUsage();
    const runtime = cloneRuntime(
      (state && state.runtime) || schema.createDefaultRuntime(nowMs, settings.sleep.wakeTime)
    );
    const isUserActive = opts.isUserActive !== false;
    const events = [];

    rollDayIfNeeded(runtime, settings, nowMs);

    if (isUserActive || runtime.openStartedAt !== null) {
      ensureSessionClock(runtime, settings, nowMs);
    }

    // 1) Hourly break reminder (from anchor every breakIntervalMin; skip late > 2m after sleep)
    const lateMs = THRESHOLDS.BREAK_LATE_SEC * 1000;
    const intervalMin = Number(settings.breakIntervalMin) || 0;
    if (settings.enabled && intervalMin > 0) {
      let wantBreak = false;
      if (runtime.breakNextAt !== null && nowMs >= runtime.breakNextAt) {
        if (nowMs - runtime.breakNextAt <= lateMs) {
          wantBreak = true;
        }
        runtime.breakNextAt = utils.getNextBreakEpoch(
          runtime.breakAnchorAt || nowMs,
          nowMs,
          intervalMin
        );
      }
      if (runtime.breakSnoozeUntil !== null && nowMs >= runtime.breakSnoozeUntil) {
        const snoozeTarget = runtime.breakSnoozeUntil;
        runtime.breakSnoozeUntil = null;
        if (nowMs - snoozeTarget <= lateMs) {
          wantBreak = true;
        }
      }
      if (wantBreak && !settings.dnd) {
        events.push({
          kind: 'break',
          id: `break-${nowMs}`,
          intervalMin,
          createdAt: nowMs,
          autoCloseMs: 60000,
        });
      }
    }

    // 2) Usage threshold & 5-hour reset events
    const usageEvents = evaluateUsageEvents(runtime, usage, settings, nowMs);
    events.push(...usageEvents);

    // 3) Customizable bedtime & pre-bedtime schedule
    const sleep = settings.sleep || schema.createDefaultSleepSettings();
    if (settings.enabled && sleep.enabled) {
      const logicalDate = utils.getLogicalDate(nowMs, sleep.wakeTime);
      const win = utils.getBedtimeWindowForLogicalDate(logicalDate, sleep);
      const bs = runtime.bedtimeState;

      // Pre-bedtime gentle nudge
      if (
        utils.isInPreBedtimeWindow(nowMs, sleep) &&
        bs.preRemindedDayKey !== win.dayKey &&
        bs.dismissedDayKey !== win.dayKey
      ) {
        bs.preRemindedDayKey = win.dayKey;
        if (!settings.dnd) {
          events.push({
            kind: 'pre_bedtime',
            id: `prebed-${win.dayKey}-${nowMs}`,
            dayKey: win.dayKey,
            bedtimeStr: win.bedtimeStr,
            preRemindMin: sleep.preRemindMin,
            createdAt: nowMs,
            autoCloseMs: 45000,
          });
        }
      }

      // Active bedtime window
      if (utils.isInBedtimeWindow(nowMs, sleep) && bs.dismissedDayKey !== win.dayKey) {
        let shouldFireBedtime = false;
        if (bs.snoozeUntil !== null) {
          if (nowMs >= bs.snoozeUntil) {
            bs.snoozeUntil = null;
            shouldFireBedtime = true;
          }
        } else if (bs.lastFiredAt === null) {
          shouldFireBedtime = true;
        } else {
          const repeatMs = Math.max(5, Number(sleep.repeatIntervalMin) || 30) * 60 * 1000;
          if (nowMs - bs.lastFiredAt >= repeatMs) {
            shouldFireBedtime = true;
          }
        }

        if (shouldFireBedtime) {
          bs.lastFiredAt = nowMs;
          const maxSnoozes = Number(sleep.maxSnoozes);
          const canSnooze = maxSnoozes < 0 || bs.snoozeCount < maxSnoozes;
          events.push({
            kind: 'bedtime',
            id: `bedtime-${win.dayKey}-${nowMs}`,
            dayKey: win.dayKey,
            bedtimeStr: win.bedtimeStr,
            snoozeMin: sleep.snoozeMin,
            canSnooze,
            snoozeCount: bs.snoozeCount,
            maxSnoozes,
            createdAt: nowMs,
            autoCloseMs: 180000,
          });
        }
      }
    }

    // 4) Custom timers (fire regardless of DND visually) & track completed timers/pomodoros
    if (Array.isArray(runtime.timers) && runtime.timers.length > 0) {
      if (!runtime.dailyStats) {
        runtime.dailyStats = schema.createDefaultDailyStats();
      }
      const remaining = [];
      for (const t of runtime.timers) {
        if (nowMs >= t.at) {
          runtime.dailyStats.timersCompleted = (runtime.dailyStats.timersCompleted || 0) + 1;
          if (t.isPomodoro) {
            runtime.dailyStats.pomodorosCompleted = (runtime.dailyStats.pomodorosCompleted || 0) + 1;
          }
          events.push({
            kind: 'timer',
            id: `timer-${t.id}`,
            timerId: t.id,
            note: t.note || '',
            isPomodoro: Boolean(t.isPomodoro),
            at: t.at,
            createdAt: nowMs,
            autoCloseMs: 90000,
          });
        } else {
          remaining.push(t);
        }
      }
      runtime.timers = remaining;
    }

    // Pick highest priority event to surface as activeEvent
    if (events.length > 0) {
      const sorted = events.slice().sort(
        (a, b) => (EVENT_PRIORITY[b.kind] || 0) - (EVENT_PRIORITY[a.kind] || 0)
      );
      runtime.activeEvent = sorted[0];
    }

    return { runtime, events };
  }

  function handleBreakReset(runtime, settings, nowMs = Date.now()) {
    const next = cloneRuntime(runtime);
    const intervalMin = Number((settings && settings.breakIntervalMin) || 60);
    next.breakAnchorAt = nowMs;
    next.breakNextAt = intervalMin > 0 ? nowMs + intervalMin * 60 * 1000 : null;
    next.breakSnoozeUntil = null;
    if (next.activeEvent && next.activeEvent.kind === 'break') {
      next.activeEvent = null;
    }
    return next;
  }

  function handleBreakSnooze(runtime, _settings, nowMs = Date.now()) {
    const next = cloneRuntime(runtime);
    next.breakSnoozeUntil = nowMs + THRESHOLDS.BREAK_SNOOZE_MIN * 60 * 1000;
    if (next.activeEvent && next.activeEvent.kind === 'break') {
      next.activeEvent = null;
    }
    return next;
  }

  function handleBedtimeSleep(runtime, settings, nowMs = Date.now()) {
    const next = cloneRuntime(runtime);
    if (next.activeEvent && next.activeEvent.kind === 'bedtime' && next.activeEvent.isPreview) {
      next.activeEvent = null;
      return next;
    }
    const wakeTime = (settings && settings.sleep && settings.sleep.wakeTime) || '05:00';
    const key = utils.getDayKey(nowMs, wakeTime);
    next.bedtimeState.dismissedDayKey = key;
    next.bedtimeState.snoozeUntil = null;
    if (
      next.activeEvent &&
      (next.activeEvent.kind === 'bedtime' || next.activeEvent.kind === 'pre_bedtime')
    ) {
      next.activeEvent = null;
    }
    return next;
  }

  function handleBedtimeSnooze(runtime, settings, nowMs = Date.now()) {
    const next = cloneRuntime(runtime);
    if (next.activeEvent && next.activeEvent.kind === 'bedtime' && next.activeEvent.isPreview) {
      next.activeEvent = null;
      return { runtime: next, snoozed: true, isPreview: true };
    }
    const sleep = (settings && settings.sleep) || schema.createDefaultSleepSettings();
    const maxSnoozes = Number(sleep.maxSnoozes);
    const canSnooze = maxSnoozes < 0 || next.bedtimeState.snoozeCount < maxSnoozes;
    if (!canSnooze) {
      return { runtime: next, snoozed: false, reason: 'max_snoozes_reached' };
    }
    const snoozeMin = Math.max(5, Number(sleep.snoozeMin) || 15);
    next.bedtimeState.snoozeCount += 1;
    next.bedtimeState.snoozeUntil = nowMs + snoozeMin * 60 * 1000;
    if (next.activeEvent && next.activeEvent.kind === 'bedtime') {
      next.activeEvent = null;
    }
    return { runtime: next, snoozed: true, snoozeUntil: next.bedtimeState.snoozeUntil };
  }

  function createBedtimePreviewEvent(settings, nowMs = Date.now()) {
    const sleep = (settings && settings.sleep) || schema.createDefaultSleepSettings();
    return {
      kind: 'bedtime',
      id: `bedtime-preview-${nowMs}`,
      isPreview: true,
      bedtimeStr: sleep.bedtime || '23:00',
      snoozeMin: sleep.snoozeMin || 15,
      canSnooze: true,
      snoozeCount: 0,
      maxSnoozes: sleep.maxSnoozes,
      createdAt: nowMs,
      autoCloseMs: 180000,
    };
  }

  function handleAddTimer(runtime, atMs, note = '', nowMs = Date.now(), opts = {}) {
    const next = cloneRuntime(runtime);
    if (!Array.isArray(next.timers)) next.timers = [];
    if (next.timers.length >= THRESHOLDS.MAX_TIMERS) {
      return { ok: false, runtime: next, reason: 'max_timers_reached' };
    }
    const targetMs = Number(atMs);
    if (!Number.isFinite(targetMs) || targetMs <= nowMs) {
      return { ok: false, runtime: next, reason: 'invalid_time' };
    }
    const cleanNote = typeof note === 'string' ? note.trim().slice(0, 40) : '';
    const durMin = Math.round((targetMs - nowMs) / 60000);
    const isPomodoro = Boolean(opts && opts.isPomodoro)
      || /番茄|pomodoro|🍅/i.test(cleanNote)
      || durMin === 25;
    const timer = {
      id: `${Math.floor(targetMs)}-${Math.random().toString(36).slice(2, 6)}`,
      at: targetMs,
      note: cleanNote,
      isPomodoro,
    };
    next.timers.push(timer);
    next.timers.sort((a, b) => a.at - b.at);
    return { ok: true, runtime: next, timer };
  }

  function handleCancelTimer(runtime, timerId) {
    const next = cloneRuntime(runtime);
    next.timers = (next.timers || []).filter((t) => t.id !== timerId);
    return next;
  }

  function ensureDailyStats(rt) {
    if (!rt.dailyStats) {
      rt.dailyStats = schema.createDefaultDailyStats();
    }
    return rt.dailyStats;
  }

  function recordActivityHeartbeat(runtime, settings, info = {}, nowMs = Date.now()) {
    const next = cloneRuntime(runtime);
    rollDayIfNeeded(next, settings, nowMs);
    ensureSessionClock(next, settings, nowMs);
    const stats = ensureDailyStats(next);

    const aiPlatforms = ['codex', 'gemini', 'claude'];
    const platform = aiPlatforms.includes(info.platform) ? info.platform : null;
    if (platform) {
      next.lastActivePlatform = platform;
    }

    const promptInc = Number(info.promptIncrement) || 0;
    if (promptInc > 0 && platform) {
      stats.prompts[platform] = (stats.prompts[platform] || 0) + Math.min(5, Math.floor(promptInc));
    }

    const rawDelta = Math.round(Number(info.deltaSec) || 0);
    if (rawDelta > 0 && !stats.isSystemIdle) {
      const capByElapsed = typeof stats.lastHeartbeatAt === 'number'
        ? Math.max(0, Math.round((nowMs - stats.lastHeartbeatAt) / 1000))
        : 60;
      const credit = Math.min(60, rawDelta, capByElapsed);
      if (credit > 0) {
        if (platform) {
          stats.platformSec[platform] = (stats.platformSec[platform] || 0) + credit;
        } else if (settings && settings.allSitesEnabled) {
          stats.generalSec = (stats.generalSec || 0) + credit;
        }
        stats.lastHeartbeatAt = nowMs;
      }
    } else if (!stats.isSystemIdle && typeof stats.lastHeartbeatAt !== 'number') {
      stats.lastHeartbeatAt = nowMs;
    }

    next.activeSecToday =
      (stats.platformSec.codex || 0) +
      (stats.platformSec.gemini || 0) +
      (stats.platformSec.claude || 0) +
      (stats.generalSec || 0);
    return next;
  }

  function handleIdleStateChange(runtime, settings, newIdleState, nowMs = Date.now()) {
    const next = cloneRuntime(runtime);
    rollDayIfNeeded(next, settings, nowMs);
    const stats = ensureDailyStats(next);
    if (newIdleState === 'idle' || newIdleState === 'locked') {
      if (!next.idleAwayCounted && next.openStartedAt !== null) {
        next.awayBreaksToday = (next.awayBreaksToday || 0) + 1;
      }
      next.idleAwayCounted = true;
      stats.isSystemIdle = true;
      stats.lastHeartbeatAt = null;
    } else if (newIdleState === 'active') {
      next.idleAwayCounted = false;
      stats.isSystemIdle = false;
      stats.lastHeartbeatAt = nowMs;
      ensureSessionClock(next, settings, nowMs);
    }
    return next;
  }

  function getNextBreakAt(runtime, nowMs = Date.now()) {
    if (!runtime) return null;
    const candidates = [runtime.breakNextAt, runtime.breakSnoozeUntil].filter(
      (t) => typeof t === 'number' && Number.isFinite(t) && t > nowMs
    );
    return candidates.length > 0 ? Math.min(...candidates) : null;
  }

  function getNextBedtimeAlarmEpoch(runtime, settings, nowMs = Date.now()) {
    if (!settings || !settings.enabled || !settings.sleep || !settings.sleep.enabled) {
      return null;
    }
    const sleep = settings.sleep;
    const bs = (runtime && runtime.bedtimeState) || {};
    const logicalDate = utils.getLogicalDate(nowMs, sleep.wakeTime);
    const win = utils.getBedtimeWindowForLogicalDate(logicalDate, sleep);

    const candidates = [];

    if (utils.isInBedtimeWindow(nowMs, sleep) && bs.dismissedDayKey !== win.dayKey) {
      if (typeof bs.snoozeUntil === 'number' && bs.snoozeUntil > nowMs) {
        candidates.push(bs.snoozeUntil);
      } else if (typeof bs.lastFiredAt === 'number') {
        const repeatMs = Math.max(5, Number(sleep.repeatIntervalMin) || 30) * 60 * 1000;
        candidates.push(Math.max(nowMs + 1000, bs.lastFiredAt + repeatMs));
      } else {
        candidates.push(nowMs + 1000);
      }
    } else {
      const nextPre = utils.getNextPreBedtimeEpoch(nowMs, sleep);
      if (nextPre && nextPre > nowMs && bs.preRemindedDayKey !== win.dayKey) {
        candidates.push(nextPre);
      }
      const nextBed = utils.getNextBedtimeEpoch(nowMs, sleep);
      if (nextBed && nextBed > nowMs) {
        candidates.push(nextBed);
      }
    }

    return candidates.length > 0 ? Math.min(...candidates) : null;
  }

  function getOpenedSeconds(runtime, nowMs = Date.now()) {
    if (!runtime || typeof runtime.openStartedAt !== 'number') return 0;
    return Math.max(0, Math.floor((nowMs - runtime.openStartedAt) / 1000));
  }

  function formatCompactPlatformDur(seconds, lang = 'zh-TW') {
    const totalMin = Math.floor(Math.max(0, Number(seconds) || 0) / 60);
    const code = i18n && i18n.normalizeLang ? i18n.normalizeLang(lang) : 'zh-TW';
    if (code === 'zh-TW' || !i18n) {
      if (totalMin < 60) return `${totalMin}分`;
      const h = Math.floor(totalMin / 60);
      const m = totalMin % 60;
      return m > 0 ? `${h}時${m}分` : `${h}小時`;
    }
    if (totalMin < 60) return i18n.t(code, 'fmtCompactMin', { m: totalMin });
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return m > 0 ? i18n.t(code, 'fmtCompactHM', { h, m }) : i18n.t(code, 'fmtCompactH', { h });
  }

  function buildDailySummary(runtime, settingsOrNow, maybeNowMs) {
    let settings = null;
    let nowMs = Date.now();
    if (typeof settingsOrNow === 'number') {
      nowMs = settingsOrNow;
    } else {
      settings = settingsOrNow || null;
      if (typeof maybeNowMs === 'number') nowMs = maybeNowMs;
    }

    const lang = i18n && i18n.normalizeLang
      ? i18n.normalizeLang(settings && settings.language)
      : 'zh-TW';

    const stats = (runtime && runtime.dailyStats)
      ? runtime.dailyStats
      : (schema.createDefaultDailyStats ? schema.createDefaultDailyStats() : {
        platformSec: { codex: 0, gemini: 0, claude: 0 },
        generalSec: 0,
        prompts: { codex: 0, gemini: 0, claude: 0 },
        timersCompleted: 0,
        pomodorosCompleted: 0,
      });

    const pSec = stats.platformSec || { codex: 0, gemini: 0, claude: 0 };
    const prompts = stats.prompts || { codex: 0, gemini: 0, claude: 0 };
    const aiSec = (pSec.codex || 0) + (pSec.gemini || 0) + (pSec.claude || 0);
    const generalSec = stats.generalSec || 0;
    const totalActiveSec = aiSec + generalSec;
    const awayBreaks = (runtime && runtime.awayBreaksToday) || 0;
    const timersCompleted = stats.timersCompleted || 0;
    const pomodorosCompleted = stats.pomodorosCompleted || 0;
    const allSitesEnabled = Boolean(settings && settings.allSitesEnabled);

    const order = (settings && Array.isArray(settings.platformOrder) && settings.platformOrder.length === 3)
      ? settings.platformOrder
      : ['codex', 'gemini', 'claude'];
    const shortNames = { codex: 'Codex', gemini: 'Gemini', claude: 'Claude' };

    let line1;
    let line2;
    let line3;
    if (lang === 'zh-TW' || !i18n) {
      line1 = allSitesEnabled
        ? `總活躍時間：${utils.formatDuration(totalActiveSec)}（AI ${formatCompactPlatformDur(aiSec)} · 一般瀏覽 ${formatCompactPlatformDur(generalSec)}）｜離席休息 ${awayBreaks} 次`
        : `AI 專注時間：${utils.formatDuration(aiSec)}｜離席休息 ${awayBreaks} 次`;

      const aiParts = order.map((pid) => {
        const sec = pSec[pid] || 0;
        const cnt = prompts[pid] || 0;
        return `${shortNames[pid] || pid} ${formatCompactPlatformDur(sec)} (${cnt}次)`;
      });
      line2 = `AI 實戰：${aiParts.join(' · ')}`;

      line3 = pomodorosCompleted > 0
        ? `完成計時：${timersCompleted} 次（含 ${pomodorosCompleted} 🍅）`
        : `完成計時：${timersCompleted} 次`;
    } else {
      line1 = allSitesEnabled
        ? i18n.t(lang, 'sumLine1All', {
          total: utils.formatDuration(totalActiveSec, lang),
          ai: formatCompactPlatformDur(aiSec, lang),
          gen: formatCompactPlatformDur(generalSec, lang),
          away: awayBreaks,
        })
        : i18n.t(lang, 'sumLine1AI', {
          ai: utils.formatDuration(aiSec, lang),
          away: awayBreaks,
        });

      const aiParts = order.map((pid) => {
        const sec = pSec[pid] || 0;
        const cnt = prompts[pid] || 0;
        return i18n.t(lang, 'sumPlatItem', {
          name: shortNames[pid] || pid,
          dur: formatCompactPlatformDur(sec, lang),
          cnt,
        });
      });
      line2 = i18n.t(lang, 'sumLine2', { parts: aiParts.join(' · ') });

      line3 = pomodorosCompleted > 0
        ? i18n.t(lang, 'sumLine3Pomo', { total: timersCompleted, pomo: pomodorosCompleted })
        : i18n.t(lang, 'sumLine3Plain', { total: timersCompleted });
    }

    const lines = [line1, line2, line3];
    const openedSec = getOpenedSeconds(runtime, nowMs);
    return {
      kind: 'summary',
      id: `summary-${nowMs}`,
      openedSec,
      aiSec,
      generalSec,
      totalActiveSec,
      awayBreaks,
      timersCompleted,
      pomodorosCompleted,
      platformSec: Object.assign({}, pSec),
      prompts: Object.assign({}, prompts),
      allSitesEnabled,
      lines,
      text: lines.join('\n'),
      createdAt: nowMs,
      autoCloseMs: 30000,
    };
  }

  const brain = Object.freeze({
    rollDayIfNeeded,
    ensureSessionClock,
    evaluateUsageEvents,
    reconcileTick,
    handleBreakReset,
    handleBreakSnooze,
    handleBedtimeSleep,
    handleBedtimeSnooze,
    createBedtimePreviewEvent,
    handleAddTimer,
    handleCancelTimer,
    recordActivityHeartbeat,
    handleIdleStateChange,
    getNextBreakAt,
    getNextBedtimeAlarmEpoch,
    getOpenedSeconds,
    buildDailySummary,
  });

  root.NightOwlBrain = brain;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = brain;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
