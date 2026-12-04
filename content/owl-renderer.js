/**
 * NightOwl Shadow DOM Renderer — Proportional Owl Widget, Drag-to-Resize Handle,
 * Hover InfoBubble, Context Menu, Lightweight Timer Dialog, Flight Canvas/Layer, and Reminder Scenes.
 * Strict CSP compliant: zero inline scripts/handlers, zero innerHTML for user data.
 */
(function (root) {
  'use strict';

  const HOOT_MS = 1600;
  const FONT_STACK = '"Microsoft JhengHei UI", "PingFang TC", "Noto Sans TC", system-ui, -apple-system, sans-serif';

  function shared() {
    return root.NightOwlShared || {};
  }

  function i18n() {
    return root.NightOwlI18n || shared().i18n || null;
  }

  function t(lang, key, params) {
    const api = i18n();
    if (api && api.t) return api.t(lang, key, params);
    return String(key);
  }

  function normalizeLang(code) {
    const api = i18n();
    return api && api.normalizeLang ? api.normalizeLang(code) : (code || 'zh-TW');
  }

  function applyRtlDir(node, lang) {
    const api = i18n();
    if (node && api && api.isRtl) {
      node.setAttribute('dir', api.isRtl(lang) ? 'rtl' : 'ltr');
    }
  }

  function flightApi() {
    return root.NightOwlFlight;
  }

  function spriteUrl(color, pose) {
    const safeColor = ['navy', 'orange', 'red', 'gray'].includes(color) ? color : 'navy';
    const safePose = pose || '01_idle';
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
      return chrome.runtime.getURL(`assets/owl/${safeColor}/${safePose}.webp`);
    }
    return `assets/owl/${safeColor}/${safePose}.webp`;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICON_PATHS = {
    refresh: [['path', { d: 'M21 12a9 9 0 1 1-2.64-6.36' }], ['polyline', { points: '21 3 21 9 15 9' }]],
    timer: [['circle', { cx: '12', cy: '13', r: '8' }], ['path', { d: 'M12 9v4l2.5 1.5' }], ['path', { d: 'M9 2h6' }]],
    close: [['line', { x1: '18', y1: '6', x2: '6', y2: '18' }], ['line', { x1: '6', y1: '6', x2: '18', y2: '18' }]],
    break: [['path', { d: 'M17 8h1a4 4 0 1 1 0 8h-1' }], ['path', { d: 'M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z' }], ['line', { x1: '6', y1: '2', x2: '6', y2: '4' }], ['line', { x1: '10', y1: '2', x2: '10', y2: '4' }]],
    flight: [['path', { d: 'M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z' }], ['line', { x1: '16', y1: '8', x2: '2', y2: '22' }]],
    summary: [['line', { x1: '18', y1: '20', x2: '18', y2: '10' }], ['line', { x1: '12', y1: '20', x2: '12', y2: '4' }], ['line', { x1: '6', y1: '20', x2: '6', y2: '14' }]],
    moon: [['path', { d: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z' }]],
    dock: [['rect', { x: '3', y: '4', width: '18', height: '16', rx: '2' }], ['line', { x1: '15', y1: '4', x2: '15', y2: '20' }]],
    screensaver: [['rect', { x: '2', y: '3', width: '20', height: '14', rx: '2' }], ['line', { x1: '8', y1: '21', x2: '16', y2: '21' }], ['line', { x1: '12', y1: '17', x2: '12', y2: '21' }]],
    volumeOn: [['polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' }], ['path', { d: 'M15.54 8.46a5 5 0 0 1 0 7.07' }], ['path', { d: 'M19.07 4.93a10 10 0 0 1 0 14.14' }]],
    volumeOff: [['polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' }], ['line', { x1: '23', y1: '9', x2: '17', y2: '15' }], ['line', { x1: '17', y1: '9', x2: '23', y2: '15' }]],
    size: [['polyline', { points: '15 3 21 3 21 9' }], ['polyline', { points: '9 21 3 21 3 15' }], ['line', { x1: '21', y1: '3', x2: '14', y2: '10' }], ['line', { x1: '3', y1: '21', x2: '10', y2: '14' }]],
    eyeOff: [['path', { d: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94' }], ['path', { d: 'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19' }], ['line', { x1: '1', y1: '1', x2: '23', y2: '23' }]],
    settings: [['circle', { cx: '12', cy: '12', r: '3' }], ['path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }]],
    power: [['path', { d: 'M18.36 6.64a9 9 0 1 1-12.73 0' }], ['line', { x1: '12', y1: '2', x2: '12', y2: '12' }]],
  };

  function makeMenuIcon(name, size = 14) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.85');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'no-menu-svg');
    const specs = ICON_PATHS[name] || [];
    for (const [tag, attrs] of specs) {
      const child = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        child.setAttribute(k, v);
      }
      svg.appendChild(child);
    }
    return svg;
  }

  function preventFocusSteal(node) {
    node.addEventListener('mousedown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) {
        return;
      }
      e.preventDefault();
    });
  }

  const SHADOW_CSS = `
    :host {
      all: initial;
      font-family: ${FONT_STACK};
      --no-surface: rgba(255, 255, 255, 0.96);
      --no-surface-subtle: #F2F4F9;
      --no-border: rgba(30, 42, 72, 0.14);
      --no-divider: rgba(30, 42, 72, 0.09);
      --no-text: #1B2338;
      --no-text-sec: #45506B;
      --no-text-muted: #66728E;
      --no-accent: #1E2A48;
      --no-hover: rgba(30, 42, 72, 0.065);
      --no-danger: #C62A32;
      --no-shadow: 0 6px 18px rgba(15, 23, 42, 0.14), 0 1px 3px rgba(15, 23, 42, 0.08);
      color: var(--no-text);
      box-sizing: border-box;
    }
    @media (prefers-color-scheme: dark) {
      :host {
        --no-surface: rgba(24, 32, 52, 0.95);
        --no-surface-subtle: rgba(38, 49, 77, 0.92);
        --no-border: rgba(148, 163, 184, 0.22);
        --no-divider: rgba(148, 163, 184, 0.14);
        --no-text: #F1F5F9;
        --no-text-sec: #CBD5E1;
        --no-text-muted: #94A3B8;
        --no-accent: #7DA8F8;
        --no-hover: rgba(125, 168, 248, 0.12);
        --no-danger: #F87171;
        --no-shadow: 0 8px 22px rgba(0, 0, 0, 0.42), 0 1px 3px rgba(0, 0, 0, 0.3);
      }
    }
    *, *::before, *::after {
      box-sizing: border-box;
      font-family: ${FONT_STACK};
    }

    .no-stage {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483647;
      overflow: hidden;
    }

    /* ---- Perched Owl Widget ---- */
    .no-owl-wrap {
      position: fixed;
      pointer-events: auto;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
      display: flex;
      flex-direction: column;
      align-items: center;
      cursor: grab;
      will-change: transform, opacity;
      transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.24s ease;
    }
    .no-owl-wrap.dragging,
    .no-owl-wrap.resizing {
      transition: none;
    }
    .no-owl-wrap.dragging {
      cursor: grabbing;
    }
    .no-owl-wrap.edge-tucked-right {
      transform: translateX(52%);
      opacity: 0.42;
    }
    .no-owl-wrap.edge-tucked-left {
      transform: translateX(-52%);
      opacity: 0.42;
    }
    .no-owl-wrap.edge-tucked-right:hover,
    .no-owl-wrap.edge-tucked-left:hover {
      transform: translateX(0);
      opacity: 1;
    }
    .no-owl-wrap.hidden-away {
      visibility: hidden;
      pointer-events: none;
    }

    .no-owl-body {
      position: relative;
      flex-shrink: 0;
    }

    .no-halo {
      position: absolute;
      inset: -4%;
      border-radius: 50%;
      pointer-events: none;
      display: none;
      background: radial-gradient(circle, rgba(245,184,65,0) 58%, rgba(245,184,65,0.58) 76%, rgba(245,184,65,0) 100%);
      box-shadow: inset 0 0 0 3px rgba(245,184,65,0.85);
      animation: no-halo-pulse 1.3s ease-in-out infinite;
    }
    .no-halo.active {
      display: block;
    }
    @keyframes no-halo-pulse {
      0%, 100% { opacity: 0.3; transform: scale(0.97); }
      50% { opacity: 1; transform: scale(1.03); }
    }

    .no-owl-img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: contain;
      pointer-events: none;
      -webkit-user-drag: none;
    }

    /* ---- Left-Foot Platform Badge (2-letter pill: CX / GM / CL) ---- */
    .no-plat-badge {
      position: absolute;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      letter-spacing: -0.02em;
      color: #FFFFFF;
      box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.95), 0 1px 4px rgba(15, 23, 42, 0.25);
      pointer-events: none;
      line-height: 1;
      white-space: nowrap;
      transform: translate(-50%, -50%);
    }

    /* ---- Right-Foot Mini Battery ---- */
    .no-battery-pill {
      position: absolute;
      display: inline-flex;
      align-items: center;
      background: rgba(255, 255, 255, 0.95);
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.16);
      pointer-events: none;
      white-space: nowrap;
      line-height: 1;
    }
    .no-battery-pill.low-flash {
      animation: no-bat-flash 1.6s ease-in-out infinite;
    }
    @keyframes no-bat-flash {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.25; }
    }
    .no-bat-shell {
      position: relative;
      display: inline-flex;
      align-items: center;
      background: #E2E5EC;
      border-style: solid;
      border-color: #3A4054;
      overflow: hidden;
      flex-shrink: 0;
    }
    .no-bat-fill {
      height: 100%;
      background: #3A4054;
      transition: width 0.25s ease;
    }
    .no-bat-div {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 1px;
      background: rgba(255, 255, 255, 0.65);
      pointer-events: none;
    }
    .no-bat-nub {
      background: #3A4054;
      border-radius: 0 2px 2px 0;
      flex-shrink: 0;
    }
    .no-bat-text {
      color: #3A4054;
      font-weight: 800;
      letter-spacing: -0.02em;
    }

    /* ---- Corner Drag-to-Resize Handle ---- */
    .no-resize-handle {
      position: absolute;
      right: -4px;
      bottom: -4px;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: rgba(30, 42, 72, 0.72);
      border: 1.5px solid rgba(255, 255, 255, 0.92);
      box-shadow: 0 1px 5px rgba(0, 0, 0, 0.25);
      cursor: nwse-resize;
      opacity: 0;
      transition: opacity 0.16s ease, transform 0.16s ease;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: auto;
      z-index: 4;
    }
    .no-owl-wrap:hover .no-resize-handle,
    .no-owl-wrap.resizing .no-resize-handle {
      opacity: 0.92;
    }
    .no-resize-handle:hover {
      transform: scale(1.12);
      background: #1E2A48;
    }
    .no-resize-grip {
      width: 7px;
      height: 7px;
      border-right: 2px solid #FFFFFF;
      border-bottom: 2px solid #FFFFFF;
      border-radius: 1px;
      transform: translate(-0.5px, -0.5px);
    }
    .no-size-tip {
      position: absolute;
      right: -8px;
      bottom: -24px;
      background: #1E2A48;
      color: #FFFFFF;
      font-size: 11px;
      font-weight: 700;
      padding: 2px 7px;
      border-radius: 999px;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
      pointer-events: none;
      white-space: nowrap;
      display: none;
      z-index: 5;
    }
    .no-owl-wrap.resizing .no-size-tip {
      display: block;
    }

    /* ---- Quick Screensaver Trigger Button (Owl Exterior Top-Right) ---- */
    .no-ss-quick-btn {
      position: absolute;
      top: -4px;
      right: -4px;
      width: 24px;
      height: 24px;
      padding: 0;
      border-radius: 50%;
      background: rgba(30, 42, 72, 0.86);
      border: 1.5px solid rgba(255, 255, 255, 0.94);
      color: #F8FAFC;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.28);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      opacity: 0.84;
      transform: scale(0.96);
      transition: opacity 0.16s ease, transform 0.16s ease, background 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
      pointer-events: auto;
      z-index: 4;
    }
    .no-owl-wrap:hover .no-ss-quick-btn {
      opacity: 1;
      transform: scale(1);
    }
    .no-ss-quick-btn:hover {
      background: #141E38;
      border-color: #F5B841;
      color: #FDE68A;
      transform: scale(1.12);
      box-shadow: 0 3px 10px rgba(245, 184, 65, 0.35), 0 2px 6px rgba(15, 23, 42, 0.35);
    }
    .no-ss-quick-btn:active {
      transform: scale(0.95);
    }
    .no-ss-quick-btn:focus-visible {
      outline: 2px solid #F5B841;
      outline-offset: 2px;
      opacity: 1;
    }
    .no-owl-wrap.dragging .no-ss-quick-btn,
    .no-owl-wrap.resizing .no-ss-quick-btn {
      opacity: 0;
      pointer-events: none;
    }
    .no-owl-wrap.edge-tucked-right:not(:hover) .no-ss-quick-btn,
    .no-owl-wrap.edge-tucked-left:not(:hover) .no-ss-quick-btn {
      opacity: 0.35;
    }

    /* ---- Quick Mute Trigger Button (Owl Exterior Mid-Right) ---- */
    .no-mute-quick-btn {
      position: absolute;
      top: 49px;
      right: -6px;
      width: 24px;
      height: 24px;
      padding: 0;
      border-radius: 50%;
      background: rgba(30, 42, 72, 0.86);
      border: 1.5px solid rgba(255, 255, 255, 0.94);
      color: #F8FAFC;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.28);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      opacity: 0.84;
      transform: scale(0.96);
      transition: opacity 0.16s ease, transform 0.16s ease, background 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease, color 0.16s ease;
      pointer-events: auto;
      z-index: 4;
    }
    .no-owl-wrap:hover .no-mute-quick-btn {
      opacity: 1;
      transform: scale(1);
    }
    .no-mute-quick-btn:hover {
      background: #141E38;
      border-color: #F5B841;
      color: #FDE68A;
      transform: scale(1.12);
      box-shadow: 0 3px 10px rgba(245, 184, 65, 0.35), 0 2px 6px rgba(15, 23, 42, 0.35);
    }
    .no-mute-quick-btn.is-muted {
      background: rgba(180, 52, 52, 0.92);
      border-color: rgba(254, 226, 226, 0.96);
      color: #FEF2F2;
      opacity: 0.96;
    }
    .no-mute-quick-btn.is-muted:hover {
      background: rgba(153, 27, 27, 0.98);
      border-color: #FECACA;
      color: #FFFFFF;
      transform: scale(1.12);
      box-shadow: 0 3px 10px rgba(220, 38, 38, 0.36), 0 2px 6px rgba(15, 23, 42, 0.35);
    }
    .no-mute-quick-btn:active {
      transform: scale(0.95);
    }
    .no-mute-quick-btn:focus-visible {
      outline: 2px solid #F5B841;
      outline-offset: 2px;
      opacity: 1;
    }
    .no-owl-wrap.dragging .no-mute-quick-btn,
    .no-owl-wrap.resizing .no-mute-quick-btn {
      opacity: 0;
      pointer-events: none;
    }
    .no-owl-wrap.edge-tucked-right:not(:hover) .no-mute-quick-btn,
    .no-owl-wrap.edge-tucked-left:not(:hover) .no-mute-quick-btn {
      opacity: 0.35;
    }

    /* ---- Foot Status Pill ---- */
    .no-foot-pill {
      margin-top: 2px;
      background: rgba(255, 255, 255, 0.94);
      color: #3A4054;
      border: 1px solid rgba(221, 224, 232, 0.85);
      border-radius: 999px;
      padding: 2px 9px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      box-shadow: 0 1px 4px rgba(15, 23, 42, 0.12);
      line-height: 1.3;
      pointer-events: none;
    }

    /* ---- Hover InfoBubble (Flagship Mini Dashboard Card) ---- */
    .no-info-bubble {
      position: fixed;
      pointer-events: auto;
      background: var(--no-surface);
      backdrop-filter: blur(14px) saturate(1.4);
      -webkit-backdrop-filter: blur(14px) saturate(1.4);
      border: 1px solid var(--no-border);
      border-radius: 15px;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08);
      padding: 13px 14px;
      width: 318px;
      font-size: 12px;
      line-height: 1.45;
      color: var(--no-text);
      display: none;
      z-index: 10;
    }
    .no-info-bubble.open {
      display: block;
      animation: no-pop-in 0.16s cubic-bezier(0.22, 1, 0.36, 1);
    }
    @keyframes no-pop-in {
      from { opacity: 0; transform: translateY(4px) scale(0.985); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    .no-info-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 10px;
    }
    .no-info-title {
      font-weight: 700;
      font-size: 13px;
      color: var(--no-text);
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .no-info-pbadge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 24px;
      height: 20px;
      padding: 0 5px;
      border-radius: 6px;
      color: #FFFFFF;
      font-size: 10px;
      font-weight: 800;
      letter-spacing: -0.02em;
      flex-shrink: 0;
    }
    .no-tag {
      font-size: 10px;
      font-weight: 700;
      padding: 2px 7px;
      border-radius: 999px;
      background: var(--no-surface-subtle);
      color: var(--no-text-sec);
      flex-shrink: 0;
    }
    .no-tag.exact_api { background: rgba(13, 138, 100, 0.14); color: #0D8A64; }
    .no-tag.dom_sync { background: rgba(66, 133, 244, 0.15); color: #3B82F6; }
    .no-tag.unavailable { background: var(--no-surface-subtle); color: var(--no-text-muted); }

    .no-mini-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      border: 1px solid var(--no-border);
      background: var(--no-surface-subtle);
      color: var(--no-text);
      border-radius: 8px;
      padding: 3px 8px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background 0.14s ease, border-color 0.14s ease;
    }
    .no-mini-btn:hover { background: var(--no-hover); border-color: var(--no-accent); }
    .no-mini-btn.primary {
      background: var(--no-accent);
      color: #FFFFFF;
      border-color: var(--no-accent);
      margin-top: 6px;
    }
    .no-mini-btn.primary:hover { opacity: 0.9; }

    .no-info-meters {
      background: var(--no-surface-subtle);
      border: 1px solid var(--no-divider);
      border-radius: 11px;
      padding: 9px 11px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .no-meter-block {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .no-meter-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 6px;
    }
    .no-meter-label {
      font-size: 11px;
      font-weight: 700;
      color: var(--no-text-sec);
    }
    .no-meter-sub {
      font-size: 10.5px;
      color: var(--no-text-muted);
      margin-right: auto;
      margin-left: 4px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .no-meter-val {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 12.5px;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
      color: var(--no-text);
      flex-shrink: 0;
    }
    .no-meter-track {
      width: 100%;
      height: 6px;
      border-radius: 999px;
      background: rgba(148, 163, 184, 0.22);
      overflow: hidden;
    }
    .no-meter-fill {
      height: 100%;
      border-radius: 999px;
      transition: width 0.28s ease;
    }
    .no-info-updated {
      font-size: 10.5px;
      color: var(--no-text-muted);
      text-align: right;
      margin-top: -2px;
    }

    .no-info-line {
      margin: 2px 0;
      color: var(--no-text);
      font-variant-numeric: tabular-nums;
    }
    .no-info-muted {
      color: var(--no-text-muted);
      font-size: 11px;
    }
    .no-info-divider {
      height: 1px;
      background: var(--no-divider);
      margin: 9px 0;
    }
    .no-plat-strip {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
    }
    .no-plat-chip {
      display: flex;
      flex-direction: column;
      gap: 3px;
      padding: 6px 7px;
      border-radius: 10px;
      background: var(--no-surface-subtle);
      border: 1px solid var(--no-divider);
      font-size: 10.5px;
      line-height: 1.25;
      font-variant-numeric: tabular-nums;
    }
    .no-plat-chip.active {
      border-color: var(--no-accent);
      background: var(--no-surface);
      box-shadow: 0 1px 4px rgba(30, 42, 72, 0.1);
    }
    .no-plat-chip-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      font-weight: 700;
      color: var(--no-text);
    }
    .no-plat-chip-tag {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 10.5px;
      font-weight: 800;
    }
    .no-plat-chip-sub {
      display: flex;
      align-items: center;
      gap: 4px;
      font-size: 10px;
      color: var(--no-text-muted);
    }
    .no-dot {
      width: 6.5px;
      height: 6.5px;
      border-radius: 50%;
      display: inline-block;
      flex-shrink: 0;
    }
    .no-info-footer {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .no-info-stat-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11.5px;
      color: var(--no-text-sec);
      font-variant-numeric: tabular-nums;
    }
    .no-info-stat-left {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .no-info-stat-left svg {
      flex-shrink: 0;
      opacity: 0.72;
    }
    .no-info-timer-pill {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 8px;
      border-radius: 8px;
      background: rgba(232, 116, 42, 0.1);
      color: var(--no-text);
      font-size: 11px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }

    /* ---- Context Menu (Flagship Popover) ---- */
    .no-menu {
      position: fixed;
      pointer-events: auto;
      background: var(--no-surface);
      backdrop-filter: blur(12px) saturate(1.35);
      -webkit-backdrop-filter: blur(12px) saturate(1.35);
      border: 1px solid var(--no-border);
      border-radius: 13px;
      box-shadow: var(--no-shadow);
      padding: 6px;
      min-width: 262px;
      max-height: calc(100vh - 20px);
      overflow-y: auto;
      display: none;
      z-index: 20;
    }
    .no-menu.open {
      display: block;
    }
    .no-menu-item {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 7px 10px;
      border: none;
      background: transparent;
      border-radius: 8px;
      font-size: 12.5px;
      font-weight: 500;
      color: var(--no-text);
      cursor: pointer;
      text-align: left;
      white-space: nowrap;
      transition: background 0.14s ease, color 0.14s ease;
    }
    .no-menu-item:hover {
      background: var(--no-hover);
    }
    .no-menu[dir="rtl"] .no-menu-item {
      text-align: right;
    }
    .no-info-bubble[dir="rtl"] .no-info-updated {
      text-align: left;
    }
    .no-info-bubble[dir="rtl"] .no-meter-sub {
      margin-left: auto;
      margin-right: 4px;
    }
    .no-menu-item.danger {
      color: var(--no-danger);
    }
    .no-menu-item.danger:hover {
      background: rgba(198, 42, 50, 0.11);
    }
    .no-menu-item:disabled {
      color: var(--no-text-muted);
      opacity: 0.6;
      cursor: default;
    }
    .no-menu-item:disabled:hover {
      background: transparent;
    }
    .no-menu-left {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      min-width: 0;
    }
    .no-menu-svg {
      flex-shrink: 0;
      opacity: 0.78;
    }
    .no-menu-item:hover .no-menu-svg {
      opacity: 1;
    }
    .no-menu-check {
      font-size: 12px;
      font-weight: 800;
      color: var(--no-accent);
    }
    .no-menu-sep {
      height: 1px;
      background: var(--no-divider);
      margin: 4px 6px;
    }
    .no-menu-size-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      color: var(--no-text-sec);
      white-space: nowrap;
    }
    .no-size-pills {
      display: inline-flex;
      gap: 3px;
      padding: 2px;
      border-radius: 8px;
      background: var(--no-surface-subtle);
      border: 1px solid var(--no-border);
    }
    .no-size-pill {
      border: none;
      background: transparent;
      color: var(--no-text-sec);
      border-radius: 6px;
      padding: 3px 8px;
      font-size: 11px;
      font-weight: 700;
      white-space: nowrap;
      cursor: pointer;
      transition: background 0.14s ease, color 0.14s ease;
    }
    .no-size-pill:hover {
      color: var(--no-text);
    }
    .no-size-pill.active {
      background: var(--no-accent);
      color: #FFFFFF;
    }

    /* ---- Inline Timer Modal ---- */
    .no-modal {
      position: fixed;
      pointer-events: auto;
      background: var(--no-surface);
      backdrop-filter: blur(12px) saturate(1.35);
      -webkit-backdrop-filter: blur(12px) saturate(1.35);
      border: 1px solid var(--no-border);
      border-radius: 14px;
      box-shadow: var(--no-shadow);
      padding: 15px 16px;
      width: 300px;
      display: none;
      z-index: 25;
      font-size: 13px;
      color: var(--no-text);
    }
    .no-modal.open {
      display: block;
    }
    .no-modal h3 {
      margin: 0 0 10px 0;
      font-size: 14.5px;
      font-weight: 800;
      color: var(--no-text);
    }
    .no-modal-row {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 8px;
    }
    .no-modal-presets-label {
      font-size: 11.5px;
      color: var(--no-text-muted);
      margin-bottom: 5px;
    }
    .no-modal-presets {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 5px;
      margin-bottom: 10px;
    }
    .no-modal-preset-btn {
      border: 1px solid var(--no-border);
      background: var(--no-surface-subtle);
      color: var(--no-text);
      border-radius: 8px;
      padding: 6px 4px;
      font-size: 11.5px;
      font-weight: 700;
      cursor: pointer;
      transition: background 0.14s, border-color 0.14s, color 0.14s;
    }
    .no-modal-preset-btn:hover {
      background: var(--no-accent);
      border-color: var(--no-accent);
      color: #FFFFFF;
    }
    .no-modal input[type="number"],
    .no-modal input[type="time"],
    .no-modal input[type="text"] {
      border: 1px solid var(--no-border);
      border-radius: 8px;
      padding: 5px 8px;
      font-size: 13px;
      color: var(--no-text);
      background: var(--no-surface-subtle);
    }
    .no-modal input[type="text"] {
      width: 100%;
    }
    .no-modal-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 10px;
    }

    /* ---- Flight Layer ---- */
    .no-flight-actor {
      position: fixed;
      left: 0;
      top: 0;
      width: 0;
      height: 0;
      pointer-events: none;
      will-change: transform;
      display: none;
      z-index: 15;
    }
    .no-flight-actor.active {
      display: block;
    }
    .no-flight-img {
      position: absolute;
      pointer-events: none;
      -webkit-user-drag: none;
      transform-origin: 0 0;
    }

    /* ---- Reminder Card (Adaptive Light/Dark) ---- */
    .no-card {
      position: fixed;
      pointer-events: auto;
      background: var(--no-surface);
      backdrop-filter: blur(12px) saturate(1.35);
      -webkit-backdrop-filter: blur(12px) saturate(1.35);
      border: 1px solid var(--no-border);
      border-radius: 16px;
      box-shadow: var(--no-shadow);
      padding: 14px 17px;
      min-width: 318px;
      max-width: 468px;
      display: flex;
      gap: 13px;
      align-items: flex-start;
      opacity: 0;
      transition: opacity 0.22s ease;
      z-index: 30;
      color: var(--no-text);
    }
    .no-card.visible {
      opacity: 1;
    }
    .no-card-pic {
      width: 84px;
      height: 84px;
      object-fit: contain;
      flex-shrink: 0;
    }
    .no-card-col {
      flex: 1;
      min-width: 0;
    }
    .no-card-title {
      font-size: 15.5px;
      font-weight: 800;
      color: var(--no-text);
      margin-bottom: 5px;
    }
    .no-card-body {
      font-size: 13px;
      color: var(--no-text-sec);
      white-space: pre-line;
      margin-bottom: 11px;
      line-height: 1.65;
      font-variant-numeric: tabular-nums;
    }
    .no-card-btns {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 6px;
    }
    .no-btn {
      font-size: 12.5px;
      padding: 6px 14px;
      border-radius: 9px;
      border: 1px solid var(--no-border);
      background: var(--no-surface-subtle);
      color: var(--no-text);
      cursor: pointer;
      font-weight: 600;
      transition: background 0.14s ease, opacity 0.14s ease;
    }
    .no-btn:hover { background: var(--no-hover); }
    .no-btn.primary {
      background: var(--no-accent);
      color: #FFFFFF;
      border-color: var(--no-accent);
    }
    .no-btn.primary:hover { opacity: 0.9; }
    .no-btn:disabled {
      color: var(--no-text-muted);
      opacity: 0.5;
      cursor: not-allowed;
    }
    .no-card-count {
      font-size: 11px;
      color: var(--no-text-muted);
      font-variant-numeric: tabular-nums;
    }

    @media (prefers-reduced-motion: reduce) {
      .no-owl-wrap, .no-card {
        transition-duration: 0.01ms !important;
        animation: none !important;
      }
    }

    /* ---- Feedback Toast ---- */
    .no-toast {
      position: fixed;
      pointer-events: none;
      background: rgba(30, 42, 72, 0.92);
      color: #FFFFFF;
      font-size: 12px;
      font-weight: 600;
      padding: 6px 12px;
      border-radius: 999px;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
      opacity: 0;
      transition: opacity 0.2s ease;
      z-index: 35;
    }
    .no-toast.visible {
      opacity: 1;
    }
  `;

  function createOwlRenderer(shadowRoot, callbacks) {
    const style = document.createElement('style');
    style.textContent = SHADOW_CSS;
    shadowRoot.appendChild(style);

    const stage = el('div', 'no-stage');
    shadowRoot.appendChild(stage);

    // ---- Perched Owl DOM ----
    const owlWrap = el('div', 'no-owl-wrap');
    preventFocusSteal(owlWrap);

    const owlBody = el('div', 'no-owl-body');
    const haloEl = el('div', 'no-halo');
    const owlImg = el('img', 'no-owl-img');
    owlImg.alt = 'NightOwl';
    owlImg.draggable = false;

    const platBadge = el('div', 'no-plat-badge', 'CX');

    // Mini battery
    const batPill = el('div', 'no-battery-pill');
    const batShell = el('div', 'no-bat-shell');
    const batFill = el('div', 'no-bat-fill');
    batShell.appendChild(batFill);
    for (let k = 1; k <= 3; k++) {
      const div = el('div', 'no-bat-div');
      div.style.left = `${k * 25}%`;
      batShell.appendChild(div);
    }
    const batNub = el('div', 'no-bat-nub');
    const batText = el('span', 'no-bat-text', '?');
    batPill.append(batShell, batNub, batText);

    // Corner Drag-to-Resize Handle
    const resizeHandle = el('div', 'no-resize-handle');
    resizeHandle.title = '拖曳調整貓頭鷹大小';
    resizeHandle.appendChild(el('div', 'no-resize-grip'));
    const sizeTip = el('div', 'no-size-tip', '130px');

    // Exterior Top-Right Quick Screensaver Button (1-click instant protect)
    const ssQuickBtn = el('button', 'no-ss-quick-btn');
    ssQuickBtn.type = 'button';
    ssQuickBtn.title = t('zh-TW', 'owlMiniScreensaverTitle');
    ssQuickBtn.setAttribute('aria-label', t('zh-TW', 'owlMiniScreensaverTitle'));
    ssQuickBtn.appendChild(makeMenuIcon('screensaver', 12));
    ssQuickBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    ssQuickBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      triggerScreensaver(true);
    });

    // Exterior Mid-Right Quick Mute Button (Library / Meeting 1-click mute)
    const muteQuickBtn = el('button', 'no-mute-quick-btn');
    muteQuickBtn.type = 'button';
    muteQuickBtn.title = t('zh-TW', 'headerMuteTitle');
    muteQuickBtn.setAttribute('aria-label', t('zh-TW', 'headerMuteTitle'));
    muteQuickBtn.appendChild(makeMenuIcon('volumeOn', 12));
    muteQuickBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    muteQuickBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const st = (latestState && latestState.settings) || {};
      const lang = getLang(latestState);
      const isCurrentlyEnabled = st.soundEnabled !== false;
      const next = !isCurrentlyEnabled;
      if (callbacks.onToggleSound) callbacks.onToggleSound(next);
      showToast(t(lang, next ? 'toastUnmuted' : 'toastMuted'));
    });

    owlBody.append(haloEl, owlImg, platBadge, batPill, ssQuickBtn, muteQuickBtn, resizeHandle, sizeTip);
    const footPill = el('div', 'no-foot-pill', t('zh-TW', 'owlFootOpen', { clock: '00:00' }));
    owlWrap.append(owlBody, footPill);
    stage.appendChild(owlWrap);

    // ---- InfoBubble ----
    const infoBubble = el('div', 'no-info-bubble');
    preventFocusSteal(infoBubble);
    stage.appendChild(infoBubble);

    // ---- Context Menu ----
    const menuEl = el('div', 'no-menu');
    preventFocusSteal(menuEl);
    stage.appendChild(menuEl);

    // ---- Inline Timer Modal ----
    const timerModal = el('div', 'no-modal');
    stage.appendChild(timerModal);

    // ---- Flight Layer ----
    const flightActor = el('div', 'no-flight-actor');
    const flightImgs = [el('img', 'no-flight-img'), el('img', 'no-flight-img'), el('img', 'no-flight-img')];
    for (const img of flightImgs) {
      img.alt = '';
      img.draggable = false;
      img.style.display = 'none';
      flightActor.appendChild(img);
    }
    stage.appendChild(flightActor);

    // ---- Toast ----
    const toastEl = el('div', 'no-toast');
    stage.appendChild(toastEl);

    // ---- Internal State ----
    let currentSize = 130;
    let currentColor = 'navy';
    let currentBasePose = '01_idle';
    let overridePose = null;
    let overrideUntil = 0;
    let isAway = false;
    let blinkUntil = 0;
    let nextBlinkAt = performance.now() + 4500;
    let latestState = null;
    let activeCard = null;
    let activeCardTimer = null;
    let sceneRunning = false;
    let returningHome = false;
    let hootTimerId = null;
    let lastRoute = null;
    let activeFlight = null;
    let flightIdleMode = null; // { kind: 'yawn'|'wiggle', startMs, pose, size, eye }
    let flightColor = 'navy';
    let flightOnLand = null;
    let flightRafId = null;
    let flightLastTs = 0;
    let restPose = '01_idle';
    let restSize = 130;
    let extraScale = 1.0;
    let extraTilt = 0.0;
    let lastFrame = null;
    let hoverOpen = false;
    let hoverHideTimer = null;
    let lastInfoBubbleStateRef = null;
    let lastInfoBubbleRenderMs = 0;
    let toastTimer = null;
    let lastOwlImgSrc = '';
    let lastMuteUiKey = '';
    let lastQuickLang = '';

    function getLang(stateObj) {
      const st = (stateObj && stateObj.settings) || (latestState && latestState.settings) || {};
      return normalizeLang(st.language);
    }

    function syncQuickButtonsUi(soundEnabled, lang) {
      const muted = soundEnabled === false;
      const muteKey = `${muted ? '1' : '0'}:${lang}`;
      if (muteKey !== lastMuteUiKey) {
        lastMuteUiKey = muteKey;
        muteQuickBtn.classList.toggle('is-muted', muted);
        muteQuickBtn.textContent = '';
        muteQuickBtn.appendChild(makeMenuIcon(muted ? 'volumeOff' : 'volumeOn', 12));
        const muteTitle = t(lang, muted ? 'headerUnmuteTitle' : 'headerMuteTitle');
        muteQuickBtn.title = muteTitle;
        muteQuickBtn.setAttribute('aria-label', muteTitle);
        muteQuickBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
      }
      if (lang !== lastQuickLang) {
        lastQuickLang = lang;
        const ssTitle = t(lang, 'owlMiniScreensaverTitle');
        ssQuickBtn.title = ssTitle;
        ssQuickBtn.setAttribute('aria-label', ssTitle);
      }
    }

    // Preload flight poses for smooth frame swaps
    function preloadColor(color) {
      const poses = ['01_idle', '09_blink', '06_hoot', '05_fly_up', '05_fly_down', '14_fly_glide', '15_fly_front', '16_fly_flare'];
      for (const pose of poses) {
        const img = new Image();
        img.src = spriteUrl(color, pose);
      }
    }

    function applySize(size) {
      const S = flightApi() ? flightApi().clampOwlSize(size) : Math.max(72, Math.min(260, Math.round(size || 130)));
      currentSize = S;
      const scale = S / 130;

      owlBody.style.width = `${S}px`;
      owlBody.style.height = `${S}px`;

      // Left-foot platform badge (cx = 0.14*S, cy = 0.90*S) — pill for 2-letter CX / GM / CL
      const badgeH = Math.max(16, Math.round(0.145 * S));
      const badgeMinW = Math.max(22, Math.round(0.195 * S));
      const badgePadX = Math.max(3, Math.round(0.032 * S));
      platBadge.style.left = `${Math.round(0.14 * S)}px`;
      platBadge.style.top = `${Math.round(0.90 * S)}px`;
      platBadge.style.minWidth = `${badgeMinW}px`;
      platBadge.style.height = `${badgeH}px`;
      platBadge.style.padding = `0 ${badgePadX}px`;
      platBadge.style.fontSize = `${Math.max(8.5, Math.round(badgeH * 0.56))}px`;

      // Right-foot mini battery (x = 0.655*S, y = 0.87*S)
      const bw = Math.max(14, Math.round(0.13 * S));
      const bh = Math.max(8, Math.round(0.07 * S));
      const padV = Math.max(2, Math.round(0.018 * S));
      const padH = Math.max(3, Math.round(0.022 * S));
      const lw = Math.max(1, Math.round(0.009 * S));
      batPill.style.left = `${Math.round(0.62 * S)}px`;
      batPill.style.top = `${Math.round(0.84 * S)}px`;
      batPill.style.padding = `${padV}px ${padH}px`;
      batPill.style.borderRadius = `${Math.max(4, Math.round(0.032 * S))}px`;
      batPill.style.gap = `${Math.max(2, Math.round(0.022 * S))}px`;

      batShell.style.width = `${bw}px`;
      batShell.style.height = `${bh}px`;
      batShell.style.borderWidth = `${lw}px`;
      batShell.style.borderRadius = `${Math.max(2, Math.round(0.015 * S))}px`;

      batNub.style.width = `${Math.max(1.5, Math.round(0.012 * S))}px`;
      batNub.style.height = `${Math.max(3, Math.round(bh * 0.42))}px`;
      batNub.style.marginLeft = `-${Math.max(1, Math.round(0.016 * S))}px`;

      batText.style.fontSize = `${Math.max(9, Math.round(bh * 0.94))}px`;

      // Foot pill readability scaling
      const footFont = Math.max(10, Math.min(14, Math.round(11.5 * Math.pow(scale, 0.45))));
      footPill.style.fontSize = `${footFont}px`;
      footPill.style.padding = `${Math.max(2, Math.round(2 * scale))}px ${Math.max(7, Math.round(9 * Math.sqrt(scale)))}px`;

      // Exterior quick buttons scaling & positioning
      const quickBtnPx = S < 96 ? 20 : 24;
      ssQuickBtn.style.width = `${quickBtnPx}px`;
      ssQuickBtn.style.height = `${quickBtnPx}px`;
      muteQuickBtn.style.width = `${quickBtnPx}px`;
      muteQuickBtn.style.height = `${quickBtnPx}px`;
      muteQuickBtn.style.top = `${Math.round(0.38 * S)}px`;
      muteQuickBtn.style.right = '-6px';

      sizeTip.textContent = `${S}px`;
    }

    function setOwlImage(color, pose) {
      const url = spriteUrl(color, pose);
      if (url !== lastOwlImgSrc) {
        lastOwlImgSrc = url;
        owlImg.src = url;
      }
    }

    function computeFootLabel(state, nowMs) {
      const sh = shared();
      const rt = (state && state.runtime) || {};
      const st = (state && state.settings) || {};
      const lang = getLang(state);
      const timers = Array.isArray(rt.timers) ? rt.timers : [];
      const windowMs = ((sh.THRESHOLDS && sh.THRESHOLDS.TIMER_LABEL_WINDOW_SEC) || 600) * 1000;
      const soon = timers.find((tm) => tm && tm.at - nowMs >= 0 && tm.at - nowMs <= windowMs);
      if (soon) {
        const leftSec = Math.max(0, Math.floor((soon.at - nowMs) / 1000));
        const m = Math.floor(leftSec / 60);
        const s = leftSec % 60;
        let note = soon.note || t(lang, 'owlFootTimerNote');
        if (note.length > 6) note = `${note.slice(0, 6)}…`;
        return `⏰ ${m}:${String(s).padStart(2, '0')} ${note}`;
      }
      const openedSec = rt.openStartedAt ? Math.max(0, Math.floor((nowMs - rt.openStartedAt) / 1000)) : 0;
      const opened = t(lang, 'owlFootOpen', { clock: sh.formatClock ? sh.formatClock(openedSec) : '00:00' });
      if (st.dnd) return t(lang, 'owlFootDnd', { open: opened });
      const breakCands = [rt.breakNextAt, rt.breakSnoozeUntil].filter((v) => typeof v === 'number' && v > nowMs);
      if (breakCands.length > 0 && st.breakIntervalMin > 0) {
        const nextBreak = Math.min(...breakCands);
        const remMin = Math.max(1, Math.ceil((nextBreak - nowMs) / 60000));
        return t(lang, 'owlFootBreak', { open: opened, clock: sh.formatClock ? sh.formatClock(remMin * 60) : '00:00' });
      }
      return opened;
    }

    function getActivePlatformContext(state, nowMs) {
      const sh = shared();
      const st = (state && state.settings) || {};
      const usage = (state && state.usage) || {};
      const rt = (state && state.runtime) || {};
      const pid = sh.resolveDisplayPlatform
        ? sh.resolveDisplayPlatform(location.hostname, st, usage, rt, nowMs)
        : 'claude';
      const snap = usage[pid] || null;
      const fiveUsed = snap && sh.getEffectiveWindowPct ? sh.getEffectiveWindowPct(snap.fiveHour, nowMs) : null;
      const sevenUsed = snap && sh.getEffectiveWindowPct ? sh.getEffectiveWindowPct(snap.sevenDay, nowMs) : null;
      const fiveLeft = fiveUsed === null ? null : Math.max(0, 100 - fiveUsed);
      const tier = sh.getWeekColorTier ? sh.getWeekColorTier(sevenUsed) : 'navy';
      const color = sh.tierToSpriteColor ? sh.tierToSpriteColor(tier) : 'navy';
      const halo = tier === 'red_halo';
      return { pid, snap, fiveUsed, fiveLeft, sevenUsed, tier, color, halo };
    }

    function updateView(state) {
      latestState = state;
      const nowMs = Date.now();
      const st = (state && state.settings) || {};
      const sh = shared();
      const lang = getLang(state);
      const ctx = getActivePlatformContext(state, nowMs);

      syncQuickButtonsUi(st.soundEnabled !== false, lang);

      if (!owlWrap.classList.contains('resizing')) {
        const wantedSize = st.owlSize || 130;
        if (wantedSize !== currentSize) {
          applySize(wantedSize);
        }
      }

      if (ctx.color !== currentColor) {
        currentColor = ctx.color;
        preloadColor(currentColor);
      }

      haloEl.classList.toggle('active', Boolean(ctx.halo));

      // Platform badge
      const pMeta = (sh.PLATFORMS && sh.PLATFORMS[ctx.pid]) || { shortLabel: 'CX', color: '#10A37F' };
      platBadge.textContent = pMeta.shortLabel;
      platBadge.style.background = pMeta.color;

      // Right-foot battery
      if (ctx.fiveLeft === null) {
        batFill.style.width = '0%';
        batText.textContent = '?';
        batPill.classList.remove('low-flash');
      } else {
        const rounded = Math.round(ctx.fiveLeft);
        batFill.style.width = `${Math.max(0, Math.min(100, ctx.fiveLeft))}%`;
        batText.textContent = `${rounded}%`;
        batPill.classList.toggle('low-flash', ctx.fiveLeft <= 10);
      }

      // Base pose
      currentBasePose = st.dnd ? '07_sleep' : '01_idle';
      renderCurrentPose(performance.now());

      // Foot label
      footPill.textContent = computeFootLabel(state, nowMs);

      // While hovered, avoid rebuilding & repositioning every 1s (prevents visual jitter).
      // Only refresh content when state object changed or every 15s, keeping bubble anchored in place.
      if (hoverOpen && (state !== lastInfoBubbleStateRef || (nowMs - lastInfoBubbleRenderMs) >= 15000)) {
        lastInfoBubbleStateRef = state;
        lastInfoBubbleRenderMs = nowMs;
        renderInfoBubbleContent(state);
      }
    }

    function renderCurrentPose(perfNow) {
      let pose = currentBasePose;
      if (overridePose && perfNow < overrideUntil) {
        pose = overridePose;
      } else {
        overridePose = null;
        if (pose === '01_idle' && !document.hidden) {
          if (perfNow >= nextBlinkAt) {
            blinkUntil = perfNow + 160;
            nextBlinkAt = perfNow + 4000 + Math.random() * 4000;
          }
          if (perfNow < blinkUntil) {
            pose = '09_blink';
          }
        }
      }
      setOwlImage(currentColor, pose);
    }

    function setAway(away) {
      isAway = Boolean(away);
      owlWrap.classList.toggle('hidden-away', isAway);
      if (isAway) {
        hideInfoBubble();
        hideMenu();
      }
    }

    function getOwlEyePoint() {
      const r = owlBody.getBoundingClientRect();
      const [ex, ey] = flightApi() ? flightApi().SIT_EYE : [0.5, 0.33];
      return [r.left + r.width * ex, r.top + r.height * ey];
    }

    function showToast(msg) {
      toastEl.textContent = msg;
      const r = owlWrap.getBoundingClientRect();
      toastEl.style.left = `${Math.max(10, Math.min(window.innerWidth - 220, r.left + r.width / 2 - 70))}px`;
      toastEl.style.top = `${Math.max(10, r.top - 36)}px`;
      toastEl.classList.add('visible');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 2200);
    }

    // ---- Floating Placement Helper ----
    // Uses owlWrap.offsetLeft/offsetTop instead of getBoundingClientRect() so edge-tuck
    // CSS translateX transitions never cause the popup bubble to spawn shifted and jump.
    function positionFloatingNearOwl(boxEl) {
      const owlLeft = owlWrap.offsetLeft;
      const owlTop = owlWrap.offsetTop;
      const owlW = Math.max(currentSize, owlWrap.offsetWidth || currentSize);
      const owlH = Math.max(currentSize, owlWrap.offsetHeight || currentSize);
      const bw = boxEl.offsetWidth || 318;
      const bh = boxEl.offsetHeight || 280;
      let x = owlLeft + owlW / 2 - bw / 2;
      let y = owlTop - bh - 10;
      if (y < 8) y = owlTop + owlH + 10;
      if (y + bh > window.innerHeight - 8) y = Math.max(8, window.innerHeight - bh - 8);
      x = Math.max(8, Math.min(x, window.innerWidth - bw - 8));
      boxEl.style.left = `${Math.round(x)}px`;
      boxEl.style.top = `${Math.round(y)}px`;
    }

    // ---- InfoBubble (Flagship Miniature Dashboard) ----
    function renderInfoBubbleContent(state) {
      const sh = shared();
      const nowMs = Date.now();
      const st = (state && state.settings) || {};
      const usage = (state && state.usage) || {};
      const rt = (state && state.runtime) || {};
      const lang = getLang(state);
      const ctx = getActivePlatformContext(state, nowMs);
      const pMeta = (sh.PLATFORMS && sh.PLATFORMS[ctx.pid]) || { name: 'GPT Codex', shortLabel: 'CX', color: '#10A37F' };
      const qLabels = {
        exact_api: t(lang, 'qExactApi'),
        dom_sync: t(lang, 'qDomSync'),
        unavailable: t(lang, 'qUnavailable'),
        manual: t(lang, 'qManual'),
      };
      const qualityKey = ctx.snap ? ctx.snap.quality : 'unavailable';

      applyRtlDir(infoBubble, lang);
      infoBubble.textContent = '';

      // 1. Header
      const head = el('div', 'no-info-head');
      const title = el('div', 'no-info-title');
      const pBadge = el('span', 'no-info-pbadge', pMeta.shortLabel || 'CX');
      pBadge.style.background = pMeta.color || '#10A37F';
      title.append(
        pBadge,
        el('span', '', pMeta.name + (ctx.snap && ctx.snap.accountLabel ? ` · ${ctx.snap.accountLabel}` : '')),
        el('span', `no-tag ${qualityKey}`, qLabels[qualityKey] || qLabels.unavailable)
      );

      const refreshBtn = el('button', 'no-mini-btn');
      refreshBtn.type = 'button';
      refreshBtn.append(makeMenuIcon('refresh', 11), el('span', '', t(lang, 'owlRefreshBtn')));
      refreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        showToast(t(lang, 'owlRefreshing'));
        if (callbacks.onRefresh) callbacks.onRefresh();
      });
      head.append(title, refreshBtn);
      infoBubble.appendChild(head);

      // 2. Dual Quota Visual Meters
      const metersBox = el('div', 'no-info-meters');
      if (!ctx.snap || (ctx.fiveLeft === null && ctx.sevenUsed === null)) {
        const hint = (ctx.snap && ctx.snap.note)
          || (ctx.pid === 'gemini'
            ? t(lang, 'owlNoQuotaGemini')
            : t(lang, 'owlNoQuotaOther', { plat: pMeta.name }));
        metersBox.appendChild(el('div', 'no-info-line', hint));
        if (ctx.pid === 'gemini') {
          const syncBtn = el('button', 'no-mini-btn primary', t(lang, 'owlOpenGeminiBtn'));
          syncBtn.type = 'button';
          syncBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (location.hostname.includes('gemini.google.com')) {
              const settingsBtn = document.querySelector('button[aria-label*="Settings"], button[aria-label*="設定"], a[href*="settings"]');
              if (settingsBtn) settingsBtn.click();
              showToast(t(lang, 'owlOpenGeminiToast'));
            } else {
              window.open('https://gemini.google.com/', '_blank', 'noopener');
            }
          });
          metersBox.appendChild(syncBtn);
        }
      } else {
        // 5-hour remaining meter
        if (ctx.fiveLeft !== null) {
          const pct = Math.max(0, Math.min(100, Math.round(ctx.fiveLeft)));
          const barColor = pct <= 15 ? '#DC2626' : (pct <= 40 ? '#D97706' : '#0D8A64');
          const mBlock = el('div', 'no-meter-block');
          const mHead = el('div', 'no-meter-head');
          mHead.appendChild(el('span', 'no-meter-label', t(lang, 'card5hLeft')));
          const resetStr = (ctx.snap.fiveHour && ctx.snap.fiveHour.resetsAt && sh.formatResetCountdown)
            ? sh.formatResetCountdown(ctx.snap.fiveHour.resetsAt, nowMs, lang)
            : '';
          if (resetStr) mHead.appendChild(el('span', 'no-meter-sub', resetStr));
          const valEl = el('span', 'no-meter-val', `${pct}%`);
          valEl.style.color = barColor;
          mHead.appendChild(valEl);
          const track = el('div', 'no-meter-track');
          const fill = el('div', 'no-meter-fill');
          fill.style.width = `${pct}%`;
          fill.style.background = barColor;
          track.appendChild(fill);
          mBlock.append(mHead, track);
          metersBox.appendChild(mBlock);
        }

        // 7-day weekly used meter
        if (ctx.sevenUsed !== null) {
          const pct = Math.max(0, Math.min(100, Math.round(ctx.sevenUsed)));
          const wkColor = ctx.tier === 'orange' ? '#E8742A' : ((ctx.tier === 'red' || ctx.tier === 'red_halo') ? '#C62A32' : '#2B4C9B');
          const mBlock = el('div', 'no-meter-block');
          const mHead = el('div', 'no-meter-head');
          mHead.appendChild(el('span', 'no-meter-label', t(lang, 'card7dUsed')));
          const resetStr = (ctx.snap.sevenDay && ctx.snap.sevenDay.resetsAt && sh.formatWhen)
            ? t(lang, 'owlWeekReset', { when: sh.formatWhen(ctx.snap.sevenDay.resetsAt, nowMs, lang) })
            : '';
          if (resetStr) mHead.appendChild(el('span', 'no-meter-sub', resetStr));
          const valEl = el('span', 'no-meter-val');
          const wDot = el('span', 'no-dot');
          wDot.style.background = wkColor;
          valEl.append(wDot, el('span', '', `${pct}%`));
          mHead.appendChild(valEl);
          const track = el('div', 'no-meter-track');
          const fill = el('div', 'no-meter-fill');
          fill.style.width = `${pct}%`;
          fill.style.background = wkColor;
          track.appendChild(fill);
          mBlock.append(mHead, track);
          metersBox.appendChild(mBlock);
        }

        if (ctx.snap.updatedAt && sh.formatAgo) {
          metersBox.appendChild(el('div', 'no-info-updated', t(lang, 'updatedAt', {
            ago: sh.formatAgo((nowMs - ctx.snap.updatedAt) / 1000, lang),
          })));
        }
      }
      infoBubble.appendChild(metersBox);

      // 3. Multi-platform 3-column strip (user order)
      infoBubble.appendChild(el('div', 'no-info-divider'));
      const strip = el('div', 'no-plat-strip');
      const order = (Array.isArray(st.platformOrder) && st.platformOrder.length === 3)
        ? st.platformOrder
        : (sh.PLATFORM_ORDER || ['codex', 'gemini', 'claude']);
      for (const pid of order) {
        const meta = (sh.PLATFORMS && sh.PLATFORMS[pid]) || { shortLabel: pid.slice(0, 2).toUpperCase(), color: '#64748B' };
        const s = usage[pid];
        const fhUsed = s && sh.getEffectiveWindowPct ? sh.getEffectiveWindowPct(s.fiveHour, nowMs) : null;
        const wkUsed = s && sh.getEffectiveWindowPct ? sh.getEffectiveWindowPct(s.sevenDay, nowMs) : null;
        const wkTier = sh.getWeekColorTier ? sh.getWeekColorTier(wkUsed) : 'navy';
        const wkDotColor = wkTier === 'orange' ? '#E8742A' : ((wkTier === 'red' || wkTier === 'red_halo') ? '#C62A32' : '#2B4C9B');
        const fiveLeftVal = fhUsed === null ? null : Math.round(Math.max(0, 100 - fhUsed));

        const chip = el('div', `no-plat-chip${pid === ctx.pid ? ' active' : ''}`);
        const top = el('div', 'no-plat-chip-top');
        const tagWrap = el('span', 'no-plat-chip-tag');
        const cdot = el('span', 'no-dot');
        cdot.style.background = meta.color;
        tagWrap.append(cdot, el('span', '', meta.shortLabel));
        const fiveEl = el('span', '', fiveLeftVal === null ? '?' : `${fiveLeftVal}%`);
        fiveEl.style.color = fiveLeftVal === null ? 'var(--no-text-muted)' : (fiveLeftVal <= 15 ? '#DC2626' : 'var(--no-text)');
        top.append(tagWrap, fiveEl);

        const sub = el('div', 'no-plat-chip-sub');
        const wdot = el('span', 'no-dot');
        wdot.style.background = wkUsed === null ? '#94A3B8' : wkDotColor;
        sub.append(wdot, el('span', '', wkUsed === null ? t(lang, 'owlChipSyncing') : t(lang, 'owlChipWeek', { pct: Math.round(wkUsed) })));

        chip.append(top, sub);
        strip.appendChild(chip);
      }
      infoBubble.appendChild(strip);

      // 4. Honest Daily Focus & Bedtime Footer
      infoBubble.appendChild(el('div', 'no-info-divider'));
      const footer = el('div', 'no-info-footer');

      const ds = rt.dailyStats || {};
      const byPlat = ds.aiSecByPlatform || {};
      const prompts = ds.promptsByPlatform || {};
      const aiSec = Math.max(0, Math.floor((byPlat.codex || 0) + (byPlat.gemini || 0) + (byPlat.claude || 0)));
      const genSec = Math.max(0, Math.floor(ds.generalSec || 0));
      const totalPrompts = (prompts.codex || 0) + (prompts.gemini || 0) + (prompts.claude || 0);
      const focusLabel = st.allSitesEnabled
        ? t(lang, 'owlStatsActive', { dur: sh.formatDuration ? sh.formatDuration(aiSec + genSec, lang) : '0' })
        : t(lang, 'owlStatsAI', { dur: sh.formatDuration ? sh.formatDuration(aiSec, lang) : '0' });
      const focusExtras = [];
      if (totalPrompts > 0) focusExtras.push(t(lang, 'owlStatsPrompts', { n: totalPrompts }));
      focusExtras.push(t(lang, 'owlStatsAway', { n: rt.awayBreaksToday || 0 }));

      const focusRow = el('div', 'no-info-stat-row');
      const focusLeft = el('span', 'no-info-stat-left');
      focusLeft.append(makeMenuIcon('summary', 12), el('span', '', `${focusLabel} · ${focusExtras.join(' · ')}`));
      focusRow.appendChild(focusLeft);
      footer.appendChild(focusRow);

      const bedRow = el('div', 'no-info-stat-row');
      const bedLeft = el('span', 'no-info-stat-left');
      let bedText = t(lang, 'owlBedtimeOff');
      if (st.sleep && st.sleep.enabled && sh.getNextBedtimeEpoch && sh.formatNextBedtimeLabel) {
        const nextBed = sh.getNextBedtimeEpoch(nowMs, st.sleep);
        bedText = t(lang, 'owlBedtimeLine', { label: sh.formatNextBedtimeLabel(nextBed, nowMs, lang) });
      }
      bedLeft.append(makeMenuIcon('moon', 12), el('span', '', bedText));
      const ssMiniBtn = el('button', 'no-mini-btn');
      ssMiniBtn.type = 'button';
      ssMiniBtn.title = t(lang, 'owlMiniScreensaverTitle');
      ssMiniBtn.append(makeMenuIcon('screensaver', 11), el('span', '', t(lang, 'owlMiniScreensaver')));
      ssMiniBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        triggerScreensaver(true);
      });
      bedRow.append(bedLeft, ssMiniBtn);
      footer.appendChild(bedRow);

      if (Array.isArray(rt.timers) && rt.timers.length > 0) {
        for (const tm of rt.timers) {
          const leftSec = Math.max(0, (tm.at - nowMs) / 1000);
          const tPill = el('div', 'no-info-timer-pill');
          tPill.append(
            makeMenuIcon('timer', 12),
            el('span', '', t(lang, 'owlTimerPillLeft', {
              time: sh.formatAmPm ? sh.formatAmPm(tm.at, lang) : '',
              note: tm.note || t(lang, 'owlDefaultTimerNote'),
              dur: sh.formatLongDuration ? sh.formatLongDuration(leftSec, lang) : '',
            }))
          );
          footer.appendChild(tPill);
        }
      }
      infoBubble.appendChild(footer);
    }

    function showInfoBubble() {
      if (isAway || menuEl.classList.contains('open') || timerModal.classList.contains('open')) return;
      if (hoverHideTimer) {
        clearTimeout(hoverHideTimer);
        hoverHideTimer = null;
      }
      hoverOpen = true;
      lastInfoBubbleStateRef = latestState;
      lastInfoBubbleRenderMs = Date.now();
      if (latestState) renderInfoBubbleContent(latestState);
      infoBubble.classList.add('open');
      positionFloatingNearOwl(infoBubble);
    }

    function scheduleHideInfoBubble() {
      if (hoverHideTimer) clearTimeout(hoverHideTimer);
      hoverHideTimer = setTimeout(() => {
        hoverHideTimer = null;
        hideInfoBubble();
      }, 220);
    }

    function hideInfoBubble() {
      hoverOpen = false;
      infoBubble.classList.remove('open');
    }

    infoBubble.addEventListener('mouseenter', () => {
      if (hoverHideTimer) {
        clearTimeout(hoverHideTimer);
        hoverHideTimer = null;
      }
    });
    infoBubble.addEventListener('mouseleave', scheduleHideInfoBubble);

    // ---- Context Menu ----
    function hideMenu() {
      menuEl.classList.remove('open');
    }

    function hideTimerModal() {
      timerModal.classList.remove('open');
    }

    function openTimerModal() {
      hideMenu();
      hideInfoBubble();
      const sh = shared();
      const lang = getLang(latestState);
      applyRtlDir(timerModal, lang);
      timerModal.textContent = '';
      timerModal.appendChild(el('h3', '', t(lang, 'owlModalTitle')));

      const noteInput = document.createElement('input');
      noteInput.type = 'text';
      noteInput.maxLength = 40;
      noteInput.placeholder = t(lang, 'owlModalNotePh');

      // One-click quick preset buttons (5m / 15m / 25m Pomodoro / 45m)
      timerModal.appendChild(el('div', 'no-modal-presets-label', t(lang, 'owlModalPresets')));
      const presetRow = el('div', 'no-modal-presets');
      const PRESET_KEYS = {
        5: ['timerP5', 'timerN5'],
        15: ['timerP15', 'timerN15'],
        25: ['timerP25', 'timerN25'],
        45: ['timerP45', 'timerN45'],
      };
      const timerPresets = (sh.TIMER_PRESETS && sh.TIMER_PRESETS.length > 0)
        ? sh.TIMER_PRESETS
        : [
          { minutes: 5, label: '5 分', defaultNote: '5 分鐘提醒' },
          { minutes: 15, label: '15 分', defaultNote: '15 分鐘提醒' },
          { minutes: 25, label: '25 分 🍅', defaultNote: '番茄鐘專注' },
          { minutes: 45, label: '45 分', defaultNote: '45 分鐘提醒' },
        ];
      for (const preset of timerPresets) {
        const keys = PRESET_KEYS[preset.minutes];
        const pLabel = keys ? t(lang, keys[0]) : preset.label;
        const pDefaultNote = keys ? t(lang, keys[1]) : (preset.defaultNote || t(lang, 'owlDefaultTimerNote'));
        const pBtn = el('button', 'no-modal-preset-btn', pLabel);
        pBtn.type = 'button';
        pBtn.addEventListener('click', () => {
          const targetMs = Date.now() + preset.minutes * 60000;
          const finalNote = noteInput.value.trim() || pDefaultNote;
          hideTimerModal();
          if (callbacks.onAction) {
            callbacks.onAction('add_timer', {
              at: targetMs,
              note: finalNote,
              isPomodoro: preset.minutes === 25,
            });
            showToast(t(lang, 'toastTimerStarted', { label: pLabel }));
          }
        });
        presetRow.appendChild(pBtn);
      }
      timerModal.appendChild(presetRow);

      const row1 = el('div', 'no-modal-row');
      const rbIn = document.createElement('input');
      rbIn.type = 'radio';
      rbIn.name = 'no-tmode';
      rbIn.checked = true;
      const lblIn = el('label', '', t(lang, 'owlModalInMin'));
      const spin = document.createElement('input');
      spin.type = 'number';
      spin.min = '1';
      spin.max = '720';
      spin.value = '30';
      spin.style.width = '74px';
      spin.addEventListener('input', () => { rbIn.checked = true; });
      row1.append(rbIn, lblIn, spin, el('span', '', t(lang, 'owlModalMinUnit')));

      const row2 = el('div', 'no-modal-row');
      const rbAt = document.createElement('input');
      rbAt.type = 'radio';
      rbAt.name = 'no-tmode';
      const lblAt = el('label', '', t(lang, 'owlModalAtTime'));
      const timeInput = document.createElement('input');
      timeInput.type = 'time';
      const defDate = new Date(Date.now() + 30 * 60000);
      timeInput.value = `${String(defDate.getHours()).padStart(2, '0')}:${String(defDate.getMinutes()).padStart(2, '0')}`;
      timeInput.addEventListener('input', () => { rbAt.checked = true; });
      row2.append(rbAt, lblAt, timeInput);

      const actions = el('div', 'no-modal-actions');
      const cancelBtn = el('button', 'no-btn', t(lang, 'owlModalCancel'));
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', hideTimerModal);

      const okBtn = el('button', 'no-btn primary', t(lang, 'owlModalConfirm'));
      okBtn.type = 'button';
      okBtn.addEventListener('click', () => {
        let targetMs;
        if (rbIn.checked) {
          const mins = Math.max(1, Math.min(720, Number(spin.value) || 30));
          targetMs = Date.now() + mins * 60000;
        } else {
          const parts = (timeInput.value || '').split(':').map(Number);
          if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
            showToast(t(lang, 'owlToastTimerBad'));
            return;
          }
          const d = new Date();
          d.setHours(parts[0], parts[1], 0, 0);
          if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
          targetMs = d.getTime();
        }
        hideTimerModal();
        if (callbacks.onAction) {
          callbacks.onAction('add_timer', { at: targetMs, note: noteInput.value.trim() });
          showToast(t(lang, 'owlToastTimerSet'));
        }
      });

      actions.append(cancelBtn, okBtn);
      timerModal.append(row1, row2, noteInput, actions);
      timerModal.classList.add('open');
      positionFloatingNearOwl(timerModal);
      noteInput.focus();
    }

    function showMenu(clientX, clientY) {
      hideInfoBubble();
      hideTimerModal();
      const st = (latestState && latestState.settings) || {};
      const rt = (latestState && latestState.runtime) || {};
      const sh = shared();
      const lang = getLang(latestState);
      const timers = Array.isArray(rt.timers) ? rt.timers : [];
      const maxTimers = (sh.THRESHOLDS && sh.THRESHOLDS.MAX_TIMERS) || 3;

      applyRtlDir(menuEl, lang);
      menuEl.textContent = '';

      function addItem(iconName, label, onClick, { checked = null, disabled = false, danger = false } = {}) {
        const btn = el('button', `no-menu-item${danger ? ' danger' : ''}`);
        btn.type = 'button';
        btn.disabled = disabled;
        const left = el('span', 'no-menu-left');
        if (iconName) left.appendChild(makeMenuIcon(iconName, 14));
        left.appendChild(el('span', '', label));
        btn.appendChild(left);
        if (checked !== null) {
          btn.appendChild(el('span', 'no-menu-check', checked ? '✓' : ''));
        }
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          hideMenu();
          onClick();
        });
        menuEl.appendChild(btn);
      }

      addItem('refresh', t(lang, 'owlMenuRefresh'), () => {
        showToast(t(lang, 'owlRefreshing'));
        if (callbacks.onRefresh) callbacks.onRefresh();
      });

      addItem('timer', timers.length < maxTimers ? t(lang, 'owlMenuTimer') : t(lang, 'owlMenuTimerFull', { max: maxTimers }), openTimerModal, {
        disabled: timers.length >= maxTimers,
      });

      for (const tm of timers) {
        const label = t(lang, 'owlMenuCancelTimer', {
          time: sh.formatAmPm ? sh.formatAmPm(tm.at, lang) : '',
          note: tm.note || t(lang, 'owlDefaultTimerNote'),
        });
        addItem('close', label, () => {
          if (callbacks.onAction) callbacks.onAction('cancel_timer', { timerId: tm.id });
          showToast(t(lang, 'owlToastTimerCancelled'));
        });
      }

      addItem('break', t(lang, 'owlMenuBreakReset'), () => {
        if (callbacks.onAction) callbacks.onAction('reset_break');
        showToast(t(lang, 'owlToastBreakReset'));
      });

      menuEl.appendChild(el('div', 'no-menu-sep'));

      addItem('flight', t(lang, 'owlMenuFlight'), () => {
        runDemoFlight();
      }, { disabled: sceneRunning });

      addItem('screensaver', t(lang, 'owlMenuScreensaver'), () => {
        triggerScreensaver(true);
      });

      addItem('summary', t(lang, 'owlMenuSummary'), () => {
        if (callbacks.onAction) callbacks.onAction('show_summary');
      });

      addItem('moon', t(lang, 'owlMenuDnd'), () => {
        if (callbacks.onAction) callbacks.onAction('toggle_dnd');
      }, { checked: Boolean(st.dnd) });

      const isMuted = st.soundEnabled === false;
      addItem(isMuted ? 'volumeOff' : 'volumeOn', t(lang, 'owlMenuMute'), () => {
        const nextEnabled = isMuted;
        if (callbacks.onToggleSound) callbacks.onToggleSound(nextEnabled);
        showToast(t(lang, nextEnabled ? 'toastUnmuted' : 'toastMuted'));
      }, { checked: isMuted });

      addItem('dock', t(lang, 'owlMenuEdgeHide'), () => {
        const nextVal = st.edgeAutoHide === false;
        if (callbacks.onToggleEdgeAutoHide) callbacks.onToggleEdgeAutoHide(nextVal);
        showToast(t(lang, nextVal ? 'toastEdgeOn' : 'toastEdgeOff'));
      }, { checked: st.edgeAutoHide !== false });

      menuEl.appendChild(el('div', 'no-menu-sep'));

      // Inline size presets row (crisp segmented pills, zero wrapping)
      const sizeRow = el('div', 'no-menu-size-row');
      const sizeLeft = el('span', 'no-menu-left');
      sizeLeft.append(makeMenuIcon('size', 14), el('span', '', t(lang, 'owlMenuSize', { size: currentSize })));
      sizeRow.appendChild(sizeLeft);
      const pills = el('div', 'no-size-pills');
      const presets = [
        [t(lang, 'sizeShortSmall').replace(/\s*\d+$/, ''), 96],
        [t(lang, 'sizeShortStd').replace(/\s*\d+$/, ''), 130],
        [t(lang, 'sizeShortLarge').replace(/\s*\d+$/, ''), 176],
      ];
      for (const [label, px] of presets) {
        const pBtn = el('button', `no-size-pill${Math.abs(currentSize - px) <= 6 ? ' active' : ''}`, label);
        pBtn.type = 'button';
        pBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          applySize(px);
          if (callbacks.onResizeCommit) callbacks.onResizeCommit(px);
          hideMenu();
          showToast(t(lang, 'owlToastSizeSet', { size: px }));
        });
        pills.appendChild(pBtn);
      }
      sizeRow.appendChild(pills);
      menuEl.appendChild(sizeRow);

      menuEl.appendChild(el('div', 'no-menu-sep'));

      addItem('eyeOff', t(lang, 'owlMenuHideSite'), () => {
        if (callbacks.onHideHost) callbacks.onHideHost(location.hostname);
      });

      addItem('settings', t(lang, 'owlMenuOptions'), () => {
        if (callbacks.onOpenOptions) callbacks.onOpenOptions();
      });

      addItem('power', t(lang, 'owlMenuDisable'), () => {
        if (callbacks.onDisableOwl) callbacks.onDisableOwl();
      }, { danger: true });

      menuEl.classList.add('open');
      const mw = menuEl.offsetWidth || 268;
      const mh = menuEl.offsetHeight || 420;
      const x = Math.max(10, Math.min(clientX, window.innerWidth - mw - 10));
      const y = Math.max(10, Math.min(clientY, window.innerHeight - mh - 10));
      menuEl.style.left = `${Math.round(x)}px`;
      menuEl.style.top = `${Math.round(y)}px`;
    }

    // ---- Full-Screen Illustrated Hero Owl Screensaver (4 Rotating Scenes) ----
    const screensaverCtrl = (root.NightOwlScreensaver && root.NightOwlScreensaver.createScreensaverController)
      ? root.NightOwlScreensaver.createScreensaverController(stage)
      : null;

    function closeScreensaver() {
      if (screensaverCtrl) screensaverCtrl.close();
    }

    function openScreensaver(wantFullscreen = false, sceneIdx = 0) {
      const lang = getLang(latestState);
      if (!screensaverCtrl) {
        showToast(t(lang, 'owlToastSsMissing'));
        return;
      }
      hideMenu();
      hideInfoBubble();
      hideTimerModal();
      screensaverCtrl.open(wantFullscreen, sceneIdx, { lang });
    }

    function triggerScreensaver(wantFullscreen = true) {
      hideMenu();
      hideInfoBubble();
      hideTimerModal();
      if (callbacks.onStartScreensaver) {
        callbacks.onStartScreensaver(wantFullscreen);
      } else {
        openScreensaver(wantFullscreen);
      }
    }

    // ---- Flight Rendering & Animation ----

    function clearHootTimer() {
      if (hootTimerId) {
        clearTimeout(hootTimerId);
        hootTimerId = null;
      }
    }

    function stopFlight() {
      if (flightRafId !== null) {
        cancelAnimationFrame(flightRafId);
        flightRafId = null;
      }
      activeFlight = null;
      flightIdleMode = null;
      flightOnLand = null;
      returningHome = false;
      flightActor.classList.remove('active');
      for (const img of flightImgs) img.style.display = 'none';
    }

    function renderFlightFrame(frame) {
      const fApi = flightApi();
      if (!frame || !fApi) return;
      lastFrame = frame;

      const p0 = fApi.placement(frame.layers[0], frame.mirror);
      const sx = frame.sx * extraScale;
      const sy = frame.sy * extraScale;
      const foot = (1 - p0.ay) * p0.size;
      const ty = frame.y + (1 - sy) * foot;
      const tilt = frame.tilt + extraTilt;

      flightActor.style.transform = `translate3d(${frame.x.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotate(${tilt.toFixed(2)}deg)`;

      for (let i = 0; i < flightImgs.length; i++) {
        const img = flightImgs[i];
        const layer = frame.layers[i];
        if (!layer || layer.alpha <= 0.003) {
          img.style.display = 'none';
          continue;
        }
        const pl = fApi.placement(layer, frame.mirror);
        const url = spriteUrl(flightColor, layer.pose);
        if (img.dataset.src !== url) {
          img.dataset.src = url;
          img.src = url;
        }
        const scaleX = pl.mirror ? -sx : sx;
        img.style.display = 'block';
        img.style.width = `${pl.size.toFixed(1)}px`;
        img.style.height = `${pl.size.toFixed(1)}px`;
        img.style.left = `${(-pl.ax * pl.size).toFixed(1)}px`;
        img.style.top = `${(-pl.ay * pl.size).toFixed(1)}px`;
        img.style.transformOrigin = `${(pl.ax * pl.size).toFixed(1)}px ${(pl.ay * pl.size).toFixed(1)}px`;
        img.style.transform = `scale(${scaleX.toFixed(4)}, ${sy.toFixed(4)})`;
        img.style.opacity = String(Math.min(1, layer.alpha));
      }
    }

    function tickFlight(ts) {
      if (document.hidden) {
        flightLastTs = ts;
        flightRafId = requestAnimationFrame(tickFlight);
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (ts - flightLastTs) / 1000));
      flightLastTs = ts;

      if (flightIdleMode) {
        const t = (ts - flightIdleMode.startMs) / 1000;
        if (flightIdleMode.kind === 'yawn') {
          const v = (t / 2.4) % 1.0;
          extraScale = 1.0 + 0.07 * Math.sin(Math.PI * (0.5 - 0.5 * Math.cos(Math.PI * v)));
          extraTilt = 0.0;
        } else if (flightIdleMode.kind === 'wiggle') {
          const v = (t / 1.6) % 1.0;
          extraScale = 1.0;
          extraTilt = v < 0.6 ? 7 * Math.sin(v * 2 * Math.PI * 8) * (1 - v) : 0.0;
        }
        renderFlightFrame(lastFrame);
        flightRafId = requestAnimationFrame(tickFlight);
        return;
      }

      if (!activeFlight) {
        flightRafId = null;
        return;
      }

      const k = Math.min(1.0, dt / 0.1);
      extraScale += (1.0 - extraScale) * k;
      extraTilt += (0.0 - extraTilt) * k;

      const frame = activeFlight.step(dt);
      renderFlightFrame(frame);

      if (frame.done) {
        activeFlight = null;
        const cb = flightOnLand;
        flightOnLand = null;
        if (cb) cb();
        if (flightIdleMode) {
          flightRafId = requestAnimationFrame(tickFlight);
        } else {
          flightRafId = null;
        }
        return;
      }

      flightRafId = requestAnimationFrame(tickFlight);
    }

    function beginFlight(fl, color, onLand) {
      stopFlight();
      flightColor = color;
      preloadColor(color);
      activeFlight = fl;
      flightOnLand = onLand;
      extraScale = 1.0;
      extraTilt = 0.0;
      flightActor.classList.add('active');
      renderFlightFrame(fl.step(0));
      flightLastTs = performance.now();
      flightRafId = requestAnimationFrame(tickFlight);
    }

    function hootThen(thenFn, playSound = false) {
      clearHootTimer();
      const st = (latestState && latestState.settings) || {};
      if (st.dnd) {
        thenFn();
        return;
      }
      overridePose = '06_hoot';
      overrideUntil = performance.now() + HOOT_MS;
      renderCurrentPose(performance.now());
      if (playSound && st.soundEnabled && callbacks.onAction) {
        callbacks.onAction('play_hoot', { force: false });
      }
      hootTimerId = setTimeout(() => {
        hootTimerId = null;
        overridePose = null;
        renderCurrentPose(performance.now());
        thenFn();
      }, HOOT_MS);
    }

    // ---- Reminder Card ----

    function clearActiveCard() {
      if (activeCardTimer) {
        clearInterval(activeCardTimer);
        activeCardTimer = null;
      }
      if (activeCard && activeCard.parentNode) {
        activeCard.parentNode.removeChild(activeCard);
      }
      activeCard = null;
    }

    function cancelEventScene() {
      if (returningHome) return;
      clearHootTimer();
      clearActiveCard();
      if (sceneRunning || isAway || flightIdleMode) {
        stopFlight();
        setAway(false);
        overridePose = null;
        sceneRunning = false;
        renderCurrentPose(performance.now());
      }
    }

    function showCard({ pose, color, title, body, buttons, timeoutSec, centerBelow, onClose }) {
      clearActiveCard();
      let closed = false;
      let left = Math.max(5, Math.round(timeoutSec || 60));
      const lang = getLang(latestState);

      const card = el('div', 'no-card');
      applyRtlDir(card, lang);
      preventFocusSteal(card);

      if (pose) {
        const pic = el('img', 'no-card-pic');
        pic.src = spriteUrl(color || currentColor, pose);
        pic.alt = '';
        card.appendChild(pic);
      }

      const col = el('div', 'no-card-col');
      col.appendChild(el('div', 'no-card-title', title));
      if (body) col.appendChild(el('div', 'no-card-body', body));

      const btnRow = el('div', 'no-card-btns');
      buttons.forEach(([label, key, enabled], idx) => {
        const b = el('button', idx === 0 ? 'no-btn primary' : 'no-btn', label);
        b.type = 'button';
        b.disabled = enabled === false;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          finish(key);
        });
        btnRow.appendChild(b);
      });
      col.appendChild(btnRow);

      const countEl = el('div', 'no-card-count', '');
      col.appendChild(countEl);
      card.appendChild(col);
      stage.appendChild(card);
      activeCard = card;

      function updateCount() {
        if (left <= 0) {
          finish('');
          return;
        }
        const m = Math.floor(left / 60);
        const s = left % 60;
        countEl.textContent = t(lang, 'owlCardAutoClose', { m, s: String(s).padStart(2, '0') });
        left -= 1;
      }

      function finish(key) {
        if (closed) return;
        closed = true;
        clearActiveCard();
        if (onClose) onClose(key);
      }

      updateCount();
      activeCardTimer = setInterval(updateCount, 1000);

      // Position card
      const cw = card.offsetWidth || 340;
      const ch = card.offsetHeight || 140;
      if (centerBelow) {
        const cx = Math.max(12, Math.min(centerBelow[0] - cw / 2, window.innerWidth - cw - 12));
        const cy = Math.max(12, Math.min(centerBelow[1], window.innerHeight - ch - 12));
        card.style.left = `${Math.round(cx)}px`;
        card.style.top = `${Math.round(cy)}px`;
      } else {
        positionFloatingNearOwl(card);
      }

      requestAnimationFrame(() => card.classList.add('visible'));
    }

    // ---- Choreographed Scenes ----

    function runDemoFlight() {
      const fApi = flightApi();
      if (!fApi || sceneRunning) return;
      sceneRunning = true;
      const area = [0, 0, window.innerWidth, window.innerHeight];

      const takeOff = () => {
        const startEye = getOwlEyePoint();
        const { flight: fl, route } = fApi.createLoopFlight({
          start: startEye,
          area,
          owlSize: currentSize,
          pose: currentBasePose,
          lastRoute,
        });
        lastRoute = route;
        setAway(true);
        beginFlight(fl, currentColor, () => {
          stopFlight();
          setAway(false);
          hootThen(() => {
            sceneRunning = false;
          }, true);
        });
      };

      hootThen(takeOff, true);
    }

    function runBigScene({ pose, bigSize, title, body, buttons, timeoutSec, yawn, wiggle, onClose }) {
      const fApi = flightApi();
      const st = (latestState && latestState.settings) || {};
      const scaledBig = Math.min(
        Math.round(bigSize * Math.max(0.85, Math.min(1.25, currentSize / 130))),
        Math.round(Math.min(window.innerWidth, window.innerHeight) * 0.42)
      );

      if (st.dnd || !fApi || document.hidden) {
        showCard({
          pose,
          color: currentColor,
          title,
          body,
          buttons,
          timeoutSec,
          onClose: (k) => {
            sceneRunning = false;
            if (onClose) onClose(k);
          },
        });
        return;
      }

      const targetX = window.innerWidth / 2;
      const targetY = window.innerHeight * 0.36;
      const eyeY = targetY - (0.5 - fApi.SIT_EYE[1]) * scaledBig;
      const area = [0, 0, window.innerWidth, window.innerHeight];

      hootThen(() => {
        const startEye = getOwlEyePoint();
        const homePose = currentBasePose;
        restPose = pose;
        restSize = scaledBig;

        const fl = fApi.createHopToFlight({
          start: startEye,
          end: [targetX, eyeY],
          endPose: pose,
          owlSize: currentSize,
          endSize: scaledBig,
          startPose: homePose,
          area,
        });
        setAway(true);
        beginFlight(fl, currentColor, () => {
          if (yawn || wiggle) {
            flightIdleMode = { kind: yawn ? 'yawn' : 'wiggle', startMs: performance.now() };
          }
          showCard({
            pose: null,
            color: currentColor,
            title,
            body,
            buttons,
            timeoutSec,
            centerBelow: [targetX, targetY + scaledBig * 0.52],
            onClose: (k) => {
              if (onClose) onClose(k);
              const curScale = extraScale;
              const curTilt = extraTilt;
              const fromPt = lastFrame ? [lastFrame.x, lastFrame.y] : [targetX, eyeY];
              const homeFl = fApi.createGoHomeFlight({
                start: fromPt,
                end: getOwlEyePoint(),
                startPose: restPose,
                startSize: restSize,
                owlSize: currentSize,
                endPose: homePose,
                area,
              });
              flightIdleMode = null;
              returningHome = true;
              beginFlight(homeFl, currentColor, () => {
                returningHome = false;
                stopFlight();
                setAway(false);
                sceneRunning = false;
              });
              extraScale = curScale;
              extraTilt = curTilt;
            },
          });
        });
      });
    }

    function runEventScene(event, state) {
      if (!event || !event.kind) return;
      latestState = state || latestState;
      const sh = shared();
      const st = (latestState && latestState.settings) || {};
      const rt = (latestState && latestState.runtime) || {};
      const lang = getLang(latestState);
      const nowMs = Date.now();
      const timeoutSec = Math.max(15, Math.round((event.autoCloseMs || 60000) / 1000));

      // Cancel previous scene cleanly if a higher-priority event arrives
      stopFlight();
      clearActiveCard();
      setAway(false);
      sceneRunning = true;

      const dismiss = () => {
        if (callbacks.onAction) callbacks.onAction('dismiss_event', { eventId: event.id });
      };

      if (event.kind === 'bedtime') {
        const openedSec = rt.openStartedAt ? Math.max(0, Math.floor((nowMs - rt.openStartedAt) / 1000)) : 0;
        const snoozeMin = event.snoozeMin || (st.sleep && st.sleep.snoozeMin) || 15;
        const timeStr = sh.formatAmPm ? sh.formatAmPm(nowMs, lang) : (event.bedtimeStr || '23:00');
        const title = event.isPreview
          ? t(lang, 'owlCardBedtimePreviewTitle', { time: timeStr })
          : t(lang, 'owlCardBedtimeTitle', { time: timeStr });
        const body = t(lang, 'owlCardBedtimeBody', {
          dur: sh.formatDuration ? sh.formatDuration(openedSec, lang) : '0',
        });
        runBigScene({
          pose: '08_bedtime_v2',
          bigSize: 240,
          title,
          body,
          buttons: [
            [t(lang, 'btnBedtimeSleep'), 'ok', true],
            [t(lang, 'btnBedtimeSnooze', { min: snoozeMin }), 'snooze', event.canSnooze !== false],
          ],
          timeoutSec,
          yawn: true,
          onClose: (k) => {
            if (event.isPreview) {
              dismiss();
              return;
            }
            if (k === 'snooze' && callbacks.onAction) callbacks.onAction('bedtime_snooze');
            else if (k === 'ok' && callbacks.onAction) callbacks.onAction('bedtime_sleep');
            else dismiss();
          },
        });
        return;
      }

      if (event.kind === 'pre_bedtime') {
        showCard({
          pose: '01_idle',
          color: currentColor,
          title: t(lang, 'owlCardPreBedTitle', { min: event.preRemindMin || 15 }),
          body: t(lang, 'owlCardPreBedBody', { time: event.bedtimeStr || '23:00' }),
          buttons: [[t(lang, 'btnGotIt'), 'ok', true]],
          timeoutSec,
          onClose: () => {
            sceneRunning = false;
            dismiss();
          },
        });
        return;
      }

      if (event.kind === 'timer') {
        runBigScene({
          pose: '13_alarm',
          bigSize: 170,
          title: t(lang, 'owlCardTimerTitle'),
          body: event.note || t(lang, 'owlCardTimerDefaultBody'),
          buttons: [[t(lang, 'btnGotIt'), 'ok', true]],
          timeoutSec,
          wiggle: true,
          onClose: () => dismiss(),
        });
        return;
      }

      if (event.kind === 'break') {
        const fApi = flightApi();
        const showBreakCard = () => {
          showCard({
            pose: '01_idle',
            color: currentColor,
            title: t(lang, 'owlCardBreakTitle', { min: event.intervalMin || 60 }),
            body: t(lang, 'owlCardBreakBody'),
            buttons: [
              [t(lang, 'btnBreakOk'), 'ok', true],
              [t(lang, 'btnBreakSnooze'), 'snooze', true],
            ],
            timeoutSec: 120,
            onClose: (k) => {
              sceneRunning = false;
              if (k === 'snooze' && callbacks.onAction) callbacks.onAction('snooze_break');
              else if (k === 'ok' && callbacks.onAction) callbacks.onAction('reset_break');
              else dismiss();
            },
          });
        };

        if (st.dnd || !fApi || document.hidden) {
          showBreakCard();
          return;
        }
        hootThen(() => {
          const area = [0, 0, window.innerWidth, window.innerHeight];
          const { flight: fl, route } = fApi.createLoopFlight({
            start: getOwlEyePoint(),
            area,
            owlSize: currentSize,
            pose: currentBasePose,
            lastRoute,
          });
          lastRoute = route;
          setAway(true);
          beginFlight(fl, currentColor, () => {
            stopFlight();
            setAway(false);
            showBreakCard();
          });
        });
        return;
      }

      if (event.kind === 'week_level') {
        const pName = (sh.PLATFORMS && sh.PLATFORMS[event.platform] && sh.PLATFORMS[event.platform].name) || 'AI';
        const pctVal = Math.round(event.pct || event.level || 0);
        overridePose = '06_hoot';
        overrideUntil = performance.now() + 3000;
        let body = t(lang, 'owlCardWeekBody', { plat: pName, pct: pctVal });
        if (event.resetsAt && sh.formatWhen) {
          body += `\n${t(lang, 'owlCardWeekResetSuffix', { when: sh.formatWhen(event.resetsAt, nowMs, lang) })}`;
        }
        showCard({
          pose: '06_hoot',
          color: currentColor,
          title: t(lang, 'owlCardWeekTitle', { plat: pName, level: event.level, pct: pctVal }),
          body,
          buttons: [[t(lang, 'btnGotIt'), 'ok', true]],
          timeoutSec,
          onClose: () => {
            sceneRunning = false;
            dismiss();
          },
        });
        return;
      }

      if (event.kind === 'five_reset') {
        const pName = (sh.PLATFORMS && sh.PLATFORMS[event.platform] && sh.PLATFORMS[event.platform].name) || 'AI';
        overridePose = '10_energy_full';
        overrideUntil = performance.now() + 60000;
        showCard({
          pose: '10_energy_full',
          color: currentColor,
          title: t(lang, 'owlCardFiveTitle', { plat: pName }),
          body: t(lang, 'owlCardFiveBody'),
          buttons: [[t(lang, 'owlOkBtn'), 'ok', true]],
          timeoutSec,
          onClose: () => {
            overridePose = null;
            sceneRunning = false;
            dismiss();
          },
        });
        return;
      }

      if (event.kind === 'summary') {
        showCard({
          pose: '01_idle',
          color: currentColor,
          title: t(lang, 'owlCardSummaryTitle'),
          body: event.text || t(lang, 'owlCardSummaryEmpty'),
          buttons: [[t(lang, 'owlOkBtn'), 'ok', true]],
          timeoutSec,
          onClose: () => {
            sceneRunning = false;
            dismiss();
          },
        });
        return;
      }

      sceneRunning = false;
    }

    // Initialize default size
    applySize(130);

    return {
      stage,
      owlWrap,
      owlBody,
      ssQuickBtn,
      muteQuickBtn,
      resizeHandle,
      sizeTip,
      menuEl,
      timerModal,
      infoBubble,
      applySize,
      getCurrentSize: () => currentSize,
      isSceneBusy: () => sceneRunning || isAway || Boolean(screensaverCtrl && screensaverCtrl.isOpen()) || menuEl.classList.contains('open') || timerModal.classList.contains('open'),
      updateView,
      renderCurrentPose,
      showInfoBubble,
      scheduleHideInfoBubble,
      hideInfoBubble,
      showMenu,
      hideMenu,
      hideTimerModal,
      openScreensaver,
      closeScreensaver,
      showToast,
      runDemoFlight,
      runEventScene,
      stopFlight,
      clearActiveCard,
      cancelEventScene,
      destroy() {
        clearHootTimer();
        stopFlight();
        clearActiveCard();
        closeScreensaver();
        if (hoverHideTimer) clearTimeout(hoverHideTimer);
        if (toastTimer) clearTimeout(toastTimer);
      },
    };
  }

  root.NightOwlRenderer = { createOwlRenderer };
})(typeof globalThis !== 'undefined' ? globalThis : self);
