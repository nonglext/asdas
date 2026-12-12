'use strict';

/* ============================================================================
 * calls-plus.js · ChatApp 2.0
 *
 * «Заглушить всех» (deafen), громкость каждого собеседника, индикатор
 * качества связи по WebRTC-статистике, полноэкранный режим звонка и
 * горячие клавиши. Поверх calls.js, без вмешательства в сигналинг.
 * ========================================================================== */

const CPL_VOLUME_KEY = 'chatapp_peer_volume';
const CPL_STATS_MS = 2000;

let cplMicBeforeDeafen = null;
let cplStatsTimer = null;
let cplStatsGeneration = 0;
let cplStatsInFlight = false;
const cplPrevStats = new Map();
const cplQuality = new Map();
let cplAudioContext = null;
const cplAudioRoutes = new Map();

function callsPlusUnlockAudio() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  cplAudioContext ||= new AudioContextClass();
  if (cplAudioContext.state === 'suspended') {
    cplAudioContext.resume().then(syncCallPlaybackButton).catch(syncCallPlaybackButton);
  }
}

function callsPlusReleaseAudio(audio) {
  const route = cplAudioRoutes.get(audio);
  if (!route) return;
  route.source.disconnect();
  route.gain.disconnect();
  cplAudioRoutes.delete(audio);
}

function callsPlusApplyAudio(audio, peerId) {
  const volume = callsPlusVolume(peerId);
  if (!cplAudioContext) callsPlusUnlockAudio();
  if (!cplAudioContext) {
    audio.volume = Math.min(1, volume);
    audio.muted = !!callState.deafened;
    return;
  }
  let route = cplAudioRoutes.get(audio);
  if (route && route.stream !== audio.srcObject) {
    callsPlusReleaseAudio(audio);
    route = null;
  }
  if (!route && audio.srcObject?.getAudioTracks().length) {
    const source = cplAudioContext.createMediaStreamSource(audio.srcObject);
    const gain = cplAudioContext.createGain();
    source.connect(gain).connect(cplAudioContext.destination);
    route = { source, gain, stream: audio.srcObject, peerId };
    cplAudioRoutes.set(audio, route);
  }
  if (route) {
    audio.muted = true;
    route.gain.gain.setTargetAtTime(callState.deafened ? 0 : volume, cplAudioContext.currentTime, .015);
  }
  syncCallPlaybackButton();
}

window.callsPlusUnlockAudio = callsPlusUnlockAudio;
window.callsPlusApplyAudio = callsPlusApplyAudio;
window.callsPlusReleaseAudio = callsPlusReleaseAudio;
window.callsPlusAudioBlocked = () => cplAudioRoutes.size > 0 && cplAudioContext?.state !== 'running';

