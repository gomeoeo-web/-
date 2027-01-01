/* 旅遊行程模組（第 5 分頁）：行程總覽列表 → 點進編輯詳細行程＋獨立邀請＋免費底圖＋Google 搜尋/路線代理 */
window.installExpiryTrips = function (app) {
  'use strict';

  const OFFICIAL_ENDPOINT = 'https://expiry-ai.gomeoeo.workers.dev';
  const STORAGE_KEY = 'lifespan_trips_v1';
  const ROUTE_CACHE_KEY = 'lifespan_trips_route_cache_v2';
  const PLACE_CACHE_KEY = 'lifespan_trips_place_cache_v1';
  const EDITOR_PROFILE_KEY = 'lifespan_shared_editor_profile_v1';
  const NAV_APP_PREF_KEY = 'lifespan_trips_nav_app_v1';
  const AUTH_STORE_KEY = 'lifespan_google_auth_v1';

  function isGoogleSignedIn() {
    if (window.ExpiryGoogleAuth && typeof window.ExpiryGoogleAuth.isSignedIn === 'function') {
      return window.ExpiryGoogleAuth.isSignedIn();
    }
    try {
      const raw = localStorage.getItem(AUTH_STORE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.sessionToken !== 'string' || !parsed.user?.sub) return false;
      if (parsed.expiresAt && parsed.expiresAt <= Date.now()) return false;
      return true;
    } catch {
      return false;
    }
  }

  function requireGoogleAuthForTripsCollab(message = '請先登入 Google 帳號，即可邀請旅伴共享行程') {
    if (isGoogleSignedIn()) return true;
    if (typeof window.ExpiryGoogleAuth?.openAccountModal === 'function') {
      window.ExpiryGoogleAuth.openAccountModal();
    } else {
      app.toast(message);
    }
    return false;
  }
  const ROUTE_CACHE_TTL_MS = 7 * 86400000;
  const PLACE_CACHE_TTL_MS = 24 * 3600000;
  const INVITE_PREFIX = 'trip-v1:';
  const esc = app.escape || ((s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));

  function linkifyText(raw) {
    const text = String(raw || '');
    if (!text) return '';
    const urlRe = /https?:\/\/[^\s<>"'）)]+/gi;
    let out = '';
    let lastIdx = 0;
    let m;
    while ((m = urlRe.exec(text)) !== null) {
      out += esc(text.slice(lastIdx, m.index));
      let rawUrl = m[0];
      let suffix = '';
      while (/[.,;:!?。，；：！？、）)]$/.test(rawUrl)) {
        suffix = rawUrl.slice(-1) + suffix;
        rawUrl = rawUrl.slice(0, -1);
      }
      let safeHref = '';
      try {
        const parsed = new URL(rawUrl);
        if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password) {
          safeHref = parsed.href;
        }
      } catch {}
      if (safeHref) {
        out += `<a class="trips-inline-link" href="${esc(safeHref)}" target="_blank" rel="noopener noreferrer">${esc(rawUrl)}</a>${esc(suffix)}`;
      } else {
        out += esc(m[0]);
      }
      lastIdx = urlRe.lastIndex;
    }
    out += esc(text.slice(lastIdx));
    return out;
  }

  function isAppleDevice() {
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) return false;
    return /iPhone|iPad|iPod|Macintosh/i.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  }

  function getNavAppPref() {
    if (!isAppleDevice()) return 'google';
    try {
      const v = localStorage.getItem(NAV_APP_PREF_KEY);
      if (v === 'google' || v === 'apple' || v === 'ask') return v;
    } catch {}
    return 'ask';
  }

  function setNavAppPref(val) {
    if (!isAppleDevice()) return;
    const next = (val === 'google' || val === 'apple' || val === 'ask') ? val : 'ask';
    try { localStorage.setItem(NAV_APP_PREF_KEY, next); } catch {}
  }

  function hasStopCoords(stop) {
    return Boolean(
      stop &&
      stop.lat !== null && stop.lat !== undefined && stop.lat !== '' &&
      stop.lng !== null && stop.lng !== undefined && stop.lng !== '' &&
      Number.isFinite(Number(stop.lat)) && Number.isFinite(Number(stop.lng))
    );
  }

  function buildSingleStopNavUrl(stop, mode, provider = 'google') {
    const dest = `${stop.lat},${stop.lng}`;
    if (provider === 'apple') {
      const dirflg = mode === 'transit' ? 'r' : mode === 'foot' ? 'w' : 'd';
      return `https://maps.apple.com/?daddr=${encodeURIComponent(dest)}&dirflg=${dirflg}`;
    }
    const gMode = mode === 'transit' ? 'transit' : mode === 'foot' ? 'walking' : 'driving';
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=${gMode}`;
  }

  function buildMultiStopNavUrl(stops, mode, provider = 'google') {
    const origin = `${stops[0].lat},${stops[0].lng}`;
    const dest = `${stops.at(-1).lat},${stops.at(-1).lng}`;
    if (provider === 'apple') {
      const dirflg = mode === 'transit' ? 'r' : mode === 'foot' ? 'w' : 'd';
      return `https://maps.apple.com/?saddr=${encodeURIComponent(origin)}&daddr=${encodeURIComponent(dest)}&dirflg=${dirflg}`;
    }
    const waypoints = stops.slice(1, -1).map((s) => `${s.lat},${s.lng}`).join('|');
    const gMode = mode === 'transit' ? 'transit' : mode === 'foot' ? 'walking' : 'driving';
    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(dest)}${waypoints ? `&waypoints=${encodeURIComponent(waypoints)}` : ''}&travelmode=${gMode}`;
  }

  // 6 款精緻旅遊圓形預設封面插畫（免外部圖片、離線可用、支援自訂照片覆蓋）
  const COVER_PRESETS = {
    mountain: {
      label: '星空山岳',
      svg: `<svg viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="cm" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#1b2c49"/><stop offset="100%" stop-color="#3c5a78"/></linearGradient></defs><rect width="80" height="80" fill="url(#cm)"/><circle cx="22" cy="18" r="1.4" fill="#fff" opacity=".9"/><circle cx="56" cy="14" r="1.2" fill="#fff" opacity=".8"/><circle cx="63" cy="28" r="1" fill="#fff" opacity=".7"/><circle cx="38" cy="24" r="1" fill="#fff" opacity=".7"/><path d="M0 62 L24 38 L44 58 L58 44 L80 64 L80 80 L0 80 Z" fill="#23374d"/><path d="M24 38 L31 45 L25 46 L21 43 Z" fill="#d9e8f5" opacity=".7"/><path d="M0 70 L32 52 L54 68 L80 56 L80 80 L0 80 Z" fill="#162333"/></svg>`
    },
    sunset: {
      label: '鹽田夕陽',
      svg: `<svg viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="cs" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#5d4c73"/><stop offset="52%" stop-color="#d9876c"/><stop offset="100%" stop-color="#f2c58a"/></linearGradient></defs><rect width="80" height="80" fill="url(#cs)"/><circle cx="40" cy="44" r="13" fill="#fff2cc" opacity=".92"/><rect y="50" width="80" height="30" fill="#7c566d" opacity=".68"/><path d="M12 60 H68 M22 68 H58 M30 74 H50" stroke="#ffd8a8" stroke-width="2" stroke-linecap="round" opacity=".75"/></svg>`
    },
    forest: {
      label: '迷霧森林',
      svg: `<svg viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="cf" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#9cb5a8"/><stop offset="100%" stop-color="#45665a"/></linearGradient></defs><rect width="80" height="80" fill="url(#cf)"/><path d="M16 74 L24 32 L32 74 Z M38 74 L48 24 L58 74 Z M56 74 L65 38 L74 74 Z" fill="#274238" opacity=".88"/><rect y="64" width="80" height="16" fill="#1d332b"/></svg>`
    },
    city: {
      label: '城市夜景',
      svg: `<svg viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="cc" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#2c244f"/><stop offset="100%" stop-color="#6b4b7e"/></linearGradient></defs><rect width="80" height="80" fill="url(#cc)"/><rect x="10" y="38" width="14" height="42" fill="#1e1b33"/><rect x="28" y="24" width="18" height="56" fill="#282342"/><rect x="50" y="34" width="18" height="46" fill="#1b182e"/><g fill="#ffd479" opacity=".9"><rect x="32" y="30" width="3" height="4"/><rect x="39" y="30" width="3" height="4"/><rect x="32" y="39" width="3" height="4"/><rect x="39" y="39" width="3" height="4"/><rect x="54" y="42" width="3" height="4"/><rect x="61" y="42" width="3" height="4"/><rect x="14" y="46" width="3" height="4"/></g></svg>`
    },
    ocean: {
      label: '碧海晴空',
      svg: `<svg viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="co" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#68b5e8"/><stop offset="58%" stop-color="#bae2f7"/><stop offset="100%" stop-color="#2a86a8"/></linearGradient></defs><rect width="80" height="80" fill="url(#co)"/><circle cx="58" cy="20" r="9" fill="#fff7d6"/><path d="M0 52 Q20 46 40 52 T80 52 L80 80 L0 80 Z" fill="#277f9e"/><path d="M0 62 Q22 57 44 62 T80 62 L80 80 L0 80 Z" fill="#1d6580"/></svg>`
    },
    sakura: {
      label: '春日旅途',
      svg: `<svg viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="ck" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f6d5dc"/><stop offset="100%" stop-color="#c98595"/></linearGradient></defs><rect width="80" height="80" fill="url(#ck)"/><circle cx="24" cy="28" r="12" fill="#fff0f3" opacity=".75"/><circle cx="52" cy="24" r="15" fill="#ffe0e8" opacity=".7"/><circle cx="58" cy="48" r="11" fill="#fff5f7" opacity=".6"/><path d="M8 66 Q38 48 72 60" stroke="#7d4a58" stroke-width="3" fill="none" stroke-linecap="round"/></svg>`
    }
  };
  const PRESET_KEYS = Object.keys(COVER_PRESETS);
  let coverGradSeq = 0;

  function isValidImageDataUrl(val, maxLen = 180000) {
    return typeof val === 'string' && val.length <= maxLen && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val);
  }

  function isValidHexColor(val) {
    return typeof val === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(val.trim());
  }

  function pickContrastInk(hex) {
    const clean = String(hex || '').replace('#', '');
    if (clean.length !== 6) return '#ffffff';
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return lum > 0.62 ? '#1f2421' : '#ffffff';
  }

  function renderPresetSvg(key) {
    const raw = (COVER_PRESETS[key] || COVER_PRESETS.mountain).svg;
    const uid = `cg${++coverGradSeq}`;
    return raw.replace(/id="(c[a-z])"/g, `id="${uid}_$1"`).replace(/url\(#(c[a-z])\)/g, `url(#${uid}_$1)`);
  }

  function renderCoverHtml(cover) {
    if (isValidImageDataUrl(cover)) {
      return `<img src="${cover}" alt="" />`;
    }
    const key = typeof cover === 'string' && cover.startsWith('preset:') ? cover.slice(7) : 'mountain';
    return renderPresetSvg(key);
  }

  // =========================================================================
  // 工具函式
  // =========================================================================
  function randomHex(byteLen) {
    const arr = new Uint8Array(byteLen);
    crypto.getRandomValues(arr);
    return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function decodePolyline(encoded) {
    if (!encoded || typeof encoded !== 'string') return [];
    const pts = [];
    let idx = 0, lat = 0, lng = 0;
    while (idx < encoded.length) {
      let b, shift = 0, result = 0;
      do { b = encoded.charCodeAt(idx++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && idx < encoded.length);
      lat += (result & 1) ? ~(result >> 1) : (result >> 1);
      shift = 0; result = 0;
      do { b = encoded.charCodeAt(idx++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && idx < encoded.length);
      lng += (result & 1) ? ~(result >> 1) : (result >> 1);
      pts.push([lat / 1e5, lng / 1e5]);
    }
    return pts;
  }

  function parseHHMM(str) {
    const [h, m] = String(str || '09:30').split(':').map(Number);
    return (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 30);
  }
  function formatHHMM(min) {
    const w = ((Math.round(min) % 1440) + 1440) % 1440;
    return `${String(Math.floor(w / 60)).padStart(2, '0')}:${String(w % 60).padStart(2, '0')}`;
  }
  function haversineKm(a, b) {
    const R = 6371;
    const dLat = (b.lat - a.lat) * Math.PI / 180;
    const dLng = (b.lng - a.lng) * Math.PI / 180;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  function formatZhDate(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return `${y}年${m}月${d}日`;
  }

  function addDaysIso(iso, offset) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
    const dt = new Date(iso + 'T00:00:00Z');
    if (!Number.isFinite(dt.getTime())) return '';
    dt.setUTCDate(dt.getUTCDate() + offset);
    return dt.toISOString().slice(0, 10);
  }

  function formatTripDateRange(data) {
    const daysCount = Math.max(1, (data.days || []).length);
    if (data.startDate && /^\d{4}-\d{2}-\d{2}$/.test(data.startDate)) {
      const end = data.endDate && /^\d{4}-\d{2}-\d{2}$/.test(data.endDate)
        ? data.endDate
        : addDaysIso(data.startDate, daysCount - 1);
      return end && end !== data.startDate
        ? `${formatZhDate(data.startDate)} - ${formatZhDate(end)}`
        : formatZhDate(data.startDate);
    }
    return `共 ${daysCount} 天・日期未定`;
  }

  function formatDayShortDate(startDate, idx) {
    if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return '';
    const iso = addDaysIso(startDate, idx);
    if (!iso) return '';
    const [, m, d] = iso.split('-').map(Number);
    return `${m}/${d}`;
  }

  function getTripEffectiveEndDate(tripOrData) {
    const data = tripOrData?.data || tripOrData;
    if (!data) return '';
    if (data.endDate && /^\d{4}-\d{2}-\d{2}$/.test(data.endDate)) return data.endDate;
    if (data.startDate && /^\d{4}-\d{2}-\d{2}$/.test(data.startDate)) {
      const daysCount = Math.max(1, (data.days || []).length);
      return addDaysIso(data.startDate, daysCount - 1);
    }
    return '';
  }

  function isTripEnded(tripOrData) {
    const endIso = getTripEffectiveEndDate(tripOrData);
    return Boolean(endIso && endIso < getLocalTodayIso());
  }

  function duplicateTripAsNew(localId) {
    const src = getTripById(localId);
    if (!src?.data) return null;
    ensureTripCollections(src);
    const now = Date.now();
    const baseTitle = String(src.data.title || '旅遊行程').replace(/（副本）$/, '').trim() || '旅遊行程';
    const nextTitle = `${baseTitle}（副本）`.slice(0, 80);
    const clonedDays = (src.data.days || []).map((d, dIdx) => ({
      id: `day-${now.toString(36)}-${dIdx + 1}-${randomHex(2)}`,
      label: d.label || `Day ${dIdx + 1}`,
      startTime: d.startTime || '09:30',
      travelMode: d.travelMode || src.data.travelMode || 'driving',
      stops: (d.stops || []).map((st) => ({
        ...st,
        id: 'st-' + randomHex(6),
        updatedAt: now,
        ...(st.event ? { event: { ...st.event } } : {})
      }))
    }));
    const clonedChecklist = (src.data.checklist || []).map((ck) => ({
      ...ck,
      id: 'ck-' + randomHex(6),
      checked: false,
      updatedAt: now
    }));
    const clonedBookings = (src.data.bookings || []).map((bk) => ({
      ...bk,
      id: 'bk-' + randomHex(6),
      updatedAt: now
    }));
    const clone = {
      localId: 'trip-' + randomHex(8),
      data: {
        schemaVersion: 1,
        title: nextTitle,
        startDate: '',
        endDate: '',
        cover: src.data.cover || 'preset:mountain',
        travelMode: src.data.travelMode || 'driving',
        updatedAt: now,
        days: clonedDays.length ? clonedDays : [{
          id: `day-${now.toString(36)}-1`,
          label: 'Day 1',
          startTime: '09:30',
          travelMode: src.data.travelMode || 'driving',
          stops: []
        }],
        checklist: clonedChecklist,
        bookings: clonedBookings
      },
      cloud: null
    };
    ensureTripCollections(clone);
    store.trips.unshift(clone);
    persistStore();
    return clone;
  }

  function hexToBase64Url(hex) {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function base64UrlToHex(b64) {
    try {
      const std = b64.replace(/-/g, '+').replace(/_/g, '/');
      const pad = std.length % 4 ? '='.repeat(4 - (std.length % 4)) : '';
      const bin = atob(std + pad);
      let out = '';
      for (let i = 0; i < bin.length; i++) out += bin.charCodeAt(i).toString(16).padStart(2, '0');
      return out;
    } catch { return ''; }
  }
  function parseInviteCode(raw) {
    // 清除貼上時可能混入的任何空格、換行或零寬字元
    const text = String(raw || '').replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
    const cleaned = text.startsWith(INVITE_PREFIX) ? text.slice(INVITE_PREFIX.length) : text;
    // 新版緊湊 Base64URL 格式（48 bytes -> 64 字元，無空格無冒號分段）
    if (/^[A-Za-z0-9_-]{64}$/.test(cleaned)) {
      const hex = base64UrlToHex(cleaned);
      if (hex.length === 96) return { id: hex.slice(0, 32), token: hex.slice(32) };
    }
    // 向後相容舊版 hex 格式（id:token）
    const parts = cleaned.split(':');
    if (parts.length !== 2) return null;
    const [id, token] = parts.map((p) => p.toLowerCase());
    if (!/^[a-f0-9]{32}$/.test(id) || !/^[a-f0-9]{64}$/.test(token)) return null;
    return { id, token };
  }
  function formatInviteCode(id, token) {
    if (/^[a-f0-9]{32}$/i.test(id) && /^[a-f0-9]{64}$/i.test(token)) {
      return `${INVITE_PREFIX}${hexToBase64Url(id.toLowerCase() + token.toLowerCase())}`;
    }
    return `${INVITE_PREFIX}${id}:${token}`;
  }

  function extractCoordsFromText(raw) {
    const text = String(raw || '').trim();
    const bang = text.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
    const at = text.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    const q = text.match(/[?&](?:q|ll|query)=(-?\d+\.\d+),(-?\d+\.\d+)/);
    const plain = text.match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
    const m = bang || at || q || plain;
    if (!m) return null;
    const lat = Number(m[1]), lng = Number(m[2]);
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) return null;
    let name = '';
    const place = text.match(/\/place\/([^/@?]+)/);
    if (place) {
      try { name = decodeURIComponent(place[1].replace(/\+/g, ' ')).trim().slice(0, 120); } catch {}
    }
    return { name: name || 'Google 地圖匯入地點', addr: `座標 ${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat: +lat.toFixed(6), lng: +lng.toFixed(6) };
  }

  function getEditorProfile() {
    if (!isGoogleSignedIn()) return { id: '', name: '我', avatar: '' };
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(EDITOR_PROFILE_KEY)); } catch {}
    if (!saved?.id) {
      saved = { id: crypto.randomUUID(), name: '旅伴', avatar: '' };
      try { localStorage.setItem(EDITOR_PROFILE_KEY, JSON.stringify(saved)); } catch {}
    }
    return {
      id: String(saved.id),
      name: String(saved.name || '旅伴').trim().slice(0, 30) || '旅伴',
      avatar: typeof saved.avatar === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(saved.avatar) && saved.avatar.length <= 100000 ? saved.avatar : ''
    };
  }

  function saveEditorName(name) {
    const clean = String(name || '').trim().slice(0, 30);
    if (!clean) return;
    const cur = getEditorProfile();
    cur.name = clean;
    try { localStorage.setItem(EDITOR_PROFILE_KEY, JSON.stringify(cur)); } catch {}
  }

  function isValidAvatarSrc(src) {
    if (typeof src !== 'string' || !src) return false;
    if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(src) && src.length <= 100000) return true;
    if (/^https:\/\//.test(src) && src.length <= 500) return true;
    return false;
  }

  function findAvatarAcrossAllTrips(member, currentTrip) {
    const memberId = String(member?.id || '');
    const memberSub = String(member?.accountSub || '');
    const memberName = String(member?.name || '').trim();
    const candidates = [];
    for (const t of store.trips || []) {
      const list = t?.cloud?.members;
      if (!Array.isArray(list)) continue;
      const ts = Number(t?.data?.updatedAt) || 0;
      for (const m of list) {
        if (!m || !isValidAvatarSrc(m.avatar)) continue;
        if (memberSub && m.accountSub && m.accountSub === memberSub) {
          candidates.push({ priority: 3, ts, avatar: m.avatar });
        } else if (memberId && m.id && m.id === memberId) {
          candidates.push({ priority: 2, ts, avatar: m.avatar });
        } else if (memberName && String(m.name || '').trim() === memberName) {
          candidates.push({ priority: 1, ts, avatar: m.avatar });
        }
      }
    }
    if (!candidates.length) return '';
    candidates.sort((a, b) => (b.priority - a.priority) || (b.ts - a.ts));
    return candidates[0].avatar;
  }

  function resolveMemberAvatar(member, trip = null) {
    if (!member || typeof member !== 'object') return '';
    // 1. 該行程成員紀錄本身已有頭像
    if (isValidAvatarSrc(member.avatar)) return member.avatar;

    const myProfile = getEditorProfile();
    const authUser = window.ExpiryGoogleAuth?.getUser?.();
    const memberName = String(member.name || '').trim();
    const memberLower = memberName.toLowerCase();

    // 2. 其他雲端行程中同一位成員的最新頭像（含已結束行程交叉補齊）
    const fromOtherTrip = findAvatarAcrossAllTrips(member, trip);
    if (fromOtherTrip) return fromOtherTrip;

    // 3. 共享空間的已知成員頭像（編輯人自訂頭像會優先同步在共享空間）
    const sharedKnown = window.expiry110?.getKnownMemberAvatars?.() || [];
    if (sharedKnown.length && memberName) {
      const exactShared = sharedKnown.find((x) => x.name === memberName || x.name.toLowerCase() === memberLower);
      if (exactShared && isValidAvatarSrc(exactShared.avatar)) return exactShared.avatar;
      const prefixShared = sharedKnown.filter((x) => x.name.startsWith(memberName) || memberName.startsWith(x.name));
      if (prefixShared.length === 1 && isValidAvatarSrc(prefixShared[0].avatar)) return prefixShared[0].avatar;
    }

    // 4. 自己（目前登入使用者）的編輯人頭像或 Google 頭像
    const myHashedSub = window.ExpiryGoogleAuth?.getHashedSub?.(authUser?.sub) || '';
    const isSelf = Boolean(
      (authUser?.sub && member.accountSub && (member.accountSub === authUser.sub || (myHashedSub && member.accountSub === myHashedSub))) ||
      (member.isOwner && trip?.cloud?.ownerToken) ||
      (memberName && myProfile.name === memberName) ||
      (memberName && authUser?.name && String(authUser.name).trim() === memberName)
    );
    if (isSelf) {
      if (isValidAvatarSrc(myProfile.avatar)) return myProfile.avatar;
      if (isValidAvatarSrc(authUser?.picture)) return authUser.picture;
    }

    // 5. 好友名單中的 Google 頭像（依 accountSub 雜湊、名稱、或行程 accountSubs 唯一配對）
    const friends = window.ExpiryGoogleAuth?.getInbox?.()?.friends || [];
    const friendHasSub = (f, subVal) => {
      if (!f || !subVal) return false;
      if (f.sub === subVal) return true;
      const hashed = window.ExpiryGoogleAuth?.getHashedSub?.(f.sub) || '';
      return Boolean(hashed && hashed === subVal);
    };
    if (member.accountSub) {
      const matchedBySub = friends.find((f) => friendHasSub(f, member.accountSub) && isValidAvatarSrc(f.picture));
      if (matchedBySub) return matchedBySub.picture;
    }
    if (memberName) {
      const exactFriends = friends.filter((f) => f && String(f.name || '').trim().toLowerCase() === memberLower && isValidAvatarSrc(f.picture));
      if (exactFriends.length === 1) return exactFriends[0].picture;
      const fuzzyFriends = friends.filter((f) => {
        if (!f || !isValidAvatarSrc(f.picture)) return false;
        const fn = String(f.name || '').trim().toLowerCase();
        return fn && (fn.includes(memberLower) || memberLower.includes(fn));
      });
      if (fuzzyFriends.length === 1) return fuzzyFriends[0].picture;
    }
    const tripSubs = Array.isArray(trip?.cloud?.accountSubs) ? trip.cloud.accountSubs : [];
    const tripMembers = Array.isArray(trip?.cloud?.members) ? trip.cloud.members : [];
    if (tripSubs.length && tripMembers.length) {
      const unavataredMembers = tripMembers.filter((m) => m && !isValidAvatarSrc(m.avatar));
      if (unavataredMembers.length === 1 && unavataredMembers[0] === member) {
        const usedSubs = new Set(tripMembers.map((m) => m?.accountSub).filter(Boolean));
        if (authUser?.sub) usedSubs.add(authUser.sub);
        if (myHashedSub) usedSubs.add(myHashedSub);
        const otherAvataredNames = new Set(
          tripMembers
            .filter((m) => m && m !== member && isValidAvatarSrc(m.avatar))
            .map((m) => String(m.name || '').trim().toLowerCase())
            .filter(Boolean)
        );
        const remainingFriendSubs = tripSubs.filter((s) => s && !usedSubs.has(s));
        const candidateFriends = friends.filter((f) => {
          if (!f || !isValidAvatarSrc(f.picture)) return false;
          const hashed = window.ExpiryGoogleAuth?.getHashedSub?.(f.sub) || '';
          const inTrip = remainingFriendSubs.includes(f.sub) || (hashed && remainingFriendSubs.includes(hashed));
          if (!inTrip) return false;
          const fn = String(f.name || '').trim().toLowerCase();
          return !fn || !otherAvataredNames.has(fn);
        });
        if (candidateFriends.length === 1) return candidateFriends[0].picture;
      }
    }
    return '';
  }

  function renderAvatarCircle(member, trip = null) {
    const cls = `trips-avatar-circle ${member.isOwner ? 'is-owner' : ''}`;
    const avatarSrc = resolveMemberAvatar(member, trip);
    if (avatarSrc) {
      const refAttr = avatarSrc.startsWith('https://') ? ' referrerpolicy="no-referrer"' : '';
      return `<span class="${cls}" title="${esc(member.name)}"><img src="${esc(avatarSrc)}" alt="${esc(member.name)}"${refAttr} /></span>`;
    }
    const ch = Array.from(String(member.name || '旅').trim())[0] || '旅';
    return `<span class="${cls}" title="${esc(member.name)}">${esc(ch)}</span>`;
  }

  // =========================================================================
  // 本機多行程儲存（支援先建立行程列表，再點進去編輯）
  // =========================================================================
  function createTripObject({ title = '新旅遊行程', startDate = '', endDate = '', dayCount = 2, cover = '' } = {}) {
    let totalDays = Math.max(1, Math.min(30, Number(dayCount) || 2));
    if (startDate && endDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      const diff = Math.round((new Date(endDate + 'T00:00:00Z') - new Date(startDate + 'T00:00:00Z')) / 86400000) + 1;
      if (diff >= 1 && diff <= 30) totalDays = diff;
    }
    const chosenCover = cover || ('preset:' + PRESET_KEYS[Math.floor(Math.random() * PRESET_KEYS.length)]);
    const computedEnd = startDate ? (endDate || addDaysIso(startDate, totalDays - 1)) : '';
    const days = Array.from({ length: totalDays }, (_, i) => ({
      id: `day-${Date.now().toString(36)}-${i + 1}`,
      label: `Day ${i + 1}`,
      startTime: '09:30',
      travelMode: 'driving',
      stops: []
    }));
    return {
      localId: 'trip-' + randomHex(8),
      data: {
        schemaVersion: 1,
        title: String(title || '新旅遊行程').trim().slice(0, 80),
        startDate: startDate || '',
        endDate: computedEnd,
        cover: chosenCover,
        travelMode: 'driving',
        updatedAt: Date.now(),
        days,
        checklist: [],
        bookings: []
      },
      cloud: null
    };
  }

  function ensureTripCollections(trip) {
    if (!trip?.data) return;
    if (!Array.isArray(trip.data.checklist)) trip.data.checklist = [];
    if (!Array.isArray(trip.data.bookings)) trip.data.bookings = [];
    if (!trip.deletedStopIds || typeof trip.deletedStopIds !== 'object' || Array.isArray(trip.deletedStopIds)) trip.deletedStopIds = {};
    if (!trip.deletedChecklistIds || typeof trip.deletedChecklistIds !== 'object' || Array.isArray(trip.deletedChecklistIds)) trip.deletedChecklistIds = {};
    if (!trip.deletedBookingIds || typeof trip.deletedBookingIds !== 'object' || Array.isArray(trip.deletedBookingIds)) trip.deletedBookingIds = {};
    if (!trip.deletedDayIds || typeof trip.deletedDayIds !== 'object' || Array.isArray(trip.deletedDayIds)) trip.deletedDayIds = {};
    const fallbackMode = trip.data.travelMode || 'driving';
    for (const d of trip.data.days || []) {
      if (!d.travelMode) d.travelMode = fallbackMode;
    }
  }

  function loadStore() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (raw && Array.isArray(raw.trips)) {
        const signedIn = isGoogleSignedIn();
        let trips = raw.trips;
        if (!signedIn) {
          // 未登入時不保留舊版遺留的雲端共享行程，僅保留純本機安排的行程
          const localOnly = trips.filter((t) => t && !t.cloud);
          if (localOnly.length !== trips.length) {
            trips = localOnly;
            try {
              if (trips.length) {
                localStorage.setItem(STORAGE_KEY, JSON.stringify({ activeTripId: trips[0]?.localId || '', trips }));
              } else {
                localStorage.removeItem(STORAGE_KEY);
              }
            } catch {}
          }
        }
        for (const t of trips) {
          if (t?.data && !t.data.cover) t.data.cover = 'preset:mountain';
          ensureTripCollections(t);
        }
        const activeId = trips.some((t) => t.localId === raw.activeTripId) ? raw.activeTripId : (trips[0]?.localId || '');
        return {
          activeTripId: activeId,
          trips
        };
      }
    } catch {}
    return { activeTripId: '', trips: [] };
  }

  let store = loadStore();
  let viewMode = 'list'; // 'list'（我的旅程總覽） | 'detail'（點進編輯詳情）
  let endedSectionExpanded = false;
  let detailSubTab = 'schedule'; // 'schedule' | 'checklist' | 'bookings'
  let activeDayIndex = 0;
  let activeStopId = null;
  let activeLegIdx = -1;
  let activeStepRef = null;
  const busStepRoadCache = new Map();
  const LEG_PALETTE = ['#3b6fb6', '#2a857a', '#b87635', '#6e52a8', '#b04b7a', '#2f855a'];
  const DAY_OVERVIEW_PALETTE = ['#355c50', '#3b6fb6', '#b87635', '#6e52a8', '#b04b7a', '#2a857a', '#c2590e', '#4c6a92'];
  let pickOnMapMode = false;
  let mapExpanded = false;
  let allDaysOverview = false;
  let overviewReqSeq = 0;
  let activeTileRegion = ''; // 'tw' | 'jp' | 'world'
  let mapsGoogleConfigured = null;

  // 地圖與路線狀態
  let map = null;
  let activeMapEngine = ''; // 'google' | 'leaflet'
  let activeMapLib = null; // googleMapLib | window.L
  let mapInitPromise = null;
  let googleMapsScriptPromise = null;
  let googleMapsBootFailed = false;
  let googleMapsQuotaToasted = false;
  let worldBaseLayer = null;
  let worldVectorLayer = null;
  let worldVectorPromise = null;
  let worldVectorFailed = false;
  let baseTileLayer = null;
  let mapRegionMoveTimer = null;
  let mapMarkers = [];
  let routeLayers = [];
  let routeHitSegments = []; // [{ legIndex, pts }] 供點擊容錯偵測用
  let userLocationLayers = [];
  let lastUserLatLng = null;
  let currentRouteLegs = [];
  let routeCache = new Map();
  let transitLegCache = new Map();
  let placeSearchCache = new Map();
  let routeReqSeq = 0;
  let routeDebounceTimer = null;

  function loadPersistentCaches() {
    const now = Date.now();
    try {
      const rawR = JSON.parse(localStorage.getItem(ROUTE_CACHE_KEY) || 'null');
      if (rawR && typeof rawR === 'object') {
        for (const [k, v] of Object.entries(rawR.routes || {})) {
          if (v && now - (v.ts || 0) < ROUTE_CACHE_TTL_MS && Array.isArray(v.legs)) {
            routeCache.set(k, { legs: v.legs, provider: v.provider, ts: v.ts });
          }
        }
        for (const [k, v] of Object.entries(rawR.transitLegs || {})) {
          if (v && now - (v.ts || 0) < ROUTE_CACHE_TTL_MS && v.leg) {
            transitLegCache.set(k, { ...v.leg, _cachedTs: v.ts });
          }
        }
      }
    } catch {}
    try {
      const rawP = JSON.parse(localStorage.getItem(PLACE_CACHE_KEY) || 'null');
      if (rawP && typeof rawP === 'object') {
        for (const [k, v] of Object.entries(rawP)) {
          if (v && now - (v.ts || 0) < PLACE_CACHE_TTL_MS && Array.isArray(v.places)) {
            placeSearchCache.set(k, v);
          }
        }
      }
    } catch {}
  }

  function persistRouteCaches() {
    try {
      const routes = {};
      const routeEntries = [...routeCache.entries()].slice(-50);
      for (const [k, v] of routeEntries) {
        if (v.provider === 'estimate') continue;
        routes[k] = { legs: v.legs, provider: v.provider, ts: v.ts || Date.now() };
      }
      const transitLegs = {};
      const legEntries = [...transitLegCache.entries()].slice(-150);
      for (const [k, leg] of legEntries) {
        const { _cachedTs, ...cleanLeg } = leg;
        transitLegs[k] = { leg: cleanLeg, ts: _cachedTs || Date.now() };
      }
      localStorage.setItem(ROUTE_CACHE_KEY, JSON.stringify({ routes, transitLegs }));
    } catch {}
  }

  function persistPlaceCache() {
    try {
      const obj = {};
      for (const [k, v] of [...placeSearchCache.entries()].slice(-80)) obj[k] = v;
      localStorage.setItem(PLACE_CACHE_KEY, JSON.stringify(obj));
    } catch {}
  }

  loadPersistentCaches();

  // 雲端同步與 WebSocket 狀態
  let syncState = 'local';
  const syncTimers = new Map();
  let syncBusy = false;
  let resetEpoch = 0;
  let tripAbort = new AbortController();
  let liveSocket = null;
  let liveKey = '';
  let liveRetryTimer = null;
  let livePingTimer = null;
  let turnstileLoaded = false;

  function persistStore() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch {}
    window.ExpiryGoogleAuth?.schedulePersonalSync?.();
    window.__syncAndroidWidget?.();
  }

  function getTripById(localId) {
    return store.trips.find((t) => t.localId === localId) || null;
  }

  function getActiveTrip() {
    let trip = getTripById(store.activeTripId);
    if (!trip && store.trips.length) {
      trip = store.trips[0];
      store.activeTripId = trip.localId;
    }
    return trip;
  }

  function getActiveDay() {
    const trip = getActiveTrip();
    if (!trip) return null;
    if (!trip.data.days?.length) {
      trip.data.days = [{ id: 'day-1', label: 'Day 1', startTime: '09:30', stops: [] }];
    }
    if (activeDayIndex >= trip.data.days.length || activeDayIndex < 0) activeDayIndex = 0;
    return trip.data.days[activeDayIndex];
  }

  function notifyLayoutHeight() {
    requestAnimationFrame(() => app.resizePage?.());
  }

  function getDayTravelMode(trip = getActiveTrip(), day = getActiveDay()) {
    return day?.travelMode || trip?.data?.travelMode || 'driving';
  }

  // 台灣常見捷運／台鐵／高鐵／軌道系統英文路線與車種名轉繁體中文
  const TRANSIT_LINE_ZH = [
    // 台北／新北／桃園／台中／高雄捷運與輕軌
    [/^Tamsui[- ]Xinyi Line$/i, '淡水信義線'],
    [/^Bannan Line$/i, '板南線'],
    [/^Songshan[- ]Xindian Line$/i, '松山新店線'],
    [/^Zhonghe[- ]Xinlu Line$/i, '中和新蘆線'],
    [/^Wenhu Line$/i, '文湖線'],
    [/^Circular Line$/i, '環狀線'],
    [/^Taoyuan Airport MRT$/i, '桃園機捷'],
    [/^Airport Line$/i, '桃園機捷'],
    [/^Dan[hH]ai\s*(LRT|Light Rail)$/i, '淡海輕軌'],
    [/^Ankeng\s*(LRT|Light Rail)$/i, '安坑輕軌'],
    [/^Kaohsiung\s*(LRT|Light Rail)$/i, '高雄輕軌'],
    // 高鐵
    [/^Taiwan High Speed Rail$|^THSR$|^HSR$/i, '台灣高鐵'],
    [/^High[- ]Speed\s+Rail$/i, '高鐵'],
    // 台鐵車種與幹線／支線
    [/^Taiwan Railways(\s+Administration)?$|^TRA$/i, '台鐵'],
    [/^Tze[- ]?Chiang\s*3000.*$/i, '自強 3000'],
    [/^Tze[- ]?Chiang(\s+Limited)?(\s+Express)?$/i, '自強號'],
    [/^Puyuma(\s+Express)?$/i, '普悠瑪'],
    [/^Taroko(\s+Express)?$/i, '太魯閣'],
    [/^Chu[- ]?Kuang(\s+Express)?$/i, '莒光號'],
    [/^Fu[- ]?Hsing(\s+Semi)?(\s+Express)?$/i, '復興號'],
    [/^Fast\s+Local(\s+Train)?$|^Local\s+Express(\s+Train)?$/i, '區間快'],
    [/^Local(\s+Train)?$/i, '區間車'],
    [/^West(ern|\s+Coast)\s+Line$/i, '西部幹線'],
    [/^East(ern|\s+Coast)\s+Line$/i, '東部幹線'],
    [/^Mountain\s+Line$/i, '山線'],
    [/^Coast(al)?\s+Line$/i, '海線'],
    [/^Yilan\s+Line$/i, '宜蘭線'],
    [/^North[- ]?Link\s+Line$/i, '北迴線'],
    [/^Taitung\s+Line$/i, '台東線'],
    [/^South[- ]?Link\s+Line$/i, '南迴線'],
    [/^Pingxi(\/Shen'?ao)?\s+Line$/i, '平溪線'],
    [/^Shen'?ao\s+Line$/i, '深澳線'],
    [/^Neiwan\s+Line$/i, '內灣線'],
    [/^Liujia\s+Line$/i, '六家線'],
    [/^Jiji\s+Line$/i, '集集線'],
    [/^Shalun\s+Line$/i, '沙崙線'],
    // 常見色線
    [/^Green Line$/i, '綠線'],
    [/^Red Line$/i, '紅線'],
    [/^Orange Line$/i, '橘線'],
    [/^Blue Line$/i, '藍線'],
    [/^Brown Line$/i, '棕線'],
    [/^Yellow Line$/i, '黃線']
  ];
  function localizeTransitLineName(raw) {
    const name = String(raw || '').trim();
    if (!name) return '';
    for (const [re, zh] of TRANSIT_LINE_ZH) {
      if (re.test(name)) return zh;
    }
    return name;
  }

  function mergeListById(remoteList, localList, tombstones, localNewer) {
    const dead = tombstones && typeof tombstones === 'object' ? tombstones : {};
    const rFiltered = (remoteList || []).filter((item) => !dead[item.id] || (item.updatedAt || 0) > dead[item.id]);
    const rById = new Map(rFiltered.map((item) => [item.id, item]));
    if (localNewer) {
      const out = [];
      const seen = new Set();
      for (const lItem of localList || []) {
        if (dead[lItem.id] && (lItem.updatedAt || 0) <= dead[lItem.id]) continue;
        const rItem = rById.get(lItem.id);
        out.push(rItem && (rItem.updatedAt || 0) > (lItem.updatedAt || 0) ? rItem : lItem);
        seen.add(lItem.id);
      }
      for (const rItem of rFiltered) {
        if (!seen.has(rItem.id)) out.push(rItem);
      }
      return out;
    }
    const out = rFiltered.map((x) => ({ ...x }));
    const outById = new Map(out.map((x) => [x.id, x]));
    for (const lItem of localList || []) {
      if (dead[lItem.id] && (lItem.updatedAt || 0) <= dead[lItem.id]) continue;
      const hit = outById.get(lItem.id);
      if (!hit) out.push(lItem);
      else if ((lItem.updatedAt || 0) > (hit.updatedAt || 0)) Object.assign(hit, lItem);
    }
    return out;
  }

  // =========================================================================
  // 衝突合併（Rebase，支援本地刪除墓碑與每日交通方式／天數排序／清單／預訂合併）
  // =========================================================================
  function mergeTripSnapshots(remote, local, deletedStopIds = null, deletedChecklistIds = null, deletedBookingIds = null, deletedDayIds = null) {
    const tombstones = deletedStopIds && typeof deletedStopIds === 'object' ? deletedStopIds : {};
    const deadDays = deletedDayIds && typeof deletedDayIds === 'object' ? deletedDayIds : {};
    const localNewer = (local.updatedAt || 0) >= (remote.updatedAt || 0);
    const mergedDays = (remote.days || [])
      .filter((d) => !deadDays[d.id] || (remote.updatedAt || 0) > deadDays[d.id])
      .map((d) => ({
        ...d,
        stops: (d.stops || []).filter((s) => {
          const delAt = tombstones[s.id];
          return !delAt || (s.updatedAt || 0) > delAt;
        })
      }));
    for (const lDay of local.days || []) {
      const target = mergedDays.find((d) => d.id === lDay.id);
      if (!target) {
        mergedDays.push({ ...lDay, stops: [...(lDay.stops || [])] });
        continue;
      }
      if (localNewer) {
        target.label = lDay.label;
        target.startTime = lDay.startTime;
        if (lDay.travelMode) target.travelMode = lDay.travelMode;
      }
      const remoteById = new Map(target.stops.map((s) => [s.id, s]));
      const mergedStops = [];
      const seen = new Set();
      if (localNewer) {
        for (const lStop of lDay.stops || []) {
          if (tombstones[lStop.id] && (lStop.updatedAt || 0) <= tombstones[lStop.id]) continue;
          const rStop = remoteById.get(lStop.id);
          mergedStops.push(rStop && (rStop.updatedAt || 0) > (lStop.updatedAt || 0) ? rStop : lStop);
          seen.add(lStop.id);
        }
        for (const rStop of target.stops) {
          if (!seen.has(rStop.id)) mergedStops.push(rStop);
        }
        target.stops = mergedStops;
      } else {
        for (const lStop of lDay.stops || []) {
          if (tombstones[lStop.id] && (lStop.updatedAt || 0) <= tombstones[lStop.id]) continue;
          const rStop = remoteById.get(lStop.id);
          if (!rStop) target.stops.push({ ...lStop });
          else if ((lStop.updatedAt || 0) > (rStop.updatedAt || 0)) {
            const idx = target.stops.indexOf(rStop);
            if (idx >= 0) target.stops[idx] = { ...rStop, ...lStop };
          }
        }
      }
    }
    // Deduplicate stops that were moved across days: keep only the newest copy.
    const bestStopLoc = new Map();
    mergedDays.forEach((d, dIdx) => {
      (d.stops || []).forEach((s) => {
        const prev = bestStopLoc.get(s.id);
        const ts = s.updatedAt || 0;
        if (!prev || ts > prev.ts || (ts === prev.ts && localNewer && (local.days || []).some((ld) => ld.id === d.id && (ld.stops || []).some((ls) => ls.id === s.id)))) {
          bestStopLoc.set(s.id, { dayId: d.id, ts });
        }
      });
    });
    for (const d of mergedDays) {
      d.stops = (d.stops || []).filter((s) => bestStopLoc.get(s.id)?.dayId === d.id);
    }
    let finalDays = mergedDays;
    if (localNewer && Array.isArray(local.days) && local.days.length) {
      const byId = new Map(mergedDays.map((d) => [d.id, d]));
      const ordered = [];
      const used = new Set();
      for (const lDay of local.days) {
        const hit = byId.get(lDay.id);
        if (hit && !used.has(hit.id)) { ordered.push(hit); used.add(hit.id); }
      }
      for (const d of mergedDays) {
        if (!used.has(d.id)) ordered.push(d);
      }
      finalDays = ordered;
    }
    if (!finalDays.length) {
      finalDays = [{ id: `day-${Date.now().toString(36)}-1`, label: 'Day 1', startTime: '09:30', stops: [] }];
    }
    finalDays.forEach((d, i) => { d.label = `Day ${i + 1}`; });
    const pickMeta = (lVal, rVal, fallback = '') => (localNewer ? (lVal !== undefined ? lVal : rVal) : (rVal !== undefined ? rVal : lVal)) ?? fallback;
    return {
      schemaVersion: 1,
      title: localNewer ? (local.title || remote.title) : (remote.title || local.title),
      startDate: pickMeta(local.startDate, remote.startDate, ''),
      endDate: pickMeta(local.endDate, remote.endDate, ''),
      cover: pickMeta(local.cover, remote.cover, 'preset:mountain') || 'preset:mountain',
      travelMode: pickMeta(local.travelMode, remote.travelMode, 'driving') || 'driving',
      updatedAt: Math.max(Date.now(), remote.updatedAt || 0, local.updatedAt || 0),
      days: finalDays,
      checklist: mergeListById(remote.checklist, local.checklist, deletedChecklistIds, localNewer),
      bookings: mergeListById(remote.bookings, local.bookings, deletedBookingIds, localNewer)
    };
  }

  // =========================================================================
  // 獨立行程雲端同步（/api/trips/:id + WebSocket）
  // =========================================================================
  function closeLiveSocket() {
    clearTimeout(liveRetryTimer); liveRetryTimer = null;
    clearInterval(livePingTimer); livePingTimer = null;
    liveKey = '';
    if (liveSocket) {
      const old = liveSocket;
      liveSocket = null;
      try { old.onopen = old.onmessage = old.onerror = old.onclose = null; old.close(1000, 'switch'); } catch {}
    }
  }

  function updateSyncBadge() {
    const trip = getActiveTrip();
    const dot = document.getElementById('tripsSyncDot');
    const text = document.getElementById('tripsSyncText');
    if (!dot || !text || !trip) return;
    dot.className = 'trips-sync-dot';
    if (!trip.cloud) {
      text.textContent = isTripEnded(trip)
        ? '僅存本機・已結束'
        : (isGoogleSignedIn() ? '僅存本機・點右上邀請即可共享' : '僅存本機・登入 Google 後可邀請旅伴');
      return;
    }
    if (isTripEnded(trip)) {
      text.textContent = '已結束・點開時同步';
      return;
    }
    if (syncState === 'syncing') { dot.classList.add('syncing'); text.textContent = '同步中…'; }
    else if (syncState === 'live') { dot.classList.add('live'); text.textContent = '雲端即時同步中'; }
    else if (syncState === 'error') { dot.classList.add('error'); text.textContent = '離線暫存（連線後自動同步）'; }
    else { dot.classList.add('live'); text.textContent = '已連線共享行程'; }
  }

  async function tripFetch(cloud, method, body, extraHeaders = {}) {
    if (!isGoogleSignedIn()) throw new Error('請先登入 Google 帳號以使用雲端行程同步');
    const userSession = window.ExpiryGoogleAuth?.getSessionToken?.();
    const headers = {
      Authorization: 'Bearer ' + cloud.token,
      'X-Editor-Token': cloud.editorToken,
      ...(cloud.ownerToken ? { 'X-Space-Owner': cloud.ownerToken } : {}),
      ...(userSession ? { 'X-User-Session': userSession } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders
    };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const parent = tripAbort.signal;
    const onParent = () => ctrl.abort();
    if (parent.aborted) ctrl.abort();
    else parent.addEventListener('abort', onParent, { once: true });
    let res;
    try {
      res = await fetch(`${OFFICIAL_ENDPOINT}/api/trips/${cloud.id}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
        signal: ctrl.signal
      });
    } finally {
      clearTimeout(timer);
      parent.removeEventListener('abort', onParent);
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && /登入 Google 帳號|過期|無效/.test(data?.message || '')) {
      window.ExpiryGoogleAuth?.handleSessionExpired?.(data.message);
    }
    return { ok: res.ok, status: res.status, data };
  }

  let liveRetryCount = 0;
  function connectLiveSocketIfActive() {
    const trip = getActiveTrip();
    if (!isGoogleSignedIn() || document.hidden || app.page?.() !== 'trips' || viewMode !== 'detail' || !trip?.cloud || isTripEnded(trip) || !navigator.onLine) {
      closeLiveSocket();
      return;
    }
    const cloud = trip.cloud;
    const key = `${cloud.id}:${cloud.token}:${cloud.editorToken}`;
    if (liveSocket && liveKey === key && (liveSocket.readyState === WebSocket.OPEN || liveSocket.readyState === WebSocket.CONNECTING)) return;
    closeLiveSocket();
    liveKey = key;
    try {
      const wsUrl = new URL(OFFICIAL_ENDPOINT);
      wsUrl.protocol = 'wss:';
      wsUrl.pathname = `/api/trips/${cloud.id}`;
      const protocols = ['trip-sync', `token.${cloud.token}`, `editor.${cloud.editorToken}`];
      if (cloud.ownerToken) protocols.push(`owner.${cloud.ownerToken}`);
      const ws = new WebSocket(wsUrl.href, protocols);
      liveSocket = ws;
      ws.onopen = () => {
        if (liveSocket !== ws) return;
        liveRetryCount = 0;
        syncState = 'live';
        updateSyncBadge();
        livePingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) { try { ws.send('ping'); } catch {} }
        }, 30000);
      };
      ws.onmessage = (ev) => {
        if (liveSocket !== ws || ev.data === 'pong') return;
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === 'deleted' || msg.type === 'revoked') {
          trip.cloud = null;
          persistStore();
          closeLiveSocket();
          syncState = 'local';
          renderCurrentView(false);
          app.toast(msg.type === 'deleted' ? '此共享行程已被主辦人刪除，已保留本機副本' : '此裝置已失去該行程的存取權限');
          return;
        }
        if (msg.type === 'revision' && Number.isInteger(msg.revision) && msg.revision > (trip.cloud?.revision || 0)) {
          pullTripFromCloud(trip, true);
        }
      };
      ws.onclose = (ev) => {
        if (liveSocket !== ws) return;
        closeLiveSocket();
        if (ev.code === 4003 || ev.code === 4004) return;
        if (!document.hidden && navigator.onLine && app.page?.() === 'trips' && viewMode === 'detail' && getActiveTrip()?.cloud?.id === cloud.id) {
          const delay = Math.min(60000, 5000 * Math.pow(2, Math.min(liveRetryCount++, 4)));
          liveRetryTimer = setTimeout(connectLiveSocketIfActive, delay);
        }
      };
      ws.onerror = () => { try { ws.close(); } catch {} };
    } catch {}
  }

  async function pullTripFromCloud(trip, silent = true) {
    if (!isGoogleSignedIn()) return;
    if (!trip?.cloud) { if (!silent) app.toast('尚未啟用雲端同步'); return; }
    if (syncBusy) { if (!silent) app.toast('正在同步中，請稍候'); return; }
    const epoch = resetEpoch;
    syncBusy = true;
    syncState = 'syncing';
    updateSyncBadge();
    const beforePullUpdatedAt = trip.data.updatedAt || 0;
    try {
      const res = await tripFetch(trip.cloud, 'GET');
      if (epoch !== resetEpoch) return;
      if (res.status === 401) {
        return;
      }
      if (res.status === 403 || res.status === 410) {
        trip.cloud = null;
        persistStore();
        closeLiveSocket();
        syncState = 'local';
        renderCurrentView(false);
        app.toast(res.data?.message || '已中斷此共享行程連線');
        return;
      }
      if (!res.ok || !res.data?.snapshot) {
        syncState = 'error';
        updateSyncBadge();
        if (!silent) app.toast(res.data?.message || '同步失敗，請檢查網路連線');
        return;
      }
      if (!trip.cloud) return;
      const changedDuringPull = (trip.data.updatedAt || 0) > beforePullUpdatedAt;
      if (trip.cloud.dirty || changedDuringPull) {
        trip.data = mergeTripSnapshots(res.data.snapshot, trip.data, trip.deletedStopIds, trip.deletedChecklistIds, trip.deletedBookingIds, trip.deletedDayIds);
        ensureTripCollections(trip);
        trip.cloud.revision = res.data.revision;
        trip.cloud.members = res.data.members || [];
        if (Array.isArray(res.data.accountSubs)) trip.cloud.accountSubs = res.data.accountSubs;
        trip.cloud.dirty = true;
        persistStore();
        syncBusy = false;
        const pushed = await pushTripToCloud(trip);
        if (!silent) app.toast(pushed?.ok ? '已同步最新行程' : (pushed?.message || '同步失敗，請稍後再試'));
        return;
      }
      trip.data = res.data.snapshot;
      ensureTripCollections(trip);
      trip.deletedStopIds = {};
      trip.deletedChecklistIds = {};
      trip.deletedBookingIds = {};
      trip.deletedDayIds = {};
      trip.cloud.revision = res.data.revision;
      trip.cloud.members = res.data.members || [];
      if (Array.isArray(res.data.accountSubs)) trip.cloud.accountSubs = res.data.accountSubs;
      persistStore();
      syncState = 'live';
      if (viewMode === 'list' || getActiveTrip()?.localId === trip.localId) renderCurrentView(true);
      if (!silent) app.toast('已同步最新行程');
    } catch {
      syncState = 'error';
      updateSyncBadge();
      if (!silent) app.toast('同步失敗，請檢查網路連線');
    } finally {
      syncBusy = false;
      if (syncState === 'syncing') {
        syncState = trip?.cloud ? (trip.cloud.dirty ? 'error' : 'live') : 'local';
      }
      updateSyncBadge();
    }
  }

  let deferredPushTimer = null;
  async function pushTripToCloud(trip, turnstileToken = '') {
    if (!isGoogleSignedIn()) return { ok: false, message: '請先登入 Google 帳號' };
    if (!trip?.cloud) return { ok: false, message: '尚未啟用雲端同步' };
    const epoch = resetEpoch;
    if (syncBusy) {
      if (turnstileToken) return { ok: false, message: '同步進行中，請稍候再試' };
      trip.cloud.dirty = true;
      persistStore();
      clearTimeout(deferredPushTimer);
      deferredPushTimer = setTimeout(() => {
        deferredPushTimer = null;
        if (epoch === resetEpoch && trip?.cloud?.dirty && navigator.onLine) pushTripToCloud(trip);
      }, 1200);
      return { ok: true, deferred: true };
    }
    syncBusy = true;
    syncState = 'syncing';
    updateSyncBadge();
    const pushedUpdatedAt = trip.data.updatedAt || 0;
    try {
      const profile = getEditorProfile();
      const extraHeaders = turnstileToken ? { 'X-Turnstile-Token': turnstileToken } : {};
      let res = await tripFetch(trip.cloud, 'PUT', {
        revision: trip.cloud.revision || 0,
        snapshot: trip.data,
        editorProfile: profile
      }, extraHeaders);
      if (epoch !== resetEpoch) return { ok: false, aborted: true };
      if (!trip.cloud) return { ok: false, message: '已中斷此共享行程連線' };

      if (res.status === 409 && res.data?.snapshot) {
        trip.data = mergeTripSnapshots(res.data.snapshot, trip.data, trip.deletedStopIds, trip.deletedChecklistIds, trip.deletedBookingIds, trip.deletedDayIds);
        ensureTripCollections(trip);
        trip.cloud.revision = res.data.revision;
        res = await tripFetch(trip.cloud, 'PUT', {
          revision: trip.cloud.revision,
          snapshot: trip.data,
          editorProfile: profile
        });
        if (epoch !== resetEpoch) return { ok: false, aborted: true };
        if (!trip.cloud) return { ok: false, message: '已中斷此共享行程連線' };
      }

      if (res.status === 401) {
        return { ok: false, aborted: true, message: res.data?.message || '登入狀態已過期' };
      }
      if (res.status === 403 || res.status === 410) {
        if (trip.cloud.revision > 0) {
          trip.cloud = null;
          persistStore();
          closeLiveSocket();
          syncState = 'local';
          renderCurrentView(false);
        }
        return { ok: false, message: res.data?.message || '無權限更新此行程' };
      }
      if (!res.ok) {
        if (trip.cloud) trip.cloud.dirty = true;
        persistStore();
        syncState = 'error';
        updateSyncBadge();
        return { ok: false, message: res.data?.message || '雲端同步失敗，已保留於本機' };
      }

      const editedDuringPush = (trip.data.updatedAt || 0) > pushedUpdatedAt;
      trip.cloud.revision = res.data.revision;
      trip.cloud.members = res.data.members || trip.cloud.members || [];
      if (editedDuringPush) {
        // 推送過程中本機有新修改（例如刪除或排序），絕不用舊雲端快照覆蓋本機，直接排程補推
        trip.cloud.dirty = true;
        persistStore();
        syncBusy = false;
        markTripDirtyAndScheduleSync(trip);
        return { ok: true, deferred: true };
      }
      trip.data = res.data.snapshot || trip.data;
      ensureTripCollections(trip);
      trip.deletedStopIds = {};
      trip.deletedChecklistIds = {};
      trip.deletedBookingIds = {};
      trip.deletedDayIds = {};
      trip.cloud.dirty = false;
      persistStore();
      syncState = 'live';
      updateSyncBadge();
      if (viewMode === 'list') renderListView();
      else if (getActiveTrip()?.localId === trip.localId) renderDetailHeader();
      connectLiveSocketIfActive();
      return { ok: true };
    } catch {
      if (trip.cloud) trip.cloud.dirty = true;
      persistStore();
      syncState = 'error';
      updateSyncBadge();
      return { ok: false, message: '目前離線，變更已保存在本機' };
    } finally {
      syncBusy = false;
      if (syncState === 'syncing') {
        syncState = trip?.cloud ? (trip.cloud.dirty ? 'error' : 'live') : 'local';
      }
      updateSyncBadge();
    }
  }

  const creatingCloudTripIds = new Set();

  async function ensureCloudTripForSignedInUser(trip) {
    if (!trip || trip.cloud || creatingCloudTripIds.has(trip.localId)) return false;
    const auth = window.ExpiryGoogleAuth;
    if (!auth?.isSignedIn?.() || !navigator.onLine) return false;
    const epoch = resetEpoch;
    creatingCloudTripIds.add(trip.localId);
    try {
      trip.cloud = {
        id: randomHex(16),
        token: randomHex(32),
        ownerToken: randomHex(32),
        editorToken: randomHex(32),
        revision: 0,
        members: [],
        dirty: true
      };
      const res = await pushTripToCloud(trip, '');
      if (epoch !== resetEpoch || !auth?.isSignedIn?.()) return false;
      if (!res?.ok || res.deferred) {
        trip.cloud = null;
        persistStore();
        updateSyncBadge();
        return false;
      }
      await auth.syncSpaceBinding?.('trip', {
        id: trip.cloud.id,
        token: trip.cloud.token,
        ownerToken: trip.cloud.ownerToken || '',
        editorToken: trip.cloud.editorToken || '',
        name: trip.data?.title || ''
      });
      return epoch === resetEpoch;
    } catch {
      if (epoch === resetEpoch && trip.cloud && trip.cloud.revision === 0) {
        trip.cloud = null;
        persistStore();
        updateSyncBadge();
      }
      return false;
    } finally {
      creatingCloudTripIds.delete(trip.localId);
    }
  }

  async function syncLocalTripsToCloud() {
    if (!window.ExpiryGoogleAuth?.isSignedIn?.() || !navigator.onLine) return 0;
    const epoch = resetEpoch;
    let uploaded = 0;
    for (const t of [...store.trips]) {
      if (epoch !== resetEpoch || !window.ExpiryGoogleAuth?.isSignedIn?.()) return uploaded;
      if (!t || t.cloud) continue;
      const ok = await ensureCloudTripForSignedInUser(t);
      if (ok) uploaded++;
    }
    return uploaded;
  }

  let lastMembersRefreshAt = 0;
  let membersRefreshInFlight = null;
  let lastSyncedProfileSig = '';

  async function syncEditorProfileToCloudTrips() {
    if (!isGoogleSignedIn() || !navigator.onLine) return 0;
    const epoch = resetEpoch;
    const profile = getEditorProfile();
    const cloudTrips = store.trips.filter((t) => t?.cloud?.id && t?.cloud?.token);
    if (!cloudTrips.length) return 0;
    let updated = 0;
    let changed = false;
    for (const trip of cloudTrips) {
      if (epoch !== resetEpoch || !isGoogleSignedIn()) return updated;
      try {
        const res = await tripFetch(trip.cloud, 'POST', {
          revision: 0,
          action: 'registerMember',
          editorProfile: profile
        });
        if (epoch !== resetEpoch || !isGoogleSignedIn()) return updated;
        if (res.ok && Array.isArray(res.data?.members)) {
          const prevJson = JSON.stringify(trip.cloud.members || []);
          const nextJson = JSON.stringify(res.data.members);
          if (prevJson !== nextJson) {
            trip.cloud.members = res.data.members;
            changed = true;
          }
          if (Array.isArray(res.data.accountSubs)) {
            trip.cloud.accountSubs = res.data.accountSubs;
          }
          updated++;
        }
      } catch {}
    }
    if (epoch === resetEpoch) {
      lastSyncedProfileSig = `${profile.name}|${profile.avatar ? profile.avatar.length : 0}`;
      if (changed) {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch {}
        renderCurrentView(false);
      }
    }
    return updated;
  }

  async function refreshCloudTripsMembers({ force = false } = {}) {
    if (!isGoogleSignedIn() || !navigator.onLine) return false;
    const now = Date.now();
    if (!force && now - lastMembersRefreshAt < 15000) return false;
    if (membersRefreshInFlight) return membersRefreshInFlight;
    const epoch = resetEpoch;
    const cloudTrips = store.trips.filter((t) => t?.cloud?.id && t?.cloud?.token);
    if (!cloudTrips.length) return false;
    lastMembersRefreshAt = now;
    membersRefreshInFlight = (async () => {
      try {
        const profile = getEditorProfile();
        const profileSig = `${profile.name}|${profile.avatar ? profile.avatar.length : 0}`;
        const needSelfRegister = profileSig !== lastSyncedProfileSig;
        let changed = false;
        for (const trip of cloudTrips) {
          if (epoch !== resetEpoch || !isGoogleSignedIn()) return false;
          try {
            const res = needSelfRegister
              ? await tripFetch(trip.cloud, 'POST', { revision: 0, action: 'registerMember', editorProfile: profile })
              : await tripFetch(trip.cloud, 'GET');
            if (epoch !== resetEpoch || !isGoogleSignedIn()) return false;
            if (res.ok && Array.isArray(res.data?.members)) {
              const prevJson = JSON.stringify(trip.cloud.members || []);
              const nextJson = JSON.stringify(res.data.members);
              if (prevJson !== nextJson) {
                trip.cloud.members = res.data.members;
                changed = true;
              }
              if (Array.isArray(res.data.accountSubs)) {
                trip.cloud.accountSubs = res.data.accountSubs;
              }
            }
          } catch {}
        }
        if (epoch === resetEpoch) {
          if (needSelfRegister) lastSyncedProfileSig = profileSig;
          if (changed) {
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch {}
            if (viewMode === 'list') renderListView();
            else renderDetailHeader();
          }
        }
        return changed;
      } finally {
        if (epoch === resetEpoch) membersRefreshInFlight = null;
      }
    })();
    return membersRefreshInFlight;
  }

  function markTripDirtyAndScheduleSync(trip = getActiveTrip()) {
    if (!trip) return;
    trip.data.updatedAt = Date.now();
    if (trip.cloud) trip.cloud.dirty = true;
    persistStore();
    if (!trip.cloud) {
      if (!window.ExpiryGoogleAuth?.isSignedIn?.()) return;
      const prevTimer = syncTimers.get(trip.localId);
      if (prevTimer) clearTimeout(prevTimer);
      syncTimers.set(trip.localId, setTimeout(() => {
        syncTimers.delete(trip.localId);
        ensureCloudTripForSignedInUser(trip);
      }, 450));
      return;
    }
    const prevTimer = syncTimers.get(trip.localId);
    if (prevTimer) clearTimeout(prevTimer);
    syncTimers.set(trip.localId, setTimeout(() => {
      syncTimers.delete(trip.localId);
      pushTripToCloud(trip);
    }, 450));
  }

  async function fetchCloudConfig() {
    try {
      const res = await fetch(`${OFFICIAL_ENDPOINT}/api/shared-config`, {
        redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000)
      });
      return res.ok ? await res.json() : null;
    } catch { return null; }
  }

  async function fetchMapsConfig() {
    try {
      const res = await fetch(`${OFFICIAL_ENDPOINT}/api/maps/config`, {
        redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(6000)
      });
      if (!res.ok) return;
      const cfg = await res.json();
      if (typeof cfg.googleConfigured === 'boolean') {
        mapsGoogleConfigured = cfg.googleConfigured;
        const providerEl = document.getElementById('tripsRouteProvider');
        const day = viewMode === 'detail' ? getActiveDay() : null;
        if (providerEl && day && day.stops.length < 2) {
          providerEl.textContent = mapsGoogleConfigured ? 'Google 路線就緒' : '免費地圖底圖';
          providerEl.className = mapsGoogleConfigured ? 'trips-provider-pill google' : 'trips-provider-pill';
          providerEl.style.display = '';
        }
      }
    } catch {}
  }

  async function ensureTurnstileScript() {
    if (window.turnstile) return true;
    if (turnstileLoaded) return false;
    turnstileLoaded = true;
    return new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = () => resolve(Boolean(window.turnstile));
      s.onerror = () => { turnstileLoaded = false; resolve(false); };
      document.head.appendChild(s);
    });
  }

  // =========================================================================
  // Leaflet 免費底圖（全球／日本採用 OpenFreeMap 繁中向量圖磚常駐墊底，台灣疊加國土測繪 EMAP）
  // =========================================================================
  const TRANSPARENT_TILE_URL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
  const VECTOR_CJK_FONT_STACK = "'jf-openhuninn-2.1', 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
  let cachedLocalizedVectorStyle = null;

  function supportsWebGL() {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      if (!gl) return false;
      const loseCtx = gl.getExtension && gl.getExtension('WEBGL_lose_context');
      if (loseCtx) loseCtx.loseContext();
      return true;
    } catch {
      return false;
    }
  }

  function buildLocalizedVectorStyle(rawStyle) {
    if (!rawStyle || !Array.isArray(rawStyle.layers)) return rawStyle;
    const style = JSON.parse(JSON.stringify(rawStyle));
    // 繁體中文優先，其次中文通用、簡中、當地原名（日本地區會自然顯示日文漢字）、再退回拉丁／英文
    const zhNameExpr = [
      'coalesce',
      ['get', 'name:zh-Hant'],
      ['get', 'name:zh'],
      ['get', 'name:zh-Hans'],
      ['get', 'name'],
      ['get', 'name:latin'],
      ['get', 'name:en']
    ];
    for (const layer of style.layers) {
      if (layer.id === 'background' && layer.paint) {
        layer.paint['background-color'] = '#f7f5f0';
      }
      // 隱藏 3D 立體大樓陰影（保留平面建物輪廓），讓日本與全球都市畫面與台灣國土測繪一樣清爽俐落、不遮擋路名與路線
      if (layer.type === 'fill-extrusion') {
        layer.layout = layer.layout || {};
        layer.layout.visibility = 'none';
        continue;
      }
      if (layer.type !== 'symbol' || !layer.layout || layer.layout['text-field'] === undefined) continue;
      const rawTf = JSON.stringify(layer.layout['text-field']);
      // 保留公路編號盾牌（ref）與門牌（housenumber）圖層，僅在地名／路名／POI／水域標籤套用繁中優先
      const isNameLayer = /"name(:|_|")|\{name/.test(rawTf);
      const isShieldOrHouse = /"(ref|housenumber)"|\{(ref|housenumber)/.test(rawTf) && !isNameLayer;
      if (isNameLayer && !isShieldOrHouse) {
        layer.layout['text-field'] = zhNameExpr;
        layer.paint = layer.paint || {};
        if (!layer.paint['text-halo-color']) layer.paint['text-halo-color'] = 'rgba(255,255,255,0.92)';
        if (typeof layer.paint['text-halo-width'] !== 'number' || layer.paint['text-halo-width'] < 1.15) {
          layer.paint['text-halo-width'] = 1.15;
        }
      }
    }
    return style;
  }

  function syncVectorLayerSize() {
    if (!worldVectorLayer) return;
    try {
      const glMap = worldVectorLayer.getMaplibreMap?.();
      if (glMap) glMap.resize();
    } catch {}
  }

  function mountRasterFallbackWorldBase() {
    if (!map || !window.L || worldBaseLayer) return;
    worldBaseLayer = window.L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19,
      maxNativeZoom: 18,
      zIndex: 1,
      attribution: '&copy; Esri'
    }).addTo(map);
  }

  function ensureWorldBaseLayer() {
    if (!map || !window.L || worldBaseLayer) return;
    const canVector = !worldVectorFailed && Boolean(window.maplibregl) && typeof window.L.maplibreGL === 'function' && supportsWebGL();
    if (!canVector) {
      worldVectorFailed = true;
      mountRasterFallbackWorldBase();
      return;
    }
    if (worldVectorPromise) return;
    const loadStyle = cachedLocalizedVectorStyle
      ? Promise.resolve(cachedLocalizedVectorStyle)
      : fetch(OPENFREEMAP_STYLE_URL, { signal: AbortSignal.timeout(7000) })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .then((raw) => {
          cachedLocalizedVectorStyle = buildLocalizedVectorStyle(raw);
          return cachedLocalizedVectorStyle;
        });

    worldVectorPromise = loadStyle.then((localizedStyle) => {
      if (!map || worldBaseLayer) return;
      const paneName = map.getPane('vectorBasePane') ? 'vectorBasePane' : 'tilePane';
      const glLayer = window.L.maplibreGL({
        pane: paneName,
        style: localizedStyle,
        interactive: false,
        attributionControl: false,
        localIdeographFontFamily: VECTOR_CJK_FONT_STACK,
        fadeDuration: 150
      }).addTo(map);
      worldVectorLayer = glLayer;
      worldBaseLayer = glLayer;
      const glMap = glLayer.getMaplibreMap?.();
      if (glMap) {
        glMap.once('load', () => syncVectorLayerSize());
      }
      requestAnimationFrame(() => syncVectorLayerSize());
    }).catch(() => {
      worldVectorFailed = true;
      worldVectorPromise = null;
      mountRasterFallbackWorldBase();
      // 若正在日本區域且向量圖磚無法載入，補上日本地理院淡色地図作為備援
      if (activeTileRegion === 'jp') {
        activeTileRegion = '';
        updateBaseTileLayer('jp');
      }
    });
  }

  function isInTaiwanBounds(lat, lng, pad = 0) {
    return lat >= 21.5 - pad && lat <= 26.5 + pad && lng >= 118.0 - pad && lng <= 122.5 + pad;
  }

  function isInJapanBounds(lat, lng, pad = 0) {
    // 分區涵蓋沖繩・先島諸島、九州（含五島列島）・四國・西日本、本州中北部・北海道與伊豆小笠原，避免誤判韓國與中國沿岸
    const inRyukyu = lat >= 24.0 - pad && lat <= 30.5 + pad && lng >= 122.8 - pad && lng <= 131.5 + pad;
    const inKyushuSouth = lat > 30.5 - pad && lat <= 34.8 + pad && lng >= 128.5 - pad && lng <= 141.5 + pad;
    const inWestHonshu = lat > 34.8 - pad && lat <= 36.2 + pad && lng >= 129.6 - pad && lng <= 141.5 + pad;
    const inNorthEastJapan = lat > 35.6 - pad && lat <= 45.8 + pad && lng >= 132.5 - pad && lng <= 146.2 + pad;
    const inIzuOgasawara = lat >= 24.0 - pad && lat <= 35.6 + pad && lng >= 138.8 - pad && lng <= 142.5 + pad;
    return inRyukyu || inKyushuSouth || inWestHonshu || inNorthEastJapan || inIzuOgasawara;
  }

  function detectMapRegionAtLatLng(lat, lng, zoom = 13, currentRegion = '') {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 'tw';
    // 縮放遲滯（hysteresis）：已在區域圖層時 Zoom >= 5 維持不動、Zoom <= 4 才退回全球；在全球圖層時 Zoom >= 6 才切入區域圖層
    if (Number.isFinite(zoom)) {
      if (currentRegion === 'tw' || currentRegion === 'jp') {
        if (zoom <= 4) return 'world';
      } else if (currentRegion === 'world') {
        if (zoom < 6) return 'world';
      } else if (zoom < 5) {
        return 'world';
      }
    }
    // 邊界遲滯（hysteresis）：避免在海岸或邊界附近微幅縮放／拖曳時來回跳動
    if (currentRegion === 'tw' && isInTaiwanBounds(lat, lng, 0.4)) return 'tw';
    if (currentRegion === 'jp' && isInJapanBounds(lat, lng, 0.8)) return 'jp';
    if (isInTaiwanBounds(lat, lng, 0)) return 'tw';
    if (isInJapanBounds(lat, lng, 0)) return 'jp';
    return 'world';
  }

  function updateBaseTileLayer(region = 'tw') {
    if (!map || activeMapEngine !== 'leaflet' || !window.L) return;
    ensureWorldBaseLayer();
    const needsOverlay = region === 'tw' || (region === 'jp' && worldVectorFailed);
    const hasExpectedOverlay = needsOverlay ? Boolean(baseTileLayer) : !baseTileLayer;
    if (activeTileRegion === region && hasExpectedOverlay) return;
    activeTileRegion = region;
    if (baseTileLayer) {
      map.removeLayer(baseTileLayer);
      baseTileLayer = null;
    }
    const titleEl = document.getElementById('tripsMapRegionLabel');
    if (titleEl) titleEl.hidden = false;
    if (region === 'world') {
      if (titleEl) titleEl.textContent = '全球地圖';
    } else if (region === 'jp') {
      // 直接使用底層 OpenFreeMap 免費向量底圖（繁中／漢字、清爽街道、免 API Key）；僅在裝置不支援 WebGL 時降級為地理院淡色地図
      if (worldVectorFailed) {
        baseTileLayer = window.L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
          bounds: [[24.0, 122.8], [45.8, 146.2]],
          minNativeZoom: 5,
          maxZoom: 19,
          maxNativeZoom: 18,
          zIndex: 2,
          errorTileUrl: TRANSPARENT_TILE_URL,
          attribution: '&copy; 地理院タイル（国土地理院）'
        }).addTo(map);
      }
      if (titleEl) titleEl.textContent = '日本地圖';
    } else {
      baseTileLayer = window.L.tileLayer('https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}', {
        bounds: [[21.5, 118.0], [26.5, 122.5]],
        maxZoom: 19,
        maxNativeZoom: 18,
        zIndex: 2,
        errorTileUrl: TRANSPARENT_TILE_URL,
        attribution: '&copy; 國土測繪中心'
      }).addTo(map);
      if (titleEl) titleEl.textContent = '台灣地圖';
    }
  }

  function syncMapRegionFromViewport(immediate = false) {
    if (!map) return;
    const center = map.getCenter();
    const zoom = map.getZoom();
    const nextRegion = detectMapRegionAtLatLng(center.lat, center.lng, zoom, immediate ? '' : activeTileRegion);
    updateBaseTileLayer(nextRegion);
  }

  function scheduleSyncMapRegionFromViewport() {
    if (mapRegionMoveTimer) clearTimeout(mapRegionMoveTimer);
    mapRegionMoveTimer = setTimeout(() => {
      mapRegionMoveTimer = null;
      syncMapRegionFromViewport(false);
    }, 150);
  }

  function syncAutoMapRegion(trip = getActiveTrip(), day = getActiveDay()) {
    const rawStops = (day?.stops?.length ? day.stops : (trip?.data?.days || []).flatMap((d) => d.stops || []));
    const stops = rawStops.filter(hasStopCoords);
    if (!stops.length) {
      if (map) {
        syncMapRegionFromViewport(true);
      } else {
        updateBaseTileLayer('tw');
      }
      return;
    }
    const regions = new Set(stops.map((s) => detectMapRegionAtLatLng(Number(s.lat), Number(s.lng))));
    if (regions.size === 1) {
      updateBaseTileLayer([...regions][0]);
    } else {
      updateBaseTileLayer('world');
    }
  }

  function loadGoogleMapsJsSdk(apiKey) {
    if (window.google?.maps?.Map) return Promise.resolve(true);
    if (googleMapsScriptPromise) return googleMapsScriptPromise;
    googleMapsScriptPromise = new Promise((resolve) => {
      const cbName = '__expiryGmapsReady_' + Date.now().toString(36);
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { delete window[cbName]; } catch {}
        if (!ok) googleMapsScriptPromise = null;
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), 9000);
      window[cbName] = () => done(Boolean(window.google?.maps?.Map));
      const s = document.createElement('script');
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&language=zh-TW&region=TW&v=weekly&loading=async&callback=${cbName}`;
      s.async = true;
      s.defer = true;
      s.onerror = () => done(false);
      document.head.appendChild(s);
    });
    return googleMapsScriptPromise;
  }

  function createGoogleMapEngine(container) {
    const gm = window.google.maps;
    container.innerHTML = '';
    const gmap = new gm.Map(container, {
      center: { lat: 25.0441, lng: 121.5294 },
      zoom: 13,
      disableDefaultUI: true,
      clickableIcons: false,
      keyboardShortcuts: false,
      gestureHandling: 'greedy',
      backgroundColor: '#e8f0f7'
    });
    const infoWindow = new gm.InfoWindow();
    let pendingMaxZoomListener = null;

    // 隱藏的 OverlayView 專門用來換算經緯度 → 容器像素座標（供點擊路線容錯偵測使用）
    class ProjHelper extends gm.OverlayView {
      onAdd() {}
      draw() {}
      onRemove() {}
    }
    const projHelper = new ProjHelper();
    projHelper.setMap(gmap);

    class HtmlPinOverlay extends gm.OverlayView {
      constructor(latlng, opts = {}) {
        super();
        this._pos = new gm.LatLng(Number(latlng[0]), Number(latlng[1]));
        this._icon = opts.icon || {};
        this._zIndex = Number(opts.zIndexOffset) || 0;
        this._interactive = opts.interactive !== false;
        this._el = null;
        this._popupHtml = '';
        this._handlers = {};
      }
      onAdd() {
        const div = document.createElement('div');
        div.style.position = 'absolute';
        div.style.cursor = this._interactive ? 'pointer' : 'default';
        div.style.pointerEvents = this._interactive ? 'auto' : 'none';
        div.style.zIndex = String(1000 + this._zIndex);
        div.innerHTML = this._icon.html || '';
        if (this._interactive) {
          if (typeof gm.OverlayView?.preventMapHitsFrom === 'function') {
            gm.OverlayView.preventMapHitsFrom(div);
          }
          div.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (this._popupHtml) {
              const iconH = Array.isArray(this._icon.iconSize) ? Number(this._icon.iconSize[1]) : 28;
              const anchorY = Array.isArray(this._icon.iconAnchor) ? Number(this._icon.iconAnchor[1]) : Math.round(iconH / 2);
              if (gm.Size) {
                infoWindow.setOptions({ pixelOffset: new gm.Size(0, -Math.max(10, anchorY + 4)) });
              }
              infoWindow.setContent(`<div class="trips-gmap-popup">${this._popupHtml}</div>`);
              infoWindow.setPosition(this._pos);
              infoWindow.open({ map: gmap });
            }
            for (const fn of this._handlers.click || []) fn(ev);
          });
        }
        this._el = div;
        const panes = this.getPanes();
        const pane = this._interactive ? panes?.overlayMouseTarget : panes?.overlayLayer;
        pane?.appendChild(div);
      }
      draw() {
        if (!this._el) return;
        const proj = this.getProjection();
        if (!proj) return;
        const pt = proj.fromLatLngToDivPixel(this._pos);
        if (!pt) return;
        const anchor = Array.isArray(this._icon.iconAnchor) ? this._icon.iconAnchor : [14, 14];
        this._el.style.left = `${Math.round(pt.x - anchor[0])}px`;
        this._el.style.top = `${Math.round(pt.y - anchor[1])}px`;
      }
      onRemove() {
        if (this._el?.parentNode) this._el.parentNode.removeChild(this._el);
        this._el = null;
      }
      addTo() { this.setMap(gmap); return this; }
      remove() { this.setMap(null); return this; }
      getElement() { return this._el; }
      setZIndexOffset(z) {
        this._zIndex = Number(z) || 0;
        if (this._el) this._el.style.zIndex = String(1000 + this._zIndex);
        return this;
      }
      bindPopup(html) { this._popupHtml = String(html || ''); return this; }
      on(evName, fn) {
        if (!this._handlers[evName]) this._handlers[evName] = [];
        this._handlers[evName].push(fn);
        return this;
      }
    }

    class PixelHaloOverlay extends gm.OverlayView {
      constructor(latlng, opts = {}) {
        super();
        this._pos = new gm.LatLng(Number(latlng[0]), Number(latlng[1]));
        this._opts = opts;
        this._el = null;
      }
      onAdd() {
        const r = Number(this._opts.radius) || 17;
        const div = document.createElement('div');
        div.style.position = 'absolute';
        div.style.width = `${r * 2}px`;
        div.style.height = `${r * 2}px`;
        div.style.borderRadius = '50%';
        div.style.boxSizing = 'border-box';
        div.style.border = `${Number(this._opts.weight) || 2}px solid ${this._opts.color || '#c2590e'}`;
        div.style.background = this._opts.fillColor || '#c2590e';
        div.style.opacity = String(Number.isFinite(this._opts.fillOpacity) ? Math.min(1, this._opts.fillOpacity + 0.15) : 0.3);
        div.style.pointerEvents = 'none';
        this._el = div;
        this.getPanes()?.overlayLayer?.appendChild(div);
      }
      draw() {
        if (!this._el) return;
        const proj = this.getProjection();
        if (!proj) return;
        const pt = proj.fromLatLngToDivPixel(this._pos);
        if (!pt) return;
        const r = Number(this._opts.radius) || 17;
        this._el.style.left = `${Math.round(pt.x - r)}px`;
        this._el.style.top = `${Math.round(pt.y - r)}px`;
      }
      onRemove() {
        if (this._el?.parentNode) this._el.parentNode.removeChild(this._el);
        this._el = null;
      }
      addTo() { this.setMap(gmap); return this; }
      remove() { this.setMap(null); return this; }
    }

    const toLatLngArray = (pts) => (pts || []).map((p) => (
      Array.isArray(p) ? { lat: Number(p[0]), lng: Number(p[1]) } : { lat: Number(p.lat), lng: Number(p.lng) }
    )).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

    const lib = {
      divIcon: (opts = {}) => opts,
      marker: (latlng, opts = {}) => new HtmlPinOverlay(latlng, opts),
      circleMarker: (latlng, opts = {}) => new PixelHaloOverlay(latlng, opts),
      circle: (latlng, opts = {}) => {
        const c = new gm.Circle({
          center: { lat: Number(latlng[0]), lng: Number(latlng[1]) },
          radius: Number(opts.radius) || 20,
          strokeColor: opts.color || '#355c50',
          strokeOpacity: opts.opacity ?? 0.35,
          strokeWeight: opts.weight ?? 1,
          fillColor: opts.fillColor || '#355c50',
          fillOpacity: opts.fillOpacity ?? 0.14,
          clickable: false
        });
        return {
          addTo() { c.setMap(gmap); return this; },
          remove() { c.setMap(null); return this; }
        };
      },
      polyline: (pts, opts = {}) => {
        const path = toLatLngArray(pts);
        const weight = Number(opts.weight) || 4;
        const color = opts.color || '#355c50';
        const opacity = opts.opacity ?? 0.92;
        const hasDash = Boolean(opts.dashArray);
        const plOpts = {
          path,
          geodesic: false,
          clickable: false,
          strokeColor: color,
          strokeWeight: weight,
          strokeOpacity: hasDash ? 0 : opacity
        };
        if (hasDash) {
          const parts = String(opts.dashArray).trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
          const dashLen = parts[0] || 4;
          const gapLen = parts[1] || 7;
          const isDot = dashLen <= 2;
          plOpts.icons = [{
            icon: isDot
              ? { path: gm.SymbolPath.CIRCLE, fillColor: color, fillOpacity: opacity, strokeOpacity: 0, scale: Math.max(2, weight * 0.48) }
              : { path: 'M 0,-1 0,1', strokeColor: color, strokeOpacity: opacity, strokeWeight: weight, scale: Math.max(2, dashLen * 0.45) },
            offset: '0',
            repeat: `${Math.max(8, Math.round(dashLen + gapLen + 2))}px`
          }];
        }
        const pl = new gm.Polyline(plOpts);
        return {
          addTo() { pl.setMap(gmap); return this; },
          remove() { pl.setMap(null); return this; }
        };
      },
      latLngBounds: (pts) => {
        const b = new gm.LatLngBounds();
        for (const p of toLatLngArray(pts)) b.extend(p);
        return { _gmBounds: b };
      }
    };

    const adapter = {
      _gmap: gmap,
      getContainer: () => container,
      getCenter: () => {
        const c = gmap.getCenter();
        return c ? { lat: c.lat(), lng: c.lng() } : { lat: 25.0441, lng: 121.5294 };
      },
      getZoom: () => {
        const z = gmap.getZoom();
        return Number.isFinite(z) ? z : 13;
      },
      getBounds: () => {
        const b = gmap.getBounds();
        return b ? { _gmBounds: b } : null;
      },
      getBoundsZoom: (boundsObj) => {
        const b = boundsObj?._gmBounds || boundsObj;
        if (!b || typeof b.getNorthEast !== 'function') return adapter.getZoom();
        const ne = b.getNorthEast();
        const sw = b.getSouthWest();
        const w = Math.max(1, container.clientWidth || 360);
        const h = Math.max(1, container.clientHeight || 207);
        const latRad = (lat) => {
          const sin = Math.sin((lat * Math.PI) / 180);
          return Math.log((1 + sin) / (1 - sin)) / 2;
        };
        const latFrac = Math.abs(latRad(ne.lat()) - latRad(sw.lat())) / Math.PI;
        let lngDiff = ne.lng() - sw.lng();
        if (lngDiff < 0) lngDiff += 360;
        const lngFrac = lngDiff / 360;
        const latZoom = latFrac > 0 ? Math.floor(Math.log2(h / 256 / latFrac)) : 18;
        const lngZoom = lngFrac > 0 ? Math.floor(Math.log2(w / 256 / lngFrac)) : 18;
        return Math.max(2, Math.min(18, Math.min(latZoom, lngZoom)));
      },
      setView: (latlng, zoom) => {
        const lat = Array.isArray(latlng) ? Number(latlng[0]) : Number(latlng?.lat);
        const lng = Array.isArray(latlng) ? Number(latlng[1]) : Number(latlng?.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) gmap.setCenter({ lat, lng });
        if (Number.isFinite(zoom)) gmap.setZoom(zoom);
        return adapter;
      },
      flyTo: (latlng, zoom) => {
        const lat = Array.isArray(latlng) ? Number(latlng[0]) : Number(latlng?.lat);
        const lng = Array.isArray(latlng) ? Number(latlng[1]) : Number(latlng?.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) gmap.panTo({ lat, lng });
        if (Number.isFinite(zoom)) gmap.setZoom(zoom);
        return adapter;
      },
      fitBounds: (ptsOrBounds, opts = {}) => {
        let b = ptsOrBounds?._gmBounds;
        if (!b) {
          b = new gm.LatLngBounds();
          for (const p of toLatLngArray(ptsOrBounds)) b.extend(p);
        }
        if (b.isEmpty()) return adapter;
        const pad = Array.isArray(opts.padding)
          ? { top: opts.padding[0], bottom: opts.padding[0], left: opts.padding[1], right: opts.padding[1] }
          : (Number.isFinite(opts.padding) ? opts.padding : 28);
        if (pendingMaxZoomListener) {
          gm.event.removeListener(pendingMaxZoomListener);
          pendingMaxZoomListener = null;
        }
        gmap.fitBounds(b, pad);
        if (Number.isFinite(opts.maxZoom)) {
          pendingMaxZoomListener = gm.event.addListenerOnce(gmap, 'bounds_changed', () => {
            pendingMaxZoomListener = null;
            if (gmap.getZoom() > opts.maxZoom) gmap.setZoom(opts.maxZoom);
          });
        }
        return adapter;
      },
      invalidateSize: () => {
        gm.event.trigger(gmap, 'resize');
        return adapter;
      },
      closePopup: () => { infoWindow.close(); return adapter; },
      removeLayer: (layer) => {
        if (!layer) return adapter;
        try {
          if (typeof layer.remove === 'function') layer.remove();
          else if (typeof layer.setMap === 'function') layer.setMap(null);
        } catch {}
        return adapter;
      },
      latLngToContainerPoint: (latlng) => {
        const lat = Array.isArray(latlng) ? Number(latlng[0]) : Number(latlng?.lat);
        const lng = Array.isArray(latlng) ? Number(latlng[1]) : Number(latlng?.lng);
        const proj = projHelper.getProjection();
        if (!proj) return { x: -9999, y: -9999 };
        const pt = proj.fromLatLngToContainerPixel(new gm.LatLng(lat, lng));
        return pt ? { x: pt.x, y: pt.y } : { x: -9999, y: -9999 };
      },
      setCursor: (cursor) => {
        container.style.cursor = cursor || '';
        try { gmap.setOptions({ draggableCursor: cursor || null }); } catch {}
        return adapter;
      },
      on: (eventNames, fn) => {
        const names = String(eventNames || '').trim().split(/\s+/).filter(Boolean);
        let boundIdle = false;
        for (const name of names) {
          if (name === 'dragstart') gmap.addListener('dragstart', fn);
          else if (name === 'dragend') gmap.addListener('dragend', fn);
          else if (name === 'zoomstart') gmap.addListener('zoom_changed', fn);
          else if (name === 'zoomend' || name === 'moveend') {
            if (!boundIdle) {
              boundIdle = true;
              gmap.addListener('idle', fn);
            }
          }
          else if (name === 'click') {
            gmap.addListener('click', (ev) => {
              if (!ev?.latLng) return;
              const lat = ev.latLng.lat();
              const lng = ev.latLng.lng();
              const containerPoint = adapter.latLngToContainerPoint([lat, lng]);
              fn({ latlng: { lat, lng }, containerPoint });
            });
          }
        }
        return adapter;
      }
    };

    return { adapter, lib };
  }

  function bindCommonMapInteractions() {
    if (!map) return;
    // 拖曳或縮放地圖時自動淡出右下角浮動鈕與上方工具列讓出視野，停手後柔和恢復
    const fabStack = document.querySelector('#tripsMapCard .trips-map-fab-stack');
    const toolbar = document.querySelector('#tripsMapCard .trips-map-toolbar');
    let fabFadeTimer = null;
    const hideMapFabsDuringMove = () => {
      if (fabFadeTimer) { clearTimeout(fabFadeTimer); fabFadeTimer = null; }
      fabStack?.classList.add('is-map-interacting');
      toolbar?.classList.add('is-map-interacting');
    };
    const restoreMapFabsAfterMove = () => {
      if (fabFadeTimer) clearTimeout(fabFadeTimer);
      fabFadeTimer = setTimeout(() => {
        fabFadeTimer = null;
        fabStack?.classList.remove('is-map-interacting');
        toolbar?.classList.remove('is-map-interacting');
      }, 280);
    };
    map.on('dragstart zoomstart', hideMapFabsDuringMove);
    map.on('dragend zoomend moveend', restoreMapFabsAfterMove);

    map.on('click', async (e) => {
      if (!pickOnMapMode) {
        // 點擊地圖上路線容錯偵測（手機觸控容忍半徑 24px）
        const hitLeg = findNearestRouteLegAtPoint(e.containerPoint, 24);
        if (hitLeg >= 0) {
          selectLegFromMap(hitLeg);
        }
        return;
      }
      const targetTripId = getActiveTrip()?.localId || '';
      const targetDayId = getActiveDay()?.id || '';
      const { lat, lng } = e.latlng;
      setPickMode(false);
      app.toast('正在取得地點資訊…');
      let name = `自訂地點 (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
      let addr = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      try {
        const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=zh-TW`, {
          signal: AbortSignal.timeout(6000)
        });
        if (res.ok) {
          const d = await res.json();
          name = d.name || d.address?.amenity || d.address?.tourism || d.address?.shop || d.address?.road || name;
          if (d.display_name) addr = d.display_name.slice(0, 200);
        }
      } catch {}
      if (getActiveTrip()?.localId !== targetTripId || getActiveDay()?.id !== targetDayId) return;
      addStopToCurrentDay({ name, addr, lat: +lat.toFixed(6), lng: +lng.toFixed(6), stayMin: 60, note: '' });
    });
  }

  function renderCurrentTripLayersOnMap(fit = true) {
    if (!map || viewMode !== 'detail') return;
    if (allDaysOverview) {
      renderAllDaysOverview(fit);
    } else {
      const trip = getActiveTrip();
      const day = getActiveDay();
      if (trip && day) {
        const stops = day.stops.filter(hasStopCoords);
        if (currentRouteLegs.length && stops.length >= 2) {
          drawRouteLegsOnMap(currentRouteLegs, stops, getDayTravelMode(trip, day));
        }
      }
      renderMarkers(fit);
    }
    renderEventMarkersOnMap();
    if (Array.isArray(lastUserLatLng) && lastUserLatLng.length === 2) {
      renderUserLocationOnMap(lastUserLatLng[0], lastUserLatLng[1]);
    }
  }

  function initLeafletMap(container) {
    if (!window.L || !container) return false;
    container.innerHTML = '';
    activeMapEngine = 'leaflet';
    activeMapLib = window.L;
    worldBaseLayer = null;
    worldVectorLayer = null;
    baseTileLayer = null;
    activeTileRegion = '';
    map = window.L.map(container, { zoomControl: false, attributionControl: false }).setView([25.0441, 121.5294], 13);
    // 建立專屬向量底圖層（zIndex: 190），常駐於 tilePane（200，台灣國土測繪 EMAP）下方且不攔截指標事件
    const vectorPane = map.createPane('vectorBasePane');
    if (vectorPane) {
      vectorPane.style.zIndex = '190';
      vectorPane.style.pointerEvents = 'none';
    }
    updateBaseTileLayer();
    map.on('moveend', scheduleSyncMapRegionFromViewport);
    map.on('resize', syncVectorLayerSize);
    bindCommonMapInteractions();
    renderCurrentTripLayersOnMap(true);
    return true;
  }

  function fallbackToLeafletFromGoogle(reasonToast = '') {
    googleMapsBootFailed = true;
    if (activeMapEngine === 'leaflet' && map) return;
    const container = document.getElementById('tripsMapCanvas');
    if (!container) return;
    mapMarkers = [];
    routeLayers = [];
    routeHitSegments = [];
    eventMapMarkers = [];
    eventPreviewLayers = [];
    userLocationLayers = [];
    map = null;
    initLeafletMap(container);
    if (reasonToast) app.toast(reasonToast);
  }

  function ensureMapReady() {
    if (map) return true;
    const container = document.getElementById('tripsMapCanvas');
    if (!container) return false;
    if (googleMapsBootFailed || !navigator.onLine) {
      return initLeafletMap(container);
    }
    if (mapInitPromise) return false;

    mapInitPromise = (async () => {
      try {
        const res = await fetch(`${OFFICIAL_ENDPOINT}/api/maps/js-session`, {
          method: 'POST',
          signal: AbortSignal.timeout(4500)
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.available && data?.apiKey) {
          const loaded = await loadGoogleMapsJsSdk(data.apiKey);
          if (loaded && window.google?.maps?.Map) {
            window.gm_authFailure = () => {
              fallbackToLeafletFromGoogle('Google 地圖金鑰驗證失敗，已自動切換免費地圖');
            };
            const { adapter, lib } = createGoogleMapEngine(container);
            activeMapEngine = 'google';
            activeMapLib = lib;
            map = adapter;
            const titleEl = document.getElementById('tripsMapRegionLabel');
            if (titleEl) {
              titleEl.textContent = '地圖';
              titleEl.hidden = false;
            }
            bindCommonMapInteractions();
            renderCurrentTripLayersOnMap(true);
            return true;
          }
        } else if (data?.reason === 'quota_exceeded' && !googleMapsQuotaToasted) {
          googleMapsQuotaToasted = true;
          app.toast('本月 Google 地圖免費額度已用完，已自動切換免費地圖');
        }
      } catch {}
      return initLeafletMap(container);
    })().finally(() => {
      mapInitPromise = null;
    });
    return false;
  }

  function clearUserLocationLayers() {
    if (!map) return;
    for (const layer of userLocationLayers) { try { map.removeLayer(layer); } catch {} }
    userLocationLayers = [];
  }

  function renderUserLocationOnMap(lat, lng, accuracy = 0) {
    if (!map || !activeMapLib) return;
    clearUserLocationLayers();
    lastUserLatLng = [lat, lng];
    if (Number.isFinite(accuracy) && accuracy > 8 && accuracy < 1500) {
      userLocationLayers.push(activeMapLib.circle([lat, lng], {
        radius: accuracy,
        color: '#355c50',
        weight: 1,
        opacity: 0.35,
        fillColor: '#355c50',
        fillOpacity: 0.14,
        interactive: false
      }).addTo(map));
    }
    const icon = activeMapLib.divIcon({
      className: '',
      html: '<div class="trips-user-loc-dot"><span class="trips-user-loc-pulse"></span></div>',
      iconSize: [18, 18],
      iconAnchor: [9, 9]
    });
    userLocationLayers.push(activeMapLib.marker([lat, lng], {
      icon,
      interactive: false,
      keyboard: false,
      zIndexOffset: 600
    }).addTo(map));
  }

  function fitAllStopsOnMap() {
    if (!map || !activeMapLib) return;
    const trip = getActiveTrip();
    if (allDaysOverview && trip) {
      const allPts = [];
      for (const d of trip.data?.days || []) {
        for (const s of d.stops || []) {
          if (hasStopCoords(s)) allPts.push([Number(s.lat), Number(s.lng)]);
        }
      }
      if (!allPts.length) {
        app.toast('目前尚未安排景點');
        return;
      }
      if (allPts.length === 1) {
        map.flyTo(allPts[0], 15, { duration: 0.4 });
      } else {
        const pad = mapExpanded ? 44 : 28;
        try { map.fitBounds(activeMapLib.latLngBounds(allPts), { padding: [pad, pad], maxZoom: 16, animate: !prefersReducedMotion() }); } catch {}
      }
      return;
    }
    const day = getActiveDay();
    if (!day || !day.stops.length) {
      app.toast('目前尚未安排景點');
      return;
    }
    if (activeLegIdx >= 0 || activeStepRef) {
      activeLegIdx = -1;
      activeStepRef = null;
      const mode = getDayTravelMode(trip, day);
      drawRouteLegsOnMap(currentRouteLegs, day.stops.filter(hasStopCoords), mode);
      renderTimeline();
    }
    const pts = [];
    for (const s of day.stops) {
      if (!hasStopCoords(s)) continue;
      pts.push([Number(s.lat), Number(s.lng)]);
    }
    if (!pts.length) return;
    if (pts.length === 1) {
      map.flyTo(pts[0], 15, { duration: 0.4 });
    } else {
      try { map.fitBounds(activeMapLib.latLngBounds(pts), { padding: [32, 32], maxZoom: 16 }); } catch {}
    }
  }

  function locateUserOnMap() {
    if (!map || !activeMapLib) return;
    const btn = document.getElementById('tripsLocateBtn');
    if (!navigator.geolocation) {
      app.toast('此裝置不支援定位功能');
      return;
    }
    btn?.classList.add('is-locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        btn?.classList.remove('is-locating');
        const { latitude, longitude, accuracy } = pos.coords || {};
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
        renderUserLocationOnMap(latitude, longitude, accuracy);
        map.flyTo([latitude, longitude], Math.max(map.getZoom() || 15, 15), { duration: 0.45 });
      },
      (err) => {
        btn?.classList.remove('is-locating');
        if (err?.code === 1) app.toast('未開啟定位權限，請至系統設定允許定位');
        else if (err?.code === 3) app.toast('定位逾時，請稍後再試');
        else app.toast('目前無法取得您的位置');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  }

  function selectLegFromMap(legIndex) {
    if (pickOnMapMode) return;
    const trip = getActiveTrip();
    const day = getActiveDay();
    if (!day || legIndex < 0 || legIndex >= currentRouteLegs.length) return;
    const mode = getDayTravelMode(trip, day);
    const routedStops = day.stops.filter(hasStopCoords);
    activeStepRef = null;
    activeLegIdx = activeLegIdx === legIndex ? -1 : legIndex;
    drawRouteLegsOnMap(currentRouteLegs, routedStops, mode);
    const wrap = document.getElementById('tripsTimeline');
    if (wrap) {
      wrap.querySelectorAll('.trips-leg-row[data-leg-idx]').forEach((r) => {
        const idx = Number(r.dataset.legIdx);
        r.classList.toggle('is-leg-focused', activeLegIdx === idx);
        r.classList.toggle('is-leg-dimmed', activeLegIdx >= 0 && activeLegIdx !== idx);
      });
      wrap.querySelectorAll('.trips-transit-chip, .trips-walk-chip').forEach((chip) => {
        chip.classList.remove('is-step-focused', 'is-step-dimmed');
      });
    }
    if (activeLegIdx >= 0 && map && activeMapLib) {
      const leg = currentRouteLegs[activeLegIdx];
      const pts = [];
      if (mode === 'transit' && Array.isArray(leg?.steps)) {
        for (const st of leg.steps) {
          const sp = (Array.isArray(st.roadCoords) && st.roadCoords.length >= 2)
            ? st.roadCoords
            : (st.encodedPolyline ? decodePolyline(st.encodedPolyline) : []);
          pts.push(...sp);
        }
      } else if (Array.isArray(leg?.coords) && leg.coords.length >= 2) {
        pts.push(...leg.coords);
      }
      if (pts.length < 2 && routedStops[activeLegIdx] && routedStops[activeLegIdx + 1]) {
        pts.push([routedStops[activeLegIdx].lat, routedStops[activeLegIdx].lng], [routedStops[activeLegIdx + 1].lat, routedStops[activeLegIdx + 1].lng]);
      }
      if (pts.length >= 2) {
        try { map.fitBounds(activeMapLib.latLngBounds(pts), { padding: [36, 36], maxZoom: 16 }); } catch {}
      }
      if (!mapExpanded && wrap) {
        const legRow = wrap.querySelector(`.trips-leg-row[data-leg-idx="${activeLegIdx}"]`);
        legRow?.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
      }
    }
  }

  function pointToSegmentDistSq(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    if (dx === 0 && dy === 0) return (px - x1) ** 2 + (py - y1) ** 2;
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
    const projX = x1 + t * dx;
    const projY = y1 + t * dy;
    return (px - projX) ** 2 + (py - projY) ** 2;
  }

  function findNearestRouteLegAtPoint(containerPt, maxDistPx = 24) {
    if (!map || !containerPt || !routeHitSegments.length) return -1;
    const maxSq = maxDistPx * maxDistPx;
    const perLegMinSq = new Map();
    for (const seg of routeHitSegments) {
      const pts = seg.pts;
      if (!Array.isArray(pts) || pts.length < 2) continue;
      let prev = map.latLngToContainerPoint(pts[0]);
      let legBest = perLegMinSq.has(seg.legIndex) ? perLegMinSq.get(seg.legIndex) : maxSq;
      for (let k = 1; k < pts.length; k++) {
        const cur = map.latLngToContainerPoint(pts[k]);
        const dSq = pointToSegmentDistSq(containerPt.x, containerPt.y, prev.x, prev.y, cur.x, cur.y);
        if (dSq < legBest) legBest = dSq;
        prev = cur;
      }
      if (legBest < maxSq) perLegMinSq.set(seg.legIndex, legBest);
    }
    if (!perLegMinSq.size) return -1;

    let otherBestLeg = -1;
    let otherBestSq = maxSq;
    for (const [legIdx, dSq] of perLegMinSq.entries()) {
      if (legIdx === activeLegIdx) continue;
      if (dSq < otherBestSq) {
        otherBestSq = dSq;
        otherBestLeg = legIdx;
      }
    }
    const activeSq = perLegMinSq.has(activeLegIdx) ? perLegMinSq.get(activeLegIdx) : Infinity;
    // 若已選中某條路線，點擊另一條路線（包含共線或交會點 16px 內）時優先切換過去，而非取消選取回全景
    if (otherBestLeg >= 0 && (otherBestSq <= activeSq || otherBestSq <= 16 * 16)) {
      return otherBestLeg;
    }
    return perLegMinSq.has(activeLegIdx) ? activeLegIdx : otherBestLeg;
  }

  function clearRouteLayers() {
    if (!map) return;
    for (const layer of routeLayers) { try { map.removeLayer(layer); } catch {} }
    routeLayers = [];
    routeHitSegments = [];
  }

  function isSparseRoadTransitStep(step, pts) {
    if (!step || step.travelMode !== 'TRANSIT') return false;
    const vt = String(step.vehicleType || '').toUpperCase();
    const isRoadTransit = !vt || vt === 'BUS' || vt === 'INTERCITY_BUS' || vt === 'TROLLEYBUS' || vt === 'SHARE_TAXI' || vt === 'TRANSIT';
    if (!isRoadTransit) return false;
    if (!Array.isArray(pts) || pts.length < 2) return false;
    const start = { lat: pts[0][0], lng: pts[0][1] };
    const end = { lat: pts[pts.length - 1][0], lng: pts[pts.length - 1][1] };
    const dKm = haversineKm(start, end);
    if (dKm < 0.4) return false;
    return pts.length <= 3 || (dKm / Math.max(1, pts.length - 1)) > 0.5;
  }

  async function enrichSparseTransitSteps(legs, stops, mode, seq) {
    if (mode !== 'transit' || !navigator.onLine || !Array.isArray(legs)) return;
    let updated = false;
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      if (!leg || !Array.isArray(leg.steps)) continue;
      for (const step of leg.steps) {
        if (Array.isArray(step.roadCoords) && step.roadCoords.length >= 2) continue;
        const pts = step.encodedPolyline ? decodePolyline(step.encodedPolyline) : [];
        if (!isSparseRoadTransitStep(step, pts)) continue;
        const p0 = pts[0];
        const p1 = pts[pts.length - 1];
        const key = `${p0[0].toFixed(4)},${p0[1].toFixed(4)}->${p1[0].toFixed(4)},${p1[1].toFixed(4)}`;
        if (busStepRoadCache.has(key)) {
          step.roadCoords = busStepRoadCache.get(key);
          updated = true;
          continue;
        }
        try {
          const url = `https://router.project-osrm.org/route/v1/driving/${p0[1]},${p0[0]};${p1[1]},${p1[0]}?overview=full&geometries=geojson&steps=false`;
          const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
          if (seq !== routeReqSeq) return;
          if (!res.ok) continue;
          const d = await res.json();
          const coords = d?.routes?.[0]?.geometry?.coordinates;
          if (d?.code === 'Ok' && Array.isArray(coords) && coords.length >= 2) {
            const roadPts = coords.map(([lng, lat]) => [lat, lng]);
            busStepRoadCache.set(key, roadPts);
            step.roadCoords = roadPts;
            updated = true;
          }
        } catch {}
      }
    }
    if (updated && seq === routeReqSeq) {
      drawRouteLegsOnMap(legs, stops, mode);
    }
  }

  function pickTransitStepColor(step, fallback = '#2b6cb0') {
    if (!step) return fallback;
    const vt = String(step.vehicleType || '').toUpperCase();
    const zh = localizeTransitLineName(step.lineName || '');
    if (vt === 'BUS' || vt === 'INTERCITY_BUS' || vt === 'TROLLEYBUS' || vt === 'SHUTTLE') return '#2f855a';
    if (vt === 'HIGH_SPEED_TRAIN' || /高鐵|THSR|HSR/i.test(zh)) return '#c25e28';
    if (
      vt === 'HEAVY_RAIL' || vt === 'COMMUTER_TRAIN' || vt === 'RAIL' ||
      /台鐵|TRA|Taiwan Railways|自強|區間|莒光|普悠瑪|太魯閣|復興|西部幹線|東部幹線|山線|海線|宜蘭線|北迴線|台東線|南迴線|平溪|深澳|內灣|六家|集集|沙崙/i.test(zh)
    ) {
      return '#b87635';
    }
    if (isValidHexColor(step.color)) return step.color.trim();
    if (vt === 'TRAM' || vt === 'LIGHT_RAIL') return '#2a857a';
    return fallback;
  }

  function getTransitVehicleSvg(step) {
    const vt = String(step?.vehicleType || '').toUpperCase();
    const zh = localizeTransitLineName(step?.lineName || '');
    // 高鐵（流線車頭）
    if (vt === 'HIGH_SPEED_TRAIN' || /高鐵|THSR|HSR/i.test(zh)) {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 17h14"/><path d="M6 14h10.5c2 0 3.5-1.4 3.5-3.2 0-1.1-.6-2.1-1.6-2.7L14.5 6H7a3 3 0 0 0-3 3v3a2 2 0 0 0 2 2z"/><path d="M9 10h6"/></svg>';
    }
    // 台鐵／火車（正面車頭 + 雙軌）
    if (
      vt === 'HEAVY_RAIL' || vt === 'COMMUTER_TRAIN' || vt === 'RAIL' ||
      /台鐵|臺鐵|TRA|Taiwan Railways|自強|區間|莒光|普悠瑪|太魯閣|復興|西部幹線|東部幹線|山線|海線|宜蘭線|北迴線|台東線|南迴線|平溪|深澳|內灣|六家|集集|沙崙/i.test(zh)
    ) {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="4" width="12" height="12" rx="2.5"/><path d="M6 10h12"/><circle cx="9.2" cy="13.2" r="1" fill="currentColor" stroke="none"/><circle cx="14.8" cy="13.2" r="1" fill="currentColor" stroke="none"/><path d="M8 19l1.8-3M16 19l-1.8-3M7 19h10"/></svg>';
    }
    // 輕軌／電車（含集電弓）
    if (vt === 'TRAM' || vt === 'LIGHT_RAIL' || /輕軌|LRT|電車/i.test(zh)) {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6M12 3v3"/><rect x="6" y="6" width="12" height="11" rx="2.5"/><path d="M6 12h12"/><path d="M9 20l1.5-3M15 20l-1.5-3"/></svg>';
    }
    // 公車／客運
    if (vt === 'BUS' || vt === 'INTERCITY_BUS' || vt === 'TROLLEYBUS' || vt === 'SHUTTLE' || vt === 'SHARE_TAXI') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="4" width="14" height="13" rx="2.5"/><path d="M5 11h14"/><circle cx="8.5" cy="14" r="1" fill="currentColor" stroke="none"/><circle cx="15.5" cy="14" r="1" fill="currentColor" stroke="none"/><path d="M7.5 17v2M16.5 17v2"/></svg>';
    }
    // 渡輪
    if (vt === 'FERRY' || /渡輪|船|Ferry/i.test(zh)) {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15l2-6h12l2 6"/><path d="M9 9V6h6v3"/><path d="M3 18c2 1.2 4 1.2 6 0s4-1.2 6 0 4 1.2 6 0"/></svg>';
    }
    // 捷運／地鐵（預設）
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="4" width="12" height="13" rx="4"/><path d="M6 10.5h12"/><circle cx="9.2" cy="13.8" r="1" fill="currentColor" stroke="none"/><circle cx="14.8" cy="13.8" r="1" fill="currentColor" stroke="none"/><path d="M8.5 19.5l1.5-2.5M15.5 19.5l-1.5-2.5"/></svg>';
  }

  function drawRouteLegsOnMap(legs, stops, mode) {
    if (!map || !activeMapLib) return;
    clearRouteLayers();
    if (!legs.length || stops.length < 2) return;

    // OSRM 多站路線把完整道路折線放在 legs[0].coords，後續段落不應重複補畫點對點直線斜線
    const hasCombinedOverview = legs[0]?.coords?.length >= 2 && legs.slice(1).every((l) => !l.coords?.length && !l.encodedPolyline);
    const hasActiveLeg = activeLegIdx >= 0 && activeLegIdx < legs.length;
    // 地圖固定維持淺色底圖，路線外框一律使用白色以維持清晰對比
    const routeCasingColor = '#ffffff';
    const deferredFocused = [];
    const transitStationBadges = [];

    const addTransitStationBadge = (coord, step, color, dimmed, focused) => {
      if (!Array.isArray(coord) || coord.length < 2) return;
      const lat = Number(coord[0]);
      const lng = Number(coord[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      // 同一個轉乘站點（40m 內）僅保留一個圖示，優先顯示高亮或轉乘後的新車種
      const existingIdx = transitStationBadges.findIndex((b) => haversineKm({ lat: b.lat, lng: b.lng }, { lat, lng }) < 0.04);
      const entry = { lat, lng, step, color, dimmed, focused };
      if (existingIdx >= 0) {
        const prev = transitStationBadges[existingIdx];
        if (!prev.focused && (focused || !dimmed)) {
          transitStationBadges[existingIdx] = entry;
        }
        return;
      }
      transitStationBadges.push(entry);
    };

    const drawSegment = (pts, { color, weight, opacity, dashArray = null, dimmed = false, legIndex = -1 }) => {
      const clickable = legIndex >= 0;
      const casing = activeMapLib.polyline(pts, {
        color: routeCasingColor,
        weight: weight + 3.5,
        opacity: dimmed ? 0.48 : 0.92,
        dashArray,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false
      }).addTo(map);
      const line = activeMapLib.polyline(pts, {
        color,
        weight,
        opacity,
        dashArray,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false
      }).addTo(map);
      routeLayers.push(casing, line);
      if (clickable) {
        // 統一交由 map.on('click') 依各路段真實像素距離判定，避免最上層高亮路線的寬熱區搶走鄰近其他路線的點擊
        routeHitSegments.push({ legIndex, pts });
      }
    };

    const pushRouteWithCasing = (pts, opts) => {
      if (hasActiveLeg && !opts.dimmed) {
        deferredFocused.push({ pts, opts });
      } else {
        drawSegment(pts, opts);
      }
    };

    legs.forEach((leg, i) => {
      if (!leg) return;
      const isDimmed = hasActiveLeg && activeLegIdx !== i;
      const isFocused = hasActiveLeg && activeLegIdx === i;
      const legFallbackColor = LEG_PALETTE[i % LEG_PALETTE.length];

      if (mode === 'transit' && Array.isArray(leg.steps) && leg.steps.length) {
        const hasActiveStep = activeStepRef && activeStepRef.legIdx === i && Array.isArray(activeStepRef.stepIndices) && activeStepRef.stepIndices.length > 0;
        let drewStep = false;
        leg.steps.forEach((step, sIdx) => {
          const pts = (Array.isArray(step.roadCoords) && step.roadCoords.length >= 2)
            ? step.roadCoords
            : (step.encodedPolyline ? decodePolyline(step.encodedPolyline) : []);
          if (pts.length < 2) return;
          drewStep = true;
          const isSelectedStep = hasActiveStep && activeStepRef.stepIndices.includes(sIdx);
          const stepDimmed = isDimmed || (hasActiveStep && !isSelectedStep);
          const stepFocused = isFocused && (!hasActiveStep || isSelectedStep);
          const isWalk = step.travelMode === 'WALK';
          if (isWalk) {
            const walkWeight = stepDimmed ? 3.5 : (stepFocused ? 5.5 : 4.5);
            pushRouteWithCasing(pts, {
              color: '#2f6fe4',
              weight: walkWeight,
              opacity: stepDimmed ? 0.46 : 0.95,
              dashArray: '1 9',
              dimmed: stepDimmed,
              legIndex: i
            });
          } else {
            const color = pickTransitStepColor(step, legFallbackColor);
            const weight = stepDimmed ? 4 : (stepFocused ? 7 : 5.5);
            const opacity = stepDimmed ? 0.48 : (stepFocused ? 0.98 : 0.94);
            pushRouteWithCasing(pts, { color, weight, opacity, dimmed: stepDimmed, legIndex: i });
            addTransitStationBadge(pts[0], step, color, stepDimmed, stepFocused);
            addTransitStationBadge(pts[pts.length - 1], step, color, stepDimmed, stepFocused);
          }
        });
        if (drewStep) return;
      }
      if (leg.coords && leg.coords.length >= 2) {
        pushRouteWithCasing(leg.coords, {
          color: legFallbackColor,
          weight: isDimmed ? 4 : (isFocused ? 6.5 : 5.5),
          opacity: isDimmed ? 0.48 : 0.95,
          dashArray: mode === 'foot' ? '5 7' : null,
          dimmed: isDimmed,
          legIndex: i
        });
        return;
      }
      if (leg.encodedPolyline) {
        const pts = decodePolyline(leg.encodedPolyline);
        if (pts.length >= 2) {
          pushRouteWithCasing(pts, {
            color: legFallbackColor,
            weight: isDimmed ? 4 : (isFocused ? 6.5 : 5.5),
            opacity: isDimmed ? 0.48 : 0.95,
            dashArray: mode === 'foot' ? '5 7' : null,
            dimmed: isDimmed,
            legIndex: i
          });
          return;
        }
      }
      if (i > 0 && (leg.coveredByOverview || hasCombinedOverview)) return;
      if (stops[i] && stops[i + 1]) {
        pushRouteWithCasing([[stops[i].lat, stops[i].lng], [stops[i + 1].lat, stops[i + 1].lng]], {
          color: legFallbackColor,
          weight: isDimmed ? 3.5 : 4,
          opacity: isDimmed ? 0.45 : 0.88,
          dashArray: '6 8',
          dimmed: isDimmed,
          legIndex: i
        });
      }
    });

    // 將選中高亮的路段／步驟最後繪製，避免共線或來回路線被後續未選中路段蓋住
    for (const item of deferredFocused) {
      drawSegment(item.pts, item.opts);
    }

    // 繪製大眾運輸站點／轉乘點純圖示標記（無文字提示）
    for (const b of transitStationBadges) {
      const ink = pickContrastInk(b.color);
      const icon = activeMapLib.divIcon({
        className: '',
        html: `<div class="trips-transit-stop-badge ${b.dimmed ? 'is-dimmed' : ''} ${b.focused ? 'is-focused' : ''}" style="background:${b.color};color:${ink};">${getTransitVehicleSvg(b.step)}</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      });
      routeLayers.push(activeMapLib.marker([b.lat, b.lng], {
        icon,
        interactive: false,
        keyboard: false,
        zIndexOffset: b.focused ? 350 : 250
      }).addTo(map));
    }
  }

  function updateAllDaysOverviewUi() {
    const btn = document.getElementById('tripsAllDaysBtn');
    if (btn) {
      btn.classList.toggle('active', allDaysOverview);
      btn.setAttribute('aria-pressed', allDaysOverview ? 'true' : 'false');
    }
  }

  function getCachedDayRouteLegsForOverview(trip, day, dayStops) {
    const mode = getDayTravelMode(trip, day);
    const cacheKey = mode === 'transit'
      ? `${mode}|${day.startTime}|${dayStops.map((s) => `${s.lat},${s.lng},${s.stayMin},${s.arriveTime || ''},${normalizeTransitPref(s.transitPref)}`).join(';')}`
      : `${mode}|v2|${dayStops.map((s) => `${s.lat},${s.lng}`).join(';')}`;
    if (routeCache.has(cacheKey)) {
      const hit = routeCache.get(cacheKey);
      if (Array.isArray(hit?.legs) && hit.legs.length) return hit.legs;
    }
    const driveKey = `driving|v2|${dayStops.map((s) => `${s.lat},${s.lng}`).join(';')}`;
    if (routeCache.has(driveKey)) {
      const hit = routeCache.get(driveKey);
      if (Array.isArray(hit?.legs) && hit.legs.length) return hit.legs;
    }
    return null;
  }

  function extractOverviewPolylines(legs, dayStops) {
    const segments = [];
    if (Array.isArray(legs) && legs.length) {
      legs.forEach((leg, i) => {
        if (!leg) return;
        if (Array.isArray(leg.steps) && leg.steps.length) {
          let drew = false;
          for (const st of leg.steps) {
            const pts = (Array.isArray(st.roadCoords) && st.roadCoords.length >= 2)
              ? st.roadCoords
              : (st.encodedPolyline ? decodePolyline(st.encodedPolyline) : []);
            if (pts.length >= 2) { segments.push({ pts, dashed: st.travelMode === 'WALK' }); drew = true; }
          }
          if (drew) return;
        }
        if (Array.isArray(leg.coords) && leg.coords.length >= 2) {
          segments.push({ pts: leg.coords, dashed: false });
          return;
        }
        if (leg.encodedPolyline) {
          const pts = decodePolyline(leg.encodedPolyline);
          if (pts.length >= 2) { segments.push({ pts, dashed: false }); return; }
        }
        if (leg.coveredByOverview) return;
        if (dayStops[i] && dayStops[i + 1]) {
          segments.push({ pts: [[Number(dayStops[i].lat), Number(dayStops[i].lng)], [Number(dayStops[i + 1].lat), Number(dayStops[i + 1].lng)]], dashed: true });
        }
      });
    }
    return segments;
  }

  async function renderAllDaysOverview(fitBounds = true) {
    if (!map || !activeMapLib) return;
    const trip = getActiveTrip();
    if (!trip?.data?.days?.length) return;
    const seq = ++overviewReqSeq;

    for (const m of mapMarkers) { try { map.removeLayer(m); } catch {} }
    mapMarkers = [];
    clearRouteLayers();
    updateAllDaysOverviewUi();

    const allPts = [];
    const daysWithStops = [];
    let globalSeq = 0;
    trip.data.days.forEach((d, dayIdx) => {
      const color = DAY_OVERVIEW_PALETTE[dayIdx % DAY_OVERVIEW_PALETTE.length];
      const stops = (d.stops || []).filter(hasStopCoords);
      if (stops.length) daysWithStops.push({ day: d, dayIdx, color, stops });
      stops.forEach((s, sIdx) => {
        globalSeq += 1;
        const lat = Number(s.lat);
        const lng = Number(s.lng);
        allPts.push([lat, lng]);
        const icon = activeMapLib.divIcon({
          className: '',
          html: `<div class="trips-num-marker is-overview-compact ${s.event ? 'is-event' : ''}">${globalSeq}</div>`,
          iconSize: [20, 20],
          iconAnchor: [10, 10]
        });
        const marker = activeMapLib.marker([lat, lng], { icon }).addTo(map);
        marker.bindPopup(`<strong>${globalSeq}. ${esc(s.name)}</strong><br><small>${esc(d.label || `Day ${dayIdx + 1}`)} 第 ${sIdx + 1} 站</small>`);
        mapMarkers.push(marker);
      });
    });

    if (fitBounds && allPts.length) {
      if (allPts.length === 1) map.setView(allPts[0], 15);
      else map.fitBounds(allPts, { padding: [28, 28], maxZoom: 16 });
      syncMapRegionFromViewport(true);
    }

    const drawDaySegments = (segments, color) => {
      for (const seg of segments) {
        const casing = activeMapLib.polyline(seg.pts, {
          color: '#ffffff',
          weight: 7.5,
          opacity: 0.9,
          dashArray: seg.dashed ? '5 7' : null,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false
        }).addTo(map);
        const line = activeMapLib.polyline(seg.pts, {
          color,
          weight: 4.5,
          opacity: 0.92,
          dashArray: seg.dashed ? '5 7' : null,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false
        }).addTo(map);
        routeLayers.push(casing, line);
      }
    };

    // 優先使用各天已快取路線，未快取才以免費 OSRM 補算（0 Google 額度）
    await Promise.all(daysWithStops.map(async ({ day, color, stops }) => {
      if (stops.length < 2) return;
      const cachedLegs = getCachedDayRouteLegsForOverview(trip, day, stops);
      if (cachedLegs) {
        if (seq === overviewReqSeq && allDaysOverview) {
          drawDaySegments(extractOverviewPolylines(cachedLegs, stops), color);
        }
        return;
      }
      let resolvedLegs = null;
      if (navigator.onLine) {
        const drivable = stops.slice(0, -1).every((s, i) => haversineKm(s, stops[i + 1]) <= 1000);
        if (drivable) {
          try {
            const osrmLegs = await fetchOsrmLegs(stops, 'driving');
            if (osrmLegs?.length) {
              resolvedLegs = osrmLegs;
              const driveKey = `driving|v2|${stops.map((s) => `${s.lat},${s.lng}`).join(';')}`;
              routeCache.set(driveKey, { legs: osrmLegs, provider: 'osrm', ts: Date.now() });
              persistRouteCaches();
            }
          } catch {}
        }
      }
      if (seq !== overviewReqSeq || !allDaysOverview) return;
      if (resolvedLegs) {
        drawDaySegments(extractOverviewPolylines(resolvedLegs, stops), color);
      } else {
        const fallbackSegs = [];
        for (let i = 0; i < stops.length - 1; i++) {
          fallbackSegs.push({ pts: [[Number(stops[i].lat), Number(stops[i].lng)], [Number(stops[i + 1].lat), Number(stops[i + 1].lng)]], dashed: true });
        }
        drawDaySegments(fallbackSegs, color);
      }
    }));
  }

  function setAllDaysOverview(next) {
    const target = Boolean(next);
    if (target) {
      const trip = getActiveTrip();
      const totalStops = (trip?.data?.days || []).reduce((acc, d) => acc + (d.stops || []).filter(hasStopCoords).length, 0);
      if (!totalStops) {
        app.toast('目前尚未安排景點');
        return;
      }
      setPickMode(false);
    }
    allDaysOverview = target;
    updateAllDaysOverviewUi();
    if (allDaysOverview) {
      renderAllDaysOverview(true);
    } else {
      overviewReqSeq++;
      computeRouteAndRender(true);
    }
  }

  function renderMarkers(fit = false) {
    if (!map || !activeMapLib) return;
    if (allDaysOverview) {
      renderAllDaysOverview(fit);
      return;
    }
    for (const m of mapMarkers) { try { map.removeLayer(m); } catch {} }
    mapMarkers = [];
    const day = getActiveDay();
    if (!day || !day.stops.length) return;
    const pts = [];
    day.stops.forEach((s, idx) => {
      if (!hasStopCoords(s)) return;
      const lat = Number(s.lat);
      const lng = Number(s.lng);
      const icon = activeMapLib.divIcon({
        className: '',
        html: `<div class="trips-num-marker ${s.event ? 'is-event' : ''} ${s.id === activeStopId ? 'active' : ''}">${idx + 1}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });
      const marker = activeMapLib.marker([lat, lng], { icon }).addTo(map);
      marker._tripStopId = s.id;
      marker.bindPopup(`<strong>${idx + 1}. ${esc(s.name)}</strong>`);
      marker.on('click', () => {
        activeStopId = s.id;
        mapMarkers.forEach((m) => {
          m.getElement()?.querySelector('.trips-num-marker')?.classList.toggle('active', m._tripStopId === activeStopId);
        });
        renderTimeline();
        snapStopCardBelowMap(s.id);
      });
      mapMarkers.push(marker);
      pts.push([lat, lng]);
    });
    if (fit && pts.length) {
      if (pts.length === 1) map.setView(pts[0], 15);
      else map.fitBounds(pts, { padding: [28, 28] });
      syncMapRegionFromViewport(true);
    }
  }

  // =========================================================================
  // 路線計算（Google Routes 代理 ＋ 免費 OSRM 備援）
  // =========================================================================
  function buildDepartureIso(trip, day) {
    const startHHMM = /^\d{2}:\d{2}$/.test(String(day?.startTime || '')) ? day.startTime : '09:30';
    if (trip.data.startDate && /^\d{4}-\d{2}-\d{2}$/.test(trip.data.startDate)) {
      const targetIsoDate = addDaysIso(trip.data.startDate, activeDayIndex);
      const scheduled = new Date(`${targetIsoDate}T${startHHMM}:00+08:00`);
      if (Number.isFinite(scheduled.getTime()) && scheduled.getTime() > Date.now() + 60000) {
        return scheduled.toISOString();
      }
    }
    // 未填出發日期（或日期已過）時，仍以使用者設定的「出發時間（如 09:30）」推算下一個未來對應時段，避免半夜排行程查到停駛／全程步行
    const nowTw = new Date(Date.now() + 8 * 3600000);
    const todayTw = nowTw.toISOString().slice(0, 10);
    let candidate = new Date(`${todayTw}T${startHHMM}:00+08:00`);
    if (!Number.isFinite(candidate.getTime()) || candidate.getTime() <= Date.now() + 60000) {
      candidate = new Date(`${addDaysIso(todayTw, 1)}T${startHHMM}:00+08:00`);
    }
    return candidate.toISOString();
  }

  const TRANSIT_PREF_LABELS = {
    subway: '捷運',
    train: '台鐵',
    hsr: '高鐵',
    bus: '公車／客運'
  };
  const VALID_TRANSIT_PREFS = new Set(['subway', 'train', 'hsr', 'bus']);
  function normalizeTransitPref(value) {
    const v = typeof value === 'string' ? value.trim() : '';
    return VALID_TRANSIT_PREFS.has(v) ? v : '';
  }

  function transitLegCacheKey(trip, from, to, depMs = null, day = getActiveDay()) {
    const dayDate = trip.data.startDate ? addDaysIso(trip.data.startDate, activeDayIndex) : `d${activeDayIndex}`;
    const depHour = Number.isFinite(depMs)
      ? String(new Date(depMs + 8 * 3600000).getUTCHours()).padStart(2, '0')
      : String(day?.startTime || '09:30').slice(0, 2);
    const pref = normalizeTransitPref(to?.transitPref);
    return `${dayDate}|${depHour}|${pref}|${from.lat},${from.lng}->${to.lat},${to.lng}`;
  }

  function isEmptyUnavailableTransitLeg(leg) {
    return Boolean(
      leg &&
      leg.unavailable &&
      !(Array.isArray(leg.coords) && leg.coords.length >= 2) &&
      !leg.encodedPolyline &&
      !(Array.isArray(leg.steps) && leg.steps.length)
    );
  }

  function getCachedTransitLeg(key, expectedPref = '') {
    const hit = transitLegCache.get(key);
    if (!hit) return null;
    if (isEmptyUnavailableTransitLeg(hit)) return null;
    const normExpected = normalizeTransitPref(expectedPref);
    if (normExpected && normalizeTransitPref(hit.transitPref) !== normExpected) return null;
    return hit;
  }

  function estimateTransitDurationMin(km) {
    const dist = Math.max(0.1, Number(km) || 0);
    if (dist < 1.2) return Math.max(5, Math.round((dist / 4.5) * 60));
    if (dist <= 35) return Math.max(8, Math.round((dist / 22) * 60 + 6));
    return Math.max(25, Math.round((dist / 55) * 60 + 15));
  }

  async function fetchOsrmLegs(stopList, routeMode) {
    const profile = routeMode === 'foot' ? 'foot' : 'driving';
    const coords = stopList.map((s) => `${s.lng},${s.lat}`).join(';');
    const res = await fetch(`https://router.project-osrm.org/route/v1/${profile}/${coords}?overview=full&geometries=geojson&steps=true`, {
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) throw new Error(`OSRM_HTTP_${res.status}`);
    const d = await res.json();
    if (d.code !== 'Ok' || !d.routes?.length || !Array.isArray(d.routes[0]?.geometry?.coordinates)) {
      throw new Error(d.code || 'OSRM_NO_ROUTE');
    }
    const r = d.routes[0];
    const fullCoords = r.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    const rawLegs = r.legs.map((leg) => {
      const km = +(leg.distance / 1000).toFixed(1);
      const rawMin = Math.max(1, Math.round(leg.duration / 60));
      // OSRM 公共伺服器以汽車路網為主，步行模式以實際道路距離 ÷ 4.5 km/h 校準合理步行分鐘數
      const walkMin = Math.max(1, Math.round(((leg.distance || 0) / 1000) / 4.5 * 60));
      const legCoords = [];
      if (Array.isArray(leg.steps)) {
        for (const st of leg.steps) {
          const sc = st?.geometry?.coordinates;
          if (!Array.isArray(sc)) continue;
          for (const [lng, lat] of sc) {
            const prev = legCoords[legCoords.length - 1];
            if (!prev || prev[0] !== lat || prev[1] !== lng) legCoords.push([lat, lng]);
          }
        }
      }
      return {
        durationMin: routeMode === 'foot' ? Math.max(rawMin, walkMin) : rawMin,
        distanceKm: km,
        summary: routeMode === 'foot' ? '步行路線' : '開車路線',
        legCoords
      };
    });
    const anyLegHasOwnCoords = rawLegs.some((l) => l.legCoords.length >= 2);
    return rawLegs.map((l, idx) => ({
      durationMin: l.durationMin,
      distanceKm: l.distanceKm,
      summary: l.summary,
      // 兩站路線或全部缺少分段座標時直接使用 fullCoords，避免退化成點對點直線
      coords: l.legCoords.length >= 2
        ? l.legCoords
        : ((rawLegs.length === 1 || (!anyLegHasOwnCoords && idx === 0)) ? fullCoords : []),
      coveredByOverview: rawLegs.length > 1 && !anyLegHasOwnCoords && idx > 0,
      steps: []
    }));
  }

  async function fetchGoogleDriveWalkLegs(stopList, routeMode) {
    if (mapsGoogleConfigured === false || !navigator.onLine || stopList.length < 2 || stopList.length > 10) return null;
    try {
      const res = await fetch(`${OFFICIAL_ENDPOINT}/api/maps/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: routeMode,
          stops: stopList.map((s) => ({ lat: Number(s.lat), lng: Number(s.lng), stayMin: Number(s.stayMin) || 60 }))
        }),
        signal: AbortSignal.timeout(10000)
      });
      if (!res.ok) return null;
      const d = await res.json();
      if (d.configured === false) { mapsGoogleConfigured = false; return null; }
      if (Array.isArray(d.legs) && d.legs.length === stopList.length - 1) {
        mapsGoogleConfigured = true;
        return d.legs;
      }
    } catch {}
    return null;
  }

  async function resolveTransitRoadEstimateLeg(from, to, pref = '', fallbackSummary = '') {
    let roadLeg = null;
    if (navigator.onLine && haversineKm(from, to) <= 1000) {
      try {
        const single = await fetchOsrmLegs([from, to], 'driving');
        if (single?.[0] && single[0].coords?.length >= 2) roadLeg = single[0];
      } catch {}
      if (!roadLeg) {
        const gSingle = await fetchGoogleDriveWalkLegs([from, to], 'driving');
        if (gSingle?.[0] && (gSingle[0].encodedPolyline || gSingle[0].coords?.length >= 2)) roadLeg = gSingle[0];
      }
    }
    if (!roadLeg) return null;
    const km = roadLeg.distanceKm > 0 ? roadLeg.distanceKm : +(haversineKm(from, to) * 1.25).toFixed(1);
    const inJapan = isInJapanBounds(Number(from.lat), Number(from.lng)) && isInJapanBounds(Number(to.lat), Number(to.lng));
    return {
      durationMin: estimateTransitDurationMin(km),
      distanceKm: km,
      ...(roadLeg.coords?.length >= 2 ? { coords: roadLeg.coords } : {}),
      ...(roadLeg.encodedPolyline ? { encodedPolyline: roadLeg.encodedPolyline } : {}),
      summary: fallbackSummary || (inJapan ? '大眾運輸估算（點導航查即時班次）' : '大眾運輸估算'),
      steps: [],
      unavailable: true,
      estimatedTransit: true,
      ...(pref ? { transitPref: pref } : {})
    };
  }

  function makeFallbackLeg(from, to, mode) {
    const speed = mode === 'foot' ? 4.5 : mode === 'transit' ? 18 : 28;
    const km = +(haversineKm(from, to) * 1.25).toFixed(1);
    const min = mode === 'transit' ? Math.max(8, Math.round((km / speed) * 60 + 6)) : Math.max(3, Math.round((km / speed) * 60));
    return {
      durationMin: min,
      distanceKm: km,
      summary: mode === 'transit'
        ? (mapsGoogleConfigured ? '暫時使用大眾運輸估算' : '待設定 Google Key 啟用真實大眾運輸')
        : '距離估算',
      steps: []
    };
  }

  async function computeRouteAndRender(fitBounds = true, opts = {}) {
    if (viewMode !== 'detail') return;
    if (routeDebounceTimer) {
      clearTimeout(routeDebounceTimer);
      routeDebounceTimer = null;
    }
    const trip = getActiveTrip();
    const day = getActiveDay();
    if (!trip || !day) return;
    const stops = day.stops.filter(hasStopCoords);
    const mode = getDayTravelMode(trip, day);
    const summaryEl = document.getElementById('tripsRouteSummary');
    const providerEl = document.getElementById('tripsRouteProvider');
    const seq = ++routeReqSeq;

    if (stops.length < 2) {
      isRouteLoading = false;
      currentRouteLegs = [];
      clearRouteLayers();
      if (summaryEl) {
        summaryEl.classList.remove('is-loading');
        if (day.stops.length > 0 && stops.length < day.stops.length) {
          summaryEl.textContent = `已排 ${day.stops.length} 項（${stops.length} 站已定位，待定地點不計路線）`;
        } else {
          summaryEl.textContent = stops.length === 1 ? '已排 1 站，點下方「＋ 新增下一站」規劃路線' : '尚未安排景點';
        }
      }
      if (providerEl) {
        if (mode === 'transit') {
          providerEl.textContent = mapsGoogleConfigured ? 'Google 大眾運輸就緒' : '免費地圖底圖';
          providerEl.className = mapsGoogleConfigured ? 'trips-provider-pill google' : 'trips-provider-pill';
          providerEl.style.display = '';
        } else {
          providerEl.textContent = '';
          providerEl.className = 'trips-provider-pill';
          providerEl.style.display = 'none';
        }
      }
      renderTimeline();
      renderMarkers(fitBounds);
      notifyLayoutHeight();
      return;
    }

    // 開車／步行不依賴出發時間與停留時間，移出快取鍵避免微調時間重算；大眾運輸保留時間軸資訊與各站交通偏好
    const cacheKey = mode === 'transit'
      ? `${mode}|${day.startTime}|${stops.map((s) => `${s.lat},${s.lng},${s.stayMin},${s.arriveTime || ''},${normalizeTransitPref(s.transitPref)}`).join(';')}`
      : `${mode}|v2|${stops.map((s) => `${s.lat},${s.lng}`).join(';')}`;
    if (routeCache.has(cacheKey)) {
      const hit = routeCache.get(cacheKey);
      const staleEmptyTransit = mode === 'transit' && Array.isArray(hit?.legs) && hit.legs.some(isEmptyUnavailableTransitLeg);
      if (!staleEmptyTransit) {
        isRouteLoading = false;
        currentRouteLegs = hit.legs;
        applyRouteUi(stops, mode, hit.legs, hit.provider, fitBounds);
        return;
      }
      routeCache.delete(cacheKey);
    }

    // 大眾運輸採「單一路段快取」：若調整順序或新增景點後所有相鄰路段都已算過，直接組合零額度秒開
    const partialTransitLegs = mode === 'transit'
      ? stops.slice(0, -1).map((s, i) => getCachedTransitLeg(transitLegCacheKey(trip, s, stops[i + 1]), stops[i + 1].transitPref) || null)
      : null;
    if (partialTransitLegs && partialTransitLegs.every(Boolean)) {
      isRouteLoading = false;
      routeCache.set(cacheKey, { legs: partialTransitLegs, provider: 'google', ts: Date.now() });
      persistRouteCaches();
      currentRouteLegs = partialTransitLegs;
      applyRouteUi(stops, mode, partialTransitLegs, 'google', fitBounds);
      return;
    }

    isRouteLoading = true;
    currentRouteLegs = partialTransitLegs ? [...partialTransitLegs] : [];
    clearRouteLayers();
    const debounceMs = Number(opts.debounceMs) || 0;
    if (summaryEl) {
      summaryEl.textContent = debounceMs > 0 ? '調整順序中，稍後自動重算路線…' : '計算路線中…';
      summaryEl.classList.add('is-loading');
    }
    // 先即時重繪時間軸與地圖編號（不阻塞 ↑/↓ 排序、新增或刪除），已快取的路段直接保留顯示
    renderTimeline();
    renderMarkers(fitBounds);
    notifyLayoutHeight();

    if (debounceMs > 0) {
      routeDebounceTimer = setTimeout(() => {
        routeDebounceTimer = null;
        if (seq !== routeReqSeq) return;
        computeRouteAndRender(fitBounds, { debounceMs: 0 });
      }, debounceMs);
      return;
    }

    // 方案 A：Google Routes API 專留給「大眾運輸」（捷運／公車轉乘）；日本因 Google API 授權限制改走道路折線估算；開車／步行優先走免費 OSRM
    let transitQuotaLimited = false;
    if (mode === 'transit' && navigator.onLine) {
      let cursorMs = Date.parse(buildDepartureIso(trip, day));
      if (!Number.isFinite(cursorMs) || cursorMs < Date.now() + 60000) cursorMs = Date.now() + 5 * 60000;
      const resolvedLegs = [];
      let googleHits = 0;
      let allGoogleOk = true;
      for (let i = 0; i < stops.length - 1; i++) {
        if (/^([01]\d|2[0-3]):[0-5]\d$/.test(stops[i].arriveTime || '')) {
          const [ah, am] = stops[i].arriveTime.split(':').map(Number);
          const baseDate = new Date(cursorMs + 8 * 3600000);
          baseDate.setUTCHours(ah, am, 0, 0);
          cursorMs = baseDate.getTime() - 8 * 3600000;
        }
        if (i > 0) cursorMs += (stops[i].stayMin || 60) * 60000;
        const legPref = normalizeTransitPref(stops[i + 1].transitPref);
        const legKey = transitLegCacheKey(trip, stops[i], stops[i + 1], cursorMs, day);
        const cachedLeg = getCachedTransitLeg(legKey, legPref);
        if (cachedLeg) {
          resolvedLegs.push(cachedLeg);
          googleHits++;
          cursorMs += (cachedLeg.durationMin || 15) * 60000;
          continue;
        }
        // Google Routes API 受日本鐵道授權限制不提供日本大眾運輸，直接改以實際道路折線估算，避免直線且省額度
        const bothInJapan = isInJapanBounds(Number(stops[i].lat), Number(stops[i].lng)) &&
          isInJapanBounds(Number(stops[i + 1].lat), Number(stops[i + 1].lng));
        if (bothInJapan) {
          const jpRoadLeg = await resolveTransitRoadEstimateLeg(stops[i], stops[i + 1], legPref);
          if (seq !== routeReqSeq) return;
          if (jpRoadLeg) {
            transitLegCache.set(legKey, { ...jpRoadLeg, _cachedTs: Date.now() });
            persistRouteCaches();
            resolvedLegs.push(jpRoadLeg);
            googleHits++;
            cursorMs += (jpRoadLeg.durationMin || 15) * 60000;
            continue;
          }
        }
        if (mapsGoogleConfigured !== false) {
        try {
          const res = await fetch(`${OFFICIAL_ENDPOINT}/api/maps/route`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mode: 'transit',
              departureTime: new Date(cursorMs).toISOString(),
              stops: [
                { lat: stops[i].lat, lng: stops[i].lng, stayMin: stops[i].stayMin },
                { lat: stops[i + 1].lat, lng: stops[i + 1].lng, stayMin: stops[i + 1].stayMin, transitPref: normalizeTransitPref(stops[i + 1].transitPref) }
              ]
            }),
            redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
            signal: AbortSignal.timeout(12000)
          });
          if (seq !== routeReqSeq) return;
          const data = await res.json().catch(() => ({}));
          if (data.configured === false) {
            mapsGoogleConfigured = false;
            allGoogleOk = false;
            break;
          }
          if (res.status === 429) {
            transitQuotaLimited = true;
            allGoogleOk = false;
            app.toast(data.message || '今日 Google 地圖代理額度已達保護上限，已切換備援');
            break;
          }
          if (res.ok && Array.isArray(data.legs) && data.legs[0]) {
            mapsGoogleConfigured = true;
            let leg = data.legs[0];
            if (isEmptyUnavailableTransitLeg(leg)) {
              const roadEst = await resolveTransitRoadEstimateLeg(stops[i], stops[i + 1], legPref, leg.summary);
              if (seq !== routeReqSeq) return;
              if (roadEst) leg = roadEst;
            }
            transitLegCache.set(legKey, { ...leg, _cachedTs: Date.now() });
            persistRouteCaches();
            resolvedLegs.push(leg);
            googleHits++;
            cursorMs += (leg.durationMin || 15) * 60000;
            continue;
          }
        } catch {}
        }
        if (seq !== routeReqSeq) return;
        allGoogleOk = false;
        const fb = makeFallbackLeg(stops[i], stops[i + 1], 'transit');
        resolvedLegs.push(fb);
        cursorMs += fb.durationMin * 60000;
      }
      if (seq !== routeReqSeq) return;
      if (googleHits > 0) {
        for (let j = resolvedLegs.length; j < stops.length - 1; j++) {
          resolvedLegs.push(makeFallbackLeg(stops[j], stops[j + 1], 'transit'));
        }
        const provider = allGoogleOk ? 'google' : (transitQuotaLimited ? 'quota' : 'estimate');
        if (allGoogleOk) {
          routeCache.set(cacheKey, { legs: resolvedLegs, provider: 'google', ts: Date.now() });
          persistRouteCaches();
        }
        currentRouteLegs = resolvedLegs;
        applyRouteUi(stops, mode, resolvedLegs, provider, fitBounds);
        return;
      }
    }

    if (seq !== routeReqSeq) return;

    let legs = [];
    let provider = transitQuotaLimited ? 'quota' : 'estimate';
    if (mode !== 'transit' && navigator.onLine) {
      try {
        legs = await fetchOsrmLegs(stops, mode);
        if (seq !== routeReqSeq) return;
        provider = 'osrm';
      } catch {
        if (seq !== routeReqSeq) return;
        // 多站 OSRM 失敗（例如其中一段跨海／跨國或公共伺服器限流）時，改逐段計算可開車路段，必要時以 Google Routes 備援
        const allLegsDrivable = stops.slice(0, -1).every((s, i) => haversineKm(s, stops[i + 1]) <= 1000);
        if (stops.length > 2) {
          const perLeg = await Promise.all(stops.slice(0, -1).map(async (s, i) => {
            const next = stops[i + 1];
            if (haversineKm(s, next) > 1000) return { leg: makeFallbackLeg(s, next, mode), ok: false, skipped: true };
            try {
              const single = await fetchOsrmLegs([s, next], mode);
              if (single?.[0]) return { leg: single[0], ok: true, src: 'osrm' };
            } catch {}
            const gSingle = await fetchGoogleDriveWalkLegs([s, next], mode);
            if (gSingle?.[0]) return { leg: gSingle[0], ok: true, src: 'google' };
            return { leg: makeFallbackLeg(s, next, mode), ok: false };
          }));
          if (seq !== routeReqSeq) return;
          if (perLeg.some((x) => x.ok)) {
            legs = perLeg.map((x) => x.leg);
            provider = perLeg.some((x) => x.src === 'google') ? 'google' : 'osrm';
          }
        }
        if (!legs.length && allLegsDrivable) {
          const gLegs = await fetchGoogleDriveWalkLegs(stops, mode);
          if (seq !== routeReqSeq) return;
          if (gLegs?.length) {
            legs = gLegs;
            provider = 'google';
          }
        }
      }
    }

    if (!legs.length) {
      for (let i = 0; i < stops.length - 1; i++) {
        legs.push(makeFallbackLeg(stops[i], stops[i + 1], mode));
      }
    }

    if (seq !== routeReqSeq) return;
    if (provider === 'osrm' || provider === 'google') {
      routeCache.set(cacheKey, { legs, provider, ts: Date.now() });
      persistRouteCaches();
    }
    currentRouteLegs = legs;
    applyRouteUi(stops, mode, legs, provider, fitBounds);
  }

  function applyRouteUi(stops, mode, legs, provider, fitBounds) {
    isRouteLoading = false;
    const totalMin = legs.reduce((acc, l) => acc + (l.durationMin || 0), 0);
    const totalKm = legs.reduce((acc, l) => acc + (l.distanceKm || 0), 0).toFixed(1);
    const label = mode === 'transit' ? '大眾運輸' : mode === 'foot' ? '步行' : '開車';
    const summaryEl = document.getElementById('tripsRouteSummary');
    const providerEl = document.getElementById('tripsRouteProvider');
    if (summaryEl) {
      summaryEl.classList.remove('is-loading');
      summaryEl.textContent = `${stops.length} 站・${label}共約 ${totalMin} 分（${totalKm} km）`;
    }
    if (providerEl) {
      const allEstimatedTransit = mode === 'transit' && legs.length > 0 && legs.every((l) => l && l.estimatedTransit);
      if (allEstimatedTransit) {
        providerEl.textContent = '路線估算（點 Google 導航查班次）';
        providerEl.className = 'trips-provider-pill';
        providerEl.style.display = '';
      } else if (provider === 'google') {
        providerEl.textContent = mode === 'transit' ? 'Google 大眾運輸路線' : (mode === 'foot' ? 'Google 步行路線' : 'Google 開車路線');
        providerEl.className = 'trips-provider-pill google is-pop';
        providerEl.style.display = '';
      } else if (provider === 'osrm') {
        providerEl.textContent = '';
        providerEl.className = 'trips-provider-pill';
        providerEl.style.display = 'none';
      } else if (provider === 'quota') {
        providerEl.textContent = '今日額度已滿（備援）';
        providerEl.className = 'trips-provider-pill fallback is-pop';
        providerEl.style.display = '';
      } else {
        providerEl.textContent = mode === 'transit'
          ? (mapsGoogleConfigured ? '大眾運輸估算（備援）' : '大眾運輸估算（需 Worker Key）')
          : '離線距離估算';
        providerEl.className = 'trips-provider-pill fallback is-pop';
        providerEl.style.display = '';
      }
    }
    activeLegIdx = -1;
    activeStepRef = null;
    if (allDaysOverview) {
      renderAllDaysOverview(fitBounds);
      renderTimeline();
      notifyLayoutHeight();
      return;
    }
    drawRouteLegsOnMap(legs, stops, mode);
    renderTimeline();
    renderMarkers(fitBounds);
    notifyLayoutHeight();
    if (mode === 'transit') {
      enrichSparseTransitSteps(legs, stops, mode, routeReqSeq);
    }
  }

  // =========================================================================
  // 地點搜尋（Google Places 代理 + 短網址解析 + 免費 Photon 備援）
  // =========================================================================
  async function searchPlaces(query) {
    const q = String(query || '').trim();
    if (!q) return { provider: 'empty', places: [] };

    const direct = extractCoordsFromText(q);
    if (direct) return { provider: 'link', places: [{ ...direct, placeId: '' }] };

    if (/^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.|maps\.)?google\.(?:com|com\.tw|co\.jp)\/maps)/i.test(q)) {
      try {
        const res = await fetch(`${OFFICIAL_ENDPOINT}/api/maps/resolve-link`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: q }),
          redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
          signal: AbortSignal.timeout(9000)
        });
        const d = await res.json().catch(() => ({}));
        if (res.ok && d.resolved && Number.isFinite(d.lat) && Number.isFinite(d.lng)) {
          return {
            provider: 'link',
            places: [{ name: d.name || 'Google 地圖地點', addr: `座標 ${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}`, lat: d.lat, lng: d.lng, placeId: '' }]
          };
        }
        return { provider: 'error', places: [], message: d.message || '無法解析此 Google 連結，請改搜店名或直接點地圖' };
      } catch {
        return { provider: 'error', places: [], message: '短網址解析逾時，請改搜地點名稱' };
      }
    }

    const center = map ? map.getCenter() : { lat: 25.0441, lng: 121.5294 };
    const placeKey = `${q.toLowerCase()}|${center.lat.toFixed(1)},${center.lng.toFixed(1)}`;
    const cachedPlaces = placeSearchCache.get(placeKey);
    if (cachedPlaces && Date.now() - (cachedPlaces.ts || 0) < PLACE_CACHE_TTL_MS && Array.isArray(cachedPlaces.places)) {
      return { provider: cachedPlaces.provider || 'google', places: cachedPlaces.places };
    }

    if (mapsGoogleConfigured !== false && navigator.onLine) {
      try {
        const res = await fetch(`${OFFICIAL_ENDPOINT}/api/maps/search`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: q, lat: center.lat, lng: center.lng }),
          redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
          signal: AbortSignal.timeout(10000)
        });
        const d = await res.json().catch(() => ({}));
        if (d.configured === false) {
          mapsGoogleConfigured = false;
        } else if (res.ok && Array.isArray(d.places)) {
          mapsGoogleConfigured = true;
          if (d.places.length) {
            placeSearchCache.set(placeKey, { provider: 'google', places: d.places, ts: Date.now() });
            persistPlaceCache();
          }
          return { provider: 'google', places: d.places };
        }
      } catch {}
    }

    try {
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lat=${center.lat}&lon=${center.lng}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      const d = await res.json();
      const places = (d.features || []).map((f) => {
        const p = f.properties || {};
        const [lng, lat] = f.geometry.coordinates;
        return {
          placeId: '',
          name: p.name || p.street || q,
          addr: [p.city || p.county || p.state, p.district, p.street].filter(Boolean).join(' ') || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          lat: +lat.toFixed(6),
          lng: +lng.toFixed(6)
        };
      });
      return { provider: 'photon', places };
    } catch {
      return { provider: 'error', places: [], message: '目前無法連線搜尋服務，可改用「點地圖」標記' };
    }
  }

  // =========================================================================
  // 頁面雙層骨架（List View + Detail View）
  // =========================================================================
  const root = document.getElementById('tripsPageRoot');
  if (!root) return null;

  root.innerHTML = `
    <!-- Level 1: 我的旅程總覽列表 -->
    <div id="tripsListView" style="display:flex;flex-direction:column;gap:12px;">
      <div class="trips-list-actions-bar">
        <button type="button" class="trips-quick-action-btn" id="tripsListNewBtn">
          <span>新增旅程</span>
        </button>
        <button type="button" class="trips-quick-action-btn" id="tripsListJoinBtn">
          <span>透過邀請碼加入</span>
        </button>
      </div>
      <div class="trips-cards-list" id="tripsCardsList"></div>
    </div>

    <!-- Level 2: 單一行程詳細編輯頁 -->
    <div id="tripsDetailView" style="display:none;flex-direction:column;gap:12px;">
      <div class="trips-detail-topbar">
        <button type="button" class="trips-back-btn" id="tripsBackToListBtn">‹ 我的旅程</button>
        <div class="trips-detail-topbar-right">
          <button type="button" class="trips-chip-btn" id="tripsExportTextBtn" title="複製文字行程表貼到 LINE">複製行程</button>
          <button type="button" class="trips-chip-btn" id="tripsDetailEditMetaBtn">設定</button>
          <button type="button" class="trips-invite-btn" id="tripsInviteBtn">邀請夥伴</button>
          <button type="button" class="trips-invite-btn" id="tripsDetailDuplicateBtn" hidden>複製為新行程</button>
        </div>
      </div>

      <section class="trips-heading" id="tripsDetailHeading" aria-label="旅遊行程概覽">
        <div class="trips-weather-bg" id="tripsDetailWeatherBg" aria-hidden="true"></div>
        <div class="trips-cover-circle" id="tripsDetailCover"></div>
        <div class="trips-heading-info">
          <div class="trips-heading-title-row">
            <h2 class="trips-heading-title" id="tripsActiveTitle">週末小旅行</h2>
            <span class="trips-ended-badge" id="tripsDetailEndedBadge" hidden>已結束</span>
          </div>
          <p class="trips-heading-copy" id="tripsDetailDates">共 2 天・日期未定</p>
          <div class="trips-weather-line" id="tripsDetailWeatherLine" hidden></div>
          <div class="trips-meta-row">
            <div class="trips-list-avatars-row" id="tripsDetailAvatars"></div>
            <span class="trips-sync-pill"><span class="trips-sync-dot" id="tripsSyncDot"></span><span id="tripsSyncText">僅存本機</span></span>
          </div>
        </div>
      </section>

      <div class="trips-subtabs" id="tripsSubTabs" role="tablist" aria-label="旅程功能分頁">
        <button type="button" class="trips-subtab-btn active" data-subtab="schedule"><span class="trips-subtab-label">行程</span><span class="trips-subtab-badge" id="tripsScheduleBadge">0</span></button>
        <button type="button" class="trips-subtab-btn" data-subtab="events"><span class="trips-subtab-label">活動</span><span class="trips-subtab-badge" id="tripsEventsBadge">0</span></button>
        <button type="button" class="trips-subtab-btn" data-subtab="checklist"><span class="trips-subtab-label">清單</span><span class="trips-subtab-badge" id="tripsChecklistBadge">0</span></button>
        <button type="button" class="trips-subtab-btn" data-subtab="bookings"><span class="trips-subtab-label">預訂</span><span class="trips-subtab-badge" id="tripsBookingsBadge">0</span></button>
      </div>

      <div class="trips-shared-map-area" id="tripsSharedMapArea">
        <div class="trips-day-bar-wrap" id="tripsDayBar">
          <div class="trips-day-pills" id="tripsDayPills" role="tablist" aria-label="行程天數"></div>
          <div class="trips-day-fixed-actions">
            <button type="button" class="trips-day-add-btn" id="tripsAddDayBtn" title="新增一天" aria-label="新增一天">＋</button>
            <button type="button" class="trips-day-edit-btn" id="tripsManageDaysBtn" title="調整天數順序或刪除天數">編輯</button>
          </div>
        </div>

        <div class="trips-map-sticky-slot" id="tripsMapStickySlot">
          <section class="trips-map-card" id="tripsMapCard">
            <div class="trips-map-toolbar">
              <span class="trips-map-title" id="tripsMapRegionLabel">台灣地圖</span>
              <div class="trips-map-actions">
                <button type="button" class="trips-chip-btn trips-map-icon-btn" id="tripsAllDaysBtn" aria-pressed="false" aria-label="切換全程總覽路線" title="切換全程總覽路線">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5.5" cy="6" r="2.2"/><circle cx="18.5" cy="18" r="2.2"/><circle cx="18.5" cy="6" r="2.2"/><path d="M7.7 6h8.6M5.5 8.2v3.8a3 3 0 0 0 3 3h7.8"/></svg>
                </button>
                <button type="button" class="trips-chip-btn trips-map-icon-btn trips-event-pins-btn" id="tripsEventPinsBtn" aria-pressed="false" aria-label="顯示或隱藏附近活動" title="顯示或隱藏附近活動">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M8 2.5v3M16 2.5v3M3 9.5h18"/><circle cx="12" cy="14.8" r="1.6" fill="currentColor" stroke="none"/></svg>
                </button>
                <button type="button" class="trips-chip-btn" id="tripsPickMapBtn">點地圖</button>
                <button type="button" class="trips-chip-btn trips-map-icon-btn" id="tripsExpandMapBtn" aria-label="全螢幕展開地圖" title="全螢幕展開地圖">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
                </button>
                <button type="button" class="trips-chip-btn gmap" id="tripsGmapRouteBtn">Google 導航</button>
              </div>
            </div>
            <div class="trips-pick-banner" id="tripsPickBanner" hidden>請直接點擊地圖任一處，即可標記為本日新景點</div>
            <div class="trips-map-canvas-wrap">
              <div class="trips-map-canvas" id="tripsMapCanvas"></div>
              <div class="trips-map-fab-stack" aria-label="地圖快速控制">
                <button type="button" class="trips-map-fab" id="tripsFitAllBtn" aria-label="顯示全部景點全景" title="顯示全部景點全景">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V5a1 1 0 0 1 1-1h4"/><path d="M20 9V5a1 1 0 0 0-1-1h-4"/><path d="M4 15v4a1 1 0 0 0 1 1h4"/><path d="M20 15v4a1 1 0 0 1-1 1h-4"/><circle cx="12" cy="12" r="2.2"/></svg>
                </button>
                <button type="button" class="trips-map-fab" id="tripsLocateBtn" aria-label="定位目前位置" title="定位目前位置">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22"/><circle cx="12" cy="12" r="7"/></svg>
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>

      <div class="trips-subpanel" id="tripsPanelSchedule">
        <section class="trips-route-bar">
          <div class="trips-route-row">
            <div class="trips-mode-seg" id="tripsModeSeg" role="group" aria-label="本日交通方式">
              <button type="button" class="trips-mode-btn" data-trip-mode="driving">開車</button>
              <button type="button" class="trips-mode-btn" data-trip-mode="transit">大眾運輸</button>
              <button type="button" class="trips-mode-btn" data-trip-mode="foot">步行</button>
            </div>
            <label class="trips-time-label">
              出發
              <input type="time" id="tripsStartTimeInput" class="trips-time-input" value="09:30" />
            </label>
          </div>
          <div class="trips-route-summary">
            <span id="tripsRouteSummary">尚未安排景點</span>
            <span class="trips-provider-pill" id="tripsRouteProvider" style="display:none;"></span>
          </div>
        </section>

        <section class="trips-timeline" id="tripsTimeline"></section>
      </div>

      <div class="trips-subpanel" id="tripsPanelEvents" hidden></div>
      <div class="trips-subpanel" id="tripsPanelChecklist" hidden></div>
      <div class="trips-subpanel" id="tripsPanelBookings" hidden></div>
    </div>
  `;

  // Bottom Sheets 掛載在 document.body
  const sheetsHost = document.createElement('div');
  sheetsHost.id = 'tripsSheetsHost';
  sheetsHost.innerHTML = `
    <!-- Sheet 1: 新增 / 編輯旅程（名稱、起訖日期、圓形封面圖） -->
    <div class="trips-sheet-backdrop" id="tripsFormSheet">
      <div class="trips-sheet" role="dialog" aria-modal="true" aria-label="建立或編輯旅程">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header">
          <h3 id="tripsFormTitle">新增旅程</h3>
          <button type="button" class="trips-soft-btn" data-close-sheet="tripsFormSheet">關閉</button>
        </div>
        <div class="trips-form-ended-box" id="tripsFormEndedBox" hidden>
          <div class="trips-form-ended-title" id="tripsFormEndedTitle"></div>
          <div class="trips-form-ended-meta" id="tripsFormEndedMeta"></div>
          <p class="trips-form-ended-note">此旅程已結束，無法編輯內容。你可以將它複製為新行程繼續規劃。</p>
        </div>
        <div id="tripsFormEditFields" style="display:flex;flex-direction:column;gap:10px;">
        <label class="trips-field">旅程名稱
          <input type="text" id="tripsFormNameInput" class="trips-input" maxlength="80" placeholder="例：南投市 5日遊、京都賞楓自由行" />
        </label>
        <div class="trips-field">
          <span>旅程日期（選填）</span>
          <input type="hidden" id="tripsFormStartInput" />
          <input type="hidden" id="tripsFormEndInput" />
          <button type="button" class="trips-date-range-trigger" id="tripsFormDateTrigger" aria-label="選擇出發與結束日期">
            <span class="trips-drp-trigger-col">
              <span class="trips-drp-trigger-label">出發日期</span>
              <span class="trips-drp-trigger-value is-empty" id="tripsFormStartDisplay">選擇日期</span>
            </span>
            <span class="trips-drp-trigger-mid">
              <span class="trips-drp-trigger-badge" id="tripsFormRangeBadge" hidden></span>
              <span class="trips-drp-trigger-divider" aria-hidden="true"></span>
            </span>
            <span class="trips-drp-trigger-col">
              <span class="trips-drp-trigger-label">結束日期</span>
              <span class="trips-drp-trigger-value is-empty" id="tripsFormEndDisplay">選擇日期</span>
            </span>
          </button>
        </div>
        <label class="trips-field">天數（未填日期時依此建立天數）
          <input type="number" id="tripsFormDaysInput" class="trips-input" value="2" min="1" max="30" />
        </label>
        <div class="trips-field">
          <span>選擇封面（或上傳自訂照片）</span>
          <div class="trips-cover-picker" id="tripsCoverPicker"></div>
          <div class="trips-input-row" style="margin-top:4px;align-items:center;gap:8px;">
            <input type="file" id="tripsCoverFileInput" accept="image/png,image/jpeg,image/webp" style="font-size:15.2px;" />
            <span id="tripsCoverUploadStatus" class="upload-status-text" hidden>上傳中…</span>
          </div>
        </div>
        </div>
        <div class="trips-form-actions" id="tripsFormActions">
          <button type="button" class="trips-btn-danger" id="tripsFormDeleteBtn" hidden>刪除此旅程</button>
          <span class="trips-form-actions-spacer" aria-hidden="true"></span>
          <button type="button" class="trips-btn-secondary" id="tripsFormDuplicateBtn" hidden>複製為新行程</button>
          <button type="button" class="trips-btn-secondary" data-close-sheet="tripsFormSheet">取消</button>
          <button type="button" class="trips-btn-primary" id="tripsFormSaveBtn">建立並開始排程</button>
        </div>
      </div>
    </div>

    <!-- Sheet 2: 透過邀請碼加入旅程 -->
    <div class="trips-sheet-backdrop" id="tripsJoinSheet">
      <div class="trips-sheet" role="dialog" aria-modal="true" aria-label="透過邀請碼加入旅程">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header">
          <h3>透過邀請碼加入</h3>
          <button type="button" class="trips-soft-btn" data-close-sheet="tripsJoinSheet">關閉</button>
        </div>
        <div class="trips-hint">貼上朋友傳來的專屬旅程邀請碼（<code>trip-v1:...</code>），這趟旅程會獨立出現在你的旅程列表中。</div>
        <label class="trips-field">你的顯示暱稱
          <input type="text" id="tripsJoinNameInput" class="trips-input" maxlength="30" />
        </label>
        <label class="trips-field">旅程邀請碼
          <input type="text" id="tripsJoinCodeInput" class="trips-input" placeholder="貼上 trip-v1:... 邀請碼" />
        </label>
        <div class="trips-input-row" style="justify-content:flex-end;">
          <button type="button" class="trips-btn-secondary" data-close-sheet="tripsJoinSheet">取消</button>
          <button type="button" class="trips-btn-primary" id="tripsJoinSubmitBtn">加入旅程</button>
        </div>
      </div>
    </div>

    <!-- Sheet 3: 搜尋與新增景點 -->
    <div class="trips-sheet-backdrop" id="tripsSearchSheet">
      <div class="trips-sheet" role="dialog" aria-modal="true" aria-label="搜尋並新增景點">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header">
          <h3>新增景點</h3>
          <button type="button" class="trips-soft-btn" data-close-sheet="tripsSearchSheet">關閉</button>
        </div>
        <div class="trips-hint">輸入店名、景點或貼上 Google 地圖分享連結，按「搜尋」即查詢。</div>
        <div class="trips-input-row">
          <input type="text" id="tripsSearchInput" class="trips-input" placeholder="例：台北101、阜杭豆漿、或貼 Google 連結" />
          <button type="button" class="trips-btn-primary" id="tripsSearchSubmitBtn">搜尋</button>
        </div>
        <div class="trips-ocr-shortcut-row">
          <span>有別人的行程截圖或紙本？</span>
          <button type="button" class="app-btn app-btn-secondary app-btn-sm app-btn-pill" id="tripsSearchOpenOcrBtn">掃圖匯入行程</button>
        </div>
        <div id="tripsSearchResults" style="display:flex;flex-direction:column;gap:8px;"></div>
      </div>
    </div>

    <!-- Sheet 3B: 掃圖辨識並預覽匯入行程 -->
    <div class="trips-sheet-backdrop" id="tripsOcrImportSheet">
      <div class="trips-sheet trips-ocr-sheet" role="dialog" aria-modal="true" aria-label="掃圖辨識匯入行程">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header">
          <h3>掃圖匯入行程</h3>
          <button type="button" class="btn-modal-close" id="tripsOcrCloseBtn" aria-label="關閉">✕</button>
        </div>
        <input type="file" id="tripsOcrCameraInput" accept="image/*" capture="environment" hidden />
        <input type="file" id="tripsOcrAlbumInput" accept="image/*" hidden />

        <!-- Stage 1: 選擇圖片來源 -->
        <div id="tripsOcrPickStage" class="trips-ocr-stage">
          <div class="trips-hint">拍攝別人的行程表、手寫筆記，或選擇手機裡的截圖，AI 會自動擷取景點、時間與天數，並先讓你預覽確認再加入行程。</div>
          <div id="tripsOcrConsentBox" class="trips-ocr-consent-box" hidden>
            <strong>雲端圖片辨識說明</strong>
            <p>圖片會傳送至雲端 AI 服務（Meta AI）以擷取行程文字與景點；後端不儲存你的照片，辨識結果加入前都可自由修改或取消。</p>
          </div>
          <div class="trips-ocr-pick-actions">
            <button type="button" class="app-btn app-btn-primary app-btn-block" id="tripsOcrTakePhotoBtn">拍攝行程照片</button>
            <button type="button" class="app-btn app-btn-secondary app-btn-block" id="tripsOcrPickAlbumBtn">從相簿選擇截圖</button>
          </div>
        </div>

        <!-- Stage 2: 上傳辨識中 -->
        <div id="tripsOcrLoadingStage" class="trips-ocr-stage" hidden>
          <div class="trips-ocr-loading-card">
            <img id="tripsOcrThumb" class="trips-ocr-thumb" alt="待辨識行程預覽" hidden />
            <div class="trips-ocr-loading-row">
              <span class="app-btn-spinner" aria-hidden="true"></span>
              <span id="tripsOcrLoadingText">正在辨識圖片中的行程…</span>
            </div>
          </div>
          <button type="button" class="app-btn app-btn-secondary app-btn-block" id="tripsOcrCancelBtn">取消辨識</button>
        </div>

        <!-- Stage 3: 預覽確認與補搜 -->
        <div id="tripsOcrPreviewStage" class="trips-ocr-stage" hidden>
          <div class="trips-ocr-summary-bar">
            <span id="tripsOcrSummaryText">辨識完成</span>
            <span class="trips-ocr-region-pill" id="tripsOcrRegionPill" hidden></span>
          </div>
          <div class="trips-ocr-mode-seg" id="tripsOcrModeSeg" role="group" aria-label="匯入天數分配方式" hidden>
            <button type="button" class="trips-mode-btn active" data-ocr-mode="current" id="tripsOcrModeCurrentBtn">全部加入本日</button>
            <button type="button" class="trips-mode-btn" data-ocr-mode="by-day" id="tripsOcrModeByDayBtn">依天數分配</button>
          </div>
          <div id="tripsOcrHotelBar" class="trips-ocr-hotel-bar" hidden>
            <div class="trips-ocr-hotel-head">
              <strong id="tripsOcrHotelTitle">一鍵套用本次住宿</strong>
              <span id="tripsOcrHotelApplied" class="trips-ocr-hotel-applied" hidden></span>
            </div>
            <div class="trips-input-row">
              <input type="text" id="tripsOcrHotelInput" class="trips-input" placeholder="輸入飯店名稱或貼 Google 連結，套用至全部住宿列" />
              <button type="button" class="app-btn app-btn-secondary app-btn-sm" id="tripsOcrHotelSearchBtn">搜尋</button>
            </div>
            <div id="tripsOcrHotelResults" class="trips-ocr-fix-results"></div>
          </div>
          <div id="tripsOcrPreviewList" class="trips-ocr-preview-list"></div>
          <div class="trips-ocr-footer-actions">
            <button type="button" class="app-btn app-btn-secondary" id="tripsOcrRescanBtn">重新選圖</button>
            <button type="button" class="app-btn app-btn-primary" id="tripsOcrConfirmBtn" disabled>加入所選景點 (0)</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Sheet 4: 編輯單一景點（含跨天搬移＋快速停留時間膠囊） -->
    <div class="trips-sheet-backdrop" id="tripsEditStopSheet">
      <div class="trips-sheet" role="dialog" aria-modal="true" aria-label="編輯景點">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header">
          <h3>編輯景點細節</h3>
          <button type="button" class="trips-soft-btn" data-close-sheet="tripsEditStopSheet">關閉</button>
        </div>
        <div class="trips-field">
          <span>地點</span>
          <div class="trips-input-row">
            <input type="text" id="tripsEditName" class="trips-input" maxlength="120" placeholder="輸入地點名稱或貼上 Google 連結" />
            <button type="button" class="trips-soft-btn" id="tripsEditPlaceSearchBtn" style="white-space:nowrap;">搜尋</button>
          </div>
          <div id="tripsEditPlaceResults" class="trips-edit-place-results"></div>
        </div>
        <div class="trips-field">
          <span>抵達時間（選填，留空則依路線自動推算）</span>
          <div class="trips-input-row">
            <input type="time" id="tripsEditArriveTime" class="trips-input" />
            <button type="button" class="trips-soft-btn" id="tripsEditClearArriveBtn" style="white-space:nowrap;">自動推算</button>
          </div>
        </div>
        <div class="trips-field">
          <span>停留時間（分鐘）</span>
          <div class="trips-stay-row">
            <input type="number" id="tripsEditStay" class="trips-input" min="5" max="1440" step="5" />
            <div class="trips-stay-chips" id="tripsStayChips">
              <button type="button" class="trips-stay-chip" data-stay-min="30">30 分</button>
              <button type="button" class="trips-stay-chip" data-stay-min="60">60 分</button>
              <button type="button" class="trips-stay-chip" data-stay-min="90">90 分</button>
              <button type="button" class="trips-stay-chip" data-stay-min="120">2 小時</button>
              <button type="button" class="trips-stay-chip" data-stay-min="180">3 小時</button>
            </div>
          </div>
        </div>
        <label class="trips-field">移至第幾天
          <select id="tripsEditDaySelect" class="trips-select"></select>
        </label>
        <div class="trips-field" id="tripsEditTransitPrefField">
          <span>大眾運輸交通工具（前往此景點）</span>
          <div class="trips-stay-chips trips-transit-pref-chips" id="tripsTransitPrefChips">
            <button type="button" class="trips-stay-chip" data-transit-pref="">預設</button>
            <button type="button" class="trips-stay-chip" data-transit-pref="subway">捷運</button>
            <button type="button" class="trips-stay-chip" data-transit-pref="train">台鐵</button>
            <button type="button" class="trips-stay-chip" data-transit-pref="hsr">高鐵</button>
            <button type="button" class="trips-stay-chip" data-transit-pref="bus">公車／客運</button>
          </div>
          <div class="trips-hint" id="tripsEditTransitPrefHint" style="font-size:12.5px;">僅影響前往此景點的大眾運輸路線，不會改動預設交通工具。</div>
        </div>
        <label class="trips-field">備註（訂位編號、必吃、門票等）<textarea id="tripsEditNote" class="trips-textarea" maxlength="500" placeholder="選填備註…"></textarea></label>
        <div class="trips-input-row" style="justify-content:flex-end;">
          <button type="button" class="trips-btn-secondary" data-close-sheet="tripsEditStopSheet">取消</button>
          <button type="button" class="trips-btn-primary" id="tripsEditSaveBtn">儲存變更</button>
        </div>
      </div>
    </div>

    <!-- Sheet 5: 單一旅程獨立邀請與成員管理 -->
    <div class="trips-sheet-backdrop" id="tripsInviteSheet">
      <div class="trips-sheet" role="dialog" aria-modal="true" aria-label="本行程獨立邀請管理">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header">
          <h3>本旅程獨立邀請</h3>
          <button type="button" class="trips-soft-btn" data-close-sheet="tripsInviteSheet">關閉</button>
        </div>
        <div id="tripsInviteBody" style="display:flex;flex-direction:column;gap:10px;"></div>
      </div>
    </div>

    <!-- Sheet 6: 從花間時光匯入物品至行前清單 -->
    <div class="trips-sheet-backdrop" id="tripsImportItemsSheet">
      <div class="trips-sheet" role="dialog" aria-modal="true" aria-label="從花間時光匯入物品">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header">
          <h3>從花間時光匯入物品</h3>
          <button type="button" class="trips-soft-btn" data-close-sheet="tripsImportItemsSheet">完成</button>
        </div>
        <div class="trips-hint">點選要帶出門的花間時光物品，加入後會自動顯示效期與旅途中到期提醒。</div>
        <input type="text" id="tripsImportSearchInput" class="trips-input" placeholder="搜尋物品名稱或分類…" />
        <div class="trips-stay-chips" id="tripsImportFilters">
          <button type="button" class="trips-import-filter active" data-import-filter="all">全部</button>
          <button type="button" class="trips-import-filter" data-import-filter="pending">待用物品</button>
          <button type="button" class="trips-import-filter" data-import-filter="expiring">近期到期</button>
          <button type="button" class="trips-import-filter" data-import-filter="travel">藥品／保養／票券</button>
        </div>
        <div class="trips-import-list" id="tripsImportList"></div>
      </div>
    </div>

    <!-- Sheet 7: 新增 / 編輯預訂資訊（機票、飯店、票券、租車、備忘） -->
    <div class="trips-sheet-backdrop" id="tripsBookingSheet">
      <div class="trips-sheet" role="dialog" aria-modal="true" aria-label="編輯預訂資訊">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header">
          <h3 id="tripsBookingSheetTitle">新增預訂資訊</h3>
          <button type="button" class="trips-soft-btn" data-close-sheet="tripsBookingSheet">關閉</button>
        </div>
        <div class="trips-field">
          <span>類型</span>
          <div class="trips-stay-chips" id="tripsBookingTypePills">
            <button type="button" class="trips-type-pill active" data-booking-type="flight">機票／交通</button>
            <button type="button" class="trips-type-pill" data-booking-type="hotel">住宿飯店</button>
            <button type="button" class="trips-type-pill" data-booking-type="ticket">門票／預約</button>
            <button type="button" class="trips-type-pill" data-booking-type="car">租車／接送</button>
            <button type="button" class="trips-type-pill" data-booking-type="other">其他備忘</button>
          </div>
        </div>
        <label class="trips-field">標題<input type="text" id="tripsBookingTitle" class="trips-input" maxlength="120" placeholder="例：長榮 BR198 去程、東京新宿格拉斯麗飯店" /></label>
        <label class="trips-field">訂位／訂單編號（選填）<input type="text" id="tripsBookingCode" class="trips-input" maxlength="80" placeholder="例：ABC123、AGODA-998811" /></label>
        <label class="trips-field">日期／時間（選填）<input type="text" id="tripsBookingDateTime" class="trips-input" maxlength="60" placeholder="例：3/6 08:50 起飛、15:00 Check-in" /></label>
        <label class="trips-field">地點／航廈／地址（選填）<input type="text" id="tripsBookingLocation" class="trips-input" maxlength="200" placeholder="例：桃園機場第二航廈、新宿區歌舞伎町" /></label>
        <label class="trips-field">備註（選填）<textarea id="tripsBookingNote" class="trips-textarea" maxlength="400" placeholder="行李額度、退房規定、取票方式等…"></textarea></label>
        <div class="trips-input-row" style="justify-content:flex-end;">
          <button type="button" class="trips-btn-secondary" data-close-sheet="tripsBookingSheet">取消</button>
          <button type="button" class="trips-btn-primary" id="tripsBookingSaveBtn">儲存預訂</button>
        </div>
      </div>
    </div>

    <!-- Sheet 8: 管理行程天數（調整第幾天順序、刪除指定天數、新增一天） -->
    <div class="trips-sheet-backdrop" id="tripsDaysSheet">
      <div class="trips-sheet" role="dialog" aria-modal="true" aria-label="管理行程天數">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header">
          <h3>編輯行程天數</h3>
          <button type="button" class="trips-soft-btn" data-close-sheet="tripsDaysSheet">完成</button>
        </div>
        <div class="trips-hint">可上下對調天數順序（例如將 Day 1 移至 Day 2）或刪除不需要的天數，最多支援 30 天。</div>
        <div class="trips-days-manage-list" id="tripsDaysManageList"></div>
        <div class="trips-input-row" style="justify-content:space-between;padding-top:6px;border-top:1px solid var(--ios-border);">
          <span class="trips-hint" id="tripsDaysCountHint">目前 2 / 30 天</span>
          <button type="button" class="trips-btn-primary" id="tripsManageAddDayBtn">＋ 新增一天</button>
        </div>
      </div>
    </div>

    <!-- Sheet 9: Apple 裝置導航地圖選擇與偏好設定 -->
    <div class="trips-sheet-backdrop" id="tripsNavSheet">
      <div class="trips-sheet" role="dialog" aria-modal="true" aria-label="導航地圖設定與選擇">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header">
          <h3 id="tripsNavSheetTitle">選擇導航地圖</h3>
          <button type="button" class="trips-soft-btn" data-close-sheet="tripsNavSheet">關閉</button>
        </div>
        <div id="tripsNavLaunchSection" hidden>
          <div class="trips-hint" id="tripsNavLaunchHint">請選擇要開啟的外部導航 App（不影響內建地圖與路線計算）。</div>
          <div class="trips-nav-choice-list">
            <a class="trips-nav-choice-btn gmap" id="tripsNavGoogleLink" href="#" target="_blank" rel="noopener noreferrer">
              <span class="trips-nav-choice-main" id="tripsNavGoogleLabel">Google 地圖</span>
              <span class="trips-nav-choice-sub" id="tripsNavGoogleSub">開啟 Google 地圖導航</span>
            </a>
            <a class="trips-nav-choice-btn apple" id="tripsNavAppleLink" href="#" target="_blank" rel="noopener noreferrer">
              <span class="trips-nav-choice-main" id="tripsNavAppleLabel">Apple 地圖</span>
              <span class="trips-nav-choice-sub" id="tripsNavAppleSub">開啟 Apple 內建地圖導航</span>
            </a>
          </div>
        </div>
        <div class="trips-nav-pref-block">
          <div class="trips-nav-pref-label">Apple 裝置預設導航偏好</div>
          <div class="trips-mode-seg trips-nav-pref-seg" id="tripsNavPrefSeg" role="group" aria-label="預設導航地圖">
            <button type="button" class="trips-mode-btn" data-nav-pref="ask">每次詢問</button>
            <button type="button" class="trips-mode-btn" data-nav-pref="google">Google 地圖</button>
            <button type="button" class="trips-mode-btn" data-nav-pref="apple">Apple 地圖</button>
          </div>
          <div class="trips-hint" style="margin-top:6px;">僅切換點擊外部導航時開啟的 App；3 個以上景點的多點路線在 Apple 裝置會保留選單讓您選擇。</div>
        </div>
      </div>
    </div>

    <!-- Sheet 10: 旅程日期區間選擇器（高鐵 / Agoda 風格，單一視窗連點起訖日期） -->
    <div class="trips-sheet-backdrop trips-drp-backdrop" id="tripsDateRangeSheet">
      <div class="trips-sheet trips-drp-sheet" role="dialog" aria-modal="true" aria-label="選擇旅程日期">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header trips-drp-header">
          <h3>選擇日期</h3>
          <button type="button" class="trips-soft-btn" data-close-sheet="tripsDateRangeSheet">關閉</button>
        </div>
        <div class="trips-drp-tabs" id="tripsDrpSummary">
          <div class="trips-drp-tab" id="tripsDrpStartSummary">
            <span class="trips-drp-tab-label">出發日期</span>
            <strong class="trips-drp-tab-val is-placeholder" id="tripsDrpStartVal">請選擇</strong>
          </div>
          <div class="trips-drp-tab-sep" aria-hidden="true">
            <span class="trips-drp-tab-nights" id="tripsDrpNightsPill" hidden></span>
            <span class="trips-drp-tab-arrow">→</span>
          </div>
          <div class="trips-drp-tab" id="tripsDrpEndSummary">
            <span class="trips-drp-tab-label">結束日期</span>
            <strong class="trips-drp-tab-val is-placeholder" id="tripsDrpEndVal">請選擇</strong>
          </div>
        </div>
        <div class="trips-drp-weekdays" aria-hidden="true">
          <span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span>
        </div>
        <div class="trips-drp-months" id="tripsDrpMonths" role="region" aria-label="月份日曆"></div>
        <div class="trips-drp-footer">
          <button type="button" class="trips-drp-clear-btn" id="tripsDrpClearBtn">清除</button>
          <button type="button" class="trips-btn-primary trips-drp-confirm-btn" id="tripsDrpConfirmBtn">確認</button>
        </div>
      </div>
    </div>

    <!-- Sheet 11: 活動詳情（極簡資訊＋官方活動連結來源） -->
    <div class="trips-sheet-backdrop" id="tripsEventDetailSheet">
      <div class="trips-sheet" role="dialog" aria-modal="true" aria-label="活動詳情">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header">
          <h3 id="tripsEventDetailTitle">活動詳情</h3>
          <button type="button" class="trips-soft-btn" data-close-sheet="tripsEventDetailSheet">關閉</button>
        </div>
        <div id="tripsEventDetailBody" class="trips-event-detail-body"></div>
      </div>
    </div>

    <!-- Sheet 12: 加入活動至行程（智慧順路插入順序＋選填同步預訂資訊） -->
    <div class="trips-sheet-backdrop" id="tripsAddEventSheet">
      <div class="trips-sheet" role="dialog" aria-modal="true" aria-label="加入活動至行程">
        <div class="trips-sheet-handle"></div>
        <div class="trips-sheet-header">
          <h3 id="tripsAddEventTitle">加入活動</h3>
          <button type="button" class="trips-soft-btn" data-close-sheet="tripsAddEventSheet">關閉</button>
        </div>
        <div id="tripsAddEventBody" class="trips-event-detail-body"></div>
      </div>
    </div>

    <!-- 非打斷式輕量提示條（新增景點後背景查到同期活動時浮出） -->
    <div class="trips-event-snackbar" id="tripsEventSnackbar" role="status" aria-live="polite" hidden>
      <div class="trips-event-snackbar-text" id="tripsEventSnackbarText"></div>
      <div class="trips-event-snackbar-actions">
        <button type="button" class="trips-event-snackbar-btn primary" id="tripsEventSnackbarViewBtn">查看</button>
        <button type="button" class="trips-event-snackbar-btn" id="tripsEventSnackbarCloseBtn" aria-label="關閉提示">關閉</button>
      </div>
    </div>
  `;
  document.body.appendChild(sheetsHost);

  const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const sheetCloseTimers = new Map();
  const lockedSheetIds = new Set();
  let isRouteLoading = false;
  let pendingStopMotion = null; // { [stopId]: cls }
  let pendingDayMotion = ''; // 'is-day-next' | 'is-day-prev'
  let pendingNewDayIdx = -1;
  let animateListCardsOnce = true;
  let confirmDeleteStopId = '';
  let confirmDeleteTimer = null;
  const deletingStopIds = new Set();

  function clearConfirmDelete() {
    if (confirmDeleteTimer) { clearTimeout(confirmDeleteTimer); confirmDeleteTimer = null; }
    if (!confirmDeleteStopId) return;
    confirmDeleteStopId = '';
    document.querySelectorAll('#tripsTimeline [data-stop-act="del"].confirm-active').forEach((el) => {
      el.classList.remove('confirm-active');
      el.textContent = '刪除';
    });
  }

  document.addEventListener('click', (e) => {
    if (confirmDeleteStopId && !e.target.closest('[data-stop-act="del"]')) {
      clearConfirmDelete();
    }
  });

  // 合併連續的步行轉彎步驟成單一總步行時間（避免 Google Routes 每個轉彎都顯示一次「🚶 1分」）
  function summarizeTransitStepsForDisplay(steps) {
    const merged = [];
    let walkSec = 0;
    let walkFallbackMin = 0;
    let walkHasSec = false;
    let walkIndices = [];

    const flushWalk = () => {
      if (!walkIndices.length) return;
      const mins = walkHasSec ? Math.max(1, Math.round(walkSec / 60)) : Math.max(1, walkFallbackMin);
      merged.push({ kind: 'walk', durationMin: mins, stepIndices: walkIndices });
      walkSec = 0;
      walkFallbackMin = 0;
      walkHasSec = false;
      walkIndices = [];
    };

    (steps || []).forEach((st, idx) => {
      if (st.travelMode === 'TRANSIT' && st.lineName) {
        flushWalk();
        merged.push({ kind: 'transit', step: st, stepIndices: [idx] });
      } else {
        walkIndices.push(idx);
        if (Number.isFinite(st.durationSec) && st.durationSec > 0) {
          walkSec += st.durationSec;
          walkHasSec = true;
        } else {
          walkFallbackMin += Math.max(1, Number(st.durationMin) || 1);
        }
      }
    });
    flushWalk();
    return merged;
  }

  function triggerTransientClass(el, cls, ms = 320) {
    if (!el || prefersReducedMotion()) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), ms);
  }

  function resetSheetTransform(el) {
    const sheet = el?.querySelector('.trips-sheet');
    if (!sheet) return;
    sheet.classList.remove('trips-sheet-gesture', 'trips-sheet-dragging');
    sheet.style.transform = '';
    sheet.style.transition = '';
    el.style.backgroundColor = '';
  }

  function openSheet(id) {
    clearConfirmDelete();
    const el = document.getElementById(id);
    if (!el) return;
    const prevTimer = sheetCloseTimers.get(id);
    if (prevTimer) {
      clearTimeout(prevTimer);
      sheetCloseTimers.delete(id);
    }
    resetSheetTransform(el);
    el.classList.remove('is-closing');
    el.classList.add('open');
    if (!lockedSheetIds.has(id)) {
      lockedSheetIds.add(id);
      app.lockOverlay?.();
    }
  }

  function closeSheet(id, fromDragY = 0) {
    if (id === 'tripsOcrImportSheet' && (ocrImportState.stage === 'loading' || ocrImportState.submitting)) return;
    if (id === 'tripsOcrImportSheet') resetOcrImportState();
    const el = document.getElementById(id);
    if (!el || !el.classList.contains('open')) return;
    const releaseOverlayOnce = () => {
      if (lockedSheetIds.delete(id)) {
        app.unlockOverlay?.();
      }
    };
    const finalize = () => {
      sheetCloseTimers.delete(id);
      el.classList.remove('open', 'is-closing');
      resetSheetTransform(el);
      releaseOverlayOnce();
    };
    if (prefersReducedMotion()) {
      finalize();
      return;
    }
    el.classList.remove('open');
    el.classList.add('is-closing');
    releaseOverlayOnce();
    const sheet = el.querySelector('.trips-sheet');
    if (sheet && fromDragY > 0) {
      sheet.classList.add('trips-sheet-gesture');
      sheet.classList.remove('trips-sheet-dragging');
      const exitY = Math.max(sheet.offsetHeight, 360) + 32;
      sheet.style.transition = 'transform 160ms cubic-bezier(.4, 0, 1, 1)';
      sheet.style.transform = `translateY(${exitY}px)`;
    }
    const timer = setTimeout(finalize, 165);
    sheetCloseTimers.set(id, timer);
  }

  // Bottom Sheet 下拉手勢關閉（比照主頁 sheet-gestures.js 門檻：>64px 或 >24px 且速度 >0.45px/ms）
  function bindTripsSheetGesture(backdrop) {
    const sheet = backdrop.querySelector('.trips-sheet');
    if (!sheet) return;
    let drag = null;
    const interactiveSel = 'button, [role="button"], a, input, select, textarea, label';

    function startDrag(clientX, clientY, timeStamp, target, kind, id) {
      if (!backdrop.classList.contains('open') || backdrop.classList.contains('is-closing')) return;
      if (backdrop.id === 'tripsOcrImportSheet' && (ocrImportState.stage === 'loading' || ocrImportState.submitting)) return;
      if (target.closest(interactiveSel)) return;
      const scrollArea = target.closest('.trips-drp-months, .trips-ocr-preview-list');
      if (scrollArea && scrollArea.scrollTop > 0) return;
      const onHandleOrHeader = !!target.closest('.trips-sheet-handle, .trips-sheet-header');
      const eligible = onHandleOrHeader || (scrollArea ? scrollArea.scrollTop <= 0 : sheet.scrollTop <= 0);
      if (!eligible) return;
      drag = { kind, id, startX: clientX, startY: clientY, lastY: clientY, lastTime: timeStamp, dy: 0, velocity: 0, active: false };
    }

    function moveDrag(clientX, clientY, timeStamp, ev) {
      if (!drag) return;
      const dx = clientX - drag.startX;
      const dy = clientY - drag.startY;
      if (!drag.active) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 5) return;
        if (dy <= Math.abs(dx)) { drag = null; return; }
        drag.active = true;
        sheet.classList.add('trips-sheet-gesture', 'trips-sheet-dragging');
        sheet.style.transition = 'none';
      }
      if (ev.cancelable) ev.preventDefault();
      const dt = timeStamp - drag.lastTime;
      if (dt > 0) drag.velocity = (clientY - drag.lastY) / dt;
      drag.lastY = clientY;
      drag.lastTime = timeStamp;
      drag.dy = Math.max(0, dy);
      sheet.style.transform = `translateY(${drag.dy}px)`;
      const fade = Math.max(0.14, 0.56 * (1 - drag.dy / 360));
      backdrop.style.backgroundColor = `rgba(0, 0, 0, ${fade.toFixed(3)})`;
    }

    function endDrag(timeStamp, cancelled = false) {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (!d.active) return;
      const velocity = timeStamp - d.lastTime <= 100 ? d.velocity : 0;
      if (!cancelled && (d.dy > 64 || (d.dy > 24 && velocity > 0.45))) {
        closeSheet(backdrop.id, d.dy);
        return;
      }
      sheet.classList.remove('trips-sheet-dragging');
      backdrop.style.backgroundColor = '';
      sheet.style.transition = prefersReducedMotion() ? 'none' : 'transform 200ms cubic-bezier(0.32, 0.72, 0, 1)';
      sheet.style.transform = 'translateY(0px)';
      setTimeout(() => {
        if (backdrop.classList.contains('open') && !backdrop.classList.contains('is-closing')) {
          sheet.style.transition = '';
        }
      }, 210);
    }

    sheet.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) { endDrag(e.timeStamp, true); return; }
      const t = e.touches[0];
      startDrag(t.clientX, t.clientY, e.timeStamp, e.target, 'touch', t.identifier);
    }, { passive: true });
    sheet.addEventListener('touchmove', (e) => {
      if (drag?.kind !== 'touch') return;
      const t = [...e.touches].find((pt) => pt.identifier === drag.id);
      if (t) moveDrag(t.clientX, t.clientY, e.timeStamp, e);
    }, { passive: false });
    sheet.addEventListener('touchend', (e) => { if (drag?.kind === 'touch') endDrag(e.timeStamp); }, { passive: true });
    sheet.addEventListener('touchcancel', (e) => { if (drag?.kind === 'touch') endDrag(e.timeStamp, true); }, { passive: true });

    const onWindowPointerMove = (e) => {
      if (drag?.kind === 'pointer' && drag.id === e.pointerId) moveDrag(e.clientX, e.clientY, e.timeStamp, e);
    };
    const onWindowPointerUp = (e) => {
      if (drag?.kind === 'pointer' && drag.id === e.pointerId) {
        detachWindowPointer();
        endDrag(e.timeStamp);
      }
    };
    const onWindowPointerCancel = (e) => {
      if (drag?.kind === 'pointer' && drag.id === e.pointerId) {
        detachWindowPointer();
        endDrag(e.timeStamp, true);
      }
    };
    const detachWindowPointer = () => {
      window.removeEventListener('pointermove', onWindowPointerMove, { passive: false });
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
    };
    sheet.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || !e.isPrimary || e.button !== 0) return;
      startDrag(e.clientX, e.clientY, e.timeStamp, e.target, 'pointer', e.pointerId);
      if (drag?.kind === 'pointer') {
        detachWindowPointer();
        window.addEventListener('pointermove', onWindowPointerMove, { passive: false });
        window.addEventListener('pointerup', onWindowPointerUp);
        window.addEventListener('pointercancel', onWindowPointerCancel);
      }
    });
  }

  sheetsHost.querySelectorAll('[data-close-sheet]').forEach((btn) => {
    btn.addEventListener('click', () => closeSheet(btn.dataset.closeSheet));
  });
  sheetsHost.querySelectorAll('.trips-sheet-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => { if (e.target === bg) closeSheet(bg.id); });
    bindTripsSheetGesture(bg);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const openSheets = [...sheetsHost.querySelectorAll('.trips-sheet-backdrop.open:not(.is-closing)')];
    const top = openSheets.at(-1);
    if (top) closeSheet(top.id);
  });

  function setPickMode(next) {
    const nextVal = typeof next === 'boolean' ? next : !pickOnMapMode;
    if (nextVal && isTripEnded(getActiveTrip())) {
      pickOnMapMode = false;
    } else {
      pickOnMapMode = nextVal;
    }
    if (pickOnMapMode && allDaysOverview) {
      allDaysOverview = false;
      overviewReqSeq++;
      updateAllDaysOverviewUi();
      computeRouteAndRender(false);
    }
    document.getElementById('tripsPickMapBtn')?.classList.toggle('active', pickOnMapMode);
    const banner = document.getElementById('tripsPickBanner');
    if (banner) banner.hidden = !pickOnMapMode;
    if (map) {
      const cursor = pickOnMapMode ? 'crosshair' : '';
      if (typeof map.setCursor === 'function') map.setCursor(cursor);
      else map.getContainer().style.cursor = cursor;
    }
  }

  function updateSubTabBadges(trip = getActiveTrip()) {
    if (!trip) return;
    ensureTripCollections(trip);
    const scBadge = document.getElementById('tripsScheduleBadge');
    if (scBadge) {
      const stopCount = (trip.data.days || []).reduce((acc, d) => acc + (d.stops || []).length, 0);
      scBadge.textContent = String(stopCount);
    }
    const ck = trip.data.checklist || [];
    const bk = trip.data.bookings || [];
    const ckBadge = document.getElementById('tripsChecklistBadge');
    if (ckBadge) {
      const done = ck.filter((x) => x.checked).length;
      ckBadge.textContent = ck.length ? `${done}/${ck.length}` : '0';
    }
    const bkBadge = document.getElementById('tripsBookingsBadge');
    if (bkBadge) bkBadge.textContent = String(bk.length);
  }

  function switchDetailSubTab(tab, animate = true) {
    if (!['schedule', 'events', 'checklist', 'bookings'].includes(tab)) tab = 'schedule';
    if (tab === 'events' && isTripEnded(getActiveTrip())) tab = 'schedule';
    detailSubTab = tab;
    clearConfirmDelete();
    document.querySelectorAll('#tripsSubTabs [data-subtab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.subtab === tab);
    });
    const sharedMapArea = document.getElementById('tripsSharedMapArea');
    const showSharedMap = tab === 'schedule' || tab === 'events';
    if (sharedMapArea) sharedMapArea.hidden = !showSharedMap;
    if (!showSharedMap) {
      unpinMapCard();
      setPickMode(false);
    }
    resetScheduleScrollEffects(document.getElementById('tripsPanelSchedule'));
    resetScheduleScrollEffects(document.getElementById('tripsPanelEvents'));
    const panels = {
      schedule: document.getElementById('tripsPanelSchedule'),
      events: document.getElementById('tripsPanelEvents'),
      checklist: document.getElementById('tripsPanelChecklist'),
      bookings: document.getElementById('tripsPanelBookings')
    };
    for (const [key, el] of Object.entries(panels)) {
      if (!el) continue;
      const show = key === tab;
      el.hidden = !show;
      if (show && animate) triggerTransientClass(el, 'is-panel-in', 240);
    }
    if (tab === 'schedule') {
      clearEventPreviewOnMap();
      setShowEventPins(false);
      setTimeout(() => { map?.invalidateSize({ animate: false, pan: false }); renderMarkers(false); renderEventMarkersOnMap(); syncPinnedMapPosition(); notifyLayoutHeight(); }, 100);
    } else if (tab === 'events') {
      setPickMode(false);
      hideEventSnackbar();
      setShowEventPins(true);
      renderEventsPanel();
      ensureNearbyEventsForActiveDay();
      setTimeout(() => { map?.invalidateSize({ animate: false, pan: false }); renderMarkers(false); renderEventMarkersOnMap(); syncPinnedMapPosition(); notifyLayoutHeight(); }, 100);
    } else if (tab === 'checklist') {
      renderChecklistPanel();
    } else if (tab === 'bookings') {
      renderBookingsPanel();
    }
    notifyLayoutHeight();
  }

  // =========================================================================
  // 視圖切換：List <-> Detail
  // =========================================================================
  function openTripDetail(localId) {
    const target = getTripById(localId);
    if (!target) return;
    ensureTripCollections(target);
    store.activeTripId = target.localId;
    activeDayIndex = 0;
    activeStopId = null;
    viewMode = 'detail';
    persistStore();
    document.getElementById('tripsListView').style.display = 'none';
    const detailView = document.getElementById('tripsDetailView');
    detailView.style.display = 'flex';
    triggerTransientClass(detailView, 'is-view-forward', 260);
    ensureMapReady();
    if (mapsGoogleConfigured === null) fetchMapsConfig();
    nearbyEventsState.selectedCity = '';
    nearbyEventsState.events = [];
    allDaysOverview = false;
    overviewReqSeq++;
    updateAllDaysOverviewUi();
    clearEventPreviewOnMap();
    hideEventSnackbar();
    switchDetailSubTab('schedule', false);
    renderDetailHeader();
    computeRouteAndRender(true);
    ensureNearbyEventsForActiveDay();
    setTimeout(() => { map?.invalidateSize({ animate: false, pan: false }); renderMarkers(true); renderEventMarkersOnMap(); notifyLayoutHeight(); }, 180);
    if (target.cloud) {
      pullTripFromCloud(target, true);
      if (isTripEnded(target)) closeLiveSocket();
      else connectLiveSocketIfActive();
    } else {
      closeLiveSocket();
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function backToTripsList() {
    clearConfirmDelete();
    hideEventSnackbar();
    clearEventPreviewOnMap();
    unpinMapCard();
    viewMode = 'list';
    if (routeDebounceTimer) { clearTimeout(routeDebounceTimer); routeDebounceTimer = null; }
    setPickMode(false);
    closeLiveSocket();
    document.getElementById('tripsDetailView').style.display = 'none';
    const listView = document.getElementById('tripsListView');
    listView.style.display = 'flex';
    animateListCardsOnce = true;
    renderListView();
    triggerTransientClass(listView, 'is-view-back', 260);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderCurrentView(fitMap = false) {
    if (viewMode === 'detail' && getActiveTrip()) {
      ensureTripCollections(getActiveTrip());
      document.getElementById('tripsListView').style.display = 'none';
      document.getElementById('tripsDetailView').style.display = 'flex';
      renderDetailHeader();
      if (detailSubTab === 'checklist') renderChecklistPanel();
      else if (detailSubTab === 'bookings') renderBookingsPanel();
      else computeRouteAndRender(fitMap);
    } else {
      viewMode = 'list';
      document.getElementById('tripsDetailView').style.display = 'none';
      document.getElementById('tripsListView').style.display = 'flex';
      renderListView();
    }
  }

  // =========================================================================
  // Level 1 渲染：我的旅程卡片清單
  // =========================================================================
  function renderListView() {
    const listEl = document.getElementById('tripsCardsList');
    if (!listEl) return;

    if (!store.trips.length) {
      listEl.innerHTML = `
        <div class="trips-empty-box">
          <button type="button" class="trips-empty-plus-btn" id="tripsEmptyNewTripBtn" aria-label="新增旅程">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          </button>
          <p class="trips-empty-hint">新增旅程或透過邀請碼加入</p>
        </div>`;
      listEl.querySelector('#tripsEmptyNewTripBtn')?.addEventListener('click', () => openTripFormSheet(''));
      notifyLayoutHeight();
      return;
    }

    const myProfile = getEditorProfile();
    const shouldAnimate = animateListCardsOnce && !prefersReducedMotion();
    animateListCardsOnce = false;

    const activeTrips = [];
    const endedTrips = [];
    for (const trip of store.trips) {
      if (isTripEnded(trip)) endedTrips.push(trip);
      else activeTrips.push(trip);
    }

    const renderTripCardHtml = (trip, idx, ended) => {
      const members = trip.cloud?.members?.length
        ? trip.cloud.members
        : [{ name: myProfile.name, avatar: myProfile.avatar, isOwner: true }];
      const avatarsHtml = members.slice(0, 5).map((m) => renderAvatarCircle(m, trip)).join('') +
        (members.length > 5 ? `<span class="trips-avatar-circle">+${members.length - 5}</span>` : '');
      const dateLine = formatTripDateRange(trip.data);
      const stopCount = (trip.data.days || []).reduce((acc, d) => acc + (d.stops || []).length, 0);
      const delayMs = Math.min(idx * 35, 175);
      const inviteBtnHtml = ended ? '' : `
              <button type="button" class="trips-inline-invite-btn" data-invite-trip="${esc(trip.localId)}" title="邀請旅伴加入此行程" aria-label="邀請旅伴">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="17" y1="11" x2="23" y2="11"/></svg>
              </button>`;

      return `
        <article class="trips-list-card ${ended ? 'is-ended' : ''} ${shouldAnimate ? 'is-entering' : ''}" style="--stagger-delay:${delayMs}ms;" data-open-trip="${esc(trip.localId)}">
          <div class="trips-weather-bg" aria-hidden="true"></div>
          <div class="trips-cover-circle">${renderCoverHtml(trip.data.cover)}</div>
          <div class="trips-list-card-body">
            <div class="trips-list-card-title-row">
              <div class="trips-list-card-title">${esc(trip.data.title)}</div>
              ${ended ? '<span class="trips-ended-badge">已結束</span>' : ''}
            </div>
            <div class="trips-list-card-dates">${esc(dateLine)}${stopCount ? ` · ${stopCount} 個景點` : ''}</div>
            <div class="trips-weather-line" data-trip-weather-line hidden></div>
            <div class="trips-list-avatars-row">
              ${avatarsHtml}${inviteBtnHtml}
            </div>
          </div>
        </article>
      `;
    };

    const activeHtml = activeTrips.length
      ? activeTrips.map((trip, idx) => renderTripCardHtml(trip, idx, false)).join('')
      : `<div class="trips-ended-empty-active">目前沒有進行中或即將出發的旅程</div>`;

    const endedSectionHtml = endedTrips.length ? `
      <section class="trips-ended-section" id="tripsEndedSection">
        <button type="button" class="trips-ended-toggle" id="tripsEndedToggleBtn" aria-expanded="${endedSectionExpanded ? 'true' : 'false'}">
          <span class="trips-ended-toggle-left">
            <span>已結束的旅程</span>
            <span class="trips-ended-count">${endedTrips.length}</span>
          </span>
          <svg class="trips-ended-chevron ${endedSectionExpanded ? 'is-open' : ''}" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
        </button>
        <div class="trips-ended-list" id="tripsEndedList" ${endedSectionExpanded ? '' : 'hidden'}>
          ${endedTrips.map((trip, idx) => renderTripCardHtml(trip, idx, true)).join('')}
        </div>
      </section>
    ` : '';

    listEl.innerHTML = activeHtml + endedSectionHtml;

    listEl.querySelector('#tripsEndedToggleBtn')?.addEventListener('click', () => {
      endedSectionExpanded = !endedSectionExpanded;
      const endedList = listEl.querySelector('#tripsEndedList');
      const toggleBtn = listEl.querySelector('#tripsEndedToggleBtn');
      const chev = toggleBtn?.querySelector('.trips-ended-chevron');
      if (endedList) endedList.hidden = !endedSectionExpanded;
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', endedSectionExpanded ? 'true' : 'false');
      if (chev) chev.classList.toggle('is-open', endedSectionExpanded);
      notifyLayoutHeight();
    });

    listEl.querySelectorAll('[data-open-trip]').forEach((card) => {
      const tObj = store.trips.find((t) => t.localId === card.dataset.openTrip);
      if (tObj) {
        applyTripWeatherToCard(
          card,
          card.querySelector('.trips-weather-bg'),
          card.querySelector('[data-trip-weather-line]'),
          tObj.data
        );
      }
    });

    listEl.querySelectorAll('[data-open-trip]').forEach((card) => {
      let pressTimer = null;
      let startX = 0;
      let startY = 0;
      let activePointerId = null;

      const cancelPress = () => {
        if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
        activePointerId = null;
        card.classList.remove('is-long-pressing');
      };

      card.addEventListener('pointerdown', (e) => {
        if (e.target.closest('[data-invite-trip]')) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        cancelPress();
        activePointerId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        delete card.dataset.longPressFired;
        card.classList.add('is-long-pressing');
        pressTimer = setTimeout(() => {
          pressTimer = null;
          activePointerId = null;
          card.classList.remove('is-long-pressing');
          card.dataset.longPressFired = '1';
          try { navigator.vibrate?.(12); } catch {}
          openTripFormSheet(card.dataset.openTrip);
        }, 460);
      });

      card.addEventListener('pointermove', (e) => {
        if (pressTimer && e.pointerId === activePointerId) {
          if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
            cancelPress();
          }
        }
      });

      card.addEventListener('pointerup', cancelPress);
      card.addEventListener('pointercancel', cancelPress);
      card.addEventListener('pointerleave', cancelPress);
      card.addEventListener('contextmenu', (e) => {
        if (e.target.closest('[data-invite-trip]')) return;
        e.preventDefault();
      });

      card.addEventListener('click', (e) => {
        if (card.dataset.longPressFired === '1') {
          delete card.dataset.longPressFired;
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.target.closest('[data-invite-trip]')) return;
        openTripDetail(card.dataset.openTrip);
      });
    });

    listEl.querySelectorAll('[data-invite-trip]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openInviteSheetForTrip(btn.dataset.inviteTrip);
      });
    });

    notifyLayoutHeight();
  }

  function scrollDayPillIntoView(pillsEl, idx) {
    if (!pillsEl) return;
    const btn = pillsEl.querySelector(`[data-day-idx="${idx}"]`);
    if (!btn) return;
    const targetLeft = Math.max(0, btn.offsetLeft - (pillsEl.clientWidth - btn.offsetWidth) / 2);
    pillsEl.scrollTo({ left: targetLeft, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }

  let tripWeatherRenderSeq = 0;

  function applyTripWeatherToCard(cardEl, bgEl, lineEl, tripData) {
    if (!cardEl || !lineEl || !window.ExpiryWeather) return;
    const seq = ++tripWeatherRenderSeq;
    cardEl.dataset.wxSeq = String(seq);

    const resetNeutral = (hintText = '') => {
      cardEl.removeAttribute('data-weather-theme');
      if (bgEl) { bgEl.innerHTML = ''; bgEl.dataset.scene = ''; }
      if (hintText) {
        lineEl.hidden = false;
        lineEl.className = 'trips-weather-line is-hint';
        lineEl.textContent = hintText;
      } else {
        lineEl.hidden = true;
        lineEl.textContent = '';
      }
    };

    const quick = window.ExpiryWeather.evaluateTripWeatherTarget(tripData);
    if (quick.status === 'ended' || quick.status === 'undated') {
      resetNeutral('');
      return;
    }
    if (quick.status === 'far' || quick.status === 'no-spot') {
      resetNeutral(quick.message);
      return;
    }

    window.ExpiryWeather.resolveTripCardWeather(tripData).then((res) => {
      if (!cardEl.isConnected || cardEl.dataset.wxSeq !== String(seq)) return;
      if (!res || res.status === 'ended' || res.status === 'undated' || res.status === 'unavailable') {
        resetNeutral('');
        return;
      }
      if (res.status === 'far' || res.status === 'no-spot') {
        resetNeutral(res.message);
        return;
      }
      if (res.status === 'ok') {
        cardEl.dataset.weatherTheme = res.weatherId;
        if (bgEl && bgEl.dataset.scene !== res.weatherId) {
          bgEl.dataset.scene = res.weatherId;
          bgEl.innerHTML = window.ExpiryWeather.buildWeatherSceneHtml(res.weatherId, 'trip');
        }
        lineEl.hidden = false;
        lineEl.className = 'trips-weather-line';
        lineEl.innerHTML = `
          <span class="trips-weather-badge ${res.isOngoing ? 'is-ongoing' : ''}">${esc(res.badge)}</span>
          <span class="trips-weather-temp">${res.icon} ${esc(res.tempText)}</span>
          <span class="trips-weather-text">${esc(res.summaryLine)}</span>
        `;
      }
    }).catch(() => {});
  }

  // =========================================================================
  // Level 2 渲染：單一旅程詳情頁
  // =========================================================================
  function renderDetailHeader() {
    const trip = getActiveTrip();
    if (!trip) return;
    const coverEl = document.getElementById('tripsDetailCover');
    if (coverEl) coverEl.innerHTML = renderCoverHtml(trip.data.cover);
    const titleEl = document.getElementById('tripsActiveTitle');
    if (titleEl) titleEl.textContent = trip.data.title;
    const datesEl = document.getElementById('tripsDetailDates');
    if (datesEl) datesEl.textContent = formatTripDateRange(trip.data);
    applyTripWeatherToCard(
      document.getElementById('tripsDetailHeading'),
      document.getElementById('tripsDetailWeatherBg'),
      document.getElementById('tripsDetailWeatherLine'),
      trip.data
    );

    const avatarsEl = document.getElementById('tripsDetailAvatars');
    if (avatarsEl) {
      const myProfile = getEditorProfile();
      const members = trip.cloud?.members?.length
        ? trip.cloud.members
        : [{ name: myProfile.name, avatar: myProfile.avatar, isOwner: true }];
      avatarsEl.innerHTML = members.slice(0, 6).map((m) => renderAvatarCircle(m, trip)).join('');
    }

    const pillsEl = document.getElementById('tripsDayPills');
    if (pillsEl) {
      const daySig = `${trip.localId}|${trip.data.startDate || ''}|${trip.data.days.length}|${trip.data.days.map((d) => d.id + ':' + d.label).join(',')}`;
      const existingBtns = [...pillsEl.querySelectorAll('[data-day-idx]')];
      if (pillsEl.dataset.daySig === daySig && existingBtns.length === trip.data.days.length) {
        existingBtns.forEach((btn, idx) => {
          btn.classList.toggle('active', idx === activeDayIndex);
          const countEl = btn.querySelector('.trips-day-count');
          if (countEl) countEl.textContent = String((trip.data.days[idx]?.stops || []).length);
        });
      } else {
        pillsEl.dataset.daySig = daySig;
        const indicator = pillsEl.querySelector(':scope > .pill-motion-indicator');
        pillsEl.innerHTML = trip.data.days.map((d, idx) => {
          const label = d.label;
          const newCls = idx === pendingNewDayIdx ? 'is-day-new' : '';
          return `<button type="button" class="trips-day-pill ${idx === activeDayIndex ? 'active' : ''} ${newCls}" data-day-idx="${idx}"><span>${esc(label)}</span><span class="trips-day-count">${(d.stops || []).length}</span></button>`;
        }).join('');
        if (indicator && trip.data.days.length >= 2) pillsEl.prepend(indicator);
        else {
          indicator?.remove();
          pillsEl.classList.remove('pill-motion-ready');
        }
        pendingNewDayIdx = -1;

        pillsEl.querySelectorAll('[data-day-idx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const nextIdx = Number(btn.dataset.dayIdx);
            const wasOverview = allDaysOverview;
            if (nextIdx === activeDayIndex && !wasOverview) return;
            clearConfirmDelete();
            if (nextIdx !== activeDayIndex) {
              pendingDayMotion = nextIdx > activeDayIndex ? 'is-day-next' : 'is-day-prev';
            }
            activeDayIndex = nextIdx;
            activeStopId = null;
            if (wasOverview) {
              allDaysOverview = false;
              overviewReqSeq++;
              updateAllDaysOverviewUi();
            }
            clearEventPreviewOnMap();
            renderDetailHeader();
            computeRouteAndRender(true);
            scrollDayPillIntoView(pillsEl, nextIdx);
            ensureNearbyEventsForActiveDay();
          });
        });
      }
    }

    const ended = isTripEnded(trip);
    const detailView = document.getElementById('tripsDetailView');
    if (detailView) detailView.classList.toggle('is-trip-ended', ended);
    const endedBadge = document.getElementById('tripsDetailEndedBadge');
    if (endedBadge) endedBadge.hidden = !ended;
    const editMetaBtn = document.getElementById('tripsDetailEditMetaBtn');
    if (editMetaBtn) editMetaBtn.hidden = ended;
    const inviteBtn = document.getElementById('tripsInviteBtn');
    if (inviteBtn) inviteBtn.hidden = ended;
    const dupBtn = document.getElementById('tripsDetailDuplicateBtn');
    if (dupBtn) dupBtn.hidden = !ended;
    const dayFixedActions = document.querySelector('#tripsDayBar .trips-day-fixed-actions');
    if (dayFixedActions) dayFixedActions.hidden = ended;
    const pickMapBtn = document.getElementById('tripsPickMapBtn');
    if (pickMapBtn) pickMapBtn.hidden = ended;
    const eventPinsBtn = document.getElementById('tripsEventPinsBtn');
    if (eventPinsBtn) eventPinsBtn.hidden = ended;
    const eventsSubTabBtn = document.querySelector('#tripsSubTabs [data-subtab="events"]');
    if (eventsSubTabBtn) eventsSubTabBtn.hidden = ended;
    if (ended) {
      setPickMode(false);
      setShowEventPins(false);
      if (detailSubTab === 'events') switchDetailSubTab('schedule', false);
    }

    const addDayBtn = document.getElementById('tripsAddDayBtn');
    if (addDayBtn) addDayBtn.disabled = ended || trip.data.days.length >= 30;

    const mode = getDayTravelMode(trip, getActiveDay());
    document.querySelectorAll('#tripsModeSeg [data-trip-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tripMode === mode);
      btn.disabled = ended;
    });
    const timeInput = document.getElementById('tripsStartTimeInput');
    if (timeInput) {
      timeInput.value = getActiveDay()?.startTime || '09:30';
      timeInput.disabled = ended;
    }
    updateSubTabBadges(trip);
    updateSyncBadge();
  }

  function renderTimeline() {
    const trip = getActiveTrip();
    const day = getActiveDay();
    const wrap = document.getElementById('tripsTimeline');
    if (!wrap || !trip || !day) return;
    const ended = isTripEnded(trip);

    if (!day.stops.length) {
      wrap.innerHTML = ended
        ? `<div class="trips-empty-box"><strong>${esc(day.label)}</strong> 沒有安排景點。</div>`
        : `
        <div class="trips-empty-box">
          <strong>${esc(day.label)}</strong> 還沒有安排景點。<br/>
          可直接搜尋地點、貼上 Google 地圖連結、點地圖標記，或掃圖匯入行程！
          <div class="trips-empty-cta-row">
            <button type="button" class="trips-empty-cta" id="tripsEmptyAddBtn">＋ 搜尋並新增第一個景點</button>
            <button type="button" class="app-btn app-btn-secondary app-btn-pill" id="tripsEmptyOcrBtn">掃圖匯入行程</button>
          </div>
        </div>`;
      if (pendingDayMotion) {
        triggerTransientClass(wrap, pendingDayMotion, 240);
        pendingDayMotion = '';
      }
      if (!ended) {
        wrap.querySelector('#tripsEmptyAddBtn')?.addEventListener('click', () => openSearchSheet());
        wrap.querySelector('#tripsEmptyOcrBtn')?.addEventListener('click', () => openOcrImportSheet());
      }
      notifyLayoutHeight();
      return;
    }

    const mode = getDayTravelMode(trip, day);
    const routedStops = day.stops.filter(hasStopCoords);
    const routedIdxByStopId = new Map();
    routedStops.forEach((s, rIdx) => routedIdxByStopId.set(s.id, rIdx));
    let cursor = parseHHMM(day.startTime);
    let html = '';
    const stopMotion = pendingStopMotion;
    pendingStopMotion = null;

    day.stops.forEach((stop, idx) => {
      if (/^([01]\d|2[0-3]):[0-5]\d$/.test(stop.arriveTime || '')) {
        cursor = parseHHMM(stop.arriveTime);
      }
      const startStr = formatHHMM(cursor);
      const endStr = formatHHMM(cursor + (stop.stayMin || 60));
      cursor += (stop.stayMin || 60);
      const motionCls = stopMotion && stopMotion[stop.id] ? stopMotion[stop.id] : '';
      const located = hasStopCoords(stop);

      const stopTransitPref = normalizeTransitPref(stop.transitPref);
      const transitPrefBadge = located && idx > 0 && mode === 'transit' && stopTransitPref
        ? `<span class="trips-stop-pref-badge" title="已自訂前往此景點的大眾運輸偏好">${esc(TRANSIT_PREF_LABELS[stopTransitPref])}</span>`
        : '';

      const isEventStop = Boolean(stop.event && stop.event.id);
      const evCatLabel = isEventStop ? (stop.event.categoryLabel || '活動') : '';
      const evTimeConflict = isEventStop ? isEventStopTimeConflict(stop, startStr, endStr) : false;
      const evBadgeHtml = isEventStop
        ? `<span class="trips-event-cat-pill">${esc(evCatLabel)}</span>${evTimeConflict ? `<span class="trips-event-warn-pill">時段不符</span>` : ''}`
        : '';
      const unlocatedBadgeHtml = located ? '' : `<span class="trips-stop-unlocated-badge">待定地點</span>`;
      const stopSubtitleHtml = !located
        ? `尚未指定地點 · 停留 ${stop.stayMin || 60} 分`
        : isEventStop
          ? `${esc(stop.addr || `${stop.lat}, ${stop.lng}`)}${stop.event.hours ? ` · ${esc(stop.event.hours)}` : ''}`
          : `${esc(stop.addr || `${stop.lat}, ${stop.lng}`)} · 停留 ${stop.stayMin || 60} 分`;

      html += `
        <article class="trips-stop-card ${isEventStop ? 'is-event' : ''} ${located ? '' : 'is-unlocated'} ${stop.id === activeStopId ? 'active' : ''} ${motionCls}" data-stop-id="${esc(stop.id)}">
          <div class="trips-stop-head">
            <div class="trips-stop-num">${idx + 1}</div>
            <div class="trips-stop-body">
              <div class="trips-stop-title-row">
                <div class="trips-stop-name">${esc(stop.name)}${unlocatedBadgeHtml}${evBadgeHtml}${transitPrefBadge}</div>
                <span class="trips-stop-time">${startStr}–${endStr}</span>
              </div>
              <div class="trips-stop-addr">${stopSubtitleHtml}</div>
            </div>
          </div>
          ${stop.note ? `<div class="trips-stop-note">${linkifyText(stop.note)}</div>` : ''}
          <div class="trips-stop-footer">
            ${ended ? '' : `<div class="trips-stop-tools">
              <button type="button" class="trips-soft-btn" data-stop-act="edit" data-idx="${idx}" data-stop-id="${esc(stop.id)}">編輯</button>
              <button type="button" class="trips-soft-btn danger ${confirmDeleteStopId === stop.id ? 'confirm-active' : ''}" data-stop-act="del" data-idx="${idx}" data-stop-id="${esc(stop.id)}">${confirmDeleteStopId === stop.id ? '確定刪除？' : '刪除'}</button>
            </div>`}
            <div class="trips-stop-right-tools">
              ${isEventStop ? `<button type="button" class="trips-soft-btn is-event-detail" data-stop-act="event-detail" data-idx="${idx}" data-stop-id="${esc(stop.id)}">活動詳情</button>` : ''}
              ${located
                ? `<a class="trips-soft-btn gmap" href="${buildSingleStopNavUrl(stop, mode, getNavAppPref() === 'apple' ? 'apple' : 'google')}" target="_blank" rel="noopener noreferrer" data-stop-nav="1" data-stop-id="${esc(stop.id)}">${isEventStop ? '導航 ↗' : '導航至景點 ↗'}</a>`
                : (ended ? '' : `<button type="button" class="trips-soft-btn" data-stop-act="edit" data-idx="${idx}" data-stop-id="${esc(stop.id)}">指定地點</button>`)}
            </div>
          </div>
        </article>
      `;

      const rIdx = routedIdxByStopId.get(stop.id);
      if (rIdx !== undefined && rIdx < routedStops.length - 1 && currentRouteLegs[rIdx]) {
        const leg = currentRouteLegs[rIdx];
        cursor += leg.durationMin || 0;
        let stepsHtml = '';
        if (mode === 'transit' && Array.isArray(leg.steps) && leg.steps.length) {
          const compactSteps = summarizeTransitStepsForDisplay(leg.steps);
          stepsHtml = compactSteps.map((item) => {
            const indicesKey = (item.stepIndices || []).join(',');
            const isStepFocused = Boolean(activeStepRef && activeStepRef.legIdx === rIdx && activeStepRef.indicesKey === indicesKey);
            const isStepDimmed = Boolean(activeStepRef && activeStepRef.legIdx === rIdx && activeStepRef.indicesKey !== indicesKey);
            if (item.kind === 'transit') {
              const st = item.step;
              const bg = pickTransitStepColor(st, '#2b6cb0');
              const ink = pickContrastInk(bg);
              const zhLine = localizeTransitLineName(st.lineName);
              const stopsText = st.departureStop && st.arrivalStop ? ` ${st.departureStop}→${st.arrivalStop}` : (st.stopCount ? ` ${st.stopCount}站` : '');
              return `<span role="button" tabindex="0" class="trips-transit-chip ${isStepFocused ? 'is-step-focused' : ''} ${isStepDimmed ? 'is-step-dimmed' : ''}" data-leg-idx="${rIdx}" data-step-indices="${indicesKey}" title="點擊僅顯示此段路線" style="background:${bg};color:${ink};-webkit-text-fill-color:${ink};">${esc(zhLine)}${esc(stopsText)}</span>`;
            }
            return `<span role="button" tabindex="0" class="trips-walk-chip ${isStepFocused ? 'is-step-focused' : ''} ${isStepDimmed ? 'is-step-dimmed' : ''}" data-leg-idx="${rIdx}" data-step-indices="${indicesKey}" title="點擊僅顯示此段步行路線">步行 ${item.durationMin}分</span>`;
          }).join('<span aria-hidden="true">›</span>');
        } else if (leg.summary) {
          stepsHtml = `<span>${esc(leg.summary)}</span>`;
        }
        const nextStopPref = normalizeTransitPref(routedStops[rIdx + 1]?.transitPref);
        const legPrefBadge = mode === 'transit' && nextStopPref
          ? `<span class="trips-stop-pref-badge is-leg">${esc(TRANSIT_PREF_LABELS[nextStopPref])}偏好</span>`
          : '';
        html += `
          <div class="trips-leg-row ${activeLegIdx === rIdx ? 'active' : ''}" data-leg-idx="${rIdx}" role="button" tabindex="0" title="點擊在地圖聚焦此路段">
            <div class="trips-leg-main">
              <span>預估 ${leg.durationMin} 分鐘${leg.distanceKm ? `（${leg.distanceKm} km）` : ''}</span>${legPrefBadge}
            </div>
            ${stepsHtml ? `<div class="trips-leg-steps">${stepsHtml}</div>` : ''}
          </div>
        `;
      } else if (rIdx !== undefined && rIdx < routedStops.length - 1 && isRouteLoading) {
        html += `
          <div class="trips-leg-row is-loading">
            <div class="trips-leg-main"><span>計算路線中…</span></div>
          </div>
        `;
      }
    });

    if (!ended) {
      html += `<div class="trips-add-next-row"><button type="button" class="trips-add-next-btn" id="tripsAddNextStopBtn">＋ 新增下一站</button><button type="button" class="app-btn app-btn-secondary trips-ocr-next-btn" id="tripsOcrNextStopBtn">掃圖匯入</button></div>`;
    }
    wrap.innerHTML = html;
    if (pendingDayMotion) {
      triggerTransientClass(wrap, pendingDayMotion, 240);
      pendingDayMotion = '';
    }

    if (!ended) {
      document.getElementById('tripsAddNextStopBtn')?.addEventListener('click', () => openSearchSheet());
      document.getElementById('tripsOcrNextStopBtn')?.addEventListener('click', () => openOcrImportSheet());
    }

    const syncLegAndChipSelection = () => {
      wrap.querySelectorAll('.trips-leg-row[data-leg-idx]').forEach((el) => {
        el.classList.toggle('active', Number(el.dataset.legIdx) === activeLegIdx);
      });
      wrap.querySelectorAll('.trips-transit-chip[data-leg-idx][data-step-indices], .trips-walk-chip[data-leg-idx][data-step-indices]').forEach((chip) => {
        const lIdx = Number(chip.dataset.legIdx);
        const key = chip.dataset.stepIndices || '';
        const focused = Boolean(activeStepRef && activeStepRef.legIdx === lIdx && activeStepRef.indicesKey === key);
        const dimmed = Boolean(activeStepRef && activeStepRef.legIdx === lIdx && activeStepRef.indicesKey !== key);
        chip.classList.toggle('is-step-focused', focused);
        chip.classList.toggle('is-step-dimmed', dimmed);
      });
    };

    wrap.querySelectorAll('.trips-transit-chip[data-leg-idx][data-step-indices], .trips-walk-chip[data-leg-idx][data-step-indices]').forEach((chip) => {
      const toggleStepFocus = (e) => {
        e.stopPropagation();
        const lIdx = Number(chip.dataset.legIdx);
        const indicesKey = chip.dataset.stepIndices || '';
        const stepIndices = indicesKey.split(',').map(Number).filter(Number.isInteger);
        if (!Number.isInteger(lIdx) || !stepIndices.length) return;
        const already = activeStepRef && activeStepRef.legIdx === lIdx && activeStepRef.indicesKey === indicesKey;
        if (already) {
          activeStepRef = null;
          activeLegIdx = -1;
        } else {
          activeStepRef = { legIdx: lIdx, stepIndices, indicesKey };
          activeLegIdx = lIdx;
        }
        syncLegAndChipSelection();
        drawRouteLegsOnMap(currentRouteLegs, day.stops, mode);
        if (activeStepRef && map && activeMapLib) {
          const pts = [];
          for (const sIdx of stepIndices) {
            const st = currentRouteLegs[lIdx]?.steps?.[sIdx];
            const sp = (Array.isArray(st?.roadCoords) && st.roadCoords.length >= 2)
              ? st.roadCoords
              : (st?.encodedPolyline ? decodePolyline(st.encodedPolyline) : []);
            pts.push(...sp);
          }
          if (pts.length >= 2) {
            try { map.fitBounds(activeMapLib.latLngBounds(pts), { padding: [36, 36], maxZoom: 16 }); } catch {}
          }
        }
      };
      chip.addEventListener('click', toggleStepFocus);
      chip.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleStepFocus(e); }
      });
    });

    wrap.querySelectorAll('.trips-leg-row[data-leg-idx]').forEach((row) => {
      const focusLeg = () => {
        const idx = Number(row.dataset.legIdx);
        if (!Number.isInteger(idx)) return;
        activeStepRef = null;
        activeLegIdx = activeLegIdx === idx ? -1 : idx;
        syncLegAndChipSelection();
        drawRouteLegsOnMap(currentRouteLegs, day.stops, mode);
        if (activeLegIdx >= 0 && map && activeMapLib) {
          const leg = currentRouteLegs[activeLegIdx];
          const pts = [];
          if (mode === 'transit' && Array.isArray(leg?.steps)) {
            for (const st of leg.steps) {
              const sp = (Array.isArray(st.roadCoords) && st.roadCoords.length >= 2)
                ? st.roadCoords
                : (st.encodedPolyline ? decodePolyline(st.encodedPolyline) : []);
              pts.push(...sp);
            }
          } else if (Array.isArray(leg?.coords) && leg.coords.length >= 2) {
            pts.push(...leg.coords);
          }
          if (pts.length < 2 && routedStops[activeLegIdx] && routedStops[activeLegIdx + 1]) {
            pts.push([routedStops[activeLegIdx].lat, routedStops[activeLegIdx].lng], [routedStops[activeLegIdx + 1].lat, routedStops[activeLegIdx + 1].lng]);
          }
          if (pts.length >= 2) {
            try { map.fitBounds(activeMapLib.latLngBounds(pts), { padding: [36, 36], maxZoom: 16 }); } catch {}
          }
        }
      };
      row.addEventListener('click', focusLeg);
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); focusLeg(); } });
    });

    wrap.querySelectorAll('[data-stop-nav]').forEach((link) => {
      link.addEventListener('click', (e) => {
        if (!isAppleDevice()) return;
        const pref = getNavAppPref();
        if (pref !== 'ask') return;
        const liveDay = getActiveDay();
        const stop = liveDay?.stops?.find((s) => s.id === link.dataset.stopId);
        if (!stop) return;
        e.preventDefault();
        openNavSheet({
          kind: 'single',
          stop,
          mode: getDayTravelMode(getActiveTrip(), liveDay)
        });
      });
    });

    if (typeof window.__tripsStopDragCleanup === 'function') {
      try { window.__tripsStopDragCleanup(); } catch {}
      window.__tripsStopDragCleanup = null;
    }
    let suppressCardClickUntil = 0;
    wrap.querySelectorAll('.trips-stop-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (Date.now() < suppressCardClickUntil) { e.preventDefault(); e.stopPropagation(); return; }
        if (e.target.closest('[data-stop-act], [data-stop-nav], a')) return;
        const liveDay = getActiveDay();
        if (!liveDay) return;
        const sid = card.dataset.stopId;
        const stop = liveDay.stops.find((s) => s.id === sid);
        if (!stop) return;
        activeStopId = sid;
        renderTimeline();
        snapStopCardBelowMap(sid);
        if (map && hasStopCoords(stop)) {
          mapMarkers.forEach((m) => {
            m.getElement()?.querySelector('.trips-num-marker')?.classList.toggle('active', m._tripStopId === sid);
          });
          // 待下方捲動與置頂地圖 portal 同步完成後再執行 flyTo，避免搬移 DOM 中斷飛行縮放
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (activeStopId !== sid || !map) return;
              map.invalidateSize({ animate: false });
              map.flyTo([Number(stop.lat), Number(stop.lng)], 15, { duration: 0.45 });
            });
          });
        }
      });

      // 長按景點卡片拖曳上下排序
      let holdTimer = null;
      let dragging = false;
      let startX = 0;
      let startY = 0;
      let pointerId = null;
      let fromIdx = -1;
      let targetIdx = -1;
      let cardSnapshots = [];

      const clearDropHints = () => {
        wrap.querySelectorAll('.trips-stop-card').forEach((el) => {
          el.classList.remove('is-drop-before', 'is-drop-after', 'is-drag-shifted');
          if (el !== card) el.style.transform = '';
        });
      };

      const cancelHold = () => {
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      };

      let dragKind = null; // 'touch' | 'pointer'
      let activeTouchMove = null;
      const detachActiveTouchMove = () => {
        if (activeTouchMove) {
          window.removeEventListener('touchmove', activeTouchMove, { passive: false });
          activeTouchMove = null;
        }
      };

      const endDrag = (commit) => {
        cancelHold();
        detachActiveTouchMove();
        if (!dragging) {
          pointerId = null;
          dragKind = null;
          return;
        }
        dragging = false;
        suppressCardClickUntil = Date.now() + 260;
        card.classList.remove('is-dragging');
        card.style.transform = '';
        clearDropHints();
        try { if (dragKind === 'pointer' && pointerId !== null) card.releasePointerCapture(pointerId); } catch {}
        pointerId = null;
        dragKind = null;

        if (commit && fromIdx >= 0 && targetIdx >= 0 && targetIdx !== fromIdx) {
          const liveTrip = getActiveTrip();
          const liveDay = getActiveDay();
          if (liveTrip && liveDay && fromIdx < liveDay.stops.length && targetIdx < liveDay.stops.length) {
            clearConfirmDelete();
            const [moved] = liveDay.stops.splice(fromIdx, 1);
            liveDay.stops.splice(targetIdx, 0, moved);
            pendingStopMotion = { [moved.id]: targetIdx < fromIdx ? 'is-stop-up' : 'is-stop-down' };
            markTripDirtyAndScheduleSync(liveTrip);
            computeRouteAndRender(false, { debounceMs: 500 });
            app.toast(`已移至第 ${targetIdx + 1} 站`);
          }
        }
        fromIdx = -1;
        targetIdx = -1;
        cardSnapshots = [];
      };

      const beginHold = (clientX, clientY, id, kind, target) => {
        if (target?.closest?.('[data-stop-act], [data-stop-nav], button, a')) return;
        const liveDay = getActiveDay();
        if (!liveDay || liveDay.stops.length < 2) return;
        startX = clientX;
        startY = clientY;
        pointerId = id;
        dragKind = kind;
        cancelHold();
        holdTimer = setTimeout(() => {
          holdTimer = null;
          const allCards = [...wrap.querySelectorAll('.trips-stop-card')];
          fromIdx = allCards.indexOf(card);
          if (fromIdx < 0) return;
          targetIdx = fromIdx;
          cardSnapshots = allCards.map((el) => {
            const r = el.getBoundingClientRect();
            return { el, top: r.top, bottom: r.bottom, height: r.height, mid: (r.top + r.bottom) / 2 };
          });
          dragging = true;
          card.classList.add('is-dragging');
          card.style.transform = 'translate3d(0, 0, 0) scale(1.02)';
          try { navigator.vibrate?.(18); } catch {}
          if (kind === 'touch') {
            detachActiveTouchMove();
            activeTouchMove = (ev) => {
              if (dragKind !== 'touch' || !dragging) return;
              const pt = [...ev.touches].find((t) => t.identifier === pointerId);
              if (pt) updateDragMove(pt.clientX, pt.clientY, ev);
            };
            window.addEventListener('touchmove', activeTouchMove, { passive: false });
            window.__tripsStopDragCleanup = () => {
              detachActiveTouchMove();
              cancelHold();
              dragging = false;
              cardSnapshots = [];
            };
          } else if (kind === 'pointer') {
            try { card.setPointerCapture(id); } catch {}
          }
        }, 240);
      };

      const updateDragMove = (clientX, clientY, ev) => {
        if (holdTimer && !dragging) {
          if (Math.hypot(clientX - startX, clientY - startY) > 10) {
            cancelHold();
            pointerId = null;
            dragKind = null;
          }
          return;
        }
        if (!dragging) return;
        if (ev?.cancelable) ev.preventDefault();
        const dy = clientY - startY;
        card.style.transform = `translate3d(0, ${dy}px, 0) scale(1.02)`;
        const curMid = cardSnapshots[fromIdx].mid + dy;
        let nextIdx = fromIdx;
        for (let i = 0; i < cardSnapshots.length; i++) {
          if (i < fromIdx && curMid < cardSnapshots[i].mid) { nextIdx = i; break; }
          if (i > fromIdx && curMid > cardSnapshots[i].mid) { nextIdx = i; }
        }
        if (nextIdx !== targetIdx) {
          targetIdx = nextIdx;
          try { navigator.vibrate?.(8); } catch {}
          const shiftDist = Math.round((cardSnapshots[fromIdx]?.height || 96) + 12);
          cardSnapshots.forEach((snap, i) => {
            if (i === fromIdx) return;
            snap.el.classList.remove('is-drop-before', 'is-drop-after');
            if (targetIdx < fromIdx && i >= targetIdx && i < fromIdx) {
              snap.el.classList.add('is-drag-shifted');
              snap.el.style.transform = `translate3d(0, ${shiftDist}px, 0)`;
            } else if (targetIdx > fromIdx && i > fromIdx && i <= targetIdx) {
              snap.el.classList.add('is-drag-shifted');
              snap.el.style.transform = `translate3d(0, ${-shiftDist}px, 0)`;
            } else {
              snap.el.classList.remove('is-drag-shifted');
              snap.el.style.transform = '';
            }
          });
          if (targetIdx !== fromIdx && cardSnapshots[targetIdx]) {
            cardSnapshots[targetIdx].el.classList.add(targetIdx < fromIdx ? 'is-drop-before' : 'is-drop-after');
          }
        }
      };

      // 一般捲動階段維持 passive:true 不阻擋原生 120Hz 捲動，長按進入拖曳後才動態掛上 passive:false
      card.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) { endDrag(false); return; }
        const t = e.touches[0];
        beginHold(t.clientX, t.clientY, t.identifier, 'touch', e.target);
      }, { passive: true });
      card.addEventListener('touchmove', (e) => {
        if (dragKind !== 'touch' || dragging) return;
        const t = [...e.touches].find((pt) => pt.identifier === pointerId);
        if (t) updateDragMove(t.clientX, t.clientY, null);
      }, { passive: true });
      card.addEventListener('touchend', (e) => {
        if (dragKind !== 'touch') return;
        const matched = [...e.changedTouches].some((pt) => pt.identifier === pointerId);
        if (!matched) return;
        if (dragging) endDrag(true);
        else { cancelHold(); pointerId = null; dragKind = null; }
      }, { passive: true });
      card.addEventListener('touchcancel', () => {
        if (dragKind !== 'touch') return;
        if (dragging) endDrag(false);
        else { cancelHold(); pointerId = null; dragKind = null; }
      }, { passive: true });
      card.addEventListener('contextmenu', (e) => {
        if (holdTimer || dragging) e.preventDefault();
      });

      // 滑鼠／觸控筆維持 pointer 事件
      card.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch' || e.button !== 0) return;
        beginHold(e.clientX, e.clientY, e.pointerId, 'pointer', e.target);
      });
      card.addEventListener('pointermove', (e) => {
        if (dragKind !== 'pointer' || e.pointerId !== pointerId) return;
        updateDragMove(e.clientX, e.clientY, e);
      });
      card.addEventListener('pointerup', (e) => {
        if (dragKind !== 'pointer' || (e.pointerId !== pointerId && pointerId !== null)) return;
        if (dragging) endDrag(true);
        else { cancelHold(); pointerId = null; dragKind = null; }
      });
      card.addEventListener('pointercancel', () => {
        if (dragKind !== 'pointer') return;
        if (dragging) endDrag(false);
        else { cancelHold(); pointerId = null; dragKind = null; }
      });
    });

    wrap.querySelectorAll('[data-stop-act]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const liveTrip = getActiveTrip();
        const liveDay = getActiveDay();
        if (!liveTrip || !liveDay) return;
        const cardEl = btn.closest('.trips-stop-card');
        const stopId = btn.dataset.stopId || cardEl?.dataset.stopId || '';
        const idx = stopId ? liveDay.stops.findIndex((s) => s.id === stopId) : Number(btn.dataset.idx);
        const act = btn.dataset.stopAct;
        if (act === 'up' && idx > 0) {
          clearConfirmDelete();
          const movedUp = liveDay.stops[idx];
          const movedDown = liveDay.stops[idx - 1];
          [liveDay.stops[idx - 1], liveDay.stops[idx]] = [movedUp, movedDown];
          pendingStopMotion = { [movedUp.id]: 'is-stop-up', [movedDown.id]: 'is-stop-down' };
          markTripDirtyAndScheduleSync(liveTrip);
          computeRouteAndRender(false, { debounceMs: 800 });
        } else if (act === 'down' && idx >= 0 && idx < liveDay.stops.length - 1) {
          clearConfirmDelete();
          const movedDown = liveDay.stops[idx];
          const movedUp = liveDay.stops[idx + 1];
          [liveDay.stops[idx], liveDay.stops[idx + 1]] = [movedUp, movedDown];
          pendingStopMotion = { [movedDown.id]: 'is-stop-down', [movedUp.id]: 'is-stop-up' };
          markTripDirtyAndScheduleSync(liveTrip);
          computeRouteAndRender(false, { debounceMs: 800 });
        } else if (act === 'edit' && idx >= 0) {
          openEditStopSheet(idx);
        } else if (act === 'event-detail' && idx >= 0) {
          const targetStop = liveDay.stops[idx];
          if (targetStop?.event) openEventDetailSheet(targetStop);
        } else if (act === 'del') {
          if (!stopId || deletingStopIds.has(stopId)) return;

          // 兩段式確認：首次點擊切為「確定刪除？」，3.5 秒未確認自動復原
          if (confirmDeleteStopId !== stopId) {
            clearConfirmDelete();
            confirmDeleteStopId = stopId;
            btn.classList.add('confirm-active');
            btn.textContent = '確定刪除？';
            triggerTransientClass(btn, 'is-confirm-pop', 260);
            confirmDeleteTimer = setTimeout(clearConfirmDelete, 3500);
            return;
          }

          clearConfirmDelete();
          deletingStopIds.add(stopId);
          // 立即取消待發送或進行中的路線更新，避免 165ms 退場動畫期間被重繪覆蓋
          if (routeDebounceTimer) { clearTimeout(routeDebounceTimer); routeDebounceTimer = null; }
          routeReqSeq++;

          const finishDelete = () => {
            deletingStopIds.delete(stopId);
            const activeTrip = getActiveTrip();
            const activeDay = getActiveDay();
            if (!activeTrip || !activeDay) return;
            const realIdx = activeDay.stops.findIndex((s) => s.id === stopId);
            if (realIdx === -1) return;
            const removed = activeDay.stops.splice(realIdx, 1)[0];
            if (removed) {
              if (activeStopId === removed.id) activeStopId = null;
              if (!activeTrip.deletedStopIds || typeof activeTrip.deletedStopIds !== 'object') {
                activeTrip.deletedStopIds = {};
              }
              activeTrip.deletedStopIds[removed.id] = Date.now();
              // 若刪除的是活動站點，同步移除當初建立的對應預訂資訊
              if (removed.event) {
                ensureTripCollections(activeTrip);
                const removedUrl = removed.event.sourceUrl || '';
                const keptBookings = [];
                for (const bk of activeTrip.data.bookings) {
                  const isMatch = bk.type === 'ticket' && (
                    bk.title === removed.name ||
                    (removedUrl && typeof bk.note === 'string' && bk.note.includes(removedUrl))
                  );
                  if (isMatch) {
                    if (!activeTrip.deletedBookingIds || typeof activeTrip.deletedBookingIds !== 'object') {
                      activeTrip.deletedBookingIds = {};
                    }
                    activeTrip.deletedBookingIds[bk.id] = Date.now();
                  } else {
                    keptBookings.push(bk);
                  }
                }
                activeTrip.data.bookings = keptBookings;
              }
            }
            markTripDirtyAndScheduleSync(activeTrip);
            renderDetailHeader();
            updateEventsSubTabBadge();
            computeRouteAndRender(false);
            ensureNearbyEventsForActiveDay();
            app.toast(removed ? `已移除「${removed.name}」` : '已移除景點');
          };
          if (cardEl && !prefersReducedMotion()) {
            cardEl.classList.add('is-stop-leaving');
            setTimeout(finishDelete, 165);
          } else {
            finishDelete();
          }
        }
      });
    });

    notifyLayoutHeight();
  }

  function addStopToCurrentDay(stopData) {
    const day = getActiveDay();
    if (!day) return;
    if (day.stops.length >= 40) { app.toast('單日最多 40 個景點'); return; }
    const stop = {
      id: 'st-' + randomHex(6),
      name: String(stopData.name || '未命名景點').slice(0, 120),
      addr: String(stopData.addr || '').slice(0, 240),
      lat: +Number(stopData.lat).toFixed(6),
      lng: +Number(stopData.lng).toFixed(6),
      stayMin: Number.isInteger(stopData.stayMin) ? stopData.stayMin : 60,
      note: String(stopData.note || '').slice(0, 500),
      placeId: String(stopData.placeId || '').slice(0, 200),
      updatedAt: Date.now(),
      addedBy: getEditorProfile().name
    };
    day.stops.push(stop);
    activeStopId = stop.id;
    pendingStopMotion = { [stop.id]: 'is-stop-pop' };
    markTripDirtyAndScheduleSync();
    renderDetailHeader();
    computeRouteAndRender(true);
    app.toast(`已加入「${stop.name}」`);
    probeNearbyEventsAfterStopAdded(stop);
  }

  // =========================================================================
  // 附近活動展覽模組（台灣文化部 Open Data 精簡代理、共用地圖、智慧順路插入）
  // =========================================================================
  const TW_CITY_PRESETS = [
    { name: '台北', match: /台北|臺北/, lat: 25.0478, lng: 121.5170 },
    { name: '新北', match: /新北|板橋|淡水|九份/, lat: 25.0120, lng: 121.4654 },
    { name: '桃園', match: /桃園|中壢|大溪/, lat: 24.9936, lng: 121.3010 },
    { name: '新竹', match: /新竹/, lat: 24.8015, lng: 120.9718 },
    { name: '台中', match: /台中|臺中/, lat: 24.1477, lng: 120.6736 },
    { name: '彰化', match: /彰化|鹿港/, lat: 24.0757, lng: 120.5446 },
    { name: '南投', match: /南投|日月潭|埔里/, lat: 23.9157, lng: 120.6869 },
    { name: '嘉義', match: /嘉義|阿里山/, lat: 23.4801, lng: 120.4491 },
    { name: '台南', match: /台南|臺南|安平/, lat: 22.9997, lng: 120.2270 },
    { name: '高雄', match: /高雄|駁二/, lat: 22.6273, lng: 120.3014 },
    { name: '屏東', match: /屏東|墾丁/, lat: 22.6714, lng: 120.4880 },
    { name: '宜蘭', match: /宜蘭|羅東|礁溪/, lat: 24.7570, lng: 121.7530 },
    { name: '花蓮', match: /花蓮/, lat: 23.9872, lng: 121.6015 },
    { name: '台東', match: /台東|臺東/, lat: 22.7583, lng: 121.1444 }
  ];

  const JP_CITY_PRESETS = [
    { name: '東京', match: /東京|新宿|澀谷|渋谷|淺草|上野|台場|銀座|秋葉原/, lat: 35.6301, lng: 139.7945 },
    { name: '大阪', match: /大阪|難波|心齋橋|梅田|天王寺/, lat: 34.6937, lng: 135.5023 },
    { name: '京都', match: /京都|嵐山|祇園|宇治/, lat: 35.0116, lng: 135.7681 },
    { name: '福岡', match: /福岡|博多|天神/, lat: 33.5902, lng: 130.4017 },
    { name: '名古屋', match: /名古屋|愛知/, lat: 35.1815, lng: 136.9066 },
    { name: '橫濱', match: /橫濱|横浜/, lat: 35.4437, lng: 139.6380 },
    { name: '沖繩', match: /沖繩|沖縄|那霸|那覇/, lat: 26.2124, lng: 127.6809 },
    { name: '札幌', match: /札幌|北海道/, lat: 43.0618, lng: 141.3545 }
  ];
  const ALL_CITY_PRESETS = [...TW_CITY_PRESETS, ...JP_CITY_PRESETS];

  let showEventPins = false;

  function setShowEventPins(next) {
    showEventPins = Boolean(next);
    const btn = document.getElementById('tripsEventPinsBtn');
    if (btn) {
      btn.classList.toggle('active', showEventPins);
      btn.setAttribute('aria-pressed', showEventPins ? 'true' : 'false');
    }
    if (!showEventPins) clearEventPreviewOnMap();
    renderEventMarkersOnMap();
  }
  let eventMapMarkers = [];
  let eventPreviewLayers = [];
  let eventSnackbarTimer = null;
  const nearbyEventsCache = new Map(); // key -> { ts, data }
  const NEARBY_CACHE_TTL_MS = 30 * 60 * 1000;
  let nearbyFetchSeq = 0;

  const EVENT_TR_CACHE_KEY = 'lifespan_trips_event_tr_v1';
  const eventTranslationCache = new Map(); // evId -> { title, venue, addr, price }
  const eventShowTranslated = new Set(); // evId currently displaying zh-TW
  const eventTranslatingIds = new Set(); // evId in-flight
  try {
    const savedTr = JSON.parse(localStorage.getItem(EVENT_TR_CACHE_KEY) || '{}');
    if (savedTr && typeof savedTr === 'object') {
      for (const [k, v] of Object.entries(savedTr)) {
        if (v && typeof v.title === 'string') eventTranslationCache.set(k, v);
      }
    }
  } catch {}

  function persistEventTranslationCache() {
    try {
      const entries = [...eventTranslationCache.entries()].slice(-120);
      localStorage.setItem(EVENT_TR_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {}
  }

  function isTranslatableEvent(ev) {
    if (!ev) return false;
    if (String(ev.id || '').startsWith('jp-') || nearbyEventsState.region === 'jp') return true;
    return /[\u3040-\u30ff]/.test(`${ev.title || ''} ${ev.venue || ''} ${ev.addr || ''}`);
  }

  function getDisplayEventFields(ev) {
    if (!ev) return { title: '', venue: '', addr: '', price: '' };
    const tr = eventShowTranslated.has(ev.id) ? eventTranslationCache.get(ev.id) : null;
    return {
      title: tr?.title || ev.title || '',
      venue: tr?.venue || ev.venue || '',
      addr: tr?.addr || ev.addr || '',
      price: tr?.price || ev.price || ''
    };
  }

  async function toggleEventTranslation(ev) {
    if (!ev || !ev.id || eventTranslatingIds.has(ev.id)) return;
    if (eventShowTranslated.has(ev.id)) {
      eventShowTranslated.delete(ev.id);
      renderEventsPanel();
      return;
    }
    if (eventTranslationCache.has(ev.id)) {
      eventShowTranslated.add(ev.id);
      renderEventsPanel();
      return;
    }
    if (!navigator.onLine) {
      app.toast('目前離線，無法翻譯活動內容');
      return;
    }
    eventTranslatingIds.add(ev.id);
    renderEventsPanel();
    try {
      const res = await fetch(`${OFFICIAL_ENDPOINT}/api/events/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: ev.title || '',
          venue: ev.venue || '',
          addr: ev.addr || '',
          price: ev.price || ''
        }),
        signal: AbortSignal.timeout(12000)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.title) {
        throw new Error(data.message || '翻譯暫時無法使用，請稍後再試');
      }
      eventTranslationCache.set(ev.id, {
        title: data.title,
        venue: data.venue || ev.venue || '',
        addr: data.addr || ev.addr || '',
        price: data.price || ev.price || ''
      });
      persistEventTranslationCache();
      eventShowTranslated.add(ev.id);
    } catch (err) {
      app.toast(err?.message || '翻譯暫時無法使用，請稍後再試');
    } finally {
      eventTranslatingIds.delete(ev.id);
      renderEventsPanel();
    }
  }

  const EVENT_PIN_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M8 2.5v3M16 2.5v3M3 9.5h18"/><circle cx="12" cy="14.8" r="1.6" fill="currentColor" stroke="none"/></svg>`;

  const nearbyEventsState = {
    loading: false,
    error: '',
    region: 'tw',
    mode: 'stops', // 'stops' | 'other_days' | 'city' | 'gps' | 'pick_city'
    modeHint: '',
    isUndated: false,
    date: '',
    dateEnd: '',
    selectedCity: '',
    category: 'all', // 'all' | 'exhibition' | 'market' | 'performance' | 'activity'
    radiusKm: 5,
    events: [],
    previewEventId: ''
  };

  function todayTaipeiIso(offsetDays = 0) {
    const dt = new Date(Date.now() + 8 * 3600000 + offsetDays * 86400000);
    return dt.toISOString().slice(0, 10);
  }

  function getActiveDayDateWindow(trip, dayIdx) {
    if (trip?.data?.startDate && /^\d{4}-\d{2}-\d{2}$/.test(trip.data.startDate)) {
      const target = addDaysIso(trip.data.startDate, dayIdx);
      if (target) return { date: target, dateEnd: target, isUndated: false };
    }
    return { date: todayTaipeiIso(0), dateEnd: todayTaipeiIso(6), isUndated: true };
  }

  function isEventStopTimeConflict(stop, startStr, endStr) {
    const hours = String(stop?.event?.hours || '');
    const m = hours.match(/^(\d{2}:\d{2})-(\d{2}:\d{2})$/);
    if (!m) return false;
    const openStart = parseHHMM(m[1]);
    const openEnd = parseHHMM(m[2]);
    if (openEnd <= openStart) return false;
    const sMin = parseHHMM(startStr);
    const eMin = parseHHMM(endStr);
    return sMin < openStart || eMin > openEnd;
  }

  function isEventAddedInDay(eventId, day = getActiveDay()) {
    if (!eventId || !day?.stops) return false;
    return day.stops.some((s) => s.event && s.event.id === eventId);
  }

  function updateEventsSubTabBadge() {
    const badge = document.getElementById('tripsEventsBadge');
    if (!badge) return;
    const day = getActiveDay();
    const unadded = nearbyEventsState.events.filter((ev) => !isEventAddedInDay(ev.id, day)).length;
    badge.textContent = String(unadded);
  }

  function detectCityFromTitle(title) {
    const t = String(title || '');
    for (const c of ALL_CITY_PRESETS) {
      if (c.match.test(t)) return c;
    }
    return null;
  }

  function resolveEventsAnchor(trip, day) {
    const validStops = (list) => (list || []).filter((s) => Number.isFinite(Number(s.lat)) && Number.isFinite(Number(s.lng)));
    const curStops = validStops(day?.stops);
    if (curStops.length) {
      return { mode: 'stops', modeHint: '', points: curStops.map((s) => ({ lat: Number(s.lat), lng: Number(s.lng) })) };
    }
    const otherStops = [];
    for (const d of trip?.data?.days || []) {
      if (d === day) continue;
      for (const s of validStops(d.stops)) otherStops.push({ lat: Number(s.lat), lng: Number(s.lng) });
    }
    if (otherStops.length) {
      return {
        mode: 'other_days',
        modeHint: '本日尚未安排景點，先顯示本趟旅程周邊的同期活動',
        points: otherStops
      };
    }
    if (nearbyEventsState.selectedCity) {
      const picked = ALL_CITY_PRESETS.find((c) => c.name === nearbyEventsState.selectedCity);
      if (picked) {
        return { mode: 'city', modeHint: `目前瀏覽「${picked.name}」周邊同期活動`, points: [{ lat: picked.lat, lng: picked.lng }] };
      }
    }
    const fromTitle = detectCityFromTitle(trip?.data?.title);
    if (fromTitle) {
      nearbyEventsState.selectedCity = fromTitle.name;
      return { mode: 'city', modeHint: `依旅程名稱自動顯示「${fromTitle.name}」周邊同期活動`, points: [{ lat: fromTitle.lat, lng: fromTitle.lng }] };
    }
    if (Array.isArray(lastUserLatLng) && Number.isFinite(Number(lastUserLatLng[0])) && Number.isFinite(Number(lastUserLatLng[1]))) {
      return { mode: 'gps', modeHint: '依目前定位顯示周邊同期活動', points: [{ lat: Number(lastUserLatLng[0]), lng: Number(lastUserLatLng[1]) }] };
    }
    return { mode: 'pick_city', modeHint: '', points: [] };
  }

  async function fetchNearbyEventsPoint(lat, lng, date, dateEnd, radiusKm, { force = false } = {}) {
    const qLat = Number(lat).toFixed(3);
    const qLng = Number(lng).toFixed(3);
    const key = `${qLat},${qLng}|${date}|${dateEnd}|${radiusKm}`;
    const cached = nearbyEventsCache.get(key);
    if (!force && cached && (Date.now() - cached.ts) < NEARBY_CACHE_TTL_MS) {
      return cached.data;
    }
    const qs = new URLSearchParams({
      lat: qLat,
      lng: qLng,
      date,
      dateEnd,
      radiusKm: String(radiusKm)
    });
    const res = await fetch(`${OFFICIAL_ENDPOINT}/api/events/nearby?${qs.toString()}`, {
      method: 'GET',
      signal: AbortSignal.timeout(12000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || '無法取得附近活動資料');
    nearbyEventsCache.set(key, { ts: Date.now(), data });
    return data;
  }

  function pickClusterPoints(points, maxClusters = 3) {
    const chosen = [];
    for (const pt of points) {
      const tooClose = chosen.some((c) => haversineKm(c, pt) < 2.2);
      if (!tooClose) chosen.push(pt);
      if (chosen.length >= maxClusters) break;
    }
    return chosen.length ? chosen : points.slice(0, 1);
  }

  async function ensureNearbyEventsForActiveDay(force = false) {
    const trip = getActiveTrip();
    const day = getActiveDay();
    if (!trip || !day) return;
    if (isTripEnded(trip)) {
      nearbyEventsState.events = [];
      nearbyEventsState.loading = false;
      clearEventPreviewOnMap();
      renderEventMarkersOnMap();
      const evBadge = document.getElementById('tripsEventsBadge');
      if (evBadge) evBadge.textContent = '0';
      return;
    }

    const win = getActiveDayDateWindow(trip, activeDayIndex);
    const anchor = resolveEventsAnchor(trip, day);
    nearbyEventsState.mode = anchor.mode;
    nearbyEventsState.modeHint = anchor.modeHint;
    nearbyEventsState.isUndated = win.isUndated;
    nearbyEventsState.date = win.date;
    nearbyEventsState.dateEnd = win.dateEnd;
    nearbyEventsState.error = '';

    if (anchor.mode === 'pick_city' || !anchor.points.length) {
      nearbyEventsState.loading = false;
      nearbyEventsState.events = [];
      updateEventsSubTabBadge();
      renderEventMarkersOnMap();
      if (detailSubTab === 'events') renderEventsPanel();
      return;
    }

    const reqId = ++nearbyFetchSeq;
    nearbyEventsState.loading = true;
    if (detailSubTab === 'events') renderEventsPanel();

    try {
      const clusters = pickClusterPoints(anchor.points, 3);
      const results = await Promise.all(
        clusters.map((pt) => {
          const reqRadius = isInJapanBounds(Number(pt.lat), Number(pt.lng))
            ? Math.max(15, nearbyEventsState.radiusKm)
            : nearbyEventsState.radiusKm;
          return fetchNearbyEventsPoint(pt.lat, pt.lng, win.date, win.dateEnd, reqRadius, { force });
        })
      );
      if (reqId !== nearbyFetchSeq) return;

      const dedup = new Map();
      let outsideTw = true;
      let hasJp = false;
      for (const r of results) {
        if (r.region === 'jp') hasJp = true;
        if (r.region !== 'outside_tw') outsideTw = false;
        for (const ev of r.events || []) {
          const dedupKey = ev.id && Number.isFinite(Number(ev.lat)) && Number.isFinite(Number(ev.lng))
            ? `${ev.id}@${Number(ev.lat).toFixed(4)},${Number(ev.lng).toFixed(4)}`
            : ev.id;
          if (!dedup.has(dedupKey)) dedup.set(dedupKey, ev);
        }
      }

      nearbyEventsState.region = hasJp ? 'jp' : (outsideTw ? 'outside_tw' : 'tw');
      nearbyEventsState.events = [...dedup.values()];
      nearbyEventsState.loading = false;
      updateEventsSubTabBadge();
      renderEventMarkersOnMap();
      if (detailSubTab === 'events') renderEventsPanel();
      if (detailSubTab === 'schedule') renderTimeline();
    } catch (err) {
      if (reqId !== nearbyFetchSeq) return;
      nearbyEventsState.loading = false;
      nearbyEventsState.error = err?.message || '活動資料載入失敗，請稍後重試';
      if (detailSubTab === 'events') renderEventsPanel();
    }
  }

  async function probeNearbyEventsAfterStopAdded(stop) {
    const trip = getActiveTrip();
    const day = getActiveDay();
    if (!trip || !day || !stop) return;
    if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lng)) return;
    if (!isInTaiwanBounds(stop.lat, stop.lng) && !isInJapanBounds(stop.lat, stop.lng)) return;

    const win = getActiveDayDateWindow(trip, activeDayIndex);
    try {
      const res = await fetchNearbyEventsPoint(stop.lat, stop.lng, win.date, win.dateEnd, 1.5);
      const list = (res.events || []).filter((ev) => !isEventAddedInDay(ev.id, day));
      // 同步併入當日附近活動快取列表
      const merged = new Map(nearbyEventsState.events.map((e) => [e.id, e]));
      for (const ev of res.events || []) merged.set(ev.id, ev);
      nearbyEventsState.events = [...merged.values()];
      nearbyEventsState.date = win.date;
      nearbyEventsState.dateEnd = win.dateEnd;
      nearbyEventsState.isUndated = win.isUndated;
      updateEventsSubTabBadge();
      renderEventMarkersOnMap();
      if (detailSubTab === 'schedule') renderTimeline();

      if (list.length > 0 && viewMode === 'detail' && app.page?.() === 'trips') {
        showEventSnackbar(`「${stop.name}」附近同期有 ${list.length} 場活動`);
      }
    } catch {}
  }

  function showEventSnackbar(text) {
    const bar = document.getElementById('tripsEventSnackbar');
    const txt = document.getElementById('tripsEventSnackbarText');
    if (!bar || !txt) return;
    if (eventSnackbarTimer) { clearTimeout(eventSnackbarTimer); eventSnackbarTimer = null; }
    txt.textContent = text;
    bar.hidden = false;
    bar.classList.remove('is-hiding');
    requestAnimationFrame(() => bar.classList.add('is-visible'));
    eventSnackbarTimer = setTimeout(hideEventSnackbar, 7500);
  }

  function hideEventSnackbar() {
    const bar = document.getElementById('tripsEventSnackbar');
    if (!bar || bar.hidden) return;
    if (eventSnackbarTimer) { clearTimeout(eventSnackbarTimer); eventSnackbarTimer = null; }
    bar.classList.remove('is-visible');
    bar.classList.add('is-hiding');
    setTimeout(() => {
      if (!bar.classList.contains('is-visible')) {
        bar.hidden = true;
        bar.classList.remove('is-hiding');
      }
    }, 200);
  }

  function clearEventPreviewOnMap() {
    nearbyEventsState.previewEventId = '';
    for (const layer of eventPreviewLayers) {
      try { map?.removeLayer(layer); } catch {}
    }
    eventPreviewLayers = [];
    eventMapMarkers.forEach((m) => {
      m.getElement()?.querySelector('.trips-event-map-pin')?.classList.remove('is-focused');
    });
  }

  function updateEventHaloOnMap(ev) {
    for (const layer of eventPreviewLayers) {
      try { map?.removeLayer(layer); } catch {}
    }
    eventPreviewLayers = [];
    if (!map || !activeMapLib || !ev) return;
    const lat = Number(ev.lat);
    const lng = Number(ev.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const halo = activeMapLib.circleMarker([lat, lng], {
      radius: 17,
      color: '#c2590e',
      weight: 2,
      fillColor: '#c2590e',
      fillOpacity: 0.16,
      interactive: false
    }).addTo(map);
    eventPreviewLayers.push(halo);
  }

  function formatEventDateSpan(startDate, endDate) {
    const s = String(startDate || '').trim();
    const e = String(endDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    const fmt = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
    if (!e || e === s || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return fmt(s);
    return `${fmt(s)}–${fmt(e)}`;
  }

  function renderEventMarkersOnMap() {
    if (!map || !activeMapLib) return;
    for (const m of eventMapMarkers) { try { map.removeLayer(m); } catch {} }
    eventMapMarkers = [];
    if (!showEventPins) return;

    const day = getActiveDay();
    const unadded = nearbyEventsState.events.filter((ev) => !isEventAddedInDay(ev.id, day));
    // 同座標多場活動（例如同一展館或公園同日多檔展覽）微幅環狀錯開約 22m，避免全部疊在同一根圖釘下點不到
    const coordSeen = new Map();
    for (const ev of unadded.slice(0, 28)) {
      if (!Number.isFinite(ev.lat) || !Number.isFinite(ev.lng)) continue;
      const baseKey = `${Number(ev.lat).toFixed(4)},${Number(ev.lng).toFixed(4)}`;
      const dupIdx = coordSeen.get(baseKey) || 0;
      coordSeen.set(baseKey, dupIdx + 1);
      let pinLat = Number(ev.lat);
      let pinLng = Number(ev.lng);
      if (dupIdx > 0) {
        const angle = (dupIdx * 2.39996); // 黃金角螺旋展開
        const radiusDeg = 0.00022 * Math.sqrt(dupIdx);
        pinLat += Math.sin(angle) * radiusDeg;
        pinLng += Math.cos(angle) * radiusDeg;
      }
      const isFocused = nearbyEventsState.previewEventId === ev.id;
      const icon = activeMapLib.divIcon({
        className: '',
        html: `<div class="trips-event-map-pin ${isFocused ? 'is-focused' : ''}">${EVENT_PIN_ICON_SVG}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });
      const marker = activeMapLib.marker([pinLat, pinLng], { icon, zIndexOffset: isFocused ? 420 : 180 }).addTo(map);
      marker._eventId = ev.id;
      const dateStr = formatEventDateSpan(ev.startDate, ev.endDate);
      const subLine = [dateStr, ev.venue || ev.addr].filter(Boolean).join(' · ');
      marker.bindPopup(`<strong>${esc(ev.title)}</strong>${subLine ? `<br><small>${esc(subLine)}</small>` : ''}`);
      marker.on('click', () => {
        nearbyEventsState.previewEventId = ev.id;
        eventMapMarkers.forEach((m) => {
          const matched = m._eventId === ev.id;
          m.getElement()?.querySelector('.trips-event-map-pin')?.classList.toggle('is-focused', matched);
          if (typeof m.setZIndexOffset === 'function') m.setZIndexOffset(matched ? 420 : 180);
        });
        updateEventHaloOnMap(ev);
        if (detailSubTab === 'events') {
          const panel = document.getElementById('tripsPanelEvents');
          panel?.querySelectorAll('[data-ev-browse]').forEach((el) => {
            const isMatch = el.dataset.evBrowse === ev.id;
            el.classList.toggle('is-event', isMatch);
            el.classList.toggle('active', isMatch);
          });
          snapEventCardBelowMap(ev.id);
        }
      });
      eventMapMarkers.push(marker);
    }
  }

  function findClosestStopForEvent(ev, day = getActiveDay()) {
    if (!day?.stops?.length) return { stop: null, idx: -1, distKm: ev.distKm || 0, walkMin: ev.walkMin || 1 };
    let bestStop = null;
    let bestIdx = -1;
    let minKm = Infinity;
    day.stops.forEach((s, i) => {
      if (s.event?.id === ev.id) return;
      const d = haversineKm(s, ev);
      if (d < minKm) { minKm = d; bestStop = s; bestIdx = i; }
    });
    if (!bestStop) return { stop: null, idx: -1, distKm: ev.distKm || 0, walkMin: ev.walkMin || 1 };
    const km = Math.max(0.1, +minKm.toFixed(1));
    return { stop: bestStop, idx: bestIdx, distKm: km, walkMin: Math.max(1, Math.round(minKm * 13)) };
  }

  function previewEventOnMap(ev, opts = {}) {
    if (!map || !activeMapLib || !ev) return;
    try { map.closePopup(); } catch {}
    nearbyEventsState.previewEventId = ev.id;
    const wasHidden = !showEventPins;
    showEventPins = true;
    const pinBtn = document.getElementById('tripsEventPinsBtn');
    if (pinBtn) { pinBtn.classList.add('active'); pinBtn.setAttribute('aria-pressed', 'true'); }
    if (wasHidden || !eventMapMarkers.length) {
      renderEventMarkersOnMap();
    } else {
      eventMapMarkers.forEach((m) => {
        const matched = m._eventId === ev.id;
        m.getElement()?.querySelector('.trips-event-map-pin')?.classList.toggle('is-focused', matched);
        if (typeof m.setZIndexOffset === 'function') m.setZIndexOffset(matched ? 420 : 180);
      });
    }

    const lat = Number(ev.lat);
    const lng = Number(ev.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

    updateEventHaloOnMap(ev);

    // 若活動已加入本日行程，同步高亮該站編號圖釘
    const day = getActiveDay();
    const matchedStop = day?.stops?.find((s) => s.event && s.event.id === ev.id);
    if (matchedStop) {
      activeStopId = matchedStop.id;
      mapMarkers.forEach((m) => {
        m.getElement()?.querySelector('.trips-num-marker')?.classList.toggle('active', m._tripStopId === activeStopId);
      });
    }

    const doFly = () => {
      if (nearbyEventsState.previewEventId !== ev.id || !map) return;
      map.invalidateSize({ animate: false });
      map.flyTo([lat, lng], 15, { duration: 0.45 });
    };

    if (opts.deferFly) {
      // 比照行程卡片：待下方捲動與置頂地圖 portal 同步完成後再執行 flyTo，避免搬移 DOM 中斷飛行縮放
      requestAnimationFrame(() => requestAnimationFrame(doFly));
    } else {
      doFly();
    }
  }

  function buildEventSearchFallbackUrl(title, venue) {
    const q = `${title || ''} ${venue || ''}`.trim();
    return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  }

  function openEventDetailSheet(stopOrEvent) {
    const isStop = Boolean(stopOrEvent?.event);
    const ev = isStop ? stopOrEvent.event : stopOrEvent;
    const disp = isStop ? null : getDisplayEventFields(ev);
    const title = isStop ? stopOrEvent.name : disp.title;
    const addr = isStop ? stopOrEvent.addr : (disp.addr || disp.venue);
    const venue = isStop ? '' : disp.venue;
    const catLabel = ev.categoryLabel || '活動';
    const dateRange = ev.startDate && ev.endDate
      ? (ev.startDate === ev.endDate ? ev.startDate : `${ev.startDate} 至 ${ev.endDate}`)
      : '依官方公告';
    const hoursText = ev.hours || '依官方公告';
    const priceText = (isStop ? ev.price : disp.price) || '依官方公告';
    const sourceText = ev.source || '文化部藝文活動';
    const hasOfficialUrl = Boolean(ev.sourceUrl && /^https?:\/\//i.test(ev.sourceUrl));
    const linkUrl = hasOfficialUrl ? ev.sourceUrl : buildEventSearchFallbackUrl(title, venue || addr);
    const linkLabel = hasOfficialUrl ? '前往官方活動頁面' : '搜尋此活動官方公告';

    const titleEl = document.getElementById('tripsEventDetailTitle');
    const bodyEl = document.getElementById('tripsEventDetailBody');
    if (titleEl) titleEl.textContent = title;
    if (bodyEl) {
      bodyEl.innerHTML = `
        <div class="trips-event-detail-card">
          <div class="trips-event-detail-row"><span class="trips-event-detail-key">活動類別</span><span class="trips-event-detail-val">${esc(catLabel)}</span></div>
          ${venue && venue !== addr ? `<div class="trips-event-detail-row"><span class="trips-event-detail-key">活動場館</span><span class="trips-event-detail-val">${esc(venue)}</span></div>` : ''}
          <div class="trips-event-detail-row"><span class="trips-event-detail-key">活動地點</span><span class="trips-event-detail-val">${esc(addr || '未提供地址')}</span></div>
          <div class="trips-event-detail-row"><span class="trips-event-detail-key">活動日期</span><span class="trips-event-detail-val">${esc(dateRange)}</span></div>
          <div class="trips-event-detail-row"><span class="trips-event-detail-key">場次時段</span><span class="trips-event-detail-val">${esc(hoursText)}</span></div>
          <div class="trips-event-detail-row"><span class="trips-event-detail-key">票價資訊</span><span class="trips-event-detail-val">${esc(priceText)}</span></div>
          <div class="trips-event-detail-row"><span class="trips-event-detail-key">資料來源</span><span class="trips-event-detail-val">${esc(sourceText)}</span></div>
        </div>
        <p class="trips-event-disclaimer">實際開館與休館時段請以官方公告為準。</p>
        <div class="trips-event-detail-actions">
          <a class="trips-btn-primary trips-event-link-btn" href="${esc(linkUrl)}" target="_blank" rel="noopener noreferrer">${linkLabel}</a>
        </div>
      `;
    }
    openSheet('tripsEventDetailSheet');
  }

  function openAddEventSheet(ev) {
    const trip = getActiveTrip();
    const day = getActiveDay();
    if (!trip || !day || !ev) return;
    if (isTripEnded(trip)) {
      app.toast('已結束的旅程無法編輯，可複製為新行程');
      return;
    }
    const already = isEventAddedInDay(ev.id, day);
    const rel = findClosestStopForEvent(ev, day);
    const recIdx = day.stops.length ? Math.min(day.stops.length, (rel.idx >= 0 ? rel.idx : day.stops.length - 1) + 1) : 0;

    const posOptions = [];
    if (!day.stops.length) {
      posOptions.push({ idx: 0, isRec: true, label: '設為本日第 1 站' });
    } else {
      posOptions.push({ idx: 0, isRec: false, label: '排在本日第 1 站' });
      day.stops.forEach((s, i) => {
        const isRec = (i + 1) === recIdx;
        posOptions.push({
          idx: i + 1,
          isRec,
          label: isRec
            ? `推薦：接在「${i + 1}. ${s.name}」後面（距 ${rel.distKm} 公里）`
            : `接在「${i + 1}. ${s.name}」後面${i === day.stops.length - 1 ? '（行程最後）' : ''}`
        });
      });
    }

    const hasOfficialUrl = Boolean(ev.sourceUrl && /^https?:\/\//i.test(ev.sourceUrl));
    const linkUrl = hasOfficialUrl ? ev.sourceUrl : buildEventSearchFallbackUrl(ev.title, ev.venue);
    const linkLabel = hasOfficialUrl ? '前往官方活動頁面' : '搜尋此活動官方公告';

    const titleEl = document.getElementById('tripsAddEventTitle');
    const bodyEl = document.getElementById('tripsAddEventBody');
    if (titleEl) titleEl.textContent = ev.title;
    if (bodyEl) {
      bodyEl.innerHTML = `
        <div class="trips-event-detail-card">
          ${rel.stop ? `<div class="trips-event-detail-row"><span class="trips-event-detail-key">相對位置</span><span class="trips-event-detail-val">距第 ${rel.idx + 1} 站「${esc(rel.stop.name)}」約 ${rel.distKm} 公里（步行約 ${rel.walkMin} 分）</span></div>` : ''}
          <div class="trips-event-detail-row"><span class="trips-event-detail-key">活動場館</span><span class="trips-event-detail-val">${esc(ev.venue || ev.addr)}</span></div>
          <div class="trips-event-detail-row"><span class="trips-event-detail-key">日期時段</span><span class="trips-event-detail-val">${esc(ev.startDate)}${ev.endDate && ev.endDate !== ev.startDate ? ` 至 ${esc(ev.endDate)}` : ''}${ev.hours ? `（${esc(ev.hours)}）` : ''}</span></div>
          <div class="trips-event-detail-row"><span class="trips-event-detail-key">票價資訊</span><span class="trips-event-detail-val">${esc(ev.price || '依官方公告')}</span></div>
        </div>
        ${already ? `
          <div class="trips-event-already-note">此活動已安排在本日行程路線中。</div>
          <div class="trips-event-detail-actions">
            <a class="trips-soft-btn trips-event-link-btn" href="${esc(linkUrl)}" target="_blank" rel="noopener noreferrer">${linkLabel}</a>
          </div>
        ` : `
          <label class="trips-field">插入路線順序
            <select id="tripsAddEventPosSelect" class="trips-input">
              ${posOptions.map((o) => `<option value="${o.idx}" ${o.isRec ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
            </select>
          </label>
          <label class="trips-event-check-row">
            <input type="checkbox" id="tripsAddEventSyncBooking" ${ev.price && ev.price !== '免費入場' ? 'checked' : ''} />
            <span>同步記到旅程「預訂」分頁</span>
          </label>
          <p class="trips-event-disclaimer">實際開館與休館時段請以官方公告為準。</p>
          <div class="trips-event-detail-actions">
            <a class="trips-soft-btn trips-event-link-btn" href="${esc(linkUrl)}" target="_blank" rel="noopener noreferrer">${linkLabel}</a>
            <button type="button" class="trips-btn-primary" id="tripsConfirmAddEventBtn">加入 ${esc(day.label)} 行程</button>
          </div>
        `}
      `;

      document.getElementById('tripsConfirmAddEventBtn')?.addEventListener('click', () => {
        const liveTrip = getActiveTrip();
        const liveDay = getActiveDay();
        if (!liveTrip || !liveDay) return;
        if (liveDay.stops.length >= 40) { app.toast('單日最多 40 個景點'); return; }
        const insertIdx = Math.max(0, Math.min(liveDay.stops.length, Number(document.getElementById('tripsAddEventPosSelect')?.value ?? liveDay.stops.length)));
        const syncBooking = Boolean(document.getElementById('tripsAddEventSyncBooking')?.checked);
        const newStop = {
          id: 'st-' + randomHex(6),
          name: String(ev.title || '活動').slice(0, 120),
          addr: String(ev.venue || ev.addr || '').slice(0, 240),
          lat: +Number(ev.lat).toFixed(6),
          lng: +Number(ev.lng).toFixed(6),
          stayMin: 75,
          note: '',
          placeId: '',
          updatedAt: Date.now(),
          addedBy: getEditorProfile().name,
          event: {
            id: String(ev.id || '').slice(0, 64),
            category: ev.category || 'activity',
            categoryLabel: ev.categoryLabel || '活動',
            startDate: ev.startDate || '',
            endDate: ev.endDate || '',
            hours: ev.hours || '',
            price: ev.price || '',
            source: ev.source || '文化部藝文活動',
            sourceUrl: ev.sourceUrl || ''
          }
        };
        liveDay.stops.splice(insertIdx, 0, newStop);

        if (syncBooking) {
          ensureTripCollections(liveTrip);
          if (liveTrip.data.bookings.length < 60) {
            liveTrip.data.bookings.push({
              id: 'bk-' + randomHex(6),
              type: 'ticket',
              title: newStop.name,
              code: '',
              dateTime: `${nearbyEventsState.date}${ev.hours ? ' ' + ev.hours : ''}`.slice(0, 60),
              location: String(ev.venue || ev.addr || '').slice(0, 200),
              note: [ev.price, ev.sourceUrl].filter(Boolean).join(' · ').slice(0, 400),
              updatedAt: Date.now()
            });
          }
        }

        activeStopId = newStop.id;
        pendingStopMotion = { [newStop.id]: 'is-stop-pop' };
        clearEventPreviewOnMap();
        markTripDirtyAndScheduleSync(liveTrip);
        closeSheet('tripsAddEventSheet');
        renderDetailHeader();
        updateEventsSubTabBadge();
        computeRouteAndRender(true);
        renderEventMarkersOnMap();
        if (detailSubTab === 'events') renderEventsPanel();
        app.toast(`已將「${newStop.name}」安排至第 ${insertIdx + 1} 站`);
      });
    }
    openSheet('tripsAddEventSheet');
  }

  function renderEventsPanel() {
    const panel = document.getElementById('tripsPanelEvents');
    if (!panel) return;
    const trip = getActiveTrip();
    const day = getActiveDay();
    if (!trip || !day) return;

    const cats = [
      { id: 'all', label: '全部' },
      { id: 'exhibition', label: '展覽' },
      { id: 'market', label: '市集' },
      { id: 'performance', label: '表演' },
      { id: 'activity', label: '其他' }
    ];

    const hintLines = [];
    if (nearbyEventsState.modeHint) hintLines.push(nearbyEventsState.modeHint);
    if (nearbyEventsState.isUndated) hintLines.push('尚未設定旅程日期，目前顯示今日起 7 天內進行中活動，設定日期後可精準篩選當日場次');

    // 無景點且未偵測到縣市時：顯示縣市快選列＋目前定位按鈕（絕不空白）
    if (nearbyEventsState.mode === 'pick_city' && !nearbyEventsState.loading) {
      panel.innerHTML = `
        <div class="trips-events-empty-card">
          <div class="trips-events-empty-title">選擇地區探索同期活動</div>
          <p class="trips-events-empty-desc">本日尚未安排景點，可先選擇縣市或使用目前位置瀏覽活動，再直接加入成為第 1 站。</p>
          <div class="trips-events-city-grid">
            ${ALL_CITY_PRESETS.map((c) => `<button type="button" class="trips-soft-btn" data-ev-city="${esc(c.name)}">${esc(c.name)}</button>`).join('')}
          </div>
          <button type="button" class="trips-btn-primary trips-events-gps-btn" id="tripsEventsUseGpsBtn">使用目前位置查詢</button>
        </div>
      `;
      panel.querySelectorAll('[data-ev-city]').forEach((b) => b.addEventListener('click', () => {
        nearbyEventsState.selectedCity = b.dataset.evCity;
        ensureNearbyEventsForActiveDay(true);
      }));
      document.getElementById('tripsEventsUseGpsBtn')?.addEventListener('click', () => {
        document.getElementById('tripsLocateBtn')?.click();
        setTimeout(() => ensureNearbyEventsForActiveDay(true), 1200);
      });
      notifyLayoutHeight();
      return;
    }

    const filtered = nearbyEventsState.events
      .filter((ev) => nearbyEventsState.category === 'all' || ev.category === nearbyEventsState.category)
      .map((ev) => ({ ...ev, rel: findClosestStopForEvent(ev, day) }));

    // 依最近行程站點分組（若無站點則統一為單一列表）
    const groups = new Map();
    if (day.stops.length) {
      for (const ev of filtered) {
        const key = ev.rel.stop ? ev.rel.stop.id : 'nearby';
        if (!groups.has(key)) {
          groups.set(key, {
            idx: ev.rel.idx,
            label: ev.rel.stop ? `${ev.rel.stop.name} 周邊` : '行程周邊',
            items: []
          });
        }
        groups.get(key).items.push(ev);
      }
      for (const g of groups.values()) {
        g.items.sort((a, b) => a.rel.distKm - b.rel.distKm);
      }
    } else {
      groups.set('area', { idx: -1, label: nearbyEventsState.selectedCity ? `${nearbyEventsState.selectedCity} 同期活動` : '周邊同期活動', items: filtered });
    }
    const sortedGroups = [...groups.values()].sort((a, b) => a.idx - b.idx);

    const citySwitcherHtml = nearbyEventsState.mode === 'city'
      ? `<div class="trips-events-city-row">${TW_CITY_PRESETS.slice(0, 8).map((c) => `<button type="button" class="trips-soft-btn ${nearbyEventsState.selectedCity === c.name ? 'is-selected' : ''}" data-ev-city="${esc(c.name)}">${esc(c.name)}</button>`).join('')}</div>`
      : '';

    let bodyContent = '';
    if (nearbyEventsState.loading) {
      bodyContent = `<div class="trips-hint">查詢當日同期活動中…</div>`;
    } else if (nearbyEventsState.error) {
      bodyContent = `<div class="trips-hint warn">${esc(nearbyEventsState.error)} <button type="button" class="trips-soft-btn" id="tripsEventsRetryBtn">重試</button></div>`;
    } else if (nearbyEventsState.region === 'outside_tw') {
      bodyContent = `<div class="trips-hint">目前免費藝文活動資料涵蓋台灣與日本主要城市（BODIK／東京開放資料）。</div>`;
    } else if (!filtered.length) {
      bodyContent = nearbyEventsState.region === 'jp'
        ? `<div class="trips-hint">此日期與地點查無日本開放資料活動（目前以大阪、東京台場、名古屋等有更新 Open Data 的區域為主）。</div>`
        : `<div class="trips-hint">此條件下查無當日進行中活動，可嘗試放寬搜尋距離或切換類別。</div>`;
    } else {
      bodyContent = sortedGroups.map((g) => `
        <div class="trips-events-group">
          <div class="trips-events-group-head">
            ${g.idx >= 0 ? `<span class="trips-events-group-num">${g.idx + 1}</span>` : ''}
            <span>${esc(g.label)}（${g.items.length}）</span>
          </div>
          ${g.items.map((ev) => {
            const added = isEventAddedInDay(ev.id, day);
            const isPrev = nearbyEventsState.previewEventId === ev.id;
            const dateSpan = formatEventDateSpan(ev.startDate, ev.endDate);
            const disp = getDisplayEventFields(ev);
            const canTranslate = isTranslatableEvent(ev);
            const isTranslated = eventShowTranslated.has(ev.id);
            const isTranslating = eventTranslatingIds.has(ev.id);
            const placeText = disp.venue && disp.addr && !disp.venue.includes(disp.addr) && !disp.addr.includes(disp.venue)
              ? `${disp.venue}（${disp.addr}）`
              : (disp.venue || disp.addr || '');
            const distText = Number.isFinite(ev.rel?.distKm) && ev.rel.distKm > 0 ? `約 ${ev.rel.distKm.toFixed(1)} km` : '';
            const metaLine = [placeText, ev.hours, distText].filter(Boolean).join(' · ');
            return `
              <article class="trips-stop-card trips-event-browse-card ${isPrev ? 'is-event active' : ''}" data-ev-browse="${esc(ev.id)}">
                <div class="trips-event-browse-top">
                  <div class="trips-event-browse-tags">
                    <span class="trips-event-cat-pill">${esc(ev.categoryLabel || '活動')}</span>
                    ${dateSpan ? `<span class="trips-event-price-text">${esc(dateSpan)}</span>` : ''}
                    <span class="trips-event-price-text">${esc(disp.price || '依官方公告')}</span>
                  </div>
                </div>
                <div class="trips-stop-name">${esc(disp.title)}</div>
                <div class="trips-stop-addr">${esc(metaLine)}</div>
                <div class="trips-stop-footer">
                  <div class="trips-stop-tools">
                    <button type="button" class="trips-soft-btn" data-ev-act="detail" data-ev-id="${esc(ev.id)}">活動詳情</button>
                    ${canTranslate
                      ? `<button type="button" class="trips-soft-btn ${isTranslated ? 'is-selected' : ''} ${isTranslating ? 'is-loading' : ''}" data-ev-act="translate" data-ev-id="${esc(ev.id)}" ${isTranslating ? 'disabled' : ''}>${isTranslating ? '翻譯中…' : (isTranslated ? '原文' : '翻譯')}</button>`
                      : ''}
                  </div>
                  ${added
                    ? `<span class="trips-event-added-pill">已在行程中</span>`
                    : (isTripEnded(trip) ? '' : `<button type="button" class="trips-soft-btn is-event-add" data-ev-act="add" data-ev-id="${esc(ev.id)}">加入行程</button>`)}
                </div>
              </article>
            `;
          }).join('')}
        </div>
      `).join('');
    }

    panel.innerHTML = `
      <div class="trips-events-toolbar">
        <div class="trips-events-filter-row">
          ${cats.map((c) => `<button type="button" class="trips-chip-btn ${nearbyEventsState.category === c.id ? 'active' : ''}" data-ev-cat="${c.id}">${c.label}</button>`).join('')}
        </div>
      </div>
      ${citySwitcherHtml}
      ${hintLines.length ? `<div class="trips-events-hint-bar">${hintLines.map((h) => `<div>${esc(h)}</div>`).join('')}</div>` : ''}
      <div class="trips-events-list">${bodyContent}</div>
    `;

    panel.querySelectorAll('[data-ev-cat]').forEach((b) => b.addEventListener('click', () => {
      nearbyEventsState.category = b.dataset.evCat;
      renderEventsPanel();
    }));
    panel.querySelectorAll('[data-ev-city]').forEach((b) => b.addEventListener('click', () => {
      nearbyEventsState.selectedCity = b.dataset.evCity;
      ensureNearbyEventsForActiveDay(true);
    }));
    document.getElementById('tripsEventsRetryBtn')?.addEventListener('click', () => ensureNearbyEventsForActiveDay(true));

    // 點擊活動卡片本體：比照行程卡片選取高亮、置頂於地圖正下方並飛移地圖聚焦
    panel.querySelectorAll('[data-ev-browse]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('button, a')) return;
        const ev = nearbyEventsState.events.find((x) => x.id === card.dataset.evBrowse);
        if (!ev) return;
        nearbyEventsState.previewEventId = ev.id;
        panel.querySelectorAll('[data-ev-browse]').forEach((el) => {
          const isMatch = el.dataset.evBrowse === ev.id;
          el.classList.toggle('is-event', isMatch);
          el.classList.toggle('active', isMatch);
        });
        snapEventCardBelowMap(ev.id);
        previewEventOnMap(ev, { deferFly: true });
      });
    });

    panel.querySelectorAll('[data-ev-act]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const ev = nearbyEventsState.events.find((x) => x.id === btn.dataset.evId);
        if (!ev) return;
        const act = btn.dataset.evAct;
        if (act === 'locate') {
          previewEventOnMap(ev);
          renderEventsPanel();
        } else if (act === 'detail') {
          openEventDetailSheet(ev);
        } else if (act === 'translate') {
          toggleEventTranslation(ev);
        } else if (act === 'add') {
          previewEventOnMap(ev);
          openAddEventSheet(ev);
        }
      });
    });

    notifyLayoutHeight();
  }

  document.getElementById('tripsAllDaysBtn')?.addEventListener('click', () => {
    setAllDaysOverview(!allDaysOverview);
  });
  document.getElementById('tripsEventPinsBtn')?.addEventListener('click', () => {
    if (allDaysOverview) setAllDaysOverview(false);
    setShowEventPins(!showEventPins);
  });

  document.getElementById('tripsEventSnackbarViewBtn')?.addEventListener('click', () => {
    hideEventSnackbar();
    switchDetailSubTab('events', true);
  });
  document.getElementById('tripsEventSnackbarCloseBtn')?.addEventListener('click', hideEventSnackbar);

  // =========================================================================
  // Sheet 邏輯：建立/編輯旅程、加入旅程、搜尋景點、編輯景點、獨立邀請
  // =========================================================================
  let editingTripLocalId = '';
  let formSelectedCover = 'preset:mountain';

  function renderCoverPicker() {
    const box = document.getElementById('tripsCoverPicker');
    if (!box) return;
    const isCustom = isValidImageDataUrl(formSelectedCover);
    box.innerHTML = PRESET_KEYS.map((k) => {
      const val = 'preset:' + k;
      return `<button type="button" class="trips-cover-swatch ${formSelectedCover === val ? 'active' : ''}" data-cover-val="${val}" title="${COVER_PRESETS[k].label}">${renderPresetSvg(k)}</button>`;
    }).join('') + (isCustom
      ? `<button type="button" class="trips-cover-swatch active" data-cover-val="custom" title="已上傳的自訂照片"><img src="${formSelectedCover}" alt="" style="width:100%;height:100%;object-fit:cover;" /></button>`
      : '');

    box.querySelectorAll('[data-cover-val]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.coverVal !== 'custom') {
          formSelectedCover = btn.dataset.coverVal;
          renderCoverPicker();
        }
      });
    });
  }

  function openTripFormSheet(localId = '') {
    editingTripLocalId = localId;
    const existing = localId ? getTripById(localId) : null;
    const ended = Boolean(existing && isTripEnded(existing));
    const editFields = document.getElementById('tripsFormEditFields');
    const endedBox = document.getElementById('tripsFormEndedBox');
    const saveBtn = document.getElementById('tripsFormSaveBtn');
    const dupBtn = document.getElementById('tripsFormDuplicateBtn');
    const delBtn = document.getElementById('tripsFormDeleteBtn');

    if (editFields) editFields.hidden = ended;
    if (endedBox) {
      endedBox.hidden = !ended;
      if (ended && existing) {
        const stopCount = (existing.data.days || []).reduce((acc, d) => acc + (d.stops || []).length, 0);
        const titleEl = document.getElementById('tripsFormEndedTitle');
        const metaEl = document.getElementById('tripsFormEndedMeta');
        if (titleEl) titleEl.textContent = existing.data.title;
        if (metaEl) metaEl.textContent = `${formatTripDateRange(existing.data)}${stopCount ? ` · ${stopCount} 個景點` : ''}`;
      }
    }

    document.getElementById('tripsFormTitle').textContent = ended ? '已結束旅程' : (existing ? '編輯旅程設定' : '新增旅程');
    if (saveBtn) {
      saveBtn.hidden = ended;
      saveBtn.textContent = existing ? '儲存設定' : '建立並開始排程';
    }
    if (dupBtn) {
      dupBtn.hidden = !existing;
      dupBtn.className = ended ? 'trips-btn-primary' : 'trips-btn-secondary';
    }
    if (delBtn) delBtn.hidden = !existing;

    if (!ended) {
      document.getElementById('tripsFormNameInput').value = existing ? existing.data.title : '';
      document.getElementById('tripsFormStartInput').value = existing ? (existing.data.startDate || '') : '';
      document.getElementById('tripsFormEndInput').value = existing ? (existing.data.endDate || '') : '';
      updateFormDateTriggerUI();
      document.getElementById('tripsFormDaysInput').value = String(existing ? existing.data.days.length : 2);
      document.getElementById('tripsCoverFileInput').value = '';
      formSelectedCover = existing ? (existing.data.cover || 'preset:mountain') : ('preset:' + PRESET_KEYS[store.trips.length % PRESET_KEYS.length]);
      renderCoverPicker();
    }
    openSheet('tripsFormSheet');
    if (!ended) setTimeout(() => document.getElementById('tripsFormNameInput')?.focus(), 120);
  }

  // 自動依據出發日與結束日同步天數
  function syncDaysFromDateInputs() {
    const s = document.getElementById('tripsFormStartInput').value;
    const e = document.getElementById('tripsFormEndInput').value;
    if (s && e) {
      const diff = Math.round((new Date(e + 'T00:00:00Z') - new Date(s + 'T00:00:00Z')) / 86400000) + 1;
      if (diff >= 1 && diff <= 30) document.getElementById('tripsFormDaysInput').value = String(diff);
    }
  }

  // ===== 旅程日期區間選擇器（單一視窗連點起訖日期） =====
  const DRP_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
  let drpStart = '';
  let drpEnd = '';
  let drpMonthsStart = null; // { y, m } (m: 0-11)
  let drpMonthsCount = 14;

  function getLocalTodayIso() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function diffDaysInclusive(startIso, endIso) {
    if (!startIso || !endIso) return 0;
    return Math.round((new Date(endIso + 'T00:00:00Z') - new Date(startIso + 'T00:00:00Z')) / 86400000) + 1;
  }

  function formatDrpDateShort(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
    const [y, m, d] = iso.split('-').map(Number);
    const wd = DRP_WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
    const curY = new Date().getFullYear();
    return y === curY ? `${m}月${d}日 (${wd})` : `${y}/${m}/${d} (${wd})`;
  }

  function updateFormDateTriggerUI() {
    const s = document.getElementById('tripsFormStartInput')?.value || '';
    const e = document.getElementById('tripsFormEndInput')?.value || '';
    const sEl = document.getElementById('tripsFormStartDisplay');
    const eEl = document.getElementById('tripsFormEndDisplay');
    const badgeEl = document.getElementById('tripsFormRangeBadge');
    if (sEl) {
      sEl.textContent = s ? formatDrpDateShort(s) : '選擇日期';
      sEl.classList.toggle('is-empty', !s);
    }
    if (eEl) {
      eEl.textContent = e ? formatDrpDateShort(e) : '選擇日期';
      eEl.classList.toggle('is-empty', !e);
    }
    if (badgeEl) {
      const days = s && e ? diffDaysInclusive(s, e) : (s ? 1 : 0);
      if (days > 0) {
        badgeEl.textContent = `${days}天`;
        badgeEl.hidden = false;
      } else {
        badgeEl.hidden = true;
      }
    }
  }

  function buildDrpMonthHtml(year, monthIdx, todayIso) {
    const firstDay = new Date(Date.UTC(year, monthIdx, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    const monthKey = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
    let cells = '';
    for (let i = 0; i < firstDay; i++) {
      cells += '<div class="trips-drp-cell is-pad" aria-hidden="true"></div>';
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${monthKey}-${String(day).padStart(2, '0')}`;
      const isToday = iso === todayIso;
      const wd = (firstDay + day - 1) % 7;
      const isWeekend = wd === 0 || wd === 6;
      const isRowStart = wd === 0 || day === 1;
      const isRowEnd = wd === 6 || day === daysInMonth;
      cells += `
        <button type="button" class="trips-drp-cell${isToday ? ' is-today' : ''}${isWeekend ? ' is-weekend' : ''}${isRowStart ? ' is-row-start' : ''}${isRowEnd ? ' is-row-end' : ''}" data-drp-date="${iso}" aria-label="${year}年${monthIdx + 1}月${day}日">
          <span class="trips-drp-day-pill">
            <span class="trips-drp-day-num">${day}</span>
          </span>
          <span class="trips-drp-day-sub" aria-hidden="true">${isToday ? '今天' : ''}</span>
        </button>`;
    }
    return `
      <section class="trips-drp-month" data-drp-month="${monthKey}">
        <div class="trips-drp-month-title">${year}年 ${monthIdx + 1}月</div>
        <div class="trips-drp-grid">${cells}</div>
      </section>`;
  }

  function renderDrpMonths(baseYear, baseMonth, count) {
    const host = document.getElementById('tripsDrpMonths');
    if (!host) return;
    drpMonthsStart = { y: baseYear, m: baseMonth };
    drpMonthsCount = count;
    const todayIso = getLocalTodayIso();
    let html = '';
    for (let i = 0; i < count; i++) {
      const totalM = baseYear * 12 + baseMonth + i;
      const y = Math.floor(totalM / 12);
      const m = totalM % 12;
      html += buildDrpMonthHtml(y, m, todayIso);
    }
    html += `
      <div class="trips-drp-more-wrap">
        <button type="button" class="trips-drp-more-btn" id="tripsDrpMoreBtn">顯示更多月份</button>
      </div>`;
    host.innerHTML = html;
  }

  function syncDrpSelectionUI() {
    const host = document.getElementById('tripsDrpMonths');
    if (host) {
      const hasRange = !!(drpStart && drpEnd && drpEnd > drpStart);
      const isSameDay = !!(drpStart && drpEnd && drpEnd === drpStart);
      host.querySelectorAll('.trips-drp-cell[data-drp-date]').forEach((btn) => {
        const iso = btn.dataset.drpDate;
        const isStart = !!drpStart && iso === drpStart;
        const isEnd = !!drpEnd && iso === drpEnd;
        const inRange = hasRange && iso > drpStart && iso < drpEnd;
        btn.classList.toggle('is-start', isStart);
        btn.classList.toggle('is-end', isEnd);
        btn.classList.toggle('is-same-day', isSameDay && isStart);
        btn.classList.toggle('is-range-start', hasRange && isStart);
        btn.classList.toggle('is-range-end', hasRange && isEnd);
        btn.classList.toggle('is-in-range', inRange);
        btn.setAttribute('aria-pressed', String(isStart || isEnd));
        const sub = btn.querySelector('.trips-drp-day-sub');
        if (sub) {
          if (isSameDay && isStart) sub.textContent = '當日';
          else if (isStart) sub.textContent = '出發';
          else if (isEnd) sub.textContent = '結束';
          else if (btn.classList.contains('is-today')) sub.textContent = '今天';
          else sub.textContent = '';
        }
      });
    }

    const startSum = document.getElementById('tripsDrpStartSummary');
    const endSum = document.getElementById('tripsDrpEndSummary');
    const startVal = document.getElementById('tripsDrpStartVal');
    const endVal = document.getElementById('tripsDrpEndVal');
    const nightsPill = document.getElementById('tripsDrpNightsPill');
    const clearBtn = document.getElementById('tripsDrpClearBtn');
    const confirmBtn = document.getElementById('tripsDrpConfirmBtn');

    if (startVal) {
      startVal.textContent = drpStart ? formatDrpDateShort(drpStart) : '請選擇';
      startVal.classList.toggle('is-placeholder', !drpStart);
    }
    if (endVal) {
      endVal.textContent = drpEnd ? formatDrpDateShort(drpEnd) : '請選擇';
      endVal.classList.toggle('is-placeholder', !drpEnd);
    }
    if (startSum) startSum.classList.toggle('is-active', !drpStart);
    if (endSum) endSum.classList.toggle('is-active', !!drpStart && !drpEnd);

    const days = drpStart && drpEnd ? diffDaysInclusive(drpStart, drpEnd) : (drpStart ? 1 : 0);
    if (nightsPill) {
      if (days > 0) {
        nightsPill.textContent = `${days}天`;
        nightsPill.hidden = false;
      } else {
        nightsPill.hidden = true;
      }
    }
    if (clearBtn) {
      clearBtn.disabled = !drpStart && !drpEnd;
    }
    if (confirmBtn) {
      if (drpStart && drpEnd) {
        confirmBtn.textContent = `確認（共 ${days} 天）`;
      } else if (drpStart) {
        confirmBtn.textContent = '確認（1 天）';
      } else {
        confirmBtn.textContent = '不指定日期';
      }
    }
  }

  function openDateRangePicker() {
    drpStart = document.getElementById('tripsFormStartInput')?.value || '';
    drpEnd = document.getElementById('tripsFormEndInput')?.value || '';
    const now = new Date();
    let startTotal = now.getFullYear() * 12 + now.getMonth();
    let endTotal = startTotal + 13;
    if (drpStart && /^\d{4}-\d{2}-\d{2}$/.test(drpStart)) {
      const [sy, sm] = drpStart.split('-').map(Number);
      const sTotal = sy * 12 + (sm - 1);
      if (sTotal < startTotal) startTotal = sTotal;
      if (sTotal + 2 > endTotal) endTotal = sTotal + 2;
    }
    if (drpEnd && /^\d{4}-\d{2}-\d{2}$/.test(drpEnd)) {
      const [ey, em] = drpEnd.split('-').map(Number);
      const eTotal = ey * 12 + (em - 1);
      if (eTotal + 2 > endTotal) endTotal = eTotal + 2;
    }
    renderDrpMonths(Math.floor(startTotal / 12), startTotal % 12, Math.max(14, endTotal - startTotal + 1));
    syncDrpSelectionUI();
    openSheet('tripsDateRangeSheet');

    const targetMonthKey = drpStart ? drpStart.slice(0, 7) : getLocalTodayIso().slice(0, 7);
    requestAnimationFrame(() => {
      const host = document.getElementById('tripsDrpMonths');
      const sec = host?.querySelector(`[data-drp-month="${targetMonthKey}"]`);
      if (host && sec) {
        host.scrollTop = Math.max(0, sec.offsetTop - 6);
      }
    });
  }

  document.getElementById('tripsFormDateTrigger')?.addEventListener('click', openDateRangePicker);

  document.getElementById('tripsDrpMonths')?.addEventListener('click', (e) => {
    const moreBtn = e.target.closest('#tripsDrpMoreBtn');
    if (moreBtn && drpMonthsStart) {
      const host = document.getElementById('tripsDrpMonths');
      const prevTop = host ? host.scrollTop : 0;
      renderDrpMonths(drpMonthsStart.y, drpMonthsStart.m, drpMonthsCount + 6);
      syncDrpSelectionUI();
      if (host) host.scrollTop = prevTop;
      return;
    }
    const cell = e.target.closest('.trips-drp-cell[data-drp-date]');
    if (!cell) return;
    const iso = cell.dataset.drpDate;
    if (!iso) return;

    if (!drpStart || (drpStart && drpEnd)) {
      drpStart = iso;
      drpEnd = '';
    } else if (iso < drpStart) {
      drpStart = iso;
      drpEnd = '';
    } else {
      const days = diffDaysInclusive(drpStart, iso);
      if (days > 30) {
        app.toast('旅程最多支援 30 天，請重新選擇結束日期');
        return;
      }
      drpEnd = iso;
    }
    syncDrpSelectionUI();
  });

  document.getElementById('tripsDrpClearBtn')?.addEventListener('click', () => {
    drpStart = '';
    drpEnd = '';
    syncDrpSelectionUI();
  });

  document.getElementById('tripsDrpConfirmBtn')?.addEventListener('click', () => {
    const finalStart = drpStart || '';
    const finalEnd = drpStart ? (drpEnd || drpStart) : '';
    const startEl = document.getElementById('tripsFormStartInput');
    const endEl = document.getElementById('tripsFormEndInput');
    if (startEl) startEl.value = finalStart;
    if (endEl) endEl.value = finalEnd;
    updateFormDateTriggerUI();
    syncDaysFromDateInputs();
    closeSheet('tripsDateRangeSheet');
  });

  document.getElementById('tripsCoverFileInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
      app.toast('請選擇 8 MB 以下的 JPG、PNG 或 WebP 圖片');
      return;
    }
    const statusEl = document.getElementById('tripsCoverUploadStatus');
    if (statusEl) statusEl.hidden = false;
    const url = URL.createObjectURL(file);
    try {
      await new Promise((r) => requestAnimationFrame(r));
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 160;
      const size = Math.min(img.naturalWidth, img.naturalHeight);
      canvas.getContext('2d').drawImage(img, (img.naturalWidth - size) / 2, (img.naturalHeight - size) / 2, size, size, 0, 0, 160, 160);
      formSelectedCover = canvas.toDataURL('image/jpeg', 0.8);
      renderCoverPicker();
    } catch {
      app.toast('圖片讀取失敗');
    } finally {
      URL.revokeObjectURL(url);
      if (statusEl) statusEl.hidden = true;
    }
  });

  document.getElementById('tripsFormSaveBtn')?.addEventListener('click', () => {
    const title = document.getElementById('tripsFormNameInput').value.trim() || '新旅遊行程';
    const startDate = document.getElementById('tripsFormStartInput').value || '';
    let endDate = document.getElementById('tripsFormEndInput').value || '';
    if (startDate && endDate && endDate < startDate) {
      app.toast('結束日期不可早於出發日期');
      return;
    }
    const daysNum = Math.max(1, Math.min(30, parseInt(document.getElementById('tripsFormDaysInput').value, 10) || 2));

    if (editingTripLocalId) {
      const trip = getTripById(editingTripLocalId);
      if (!trip) return;
      if (isTripEnded(trip)) {
        app.toast('已結束的旅程無法編輯，可複製為新行程');
        return;
      }
      trip.data.title = title.slice(0, 80);
      trip.data.startDate = startDate;
      const expectedEnd = startDate ? addDaysIso(startDate, daysNum - 1) : '';
      trip.data.endDate = startDate ? (endDate && endDate === expectedEnd ? endDate : expectedEnd) : '';
      trip.data.cover = formSelectedCover;
      const fallbackDayMode = trip.data.travelMode || 'driving';
      while (trip.data.days.length < daysNum) {
        trip.data.days.push({ id: `day-${Date.now().toString(36)}-${trip.data.days.length + 1}`, label: `Day ${trip.data.days.length + 1}`, startTime: '09:30', travelMode: fallbackDayMode, stops: [] });
      }
      if (trip.data.days.length > daysNum) {
        const now = Date.now();
        trip.deletedDayIds = trip.deletedDayIds || {};
        trip.deletedStopIds = trip.deletedStopIds || {};
        for (const removedDay of trip.data.days.slice(daysNum)) {
          trip.deletedDayIds[removedDay.id] = now;
          for (const st of removedDay.stops || []) trip.deletedStopIds[st.id] = now;
        }
        trip.data.days.length = daysNum;
        if (activeDayIndex >= daysNum) activeDayIndex = daysNum - 1;
      }
      markTripDirtyAndScheduleSync(trip);
      closeSheet('tripsFormSheet');
      renderCurrentView(false);
      app.toast('已更新旅程設定');
      return;
    }

    const created = createTripObject({ title, startDate, endDate, dayCount: daysNum, cover: formSelectedCover });
    store.trips.unshift(created);
    markTripDirtyAndScheduleSync(created);
    closeSheet('tripsFormSheet');
    openTripDetail(created.localId);
    app.toast(`已建立「${created.data.title}」`);
  });

  document.getElementById('tripsFormDuplicateBtn')?.addEventListener('click', () => {
    const clone = duplicateTripAsNew(editingTripLocalId);
    if (!clone) return;
    closeSheet('tripsFormSheet');
    openTripDetail(clone.localId);
    app.toast(`已複製為新行程「${clone.data.title}」`);
  });

  document.getElementById('tripsFormDeleteBtn')?.addEventListener('click', () => {
    const trip = getTripById(editingTripLocalId);
    if (!trip) return;
    if (!confirm(`從此裝置移除「${trip.data.title}」？${trip.cloud ? '（將退出此共享行程；若所有成員都已退出，雲端資料將自動清除）' : ''}`)) return;
    const pendingTimer = syncTimers.get(trip.localId);
    if (pendingTimer) { clearTimeout(pendingTimer); syncTimers.delete(trip.localId); }
    const leavingCloud = trip.cloud ? { ...trip.cloud } : null;
    const removedCloudId = leavingCloud?.id || '';
    store.trips = store.trips.filter((t) => t.localId !== trip.localId);
    if (store.activeTripId === trip.localId) {
      store.activeTripId = store.trips[0]?.localId || '';
      activeDayIndex = 0;
      activeStopId = null;
      closeLiveSocket();
    }
    persistStore();
    if (leavingCloud) {
      tripFetch(leavingCloud, 'POST', { revision: leavingCloud.revision || 0, action: 'leave' }).catch(() => {});
    }
    if (removedCloudId) {
      window.ExpiryGoogleAuth?.removeSpaceBinding?.('trip', removedCloudId);
    }
    closeSheet('tripsFormSheet');
    backToTripsList();
    app.toast('已移除該旅程');
  });

  // 透過邀請碼加入旅程（需登入 Google 帳號）
  function openJoinSheet() {
    if (!requireGoogleAuthForTripsCollab('請先登入 Google 帳號，即可透過邀請碼加入共享行程')) return;
    document.getElementById('tripsJoinNameInput').value = getEditorProfile().name;
    document.getElementById('tripsJoinCodeInput').value = '';
    openSheet('tripsJoinSheet');
    setTimeout(() => document.getElementById('tripsJoinCodeInput')?.focus(), 120);
  }

  document.getElementById('tripsJoinSubmitBtn')?.addEventListener('click', async () => {
    if (!requireGoogleAuthForTripsCollab('請先登入 Google 帳號，即可透過邀請碼加入共享行程')) return;
    saveEditorName(document.getElementById('tripsJoinNameInput').value);
    const raw = document.getElementById('tripsJoinCodeInput').value.trim();
    const parsed = parseInviteCode(raw);
    if (!parsed) { app.toast('邀請碼格式不正確（需為 trip-v1:...）'); return; }

    const existing = store.trips.find((t) => t.cloud?.id === parsed.id);
    if (existing) {
      closeSheet('tripsJoinSheet');
      openTripDetail(existing.localId);
      return;
    }

    const btn = document.getElementById('tripsJoinSubmitBtn');
    btn.disabled = true;
    btn.textContent = '加入中…';
    const cloud = {
      id: parsed.id, token: parsed.token, ownerToken: '', editorToken: randomHex(32),
      revision: 0, members: [], dirty: false
    };
    try {
      const res = await tripFetch(cloud, 'POST', {
        revision: 0, action: 'registerMember', editorProfile: getEditorProfile()
      });
      if (!res.ok || !res.data?.snapshot) {
        app.toast(res.data?.message || '找不到此旅程或邀請碼已失效');
        return;
      }
      cloud.revision = res.data.revision;
      cloud.members = res.data.members || [];
      const joined = { localId: 'trip-' + randomHex(8), data: res.data.snapshot, cloud };
      store.trips.unshift(joined);
      persistStore();
      closeSheet('tripsJoinSheet');
      openTripDetail(joined.localId);
      app.toast(`已加入「${joined.data.title}」`);
    } catch {
      app.toast('無法連線至行程共享服務');
    } finally {
      btn.disabled = false;
      btn.textContent = '加入旅程';
    }
  });

  // 搜尋景點
  function openSearchSheet(prefill = '') {
    if (viewMode !== 'detail') {
      if (!store.trips.length) { openTripFormSheet(''); return; }
      openTripDetail(getActiveTrip().localId);
    }
    if (isTripEnded(getActiveTrip())) {
      app.toast('已結束的旅程無法編輯，可複製為新行程');
      return;
    }
    const input = document.getElementById('tripsSearchInput');
    const results = document.getElementById('tripsSearchResults');
    if (results) results.innerHTML = '';
    if (input) input.value = prefill;
    openSheet('tripsSearchSheet');
    if (prefill) runSearchInSheet();
    else setTimeout(() => input?.focus(), 120);
  }

  // =========================================================================
  // 掃圖辨識並預覽匯入行程
  // =========================================================================
  const OCR_CONSENT_KEY = 'expiry_cloud_photo_consent_openai_v2';
  const ocrImportState = {
    stage: 'pick',
    sessionId: 0,
    controller: null,
    thumbUrl: '',
    regionHint: '',
    mode: 'current',
    daysCount: 1,
    items: [],
    resolvingCount: 0,
    activeFixId: '',
    fixReqSeq: 0,
    fixResults: [],
    fixSearching: false,
    fixMessage: '',
    hotelReqSeq: 0,
    hotelAppliedName: '',
    submitting: false
  };

  function revokeOcrThumb() {
    if (ocrImportState.thumbUrl) {
      try { URL.revokeObjectURL(ocrImportState.thumbUrl); } catch {}
      ocrImportState.thumbUrl = '';
    }
    const img = document.getElementById('tripsOcrThumb');
    if (img) {
      img.hidden = true;
      img.removeAttribute('src');
    }
  }

  function resetOcrImportState() {
    ocrImportState.sessionId++;
    if (ocrImportState.controller) {
      try { ocrImportState.controller.abort(); } catch {}
      ocrImportState.controller = null;
    }
    revokeOcrThumb();
    ocrImportState.stage = 'pick';
    ocrImportState.regionHint = '';
    ocrImportState.mode = 'current';
    ocrImportState.daysCount = 1;
    ocrImportState.items = [];
    ocrImportState.resolvingCount = 0;
    ocrImportState.activeFixId = '';
    ocrImportState.fixReqSeq++;
    ocrImportState.fixResults = [];
    ocrImportState.fixSearching = false;
    ocrImportState.fixMessage = '';
    ocrImportState.hotelReqSeq++;
    ocrImportState.hotelAppliedName = '';
    ocrImportState.submitting = false;
    const hotelIn = document.getElementById('tripsOcrHotelInput');
    const hotelRes = document.getElementById('tripsOcrHotelResults');
    if (hotelIn) hotelIn.value = '';
    if (hotelRes) hotelRes.innerHTML = '';
    const camIn = document.getElementById('tripsOcrCameraInput');
    const albIn = document.getElementById('tripsOcrAlbumInput');
    if (camIn) camIn.value = '';
    if (albIn) albIn.value = '';
  }

  function syncOcrConsentUi() {
    const box = document.getElementById('tripsOcrConsentBox');
    if (!box) return;
    let accepted = false;
    try { accepted = localStorage.getItem(OCR_CONSENT_KEY) === 'yes'; } catch {}
    box.hidden = accepted;
  }

  function setOcrStage(stage) {
    ocrImportState.stage = stage;
    const pickEl = document.getElementById('tripsOcrPickStage');
    const loadEl = document.getElementById('tripsOcrLoadingStage');
    const prevEl = document.getElementById('tripsOcrPreviewStage');
    if (pickEl) pickEl.hidden = stage !== 'pick';
    if (loadEl) loadEl.hidden = stage !== 'loading';
    if (prevEl) prevEl.hidden = stage !== 'preview';
    const closeBtn = document.getElementById('tripsOcrCloseBtn');
    if (closeBtn) closeBtn.disabled = stage === 'loading' || ocrImportState.submitting;
    syncOcrConsentUi();
  }

  function openOcrImportSheet() {
    if (viewMode !== 'detail') {
      if (!store.trips.length) { openTripFormSheet(''); return; }
      openTripDetail(getActiveTrip().localId);
    }
    if (isTripEnded(getActiveTrip())) {
      app.toast('已結束的旅程無法編輯，可複製為新行程');
      return;
    }
    resetOcrImportState();
    setOcrStage('pick');
    openSheet('tripsOcrImportSheet');
  }

  function closeOcrImportSheet() {
    closeSheet('tripsOcrImportSheet');
  }

  async function compressImageFileToJpeg(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('無法讀取這張圖片，請重新選擇'));
        el.src = url;
      });
      const renderBlob = (maxPixels, maxSide, quality) => {
        const w = img.naturalWidth || img.width || 1;
        const h = img.naturalHeight || img.height || 1;
        const pixelScale = (w * h) > maxPixels ? Math.sqrt(maxPixels / (w * h)) : 1;
        const sideScale = Math.max(w, h) > maxSide ? (maxSide / Math.max(w, h)) : 1;
        const scale = Math.min(1, pixelScale, sideScale);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return Promise.resolve(null);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
      };
      // 依總像素上限壓縮而非壓死長邊，保留手機截圖與長截圖的文字清晰度
      let blob = await renderBlob(2600000, 4096, 0.9);
      if (blob && blob.size > 2 * 1024 * 1024) {
        blob = await renderBlob(2200000, 3600, 0.82);
      }
      if (blob && blob.size > 2 * 1024 * 1024) {
        blob = await renderBlob(1600000, 3000, 0.74);
      }
      if (!blob || blob.size > 2 * 1024 * 1024) {
        throw new Error('圖片過大，請裁切單頁行程截圖後再試');
      }
      return blob;
    } finally {
      try { URL.revokeObjectURL(url); } catch {}
    }
  }

  function normalizeStopCompareKey(name) {
    return String(name || '').trim().toLowerCase().replace(/[\s\-_・·()（）【】[\]]+/g, '');
  }

  function collectExistingStopNames(trip) {
    const set = new Set();
    if (!trip?.data?.days) return set;
    for (const d of trip.data.days) {
      for (const s of (d.stops || [])) {
        const k = normalizeStopCompareKey(s.name);
        if (k) set.add(k);
      }
    }
    return set;
  }

  function updateOcrSummaryAndConfirm() {
    const summaryEl = document.getElementById('tripsOcrSummaryText');
    const regionEl = document.getElementById('tripsOcrRegionPill');
    const confirmBtn = document.getElementById('tripsOcrConfirmBtn');
    const modeSeg = document.getElementById('tripsOcrModeSeg');
    const modeCurBtn = document.getElementById('tripsOcrModeCurrentBtn');
    const modeByDayBtn = document.getElementById('tripsOcrModeByDayBtn');

    const total = ocrImportState.items.length;
    const located = ocrImportState.items.filter((it) => it.status === 'located').length;
    const pending = ocrImportState.items.filter((it) => it.status === 'pending').length;
    const selected = ocrImportState.items.filter((it) => it.checked && it.status !== 'resolving').length;
    const resolving = ocrImportState.items.filter((it) => it.status === 'resolving').length;
    const lodgingCount = ocrImportState.items.filter((it) => it.isLodging).length;

    if (summaryEl) {
      if (resolving > 0) {
        summaryEl.textContent = `正在定位景點（${total - resolving} / ${total}）…`;
      } else {
        const unlocated = total - located - pending;
        const parts = [`已定位 ${located}`];
        if (pending > 0) parts.push(`待定地點 ${pending}`);
        if (unlocated > 0) parts.push(`未定位 ${unlocated}`);
        summaryEl.textContent = `共 ${total} 項（${parts.join('、')}）`;
      }
    }
    const hotelBar = document.getElementById('tripsOcrHotelBar');
    if (hotelBar) {
      hotelBar.hidden = lodgingCount === 0;
      const hotelTitle = document.getElementById('tripsOcrHotelTitle');
      if (hotelTitle) hotelTitle.textContent = `偵測到 ${lodgingCount} 筆住宿行程，可一鍵套用飯店`;
      const hotelApplied = document.getElementById('tripsOcrHotelApplied');
      if (hotelApplied) {
        if (ocrImportState.hotelAppliedName) {
          hotelApplied.textContent = `已套用：${ocrImportState.hotelAppliedName}`;
          hotelApplied.hidden = false;
        } else {
          hotelApplied.hidden = true;
        }
      }
    }
    if (regionEl) {
      if (ocrImportState.regionHint) {
        regionEl.textContent = `地區：${ocrImportState.regionHint}`;
        regionEl.hidden = false;
      } else {
        regionEl.hidden = true;
      }
    }
    if (modeSeg) {
      const multiDay = ocrImportState.daysCount > 1;
      modeSeg.hidden = !multiDay;
      if (modeCurBtn) {
        const curDayLabel = getActiveDay()?.label || `Day ${activeDayIndex + 1}`;
        modeCurBtn.textContent = `全部加入 ${curDayLabel}`;
        modeCurBtn.classList.toggle('active', ocrImportState.mode === 'current');
      }
      if (modeByDayBtn) {
        modeByDayBtn.textContent = `從 Day ${activeDayIndex + 1} 起分配 ${ocrImportState.daysCount} 天`;
        modeByDayBtn.classList.toggle('active', ocrImportState.mode === 'by-day');
      }
    }
    if (confirmBtn) {
      confirmBtn.disabled = ocrImportState.submitting || selected === 0;
      confirmBtn.classList.toggle('is-loading', ocrImportState.submitting);
      confirmBtn.innerHTML = ocrImportState.submitting
        ? `<span class="app-btn-spinner" aria-hidden="true"></span>加入中…`
        : `加入所選景點 (${selected})`;
    }
  }

  function renderOcrPreviewList() {
    const listEl = document.getElementById('tripsOcrPreviewList');
    if (!listEl) return;
    updateOcrSummaryAndConfirm();

    if (!ocrImportState.items.length) {
      listEl.innerHTML = '<div class="trips-hint warn">這張圖片中沒有辨識到可加入的旅遊景點，請換一張清晰的行程圖片。</div>';
      return;
    }

    let html = '';
    let lastDayIdx = -1;
    for (const item of ocrImportState.items) {
      if (ocrImportState.daysCount > 1 && item.dayIdx !== lastDayIdx) {
        lastDayIdx = item.dayIdx;
        html += `<div class="trips-ocr-day-divider">${esc(item.dayLabel || `Day ${item.dayIdx + 1}`)}</div>`;
      }
      const canCheck = item.status !== 'resolving';
      const isFixing = ocrImportState.activeFixId === item.id;
      const statusHtml = item.status === 'resolving'
        ? `<span class="trips-ocr-status resolving">定位中…</span>`
        : item.status === 'located'
          ? `<span class="trips-ocr-status located">已定位 · ${esc(item.addr || `${item.lat}, ${item.lng}`)}</span><button type="button" class="app-btn app-btn-ghost app-btn-sm trips-ocr-inline-btn" data-ocr-fix="${esc(item.id)}">${isFixing ? '收合' : '更換'}</button>`
          : item.status === 'pending'
            ? `<span class="trips-ocr-status pending">待定地點（先加入時間表，之後可補地點）</span><button type="button" class="app-btn app-btn-secondary app-btn-sm trips-ocr-inline-btn" data-ocr-fix="${esc(item.id)}">${isFixing ? '收合' : '指定地點'}</button>`
            : `<span class="trips-ocr-status unlocated">未定位（可補搜或先以待定地點加入）</span><button type="button" class="app-btn app-btn-secondary app-btn-sm trips-ocr-inline-btn" data-ocr-fix="${esc(item.id)}">${isFixing ? '收合' : '補搜地點'}</button>`;

      let fixDrawerHtml = '';
      if (isFixing) {
        const resHtml = ocrImportState.fixSearching
          ? '<div class="trips-hint">搜尋地點中…</div>'
          : ocrImportState.fixMessage
            ? `<div class="trips-hint warn">${esc(ocrImportState.fixMessage)}</div>`
            : ocrImportState.fixResults.map((p, idx) => `
                <button type="button" class="trips-ocr-fix-pick" data-ocr-pick-item="${esc(item.id)}" data-ocr-pick-idx="${idx}">
                  <span class="trips-ocr-fix-pick-name">${esc(p.name)}</span>
                  <span class="trips-ocr-fix-pick-addr">${esc(p.addr || `${p.lat}, ${p.lng}`)}</span>
                </button>
              `).join('');
        fixDrawerHtml = `
          <div class="trips-ocr-fix-box">
            <div class="trips-input-row">
              <input type="text" class="trips-input trips-ocr-fix-input" id="tripsOcrFixInput" value="${esc(item.fixQuery || item.searchQuery || item.name)}" placeholder="輸入完整店名、地址或貼 Google 連結" />
              <button type="button" class="app-btn app-btn-secondary app-btn-sm" id="tripsOcrFixSearchBtn">搜尋</button>
            </div>
            <div class="trips-ocr-fix-results">${resHtml}</div>
          </div>
        `;
      }

      html += `
        <div class="trips-ocr-item ${item.status === 'unlocated' || item.status === 'pending' ? 'is-unlocated' : ''}" data-ocr-item-id="${esc(item.id)}">
          <div class="trips-ocr-item-top">
            <label class="trips-ocr-check-wrap" aria-label="選取 ${esc(item.name)}">
              <input type="checkbox" class="trips-ocr-checkbox" data-ocr-toggle="${esc(item.id)}" ${item.checked && canCheck ? 'checked' : ''} ${canCheck ? '' : 'disabled'} />
            </label>
            <div class="trips-ocr-item-main">
              <div class="trips-ocr-item-fields">
                <input type="text" class="trips-input trips-ocr-name-input" data-ocr-name="${esc(item.id)}" value="${esc(item.name)}" maxlength="120" aria-label="景點名稱" />
                <label class="trips-ocr-stay-wrap">
                  <input type="number" class="trips-input trips-ocr-stay-input" data-ocr-stay="${esc(item.id)}" value="${item.stayMin}" min="5" max="720" step="5" aria-label="停留分鐘" />
                  <span>分</span>
                </label>
              </div>
              <div class="trips-ocr-meta-badges">
                ${item.startTime ? `<span class="trips-ocr-badge time">${esc(item.startTime)}</span>` : ''}
                ${item.isDuplicate ? `<span class="trips-ocr-badge dup">已在行程中</span>` : ''}
              </div>
              ${item.note ? `<div class="trips-ocr-note">${esc(item.note)}</div>` : ''}
              <div class="trips-ocr-status-row">${statusHtml}</div>
            </div>
          </div>
          ${fixDrawerHtml}
        </div>
      `;
    }

    listEl.innerHTML = html;

    listEl.querySelectorAll('[data-ocr-toggle]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const it = ocrImportState.items.find((x) => x.id === cb.dataset.ocrToggle);
        if (!it || it.status === 'resolving') return;
        it.checked = cb.checked;
        it.userTouched = true;
        updateOcrSummaryAndConfirm();
      });
    });

    listEl.querySelectorAll('[data-ocr-name]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const it = ocrImportState.items.find((x) => x.id === inp.dataset.ocrName);
        if (it) it.name = inp.value.slice(0, 120);
      });
    });

    listEl.querySelectorAll('[data-ocr-stay]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const it = ocrImportState.items.find((x) => x.id === inp.dataset.ocrStay);
        if (!it) return;
        const n = Math.round(Number(inp.value));
        it.stayMin = Number.isFinite(n) && n >= 5 && n <= 720 ? n : 60;
        inp.value = String(it.stayMin);
      });
    });

    listEl.querySelectorAll('[data-ocr-fix]').forEach((btn) => {
      btn.addEventListener('click', () => toggleOcrFixDrawer(btn.dataset.ocrFix));
    });

    const fixBtn = document.getElementById('tripsOcrFixSearchBtn');
    const fixInput = document.getElementById('tripsOcrFixInput');
    if (fixBtn && fixInput && ocrImportState.activeFixId) {
      fixInput.addEventListener('input', () => {
        const it = ocrImportState.items.find((x) => x.id === ocrImportState.activeFixId);
        if (it) it.fixQuery = fixInput.value;
      });
      const triggerFixSearch = () => {
        const it = ocrImportState.items.find((x) => x.id === ocrImportState.activeFixId);
        if (it) it.fixQuery = fixInput.value.trim();
        runOcrFixPlaceSearch(ocrImportState.activeFixId, fixInput.value.trim());
      };
      fixBtn.addEventListener('click', triggerFixSearch);
      fixInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); triggerFixSearch(); }
      });
    }

    listEl.querySelectorAll('[data-ocr-pick-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const it = ocrImportState.items.find((x) => x.id === btn.dataset.ocrPickItem);
        const picked = ocrImportState.fixResults[Number(btn.dataset.ocrPickIdx)];
        if (!it || !picked) return;
        it.lat = picked.lat;
        it.lng = picked.lng;
        it.addr = picked.addr || '';
        it.placeId = picked.placeId || '';
        if (!it.name.trim()) it.name = picked.name || it.name;
        it.status = 'located';
        it.checked = true;
        it.userTouched = true;
        ocrImportState.activeFixId = '';
        ocrImportState.fixResults = [];
        ocrImportState.fixMessage = '';
        renderOcrPreviewList();
      });
    });
  }

  function toggleOcrFixDrawer(id) {
    if (ocrImportState.activeFixId === id) {
      ocrImportState.activeFixId = '';
      ocrImportState.fixReqSeq++;
      ocrImportState.fixResults = [];
      ocrImportState.fixMessage = '';
      renderOcrPreviewList();
      return;
    }
    const it = ocrImportState.items.find((x) => x.id === id);
    if (!it) return;
    ocrImportState.activeFixId = id;
    ocrImportState.fixResults = [];
    ocrImportState.fixMessage = '';
    it.fixQuery = it.fixQuery || it.searchQuery || it.name;
    renderOcrPreviewList();
    runOcrFixPlaceSearch(id, it.fixQuery);
  }

  function updateSingleOcrItemDom(item) {
    const listEl = document.getElementById('tripsOcrPreviewList');
    if (!listEl || !item) return;
    const row = listEl.querySelector(`[data-ocr-item-id="${CSS.escape(item.id)}"]`);
    if (!row) {
      renderOcrPreviewList();
      return;
    }
    const canCheck = item.status !== 'resolving';
    const isFixing = ocrImportState.activeFixId === item.id;
    row.classList.toggle('is-unlocated', item.status === 'unlocated' || item.status === 'pending');
    const cb = row.querySelector('.trips-ocr-checkbox');
    if (cb) {
      cb.disabled = !canCheck;
      cb.checked = Boolean(item.checked && canCheck);
    }
    const statusRow = row.querySelector('.trips-ocr-status-row');
    if (statusRow) {
      statusRow.innerHTML = item.status === 'resolving'
        ? `<span class="trips-ocr-status resolving">定位中…</span>`
        : item.status === 'located'
          ? `<span class="trips-ocr-status located">已定位 · ${esc(item.addr || `${item.lat}, ${item.lng}`)}</span><button type="button" class="app-btn app-btn-ghost app-btn-sm trips-ocr-inline-btn" data-ocr-fix="${esc(item.id)}">${isFixing ? '收合' : '更換'}</button>`
          : item.status === 'pending'
            ? `<span class="trips-ocr-status pending">待定地點（先加入時間表，之後可補地點）</span><button type="button" class="app-btn app-btn-secondary app-btn-sm trips-ocr-inline-btn" data-ocr-fix="${esc(item.id)}">${isFixing ? '收合' : '指定地點'}</button>`
            : `<span class="trips-ocr-status unlocated">未定位（可補搜或先以待定地點加入）</span><button type="button" class="app-btn app-btn-secondary app-btn-sm trips-ocr-inline-btn" data-ocr-fix="${esc(item.id)}">${isFixing ? '收合' : '補搜地點'}</button>`;
      statusRow.querySelector('[data-ocr-fix]')?.addEventListener('click', () => toggleOcrFixDrawer(item.id));
    }
    updateOcrSummaryAndConfirm();
  }

  async function runOcrFixPlaceSearch(itemId, query) {
    const q = String(query || '').trim();
    if (!q) return;
    const mySession = ocrImportState.sessionId;
    const myFixSeq = ++ocrImportState.fixReqSeq;
    ocrImportState.fixSearching = true;
    ocrImportState.fixMessage = '';
    ocrImportState.fixResults = [];
    renderOcrPreviewList();
    const res = await searchPlaces(q);
    if (mySession !== ocrImportState.sessionId || myFixSeq !== ocrImportState.fixReqSeq || ocrImportState.activeFixId !== itemId) return;
    ocrImportState.fixSearching = false;
    if (res.provider === 'error') {
      ocrImportState.fixMessage = res.message || '無法連線搜尋地點';
    } else if (!res.places?.length) {
      ocrImportState.fixMessage = `找不到「${q}」，可改輸入完整店名或貼上 Google 地圖連結`;
    } else {
      ocrImportState.fixResults = res.places.slice(0, 5);
    }
    renderOcrPreviewList();
  }

  async function resolveOcrItemsLocations(sessionId) {
    const queue = [...ocrImportState.items];
    const concurrency = 2;
    const worker = async () => {
      while (queue.length) {
        if (sessionId !== ocrImportState.sessionId) return;
        const item = queue.shift();
        if (!item || item.userTouched || item.status !== 'resolving') continue;
        try {
          let res = await searchPlaces(item.searchQuery || item.name);
          if (sessionId !== ocrImportState.sessionId || item.userTouched || item.status !== 'resolving') continue;
          if ((!res.places || !res.places.length) && item.searchQuery && item.searchQuery !== item.name) {
            res = await searchPlaces(item.name);
            if (sessionId !== ocrImportState.sessionId || item.userTouched || item.status !== 'resolving') continue;
          }
          const top = res.places && res.places[0];
          if (top && Number.isFinite(top.lat) && Number.isFinite(top.lng)) {
            item.lat = top.lat;
            item.lng = top.lng;
            item.addr = top.addr || '';
            item.placeId = top.placeId || '';
            item.status = 'located';
            item.checked = !item.isDuplicate;
          } else {
            item.status = 'unlocated';
            item.checked = false;
          }
        } catch {
          if (sessionId !== ocrImportState.sessionId || item.userTouched || item.status !== 'resolving') continue;
          item.status = 'unlocated';
          item.checked = false;
        }
        updateSingleOcrItemDom(item);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
  }

  async function handleOcrImageFile(file) {
    if (!file) return;
    if (!navigator.onLine) {
      app.toast('目前沒有網路，無法使用雲端行程辨識');
      return;
    }
    try { localStorage.setItem(OCR_CONSENT_KEY, 'yes'); } catch {}

    const mySession = ++ocrImportState.sessionId;
    if (ocrImportState.controller) {
      try { ocrImportState.controller.abort(); } catch {}
    }
    const controller = new AbortController();
    let timedOut = false;
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      try { controller.abort(); } catch {}
    }, 58000);
    ocrImportState.controller = controller;
    revokeOcrThumb();
    ocrImportState.thumbUrl = URL.createObjectURL(file);
    const thumbEl = document.getElementById('tripsOcrThumb');
    if (thumbEl) {
      thumbEl.src = ocrImportState.thumbUrl;
      thumbEl.hidden = false;
    }
    const loadText = document.getElementById('tripsOcrLoadingText');
    if (loadText) loadText.textContent = '正在壓縮圖片並辨識行程…';
    setOcrStage('loading');

    try {
      const blob = await compressImageFileToJpeg(file);
      if (mySession !== ocrImportState.sessionId || controller.signal.aborted) return;
      if (loadText) loadText.textContent = 'AI 正在擷取行程天數、景點與時間…';

      const res = await fetch(`${OFFICIAL_ENDPOINT}/api/trips/recognize-itinerary`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: blob,
        signal: controller.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer'
      });
      if (mySession !== ocrImportState.sessionId || controller.signal.aborted) return;

      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.success || !payload?.result) {
        throw new Error(payload?.message || '行程辨識暫時無法完成，請稍後再試');
      }

      const result = payload.result;
      const days = Array.isArray(result.days) ? result.days : [];
      if (!result.recognized || !days.length) {
        setOcrStage('pick');
        app.toast('這張圖片未辨識出旅遊行程，請換一張較清晰的截圖或照片');
        return;
      }

      const curTrip = getActiveTrip();
      const existingNames = collectExistingStopNames(curTrip);
      const flatItems = [];
      days.forEach((d, dIdx) => {
        const dayLabel = String(d.dayLabel || `Day ${dIdx + 1}`).slice(0, 40);
        (d.stops || []).forEach((st, sIdx) => {
          const name = String(st.name || '').trim().slice(0, 120);
          if (!name) return;
          const isDuplicate = existingNames.has(normalizeStopCompareKey(name));
          const isLodging = typeof st.isLodging === 'boolean'
            ? st.isLodging
            : /住宿|飯店|旅館|民宿|旅店|酒店|check\s*-?\s*(?:in|out)/i.test(name);
          const hasSpecificPlace = typeof st.hasSpecificPlace === 'boolean'
            ? st.hasSpecificPlace
            : Boolean(String(st.searchQuery || '').trim());
          flatItems.push({
            id: `ocr-${dIdx}-${sIdx}-${randomHex(3)}`,
            dayIdx: dIdx,
            dayLabel,
            name,
            searchQuery: hasSpecificPlace ? String(st.searchQuery || name).trim().slice(0, 140) : '',
            hasSpecificPlace,
            isLodging,
            fixQuery: '',
            startTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(st.startTime || '') ? st.startTime : '',
            stayMin: Number.isInteger(st.stayMin) && st.stayMin >= 5 && st.stayMin <= 720 ? st.stayMin : 60,
            note: String(st.note || '').trim().slice(0, 240),
            status: hasSpecificPlace ? 'resolving' : 'pending',
            checked: hasSpecificPlace ? false : !isDuplicate,
            userTouched: false,
            isDuplicate,
            lat: NaN,
            lng: NaN,
            addr: '',
            placeId: ''
          });
        });
      });

      if (!flatItems.length) {
        setOcrStage('pick');
        app.toast('圖片中沒有辨識出有效景點，請重新選擇圖片');
        return;
      }

      ocrImportState.regionHint = String(result.regionHint || '').trim().slice(0, 80);
      ocrImportState.daysCount = days.length;
      ocrImportState.mode = days.length > 1 ? 'by-day' : 'current';
      ocrImportState.items = flatItems;
      ocrImportState.controller = null;
      setOcrStage('preview');
      renderOcrPreviewList();
      resolveOcrItemsLocations(mySession);
    } catch (err) {
      if (mySession !== ocrImportState.sessionId) return;
      if (err?.name === 'AbortError' && !timedOut) return;
      ocrImportState.controller = null;
      setOcrStage('pick');
      app.toast(timedOut ? '行程辨識逾時，請裁切單頁或較清晰的截圖再試' : (err?.message || '行程辨識失敗，請稍後重試'));
    } finally {
      clearTimeout(timeoutTimer);
    }
  }

  function applyHotelToAllLodgingItems(place) {
    if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return;
    let count = 0;
    for (const item of ocrImportState.items) {
      if (!item.isLodging) continue;
      item.lat = place.lat;
      item.lng = place.lng;
      item.addr = place.addr || place.name || '';
      item.placeId = place.placeId || '';
      item.status = 'located';
      item.checked = true;
      item.userTouched = true;
      count++;
    }
    ocrImportState.hotelAppliedName = place.name || place.addr || '已指定住宿';
    const resEl = document.getElementById('tripsOcrHotelResults');
    if (resEl) resEl.innerHTML = '';
    renderOcrPreviewList();
    if (count > 0) app.toast(`已將「${ocrImportState.hotelAppliedName}」套用至 ${count} 筆住宿行程`);
  }

  async function runOcrHotelSearch() {
    const input = document.getElementById('tripsOcrHotelInput');
    const resEl = document.getElementById('tripsOcrHotelResults');
    const q = (input?.value || '').trim();
    if (!q || !resEl) return;
    const mySession = ocrImportState.sessionId;
    const mySeq = ++ocrImportState.hotelReqSeq;
    resEl.innerHTML = '<div class="trips-hint">搜尋住宿地點中…</div>';
    const queryWithRegion = ocrImportState.regionHint && !q.includes(ocrImportState.regionHint) && !/^https?:\/\//i.test(q)
      ? `${ocrImportState.regionHint} ${q}`
      : q;
    let res = await searchPlaces(queryWithRegion);
    if (mySession !== ocrImportState.sessionId || mySeq !== ocrImportState.hotelReqSeq) return;
    if ((!res.places || !res.places.length) && queryWithRegion !== q) {
      res = await searchPlaces(q);
      if (mySession !== ocrImportState.sessionId || mySeq !== ocrImportState.hotelReqSeq) return;
    }
    if (res.provider === 'error') {
      resEl.innerHTML = `<div class="trips-hint warn">${esc(res.message || '無法連線搜尋住宿')}</div>`;
      return;
    }
    if (!res.places?.length) {
      resEl.innerHTML = `<div class="trips-hint warn">找不到「${esc(q)}」，請試著輸入完整飯店名稱或貼 Google 地圖連結</div>`;
      return;
    }
    const candidates = res.places.slice(0, 4);
    resEl.innerHTML = candidates.map((p, idx) => `
      <button type="button" class="trips-ocr-fix-pick" data-ocr-hotel-pick="${idx}">
        <span class="trips-ocr-fix-pick-name">${esc(p.name)}</span>
        <span class="trips-ocr-fix-pick-addr">${esc(p.addr || `${p.lat}, ${p.lng}`)}</span>
      </button>
    `).join('');
    resEl.querySelectorAll('[data-ocr-hotel-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = candidates[Number(btn.dataset.ocrHotelPick)];
        if (picked) applyHotelToAllLodgingItems(picked);
      });
    });
  }

  function applyOcrImportToTrip() {
    const trip = getActiveTrip();
    if (!trip || ocrImportState.submitting) return;
    if (isTripEnded(trip)) {
      app.toast('已結束的旅程無法編輯');
      return;
    }
    const chosen = ocrImportState.items.filter(
      (it) => it.checked && it.status !== 'resolving'
    );
    if (!chosen.length) {
      app.toast('請至少勾選 1 個行程項目');
      return;
    }

    ocrImportState.submitting = true;
    updateOcrSummaryAndConfirm();

    const editorName = getEditorProfile().name;
    const now = Date.now();
    let addedCount = 0;
    let skippedCap = 0;
    let lastAddedId = '';

    for (const item of chosen) {
      const targetIdx = ocrImportState.mode === 'by-day' && ocrImportState.daysCount > 1
        ? activeDayIndex + item.dayIdx
        : activeDayIndex;
      while (trip.data.days.length <= targetIdx && trip.data.days.length < 30) {
        trip.data.days.push({
          id: `day-${Date.now().toString(36)}-${randomHex(3)}`,
          label: `Day ${trip.data.days.length + 1}`,
          startTime: '09:30',
          travelMode: trip.data.travelMode || 'driving',
          stops: []
        });
      }
      const day = trip.data.days[Math.min(targetIdx, trip.data.days.length - 1)];
      if (!day) continue;
      if (day.stops.length >= 40) {
        skippedCap++;
        continue;
      }
      const isLocated = item.status === 'located' && Number.isFinite(item.lat) && Number.isFinite(item.lng);
      const stop = {
        id: 'st-' + randomHex(6),
        name: String(item.name || '未命名景點').trim().slice(0, 120) || '未命名景點',
        addr: isLocated ? String(item.addr || '').slice(0, 240) : '',
        lat: isLocated ? +Number(item.lat).toFixed(6) : null,
        lng: isLocated ? +Number(item.lng).toFixed(6) : null,
        stayMin: Number.isInteger(item.stayMin) && item.stayMin >= 5 && item.stayMin <= 720 ? item.stayMin : 60,
        note: String(item.note || '').slice(0, 500),
        placeId: isLocated ? String(item.placeId || '').slice(0, 200) : '',
        updatedAt: now + addedCount,
        addedBy: editorName
      };
      if (/^([01]\d|2[0-3]):[0-5]\d$/.test(item.startTime || '')) {
        stop.arriveTime = item.startTime;
      }
      day.stops.push(stop);
      lastAddedId = stop.id;
      addedCount++;
    }

    if (trip.data.startDate) {
      trip.data.endDate = addDaysIso(trip.data.startDate, trip.data.days.length - 1);
    }
    if (lastAddedId) {
      activeStopId = lastAddedId;
      pendingStopMotion = { [lastAddedId]: 'is-stop-pop' };
    }

    ocrImportState.submitting = false;
    resetOcrImportState();
    closeSheet('tripsOcrImportSheet');

    if (addedCount > 0) {
      markTripDirtyAndScheduleSync(trip);
      renderDetailHeader();
      computeRouteAndRender(true);
      const suffix = skippedCap > 0 ? `（另有 ${skippedCap} 站因單日上限未加入）` : '';
      app.toast(`已匯入 ${addedCount} 個景點${suffix}`);
    } else {
      app.toast('目標天數已達單日 40 個景點上限');
    }
  }

  document.getElementById('tripsSearchOpenOcrBtn')?.addEventListener('click', () => {
    closeSheet('tripsSearchSheet');
    openOcrImportSheet();
  });
  document.getElementById('tripsOcrCloseBtn')?.addEventListener('click', () => closeOcrImportSheet());
  document.getElementById('tripsOcrTakePhotoBtn')?.addEventListener('click', () => {
    document.getElementById('tripsOcrCameraInput')?.click();
  });
  document.getElementById('tripsOcrPickAlbumBtn')?.addEventListener('click', () => {
    document.getElementById('tripsOcrAlbumInput')?.click();
  });
  document.getElementById('tripsOcrCameraInput')?.addEventListener('change', (e) => {
    const file = e.target?.files?.[0];
    if (e.target) e.target.value = '';
    if (file) handleOcrImageFile(file);
  });
  document.getElementById('tripsOcrAlbumInput')?.addEventListener('change', (e) => {
    const file = e.target?.files?.[0];
    if (e.target) e.target.value = '';
    if (file) handleOcrImageFile(file);
  });
  document.getElementById('tripsOcrCancelBtn')?.addEventListener('click', () => {
    resetOcrImportState();
    setOcrStage('pick');
  });
  document.getElementById('tripsOcrRescanBtn')?.addEventListener('click', () => {
    resetOcrImportState();
    setOcrStage('pick');
  });
  document.getElementById('tripsOcrModeSeg')?.addEventListener('click', (e) => {
    const btn = e.target?.closest('[data-ocr-mode]');
    if (!btn) return;
    ocrImportState.mode = btn.dataset.ocrMode === 'by-day' ? 'by-day' : 'current';
    updateOcrSummaryAndConfirm();
  });
  document.getElementById('tripsOcrConfirmBtn')?.addEventListener('click', () => applyOcrImportToTrip());
  document.getElementById('tripsOcrHotelSearchBtn')?.addEventListener('click', () => runOcrHotelSearch());
  document.getElementById('tripsOcrHotelInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runOcrHotelSearch(); }
  });

  let searchReqSeq = 0;
  async function runSearchInSheet() {
    const input = document.getElementById('tripsSearchInput');
    const results = document.getElementById('tripsSearchResults');
    const q = (input?.value || '').trim();
    if (!q || !results) return;
    const mySeq = ++searchReqSeq;
    results.innerHTML = `<div class="trips-hint">搜尋「${esc(q)}」中…</div>`;
    const res = await searchPlaces(q);
    if (mySeq !== searchReqSeq) return;
    if (res.provider === 'error') {
      results.innerHTML = `<div class="trips-hint warn">${esc(res.message)}</div>`;
      return;
    }
    if (!res.places.length) {
      results.innerHTML = `<div class="trips-hint warn">找不到「${esc(q)}」。可試著輸入完整地名、貼上 Google 地圖連結，或直接在地圖上點選加入。</div>`;
      return;
    }
    const tagText = res.provider === 'google' ? 'Google 地點' : res.provider === 'link' ? '連結解析' : '免費圖資';
    results.innerHTML = res.places.map((p, i) => `
      <button type="button" class="trips-search-item is-entering" style="--stagger-delay:${Math.min(i * 28, 140)}ms;" data-pick-place="${i}">
        <div style="min-width:0;">
          <div style="font-size:16.1px;font-weight:700;">${esc(p.name)}</div>
          <div style="font-size:16.0px;color:var(--ios-text-secondary);margin-top:2px;">${esc(p.addr || `${p.lat}, ${p.lng}`)}</div>
        </div>
        <span class="trips-provider-pill ${res.provider === 'google' ? 'google' : ''}">${tagText}</span>
      </button>
    `).join('');
    results.querySelectorAll('[data-pick-place]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = res.places[Number(btn.dataset.pickPlace)];
        if (!picked) return;
        addStopToCurrentDay({ ...picked, stayMin: 60, note: '' });
        closeSheet('tripsSearchSheet');
      });
    });
  }

  // 編輯景點（支援跨天搬移、Google 地點搜尋更換與快速停留時間膠囊）
  let editingStopIdx = -1;
  let editingStopId = '';
  let editingPickedPlace = null;
  let editSearchReqSeq = 0;
  function syncStayChipHighlight(val) {
    const num = Number(val);
    document.querySelectorAll('#tripsStayChips [data-stay-min]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.stayMin) === num);
    });
  }
  let editingTransitPref = '';
  function syncTransitPrefChipHighlight(val) {
    const norm = normalizeTransitPref(val);
    editingTransitPref = norm;
    document.querySelectorAll('#tripsTransitPrefChips [data-transit-pref]').forEach((btn) => {
      btn.classList.toggle('active', (btn.dataset.transitPref || '') === norm);
    });
  }
  async function runEditPlaceSearch() {
    const input = document.getElementById('tripsEditName');
    const results = document.getElementById('tripsEditPlaceResults');
    const q = (input?.value || '').trim();
    if (!q || !results) { app.toast('請輸入要搜尋的地點'); return; }
    const mySeq = ++editSearchReqSeq;
    results.innerHTML = `<div class="trips-hint">搜尋「${esc(q)}」中…</div>`;
    const res = await searchPlaces(q);
    if (mySeq !== editSearchReqSeq) return;
    if (res.provider === 'error') {
      results.innerHTML = `<div class="trips-hint warn">${esc(res.message)}</div>`;
      return;
    }
    if (!res.places.length) {
      results.innerHTML = `<div class="trips-hint warn">找不到「${esc(q)}」，請試著輸入更完整的地名或 Google 地圖連結。</div>`;
      return;
    }
    const tagText = res.provider === 'google' ? 'Google 地點' : res.provider === 'link' ? '連結解析' : '免費圖資';
    results.innerHTML = res.places.map((p, i) => `
      <button type="button" class="trips-search-item is-entering" style="--stagger-delay:${Math.min(i * 28, 140)}ms;" data-edit-pick-place="${i}">
        <div style="min-width:0;">
          <div style="font-size:15.5px;font-weight:700;">${esc(p.name)}</div>
          <div style="font-size:14.2px;color:var(--ios-text-secondary);margin-top:2px;">${esc(p.addr || `${p.lat}, ${p.lng}`)}</div>
        </div>
        <span class="trips-provider-pill ${res.provider === 'google' ? 'google' : ''}">${tagText}</span>
      </button>
    `).join('');
    results.querySelectorAll('[data-edit-pick-place]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = res.places[Number(btn.dataset.editPickPlace)];
        if (!picked) return;
        editingPickedPlace = picked;
        if (input) input.value = picked.name || '';
        results.innerHTML = '';
        app.toast(`已選取地點：${picked.name}`);
      });
    });
  }
  function openEditStopSheet(idx) {
    const trip = getActiveTrip();
    const day = getActiveDay();
    const stop = day?.stops[idx];
    if (!trip || !stop) return;
    editingStopIdx = idx;
    editingStopId = stop.id;
    editingPickedPlace = null;
    editSearchReqSeq += 1;
    const editResults = document.getElementById('tripsEditPlaceResults');
    if (editResults) editResults.innerHTML = '';
    document.getElementById('tripsEditName').value = stop.name || '';
    const arriveInput = document.getElementById('tripsEditArriveTime');
    if (arriveInput) arriveInput.value = stop.arriveTime || '';
    document.getElementById('tripsEditStay').value = String(stop.stayMin || 60);
    document.getElementById('tripsEditNote').value = stop.note || '';
    const daySel = document.getElementById('tripsEditDaySelect');
    if (daySel) {
      daySel.innerHTML = trip.data.days.map((d, i) => {
        const shortD = formatDayShortDate(trip.data.startDate, i);
        return `<option value="${i}" ${i === activeDayIndex ? 'selected' : ''}>${esc(d.label)}${shortD ? ` (${esc(shortD)})` : ''}</option>`;
      }).join('');
    }
    syncStayChipHighlight(stop.stayMin || 60);
    syncTransitPrefChipHighlight(stop.transitPref || '');
    const prefHint = document.getElementById('tripsEditTransitPrefHint');
    if (prefHint) {
      const curMode = getDayTravelMode(trip, day);
      if (idx === 0) {
        prefHint.textContent = '目前為第 1 站（起點），若之後移到第 2 站後將套用此交通工具偏好。';
      } else if (curMode !== 'transit') {
        const modeLabel = curMode === 'foot' ? '步行' : '開車';
        prefHint.textContent = `目前本日為「${modeLabel}」模式，選擇並儲存特定大眾運輸工具時將自動切換為「大眾運輸」以套用路線。`;
      } else {
        prefHint.textContent = '僅影響前往此景點的大眾運輸路線，不會改動預設交通工具。';
      }
    }
    openSheet('tripsEditStopSheet');
  }

  document.querySelectorAll('#tripsTransitPrefChips [data-transit-pref]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncTransitPrefChipHighlight(btn.dataset.transitPref || '');
    });
  });

  document.querySelectorAll('#tripsStayChips [data-stay-min]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.stayMin;
      const input = document.getElementById('tripsEditStay');
      if (input) input.value = val;
      syncStayChipHighlight(val);
    });
  });
  document.getElementById('tripsEditStay')?.addEventListener('input', (e) => {
    syncStayChipHighlight(e.target.value);
  });
  function computeAutoArriveTime(day, stopIdx) {
    if (!day || !Array.isArray(day.stops) || stopIdx < 0) return day?.startTime || '09:30';
    let cursor = parseHHMM(day.startTime);
    for (let i = 0; i < stopIdx && i < day.stops.length; i++) {
      const s = day.stops[i];
      if (/^([01]\d|2[0-3]):[0-5]\d$/.test(s.arriveTime || '')) {
        cursor = parseHHMM(s.arriveTime);
      }
      cursor += (s.stayMin || 60);
      cursor += (currentRouteLegs[i]?.durationMin || 0);
    }
    return formatHHMM(cursor);
  }
  document.getElementById('tripsEditClearArriveBtn')?.addEventListener('click', () => {
    const day = getActiveDay();
    if (!day) return;
    const realIdx = editingStopId ? day.stops.findIndex((s) => s.id === editingStopId) : editingStopIdx;
    if (realIdx < 0) return;
    const stop = day.stops[realIdx];
    const arriveInput = document.getElementById('tripsEditArriveTime');
    if (arriveInput) arriveInput.value = computeAutoArriveTime(day, realIdx);
    const stayInput = document.getElementById('tripsEditStay');
    if (stayInput && (!stayInput.value || Number(stayInput.value) < 5)) {
      const fallbackStay = String(stop?.stayMin || 60);
      stayInput.value = fallbackStay;
      syncStayChipHighlight(fallbackStay);
    }
  });

  // =========================================================================
  // 行前清單（串接花間時光物品＋效期提醒＋自訂待辦／行李）
  // =========================================================================
  let importFilter = 'all';

  function evaluateLinkedExpiryBadge(trip, item, liveMap) {
    const live = item.linkedItemId ? liveMap.get(item.linkedItemId) : null;
    const endDate = live?.endDate || item.expiryDate || '';
    if (live?.isPending && !endDate) {
      return { text: `待用・${live.categoryLabel}`, cls: 'pending' };
    }
    if (!endDate) {
      return live ? { text: `花間時光・${live.categoryLabel}`, cls: '' } : null;
    }
    const todayIso = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const shortEnd = endDate.slice(5).replace('-', '/');
    if (endDate < todayIso) return { text: `已過期 (${shortEnd})`, cls: 'danger' };
    const tripStart = trip.data.startDate || '';
    const tripEnd = trip.data.endDate || tripStart;
    if (tripStart && endDate < tripStart) return { text: `出發前到期 (${shortEnd})`, cls: 'warn' };
    if (tripEnd && endDate <= tripEnd) return { text: `旅途中到期 (${shortEnd})`, cls: 'warn' };
    const diffDays = Math.ceil((new Date(`${endDate}T00:00:00Z`) - new Date(`${todayIso}T00:00:00Z`)) / 86400000);
    if (Number.isFinite(diffDays) && diffDays <= 7) return { text: `即將到期・剩 ${diffDays} 天`, cls: 'warn' };
    return { text: `效期至 ${endDate}`, cls: '' };
  }

  function renderChecklistPanel() {
    const panel = document.getElementById('tripsPanelChecklist');
    const trip = getActiveTrip();
    if (!panel || !trip) return;
    ensureTripCollections(trip);
    const ended = isTripEnded(trip);
    const list = trip.data.checklist;
    const doneCount = list.filter((x) => x.checked).length;
    const pct = list.length ? Math.round((doneCount / list.length) * 100) : 0;
    const appItems = typeof app.getAppItems === 'function' ? app.getAppItems() : [];
    const liveMap = new Map(appItems.map((it) => [it.id, it]));

    const itemsHtml = list.length
      ? list.map((item) => {
          const badge = evaluateLinkedExpiryBadge(trip, item, liveMap);
          const catTag = item.category === 'linked' ? '花間時光' : item.category === 'todo' ? '行前待辦' : '行李物品';
          return `
            <div class="trips-check-item ${item.checked ? 'is-checked' : ''}" data-check-id="${esc(item.id)}">
              <button type="button" class="trips-check-toggle" data-check-toggle="${esc(item.id)}" ${ended ? 'disabled' : ''} aria-label="${item.checked ? '取消勾選' : '勾選完成'}">${item.checked ? '✓' : ''}</button>
              <div class="trips-check-body">
                <div class="trips-check-title">${esc(item.title)}</div>
                <div class="trips-check-meta">
                  <span>${catTag}</span>
                  ${badge ? `<span class="trips-expiry-badge ${badge.cls}">${esc(badge.text)}</span>` : ''}
                  ${item.note ? `<span>· ${esc(item.note)}</span>` : ''}
                </div>
              </div>
              ${ended ? '' : `<button type="button" class="trips-soft-btn danger" data-check-del="${esc(item.id)}">刪除</button>`}
            </div>
          `;
        }).join('')
      : `<div class="trips-empty-box">${ended ? '此旅程沒有行前清單紀錄。' : '還沒有行前清單。<br/>可直接新增護照、行動電源等行李，或點「<strong>從花間時光匯入</strong>」把藥品、保養品、票券一鍵加入並自動檢查效期！'}</div>`;

    panel.innerHTML = `
      <section class="trips-checklist-header-card">
        <div class="trips-progress-row">
          <span>行前準備進度</span>
          <span>${doneCount} / ${list.length}（${pct}%）</span>
        </div>
        <div class="trips-progress-track"><div class="trips-progress-fill" style="width:${pct}%;"></div></div>
        ${ended ? '' : `
        <div class="trips-input-row">
          <input type="text" id="tripsQuickCheckInput" class="trips-input" maxlength="120" placeholder="新增行李或待辦（例：護照、行動電源、漫遊）…" />
          <button type="button" class="trips-btn-primary" id="tripsQuickCheckAddBtn">新增</button>
        </div>
        <div class="trips-checklist-actions">
          <button type="button" class="trips-btn-secondary" id="tripsOpenImportItemsBtn">從花間時光匯入</button>
          <button type="button" class="trips-btn-secondary" id="tripsAddPackingPresetBtn">加入常見必備</button>
        </div>`}
      </section>
      <div class="trips-check-list">${itemsHtml}</div>
    `;

    const addCustomCheck = () => {
      const inp = document.getElementById('tripsQuickCheckInput');
      const title = (inp?.value || '').trim();
      if (!title) return;
      const curTrip = getActiveTrip();
      if (!curTrip) return;
      ensureTripCollections(curTrip);
      if (curTrip.data.checklist.length >= 120) { app.toast('行前清單最多 120 項'); return; }
      curTrip.data.checklist.unshift({
        id: 'ck-' + randomHex(6),
        title: title.slice(0, 120),
        checked: false,
        category: 'packing',
        linkedItemId: '',
        expiryDate: '',
        note: '',
        updatedAt: Date.now()
      });
      markTripDirtyAndScheduleSync(curTrip);
      updateSubTabBadges(curTrip);
      renderChecklistPanel();
      app.toast(`已加入「${title}」`);
    };
    document.getElementById('tripsQuickCheckAddBtn')?.addEventListener('click', addCustomCheck);
    document.getElementById('tripsQuickCheckInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addCustomCheck(); }
    });
    document.getElementById('tripsOpenImportItemsBtn')?.addEventListener('click', openImportItemsSheet);
    document.getElementById('tripsAddPackingPresetBtn')?.addEventListener('click', () => {
      const curTrip = getActiveTrip();
      if (!curTrip) return;
      ensureTripCollections(curTrip);
      const presets = ['證件／護照', '行動電源與充電線', '常備藥品與個人清潔', '雨具／防曬用品'];
      const existing = new Set(curTrip.data.checklist.map((x) => x.title));
      let added = 0;
      for (const name of presets) {
        if (existing.has(name) || curTrip.data.checklist.length >= 120) continue;
        curTrip.data.checklist.push({
          id: 'ck-' + randomHex(6), title: name, checked: false, category: 'packing',
          linkedItemId: '', expiryDate: '', note: '', updatedAt: Date.now()
        });
        added++;
      }
      if (!added) { app.toast('常見必備項目已在清單中'); return; }
      markTripDirtyAndScheduleSync(curTrip);
      updateSubTabBadges(curTrip);
      renderChecklistPanel();
      app.toast(`已加入 ${added} 項常見必備`);
    });

    panel.querySelectorAll('[data-check-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const curTrip = getActiveTrip();
        if (!curTrip || isTripEnded(curTrip)) return;
        const hit = (curTrip.data.checklist || []).find((x) => x.id === btn.dataset.checkToggle);
        if (!hit) return;
        hit.checked = !hit.checked;
        hit.updatedAt = Date.now();
        markTripDirtyAndScheduleSync(curTrip);
        updateSubTabBadges(curTrip);
        renderChecklistPanel();
      });
    });

    panel.querySelectorAll('[data-check-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.checkDel;
        if (!btn.classList.contains('confirm-active')) {
          panel.querySelectorAll('[data-check-del].confirm-active').forEach((other) => {
            other.classList.remove('confirm-active');
            other.textContent = '刪除';
          });
          btn.classList.add('confirm-active');
          btn.textContent = '確定？';
          triggerTransientClass(btn, 'is-confirm-pop', 240);
          setTimeout(() => { if (btn.isConnected && btn.classList.contains('confirm-active')) { btn.classList.remove('confirm-active'); btn.textContent = '刪除'; } }, 3500);
          return;
        }
        const curTrip = getActiveTrip();
        if (!curTrip) return;
        curTrip.data.checklist = (curTrip.data.checklist || []).filter((x) => x.id !== cid);
        if (!curTrip.deletedChecklistIds || typeof curTrip.deletedChecklistIds !== 'object') curTrip.deletedChecklistIds = {};
        curTrip.deletedChecklistIds[cid] = Date.now();
        markTripDirtyAndScheduleSync(curTrip);
        updateSubTabBadges(curTrip);
        renderChecklistPanel();
      });
    });

    updateSubTabBadges(trip);
    notifyLayoutHeight();
  }

  function renderImportItemsList() {
    const box = document.getElementById('tripsImportList');
    const trip = getActiveTrip();
    if (!box || !trip) return;
    ensureTripCollections(trip);
    const allItems = typeof app.getAppItems === 'function' ? app.getAppItems() : [];
    const q = (document.getElementById('tripsImportSearchInput')?.value || '').trim().toLowerCase();
    const travelCats = new Set(['medicine', 'supplement', 'skincare', 'beauty', 'outdoor', 'ticket', 'digital', 'pao']);
    const linkedIds = new Set(trip.data.checklist.map((x) => x.linkedItemId).filter(Boolean));
    const liveMap = new Map(allItems.map((it) => [it.id, it]));

    const filtered = allItems.filter((it) => {
      if (q && !it.name.toLowerCase().includes(q) && !it.categoryLabel.toLowerCase().includes(q)) return false;
      if (importFilter === 'pending') return it.isPending;
      if (importFilter === 'expiring') return it.hasEndDate && (it.status === 'urgent' || it.status === 'expired' || (it.remainingDays !== null && it.remainingDays <= 30));
      if (importFilter === 'travel') return travelCats.has(it.category);
      return true;
    });

    if (!filtered.length) {
      box.innerHTML = `<div class="trips-hint" style="text-align:center;padding:18px 8px;">沒有符合條件的花間時光物品。</div>`;
      return;
    }

    box.innerHTML = filtered.slice(0, 60).map((it) => {
      const isLinked = linkedIds.has(it.id);
      const badge = evaluateLinkedExpiryBadge(trip, { linkedItemId: it.id, expiryDate: it.endDate }, liveMap);
      return `
        <button type="button" class="trips-import-item ${isLinked ? 'is-linked' : ''}" data-toggle-app-item="${esc(it.id)}">
          <div style="min-width:0;">
            <div style="font-size:15.5px;font-weight:700;">${esc(it.name)}</div>
            <div class="trips-check-meta" style="margin-top:2px;">
              <span>${esc(it.categoryLabel)}</span>
              ${badge ? `<span class="trips-expiry-badge ${badge.cls}">${esc(badge.text)}</span>` : ''}
            </div>
          </div>
          <span class="trips-provider-pill ${isLinked ? 'google' : ''}">${isLinked ? '✓ 已匯入' : '＋ 加入'}</span>
        </button>
      `;
    }).join('');

    box.querySelectorAll('[data-toggle-app-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const curTrip = getActiveTrip();
        if (!curTrip) return;
        ensureTripCollections(curTrip);
        const itemId = btn.dataset.toggleAppItem;
        const appItem = liveMap.get(itemId);
        if (!appItem) return;
        const existingIdx = curTrip.data.checklist.findIndex((x) => x.linkedItemId === itemId);
        if (existingIdx >= 0) {
          const removed = curTrip.data.checklist.splice(existingIdx, 1)[0];
          if (removed) {
            if (!curTrip.deletedChecklistIds || typeof curTrip.deletedChecklistIds !== 'object') curTrip.deletedChecklistIds = {};
            curTrip.deletedChecklistIds[removed.id] = Date.now();
          }
        } else {
          if (curTrip.data.checklist.length >= 120) { app.toast('行前清單最多 120 項'); return; }
          curTrip.data.checklist.unshift({
            id: 'ck-' + randomHex(6),
            title: appItem.name.slice(0, 120),
            checked: false,
            category: 'linked',
            linkedItemId: appItem.id,
            expiryDate: appItem.endDate || '',
            note: appItem.note ? appItem.note.slice(0, 120) : '',
            updatedAt: Date.now()
          });
        }
        markTripDirtyAndScheduleSync(curTrip);
        updateSubTabBadges(curTrip);
        renderImportItemsList();
        if (detailSubTab === 'checklist') renderChecklistPanel();
      });
    });
  }

  function openImportItemsSheet() {
    if (isTripEnded(getActiveTrip())) {
      app.toast('已結束的旅程無法編輯，可複製為新行程');
      return;
    }
    importFilter = 'all';
    const inp = document.getElementById('tripsImportSearchInput');
    if (inp) inp.value = '';
    document.querySelectorAll('#tripsImportFilters [data-import-filter]').forEach((b) => {
      b.classList.toggle('active', b.dataset.importFilter === 'all');
    });
    renderImportItemsList();
    openSheet('tripsImportItemsSheet');
  }

  document.getElementById('tripsImportSearchInput')?.addEventListener('input', renderImportItemsList);
  document.querySelectorAll('#tripsImportFilters [data-import-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      importFilter = btn.dataset.importFilter || 'all';
      document.querySelectorAll('#tripsImportFilters [data-import-filter]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderImportItemsList();
    });
  });

  // =========================================================================
  // 預訂資訊管理（機票、飯店、票券、租車、備忘 — 不含記帳）
  // =========================================================================
  const BOOKING_META = {
    flight: { icon: '', label: '機票／交通' },
    hotel: { icon: '', label: '住宿飯店' },
    ticket: { icon: '', label: '門票／預約' },
    car: { icon: '', label: '租車／接送' },
    other: { icon: '', label: '其他備忘' }
  };
  let editingBookingId = '';
  let bookingSelectedType = 'flight';

  function renderBookingsPanel() {
    const panel = document.getElementById('tripsPanelBookings');
    const trip = getActiveTrip();
    if (!panel || !trip) return;
    ensureTripCollections(trip);
    const ended = isTripEnded(trip);
    const list = trip.data.bookings;

    const cardsHtml = list.length
      ? list.map((bk) => {
          const meta = BOOKING_META[bk.type] || BOOKING_META.other;
          return `
            <article class="trips-booking-card" data-booking-id="${esc(bk.id)}">
              <div class="trips-booking-head">
                <div class="trips-stop-body">
                  <div class="trips-stop-title-row">
                    <div class="trips-stop-name">${esc(bk.title)}</div>
                    <span class="trips-provider-pill">${meta.label}</span>
                  </div>
                  ${bk.dateTime ? `<div class="trips-stop-addr">${esc(bk.dateTime)}</div>` : ''}
                  ${bk.location ? `<div class="trips-stop-addr">${linkifyText(bk.location)}</div>` : ''}
                </div>
              </div>
              ${bk.code ? `
                <div class="trips-booking-code-row">
                  <span>編號：${esc(bk.code)}</span>
                  <button type="button" class="trips-soft-btn" data-copy-booking-code="${esc(bk.code)}">複製編號</button>
                </div>` : ''}
              ${bk.note ? `<div class="trips-stop-note">${linkifyText(bk.note)}</div>` : ''}
              ${ended ? '' : `
              <div class="trips-stop-footer">
                <div class="trips-stop-tools">
                  <button type="button" class="trips-soft-btn" data-edit-booking="${esc(bk.id)}">編輯</button>
                  <button type="button" class="trips-soft-btn danger" data-del-booking="${esc(bk.id)}">刪除</button>
                </div>
              </div>`}
            </article>
          `;
        }).join('')
      : `<div class="trips-empty-box">${ended ? '此旅程沒有預訂資訊紀錄。' : '還沒有預訂資訊。<br/>可集中保存機票航班、飯店 Check-in、餐廳訂位或門票編號，點一下就能複製出示！'}</div>`;

    panel.innerHTML = `
      <div class="trips-bookings-list">${cardsHtml}</div>
      ${ended ? '' : '<button type="button" class="trips-add-next-btn" id="tripsAddBookingBtn">＋ 新增預訂資訊</button>'}
    `;

    document.getElementById('tripsAddBookingBtn')?.addEventListener('click', () => openBookingSheet(''));
    panel.querySelectorAll('[data-copy-booking-code]').forEach((btn) => {
      btn.addEventListener('click', () => {
        navigator.clipboard?.writeText(btn.dataset.copyBookingCode || '').catch(() => {});
        btn.textContent = '✓ 已複製';
        setTimeout(() => { if (btn.isConnected) btn.textContent = '複製編號'; }, 1400);
        app.toast('已複製預訂編號');
      });
    });
    panel.querySelectorAll('[data-edit-booking]').forEach((btn) => {
      btn.addEventListener('click', () => openBookingSheet(btn.dataset.editBooking));
    });
    panel.querySelectorAll('[data-del-booking]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bid = btn.dataset.delBooking;
        if (!btn.classList.contains('confirm-active')) {
          panel.querySelectorAll('[data-del-booking].confirm-active').forEach((other) => {
            other.classList.remove('confirm-active');
            other.textContent = '刪除';
          });
          btn.classList.add('confirm-active');
          btn.textContent = '確定刪除？';
          triggerTransientClass(btn, 'is-confirm-pop', 240);
          setTimeout(() => { if (btn.isConnected && btn.classList.contains('confirm-active')) { btn.classList.remove('confirm-active'); btn.textContent = '刪除'; } }, 3500);
          return;
        }
        const curTrip = getActiveTrip();
        if (!curTrip) return;
        curTrip.data.bookings = (curTrip.data.bookings || []).filter((x) => x.id !== bid);
        if (!curTrip.deletedBookingIds || typeof curTrip.deletedBookingIds !== 'object') curTrip.deletedBookingIds = {};
        curTrip.deletedBookingIds[bid] = Date.now();
        markTripDirtyAndScheduleSync(curTrip);
        updateSubTabBadges(curTrip);
        renderBookingsPanel();
        app.toast('已移除預訂資訊');
      });
    });

    updateSubTabBadges(trip);
    notifyLayoutHeight();
  }

  function openBookingSheet(bookingId = '') {
    const trip = getActiveTrip();
    if (!trip) return;
    if (isTripEnded(trip)) {
      app.toast('已結束的旅程無法編輯，可複製為新行程');
      return;
    }
    ensureTripCollections(trip);
    editingBookingId = bookingId;
    const existing = bookingId ? trip.data.bookings.find((x) => x.id === bookingId) : null;
    bookingSelectedType = existing?.type || 'flight';
    document.getElementById('tripsBookingSheetTitle').textContent = existing ? '編輯預訂資訊' : '新增預訂資訊';
    document.getElementById('tripsBookingTitle').value = existing?.title || '';
    document.getElementById('tripsBookingCode').value = existing?.code || '';
    document.getElementById('tripsBookingDateTime').value = existing?.dateTime || '';
    document.getElementById('tripsBookingLocation').value = existing?.location || '';
    document.getElementById('tripsBookingNote').value = existing?.note || '';
    document.querySelectorAll('#tripsBookingTypePills [data-booking-type]').forEach((b) => {
      b.classList.toggle('active', b.dataset.bookingType === bookingSelectedType);
    });
    openSheet('tripsBookingSheet');
    setTimeout(() => document.getElementById('tripsBookingTitle')?.focus(), 120);
  }

  document.querySelectorAll('#tripsBookingTypePills [data-booking-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      bookingSelectedType = btn.dataset.bookingType || 'other';
      document.querySelectorAll('#tripsBookingTypePills [data-booking-type]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
    });
  });

  document.getElementById('tripsBookingSaveBtn')?.addEventListener('click', () => {
    const trip = getActiveTrip();
    if (!trip) return;
    ensureTripCollections(trip);
    const title = document.getElementById('tripsBookingTitle').value.trim();
    if (!title) { app.toast('請輸入預訂標題'); return; }
    const payload = {
      type: bookingSelectedType,
      title: title.slice(0, 120),
      code: document.getElementById('tripsBookingCode').value.trim().slice(0, 80),
      dateTime: document.getElementById('tripsBookingDateTime').value.trim().slice(0, 60),
      location: document.getElementById('tripsBookingLocation').value.trim().slice(0, 200),
      note: document.getElementById('tripsBookingNote').value.trim().slice(0, 400),
      updatedAt: Date.now()
    };
    if (editingBookingId) {
      const hit = trip.data.bookings.find((x) => x.id === editingBookingId);
      if (hit) Object.assign(hit, payload);
    } else {
      if (trip.data.bookings.length >= 60) { app.toast('單一旅程最多 60 筆預訂資訊'); return; }
      trip.data.bookings.push({ id: 'bk-' + randomHex(6), ...payload });
    }
    markTripDirtyAndScheduleSync(trip);
    closeSheet('tripsBookingSheet');
    updateSubTabBadges(trip);
    renderBookingsPanel();
    app.toast(editingBookingId ? '已更新預訂資訊' : '已新增預訂資訊');
  });

  // =========================================================================
  // 一鍵複製文字行程表（整理成 LINE 友善排版）
  // =========================================================================
  function buildExportTextItinerary(trip = getActiveTrip()) {
    if (!trip) return '';
    ensureTripCollections(trip);
    const lines = [];
    const dateLine = formatTripDateRange(trip.data);
    lines.push(`✈️ ${trip.data.title}（${dateLine}）`);

    trip.data.days.forEach((day, dIdx) => {
      const shortD = formatDayShortDate(trip.data.startDate, dIdx);
      const mode = getDayTravelMode(trip, day);
      const modeLabel = mode === 'transit' ? '大眾運輸' : mode === 'foot' ? '步行' : '開車';
      lines.push('');
      lines.push(`📅 ${day.label}${shortD ? ` (${shortD})` : ''}｜${day.startTime || '09:30'} 出發・${modeLabel}`);
      if (!day.stops?.length) {
        lines.push('  （尚未安排景點）');
        return;
      }
      const cacheKey = mode === 'transit'
        ? `${mode}|${day.startTime}|${day.stops.map((s) => `${s.lat},${s.lng},${s.stayMin},${s.arriveTime || ''},${normalizeTransitPref(s.transitPref)}`).join(';')}`
        : `${mode}|v2|${day.stops.map((s) => `${s.lat},${s.lng}`).join(';')}`;
      const legs = (dIdx === activeDayIndex && currentRouteLegs.length)
        ? currentRouteLegs
        : (routeCache.get(cacheKey)?.legs || []);
      let cursor = parseHHMM(day.startTime);
      day.stops.forEach((s, idx) => {
        if (/^([01]\d|2[0-3]):[0-5]\d$/.test(s.arriveTime || '')) {
          cursor = parseHHMM(s.arriveTime);
        }
        const startStr = formatHHMM(cursor);
        const endStr = formatHHMM(cursor + (s.stayMin || 60));
        cursor += (s.stayMin || 60);
        lines.push(`${idx + 1}. ${startStr}–${endStr} ${s.name}`);
        if (s.addr) lines.push(`   📍 ${s.addr}`);
        if (s.note) lines.push(`   📝 ${s.note}`);
        const leg = legs[idx];
        if (idx < day.stops.length - 1 && leg) {
          cursor += leg.durationMin || 0;
          const icon = mode === 'transit' ? '🚇' : mode === 'foot' ? '🚶' : '🚗';
          let detail = '';
          if (mode === 'transit' && Array.isArray(leg.steps) && leg.steps.length) {
            detail = summarizeTransitStepsForDisplay(leg.steps).map((it) => {
              if (it.kind === 'transit') return `${localizeTransitLineName(it.step.lineName)}${it.step.departureStop && it.step.arrivalStop ? `(${it.step.departureStop}→${it.step.arrivalStop})` : ''}`;
              return `步行${it.durationMin}分`;
            }).join(' › ');
          }
          lines.push(`   ↓ ${icon} 約 ${leg.durationMin} 分${leg.distanceKm ? ` (${leg.distanceKm} km)` : ''}${detail ? `：${detail}` : ''}`);
        }
      });
    });

    if (trip.data.bookings?.length) {
      lines.push('');
      lines.push('🎫 預訂資訊');
      for (const bk of trip.data.bookings) {
        const meta = BOOKING_META[bk.type] || BOOKING_META.other;
        lines.push(`• ${meta.icon} ${bk.title}${bk.code ? `（編號：${bk.code}）` : ''}${bk.dateTime ? `｜${bk.dateTime}` : ''}`);
      }
    }
    return lines.join('\n');
  }

  // 單一旅程獨立邀請管理（可從列表卡片直接點，也可從詳情頁點；需登入 Google 帳號）
  async function openInviteSheetForTrip(localId) {
    if (!requireGoogleAuthForTripsCollab('請先登入 Google 帳號，即可邀請旅伴共享行程')) return;
    const trip = getTripById(localId) || getActiveTrip();
    if (!trip) return;
    openSheet('tripsInviteSheet');
    const body = document.getElementById('tripsInviteBody');
    if (!body) return;
    const profile = getEditorProfile();

    if (!trip.cloud) {
      body.innerHTML = `
        <div id="tripsFriendInviteMount"></div>
        <div class="trips-hint">
          將「<strong>${esc(trip.data.title)}</strong>」開啟<strong>獨立共享邀請</strong>後，會產生只屬於這趟旅程的邀請碼，只有拿到邀請碼的夥伴看得到與共同編輯。
        </div>
        <label class="trips-field">你的顯示暱稱
          <input type="text" id="tripsMyNameInput" class="trips-input" maxlength="30" value="${esc(profile.name)}" />
        </label>
        <div id="tripsTurnstileWrap" hidden>
          <div class="trips-hint" style="margin-bottom:6px;">建立雲端共享旅程前需完成一次防濫用驗證：</div>
          <div class="trips-turnstile-box" id="tripsTurnstileBox">載入驗證中…</div>
        </div>
        <button type="button" class="trips-btn-primary" id="tripsEnableCloudBtn">建立此旅程的專屬邀請碼</button>
      `;

      let challengeToken = '';
      let needChallenge = false;
      const createCloudTrip = async () => {
        saveEditorName(document.getElementById('tripsMyNameInput')?.value);
        if (needChallenge && !challengeToken) {
          app.toast('請先完成下方人機驗證');
          return null;
        }
        trip.cloud = {
          id: randomHex(16), token: randomHex(32), ownerToken: randomHex(32), editorToken: randomHex(32),
          revision: 0, members: [], dirty: true
        };
        const res = await pushTripToCloud(trip, challengeToken);
        if (!res.ok || res.deferred) {
          trip.cloud = null;
          persistStore();
          app.toast(res.message || '建立共享旅程失敗，請稍後再試');
          return null;
        }
        return { id: trip.cloud.id, token: trip.cloud.token, name: trip.data.title };
      };

      window.ExpiryGoogleAuth?.renderFriendInvitePanel?.(document.getElementById('tripsFriendInviteMount'), {
        kind: 'trip',
        spaceId: '',
        spaceName: trip.data.title,
        token: '',
        memberSubs: [],
        ensureCloudSpace: async () => {
          const created = await createCloudTrip();
          if (created) setTimeout(() => openInviteSheetForTrip(trip.localId), 350);
          return created;
        }
      });

      const cfg = await fetchCloudConfig();
      needChallenge = Boolean(cfg?.requireChallenge && cfg?.siteKey);
      if (needChallenge) {
        document.getElementById('tripsTurnstileWrap').hidden = false;
        const ok = await ensureTurnstileScript();
        const box = document.getElementById('tripsTurnstileBox');
        if (ok && window.turnstile && box) {
          box.innerHTML = '';
          window.turnstile.render(box, {
            sitekey: cfg.siteKey, action: 'trip_create',
            theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
            callback: (tok) => { challengeToken = tok; },
            'expired-callback': () => { challengeToken = ''; }
          });
        } else if (box) {
          box.textContent = '無法載入人機驗證，請確認網路連線';
        }
      }

      document.getElementById('tripsEnableCloudBtn')?.addEventListener('click', async () => {
        const btn = document.getElementById('tripsEnableCloudBtn');
        btn.disabled = true;
        btn.textContent = '建立中…';
        const created = await createCloudTrip();
        if (!created) {
          btn.disabled = false;
          btn.textContent = '建立此旅程的專屬邀請碼';
          return;
        }
        app.toast('已建立此旅程專屬邀請碼！');
        openInviteSheetForTrip(trip.localId);
      });
      return;
    }

    const code = formatInviteCode(trip.cloud.id, trip.cloud.token);
    const isOwner = Boolean(trip.cloud.ownerToken);
    const members = trip.cloud.members || [];
    const myHashedSub = (await window.ExpiryGoogleAuth?.hashAccountSub?.(window.ExpiryGoogleAuth?.getUser?.()?.sub || '').catch(() => '')) || '';
    let myEditorHash = '';
    if (trip.cloud.editorToken) {
      try {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(trip.cloud.editorToken));
        myEditorHash = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
      } catch {}
    }

    body.innerHTML = `
      <div id="tripsFriendInviteMount"></div>
      <div class="trips-hint">
        這是「<strong>${esc(trip.data.title)}</strong>」專屬的獨立邀請碼（不會與其他旅遊團或家庭空間互通）。
      </div>
      <div class="trips-input-row">
        <input type="text" id="tripsCodeReadonly" class="trips-input" style="font-family:monospace;font-size:15.2px;white-space:nowrap;" readonly value="${esc(code)}" />
        <button type="button" class="trips-btn-primary" id="tripsCopyCodeBtn">複製</button>
      </div>
      <div class="trips-field">本旅程成員（${members.length} 人）</div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        ${members.map((m) => {
          const isSelf = (myEditorHash && m.id === myEditorHash) || Boolean(myHashedSub && m.accountSub && m.accountSub === myHashedSub);
          return `
          <div class="trips-member-manage-row">
            <span style="display:inline-flex;align-items:center;gap:8px;">${renderAvatarCircle(m, trip)}<span>${esc(m.name)}${m.isOwner ? '（主辦人）' : ''}</span></span>
            ${isOwner && !isSelf ? `<button type="button" class="trips-soft-btn danger" data-kick-member="${esc(m.id)}">移出</button>` : ''}
          </div>
        `;
        }).join('') || '<div class="trips-hint">同步中…</div>'}
      </div>
      <div class="trips-input-row" style="flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--ios-border);">
        <button type="button" class="trips-btn-secondary" id="tripsManualSyncBtn">立即同步</button>
        ${isOwner ? `<button type="button" class="trips-btn-secondary" id="tripsRotateCodeBtn">重設邀請碼</button>` : ''}
        ${isOwner
          ? `<button type="button" class="trips-btn-danger" id="tripsDeleteCloudBtn">刪除雲端共享</button>`
          : `<button type="button" class="trips-btn-danger" id="tripsLeaveCloudBtn">退出此共享旅程</button>`}
      </div>
    `;

    window.ExpiryGoogleAuth?.renderFriendInvitePanel?.(document.getElementById('tripsFriendInviteMount'), {
      kind: 'trip',
      spaceId: trip.cloud.id,
      spaceName: trip.data.title,
      token: trip.cloud.token,
      isOwner,
      memberSubs: Array.isArray(trip.cloud.accountSubs) ? trip.cloud.accountSubs : []
    });

    document.getElementById('tripsCodeReadonly')?.addEventListener('click', (e) => {
      e.currentTarget.select?.();
    });
    document.getElementById('tripsCopyCodeBtn')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      const cleanCode = code.replace(/\s+/g, '');
      navigator.clipboard?.writeText(cleanCode).catch(() => {});
      btn.textContent = '✓ 已複製';
      triggerTransientClass(btn, 'is-copied', 300);
      setTimeout(() => { if (btn.isConnected) btn.textContent = '複製'; }, 1400);
      app.toast('已複製本旅程專屬邀請碼');
    });
    document.getElementById('tripsManualSyncBtn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (btn.disabled) return;
      btn.disabled = true;
      btn.classList.add('is-loading');
      btn.textContent = '同步中…';
      try {
        await pullTripFromCloud(trip, false);
        if (lockedSheetIds.has('tripsInviteSheet')) openInviteSheetForTrip(trip.localId);
      } finally {
        if (btn.isConnected) { btn.disabled = false; btn.classList.remove('is-loading'); btn.textContent = '立即同步'; }
      }
    });
    body.querySelectorAll('[data-kick-member]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        if (!confirm('確定要將此成員移出這趟旅程嗎？')) return;
        btn.disabled = true;
        btn.classList.add('is-loading');
        try {
          const res = await tripFetch(trip.cloud, 'POST', { revision: trip.cloud.revision, action: 'removeMember', memberId: btn.dataset.kickMember });
          if (!res.ok) { app.toast(res.data?.message || '移除失敗'); return; }
          trip.cloud.revision = res.data.revision;
          trip.cloud.members = res.data.members || [];
          if (Array.isArray(res.data.accountSubs)) trip.cloud.accountSubs = res.data.accountSubs;
          persistStore();
          renderCurrentView(false);
          if (lockedSheetIds.has('tripsInviteSheet')) openInviteSheetForTrip(trip.localId);
          app.toast('已將該成員移出本旅程');
        } catch (err) {
          app.toast(err?.message || '移除失敗，請稍後再試');
        } finally {
          if (btn.isConnected) { btn.disabled = false; btn.classList.remove('is-loading'); }
        }
      });
    });
    document.getElementById('tripsRotateCodeBtn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (btn.disabled) return;
      if (!confirm('重設邀請碼後，舊邀請碼將立即失效，其他成員需使用新邀請碼重新加入。確定重設？')) return;
      btn.disabled = true;
      btn.classList.add('is-loading');
      try {
        const nextToken = randomHex(32);
        const hashBytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nextToken)));
        const nextTokenHash = [...hashBytes].map((b) => b.toString(16).padStart(2, '0')).join('');
        const res = await tripFetch(trip.cloud, 'POST', { revision: trip.cloud.revision, nextTokenHash });
        if (!res.ok) { app.toast(res.data?.message || '重設失敗'); return; }
        trip.cloud.token = nextToken;
        trip.cloud.revision = res.data.revision;
        persistStore();
        await window.ExpiryGoogleAuth?.syncSpaceBinding?.('trip', {
          id: trip.cloud.id,
          token: trip.cloud.token,
          ownerToken: trip.cloud.ownerToken || '',
          editorToken: trip.cloud.editorToken || '',
          name: trip.data?.title || ''
        });
        connectLiveSocketIfActive();
        if (lockedSheetIds.has('tripsInviteSheet')) openInviteSheetForTrip(trip.localId);
        app.toast('已更新本旅程邀請碼');
      } catch (err) {
        app.toast(err?.message || '重設失敗，請稍後再試');
      } finally {
        if (btn.isConnected) { btn.disabled = false; btn.classList.remove('is-loading'); }
      }
    });
    document.getElementById('tripsDeleteCloudBtn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (btn.disabled) return;
      if (!confirm('確定要刪除雲端共享？受邀成員將無法再同步（本機仍會保留副本）。')) return;
      btn.disabled = true;
      btn.classList.add('is-loading');
      try {
        const removedId = trip.cloud?.id || '';
        const res = await tripFetch(trip.cloud, 'DELETE');
        if (!res.ok && res.status !== 410) { app.toast(res.data?.message || '刪除失敗'); return; }
        trip.cloud = null;
        persistStore();
        if (removedId) await window.ExpiryGoogleAuth?.removeSpaceBinding?.('trip', removedId);
        closeLiveSocket();
        syncState = 'local';
        closeSheet('tripsInviteSheet');
        renderCurrentView(false);
        app.toast('已刪除雲端共享，行程保留在本機');
      } catch (err) {
        app.toast(err?.message || '刪除失敗，請稍後再試');
      } finally {
        if (btn.isConnected) { btn.disabled = false; btn.classList.remove('is-loading'); }
      }
    });
    document.getElementById('tripsLeaveCloudBtn')?.addEventListener('click', () => {
      if (!confirm('確定退出此共享旅程？（本機仍會保留副本；若所有成員都已退出，雲端資料將自動清除）')) return;
      const leavingCloud = trip.cloud ? { ...trip.cloud } : null;
      trip.cloud = null;
      persistStore();
      closeLiveSocket();
      syncState = 'local';
      if (leavingCloud) {
        tripFetch(leavingCloud, 'POST', { revision: leavingCloud.revision || 0, action: 'leave' }).catch(() => {});
        window.ExpiryGoogleAuth?.removeSpaceBinding?.('trip', leavingCloud.id);
      }
      closeSheet('tripsInviteSheet');
      renderCurrentView(false);
      app.toast('已退出該共享旅程');
    });
  }

  // =========================================================================
  // 主畫面事件綁定
  // =========================================================================
  document.getElementById('tripsListNewBtn')?.addEventListener('click', () => openTripFormSheet(''));
  document.getElementById('tripsListJoinBtn')?.addEventListener('click', openJoinSheet);
  // =========================================================================
  // 固定「＋」新增一天 & 「編輯」天數管理抽屜（調整天數順序、刪除指定天數）
  // =========================================================================
  function addNewDayToTrip(fromManageSheet = false) {
    const curTrip = getActiveTrip();
    if (!curTrip) return;
    if (isTripEnded(curTrip)) {
      app.toast('已結束的旅程無法編輯，可複製為新行程');
      return;
    }
    if (curTrip.data.days.length >= 30) { app.toast('單一行程最多 30 天'); return; }
    const newDay = {
      id: `day-${Date.now().toString(36)}-${randomHex(3)}`,
      label: `Day ${curTrip.data.days.length + 1}`,
      startTime: '09:30',
      travelMode: curTrip.data.travelMode || 'driving',
      stops: []
    };
    curTrip.data.days.push(newDay);
    if (curTrip.data.startDate) {
      curTrip.data.endDate = addDaysIso(curTrip.data.startDate, curTrip.data.days.length - 1);
    }
    pendingNewDayIdx = curTrip.data.days.length - 1;
    pendingDayMotion = 'is-day-next';
    activeDayIndex = curTrip.data.days.length - 1;
    activeStopId = null;
    markTripDirtyAndScheduleSync(curTrip);
    renderDetailHeader();
    computeRouteAndRender(true);
    const addBtn = document.getElementById('tripsAddDayBtn');
    if (addBtn) triggerTransientClass(addBtn, 'is-pop', 260);
    const pillsEl = document.getElementById('tripsDayPills');
    scrollDayPillIntoView(pillsEl, activeDayIndex);
    if (fromManageSheet) {
      renderManageDaysList({ [newDay.id]: 'is-stop-up' }, false);
      const listBox = document.getElementById('tripsDaysManageList');
      if (listBox) listBox.scrollTop = listBox.scrollHeight;
    }
    app.toast(`已新增 ${newDay.label}`);
  }

  let confirmDelDayId = '';
  let confirmDelDayTimer = null;

  function renderManageDaysList(motionMap = null, animateEnter = false) {
    const listBox = document.getElementById('tripsDaysManageList');
    const countHint = document.getElementById('tripsDaysCountHint');
    const addBtn = document.getElementById('tripsManageAddDayBtn');
    const trip = getActiveTrip();
    if (!listBox || !trip) return;
    const days = trip.data.days || [];
    if (countHint) countHint.textContent = `目前 ${days.length} / 30 天`;
    if (addBtn) addBtn.disabled = days.length >= 30;

    listBox.innerHTML = days.map((d, idx) => {
      const shortD = formatDayShortDate(trip.data.startDate, idx);
      const mode = getDayTravelMode(trip, d);
      const modeText = mode === 'transit' ? '大眾運輸' : mode === 'foot' ? '步行' : '開車';
      const stopCount = (d.stops || []).length;
      const firstStop = stopCount ? d.stops[0].name : '尚未安排景點';
      const delayMs = Math.min(idx * 25, 150);
      const mCls = motionMap && motionMap[d.id] ? motionMap[d.id] : (animateEnter && !prefersReducedMotion() ? 'is-entering' : '');
      const isArmed = confirmDelDayId === d.id;

      return `
        <div class="trips-day-manage-row ${idx === activeDayIndex ? 'is-active-day' : ''} ${mCls}" style="--stagger-delay:${delayMs}ms;" data-manage-day-id="${esc(d.id)}">
          <div class="trips-day-manage-info" data-jump-day-idx="${idx}">
            <div class="trips-day-manage-title">
              <span>${esc(d.label)}${shortD ? ` · ${esc(shortD)}` : ''}</span>
              <span class="trips-provider-pill">${stopCount} 站</span>
            </div>
            <div class="trips-day-manage-sub">${modeText} · ${esc(firstStop)}</div>
          </div>
          <div class="trips-stop-tools">
            <button type="button" class="trips-soft-btn trips-order-btn" data-day-act="up" data-day-id="${esc(d.id)}" aria-label="往前移一天" ${idx === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="trips-soft-btn trips-order-btn" data-day-act="down" data-day-id="${esc(d.id)}" aria-label="往後移一天" ${idx === days.length - 1 ? 'disabled' : ''}>↓</button>
            <button type="button" class="trips-soft-btn danger ${isArmed ? 'confirm-active' : ''}" data-day-act="del" data-day-id="${esc(d.id)}" ${days.length <= 1 ? 'disabled' : ''}>${isArmed ? '確定？' : '刪除'}</button>
          </div>
        </div>
      `;
    }).join('');

    listBox.querySelectorAll('[data-jump-day-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset.jumpDayIdx);
        activeDayIndex = idx;
        activeStopId = null;
        closeSheet('tripsDaysSheet');
        renderDetailHeader();
        computeRouteAndRender(true);
        scrollDayPillIntoView(document.getElementById('tripsDayPills'), idx);
      });
    });

    listBox.querySelectorAll('[data-day-act]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const curTrip = getActiveTrip();
        if (!curTrip) return;
        const arr = curTrip.data.days;
        const dayId = btn.dataset.dayId;
        const idx = arr.findIndex((d) => d.id === dayId);
        if (idx === -1) return;
        const act = btn.dataset.dayAct;

        if (act === 'up' && idx > 0) {
          confirmDelDayId = '';
          const movedUp = arr[idx];
          const movedDown = arr[idx - 1];
          [arr[idx - 1], arr[idx]] = [movedUp, movedDown];
          if (activeDayIndex === idx) activeDayIndex = idx - 1;
          else if (activeDayIndex === idx - 1) activeDayIndex = idx;
          arr.forEach((d, i) => { d.label = `Day ${i + 1}`; });
          markTripDirtyAndScheduleSync(curTrip);
          renderDetailHeader();
          computeRouteAndRender(false);
          renderManageDaysList({ [movedUp.id]: 'is-stop-up', [movedDown.id]: 'is-stop-down' }, false);
        } else if (act === 'down' && idx < arr.length - 1) {
          confirmDelDayId = '';
          const movedDown = arr[idx];
          const movedUp = arr[idx + 1];
          [arr[idx], arr[idx + 1]] = [movedUp, movedDown];
          if (activeDayIndex === idx) activeDayIndex = idx + 1;
          else if (activeDayIndex === idx + 1) activeDayIndex = idx;
          arr.forEach((d, i) => { d.label = `Day ${i + 1}`; });
          markTripDirtyAndScheduleSync(curTrip);
          renderDetailHeader();
          computeRouteAndRender(false);
          renderManageDaysList({ [movedDown.id]: 'is-stop-down', [movedUp.id]: 'is-stop-up' }, false);
        } else if (act === 'del' && arr.length > 1) {
          if (confirmDelDayId !== dayId) {
            confirmDelDayId = dayId;
            clearTimeout(confirmDelDayTimer);
            confirmDelDayTimer = setTimeout(() => {
              confirmDelDayId = '';
              if (document.getElementById('tripsDaysSheet')?.classList.contains('open')) renderManageDaysList(null, false);
            }, 3500);
            listBox.querySelectorAll('[data-day-act="del"].confirm-active').forEach((other) => {
              other.classList.remove('confirm-active');
              other.textContent = '刪除';
            });
            btn.classList.add('confirm-active');
            btn.textContent = '確定？';
            triggerTransientClass(btn, 'is-confirm-pop', 240);
            return;
          }
          confirmDelDayId = '';
          clearTimeout(confirmDelDayTimer);
          const rowEl = btn.closest('.trips-day-manage-row');
          const finishDelDay = () => {
            const t = getActiveTrip();
            if (!t || t.data.days.length <= 1) return;
            const realIdx = t.data.days.findIndex((d) => d.id === dayId);
            if (realIdx === -1) return;
            const removed = t.data.days.splice(realIdx, 1)[0];
            const now = Date.now();
            if (!t.deletedDayIds || typeof t.deletedDayIds !== 'object') t.deletedDayIds = {};
            t.deletedDayIds[removed.id] = now;
            if (removed?.stops?.length) {
              if (!t.deletedStopIds || typeof t.deletedStopIds !== 'object') t.deletedStopIds = {};
              for (const s of removed.stops) t.deletedStopIds[s.id] = now;
            }
            t.data.days.forEach((d, i) => { d.label = `Day ${i + 1}`; });
            if (t.data.startDate) {
              t.data.endDate = addDaysIso(t.data.startDate, t.data.days.length - 1);
            }
            if (activeDayIndex >= t.data.days.length) activeDayIndex = t.data.days.length - 1;
            else if (realIdx < activeDayIndex) activeDayIndex = Math.max(0, activeDayIndex - 1);
            activeStopId = null;
            markTripDirtyAndScheduleSync(t);
            renderDetailHeader();
            computeRouteAndRender(true);
            renderManageDaysList(null, false);
            app.toast(`已刪除 ${removed?.label || '該天行程'}`);
          };
          if (rowEl && !prefersReducedMotion()) {
            rowEl.classList.add('is-stop-leaving');
            setTimeout(finishDelDay, 165);
          } else {
            finishDelDay();
          }
        }
      });
    });
  }

  function openManageDaysSheet() {
    if (isTripEnded(getActiveTrip())) {
      app.toast('已結束的旅程無法編輯，可複製為新行程');
      return;
    }
    confirmDelDayId = '';
    clearTimeout(confirmDelDayTimer);
    renderManageDaysList(null, true);
    openSheet('tripsDaysSheet');
  }

  document.getElementById('tripsAddDayBtn')?.addEventListener('click', () => addNewDayToTrip(false));
  document.getElementById('tripsManageDaysBtn')?.addEventListener('click', openManageDaysSheet);
  document.getElementById('tripsManageAddDayBtn')?.addEventListener('click', () => addNewDayToTrip(true));

  // 天數列左右滑動支援：滑鼠按住拖移＋滾輪橫向滑動＋觸控隔離（比照主頁分類列 #categoryChipRow）
  (() => {
    const pillsTrack = document.getElementById('tripsDayPills');
    if (!pillsTrack) return;
    let isDown = false;
    let startX = 0;
    let startScrollLeft = 0;
    let moved = false;

    pillsTrack.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      isDown = true;
      moved = false;
      startX = e.pageX;
      startScrollLeft = pillsTrack.scrollLeft;
    });
    window.addEventListener('mousemove', (e) => {
      if (!isDown) return;
      const walk = e.pageX - startX;
      if (Math.abs(walk) > 4) {
        if (!moved) {
          moved = true;
          pillsTrack.classList.add('is-dragging');
        }
        pillsTrack.scrollLeft = startScrollLeft - walk;
      }
    });
    const endMouseDrag = () => {
      if (!isDown) return;
      isDown = false;
      pillsTrack.classList.remove('is-dragging');
      if (moved) setTimeout(() => { moved = false; }, 0);
    };
    window.addEventListener('mouseup', endMouseDrag);
    window.addEventListener('blur', endMouseDrag);

    pillsTrack.addEventListener('click', (e) => {
      if (moved) {
        e.stopImmediatePropagation();
        e.preventDefault();
        moved = false;
      }
    }, true);

    pillsTrack.addEventListener('wheel', (e) => {
      if (pillsTrack.scrollWidth <= pillsTrack.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        pillsTrack.scrollLeft += e.deltaY;
      }
    }, { passive: false });

    // 手機觸控在天數列內滑動時避免事件冒泡到外層分頁容器
    pillsTrack.addEventListener('touchstart', (e) => { e.stopPropagation(); }, { passive: true });
    pillsTrack.addEventListener('touchmove', (e) => { e.stopPropagation(); }, { passive: true });
  })();

  document.getElementById('tripsBackToListBtn')?.addEventListener('click', backToTripsList);
  document.getElementById('tripsExportTextBtn')?.addEventListener('click', (e) => {
    const btn = e.currentTarget;
    const text = buildExportTextItinerary();
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    btn.textContent = '✓ 已複製';
    triggerTransientClass(btn, 'is-copied', 260);
    setTimeout(() => { if (btn.isConnected) btn.textContent = '複製行程'; }, 1400);
    app.toast('已複製文字行程表，可直接貼到 LINE！');
  });
  document.getElementById('tripsDetailEditMetaBtn')?.addEventListener('click', () => openTripFormSheet(getActiveTrip()?.localId || ''));
  document.getElementById('tripsInviteBtn')?.addEventListener('click', () => openInviteSheetForTrip(getActiveTrip()?.localId || ''));
  document.getElementById('tripsDetailDuplicateBtn')?.addEventListener('click', () => {
    const cur = getActiveTrip();
    if (!cur) return;
    const clone = duplicateTripAsNew(cur.localId);
    if (!clone) return;
    openTripDetail(clone.localId);
    app.toast(`已複製為新行程「${clone.data.title}」`);
  });
  document.querySelectorAll('#tripsSubTabs [data-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => switchDetailSubTab(btn.dataset.subtab, true));
  });

  const EXPAND_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  const COLLAPSE_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  let mapFullscreenAnim = null;

  function buildInsetClip(rect, radiusPx = 22) {
    const vw = window.innerWidth || document.documentElement.clientWidth || 390;
    const vh = window.innerHeight || document.documentElement.clientHeight || 844;
    const top = Math.max(0, Math.round(rect.top));
    const left = Math.max(0, Math.round(rect.left));
    const right = Math.max(0, Math.round(vw - rect.right));
    const bottom = Math.max(0, Math.round(vh - rect.bottom));
    return `inset(${top}px ${right}px ${bottom}px ${left}px round ${radiusPx}px)`;
  }

  function refitMapForFullscreen(paddingPx = 44) {
    if (!map || !activeMapLib) return;
    const trip = getActiveTrip();
    const day = getActiveDay();
    if (!day || !day.stops?.length) return;
    const mode = getDayTravelMode(trip, day);
    const pts = [];
    if (activeLegIdx >= 0 && activeLegIdx < currentRouteLegs.length) {
      const leg = currentRouteLegs[activeLegIdx];
      if (mode === 'transit' && Array.isArray(leg?.steps)) {
        for (const st of leg.steps) {
          const sp = (Array.isArray(st.roadCoords) && st.roadCoords.length >= 2)
            ? st.roadCoords
            : (st.encodedPolyline ? decodePolyline(st.encodedPolyline) : []);
          pts.push(...sp);
        }
      } else if (Array.isArray(leg?.coords) && leg.coords.length >= 2) {
        pts.push(...leg.coords);
      }
    }
    if (pts.length < 2) {
      for (const s of day.stops) {
        const lat = Number(s.lat);
        const lng = Number(s.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) pts.push([lat, lng]);
      }
    }
    if (!pts.length) return;
    if (pts.length === 1) {
      map.flyTo(pts[0], paddingPx >= 40 ? 16 : 15, { duration: 0.3 });
    } else {
      try {
        map.fitBounds(activeMapLib.latLngBounds(pts), { padding: [paddingPx, paddingPx], maxZoom: 16, animate: !prefersReducedMotion() });
      } catch {}
    }
  }

  let mapFullscreenZoomDelta = 0;

  function setMapFullscreen(nextExpanded, immediate = false) {
    const target = Boolean(nextExpanded);
    if (target === mapExpanded) return;
    mapExpanded = target;
    const card = document.getElementById('tripsMapCard');
    const slot = document.getElementById('tripsMapStickySlot');
    const btn = document.getElementById('tripsExpandMapBtn');
    if (btn) {
      btn.innerHTML = mapExpanded ? COLLAPSE_ICON_SVG : EXPAND_ICON_SVG;
      const label = mapExpanded ? '收合全螢幕地圖' : '全螢幕展開地圖';
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
    if (!card || !slot) return;
    if (mapFullscreenAnim) {
      try { mapFullscreenAnim.cancel(); } catch {}
      mapFullscreenAnim = null;
    }

    // 展開／收合前先鎖定使用者目前看到的中心座標與範圍，維持等比例放大／還原、絕不跳去世界地圖
    const snapCenter = map ? map.getCenter() : null;
    const snapZoom = map ? map.getZoom() : null;
    const snapBounds = map ? map.getBounds() : null;

    const applyProportionalExpandedView = () => {
      if (!map || !snapCenter || !Number.isFinite(snapZoom)) return;
      map.invalidateSize({ animate: false, pan: false });
      const fitZoom = snapBounds ? map.getBoundsZoom(snapBounds, false) : snapZoom;
      const targetZoom = Number.isFinite(fitZoom)
        ? Math.min(18, Math.max(snapZoom, fitZoom))
        : snapZoom;
      mapFullscreenZoomDelta = Math.max(0, targetZoom - snapZoom);
      map.setView(snapCenter, targetZoom, { animate: false });
    };

    const applyProportionalCollapsedView = () => {
      if (!map || !snapCenter || !Number.isFinite(snapZoom)) return;
      map.invalidateSize({ animate: false, pan: false });
      const targetZoom = Math.max(2, snapZoom - mapFullscreenZoomDelta);
      mapFullscreenZoomDelta = 0;
      map.setView(snapCenter, targetZoom, { animate: false });
    };

    if (mapExpanded) {
      cancelMapPinAnim();
      const fromRect = card.getBoundingClientRect();
      resetScheduleScrollEffects(document.getElementById('tripsPanelSchedule'));
      resetScheduleScrollEffects(document.getElementById('tripsPanelEvents'));
      slot.style.minHeight = `${Math.round(fromRect.height) || 275}px`;
      pinnedMapPortal.classList.remove('is-active');
      pinnedMapPortal.classList.add('is-instant', 'is-fullscreen');
      pinnedMapPortal.style.removeProperty('--pin-top');
      pinnedMapPortal.hidden = false;
      card.style.width = '';
      card.style.marginLeft = '';
      card.classList.add('expanded', 'is-fullscreen');
      pinnedMapPortal.appendChild(card);
      document.body.classList.add('trips-map-fullscreen-open');
      applyProportionalExpandedView();

      if (!prefersReducedMotion() && typeof card.animate === 'function' && fromRect.width > 0 && fromRect.height > 0) {
        const startClip = buildInsetClip(fromRect, 22);
        const anim = card.animate(
          [
            { clipPath: startClip, opacity: 0.96 },
            { clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: 1 }
          ],
          { duration: 340, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
        );
        mapFullscreenAnim = anim;
        anim.finished.then(() => {
          if (mapFullscreenAnim === anim) mapFullscreenAnim = null;
          if (mapExpanded) applyProportionalExpandedView();
        }).catch(() => {});
      } else {
        requestAnimationFrame(() => {
          if (mapExpanded) applyProportionalExpandedView();
        });
      }
    } else {
      const finishCollapse = () => {
        document.body.classList.remove('trips-map-fullscreen-open');
        card.classList.remove('expanded', 'is-fullscreen');
        pinnedMapPortal.classList.remove('is-fullscreen');
        slot.appendChild(card);
        slot.style.minHeight = '';
        pinnedMapPortal.hidden = true;
        lastAppliedPinTop = null;
        lastPinWidth = null;
        lastPinLeft = null;
        requestAnimationFrame(() => {
          syncPinnedMapPosition();
          applyProportionalCollapsedView();
          notifyLayoutHeight();
        });
      };

      const slotRect = slot.getBoundingClientRect();
      const pinTop = getPinnedMapTopOffset();
      const targetRect = slotRect.top < pinTop
        ? { left: slotRect.left, right: slotRect.right, top: pinTop, bottom: pinTop + (slotRect.height || 275) }
        : slotRect;

      if (!immediate && !prefersReducedMotion() && typeof card.animate === 'function' && targetRect.width > 0) {
        const endClip = buildInsetClip(targetRect, 22);
        const anim = card.animate(
          [
            { clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: 1 },
            { clipPath: endClip, opacity: 0.95 }
          ],
          { duration: 280, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
        );
        mapFullscreenAnim = anim;
        anim.finished.then(() => {
          if (mapFullscreenAnim === anim) mapFullscreenAnim = null;
          try { anim.cancel(); } catch {}
          if (!mapExpanded) finishCollapse();
        }).catch(() => {});
      } else {
        finishCollapse();
      }
    }
  }

  document.getElementById('tripsPickMapBtn')?.addEventListener('click', () => setPickMode());
  document.getElementById('tripsExpandMapBtn')?.addEventListener('click', () => setMapFullscreen(!mapExpanded));
  document.getElementById('tripsFitAllBtn')?.addEventListener('click', fitAllStopsOnMap);
  document.getElementById('tripsLocateBtn')?.addEventListener('click', locateUserOnMap);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mapExpanded) setMapFullscreen(false);
  });

  function syncNavPrefUi() {
    const isApple = isAppleDevice();
    const pref = getNavAppPref();
    const routeBtn = document.getElementById('tripsGmapRouteBtn');
    if (routeBtn) {
      routeBtn.textContent = !isApple
        ? 'Google 導航'
        : pref === 'apple'
          ? '路線導航'
          : pref === 'google'
            ? 'Google 導航'
            : '路線導航';
    }
    document.querySelectorAll('#tripsNavPrefSeg [data-nav-pref]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.navPref === pref);
    });
  }

  function openNavSheet(opts = {}) {
    const titleEl = document.getElementById('tripsNavSheetTitle');
    const launchEl = document.getElementById('tripsNavLaunchSection');
    const hintEl = document.getElementById('tripsNavLaunchHint');
    const gLink = document.getElementById('tripsNavGoogleLink');
    const gLabel = document.getElementById('tripsNavGoogleLabel');
    const gSub = document.getElementById('tripsNavGoogleSub');
    const aLink = document.getElementById('tripsNavAppleLink');
    const aLabel = document.getElementById('tripsNavAppleLabel');
    const aSub = document.getElementById('tripsNavAppleSub');

    if (opts.kind === 'single' && opts.stop) {
      if (titleEl) titleEl.textContent = `導航至「${opts.stop.name || '景點'}」`;
      if (launchEl) launchEl.hidden = false;
      if (hintEl) hintEl.textContent = '請選擇要開啟的外部導航 App（內建地圖與路線計算維持不變）。';
      if (gLink) gLink.href = buildSingleStopNavUrl(opts.stop, opts.mode, 'google');
      if (gLabel) gLabel.textContent = 'Google 地圖';
      if (gSub) gSub.textContent = '開啟 Google 地圖單點導航';
      if (aLink) aLink.href = buildSingleStopNavUrl(opts.stop, opts.mode, 'apple');
      if (aLabel) aLabel.textContent = 'Apple 地圖';
      if (aSub) aSub.textContent = '開啟 Apple 內建地圖單點導航';
    } else if (opts.kind === 'multi' && Array.isArray(opts.stops) && opts.stops.length >= 2) {
      const count = opts.stops.length;
      const isMultiWaypoints = count > 2;
      if (titleEl) titleEl.textContent = `本日路線導航（共 ${count} 站）`;
      if (launchEl) launchEl.hidden = false;
      if (hintEl) {
        hintEl.textContent = isMultiWaypoints
          ? 'Apple 地圖網址僅支援起點到終點；若需包含所有中途景點，請選擇 Google 地圖完整多點路線。'
          : '請選擇要開啟的外部導航 App（起點 → 終點）。';
      }
      if (gLink) gLink.href = buildMultiStopNavUrl(opts.stops, opts.mode, 'google');
      if (gLabel) gLabel.textContent = isMultiWaypoints ? 'Google 地圖（完整多點）' : 'Google 地圖';
      if (gSub) gSub.textContent = isMultiWaypoints ? `包含全部 ${count} 個景點順序與中途站` : '開啟起點 → 終點導航';
      if (aLink) aLink.href = buildMultiStopNavUrl(opts.stops, opts.mode, 'apple');
      if (aLabel) aLabel.textContent = isMultiWaypoints ? 'Apple 地圖（起點 → 終點）' : 'Apple 地圖';
      if (aSub) aSub.textContent = isMultiWaypoints ? `從「${opts.stops[0].name}」直達「${opts.stops.at(-1).name}」` : '開啟起點 → 終點導航';
    } else {
      if (titleEl) titleEl.textContent = '導航地圖偏好設定';
      if (launchEl) launchEl.hidden = true;
    }

    syncNavPrefUi();
    openSheet('tripsNavSheet');
  }

  document.querySelectorAll('#tripsNavPrefSeg [data-nav-pref]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.navPref;
      setNavAppPref(next);
      syncNavPrefUi();
      renderTimeline();
      const label = next === 'apple' ? 'Apple 地圖' : next === 'google' ? 'Google 地圖' : '每次詢問';
      app.toast(`已切換導航偏好：${label}`);
    });
  });

  ['tripsNavGoogleLink', 'tripsNavAppleLink'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => {
      closeSheet('tripsNavSheet');
    });
  });

  document.getElementById('tripsGmapRouteBtn')?.addEventListener('click', () => {
    const stops = (getActiveDay()?.stops || []).filter(hasStopCoords);
    if (stops.length < 2) { app.toast('至少需要 2 個已定位景點才能開啟多點導航'); return; }
    const mode = getDayTravelMode(getActiveTrip(), getActiveDay());
    if (!isAppleDevice()) {
      window.open(buildMultiStopNavUrl(stops, mode, 'google'), '_blank', 'noopener,noreferrer');
      return;
    }
    const pref = getNavAppPref();
    if (pref === 'google') {
      window.open(buildMultiStopNavUrl(stops, mode, 'google'), '_blank', 'noopener,noreferrer');
      return;
    }
    if (pref === 'apple' && stops.length === 2) {
      window.open(buildMultiStopNavUrl(stops, mode, 'apple'), '_blank', 'noopener,noreferrer');
      return;
    }
    openNavSheet({ kind: 'multi', stops, mode });
  });

  syncNavPrefUi();

  function isDayOrMapInJapan(day = getActiveDay()) {
    const stops = (day?.stops || []).filter(hasStopCoords);
    if (stops.length) {
      return stops.some((s) => isInJapanBounds(Number(s.lat), Number(s.lng)));
    }
    if (activeTileRegion === 'jp') return true;
    if (map) {
      const c = map.getCenter();
      return isInJapanBounds(c.lat, c.lng);
    }
    return false;
  }

  document.querySelectorAll('#tripsModeSeg [data-trip-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const trip = getActiveTrip();
      const day = getActiveDay();
      if (!trip || !day || isTripEnded(trip)) return;
      if (allDaysOverview) {
        allDaysOverview = false;
        overviewReqSeq++;
        updateAllDaysOverviewUi();
      }
      const nextMode = btn.dataset.tripMode;
      day.travelMode = nextMode;
      trip.data.travelMode = nextMode;
      markTripDirtyAndScheduleSync(trip);
      renderDetailHeader();
      if (nextMode === 'transit' && isDayOrMapInJapan(day)) {
        app.toast('日本地區無法使用內建大眾運輸，請點「Google 導航」查即時班次');
      }
      computeRouteAndRender(false);
    });
  });

  document.getElementById('tripsStartTimeInput')?.addEventListener('change', (e) => {
    const trip = getActiveTrip();
    const day = getActiveDay();
    if (!trip || !day || isTripEnded(trip)) return;
    day.startTime = e.target.value || '09:30';
    markTripDirtyAndScheduleSync(trip);
    if (getDayTravelMode(trip, day) === 'transit' && day.stops.length >= 2) {
      computeRouteAndRender(false);
    } else {
      renderTimeline();
    }
  });

  document.getElementById('tripsSearchSubmitBtn')?.addEventListener('click', runSearchInSheet);
  document.getElementById('tripsSearchInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runSearchInSheet(); }
  });

  document.getElementById('tripsEditPlaceSearchBtn')?.addEventListener('click', runEditPlaceSearch);
  document.getElementById('tripsEditName')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runEditPlaceSearch(); }
  });

  document.getElementById('tripsEditSaveBtn')?.addEventListener('click', () => {
    const trip = getActiveTrip();
    const curDay = getActiveDay();
    if (!trip || !curDay) return;
    const realIdx = editingStopId ? curDay.stops.findIndex((s) => s.id === editingStopId) : editingStopIdx;
    const stop = curDay.stops[realIdx];
    if (!stop) return;
    const name = document.getElementById('tripsEditName').value.trim();
    if (!name) { app.toast('請輸入地點'); return; }
    const stay = parseInt(document.getElementById('tripsEditStay').value, 10);
    const rawArrive = (document.getElementById('tripsEditArriveTime')?.value || '').trim();
    stop.name = name.slice(0, 120);
    let locationChanged = false;
    if (editingPickedPlace) {
      stop.addr = String(editingPickedPlace.addr || '').slice(0, 240);
      stop.lat = +Number(editingPickedPlace.lat).toFixed(6);
      stop.lng = +Number(editingPickedPlace.lng).toFixed(6);
      stop.placeId = String(editingPickedPlace.placeId || '').slice(0, 200);
      locationChanged = true;
      editingPickedPlace = null;
    }
    stop.arriveTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawArrive) ? rawArrive : '';
    stop.stayMin = Number.isFinite(stay) ? Math.min(1440, Math.max(5, stay)) : 60;
    const prevTransitPref = normalizeTransitPref(stop.transitPref);
    const nextTransitPref = normalizeTransitPref(editingTransitPref);
    const transitPrefChanged = prevTransitPref !== nextTransitPref;
    if (nextTransitPref) stop.transitPref = nextTransitPref;
    else delete stop.transitPref;
    stop.note = document.getElementById('tripsEditNote').value.trim().slice(0, 500);
    stop.updatedAt = Date.now();

    const targetDayIdx = parseInt(document.getElementById('tripsEditDaySelect')?.value, 10);
    const movedAcrossDay = Number.isInteger(targetDayIdx) && targetDayIdx >= 0 && targetDayIdx < trip.data.days.length && targetDayIdx !== activeDayIndex;
    if (movedAcrossDay) {
      curDay.stops.splice(realIdx, 1);
      trip.data.days[targetDayIdx].stops.push(stop);
      activeDayIndex = targetDayIdx;
      activeStopId = stop.id;
    }

    const activeDayObj = trip.data.days[activeDayIndex] || curDay;
    const stopIdxInActiveDay = activeDayObj.stops.findIndex((s) => s.id === stop.id);
    let switchedToTransit = false;
    if (transitPrefChanged && nextTransitPref && stopIdxInActiveDay > 0 && getDayTravelMode(trip, activeDayObj) !== 'transit') {
      activeDayObj.travelMode = 'transit';
      switchedToTransit = true;
    }

    pendingStopMotion = { [stop.id]: 'is-stop-pop' };
    markTripDirtyAndScheduleSync(trip);
    closeSheet('tripsEditStopSheet');
    renderDetailHeader();
    if (movedAcrossDay) {
      computeRouteAndRender(true);
      app.toast(switchedToTransit
        ? `已移至 ${trip.data.days[targetDayIdx].label} 並切換為 ${TRANSIT_PREF_LABELS[nextTransitPref]} 優先`
        : `已將「${stop.name}」移至 ${trip.data.days[targetDayIdx].label}`);
    } else if (locationChanged) {
      computeRouteAndRender(true);
      app.toast(switchedToTransit
        ? `已更新地點並切換為 ${TRANSIT_PREF_LABELS[nextTransitPref]} 優先`
        : `已更新地點為「${stop.name}」`);
    } else if (transitPrefChanged) {
      if (getDayTravelMode(trip, activeDayObj) === 'transit' && activeDayObj.stops.length >= 2) {
        computeRouteAndRender(false);
      } else {
        renderTimeline();
      }
      renderMarkers(false);
      if (switchedToTransit) {
        app.toast(`已切換為大眾運輸，並將前往「${stop.name}」設為 ${TRANSIT_PREF_LABELS[nextTransitPref]} 優先`);
      } else {
        app.toast(nextTransitPref ? `已將前往「${stop.name}」設為 ${TRANSIT_PREF_LABELS[nextTransitPref]} 優先` : `已恢復「${stop.name}」為預設大眾運輸`);
      }
    } else {
      if (getDayTravelMode(trip, activeDayObj) === 'transit' && activeDayObj.stops.length >= 2) {
        computeRouteAndRender(false);
      } else {
        renderTimeline();
      }
      renderMarkers(false);
      app.toast('已更新景點');
    }
  });

  // =========================================================================
  // 監聽分頁切換
  // =========================================================================
  window.addEventListener('app:preload-trips', () => {
    try {
      if (viewMode === 'list') renderListView();
    } catch {}
  }, { once: true });

  window.addEventListener('app:tab-changed', (ev) => {
    const tab = ev.detail?.tab;
    if (tab !== 'trips' && mapExpanded) setMapFullscreen(false, true);
    if (tab === 'trips') {
      if (viewMode === 'detail' && getActiveTrip()) {
        ensureMapReady();
        setTimeout(() => { map?.invalidateSize(); renderMarkers(false); notifyLayoutHeight(); }, 100);
        if (getActiveTrip().cloud) {
          pullTripFromCloud(getActiveTrip(), true);
          connectLiveSocketIfActive();
        }
      } else {
        renderListView();
      }
      refreshCloudTripsMembers({ force: false });
    } else {
      if (typeof window.__tripsStopDragCleanup === 'function') {
        try { window.__tripsStopDragCleanup(); } catch {}
        window.__tripsStopDragCleanup = null;
      }
      if (routeDebounceTimer) { clearTimeout(routeDebounceTimer); routeDebounceTimer = null; }
      setPickMode(false);
      closeLiveSocket();
    }
    scheduleSyncPinnedMap();
  });

  window.addEventListener('online', () => {
    if (!document.hidden && app.page?.() === 'trips' && viewMode === 'detail' && getActiveTrip()?.cloud) {
      if (getActiveTrip().cloud.dirty) pushTripToCloud(getActiveTrip());
      else pullTripFromCloud(getActiveTrip(), true);
      connectLiveSocketIfActive();
    }
  });
  window.addEventListener('offline', () => {
    closeLiveSocket();
  });
  window.addEventListener('pagehide', () => {
    closeLiveSocket();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      closeLiveSocket();
    } else if (app.page?.() === 'trips' && navigator.onLine) {
      if (viewMode === 'detail' && getActiveTrip()?.cloud) {
        liveRetryCount = 0;
        if (getActiveTrip().cloud.dirty) pushTripToCloud(getActiveTrip());
        else pullTripFromCloud(getActiveTrip(), true);
        connectLiveSocketIfActive();
      } else {
        refreshCloudTripsMembers({ force: false });
      }
    }
  });
  document.addEventListener('expiry-inbox-updated', () => {
    if (viewMode === 'list') renderListView();
    else renderDetailHeader();
  });
  document.addEventListener('expiry-shared-members-updated', () => {
    if (viewMode === 'list') renderListView();
    else renderDetailHeader();
  });
  if (isGoogleSignedIn() && navigator.onLine) {
    setTimeout(() => refreshCloudTripsMembers({ force: false }), 650);
  }

  // 下滑時將地圖移至 body 層級 portal 固定在畫面上方（避開 .views-slider-viewport 的 contain: paint 截斷 position: fixed）
  const pinnedMapPortal = document.createElement('div');
  pinnedMapPortal.id = 'tripsPinnedMapPortal';
  pinnedMapPortal.className = 'trips-page-root trips-pinned-map-portal';
  pinnedMapPortal.hidden = true;
  document.body.appendChild(pinnedMapPortal);

  let mapPinRaf = 0;
  let mapPinAnim = null;
  let lastAppliedPinTop = null;
  let lastPinWidth = null;
  let lastPinLeft = null;
  let lastMapScrollY = window.scrollY || 0;
  let lastMapScrollTs = performance.now();
  let mapScrollVel = 0;
  let lastPinHapticTs = 0;
  const PRE_DOCK_RANGE = 64;
  const mobileMql = window.matchMedia('(max-width: 600px)');
  let cachedAppContainer = null;
  let cachedIosHeader = null;
  function getPinnedMapTopOffset() {
    if (!cachedAppContainer || !cachedAppContainer.isConnected) {
      cachedAppContainer = document.querySelector('.ios-app-container');
    }
    if (!cachedIosHeader || !cachedIosHeader.isConnected) {
      cachedIosHeader = document.querySelector('.ios-header');
    }
    const appContainer = cachedAppContainer;
    const safeTop = appContainer ? (parseFloat(getComputedStyle(appContainer).paddingTop) || 12) : 12;
    const minTop = Math.round(Math.max(8, safeTop));
    const header = cachedIosHeader;
    if (header) {
      const isMobile = mobileMql.matches;
      const isHiddenByNav = header.classList.contains('header-hidden')
        || header.dataset.navigationState === 'hidden';
      if (isHiddenByNav) return minTop;

      const headerStyle = getComputedStyle(header);
      const isPinnedHeader = headerStyle.position === 'fixed' || headerStyle.position === 'sticky';
      const headerHeight = header.offsetHeight;
      if (headerHeight > 0) {
        if (isMobile && isPinnedHeader) {
          // 行動版頂部列固定滑動，使用最終停駐座標避免讀取到動畫中段值
          const headerTop = parseFloat(headerStyle.top);
          const restingTop = Number.isFinite(headerTop) ? headerTop : safeTop;
          return Math.round(restingTop + headerHeight + 8);
        }
        // 非固定頂部列（例如較寬螢幕／桌機版）會隨頁面捲出畫面，實際捲出後地圖直接貼齊頂部
        const r = header.getBoundingClientRect();
        if (r.width > 0 && r.bottom > minTop + 2 && r.bottom <= 180) {
          return Math.round(r.bottom + 8);
        }
      }
    }
    return minTop;
  }
  function cancelMapPinAnim() {
    if (mapPinAnim) {
      try { mapPinAnim.cancel(); } catch {}
      mapPinAnim = null;
    }
  }
  function resetScheduleScrollEffects(panel) {
    if (!panel) return;
    panel.style.clipPath = '';
    panel.querySelectorAll('[data-dock-tuck]').forEach((el) => {
      el.removeAttribute('data-dock-tuck');
      el.style.removeProperty('--dock-scale');
      el.style.removeProperty('--dock-y');
      el.style.removeProperty('--dock-opacity');
    });
  }
  function updateScheduleScrollEffects(panel, card) {
    if (!panel || !card || card.parentElement !== pinnedMapPortal) {
      resetScheduleScrollEffects(panel);
      return;
    }
    const reduced = prefersReducedMotion();
    const mapBottom = card.getBoundingClientRect().bottom;
    const panelRect = panel.getBoundingClientRect();
    // 僅裁切滑入吸頂地圖下緣內部的行程／活動面板，既不遮住節日背景特效，也不會讓後方卡片從地圖上方露出來
    const clipTop = Math.max(0, Math.round(mapBottom - panelRect.top - 10));
    panel.style.clipPath = clipTop > 0 ? `inset(${clipTop}px -24px -24px -24px)` : '';
    const enterZone = 0; // 卡片頂部實際滑入地圖下緣後才開始收合淡出，停在地圖下方時維持原色
    const exitRange = 56; // 往上滑動 56px 完成收合淡出
    const items = panel.querySelectorAll('.trips-route-bar, .trips-stop-card, .trips-leg-row, .trips-add-next-btn, .trips-events-toolbar, .trips-events-hint-bar, .trips-events-group-head');
    // 先批次讀取所有幾何位置，再批次寫入樣式，避免 120Hz 捲動時反覆觸發同步排版
    const rects = [];
    for (const el of items) {
      rects.push({ el, r: el.getBoundingClientRect(), tucked: el.hasAttribute('data-dock-tuck') });
    }
    for (const { el, r, tucked } of rects) {
      if (r.top < mapBottom + enterZone && r.bottom > mapBottom - 60) {
        const raw = (mapBottom + enterZone - r.top) / exitRange;
        const p = Math.max(0, Math.min(1, raw));
        // ease-out 曲線讓進入地圖下緣時更柔順
        const eased = 1 - Math.pow(1 - p, 2);
        if (!tucked) el.setAttribute('data-dock-tuck', '1');
        el.style.setProperty('--dock-opacity', (1 - eased * 0.78).toFixed(3));
        if (reduced) {
          el.style.setProperty('--dock-scale', '1');
          el.style.setProperty('--dock-y', '0px');
        } else {
          el.style.setProperty('--dock-scale', (1 - eased * 0.048).toFixed(4));
          el.style.setProperty('--dock-y', `${(-eased * 6).toFixed(2)}px`);
        }
      } else if (tucked) {
        el.removeAttribute('data-dock-tuck');
        el.style.removeProperty('--dock-scale');
        el.style.removeProperty('--dock-y');
        el.style.removeProperty('--dock-opacity');
      }
    }
  }
  function unpinMapCard(slot, card) {
    const wasPinned = card && slot && card.parentElement !== slot;
    cancelStopAutoSnap();
    resetScheduleScrollEffects(document.getElementById('tripsPanelSchedule'));
    resetScheduleScrollEffects(document.getElementById('tripsPanelEvents'));
    if (wasPinned) {
      cancelMapPinAnim();
      const prevRect = card.getBoundingClientRect();
      pinnedMapPortal.classList.remove('is-active');
      pinnedMapPortal.classList.add('is-instant');
      slot.appendChild(card);
      card.style.width = '';
      card.style.marginLeft = '';
      pinnedMapPortal.hidden = true;
      pinnedMapPortal.style.removeProperty('--pin-top');
      card.style.removeProperty('--map-dock-progress');
      lastAppliedPinTop = null;
      lastPinWidth = null;
      lastPinLeft = null;
      if (slot) slot.style.minHeight = '';
      // 若滑回原位時有微小位差，用柔和位移動畫順滑歸位（卡片尺寸不變，不在此幀同步 invalidateSize 以免掉幀）
      if (!prefersReducedMotion()) {
        const nextRect = card.getBoundingClientRect();
        const dy = prevRect.top - nextRect.top;
        if (Math.abs(dy) > 1 && Math.abs(dy) <= 48) {
          mapPinAnim = card.animate([
            { transform: `translate3d(0, ${dy}px, 0)` },
            { transform: 'translate3d(0, 0, 0)' }
          ], { duration: 460, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });
        }
      }
      return;
    }
    pinnedMapPortal.classList.remove('is-active');
    pinnedMapPortal.hidden = true;
    pinnedMapPortal.style.removeProperty('--pin-top');
    lastAppliedPinTop = null;
    lastPinWidth = null;
    lastPinLeft = null;
    if (slot) slot.style.minHeight = '';
  }
  function syncPinnedMapPosition() {
    mapPinRaf = 0;
    if (mapExpanded || mapFullscreenAnim) return;
    const slot = document.getElementById('tripsMapStickySlot');
    const card = document.getElementById('tripsMapCard');
    const sharedArea = document.getElementById('tripsSharedMapArea');
    const detail = document.getElementById('tripsDetailView');
    if (!slot || !card) return;
    const isVisible = app.page?.() === 'trips'
      && viewMode === 'detail'
      && detail && detail.style.display !== 'none'
      && sharedArea && !sharedArea.hidden
      && (detailSubTab === 'schedule' || detailSubTab === 'events');
    if (!isVisible) {
      unpinMapCard(slot, card);
      return;
    }
    const slotRect = slot.getBoundingClientRect();
    const maxViewportW = Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0);
    // 追蹤真實捲動速度（px/ms），相容三星 120Hz 高更新率與 iOS 慣性回彈捲動
    const nowTs = performance.now();
    const curScrollY = window.scrollY || 0;
    const dt = Math.max(4, Math.min(120, nowTs - lastMapScrollTs));
    const instVel = (curScrollY - lastMapScrollY) / dt;
    mapScrollVel = (nowTs - lastMapScrollTs) > 90 ? instVel : (mapScrollVel * 0.45 + instVel * 0.55);
    lastMapScrollY = curScrollY;
    lastMapScrollTs = nowTs;

    // 僅在真的大幅水平滑向其他分頁（超過螢幕寬度 20%）時才解除置頂，避免上下捲動時的輕微斜向手勢或縮放誤差導致地圖取消置頂
    const slotCenterX = slotRect.left + slotRect.width / 2;
    const viewportCenterX = maxViewportW / 2;
    const isHorizontallyCentered = slotRect.width > 0 && Math.abs(slotCenterX - viewportCenterX) <= Math.max(48, maxViewportW * 0.2);
    const pinTop = getPinnedMapTopOffset();
    const distToPin = slotRect.top - pinTop;

    const activePanel = detailSubTab === 'events'
      ? document.getElementById('tripsPanelEvents')
      : document.getElementById('tripsPanelSchedule');
    const isAlreadyPinned = card.parentElement === pinnedMapPortal;
    const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const hasNoStopsOnSchedule = detailSubTab === 'schedule' && !(getActiveDay()?.stops?.length);
    const hasNoEventsOnEvents = detailSubTab === 'events' && !nearbyEventsState.events.length;
    const pinThreshold = isAlreadyPinned ? 6 : 0;

    // 沒有景點／活動或可捲動空間不足時維持地圖在正常排版流中，避免吸頂／解除吸頂反覆切換造成畫面抖動
    if (hasNoStopsOnSchedule || hasNoEventsOnEvents || (!isAlreadyPinned && maxScrollY < 60)) {
      unpinMapCard(slot, card);
      card.style.setProperty('--map-dock-progress', '0');
      resetScheduleScrollEffects(activePanel);
      return;
    }

    // iOS 頂部橡皮筋回彈（scrollY <= 0）時絕不誤觸吸頂
    if (isHorizontallyCentered && curScrollY > 0 && distToPin < pinThreshold) {
      const exactWidth = +Math.min(slotRect.width, maxViewportW).toFixed(2);
      const exactLeft = +Math.max(0, slotRect.left).toFixed(2);
      if (card.parentElement !== pinnedMapPortal) {
        cancelMapPinAnim();
        const cardRect = card.getBoundingClientRect();
        // 同一幀保留吸頂前預壓縮姿態，再以分段阻尼彈簧承接動能並產生欠阻尼回彈
        const rawDelta = cardRect.top - pinTop; // 負值表示已越過吸頂線的距離
        const prevProgress = Math.max(0, Math.min(1, parseFloat(card.style.getPropertyValue('--map-dock-progress')) || 0));
        const effectiveSpeed = Math.max(mapScrollVel, Math.max(0, -rawDelta) / 14);
        const impulse = Math.max(0, Math.min(1, (effectiveSpeed - 0.12) / 1.25));
        const energy = Math.max(0.18, impulse); // 慢滑仍保有柔和承接彈性，急甩放大壓縮與過衝

        slot.style.minHeight = `${cardRect.height}px`;
        card.style.width = `${exactWidth}px`;
        card.style.marginLeft = `${exactLeft}px`;
        card.style.setProperty('--map-dock-progress', '1');
        lastPinWidth = exactWidth;
        lastPinLeft = exactLeft;
        pinnedMapPortal.classList.add('is-instant');
        pinnedMapPortal.style.setProperty('--pin-top', `${pinTop}px`);
        pinnedMapPortal.hidden = false;
        pinnedMapPortal.appendChild(card);
        lastAppliedPinTop = pinTop;

        if (!prefersReducedMotion() && typeof card.animate === 'function') {
          card.style.transformOrigin = 'center top';
          // 銜接吸頂前預壓縮的起始縮放，避免搬移瞬間從 1.0 硬切
          const startScaleX = +(1 + 0.008 * prevProgress).toFixed(4);
          const startScaleY = +(1 - 0.018 * prevProgress).toFixed(4);
          const startY = +Math.max(-14, Math.min(-2 * prevProgress, rawDelta * 0.35)).toFixed(2);
          // 體積守恆 Squash & Stretch：壓縮量與水平微撐開明確可感
          const cushionY = +(4 + 14 * energy).toFixed(2);       // 慢滑 ~6.5px，急甩 ~18px
          const squashY = +(1 - (0.024 + 0.046 * energy)).toFixed(4); // 慢滑 ~0.968，急甩 ~0.930
          const squashX = +(1 + (0.009 + 0.019 * energy)).toFixed(4); // 慢滑 ~1.012，急甩 ~1.028
          // 欠阻尼過衝回彈（向上微彈並略微拉長）
          const reboundY = +(-(1.8 + 4.2 * energy)).toFixed(2);       // 慢滑 ~-2.6px，急甩 ~-6px
          const reboundScaleY = +(1 + (0.006 + 0.016 * energy)).toFixed(4);
          const reboundScaleX = +(1 - (0.002 + 0.007 * energy)).toFixed(4);
          // 二次微收斂
          const settleY = +(0.6 + 1.8 * energy).toFixed(2);
          const settleScaleY = +(1 - (0.003 + 0.007 * energy)).toFixed(4);
          const settleScaleX = +(1 + (0.001 + 0.003 * energy)).toFixed(4);
          // 全局用 linear、每段獨立給 easing，避免強 ease-out 把壓扁峰值壓縮進前 2 幀
          const keyframes = [
            {
              transform: `translate3d(0, ${startY}px, 0) scale(${startScaleX}, ${startScaleY})`,
              offset: 0,
              easing: 'cubic-bezier(0.2, 0.85, 0.35, 1)'
            },
            {
              transform: `translate3d(0, ${cushionY}px, 0) scale(${squashX}, ${squashY})`,
              offset: 0.26,
              easing: 'cubic-bezier(0.32, 0, 0.28, 1)'
            },
            {
              transform: `translate3d(0, ${reboundY}px, 0) scale(${reboundScaleX}, ${reboundScaleY})`,
              offset: 0.56,
              easing: 'cubic-bezier(0.36, 0, 0.32, 1)'
            },
            {
              transform: `translate3d(0, ${settleY}px, 0) scale(${settleScaleX}, ${settleScaleY})`,
              offset: 0.8,
              easing: 'cubic-bezier(0.28, 0.65, 0.35, 1)'
            },
            {
              transform: 'translate3d(0, 0, 0) scale(1, 1)',
              offset: 1
            }
          ];
          mapPinAnim = card.animate(keyframes, {
            duration: 460 + Math.round(160 * energy),
            easing: 'linear'
          });
          const curAnim = mapPinAnim;
          curAnim.finished.finally(() => {
            if (mapPinAnim === curAnim) mapPinAnim = null;
            card.style.transformOrigin = '';
          }).catch(() => {
            if (mapPinAnim === curAnim) mapPinAnim = null;
            card.style.transformOrigin = '';
          });
        }
        // Android（三星 S25 FE 等）快甩吸頂時給予短促觸覺回饋；iOS Safari 不支援 vibrate 會安全略過
        if (impulse >= 0.35 && (nowTs - lastPinHapticTs) > 380 && typeof navigator.vibrate === 'function') {
          lastPinHapticTs = nowTs;
          try { navigator.vibrate(10); } catch {}
        }
        // 下一幀僅淡入頂部遮罩並恢復 pin-top 位移過渡（不觸發同步排版）
        requestAnimationFrame(() => {
          if (card.parentElement !== pinnedMapPortal) return;
          pinnedMapPortal.classList.remove('is-instant');
          pinnedMapPortal.classList.add('is-active');
        });
      } else {
        if (lastPinWidth !== exactWidth) {
          card.style.width = `${exactWidth}px`;
          lastPinWidth = exactWidth;
        }
        if (lastPinLeft !== exactLeft) {
          card.style.marginLeft = `${exactLeft}px`;
          lastPinLeft = exactLeft;
        }
        if (lastAppliedPinTop !== pinTop) {
          pinnedMapPortal.style.setProperty('--pin-top', `${pinTop}px`);
          lastAppliedPinTop = pinTop;
        }
      }
      updateScheduleScrollEffects(activePanel, card);
    } else {
      unpinMapCard(slot, card);
      // 吸頂前 56px 預吸震區：隨捲動進度連續加深陰影，消除 0→1 突兀感
      if (isHorizontallyCentered && distToPin >= 0 && distToPin <= PRE_DOCK_RANGE) {
        const t = 1 - distToPin / PRE_DOCK_RANGE;
        const smooth = t * t * (3 - 2 * t);
        card.style.setProperty('--map-dock-progress', smooth.toFixed(3));
      } else {
        card.style.removeProperty('--map-dock-progress');
      }
    }
  }
  const STOP_SNAP_GAP = 10;
  const STOP_SNAP_PROXIMITY = 72;
  const STOP_SNAP_SETTLE_MS = 200;
  let stopSnapTimer = null;
  let autoSnapClearTimer = null;
  let isAutoSnapping = false;
  let suppressAutoSnapUntil = 0;
  let isPointerDown = false;
  let pendingSnapOnPointerUp = false;
  let lastSnapScrollY = window.scrollY || 0;
  let lastSnapScrollDir = 0; // 1: 卡片往上滑（往下捲動）, -1: 卡片往下滑（往回捲動）

  function cancelStopAutoSnap() {
    if (stopSnapTimer) { clearTimeout(stopSnapTimer); stopSnapTimer = null; }
    if (autoSnapClearTimer) { clearTimeout(autoSnapClearTimer); autoSnapClearTimer = null; }
    isAutoSnapping = false;
  }

  function runNativeSnapScrollTo(targetY) {
    cancelStopAutoSnap();
    const startY = window.scrollY || 0;
    const diff = targetY - startY;
    if (Math.abs(diff) < 3) return;
    isAutoSnapping = true;
    suppressAutoSnapUntil = performance.now() + 600;
    window.scrollTo({
      top: targetY,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth'
    });
    autoSnapClearTimer = setTimeout(() => {
      autoSnapClearTimer = null;
      isAutoSnapping = false;
    }, prefersReducedMotion() ? 60 : 520);
  }

  function computeStopSnapScrollY(target, card, slot) {
    const appContainer = document.querySelector('.ios-app-container');
    const safeTop = appContainer ? (parseFloat(getComputedStyle(appContainer).paddingTop) || 12) : 12;
    const isMobile = window.matchMedia('(max-width: 600px)').matches;
    const header = document.querySelector('.ios-header');
    const headerVisibleTop = (() => {
      if (!header) return Math.round(Math.max(8, safeTop));
      const ht = parseFloat(getComputedStyle(header).top);
      const hh = header.offsetHeight;
      return (hh > 0 && Number.isFinite(ht)) ? Math.round(ht + hh + 8) : Math.round(Math.max(8, safeTop));
    })();

    // 扣除目前收合景深動畫的暫時位移，取得真實排版位置
    const prevDockY = parseFloat(target.style.getPropertyValue('--dock-y')) || 0;
    const targetTop = target.getBoundingClientRect().top - prevDockY;
    const mapHeight = card.offsetHeight || 270;
    const currentPinTop = card.parentElement === pinnedMapPortal
      ? card.getBoundingClientRect().top
      : getPinnedMapTopOffset();
    const approxDestBottom = currentPinTop + mapHeight + STOP_SNAP_GAP;
    const approxDelta = targetTop - approxDestBottom;

    let predictedPinTop = currentPinTop;
    if (isMobile) {
      const destScrollY = Math.max(0, window.scrollY + approxDelta);
      if (destScrollY <= 8) predictedPinTop = headerVisibleTop;
      else if (approxDelta > 12 && destScrollY > 32) predictedPinTop = Math.round(Math.max(8, safeTop));
      else if (approxDelta < -12) predictedPinTop = headerVisibleTop;
    }

    const slotTopAfter = (slot ? slot.getBoundingClientRect().top : 0) - approxDelta;
    const destBottom = (slotTopAfter < predictedPinTop ? predictedPinTop : currentPinTop) + mapHeight + STOP_SNAP_GAP;
    const finalScrollY = Math.max(0, Math.round(window.scrollY + (targetTop - destBottom)));
    return { finalScrollY, slotTopAfter, predictedPinTop };
  }

  function autoSnapStopCardBelowMap() {
    stopSnapTimer = null;
    if (isAutoSnapping || mapExpanded || mapFullscreenAnim) return;
    if (performance.now() < suppressAutoSnapUntil) return;
    // 只在卡片往上滑時順勢吸附，往回滑時交給原生捲動不干擾
    if (lastSnapScrollDir <= 0) return;
    if (isPointerDown) {
      pendingSnapOnPointerUp = true;
      return;
    }
    const panel = detailSubTab === 'events'
      ? document.getElementById('tripsPanelEvents')
      : document.getElementById('tripsPanelSchedule');
    const card = document.getElementById('tripsMapCard');
    const slot = document.getElementById('tripsMapStickySlot');
    const detail = document.getElementById('tripsDetailView');
    if (!panel || !card || !slot || !detail) return;
    const isVisible = app.page?.() === 'trips'
      && viewMode === 'detail'
      && detail.style.display !== 'none'
      && (detailSubTab === 'schedule' || detailSubTab === 'events')
      && !panel.hidden;
    if (!isVisible) return;
    // 僅在地圖已吸頂時啟用磁吸，並避開展開中的 Sheet 與長按拖曳排序
    if (card.parentElement !== pinnedMapPortal) return;
    if (document.querySelector('.trips-sheet-backdrop.open')) return;
    if (panel.querySelector('.trips-stop-card.is-dragging')) return;

    const slotRect = slot.getBoundingClientRect();
    const maxViewportW = Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0);
    const slotCenterX = slotRect.left + slotRect.width / 2;
    const isHorizontallyCentered = slotRect.width > 0
      && Math.abs(slotCenterX - maxViewportW / 2) <= Math.max(48, maxViewportW * 0.2);
    if (!isHorizontallyCentered) return;

    // 接近頂部解除地圖吸頂臨界區時不磁吸
    const pinTop = getPinnedMapTopOffset();
    if (slotRect.top > pinTop - 48) return;

    const curScrollY = window.scrollY || 0;
    const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    // 已滑到頁面最底端時自然停住，不硬拉
    if (maxScrollY <= 0 || curScrollY >= maxScrollY - 4) return;

    const stopEls = [...panel.querySelectorAll('.trips-stop-card')];
    if (!stopEls.length) return;

    const mapBottom = card.getBoundingClientRect().bottom;
    const dockLine = mapBottom + STOP_SNAP_GAP;
    const metrics = stopEls.map((el) => {
      const prevDockY = parseFloat(el.style.getPropertyValue('--dock-y')) || 0;
      const r = el.getBoundingClientRect();
      const top = r.top - prevDockY;
      const bottom = r.bottom - prevDockY;
      return { el, top, bottom, height: Math.max(1, bottom - top) };
    });

    const isMobile = window.matchMedia('(max-width: 600px)').matches;
    const header = document.querySelector('.ios-header');
    const isMobileHeaderHidden = isMobile && !!header && (
      header.classList.contains('header-hidden') || header.dataset.navigationState === 'hidden'
    );

    let targetMetric = null;
    const clippedIdx = metrics.findIndex((m) => m.top < dockLine - 2 && m.bottom > dockLine + 2);
    if (clippedIdx >= 0) {
      const cur = metrics[clippedIdx];
      const next = metrics[clippedIdx + 1] || null;
      const coveredRatio = (dockLine - cur.top) / cur.height;
      const maxAdvanceDist = Math.max(260, window.innerHeight * 0.45);
      if (coveredRatio >= 0.38 && next && (next.top - dockLine) <= maxAdvanceDist) {
        // 卡片已被地圖遮蓋超過 38%：順勢把下一張卡片推上來貼齊
        targetMetric = next;
      } else if (!isMobileHeaderHidden || (dockLine - cur.top) <= 12) {
        // 桌機版或不會觸發行動版頂部列彈出時：溫柔拉回完整顯示這張卡片
        targetMetric = cur;
      }
    } else {
      // 沒有卡片被切到時，離地圖下緣 72px 內的第一張卡片輕柔貼齊
      const firstBelow = metrics.find((m) => m.top >= dockLine - 2);
      if (firstBelow) {
        const dist = firstBelow.top - dockLine;
        if (dist > 3 && dist <= STOP_SNAP_PROXIMITY) {
          targetMetric = firstBelow;
        }
      }
    }
    if (!targetMetric) return;

    const { finalScrollY, slotTopAfter, predictedPinTop } = computeStopSnapScrollY(targetMetric.el, card, slot);
    if (slotTopAfter >= predictedPinTop - 8) return;
    if (finalScrollY > maxScrollY - 2 && finalScrollY > curScrollY) return;
    if (Math.abs(finalScrollY - curScrollY) < 3) return;

    runNativeSnapScrollTo(finalScrollY);
  }

  function scheduleStopAutoSnap(delayMs = STOP_SNAP_SETTLE_MS) {
    if (stopSnapTimer) { clearTimeout(stopSnapTimer); stopSnapTimer = null; }
    stopSnapTimer = setTimeout(autoSnapStopCardBelowMap, delayMs);
  }

  function handleTripWindowScroll() {
    scheduleSyncPinnedMap();
    if (isAutoSnapping) return;
    if (app.page?.() !== 'trips' || viewMode !== 'detail') return;
    const curY = window.scrollY || 0;
    const dy = curY - lastSnapScrollY;
    if (Math.abs(dy) >= 2) {
      lastSnapScrollDir = dy > 0 ? 1 : -1;
      lastSnapScrollY = curY;
    }
    pendingSnapOnPointerUp = false;
    // 連續滑動期間不斷重設停穩延遲，確保滑動過程完全原生流暢不卡頓
    if (stopSnapTimer) { clearTimeout(stopSnapTimer); stopSnapTimer = null; }
    if (lastSnapScrollDir > 0) {
      scheduleStopAutoSnap(STOP_SNAP_SETTLE_MS);
    }
  }

  function handleTripWindowScrollEnd() {
    scheduleSyncPinnedMap();
    if (isAutoSnapping) {
      isAutoSnapping = false;
      if (autoSnapClearTimer) { clearTimeout(autoSnapClearTimer); autoSnapClearTimer = null; }
      return;
    }
    if (app.page?.() !== 'trips' || viewMode !== 'detail') return;
    if (lastSnapScrollDir > 0) {
      scheduleStopAutoSnap(STOP_SNAP_SETTLE_MS);
    }
  }

  function handlePointerDownForSnap() {
    if (app.page?.() !== 'trips' || viewMode !== 'detail') return;
    isPointerDown = true;
    pendingSnapOnPointerUp = false;
    cancelStopAutoSnap();
  }

  function handlePointerUpForSnap() {
    if (!isPointerDown) return;
    isPointerDown = false;
    if (app.page?.() !== 'trips' || viewMode !== 'detail') return;
    if (pendingSnapOnPointerUp && lastSnapScrollDir > 0) {
      pendingSnapOnPointerUp = false;
      scheduleStopAutoSnap(STOP_SNAP_SETTLE_MS);
    }
  }

  function snapStopCardBelowMap(stopId) {
    if (!stopId) return;
    cancelStopAutoSnap();
    suppressAutoSnapUntil = performance.now() + 900;
    requestAnimationFrame(() => {
      const panel = document.getElementById('tripsPanelSchedule');
      const card = document.getElementById('tripsMapCard');
      const slot = document.getElementById('tripsMapStickySlot');
      const target = panel?.querySelector(`.trips-stop-card[data-stop-id="${CSS.escape(stopId)}"]`);
      if (!panel || !card || !target) return;

      const { finalScrollY } = computeStopSnapScrollY(target, card, slot);
      window.scrollTo({
        top: finalScrollY,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth'
      });
    });
  }

  function snapEventCardBelowMap(eventId) {
    if (!eventId) return;
    cancelStopAutoSnap();
    suppressAutoSnapUntil = performance.now() + 900;
    requestAnimationFrame(() => {
      const panel = document.getElementById('tripsPanelEvents');
      const card = document.getElementById('tripsMapCard');
      const slot = document.getElementById('tripsMapStickySlot');
      const target = panel?.querySelector(`.trips-stop-card[data-ev-browse="${CSS.escape(eventId)}"]`);
      if (!panel || !card || !target) return;

      const { finalScrollY } = computeStopSnapScrollY(target, card, slot);
      window.scrollTo({
        top: finalScrollY,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth'
      });
    });
  }

  function scheduleSyncPinnedMap() {
    if (app.page?.() !== 'trips' && pinnedMapPortal.hidden) return;
    if (!mapPinRaf) mapPinRaf = requestAnimationFrame(syncPinnedMapPosition);
  }
  window.addEventListener('scroll', handleTripWindowScroll, { passive: true });
  window.addEventListener('scrollend', handleTripWindowScrollEnd, { passive: true });
  window.addEventListener('touchstart', handlePointerDownForSnap, { passive: true });
  window.addEventListener('touchend', handlePointerUpForSnap, { passive: true });
  window.addEventListener('touchcancel', handlePointerUpForSnap, { passive: true });
  window.addEventListener('pointerdown', handlePointerDownForSnap, { passive: true });
  window.addEventListener('pointerup', handlePointerUpForSnap, { passive: true });
  window.addEventListener('pointercancel', handlePointerUpForSnap, { passive: true });
  window.addEventListener('wheel', cancelStopAutoSnap, { passive: true });
  window.addEventListener('resize', scheduleSyncPinnedMap, { passive: true });
  window.addEventListener('app:navigation-reveal', scheduleSyncPinnedMap, { passive: true });
  window.addEventListener('app:tab-changed', scheduleSyncPinnedMap, { passive: true });
  document.getElementById('viewPanelTrips')?.addEventListener('scroll', scheduleSyncPinnedMap, { passive: true });
  document.getElementById('viewsSliderViewport')?.addEventListener('scroll', scheduleSyncPinnedMap, { passive: true });
  const headerEl = document.querySelector('.ios-header');
  if (headerEl) {
    headerEl.addEventListener('transitionend', scheduleSyncPinnedMap, { passive: true });
    if (typeof MutationObserver === 'function') {
      new MutationObserver(scheduleSyncPinnedMap).observe(headerEl, {
        attributes: true,
        attributeFilter: ['data-navigation-state', 'class']
      });
    }
  }
  document.querySelectorAll('#tripsSubTabs [data-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => setTimeout(scheduleSyncPinnedMap, 0));
  });
  document.getElementById('tripsBackToListBtn')?.addEventListener('click', () => setTimeout(scheduleSyncPinnedMap, 0));

  // 初始顯示 Level 1：我的旅程總覽列表
  renderListView();

  async function restoreTripSpacesFromAccount(entries = [], { fromInvite = false } = {}) {
    if (!Array.isArray(entries) || !entries.length) return 0;
    const epoch = resetEpoch;
    let restored = 0;
    for (const entry of entries) {
      if (epoch !== resetEpoch || !window.ExpiryGoogleAuth?.isSignedIn?.()) return restored;
      if (!entry?.id || !entry?.token) continue;
      const existingTrip = store.trips.find((t) => t.cloud?.id === entry.id);
      if (existingTrip && !fromInvite) continue;
      const cloud = {
        id: entry.id,
        token: entry.token,
        ownerToken: fromInvite ? '' : (entry.ownerToken || ''),
        editorToken: fromInvite
          ? randomHex(32)
          : (entry.editorToken || Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')),
        revision: 0,
        members: []
      };
      try {
        let res = await tripFetch(cloud, 'POST', {
          revision: 0,
          action: 'registerMember',
          ...(fromInvite ? { asMember: true } : {}),
          editorProfile: getEditorProfile()
        });
        if (!res.ok && !fromInvite) res = await tripFetch(cloud, 'GET');
        if (epoch !== resetEpoch || !window.ExpiryGoogleAuth?.isSignedIn?.()) return restored;
        if (!res.ok || !res.data?.snapshot) continue;
        cloud.revision = res.data.revision || 1;
        cloud.members = Array.isArray(res.data.members) ? res.data.members : [];
        if (Array.isArray(res.data.accountSubs)) cloud.accountSubs = res.data.accountSubs;
        if (existingTrip) {
          existingTrip.cloud = cloud;
          existingTrip.data = res.data.snapshot;
          if (existingTrip.data && !existingTrip.data.cover) existingTrip.data.cover = 'preset:mountain';
          ensureTripCollections(existingTrip);
          restored++;
        } else {
          const localId = 'trip-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
          const restoredTrip = {
            localId,
            cloud,
            data: res.data.snapshot,
            deletedStopIds: {},
            deletedChecklistIds: {},
            deletedBookingIds: {},
            deletedDayIds: {}
          };
          if (restoredTrip.data && !restoredTrip.data.cover) restoredTrip.data.cover = 'preset:mountain';
          ensureTripCollections(restoredTrip);
          store.trips.unshift(restoredTrip);
          restored++;
        }
      } catch {}
    }
    if (epoch === resetEpoch && restored > 0) {
      persistStore();
      renderCurrentView(false);
    }
    return restored;
  }

  function reloadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        lastMembersRefreshAt = 0;
    membersRefreshInFlight = null;
    lastSyncedProfileSig = '';
    store = { activeTripId: '', trips: [] };
        renderCurrentView(false);
        return;
      }
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.trips)) {
        for (const t of parsed.trips) {
          if (t?.data && !t.data.cover) t.data.cover = 'preset:mountain';
          if (t) {
            t.deletedDayIds = t.deletedDayIds || {};
            ensureTripCollections(t);
          }
        }
        store = parsed;
        renderCurrentView(false);
      }
    } catch {}
  }

  function resetForLogout() {
    resetEpoch++;
    routeReqSeq++;
    searchReqSeq++;
    editSearchReqSeq++;
    nearbyFetchSeq++;
    tripWeatherRenderSeq++;
    try { tripAbort.abort(); } catch {}
    tripAbort = new AbortController();
    syncBusy = false;
    creatingCloudTripIds.clear();
    if (deferredPushTimer) { clearTimeout(deferredPushTimer); deferredPushTimer = null; }
    for (const timer of syncTimers.values()) clearTimeout(timer);
    syncTimers.clear();
    closeLiveSocket();
    if (routeDebounceTimer) { clearTimeout(routeDebounceTimer); routeDebounceTimer = null; }
    if (confirmDelDayTimer) { clearTimeout(confirmDelDayTimer); confirmDelDayTimer = null; }
    if (eventSnackbarTimer) { clearTimeout(eventSnackbarTimer); eventSnackbarTimer = null; }
    if (stopSnapTimer) { clearTimeout(stopSnapTimer); stopSnapTimer = null; }
    if (autoSnapClearTimer) { clearTimeout(autoSnapClearTimer); autoSnapClearTimer = null; }
    for (const t of sheetCloseTimers.values()) clearTimeout(t);
    sheetCloseTimers.clear();
    if (mapExpanded) { try { setMapFullscreen(false); } catch {} }
    for (const id of [...lockedSheetIds]) {
      try { closeSheet(id); } catch {}
    }
    try { clearConfirmDelete(); } catch {}
    try { hideEventSnackbar(); } catch {}
    try { clearEventPreviewOnMap(); } catch {}
    try { clearUserLocationLayers(); } catch {}
    if (map) {
      for (const m of mapMarkers) { try { map.removeLayer(m); } catch {} }
      for (const l of routeLayers) { try { map.removeLayer(l); } catch {} }
      for (const m of eventMapMarkers) { try { map.removeLayer(m); } catch {} }
    }
    mapMarkers = [];
    routeLayers = [];
    eventMapMarkers = [];
    try { unpinMapCard(); } catch {}
    try { setPickMode(false); } catch {}
    allDaysOverview = false;
    overviewReqSeq++;
    updateAllDaysOverviewUi();
    lastMembersRefreshAt = 0;
    membersRefreshInFlight = null;
    lastSyncedProfileSig = '';
    lastUserLatLng = null;
    currentRouteLegs = [];
    deletingStopIds.clear();
    nearbyEventsCache.clear();
    nearbyEventsState.events = [];
    nearbyEventsState.loading = false;
    nearbyEventsState.error = '';
    nearbyEventsState.selectedCity = '';
    resetOcrImportState();
    closeSheet('tripsOcrImportSheet');
    store = { activeTripId: '', trips: [] };
    viewMode = 'list';
    endedSectionExpanded = false;
    detailSubTab = 'schedule';
    activeDayIndex = 0;
    activeStopId = null;
    activeLegIdx = -1;
    activeStepRef = null;
    syncState = 'local';
    routeCache.clear();
    transitLegCache.clear();
    placeSearchCache.clear();
    busStepRoadCache.clear();
    eventTranslationCache.clear();
    eventShowTranslated.clear();
    eventTranslatingIds.clear();
    for (const key of [STORAGE_KEY, ROUTE_CACHE_KEY, PLACE_CACHE_KEY, NAV_APP_PREF_KEY, EVENT_TR_CACHE_KEY]) {
      try { localStorage.removeItem(key); } catch {}
    }
    const detailEl = document.getElementById('tripsDetailView');
    const listEl = document.getElementById('tripsListView');
    if (detailEl) detailEl.style.display = 'none';
    if (listEl) listEl.style.display = 'flex';
    renderListView();
  }

  return {
    openAddStop: () => {
      if (viewMode === 'list') { openTripFormSheet(''); return; }
      if (isTripEnded(getActiveTrip())) {
        app.toast('已結束的旅程無法編輯，可點右上「複製為新行程」');
        return;
      }
      if (detailSubTab === 'bookings') { openBookingSheet(''); return; }
      if (detailSubTab === 'checklist') { openImportItemsSheet(); return; }
      openSearchSheet('');
    },
    quickSearch: (q) => openSearchSheet(q),
    openOcrImportSheet,
    getTrips: () => store.trips,
    getActiveTrip,
    openTripDetail,
    backToTripsList,
    buildExportTextItinerary,
    localizeTransitLineName,
    decodePolyline,
    syncLocalTripsToCloud,
    syncEditorProfileToCloudTrips,
    refreshCloudTripsMembers,
    restoreTripSpacesFromAccount,
    reloadFromStorage,
    refreshAuthUi: () => {
      updateSyncBadge();
      if (viewMode === 'list') renderListView();
      refreshCloudTripsMembers({ force: true });
    },
    resetForLogout
  };
};
