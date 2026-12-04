'use strict';

/**
 * Offscreen audio player for NightOwl.
 * Uses ONLY chrome.runtime + standard Web APIs (MV3 Mandatory Rule 14).
 */
async function playHootAudio(volume = 0.7) {
  const safeVolume = Math.min(1, Math.max(0, Number.isFinite(Number(volume)) ? Number(volume) : 0.7));
  if (safeVolume <= 0) return { ok: true, method: 'muted' };

  try {
    const url = chrome.runtime.getURL('assets/sounds/hoot.wav');
    const audio = new Audio(url);
    audio.volume = safeVolume;
    await audio.play();
    return { ok: true, method: 'wav' };
  } catch (wavErr) {
    // Fallback to gentle Web Audio synthesized owl hoot if WAV decoding fails
    try {
      const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioCtx) throw wavErr;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(380, now + 0.22);
      osc.frequency.setValueAtTime(460, now + 0.28);
      osc.frequency.exponentialRampToValueAtTime(330, now + 0.58);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.02, safeVolume * 0.35), now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      gain.gain.setValueAtTime(0.001, now + 0.27);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.02, safeVolume * 0.32), now + 0.33);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.65);

      await new Promise((resolve) => {
        osc.onended = async () => {
          try {
            await ctx.close();
          } catch (_ignored) {
            // AudioContext may already be closed
          }
          resolve();
        };
      });
      return { ok: true, method: 'webaudio_fallback' };
    } catch (fallbackErr) {
      return { ok: false, error: String(fallbackErr || wavErr) };
    }
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'OFFSCREEN_PLAY_HOOT') return false;
  (async () => {
    const result = await playHootAudio(message.volume);
    sendResponse(result);
  })();
  return true;
});