function cplReadVolumes() {
  try {
    const value = JSON.parse(localStorage.getItem(CPL_VOLUME_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch (_) {
    return {};
  }
}

function callsPlusVolume(peerId) {
  if (!peerId) return 1;

  const stored = cplReadVolumes()[peerId];
  const value = typeof stored === 'number' ? stored : NaN;
  return Number.isFinite(value) ? Math.min(3.5, Math.max(0, value)) : 1;
}

function cplSaveVolume(peerId, value) {
  const volumes = cplReadVolumes();

  if (value === 1) delete volumes[peerId];
  else volumes[peerId] = Math.round(value * 100) / 100;

  try { localStorage.setItem(CPL_VOLUME_KEY, JSON.stringify(volumes)); } catch (_) {}
}

window.callsPlusVolume = callsPlusVolume;

/* ── Deafen ──────────────────────────────────────────────────────────────── */

function cplApplyDeafen() {
  const deafened = !!callState.deafened;

  document.querySelectorAll('#call-video-grid audio.call-tile-audio').forEach(audio => {
    const route = cplAudioRoutes.get(audio);
    if (route) callsPlusApplyAudio(audio, route.peerId);
    else audio.muted = deafened;
  });

  const button = document.getElementById('btn-call-deafen');

  if (button) {
    button.classList.toggle('active-off', deafened);
    button.setAttribute('aria-pressed', String(deafened));
    button.title = deafened ? 'Включить звук (Ctrl+Shift+D)' : 'Заглушить всех (Ctrl+Shift+D)';
    button.setAttribute('aria-label', deafened ? 'Включить звук' : 'Заглушить всех');
    button.disabled = !callState.active;
  }

  document.getElementById('call-overlay')?.classList.toggle('is-deafened', deafened);
}

function cplToggleDeafen() {
  if (!callState.active) return;

  callState.deafened = !callState.deafened;

  const tracks = callState.localStream?.getAudioTracks?.().filter(track => track.readyState === 'live') || [];

  // Как в Discord: заглушив собеседников, вы и сами замолкаете.
  if (callState.deafened) {
    cplMicBeforeDeafen = !!callState.micOn;
    callState.micOn = false;
  } else {
    callState.micOn = !!cplMicBeforeDeafen;
    cplMicBeforeDeafen = null;
  }

  // Also update intent when the microphone is being recovered and has no live
  // track yet; its replacement must inherit the muted state.
  for (const track of tracks) track.enabled = !!callState.micOn;
  resetCallControls();
  renderCallGrid();
  broadcastMediaState();

  cplApplyDeafen();

  if (typeof showTransientNotice === 'function') {
    showTransientNotice(callState.deafened ? 'Звук собеседников выключен' : 'Звук собеседников включён');
  }
}

function callsPlusReset() {
  document.getElementById('call-volume-panel')?.remove();
  for (const audio of cplAudioRoutes.keys()) callsPlusReleaseAudio(audio);
  cplStatsGeneration++;
  cplMicBeforeDeafen = null;
  cplPrevStats.clear();
  cplQuality.clear();
  clearInterval(cplStatsTimer);
  cplStatsTimer = null;

  const chip = document.getElementById('call-quality');
  if (chip) chip.hidden = true;

  document.getElementById('call-overlay')?.classList.remove('is-deafened');
  setTimeout(cplApplyDeafen, 0);
}

window.callsPlusReset = callsPlusReset;

/* ── Тайлы: качество и громкость ─────────────────────────────────────────── */

const CPL_QUALITY_TEXT = {
  good: 'Отличная связь',
  fair: 'Связь нестабильна',
  poor: 'Плохая связь',
};

function cplQualityBars(level) {
  const bars = document.createElement('span');
  bars.className = `q-bars q-${level}`;
  bars.setAttribute('aria-hidden', 'true');
  bars.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
  return bars;
}

function cplRenderTileQuality(tile, peerId) {
  const info = cplQuality.get(peerId);
  let badge = tile.querySelector(':scope > .call-tile-quality');

  if (!info) {
    badge?.remove();
    return;
  }

  if (!badge) {
    badge = document.createElement('div');
    badge.className = 'call-tile-quality';
    tile.appendChild(badge);
  }

  const key = `${info.level}:${info.rtt}:${info.loss}`;
  if (badge.dataset.key === key) return;
  badge.dataset.key = key;

  const details = [
    info.rtt != null ? `пинг ${info.rtt} мс` : '',
    info.loss != null ? `потери ${info.loss}%` : '',
    info.relay ? 'через TURN' : '',
  ].filter(Boolean).join(' · ');

  badge.title = `${CPL_QUALITY_TEXT[info.level]}${details ? ` · ${details}` : ''}`;
  badge.setAttribute('aria-label', badge.title);
  badge.replaceChildren(cplQualityBars(info.level));
  const value = document.createElement('span');
  value.textContent = info.rtt == null ? '—' : `${info.rtt} мс`;
  badge.append(value);
}

function cplRenderTileVolume(tile, entry) {
  let control = tile.querySelector(':scope > .call-tile-volume');

  if (entry.isLocal || !entry.peerId) {
    control?.remove();
    return;
  }

  if (!control) {
    control = document.createElement('button');
    control.type = 'button';
    control.className = 'call-tile-volume';

    const icon = document.createElement('span');
    icon.className = 'call-tile-volume-icon';
    icon.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>';

    const valueLabel = document.createElement('span');
    valueLabel.className = 'call-volume-value';
    control.addEventListener('click', () => cplOpenVolumePanel(tile, control));

    ['pointerdown', 'click', 'dblclick'].forEach(type => {
      control.addEventListener(type, event => event.stopPropagation());
    });

    control.append(icon, valueLabel);
    tile.appendChild(control);
  }

  const value = Math.round(callsPlusVolume(entry.peerId) * 100);

  control.dataset.peerId = entry.peerId;
  control.dataset.nick = entry.nick;
  control.setAttribute('aria-label', `Громкость ${entry.nick}: ${value}%`);
  control.querySelector('.call-volume-value').textContent = `${value}%`;
  control.classList.toggle('is-muted', value === 0);
}

function cplOpenVolumePanel(tile, control) {
  document.getElementById('call-volume-panel')?.remove();
  const panel = document.createElement('div');
  panel.id = 'call-volume-panel';
  panel.className = 'call-volume-panel';
  panel.setAttribute('popover', 'auto');
  const label = document.createElement('label');
  label.htmlFor = 'call-peer-volume';
  label.textContent = 'Громкость · ' + control.dataset.nick;
  const output = document.createElement('output');
  const range = document.createElement('input');
  range.id = 'call-peer-volume';
  range.type = 'range';
  range.min = '0';
  range.max = '350';
  range.step = '5';
  range.value = String(Math.round(callsPlusVolume(control.dataset.peerId) * 100));
  output.textContent = range.value + '%';
  range.addEventListener('input', () => {
    const value = Number(range.value) / 100;
    cplSaveVolume(control.dataset.peerId, value);
    const audio = tile.querySelector('audio.call-tile-audio');
    if (audio) callsPlusApplyAudio(audio, control.dataset.peerId);
    output.textContent = range.value + '%';
    control.querySelector('.call-volume-value').textContent = range.value + '%';
    control.setAttribute('aria-label', label.textContent + ': ' + range.value + '%');
  });
  panel.append(label, output, range);
  document.body.append(panel);
  const box = control.getBoundingClientRect();
  panel.style.left = Math.max(8, Math.min(innerWidth - 268, box.left)) + 'px';
  panel.style.top = Math.max(8, Math.min(innerHeight - 120, box.bottom + 8)) + 'px';
  panel.showPopover();
  range.focus();
}

function callsPlusDecorateTile(tile, entry) {
  if (entry.peerId) cplRenderTileQuality(tile, entry.peerId);
  cplRenderTileVolume(tile, entry);
  ensureStatsLoop();
}

window.callsPlusDecorateTile = callsPlusDecorateTile;

/* ── WebRTC-статистика ───────────────────────────────────────────────────── */

function cplLevel(rtt, loss) {
  if ((rtt != null && rtt > 450) || (loss != null && loss > 8)) return 'poor';
  if ((rtt != null && rtt > 220) || (loss != null && loss > 3)) return 'fair';
  return 'good';
}

async function cplSamplePeer(peerId, peer) {
  const pc = peer?.pc;
  if (!pc || pc.connectionState === 'closed' || typeof pc.getStats !== 'function') return null;

  const report = await pc.getStats();
  if (!callState.active || callState.peers[peerId] !== peer) return null;
  let rtt = null;
  let received = 0;
  let lost = 0;
  let relay = false;
  const pairs = new Map();
  const candidates = new Map();

  report.forEach(stat => {
    if (stat.type === 'candidate-pair') pairs.set(stat.id, stat);
    if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') candidates.set(stat.id, stat);

    if (stat.type === 'inbound-rtp' && (stat.kind || stat.mediaType) === 'audio') {
      received += Number(stat.packetsReceived) || 0;
      lost += Math.max(0, Number(stat.packetsLost) || 0);
    }

    if (stat.type === 'remote-inbound-rtp' && Number.isFinite(stat.roundTripTime) && rtt == null) {
      rtt = Math.round(stat.roundTripTime * 1000);
    }
  });

  for (const pair of pairs.values()) {
    const selected = pair.nominated && pair.state === 'succeeded';
    if (!selected) continue;

    if (Number.isFinite(pair.currentRoundTripTime)) rtt = Math.round(pair.currentRoundTripTime * 1000);
    relay = candidates.get(pair.localCandidateId)?.candidateType === 'relay' ||
      candidates.get(pair.remoteCandidateId)?.candidateType === 'relay';
    break;
  }

  const previous = cplPrevStats.get(peerId);
  cplPrevStats.set(peerId, { pc, received, lost });

  let loss = null;

  if (previous?.pc === pc) {
    const deltaReceived = received - previous.received;
    const deltaLost = lost - previous.lost;
    const total = deltaReceived + deltaLost;
    if (deltaReceived >= 0 && deltaLost >= 0 && total > 20) loss = Math.round((deltaLost / total) * 1000) / 10;
  }

  if (rtt == null && loss == null) return null;

  return { rtt, loss, relay, level: cplLevel(rtt, loss) };
}

async function cplCollectStats() {
  if (cplStatsInFlight) return;
  if (!callState.active) {
    callsPlusReset();
    return;
  }

  const peers = Object.entries(callState.peers || {});
  const generation = cplStatsGeneration;
  const alive = new Set(peers.map(([id]) => id));

  for (const id of [...cplQuality.keys()]) {
    if (!alive.has(id)) {
      cplQuality.delete(id);
      cplPrevStats.delete(id);
    }
  }

  cplStatsInFlight = true;
  try {
    await Promise.all(peers.map(async ([peerId, peer]) => {
      try {
        const info = await cplSamplePeer(peerId, peer);
        if (generation !== cplStatsGeneration || !callState.active || callState.peers[peerId] !== peer) return;
        if (info) cplQuality.set(peerId, info);
        else cplQuality.delete(peerId);
      } catch (_) {
        if (generation === cplStatsGeneration && callState.peers[peerId] === peer) cplQuality.delete(peerId);
      }
    }));
  } finally {
    cplStatsInFlight = false;
  }
  if (generation !== cplStatsGeneration || !callState.active) return;

  for (const [peerId] of peers) {
    const tile = typeof findCallTile === 'function' ? findCallTile(`peer:${peerId}`) : null;
    if (tile) cplRenderTileQuality(tile, peerId);
  }

  cplRenderQualityChip();
}

function cplRenderQualityChip() {
  const chip = document.getElementById('call-quality');
  if (!chip) return;

  const values = [...cplQuality.values()];

  if (!values.length) {
    chip.hidden = true;
    return;
  }

  const order = { good: 0, fair: 1, poor: 2 };
  const worst = values.reduce((a, b) => (order[b.level] > order[a.level] ? b : a));
  const rtts = values.map(value => value.rtt).filter(value => value != null);
  const ping = rtts.length ? Math.max(...rtts) : null;

  chip.hidden = false;
  chip.dataset.level = worst.level;
  chip.title = `${CPL_QUALITY_TEXT[worst.level]}${ping != null ? ` · пинг ${ping} мс` : ''}${worst.loss != null ? ` · потери ${worst.loss}%` : ''}`;
  chip.setAttribute('aria-label', chip.title);
  chip.replaceChildren(
    cplQualityBars(worst.level),
    Object.assign(document.createElement('span'), {
      className: 'call-quality-text',
      textContent: ping != null ? `${ping} мс` : CPL_QUALITY_TEXT[worst.level],
    }),
  );
}

function ensureStatsLoop() {
  if (cplStatsTimer || !callState.active) return;

  cplStatsTimer = setInterval(() => {
    void cplCollectStats();
  }, CPL_STATS_MS);
}

/* ── Полноэкранный режим ─────────────────────────────────────────────────── */

/* ── Кнопки и клавиши ────────────────────────────────────────────────────── */

function syncCallCompactButton() {
  const overlay = document.getElementById('call-overlay');
  const button = document.getElementById('btn-call-compact');
  if (!overlay || !button) return;
  const compact = overlay.classList.contains('call-compact');
  const label = compact ? 'Развернуть демонстрацию' : 'Свернуть демонстрацию';
  button.setAttribute('aria-pressed', String(compact));
  button.setAttribute('aria-label', label);
  button.title = label;
}

on('btn-call-compact', 'click', async () => {
  const overlay = document.getElementById('call-overlay');
  if (!overlay || !callState.active) return;
  if (document.fullscreenElement) {
    try { await document.exitFullscreen(); } catch (_) { return; }
  }
  overlay.classList.toggle('call-compact');
  syncCallCompactButton();
});
on('btn-call-deafen', 'click', cplToggleDeafen);

document.addEventListener('keydown', event => {
  if (event.repeat || !callState.active) return;

  const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && (key === 'd' || event.code === 'KeyD')) {
    event.preventDefault();
    cplToggleDeafen();
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.shiftKey && (key === 'e' || event.code === 'KeyE')) {
    event.preventDefault();
    if (typeof toggleCam === 'function') toggleCam();
    return;
  }

});

whenDomReady(() => {
  cplApplyDeafen();

  const overlay = document.getElementById('call-overlay');

  if (overlay && 'MutationObserver' in window) {
    new MutationObserver(() => {
      cplApplyDeafen();
      if (callState.active) ensureStatsLoop();
    }).observe(overlay, { attributes: true, attributeFilter: ['style', 'class'] });
  }
});
