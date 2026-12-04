import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

const constants = require('../shared/constants.js');
const utils = require('../shared/schedule-utils.js');
const schema = require('../shared/storage-schema.js');
const brain = require('../background/brain.js');

function localMs(y, m, d, hh = 0, mm = 0, ss = 0) {
  return new Date(y, m - 1, d, hh, mm, ss, 0).getTime();
}

test('manifest.json is valid MV3 and all referenced icon files exist', () => {
  const manifestPath = path.join(PROJECT_ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'NightOwl — AI Usage Companion & Bedtime Reminder');
  assert.equal(manifest.short_name, 'NightOwl');
  assert.ok(manifest.description.length <= 132, `Description too long: ${manifest.description.length}`);
  assert.deepEqual(manifest.permissions, [
    'storage', 'alarms', 'notifications', 'scripting', 'idle', 'offscreen', 'system.display',
  ]);
  assert.equal(manifest.background.service_worker, 'background/service-worker.js');

  for (const size of ['16', '32', '48', '128']) {
    const iconRel = manifest.icons[size];
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, iconRel)), `Missing icon: ${iconRel}`);
    assert.equal(manifest.action.default_icon[size], iconRel);
  }
});

test('local-timezone dayKey rolls over cleanly at wakeTime without UTC drift', () => {
  // 2026-12-05 01:30 local time -> logical day is still 2026-12-04 when wakeTime is 05:00
  assert.equal(utils.getDayKey(localMs(2026, 12, 5, 1, 30), '05:00'), '2026-12-04');
  // 2026-12-05 04:59 -> still 2026-12-04
  assert.equal(utils.getDayKey(localMs(2026, 12, 5, 4, 59), '05:00'), '2026-12-04');
  // 2026-12-05 05:00 -> rolls over to 2026-12-05
  assert.equal(utils.getDayKey(localMs(2026, 12, 5, 5, 0), '05:00'), '2026-12-05');
  // Custom wakeTime 04:00
  assert.equal(utils.getDayKey(localMs(2026, 12, 5, 4, 0), '04:00'), '2026-12-05');
  assert.equal(utils.getDayKey(localMs(2026, 12, 5, 3, 59), '04:00'), '2026-12-04');
});

test('bedtime schedule crossing midnight & weekday vs weekend schedules', () => {
  const sleep = schema.sanitizeSleepSettings({
    enabled: true,
    bedtime: '23:00',
    useWeekendSchedule: true,
    weekendBedtime: '00:00',
    wakeTime: '05:00',
    preRemindMin: 15,
    repeatIntervalMin: 30,
    snoozeMin: 15,
    maxSnoozes: 2,
  });

  // Thursday 2026-12-03 is a weekday (getDay() === 4) -> bedtime 23:00
  assert.equal(utils.isInPreBedtimeWindow(localMs(2026, 12, 3, 22, 44), sleep), false);
  assert.equal(utils.isInPreBedtimeWindow(localMs(2026, 12, 3, 22, 45), sleep), true);
  assert.equal(utils.isInBedtimeWindow(localMs(2026, 12, 3, 22, 59), sleep), false);
  assert.equal(utils.isInBedtimeWindow(localMs(2026, 12, 3, 23, 0), sleep), true);
  // Crossing midnight into Friday 01:30 -> still Thursday's bedtime window!
  assert.equal(utils.isInBedtimeWindow(localMs(2026, 12, 4, 1, 30), sleep), true);
  assert.equal(utils.isInBedtimeWindow(localMs(2026, 12, 4, 5, 0), sleep), false);

  // Friday 2026-12-04 is a weekend night (getDay() === 5) -> weekendBedtime 00:00 (Sat 00:00)
  assert.equal(utils.isInBedtimeWindow(localMs(2026, 12, 4, 23, 30), sleep), false);
  assert.equal(utils.isInPreBedtimeWindow(localMs(2026, 12, 4, 23, 50), sleep), true);
  assert.equal(
    utils.getNextBedtimeEpoch(localMs(2026, 12, 4, 23, 30), sleep),
    localMs(2026, 12, 5, 0, 0)
  );
  // Saturday 00:05 -> inside Friday's weekend bedtime window!
  assert.equal(utils.isInBedtimeWindow(localMs(2026, 12, 5, 0, 5), sleep), true);
  assert.equal(utils.isInBedtimeWindow(localMs(2026, 12, 5, 4, 59), sleep), true);
  assert.equal(utils.isInBedtimeWindow(localMs(2026, 12, 5, 5, 0), sleep), false);

  // Sunday 2026-12-06 night (getDay() === 0) precedes Monday -> weekday bedtime 23:00
  assert.equal(utils.isInBedtimeWindow(localMs(2026, 12, 6, 23, 0), sleep), true);
});

