/**
 * NightOwl Gemini Adapter (gemini.google.com)
 * Passive DOM observer for native Usage limits panel (NEVER reads chat text, NEVER fakes percentages).
 */
(function (root) {
  'use strict';

  const GEMINI_MATCH = /(^|\.)gemini\.google\.com$/i;
  const SCAN_DEBOUNCE_MS = 450;

  function parsePercent(text) {
    if (!text) return null;
    const m = text.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
    if (!m) return null;
    const val = Number(m[1]);
    if (!Number.isFinite(val) || val < 0 || val > 100) return null;
    return val;
  }

  function isRemainingText(text) {
    return /(剩餘|remaining|left|available)/i.test(text);
  }

  function parseResetHint(text) {
    if (!text) return null;
    // Relative: "in 2h 30m", "2 小時 15 分後", "45 分鐘後"
    const relEn = text.match(/in\s+(?:(\d+)\s*h(?:ours?|r)?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?/i);
    if (relEn && (relEn[1] || relEn[2])) {
      const h = Number(relEn[1] || 0);
      const m = Number(relEn[2] || 0);
      if (h > 0 || m > 0) return Date.now() + (h * 60 + m) * 60_000;
    }
    const relZh = text.match(/(?:(\d+)\s*小時)?\s*(?:(\d+)\s*分(?:鐘)?)?\s*後(?:重置|恢復|更新)/);
    if (relZh && (relZh[1] || relZh[2])) {
      const h = Number(relZh[1] || 0);
      const m = Number(relZh[2] || 0);
      if (h > 0 || m > 0) return Date.now() + (h * 60 + m) * 60_000;
    }
    // Clock time: "15:30" or "3:30 PM"
    const clock = text.match(/(\d{1,2}):(\d{2})\s*(AM|PM|上午|下午|晚上|凌晨)?/i);
    if (clock) {
      let hh = Number(clock[1]);
      const mm = Number(clock[2]);
      const tag = (clock[3] || '').toUpperCase();
      if ((tag === 'PM' || tag === '下午' || tag === '晚上') && hh < 12) hh += 12;
      if ((tag === 'AM' || tag === '凌晨') && hh === 12) hh = 0;
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
        const d = new Date();
        d.setHours(hh, mm, 0, 0);
        if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
        return d.getTime();
      }
    }
    return null;
  }

  /**
   * Inspect only Settings/Dialog/Usage containers — NEVER inspect chat message lists.
   */
  function findUsageContainers() {
    // On gemini.google.com, Usage limits appears inside a dialog, settings drawer, or dedicated settings panel
    const candidates = Array.from(
      document.querySelectorAll('[role="dialog"], mat-dialog-container, [aria-label*="Usage"], [aria-label*="用量"], [aria-label*="限制"], [data-test-id*="usage"]')
    );
    return candidates.filter((el) => {
      if (!el || el.id === 'nightowl-ext-root') return false;
      const txt = (el.textContent || '').slice(0, 1200);
      return /(usage\s*limit|用量限制|使用限制|使用量|quota|5[\s-]*hour|5\s*小時|weekly|每週|rate\s*limit)/i.test(txt);
    });
  }

  function extractFromContainer(el) {
    let fiveHour = null;
    let sevenDay = null;

    // 1. Check progressbars with aria-valuenow inside the usage panel
    const bars = Array.from(el.querySelectorAll('[role="progressbar"], progress'));
    for (const bar of bars) {
      const valNow = Number(bar.getAttribute('aria-valuenow') ?? bar.getAttribute('value'));
      const valMax = Number(bar.getAttribute('aria-valuemax') ?? bar.getAttribute('max') ?? 100);
      if (!Number.isFinite(valNow) || !Number.isFinite(valMax) || valMax <= 0) continue;
      const pct = Math.max(0, Math.min(100, (valNow / valMax) * 100));
      const container = bar.closest('section, li, [class*="row"], [class*="item"], [class*="card"], div') || bar.parentElement;
      const labelText = (container ? container.textContent : '') || '';
      const pctUsed = isRemainingText(labelText) ? Math.max(0, 100 - pct) : pct;
      const resetsAt = parseResetHint(labelText);

      if (/(5[\s-]*h|5\s*小時|short|session|hourly|滾動|短期)/i.test(labelText) && !fiveHour) {
        fiveHour = { pctUsed, resetsAt };
      } else if (/(week|7[\s-]*d|每週|7\s*天|週)/i.test(labelText) && !sevenDay) {
        sevenDay = { pctUsed, resetsAt };
      } else if (!fiveHour) {
        fiveHour = { pctUsed, resetsAt };
      } else if (!sevenDay) {
        sevenDay = { pctUsed, resetsAt };
      }
    }

    // 2. Fallback: scan short text blocks inside the usage dialog if no ARIA progressbars matched
    if (!fiveHour || !sevenDay) {
      const blocks = Array.from(el.querySelectorAll('section, li, p, div')).filter(
        (n) => n.children.length <= 4 && (n.textContent || '').length <= 200
      );
      for (const blk of blocks) {
        const txt = (blk.textContent || '').trim();
        const pct = parsePercent(txt);
        if (pct === null) continue;
        const pctUsed = isRemainingText(txt) ? Math.max(0, 100 - pct) : pct;
        const resetsAt = parseResetHint(txt);
        if (!fiveHour && /(5[\s-]*h|5\s*小時|session|short|小時|滾動)/i.test(txt)) {
          fiveHour = { pctUsed, resetsAt };
        } else if (!sevenDay && /(week|7[\s-]*d|每週|7\s*天|本週)/i.test(txt)) {
          sevenDay = { pctUsed, resetsAt };
        }
      }
    }

    return { fiveHour, sevenDay };
  }

  function createGeminiAdapter() {
    let observer = null;
    let scanTimer = null;
    let sessionPrompts = 0;
    let destroyed = false;
    let lastHash = '';

    async function reportSnapshot(snapshot) {
      if (destroyed) return;
      try {
        await chrome.runtime.sendMessage({ type: 'USAGE_REPORT', snapshot });
      } catch (_err) {
        // Ignore
      }
    }

    async function scanUsageDom({ forceReport = false } = {}) {
      if (destroyed) return null;
      const containers = findUsageContainers();
      let fiveHour = null;
      let sevenDay = null;
      for (const c of containers) {
        const res = extractFromContainer(c);
        if (res.fiveHour && !fiveHour) fiveHour = res.fiveHour;
        if (res.sevenDay && !sevenDay) sevenDay = res.sevenDay;
      }

      if (fiveHour || sevenDay) {
        const hash = JSON.stringify([fiveHour, sevenDay]);
        if (hash !== lastHash || forceReport) {
          lastHash = hash;
          const snap = {
            platform: 'gemini',
            accountKey: 'gemini-web',
            accountLabel: 'Gemini',
            quality: 'dom_sync',
            fiveHour,
            sevenDay,
            updatedAt: Date.now(),
            note: null,
          };
          await reportSnapshot(snap);
          return snap;
        }
      } else if (forceReport) {
        // Honest fallback: never fake percentages! Keep previous dom_sync if SW has one; just ping activity.
        try {
          await chrome.runtime.sendMessage({ type: 'PING_ACTIVITY', platform: 'gemini' });
        } catch (_err) {
          // Ignore
        }
      }
      return null;
    }

    function scheduleScan() {
      if (scanTimer || destroyed) return;
      scanTimer = setTimeout(() => {
        scanTimer = null;
        if (!document.hidden) {
          void scanUsageDom({ forceReport: false });
        }
      }, SCAN_DEBOUNCE_MS);
    }

    let lastPromptAt = 0;

    function pingPrompt() {
      const now = Date.now();
      if (now - lastPromptAt < 1500) return;
      lastPromptAt = now;
      sessionPrompts += 1;
      try {
        chrome.runtime.sendMessage({ type: 'PING_ACTIVITY', platform: 'gemini', promptIncrement: 1 });
      } catch (_err) {
        // Ignore
      }
    }

    function onKeyDown(e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        const t = e.target;
        if (t && (t.isContentEditable || t.tagName === 'TEXTAREA')) {
          pingPrompt();
        }
      }
    }

    function onClick(e) {
      const btn = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!btn) return;
      const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
      if (aria.includes('send') || aria.includes('submit') || aria.includes('傳送') || aria.includes('送出')) {
        pingPrompt();
      }
    }

    async function init() {
      document.addEventListener('keydown', onKeyDown, true);
      document.addEventListener('click', onClick, true);
      try {
        await chrome.runtime.sendMessage({ type: 'PING_ACTIVITY', platform: 'gemini' });
      } catch (_err) {
        // Ignore
      }
      observer = new MutationObserver(() => {
        scheduleScan();
      });
      if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true });
      }
      void scanUsageDom({ forceReport: false });
    }

    function destroy() {
      destroyed = true;
      if (scanTimer) clearTimeout(scanTimer);
      if (observer) observer.disconnect();
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('click', onClick, true);
    }

    return {
      platform: 'gemini',
      matches: (host) => GEMINI_MATCH.test(host),
      init,
      refresh: () => scanUsageDom({ forceReport: true }),
      destroy,
    };
  }

  root.NightOwlAdapters = root.NightOwlAdapters || {};
  root.NightOwlAdapters.gemini = createGeminiAdapter;
})(typeof globalThis !== 'undefined' ? globalThis : self);
