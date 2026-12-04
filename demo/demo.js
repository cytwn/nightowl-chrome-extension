(function () {
  'use strict';

  const tabWorkspace = document.getElementById('tab-workspace');
  const tabPopup = document.getElementById('tab-popup');
  const tabOptions = document.getElementById('tab-options');
  const viewWorkspace = document.getElementById('view-workspace');
  const viewOptions = document.getElementById('view-options');
  const popupDrawer = document.getElementById('popup-drawer');
  const framePopup = document.getElementById('frame-popup');
  const frameOptions = document.getElementById('frame-options');
  const noticeEl = document.getElementById('demo-notice');
  const bannerEl = document.getElementById('mock-platform-banner');

  let popupLoaded = false;
  let optionsLoaded = false;

  function showNotice(text) {
    if (noticeEl) noticeEl.textContent = text;
  }

  function openWorkspace() {
    viewWorkspace.style.display = 'flex';
    viewOptions.classList.remove('open');
    tabWorkspace.classList.add('is-active');
    tabOptions.classList.remove('is-active');
  }

  function openOptions() {
    if (!optionsLoaded) {
      frameOptions.src = '/options/options.html?demo=1';
      optionsLoaded = true;
    }
    popupDrawer.classList.remove('open');
    tabPopup.classList.remove('is-active');
    viewWorkspace.style.display = 'none';
    viewOptions.classList.add('open');
    tabWorkspace.classList.remove('is-active');
    tabOptions.classList.add('is-active');
    showNotice('已切換至真實「完整設定頁（Options）」— 修改設定會即時連動貓頭鷹');
  }

  function togglePopup() {
    if (!popupLoaded) {
      framePopup.src = '/popup/popup.html?demo=1';
      popupLoaded = true;
    }
    const willOpen = !popupDrawer.classList.contains('open');
    popupDrawer.classList.toggle('open', willOpen);
    tabPopup.classList.toggle('is-active', willOpen);
    if (willOpen) {
      showNotice('已展開真實「工具列面板（Popup）」— 可即時拖曳大小滑桿與切換開關');
    }
  }

  tabWorkspace.addEventListener('click', openWorkspace);
  tabPopup.addEventListener('click', togglePopup);
  tabOptions.addEventListener('click', openOptions);

  const PLATFORM_TITLES = {
    claude: '🟠 Claude (CL)',
    codex: '🟢 GPT Codex (CX)',
    gemini: '🔵 Gemini (GM)',
  };

  function syncDemoBarHighlights() {
    const info = window.NightOwlDemoControl.getSnapshotSummary();
    document.querySelectorAll('[data-platform]').forEach((b) => {
      b.classList.toggle('is-active', b.getAttribute('data-platform') === info.pid);
    });
    const tier = info.weekUsed > 95 ? 97 : (info.weekUsed > 70 ? 82 : (info.weekUsed > 40 ? 58 : 34));
    document.querySelectorAll('[data-week-used]').forEach((b) => {
      b.classList.toggle('is-active', Number(b.getAttribute('data-week-used')) === tier);
    });
    const batBucket = info.fiveLeft <= 10 ? 8 : (info.fiveLeft <= 55 ? 42 : 78);
    document.querySelectorAll('[data-five-left]').forEach((b) => {
      b.classList.toggle('is-active', Number(b.getAttribute('data-five-left')) === batBucket);
    });
    if (bannerEl) {
      const colorName = info.weekUsed > 95 ? '紅＋金光暈' : (info.weekUsed > 70 ? '紅色' : (info.weekUsed > 40 ? '橘色' : '海軍藍'));
      bannerEl.textContent = `${PLATFORM_TITLES[info.pid]} · 週用量 ${info.weekUsed}%（毛色：${colorName}）｜5 小時剩餘 ${info.fiveLeft}%（右腳電池）`;
    }
  }

  document.querySelectorAll('[data-platform]').forEach((btn) => {
    btn.addEventListener('click', () => {
      window.NightOwlDemoControl.setActivePlatform(btn.getAttribute('data-platform'));
      syncDemoBarHighlights();
    });
  });

  document.querySelectorAll('[data-week-used]').forEach((btn) => {
    btn.addEventListener('click', () => {
      window.NightOwlDemoControl.setWeeklyUsedForCurrent(Number(btn.getAttribute('data-week-used')));
      syncDemoBarHighlights();
    });
  });

  document.querySelectorAll('[data-five-left]').forEach((btn) => {
    btn.addEventListener('click', () => {
      window.NightOwlDemoControl.setFiveHourLeftForCurrent(Number(btn.getAttribute('data-five-left')));
      syncDemoBarHighlights();
    });
  });

  syncDemoBarHighlights();

  document.querySelectorAll('[data-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openWorkspace();
      popupDrawer.classList.remove('open');
      tabPopup.classList.remove('is-active');
      window.NightOwlDemoControl.triggerScene(btn.getAttribute('data-scene'));
    });
  });

  const mockSendBtn = document.getElementById('mock-send-btn');
  if (mockSendBtn) {
    mockSendBtn.addEventListener('click', () => {
      const info = window.NightOwlDemoControl.getSnapshotSummary();
      window.chrome.runtime.sendMessage({ type: 'PING_ACTIVITY', platform: info.pid, promptIncrement: 1 });
      showNotice(`模擬送出訊息成功！${PLATFORM_TITLES[info.pid]} 今日提問次數已 +1（點「今日總結」可查看）`);
    });
  }

  window.NightOwlDemoControl.setCallbacks({
    onOpenOptions: openOptions,
    onDemoNotice: showNotice,
  });
})();