test('bedtime brain firing, snooze max enforcement, repeat, and dismiss rollover', () => {
  const settings = schema.sanitizeSettings({
    sleep: {
      enabled: true,
      bedtime: '23:00',
      wakeTime: '05:00',
      preRemindMin: 15,
      repeatIntervalMin: 30,
      snoozeMin: 15,
      maxSnoozes: 2,
    },
  });
  let runtime = schema.createDefaultRuntime(localMs(2026, 12, 3, 22, 0), '05:00');

  // Pre-bedtime nudge at 22:45
  let res = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, localMs(2026, 12, 3, 22, 45));
  runtime = res.runtime;
  assert.equal(res.events.some((e) => e.kind === 'pre_bedtime'), true);

  // Pre-bedtime should not duplicate at 22:50
  res = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, localMs(2026, 12, 3, 22, 50));
  runtime = res.runtime;
  assert.equal(res.events.some((e) => e.kind === 'pre_bedtime'), false);

  // First bedtime fires at 23:00
  res = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, localMs(2026, 12, 3, 23, 0));
  runtime = res.runtime;
  const firstBed = res.events.find((e) => e.kind === 'bedtime');
  assert.ok(firstBed);
  assert.equal(firstBed.canSnooze, true);

  // Snooze #1 at 23:01 -> pushes to 23:16
  let snz = brain.handleBedtimeSnooze(runtime, settings, localMs(2026, 12, 3, 23, 1));
  assert.equal(snz.snoozed, true);
  runtime = snz.runtime;

  // At 23:10 -> still snoozed
  res = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, localMs(2026, 12, 3, 23, 10));
  runtime = res.runtime;
  assert.equal(res.events.some((e) => e.kind === 'bedtime'), false);

  // At 23:16 -> fires again
  res = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, localMs(2026, 12, 3, 23, 16));
  runtime = res.runtime;
  assert.equal(res.events.find((e) => e.kind === 'bedtime')?.canSnooze, true);

  // Snooze #2 at 23:17 -> reaches maxSnoozes=2
  snz = brain.handleBedtimeSnooze(runtime, settings, localMs(2026, 12, 3, 23, 17));
  assert.equal(snz.snoozed, true);
  runtime = snz.runtime;

  // At 23:32 -> fires with canSnooze=false
  res = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, localMs(2026, 12, 3, 23, 32));
  runtime = res.runtime;
  assert.equal(res.events.find((e) => e.kind === 'bedtime')?.canSnooze, false);

  // Attempting snooze #3 is rejected
  snz = brain.handleBedtimeSnooze(runtime, settings, localMs(2026, 12, 3, 23, 33));
  assert.equal(snz.snoozed, false);
  assert.equal(snz.reason, 'max_snoozes_reached');

  // Dismiss tonight ("好，準備睡了") -> silent for rest of night, resumes tomorrow 23:00
  runtime = brain.handleBedtimeSleep(runtime, settings, localMs(2026, 12, 3, 23, 34));
  res = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, localMs(2026, 12, 4, 1, 0));
  runtime = res.runtime;
  assert.equal(res.events.some((e) => e.kind === 'bedtime'), false);

  // Next night 2026-12-04 23:00 -> rolls over and fires again with fresh snooze count
  res = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, localMs(2026, 12, 4, 23, 0));
  runtime = res.runtime;
  const nextNightBed = res.events.find((e) => e.kind === 'bedtime');
  assert.ok(nextNightBed);
  assert.equal(nextNightBed.canSnooze, true);
  assert.equal(nextNightBed.snoozeCount, 0);
});

