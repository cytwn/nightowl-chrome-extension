/**
 * NightOwl GPT / Codex Adapter (chatgpt.com)
 * Same-origin read-only fetch of signed-in user's own Codex / Work 5-hour & weekly rate limits.
 * Never reads chat text, never touches chrome.cookies, never transmits off-device.
 */
(function (root) {
  'use strict';

  const CHATGPT_MATCH = /(^|\.)chatgpt\.com$/i;
  const MIN_COOLDOWN_MS = 90_000;
  const STALE_ON_LOAD_MS = 180_000;
  const POST_PROMPT_DELAY_MS = 5_000;
  const MAX_BACKOFF_MS = 15 * 60_000;

  function parseEpochMs(val, fallbackAfterSec) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val > 1e12 ? val : val * 1000;
    }
    if (typeof val === 'string' && val.trim()) {
      const ms = Date.parse(val);
      if (Number.isFinite(ms)) return ms;
    }
    if (typeof fallbackAfterSec === 'number' && Number.isFinite(fallbackAfterSec) && fallbackAfterSec > 0) {
      return Date.now() + fallbackAfterSec * 1000;
    }
    return null;
  }

  function normalizeWindow(w) {
    if (!w || typeof w !== 'object') return null;
    const raw = w.used_percent ?? w.usedPercent ?? w.utilization ?? w.percentUsed;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
    const pctUsed = Math.max(0, Math.min(100, raw));
    const resetsAt = parseEpochMs(w.reset_at ?? w.resetAt ?? w.resets_at, w.reset_after_seconds ?? w.resetAfterSeconds);
    return { pctUsed, resetsAt };
  }

  function formatPlanLabel(planType) {
    if (!planType) return 'ChatGPT / Codex';
    const p = String(planType).toLowerCase();
    if (p.includes('pro')) return 'Pro';
    if (p.includes('plus')) return 'Plus';
    if (p.includes('team')) return 'Team';
    if (p.includes('business')) return 'Business';
    if (p.includes('enterprise')) return 'Enterprise';
    if (p.includes('free')) return 'Free';
    return String(planType);
  }

  function extractWindows(data) {
    if (!data || typeof data !== 'object') return { fiveHour: null, sevenDay: null };
    // Primary documented shape: { rate_limit: { primary_window, secondary_window } }
    const rl = data.rate_limit || data.rateLimit || data.codex_rate_limit || data;
    const primary = normalizeWindow(rl.primary_window || rl.primaryWindow || rl.five_hour || rl.fiveHour);
    const secondary = normalizeWindow(rl.secondary_window || rl.secondaryWindow || rl.seven_day || rl.sevenDay);
    if (primary || secondary) {
      return { fiveHour: primary, sevenDay: secondary };
    }
    // Check additional_rate_limits array defensively
    const extra = Array.isArray(data.additional_rate_limits) ? data.additional_rate_limits : [];
    for (const item of extra) {
      const sub = item && (item.rate_limit || item);
      const p = normalizeWindow(sub && (sub.primary_window || sub.primaryWindow));
      const s = normalizeWindow(sub && (sub.secondary_window || sub.secondaryWindow));
      if (p || s) return { fiveHour: p, sevenDay: s };
    }
    return { fiveHour: null, sevenDay: null };
  }

  function createCodexAdapter() {
    let lastFetchAt = 0;
    let backoffMs = 0;
    let backoffUntil = 0;
    let inFlight = false;
    let promptTimer = null;
    let sessionPrompts = 0;
    let destroyed = false;

    async function reportSnapshot(snapshot) {
      if (destroyed) return;
      try {
        await chrome.runtime.sendMessage({ type: 'USAGE_REPORT', snapshot });
      } catch (_err) {
        // Ignore if SW restarting
      }
    }

    async function fetchUsage({ force = false } = {}) {
      if (destroyed || inFlight) return null;

      const now = Date.now();
      if (!force) {
        if (now < backoffUntil) return null;
        if (now - lastFetchAt < MIN_COOLDOWN_MS) return null;
      }
      inFlight = true;
      lastFetchAt = now;

      try {
        const sessRes = await fetch('https://chatgpt.com/api/auth/session', {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        });

        if (sessRes.status === 401 || sessRes.status === 403 || sessRes.status === 429) {
          backoffMs = backoffMs ? Math.min(MAX_BACKOFF_MS, backoffMs * 2) : 120_000;
          backoffUntil = Date.now() + backoffMs;
          const snap = {
            platform: 'codex',
            accountKey: 'default',
            accountLabel: null,
            quality: 'unavailable',
            fiveHour: null,
            sevenDay: null,
            updatedAt: Date.now(),
            note: sessRes.status === 429 ? '請求頻率過高，稍後自動重試' : '尚未登入 ChatGPT',
          };
          await reportSnapshot(snap);
          return snap;
        }

        if (!sessRes.ok) throw new Error(`Session HTTP ${sessRes.status}`);
        const sess = await sessRes.json();
        const token = sess && sess.accessToken;
        const accountId = (sess && (sess.account?.id || sess.user?.id)) || 'default';
        const sessionPlan = sess && (sess.account?.planType || sess.planType);

        if (!token) {
          const snap = {
            platform: 'codex',
            accountKey: 'default',
            accountLabel: null,
            quality: 'unavailable',
            fiveHour: null,
            sevenDay: null,
            updatedAt: Date.now(),
            note: '尚未登入 ChatGPT',
          };
          await reportSnapshot(snap);
          return snap;
        }

        const headers = {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        };
        if (sess && sess.account && sess.account.id) {
          headers['ChatGPT-Account-Id'] = sess.account.id;
        }

        const usageRes = await fetch('https://chatgpt.com/backend-api/wham/usage', {
          method: 'GET',
          credentials: 'include',
          headers,
        });

        if (usageRes.status === 401 || usageRes.status === 403 || usageRes.status === 429) {
          backoffMs = backoffMs ? Math.min(MAX_BACKOFF_MS, backoffMs * 2) : 120_000;
          backoffUntil = Date.now() + backoffMs;
          const snap = {
            platform: 'codex',
            accountKey: String(accountId),
            accountLabel: formatPlanLabel(sessionPlan),
            quality: 'unavailable',
            fiveHour: null,
            sevenDay: null,
            updatedAt: Date.now(),
            note: usageRes.status === 429 ? '查詢頻率受限，自動退避中' : '目前帳號無 Codex 額度端點權限',
          };
          await reportSnapshot(snap);
          return snap;
        }

        if (usageRes.status === 404) {
          backoffMs = 0;
          backoffUntil = 0;
          const snap = {
            platform: 'codex',
            accountKey: String(accountId),
            accountLabel: formatPlanLabel(sessionPlan),
            quality: 'unavailable',
            fiveHour: null,
            sevenDay: null,
            updatedAt: Date.now(),
            note: '此方案目前沒有 5 小時／每週 Codex 額度資料',
          };
          await reportSnapshot(snap);
          return snap;
        }

        if (!usageRes.ok) throw new Error(`WHAM HTTP ${usageRes.status}`);
        const data = await usageRes.json();
        const { fiveHour, sevenDay } = extractWindows(data);
        const planLabel = formatPlanLabel(data.plan_type || data.planType || sessionPlan);
        const acctKey = String(data.account_id || data.user_id || accountId);

        backoffMs = 0;
        backoffUntil = 0;

        const hasData = Boolean(fiveHour || sevenDay);
        const snap = {
          platform: 'codex',
          accountKey: acctKey,
          accountLabel: planLabel,
          quality: hasData ? 'exact_api' : 'unavailable',
          fiveHour,
          sevenDay,
          updatedAt: Date.now(),
          note: hasData ? null : '此方案目前無 Codex 5 小時／每週額度資料',
        };
        await reportSnapshot(snap);
        return snap;
      } catch (_err) {
        backoffMs = backoffMs ? Math.min(MAX_BACKOFF_MS, backoffMs * 2) : 120_000;
        backoffUntil = Date.now() + backoffMs;
        const snap = {
          platform: 'codex',
          accountKey: 'default',
          accountLabel: null,
          quality: 'unavailable',
          fiveHour: null,
          sevenDay: null,
          updatedAt: Date.now(),
          note: '暫時無法讀取 Codex 用量',
        };
        await reportSnapshot(snap);
        return snap;
      } finally {
        inFlight = false;
      }
    }

    let lastPromptAt = 0;

    function schedulePromptRefresh() {
      const now = Date.now();
      if (now - lastPromptAt < 1500) return;
      lastPromptAt = now;
      sessionPrompts += 1;
      try {
        chrome.runtime.sendMessage({ type: 'PING_ACTIVITY', platform: 'codex', promptIncrement: 1 });
      } catch (_err) {
        // Ignore
      }
      if (promptTimer) clearTimeout(promptTimer);
      promptTimer = setTimeout(() => {
        promptTimer = null;
        if (!document.hidden) {
          void fetchUsage({ force: false });
        }
      }, POST_PROMPT_DELAY_MS);
    }

    function onKeyDown(e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        const t = e.target;
        if (t && (t.isContentEditable || t.tagName === 'TEXTAREA')) {
          schedulePromptRefresh();
        }
      }
    }

    function onClick(e) {
      const btn = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!btn) return;
      const testId = btn.getAttribute('data-testid') || '';
      const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
      if (testId.includes('send') || aria.includes('send') || aria.includes('傳送') || aria.includes('送出')) {
        schedulePromptRefresh();
      }
    }

    async function init(cachedSnapshot) {
      document.addEventListener('keydown', onKeyDown, true);
      document.addEventListener('click', onClick, true);
      try {
        await chrome.runtime.sendMessage({ type: 'PING_ACTIVITY', platform: 'codex' });
      } catch (_err) {
        // Ignore
      }
      if (CHATGPT_MATCH.test(location.hostname)) {
        const age = cachedSnapshot && cachedSnapshot.updatedAt ? Date.now() - cachedSnapshot.updatedAt : Infinity;
        if (age >= STALE_ON_LOAD_MS || !cachedSnapshot || cachedSnapshot.quality === 'unavailable') {
          void fetchUsage({ force: true });
        }
      }
    }

    function destroy() {
      destroyed = true;
      if (promptTimer) clearTimeout(promptTimer);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('click', onClick, true);
    }

    return {
      platform: 'codex',
      matches: (host) => CHATGPT_MATCH.test(host),
      init,
      refresh: () => fetchUsage({ force: true }),
      destroy,
    };
  }

  root.NightOwlAdapters = root.NightOwlAdapters || {};
  root.NightOwlAdapters.codex = createCodexAdapter;
})(typeof globalThis !== 'undefined' ? globalThis : self);
