/**
 * NightOwl Claude Adapter (claude.ai)
 * Same-origin read-only fetch of signed-in user's own 5-hour & 7-day quota.
 * Never reads chat prompt text, never touches chrome.cookies, never transmits off-device.
 */
(function (root) {
  'use strict';

  const HOST_MATCH = /(^|\.)claude\.ai$/i;
  const MIN_COOLDOWN_MS = 90_000;       // Minimum 90s between automatic polls
  const STALE_ON_LOAD_MS = 180_000;     // Auto-fetch on page load if cached > 3m old
  const POST_PROMPT_DELAY_MS = 5_000;   // Refresh ~5s after user sends a message
  const MAX_BACKOFF_MS = 15 * 60_000;

  function parseEpochMs(val) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val > 1e12 ? val : val * 1000;
    }
    if (typeof val === 'string' && val.trim()) {
      const ms = Date.parse(val);
      return Number.isFinite(ms) ? ms : null;
    }
    return null;
  }

  function normalizeWindow(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const raw = obj.utilization ?? obj.percentUsed ?? obj.used_percent ?? obj.percentage;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
    // Some variants report 0..100, defensively handle 0..1 if explicitly fractional? Claude API returns 0..100 integer/float.
    const pctUsed = Math.max(0, Math.min(100, raw));
    const resetsAt = parseEpochMs(obj.resets_at ?? obj.resetsAt ?? obj.reset_at);
    return { pctUsed, resetsAt };
  }

  function inferPlanLabel(org) {
    if (!org || typeof org !== 'object') return null;
    const caps = Array.isArray(org.capabilities) ? org.capabilities.map((c) => String(c).toLowerCase()) : [];
    const rateTier = String(org.rate_limit_tier || org.billing_type || '').toLowerCase();
    if (caps.some((c) => c.includes('enterprise')) || rateTier.includes('enterprise')) return 'Enterprise';
    if (caps.some((c) => c.includes('team')) || rateTier.includes('team')) return 'Team';
    if (caps.some((c) => c.includes('max')) || rateTier.includes('max')) return '個人（Max）';
    if (caps.some((c) => c.includes('pro')) || rateTier.includes('pro')) return '個人（Pro）';
    if (org.name && typeof org.name === 'string') return org.name.slice(0, 24);
    return 'Claude';
  }

  function createClaudeAdapter() {
    let lastFetchAt = 0;
    let backoffMs = 0;
    let backoffUntil = 0;
    let inFlight = false;
    let promptTimer = null;
    let sessionPrompts = 0;
    let destroyed = false;
    let cachedOrgId = null;

    function pickActiveOrg(orgs) {
      if (!Array.isArray(orgs) || orgs.length === 0) return null;
      // Check document.cookie for lastActiveOrg (same-origin readable cookie if non-HttpOnly)
      try {
        const m = document.cookie.match(/(?:^|;\s*)lastActiveOrg=([^;]+)/);
        if (m && m[1]) {
          const wanted = decodeURIComponent(m[1]);
          const hit = orgs.find((o) => o && (o.uuid === wanted || o.id === wanted));
          if (hit) return hit;
        }
      } catch (_err) {
        // Ignore cookie read issues
      }
      // Prefer chat-capable paid org
      const chatOrg = orgs.find((o) => o && Array.isArray(o.capabilities) && o.capabilities.includes('chat'));
      return chatOrg || orgs[0];
    }

    async function reportSnapshot(snapshot) {
      if (destroyed) return;
      try {
        await chrome.runtime.sendMessage({ type: 'USAGE_REPORT', snapshot });
      } catch (_err) {
        // Extension context may be reloading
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
        const orgRes = await fetch('https://claude.ai/api/organizations', {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        });

        if (orgRes.status === 401 || orgRes.status === 403 || orgRes.status === 429) {
          backoffMs = backoffMs ? Math.min(MAX_BACKOFF_MS, backoffMs * 2) : 120_000;
          backoffUntil = Date.now() + backoffMs;
          const snap = {
            platform: 'claude',
            accountKey: cachedOrgId || 'default',
            accountLabel: null,
            quality: 'unavailable',
            fiveHour: null,
            sevenDay: null,
            updatedAt: Date.now(),
            note: orgRes.status === 429 ? '請求頻率過高，稍後自動重試' : '尚未登入 Claude 或權限受限',
          };
          await reportSnapshot(snap);
          return snap;
        }

        if (!orgRes.ok) {
          throw new Error(`HTTP ${orgRes.status}`);
        }

        const orgs = await orgRes.json();
        const org = pickActiveOrg(orgs);
        const orgId = org && (org.uuid || org.id);
        if (!orgId) {
          const snap = {
            platform: 'claude',
            accountKey: 'default',
            accountLabel: null,
            quality: 'unavailable',
            fiveHour: null,
            sevenDay: null,
            updatedAt: Date.now(),
            note: '找不到 Claude 組織帳號',
          };
          await reportSnapshot(snap);
          return snap;
        }

        cachedOrgId = String(orgId);
        const accountLabel = inferPlanLabel(org);

        const usageRes = await fetch(`https://claude.ai/api/organizations/${encodeURIComponent(cachedOrgId)}/usage`, {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        });

        if (usageRes.status === 401 || usageRes.status === 403 || usageRes.status === 429) {
          backoffMs = backoffMs ? Math.min(MAX_BACKOFF_MS, backoffMs * 2) : 120_000;
          backoffUntil = Date.now() + backoffMs;
          const snap = {
            platform: 'claude',
            accountKey: cachedOrgId,
            accountLabel,
            quality: 'unavailable',
            fiveHour: null,
            sevenDay: null,
            updatedAt: Date.now(),
            note: usageRes.status === 429 ? '查詢頻率受限，自動退避中' : '無法存取用量端點',
          };
          await reportSnapshot(snap);
          return snap;
        }

        if (!usageRes.ok) {
          throw new Error(`Usage HTTP ${usageRes.status}`);
        }

        const data = await usageRes.json();
        const fiveHour = normalizeWindow(data && (data.five_hour || data.fiveHour));
        const sevenDay = normalizeWindow(data && (data.seven_day || data.sevenDay || data.seven_day_opus));

        // Reset backoff on success
        backoffMs = 0;
        backoffUntil = 0;

        const hasData = Boolean(fiveHour || sevenDay);
        const snap = {
          platform: 'claude',
          accountKey: cachedOrgId,
          accountLabel,
          quality: hasData ? 'exact_api' : 'unavailable',
          fiveHour,
          sevenDay,
          updatedAt: Date.now(),
          note: hasData ? null : '免費方案或目前無 5 小時／每週額度資料',
        };
        await reportSnapshot(snap);
        return snap;
      } catch (err) {
        backoffMs = backoffMs ? Math.min(MAX_BACKOFF_MS, backoffMs * 2) : 120_000;
        backoffUntil = Date.now() + backoffMs;
        const snap = {
          platform: 'claude',
          accountKey: cachedOrgId || 'default',
          accountLabel: null,
          quality: 'unavailable',
          fiveHour: null,
          sevenDay: null,
          updatedAt: Date.now(),
          note: '暫時無法讀取 Claude 用量',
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
        chrome.runtime.sendMessage({ type: 'PING_ACTIVITY', platform: 'claude', promptIncrement: 1 });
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
      // Detect Enter submission in composer without reading ANY text content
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
      const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
      if (aria.includes('send') || aria.includes('傳送') || aria.includes('送出')) {
        schedulePromptRefresh();
      }
    }

    async function init(cachedSnapshot) {
      document.addEventListener('keydown', onKeyDown, true);
      document.addEventListener('click', onClick, true);
      try {
        await chrome.runtime.sendMessage({ type: 'PING_ACTIVITY', platform: 'claude' });
      } catch (_err) {
        // Ignore
      }
      const age = cachedSnapshot && cachedSnapshot.updatedAt ? Date.now() - cachedSnapshot.updatedAt : Infinity;
      if (age >= STALE_ON_LOAD_MS || !cachedSnapshot || cachedSnapshot.quality === 'unavailable') {
        void fetchUsage({ force: true });
      }
    }

    function destroy() {
      destroyed = true;
      if (promptTimer) clearTimeout(promptTimer);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('click', onClick, true);
    }

    return {
      platform: 'claude',
      matches: (host) => HOST_MATCH.test(host),
      init,
      refresh: () => fetchUsage({ force: true }),
      destroy,
    };
  }

  root.NightOwlAdapters = root.NightOwlAdapters || {};
  root.NightOwlAdapters.claude = createClaudeAdapter;
})(typeof globalThis !== 'undefined' ? globalThis : self);