test('usage tier mapping matches original owl_core thresholds', () => {
  assert.equal(utils.getWeekColorTier(null), 'navy');
  assert.equal(utils.getWeekColorTier(0), 'navy');
  assert.equal(utils.getWeekColorTier(40), 'navy');
  assert.equal(utils.getWeekColorTier(40.1), 'orange');
  assert.equal(utils.getWeekColorTier(70), 'orange');
  assert.equal(utils.getWeekColorTier(70.5), 'red');
  assert.equal(utils.getWeekColorTier(95), 'red');
  assert.equal(utils.getWeekColorTier(95.1), 'red_halo');
  assert.equal(utils.getWeekColorTier(100), 'red_halo');

  assert.equal(utils.tierToSpriteColor('red_halo'), 'red');
  assert.equal(utils.hasWeekHalo(95), false);
  assert.equal(utils.hasWeekHalo(96), true);
});

test('usage reset rollover, 70%/95% alerts, and 5-hour reset cheer', () => {
  const settings = schema.createDefaultSettings();
  const baseMs = localMs(2026, 12, 3, 14, 0);
  const fiveResetAt = baseMs + 30 * 60 * 1000; // 14:30
  const weekResetAt = baseMs + 3 * 86400 * 1000;

  let runtime = schema.createDefaultRuntime(baseMs, '05:00');
  const usage = schema.createDefaultUsage();
  usage.claude = schema.sanitizeUsageSnapshot({
    platform: 'claude',
    accountLabel: 'Pro',
    fiveHour: { pctUsed: 65, resetsAt: fiveResetAt },
    sevenDay: { pctUsed: 72, resetsAt: weekResetAt },
    quality: 'exact_api',
    updatedAt: baseMs,
  });

  // Before reset: effective pct is 65; crosses 70% weekly alert once
  assert.equal(utils.getEffectiveWindowPct(usage.claude.fiveHour, baseMs), 65);
  let res = brain.reconcileTick({ settings, usage, runtime }, baseMs);
  runtime = res.runtime;
  const wk70 = res.events.find((e) => e.kind === 'week_level');
  assert.ok(wk70);
  assert.equal(wk70.level, 70);

  // Repeat tick does not duplicate 70% alert
  res = brain.reconcileTick({ settings, usage, runtime }, baseMs + 60_000);
  runtime = res.runtime;
  assert.equal(res.events.some((e) => e.kind === 'week_level'), false);

  // Jump to 96% -> fires 95% alert
  usage.claude.sevenDay.pctUsed = 96;
  res = brain.reconcileTick({ settings, usage, runtime }, baseMs + 120_000);
  runtime = res.runtime;
  assert.equal(res.events.find((e) => e.kind === 'week_level')?.level, 95);

  // At 5-hour reset (14:32, within 10m fresh window) -> effective pct rolls to 0 & five_reset cheer fires!
  const afterResetMs = fiveResetAt + 2 * 60 * 1000;
  assert.equal(utils.getEffectiveWindowPct(usage.claude.fiveHour, afterResetMs), 0);
  res = brain.reconcileTick({ settings, usage, runtime }, afterResetMs);
  runtime = res.runtime;
  assert.equal(res.events.some((e) => e.kind === 'five_reset' && e.platform === 'claude'), true);

  // Does not duplicate cheer on subsequent tick
  res = brain.reconcileTick({ settings, usage, runtime }, afterResetMs + 60_000);
  runtime = res.runtime;
  assert.equal(res.events.some((e) => e.kind === 'five_reset'), false);
});

test('hourly break logic, sleep-late skip, snooze, reset, and DND suppression', () => {
  const settings = schema.sanitizeSettings({ breakIntervalMin: 60, dnd: false });
  const t0 = localMs(2026, 12, 3, 10, 0);
  let runtime = schema.createDefaultRuntime(t0, '05:00');

  // Anchor at 10:00 -> nextBreak at 11:00
  let res = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, t0);
  runtime = res.runtime;
  assert.equal(runtime.breakNextAt, localMs(2026, 12, 3, 11, 0));

  // Fire on time at 11:00:30 (within 2m late window)
  res = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, localMs(2026, 12, 3, 11, 0, 30));
  runtime = res.runtime;
  assert.equal(res.events.some((e) => e.kind === 'break'), true);
  assert.equal(runtime.breakNextAt, localMs(2026, 12, 3, 12, 0));

  // Snooze break for 10m at 11:01 -> fires at 11:11
  runtime = brain.handleBreakSnooze(runtime, settings, localMs(2026, 12, 3, 11, 1));
  res = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, localMs(2026, 12, 3, 11, 11));
  runtime = res.runtime;
  assert.equal(res.events.some((e) => e.kind === 'break'), true);

  // Missed by >2m (laptop slept until 12:15) -> does NOT back-fire, advances to 13:00
  res = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, localMs(2026, 12, 3, 12, 15));
  runtime = res.runtime;
  assert.equal(res.events.some((e) => e.kind === 'break'), false);
  assert.equal(runtime.breakNextAt, localMs(2026, 12, 3, 13, 0));

  // DND suppresses break event at 13:00 while still advancing breakNextAt to 14:00
  const dndSettings = schema.sanitizeSettings({ dnd: true }, settings);
  res = brain.reconcileTick({ settings: dndSettings, usage: schema.createDefaultUsage(), runtime }, localMs(2026, 12, 3, 13, 0));
  runtime = res.runtime;
  assert.equal(res.events.some((e) => e.kind === 'break'), false);
  assert.equal(runtime.breakNextAt, localMs(2026, 12, 3, 14, 0));
});

test('custom timers limit (max 3), firing, and cancellation', () => {
  const settings = schema.createDefaultSettings();
  const t0 = localMs(2026, 12, 3, 15, 0);
  let runtime = schema.createDefaultRuntime(t0, '05:00');

  // Past timer rejected
  let r = brain.handleAddTimer(runtime, t0 - 1000, 'past', t0);
  assert.equal(r.ok, false);

  // Add 3 timers
  const t1 = brain.handleAddTimer(runtime, t0 + 10 * 60_000, '開會', t0);
  assert.equal(t1.ok, true);
  runtime = t1.runtime;

  const t2 = brain.handleAddTimer(runtime, t0 + 5 * 60_000, '倒水', t0);
  assert.equal(t2.ok, true);
  runtime = t2.runtime;

  const t3 = brain.handleAddTimer(runtime, t0 + 20 * 60_000, '下班', t0);
  assert.equal(t3.ok, true);
  runtime = t3.runtime;

  // Sorted ascending
  assert.equal(runtime.timers[0].note, '倒水');

  // 4th rejected
  const t4 = brain.handleAddTimer(runtime, t0 + 30 * 60_000, 'overflow', t0);
  assert.equal(t4.ok, false);
  assert.equal(t4.reason, 'max_timers_reached');

  // Cancel middle timer
  runtime = brain.handleCancelTimer(runtime, t1.timer.id);
  assert.equal(runtime.timers.length, 2);

  // Fire earliest timer at +5m
  const tick = brain.reconcileTick({ settings, usage: schema.createDefaultUsage(), runtime }, t0 + 5 * 60_000);
  assert.equal(tick.events.some((e) => e.kind === 'timer' && e.note === '倒水'), true);
  assert.equal(tick.runtime.timers.length, 1);
});

test('owlSize clamping and multi-platform display resolution', () => {
  assert.equal(schema.sanitizeSettings({ owlSize: 30 }).owlSize, 72);
  assert.equal(schema.sanitizeSettings({ owlSize: 500 }).owlSize, 260);
  assert.equal(schema.sanitizeSettings({ owlSize: 176.4 }).owlSize, 176);
  assert.equal(schema.sanitizeSettings({ owlSize: 'bad' }).owlSize, 130);

  const now = localMs(2026, 12, 3, 16, 0);
  const usage = schema.createDefaultUsage();
  usage.claude = schema.sanitizeUsageSnapshot({
    platform: 'claude',
    sevenDay: { pctUsed: 30, resetsAt: now + 86400_000 },
    quality: 'exact_api',
    updatedAt: now - 10_000,
  });
  usage.codex = schema.sanitizeUsageSnapshot({
    platform: 'codex',
    sevenDay: { pctUsed: 82, resetsAt: now + 86400_000 },
    quality: 'exact_api',
    updatedAt: now - 20_000,
  });
  const runtime = schema.createDefaultRuntime(now, '05:00');
  runtime.lastActivePlatform = 'gemini';

  // AI host always overrides display mode (3 default AI domains only)
  assert.equal(utils.resolveDisplayPlatform('claude.ai', { generalDisplayMode: 'pinned', pinnedPlatform: 'codex' }, usage, runtime, now), 'claude');
  assert.equal(utils.resolveDisplayPlatform('chatgpt.com', { generalDisplayMode: 'auto' }, usage, runtime, now), 'codex');
  assert.equal(utils.resolveDisplayPlatform('gemini.google.com', { generalDisplayMode: 'auto' }, usage, runtime, now), 'gemini');
  // Excluded domains behave as general sites
  assert.equal(utils.detectPlatformFromHost('aistudio.google.com'), null);
  assert.equal(utils.detectPlatformFromHost('platform.openai.com'), null);
  // edgeAutoHide defaults to true and sanitizes boolean cleanly
  assert.equal(schema.createDefaultSettings().edgeAutoHide, true);
  assert.equal(schema.sanitizeSettings({ edgeAutoHide: false }).edgeAutoHide, false);
  // platformOrder defaults to codex -> gemini -> claude and sanitizes custom orders
  assert.deepEqual(schema.createDefaultSettings().platformOrder, ['codex', 'gemini', 'claude']);
  assert.deepEqual(schema.sanitizeSettings({ platformOrder: ['gemini', 'claude', 'codex'] }).platformOrder, ['gemini', 'claude', 'codex']);
  assert.deepEqual(schema.sanitizeSettings({ platformOrder: ['claude', 'invalid', 'claude'] }).platformOrder, ['claude', 'codex', 'gemini']);

  // General website respects auto / highest / pinned
  assert.equal(utils.resolveDisplayPlatform('github.com', { generalDisplayMode: 'auto' }, usage, runtime, now), 'gemini');
  assert.equal(utils.resolveDisplayPlatform('github.com', { generalDisplayMode: 'highest' }, usage, runtime, now), 'codex');
  assert.equal(utils.resolveDisplayPlatform('github.com', { generalDisplayMode: 'pinned', pinnedPlatform: 'claude' }, usage, runtime, now), 'claude');
});

test('Idle away-break tracking and daily summary', () => {
  const settings = schema.createDefaultSettings();
  const t0 = localMs(2026, 12, 3, 9, 0);
  let runtime = schema.createDefaultRuntime(t0, '05:00');

  // Active -> idle counts 1 away break after clock starts
  runtime = brain.handleIdleStateChange(runtime, settings, 'active', t0);
  assert.equal(runtime.awayBreaksToday, 0);
  runtime = brain.handleIdleStateChange(runtime, settings, 'idle', t0 + 10 * 60_000);
  assert.equal(runtime.awayBreaksToday, 1);
  // Repeated idle without returning active does not double-count
  runtime = brain.handleIdleStateChange(runtime, settings, 'locked', t0 + 15 * 60_000);
  assert.equal(runtime.awayBreaksToday, 1);

  const summary = brain.buildDailySummary(runtime, settings, t0 + 45 * 60_000);
  assert.equal(summary.awayBreaks, 1);
  assert.ok(summary.text.includes('離席休息 1 次'));
});

test('bedtime preview dismiss/snooze clears activeEvent without mutating real bedtimeState', () => {
  const settings = schema.createDefaultSettings();
  const previewMs = localMs(2026, 12, 3, 18, 0);
  let runtime = schema.createDefaultRuntime(previewMs, '05:00');
  runtime.activeEvent = brain.createBedtimePreviewEvent(settings, previewMs);

  // Clicking "好，準備睡了" on preview must NOT set dismissedDayKey
  const afterSleep = brain.handleBedtimeSleep(runtime, settings, previewMs);
  assert.equal(afterSleep.activeEvent, null);
  assert.equal(afterSleep.bedtimeState.dismissedDayKey, null);

  // Clicking "再 N 分鐘" on preview must NOT increment snoozeCount or set snoozeUntil
  runtime.activeEvent = brain.createBedtimePreviewEvent(settings, previewMs);
  const afterSnooze = brain.handleBedtimeSnooze(runtime, settings, previewMs);
  assert.equal(afterSnooze.snoozed, true);
  assert.equal(afterSnooze.isPreview, true);
  assert.equal(afterSnooze.runtime.activeEvent, null);
  assert.equal(afterSnooze.runtime.bedtimeState.snoozeCount, 0);
  assert.equal(afterSnooze.runtime.bedtimeState.snoozeUntil, null);

  // Real bedtime at 23:00 still fires normally!
  const realTick = brain.reconcileTick(
    { settings, usage: schema.createDefaultUsage(), runtime: afterSnooze.runtime },
    localMs(2026, 12, 3, 23, 0)
  );
  const realBed = realTick.events.find((e) => e.kind === 'bedtime');
  assert.ok(realBed);
  assert.equal(Boolean(realBed.isPreview), false);
});

test('Daily summary tracks true active time, AI-only vs all-sites scope, prompt counts, platform order, and completed pomodoros', () => {
  const t0 = localMs(2026, 12, 4, 10, 0);
  const aiOnlySettings = schema.sanitizeSettings({ allSitesEnabled: false, platformOrder: ['codex', 'gemini', 'claude'] });
  let rt = schema.createDefaultRuntime(t0, '05:00');

  // Record foreground active ticks + prompts across platforms
  rt = brain.recordActivityHeartbeat(rt, aiOnlySettings, { platform: 'codex', deltaSec: 30, promptIncrement: 2 }, t0);
  rt = brain.recordActivityHeartbeat(rt, aiOnlySettings, { platform: 'codex', deltaSec: 30 }, t0 + 30_000);
  // Rapid duplicate ping from another tab 2s later must cap at 2s (anti-double-count)
  rt = brain.recordActivityHeartbeat(rt, aiOnlySettings, { platform: 'gemini', deltaSec: 30, promptIncrement: 1 }, t0 + 32_000);
  rt = brain.recordActivityHeartbeat(rt, aiOnlySettings, { platform: 'claude', deltaSec: 60, promptIncrement: 3 }, t0 + 92_000);

  // Idle suppresses active time credit
  rt = brain.handleIdleStateChange(rt, aiOnlySettings, 'idle', t0 + 100_000);
  rt = brain.recordActivityHeartbeat(rt, aiOnlySettings, { platform: 'codex', deltaSec: 60 }, t0 + 160_000);
  assert.equal(rt.dailyStats.platformSec.codex, 60);
  assert.equal(rt.dailyStats.platformSec.gemini, 2);
  assert.equal(rt.dailyStats.platformSec.claude, 60);
  assert.equal(rt.dailyStats.prompts.codex, 2);
  assert.equal(rt.dailyStats.prompts.gemini, 1);
  assert.equal(rt.dailyStats.prompts.claude, 3);

  // Resume active & add 25-min Pomodoro timer + normal 10-min timer, fire both
  rt = brain.handleIdleStateChange(rt, aiOnlySettings, 'active', t0 + 200_000);
  const addPomo = brain.handleAddTimer(rt, t0 + 200_000 + 25 * 60_000, '番茄鐘專注', t0 + 200_000, { isPomodoro: true });
  assert.equal(addPomo.timer.isPomodoro, true);
  const addNormal = brain.handleAddTimer(addPomo.runtime, t0 + 200_000 + 10 * 60_000, '喝水', t0 + 200_000);
  assert.equal(addNormal.timer.isPomodoro, false);
  const afterFire = brain.reconcileTick({ settings: aiOnlySettings, usage: schema.createDefaultUsage(), runtime: addNormal.runtime }, t0 + 200_000 + 26 * 60_000);
  rt = afterFire.runtime;
  assert.equal(rt.dailyStats.timersCompleted, 2);
  assert.equal(rt.dailyStats.pomodorosCompleted, 1);

  // AI-only mode shows "AI 專注時間" (no general browsing split)
  const aiSummary = brain.buildDailySummary(rt, aiOnlySettings, t0 + 200_000 + 26 * 60_000);
  assert.ok(aiSummary.lines[0].startsWith('AI 專注時間：'));
  assert.ok(aiSummary.lines[1].includes('Codex 1分 (2次) · Gemini 0分 (1次) · Claude 1分 (3次)'));
  assert.ok(aiSummary.lines[2].includes('完成計時：2 次（含 1 🍅）'));

  // All-sites mode tracks generalSec and shows "總活躍時間（AI ... · 一般瀏覽 ...）" + respects custom platformOrder
  const allSitesSettings = schema.sanitizeSettings({ allSitesEnabled: true, platformOrder: ['claude', 'codex', 'gemini'] });
  rt = brain.recordActivityHeartbeat(rt, allSitesSettings, { platform: null, deltaSec: 60 }, t0 + 200_000 + 27 * 60_000);
  const allSummary = brain.buildDailySummary(rt, allSitesSettings, t0 + 200_000 + 27 * 60_000);
  assert.ok(allSummary.lines[0].startsWith('總活躍時間：'));
  assert.ok(allSummary.lines[0].includes('一般瀏覽 1分'));
  assert.ok(allSummary.lines[1].startsWith('AI 實戰：Claude '));
});

