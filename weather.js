/* 即時天氣、預報、紫外線與空氣品質服務模組（首頁花朵卡片＋旅遊行程卡片共用） */
(function () {
  'use strict';

  const WORKER_ENDPOINT = 'https://expiry-ai.gomeoeo.workers.dev';
  const CACHE_KEY = 'lifespan_weather_cache_v1';
  const LOCATION_KEY = 'lifespan_weather_location_v1';
  const BG_ANIM_OFF_KEY = 'lifespan_bg_animation_off_v1';
  const LEGACY_HOLIDAY_KEY = 'lifespan_holiday_ambient_enabled_v1';
  const CACHE_TTL_MS = 30 * 60 * 1000;

  const CITIES = [
    { id: 'taipei', name: '台北市', lat: 25.0330, lng: 121.5654 },
    { id: 'new_taipei', name: '新北市', lat: 25.0120, lng: 121.4657 },
    { id: 'keelung', name: '基隆市', lat: 25.1276, lng: 121.7392 },
    { id: 'taoyuan', name: '桃園市', lat: 24.9936, lng: 121.3010 },
    { id: 'hsinchu', name: '新竹市', lat: 24.8138, lng: 120.9675 },
    { id: 'miaoli', name: '苗栗縣', lat: 24.5602, lng: 120.8214 },
    { id: 'taichung', name: '台中市', lat: 24.1477, lng: 120.6736 },
    { id: 'changhua', name: '彰化縣', lat: 24.0518, lng: 120.5161 },
    { id: 'nantou', name: '南投縣', lat: 23.9609, lng: 120.9719 },
    { id: 'yunlin', name: '雲林縣', lat: 23.7092, lng: 120.4313 },
    { id: 'chiayi', name: '嘉義市', lat: 23.4801, lng: 120.4491 },
    { id: 'tainan', name: '台南市', lat: 22.9997, lng: 120.2270 },
    { id: 'kaohsiung', name: '高雄市', lat: 22.6273, lng: 120.3014 },
    { id: 'pingtung', name: '屏東縣', lat: 22.6762, lng: 120.4929 },
    { id: 'yilan', name: '宜蘭縣', lat: 24.7570, lng: 121.7530 },
    { id: 'hualien', name: '花蓮縣', lat: 23.9872, lng: 121.6016 },
    { id: 'taitung', name: '台東縣', lat: 22.7583, lng: 121.1444 },
    { id: 'penghu', name: '澎湖縣', lat: 23.5712, lng: 119.5793 },
    { id: 'kinmen', name: '金門縣', lat: 24.4493, lng: 118.3767 },
    { id: 'lienchiang', name: '連江縣', lat: 26.1505, lng: 119.9499 }
  ];

  const inflight = new Map();
  let homeWeatherData = null;
  let homeWeatherCity = '台北市';
  let homeDetailOpen = false;
  let gpsCache = null;
  let devWeatherOverride = '';

  const DEV_WEATHER_PRESETS = {
    sunny: { code: 0, isDay: true, temp: 24, high: 26, low: 19, feelsLike: 25, humidity: 54, rain: 10, uv: 7, aqi: 38, pm25: 9 },
    cloudy: { code: 2, isDay: true, temp: 21, high: 23, low: 17, feelsLike: 21, humidity: 66, rain: 20, uv: 4, aqi: 62, pm25: 17 },
    fog: { code: 45, isDay: true, temp: 19, high: 20, low: 16, feelsLike: 19, humidity: 82, rain: 30, uv: 2, aqi: 74, pm25: 22 },
    rain: { code: 61, isDay: true, temp: 18, high: 20, low: 16, feelsLike: 17, humidity: 88, rain: 80, uv: 2, aqi: 26, pm25: 6 },
    storm: { code: 95, isDay: true, temp: 22, high: 25, low: 19, feelsLike: 24, humidity: 92, rain: 90, uv: 2, aqi: 44, pm25: 11 },
    night: { code: 0, isDay: false, temp: 19, high: 24, low: 17, feelsLike: 18, humidity: 68, rain: 5, uv: 0, aqi: 108, pm25: 38 }
  };

  function setDevWeatherOverride(id) {
    devWeatherOverride = Object.prototype.hasOwnProperty.call(DEV_WEATHER_PRESETS, id) ? id : '';
    renderHomeWeather();
  }

  function getDevWeatherOverride() {
    return devWeatherOverride;
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function roundCoord(v) {
    return Math.round(Number(v) * 100) / 100;
  }

  function localTodayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function isValidIsoDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return false;
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function diffDaysIso(fromIso, toIso) {
    if (!isValidIsoDate(fromIso) || !isValidIsoDate(toIso)) return NaN;
    const a = Date.parse(fromIso + 'T00:00:00Z');
    const b = Date.parse(toIso + 'T00:00:00Z');
    return Math.round((b - a) / 86400000);
  }

  function addDaysIso(iso, offset) {
    if (!isValidIsoDate(iso)) return '';
    const dt = new Date(iso + 'T00:00:00Z');
    if (!Number.isFinite(dt.getTime())) return '';
    dt.setUTCDate(dt.getUTCDate() + offset);
    return dt.toISOString().slice(0, 10);
  }

  // =========================================================================
  // 設定存取：背景動畫開關 & 首頁天氣地點
  // =========================================================================
  function isBgAnimOff() {
    try {
      const v = localStorage.getItem(BG_ANIM_OFF_KEY);
      if (v !== null) return v === '1';
      // 相容舊版「節日背景特效」關閉狀態
      const legacy = localStorage.getItem(LEGACY_HOLIDAY_KEY);
      if (legacy === '0') return true;
    } catch {}
    return false;
  }

  function applyBgAnimClass(off) {
    if (document.body) {
      document.body.classList.toggle('bg-anim-off', !!off);
    }
  }

  function setBgAnimOff(off) {
    const flag = !!off;
    try { localStorage.setItem(BG_ANIM_OFF_KEY, flag ? '1' : '0'); } catch {}
    applyBgAnimClass(flag);
    window.dispatchEvent(new CustomEvent('expiry:bganim-changed', { detail: { off: flag } }));
  }

  function getHomeLocationId() {
    try {
      const v = localStorage.getItem(LOCATION_KEY);
      if (v === 'gps' || CITIES.some((c) => c.id === v)) return v;
    } catch {}
    return 'taipei';
  }

  function setHomeLocationId(id) {
    const next = (id === 'gps' || CITIES.some((c) => c.id === id)) ? id : 'taipei';
    try { localStorage.setItem(LOCATION_KEY, next); } catch {}
    gpsCache = null;
    refreshHomeWeather(true);
  }

  function findCityById(id) {
    return CITIES.find((c) => c.id === id) || CITIES[0];
  }

  function findNearestCityName(lat, lng) {
    let best = CITIES[0];
    let bestDist = Infinity;
    for (const c of CITIES) {
      const d = (c.lat - lat) ** 2 + (c.lng - lng) ** 2;
      if (d < bestDist) { bestDist = d; best = c; }
    }
    return bestDist < 1.2 ? best.name : '目前位置';
  }

  // =========================================================================
  // WMO 天氣代碼分類、UV / AQI 等級
  // =========================================================================
  function classifyWeather(code, isDay = true) {
    const c = Number(code);
    if (c >= 95) return { id: 'storm', label: '雷陣雨', icon: '⛈️' };
    if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return { id: 'rain', label: c >= 63 || c >= 81 ? '陣雨' : '小雨', icon: '🌧️' };
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { id: 'rain', label: '降雪', icon: '🌨️' };
    if (c === 45 || c === 48) return { id: 'fog', label: '陰天起霧', icon: '🌫️' };
    if (c === 3) return { id: isDay ? 'cloudy' : 'night', label: '陰天', icon: isDay ? '☁️' : '🌙' };
    if (c === 1 || c === 2) return { id: isDay ? 'cloudy' : 'night', label: isDay ? '多雲時晴' : '晚間多雲', icon: isDay ? '⛅' : '🌙' };
    return { id: isDay ? 'sunny' : 'night', label: isDay ? '晴朗' : '晚間晴朗', icon: isDay ? '☀️' : '🌙' };
  }

  function formatUv(uv) {
    if (!Number.isFinite(uv)) return null;
    const v = Math.round(uv);
    if (v <= 0) return { val: 0, label: '無', color: 'slate', advice: '無紫外線，外出輕鬆自在' };
    if (v <= 2) return { val: v, label: '低量', color: 'emerald', advice: '紫外線低，一般活動無須特別防曬' };
    if (v <= 5) return { val: v, label: '中量', color: 'sky', advice: '紫外線中等，長時間戶外建議防曬' };
    if (v <= 7) return { val: v, label: '高量', color: 'amber', advice: '紫外線偏強，外出建議擦防曬或撐傘' };
    if (v <= 10) return { val: v, label: '過量', color: 'orange', advice: '紫外線過量，正午避免直曬並做好防曬' };
    return { val: v, label: '危險', color: 'red', advice: '紫外線極強，務必加強防曬與補水' };
  }

  function formatAqi(aqi) {
    if (!Number.isFinite(aqi)) return null;
    const v = Math.round(aqi);
    if (v <= 50) return { val: v, short: '良好', full: '良好', color: 'emerald' };
    if (v <= 100) return { val: v, short: '普通', full: '普通', color: 'amber' };
    if (v <= 150) return { val: v, short: '偏高', full: '對敏感族群不健康', color: 'orange' };
    if (v <= 200) return { val: v, short: '不良', full: '對所有族群不健康', color: 'red' };
    return { val: v, short: '甚差', full: '空氣品質甚差，建議戴口罩', color: 'red' };
  }

  // =========================================================================
  // 本地快取 + 遠端抓取（Worker 優先，失敗自動降級直連 Open-Meteo）
  // =========================================================================
  function loadCacheMap() {
    try {
      const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch { return {}; }
  }

  function saveCacheEntry(key, data) {
    try {
      const map = loadCacheMap();
      const now = Date.now();
      for (const k of Object.keys(map)) {
        if (!map[k] || now - (map[k].fetchedAt || 0) > CACHE_TTL_MS * 4) delete map[k];
      }
      map[key] = data;
      localStorage.setItem(CACHE_KEY, JSON.stringify(map));
    } catch {}
  }

  function normalizeOpenMeteoPayload(rLat, rLng, forecast, air) {
    const dailyAqiMax = {};
    if (air?.hourly?.time && Array.isArray(air.hourly.us_aqi)) {
      const times = air.hourly.time;
      const vals = air.hourly.us_aqi;
      for (let i = 0; i < times.length; i++) {
        const v = vals[i];
        if (!Number.isFinite(v)) continue;
        const dayKey = String(times[i]).slice(0, 10);
        if (dailyAqiMax[dayKey] === undefined || v > dailyAqiMax[dayKey]) {
          dailyAqiMax[dayKey] = Math.round(v);
        }
      }
    }
    const dailyTimes = Array.isArray(forecast?.daily?.time) ? forecast.daily.time : [];
    const daily = {};
    for (let i = 0; i < dailyTimes.length; i++) {
      const d = dailyTimes[i];
      daily[d] = {
        date: d,
        code: Number.isFinite(forecast.daily.weather_code?.[i]) ? forecast.daily.weather_code[i] : 0,
        high: Number.isFinite(forecast.daily.temperature_2m_max?.[i]) ? Math.round(forecast.daily.temperature_2m_max[i]) : null,
        low: Number.isFinite(forecast.daily.temperature_2m_min?.[i]) ? Math.round(forecast.daily.temperature_2m_min[i]) : null,
        rain: Number.isFinite(forecast.daily.precipitation_probability_max?.[i]) ? Math.round(forecast.daily.precipitation_probability_max[i]) : 0,
        uv: Number.isFinite(forecast.daily.uv_index_max?.[i]) ? Math.round(forecast.daily.uv_index_max[i] * 10) / 10 : null,
        aqi: dailyAqiMax[d] !== undefined ? dailyAqiMax[d] : null
      };
    }
    const todayDaily = daily[dailyTimes[0] || ''] || {};
    const cur = forecast?.current || {};
    const curAir = air?.current || {};
    return {
      success: true,
      lat: rLat,
      lng: rLng,
      fetchedAt: Date.now(),
      current: {
        temp: Number.isFinite(cur.temperature_2m) ? Math.round(cur.temperature_2m) : null,
        feelsLike: Number.isFinite(cur.apparent_temperature) ? Math.round(cur.apparent_temperature) : null,
        humidity: Number.isFinite(cur.relative_humidity_2m) ? Math.round(cur.relative_humidity_2m) : null,
        code: Number.isFinite(cur.weather_code) ? cur.weather_code : (todayDaily.code ?? 0),
        isDay: cur.is_day !== 0,
        rain: Number.isFinite(cur.precipitation_probability) ? Math.round(cur.precipitation_probability) : (todayDaily.rain ?? 0),
        high: todayDaily.high ?? null,
        low: todayDaily.low ?? null,
        uv: Number.isFinite(curAir.uv_index) ? Math.round(curAir.uv_index * 10) / 10 : (todayDaily.uv ?? null),
        aqi: Number.isFinite(curAir.us_aqi) ? Math.round(curAir.us_aqi) : (todayDaily.aqi ?? null),
        pm25: Number.isFinite(curAir.pm2_5) ? Math.round(curAir.pm2_5) : null
      },
      daily
    };
  }

  function createTimeoutSignal(ms) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      return { signal: AbortSignal.timeout(ms), cleanup() {} };
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    return { signal: ctrl.signal, cleanup() { clearTimeout(t); } };
  }

  async function fetchWeatherDirect(rLat, rLng) {
    const fUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${rLat}&longitude=${rLng}` +
      `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,precipitation_probability` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max` +
      `&forecast_days=16&timezone=auto`;
    const aUrl =
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${rLat}&longitude=${rLng}` +
      `&current=us_aqi,pm2_5,uv_index&hourly=us_aqi&forecast_days=5&timezone=auto`;

    const fT = createTimeoutSignal(9000);
    const aT = createTimeoutSignal(9000);
    let fRes, aRes;
    try {
      [fRes, aRes] = await Promise.allSettled([
        fetch(fUrl, { signal: fT.signal }),
        fetch(aUrl, { signal: aT.signal })
      ]);
    } finally {
      fT.cleanup();
      aT.cleanup();
    }
    if (fRes.status !== 'fulfilled' || !fRes.value.ok) throw new Error('DIRECT_WEATHER_FAILED');
    const forecast = await fRes.value.json();
    let air = null;
    if (aRes.status === 'fulfilled' && aRes.value.ok) {
      try { air = await aRes.value.json(); } catch {}
    }
    return normalizeOpenMeteoPayload(rLat, rLng, forecast, air);
  }

  async function getWeather(lat, lng, forceRefresh = false) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const rLat = roundCoord(lat);
    const rLng = roundCoord(lng);
    const key = `${rLat},${rLng}`;

    const cacheMap = loadCacheMap();
    const cached = cacheMap[key];
    if (!forceRefresh && cached && cached.success && (Date.now() - (cached.fetchedAt || 0) < CACHE_TTL_MS)) {
      return cached;
    }
    if (inflight.has(key)) return inflight.get(key);

    const task = (async () => {
      try {
        if (!navigator.onLine) return cached || null;
        // 1. 優先呼叫專案 Cloudflare Worker 代理
        try {
          const wT = createTimeoutSignal(7500);
          let res;
          try {
            res = await fetch(`${WORKER_ENDPOINT}/api/weather?lat=${rLat}&lng=${rLng}`, {
              redirect: 'error',
              credentials: 'omit',
              referrerPolicy: 'no-referrer',
              signal: wT.signal
            });
          } finally {
            wT.cleanup();
          }
          if (res.ok) {
            const data = await res.json();
            if (data && data.success) {
              saveCacheEntry(key, data);
              return data;
            }
          }
        } catch {}

        // 2. Worker 尚未部署或暫時不可用時，直接備援請求 Open-Meteo
        const direct = await fetchWeatherDirect(rLat, rLng);
        saveCacheEntry(key, direct);
        return direct;
      } catch {
        return cached || null;
      } finally {
        inflight.delete(key);
      }
    })();

    inflight.set(key, task);
    return task;
  }

  // =========================================================================
  // 天氣動態背景 SVG 產生器（flower 模式避開右下花朵；trip 模式適配旅遊卡片）
  // =========================================================================
  let sceneSeq = 0;

  function buildWeatherSceneHtml(weatherId, mode = 'flower') {
    const uid = `wx${++sceneSeq}`;
    const isFlower = mode === 'flower';

    if (weatherId === 'sunny') {
      const sunCls = isFlower ? 'wx-sun wx-sun-flower' : 'wx-sun wx-sun-trip';
      const cloudCls = isFlower ? 'wx-cloud wx-cloud-flower-sm wx-anim-drift-r' : 'wx-cloud wx-cloud-trip-sm wx-anim-drift-r';
      return `
        <svg class="${sunCls}" viewBox="0 0 160 160" fill="none" aria-hidden="true">
          <defs>
            <radialGradient id="${uid}_sg" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--wx-sun-core)" stop-opacity="0.58"/>
              <stop offset="52%" stop-color="var(--wx-sun-mid)" stop-opacity="0.20"/>
              <stop offset="100%" stop-color="var(--wx-sun-mid)" stop-opacity="0"/>
            </radialGradient>
          </defs>
          <circle cx="80" cy="80" r="74" fill="url(#${uid}_sg)" class="wx-anim-sun"/>
          <g class="wx-anim-rays" stroke="var(--wx-sun-core)" stroke-opacity="0.42" stroke-width="2" stroke-linecap="round">
            <line x1="80" y1="22" x2="80" y2="34"/><line x1="80" y1="126" x2="80" y2="138"/>
            <line x1="22" y1="80" x2="34" y2="80"/><line x1="126" y1="80" x2="138" y2="80"/>
            <line x1="39" y1="39" x2="47" y2="47"/><line x1="113" y1="113" x2="121" y2="121"/>
            <line x1="121" y1="39" x2="113" y2="47"/><line x1="47" y1="113" x2="39" y2="121"/>
          </g>
          <circle cx="80" cy="80" r="23" fill="var(--wx-sun-core)" fill-opacity="0.78" class="wx-anim-sun"/>
          <circle cx="74" cy="74" r="9" fill="#fff8dc" fill-opacity="0.42"/>
        </svg>
        <svg class="${cloudCls}" viewBox="0 0 140 56" fill="none" aria-hidden="true">
          <path d="M24 44 H112 C123 44 130 37 130 29 C130 21 123 15 114 15 C111 7 102 2 92 4 C84 5 78 10 75 16 C70 11 61 10 53 14 C46 17 42 23 42 29 C30 28 20 35 24 44 Z" fill="var(--wx-cloud-soft)"/>
        </svg>
      `;
    }

    if (weatherId === 'cloudy') {
      return `
        <svg class="${isFlower ? 'wx-sun-peek wx-sun-peek-flower' : 'wx-sun-peek wx-sun-peek-trip'}" viewBox="0 0 80 80" fill="none" aria-hidden="true">
          <circle cx="40" cy="40" r="34" fill="var(--wx-sun-core)" fill-opacity="0.20"/>
          <circle cx="40" cy="40" r="15" fill="var(--wx-sun-core)" fill-opacity="0.62"/>
        </svg>
        <svg class="${isFlower ? 'wx-cloud wx-cloud-flower-main' : 'wx-cloud wx-cloud-trip-main'} wx-anim-drift-r" viewBox="0 0 180 76" fill="none" aria-hidden="true">
          <path d="M24 62 H146 C160 62 170 52 170 40 C170 29 160 20 148 20 C144 9 132 2 119 4 C108 5 99 12 95 21 C88 14 76 12 66 17 C57 22 52 31 53 39 C35 38 18 47 24 62 Z" fill="var(--wx-cloud-main)"/>
        </svg>
        <svg class="${isFlower ? 'wx-cloud wx-cloud-flower-sub' : 'wx-cloud wx-cloud-trip-sub'} wx-anim-drift-l" viewBox="0 0 160 64" fill="none" aria-hidden="true">
          <path d="M18 52 H132 C143 52 152 44 152 34 C152 25 144 18 134 18 C130 9 119 4 108 6 C98 7 91 13 87 21 C80 15 70 15 62 19 C54 23 50 30 50 37 C34 36 16 42 18 52 Z" fill="var(--wx-cloud-sub)"/>
        </svg>
      `;
    }

    if (weatherId === 'fog') {
      return `
        <svg class="${isFlower ? 'wx-cloud wx-cloud-flower-main' : 'wx-cloud wx-cloud-trip-main'} wx-anim-drift-r" viewBox="0 0 190 70" fill="none" aria-hidden="true">
          <path d="M16 56 H162 C175 56 184 47 184 36 C184 26 175 18 164 18 C159 8 147 2 135 4 C124 6 116 12 111 20 C103 13 91 12 81 17 C72 21 67 28 67 35 C47 34 24 41 16 56 Z" fill="var(--wx-cloud-main)"/>
        </svg>
        <svg class="wx-mist-band wx-anim-mist" viewBox="0 0 420 72" preserveAspectRatio="none" fill="none" aria-hidden="true">
          <path d="M0 36 Q70 18 140 34 T280 32 T420 30 L420 72 L0 72 Z" fill="var(--wx-mist-1)"/>
          <path d="M0 50 Q95 36 190 48 T360 44 L420 46 L420 72 L0 72 Z" fill="var(--wx-mist-2)"/>
        </svg>
      `;
    }

    if (weatherId === 'rain' || weatherId === 'storm') {
      const positions = isFlower ? [14, 24, 34, 44, 54, 62] : [22, 34, 46, 58, 70, 80, 88];
      const drops = positions.map((left, i) =>
        `<span class="wx-raindrop wx-anim-rain" style="left:${left}%;animation-delay:${(i * 0.18).toFixed(2)}s;animation-duration:${(1.1 + (i % 3) * 0.16).toFixed(2)}s;"></span>`
      ).join('');
      const bolt = weatherId === 'storm'
        ? `<svg class="${isFlower ? 'wx-bolt wx-bolt-flower' : 'wx-bolt wx-bolt-trip'} wx-anim-bolt" viewBox="0 0 32 48" fill="none" aria-hidden="true"><path d="M18 2 L6 25 H16 L12 46 L27 21 H17 L18 2 Z" fill="var(--wx-bolt)"/></svg>`
        : '';
      return `
        <svg class="${isFlower ? 'wx-cloud wx-cloud-flower-rain' : 'wx-cloud wx-cloud-trip-main'} wx-anim-drift-r" viewBox="0 0 200 72" fill="none" aria-hidden="true">
          <path d="M18 56 H172 C184 56 194 47 194 36 C194 26 185 18 174 18 C169 8 157 2 145 4 C134 6 126 12 121 20 C113 13 101 12 91 17 C82 21 77 28 77 35 C55 34 26 42 18 56 Z" fill="var(--wx-rain-cloud)"/>
        </svg>
        ${bolt}${drops}
      `;
    }

    // night
    const starPts = isFlower
      ? [[18, 16, 3, 0], [34, 11, 2.5, 0.9], [46, 24, 3, 1.5], [64, 14, 3.5, 0.4], [28, 34, 2, 1.8]]
      : [[26, 16, 3, 0], [44, 12, 2.5, 0.9], [60, 22, 3, 1.5], [84, 18, 3.5, 0.4], [72, 34, 2, 1.8]];
    const stars = starPts.map(([x, y, sz, delay]) =>
      `<span class="wx-star wx-anim-star" style="left:${x}%;top:${y}%;width:${sz}px;height:${sz}px;animation-delay:${delay}s;"></span>`
    ).join('');
    return `
      <svg class="${isFlower ? 'wx-moon wx-moon-flower' : 'wx-moon wx-moon-trip'}" viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <circle cx="32" cy="32" r="28" fill="var(--wx-moon)" fill-opacity="0.14"/>
        <path d="M38 14 C27 16 20 26 22 37 C24 47 33 54 44 52 C35 50 30 42 31 33 C32 24 37 18 44 15 C42 14.3 40 14 38 14 Z" fill="var(--wx-moon)" fill-opacity="0.90"/>
      </svg>
      <svg class="${isFlower ? 'wx-cloud wx-cloud-flower-sub' : 'wx-cloud wx-cloud-trip-sub'} wx-anim-drift-l" viewBox="0 0 160 56" fill="none" aria-hidden="true">
        <path d="M18 46 H134 C144 46 152 39 152 31 C152 23 144 17 135 17 C130 9 119 4 109 6 C99 8 92 14 88 21 C80 16 70 16 62 20 C54 24 50 31 50 36 C34 35 16 40 18 46 Z" fill="var(--wx-night-cloud)"/>
      </svg>
      ${stars}
    `;
  }

  // =========================================================================
  // 首頁花朵卡片渲染（方案 A：節日期間透明讓位，僅保留天氣資訊文字）
  // =========================================================================
  function isHolidayAmbientActive() {
    return !!(document.body && document.body.classList.contains('has-holiday-ambient'));
  }

  function renderHomeWeather() {
    const heading = document.getElementById('homeJournalHeading');
    const copyEl = document.getElementById('homeJournalCopy');
    if (!heading || !copyEl) return;

    let bgLayer = document.getElementById('homeWeatherBgLayer');
    if (!bgLayer) {
      bgLayer = document.createElement('div');
      bgLayer.id = 'homeWeatherBgLayer';
      bgLayer.className = 'home-weather-bg-layer';
      bgLayer.setAttribute('aria-hidden', 'true');
      heading.prepend(bgLayer);
    }

    const holidayActive = isHolidayAmbientActive();
    const cur = (devWeatherOverride && DEV_WEATHER_PRESETS[devWeatherOverride]) || homeWeatherData?.current;

    if (!cur) {
      heading.removeAttribute('data-weather-theme');
      heading.classList.remove('has-weather-bg');
      delete bgLayer.dataset.scene;
      bgLayer.innerHTML = '';
      copyEl.className = 'home-weather-copy';
      copyEl.innerHTML = `<span class="hw-loading">${esc(homeWeatherCity)} 天氣載入中…</span>`;
      return;
    }

    const cls = classifyWeather(cur.code, cur.isDay);
    const uv = formatUv(cur.uv);
    const aqi = formatAqi(cur.aqi);

    // 方案 A：節日期間花朵卡片不顯示天氣背景，完整讓位給整頁節日特效
    if (holidayActive) {
      heading.removeAttribute('data-weather-theme');
      heading.classList.remove('has-weather-bg');
      delete bgLayer.dataset.scene;
      bgLayer.innerHTML = '';
    } else {
      heading.dataset.weatherTheme = cls.id;
      heading.classList.add('has-weather-bg');
      if (bgLayer.dataset.scene !== cls.id) {
        bgLayer.dataset.scene = cls.id;
        bgLayer.innerHTML = buildWeatherSceneHtml(cls.id, 'flower');
      }
    }

    const tempStr = Number.isFinite(cur.temp) ? `${cur.temp}°` : '--°';
    const rangeStr = (Number.isFinite(cur.low) && Number.isFinite(cur.high)) ? `(${cur.low}°–${cur.high}°)` : '';
    const rainStr = Number.isFinite(cur.rain) ? `降雨 ${cur.rain}%` : '';
    const uvPart = uv ? `<span class="hw-metric"><span class="hw-dot hw-dot-${uv.color}"></span>UV ${uv.val} ${uv.label}</span>` : '';
    const aqiPart = aqi ? `<span class="hw-metric"><span class="hw-dot hw-dot-${aqi.color}"></span>AQI ${aqi.val} ${aqi.short}</span>` : '';
    const line2Parts = [rainStr ? `<span class="hw-metric">${rainStr}</span>` : '', uvPart, aqiPart].filter(Boolean);

    const detailHtml = `
      <div class="hw-detail-wrap${homeDetailOpen ? ' is-open' : ''}" id="homeWeatherDetailWrap" aria-hidden="${homeDetailOpen ? 'false' : 'true'}">
        <div class="hw-detail-inner">
          <div class="hw-detail-panel">
            <div class="hw-detail-row">
              <span>體感 ${Number.isFinite(cur.feelsLike) ? cur.feelsLike + '°C' : '--'}</span>
              <span>濕度 ${Number.isFinite(cur.humidity) ? cur.humidity + '%' : '--'}${Number.isFinite(cur.pm25) ? ` · PM2.5 ${cur.pm25}` : ''}</span>
            </div>
            ${uv ? `<div class="hw-detail-advice">${esc(uv.advice)}${aqi ? ` · 空氣品質${esc(aqi.full)}` : ''}</div>` : ''}
          </div>
        </div>
      </div>
    `;

    copyEl.className = 'home-weather-copy';
    copyEl.innerHTML = `
      <button type="button" class="hw-summary-btn" id="btnHomeWeatherToggle" aria-expanded="${homeDetailOpen ? 'true' : 'false'}" aria-controls="homeWeatherDetailWrap">
        <span class="hw-line1">
          <span>${cls.icon} ${esc(homeWeatherCity)} ${esc(cls.label)}</span>
          <strong class="hw-temp">${tempStr}</strong>
          ${rangeStr ? `<span class="hw-range">${rangeStr}</span>` : ''}
        </span>
        <span class="hw-line2">${line2Parts.join('<span class="hw-sep">·</span>')}</span>
      </button>
      ${detailHtml}
    `;

    const btn = document.getElementById('btnHomeWeatherToggle');
    const detailWrap = document.getElementById('homeWeatherDetailWrap');
    if (btn && detailWrap) {
      let expandTimer = 0;
      btn.addEventListener('click', () => {
        homeDetailOpen = !homeDetailOpen;
        heading.classList.add('is-wx-expanding');
        clearTimeout(expandTimer);
        expandTimer = setTimeout(() => heading.classList.remove('is-wx-expanding'), 260);
        btn.setAttribute('aria-expanded', homeDetailOpen ? 'true' : 'false');
        detailWrap.setAttribute('aria-hidden', homeDetailOpen ? 'false' : 'true');
        detailWrap.classList.toggle('is-open', homeDetailOpen);
      });
    }
  }

  let gpsFailedAt = 0;
  const GPS_CACHE_TTL_MS = 15 * 60 * 1000;

  async function resolveHomeCoords(force = false) {
    const locId = getHomeLocationId();
    if (locId === 'gps' && navigator.geolocation) {
      const now = Date.now();
      if (!force && gpsCache && gpsCache.ts && (now - gpsCache.ts) < GPS_CACHE_TTL_MS) return gpsCache;
      if (!force && gpsFailedAt && (now - gpsFailedAt) < GPS_CACHE_TTL_MS) {
        const fallback = findCityById('taipei');
        return { lat: fallback.lat, lng: fallback.lng, name: fallback.name };
      }
      try {
        const pos = await new Promise((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: false,
            timeout: 6500,
            maximumAge: 10 * 60 * 1000
          });
        });
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        gpsFailedAt = 0;
        gpsCache = { lat, lng, name: findNearestCityName(lat, lng), ts: Date.now() };
        return gpsCache;
      } catch {
        gpsFailedAt = Date.now();
        // GPS 失敗或未授權時降級回台北市（冷卻期間不再重複觸發定位）
      }
    }
    const city = findCityById(locId);
    return { lat: city.lat, lng: city.lng, name: city.name };
  }

  let homeWeatherReqSeq = 0;
  async function refreshHomeWeather(force = false) {
    const seq = ++homeWeatherReqSeq;
    const coords = await resolveHomeCoords(force);
    if (seq !== homeWeatherReqSeq) return;
    if (homeWeatherCity !== coords.name) {
      homeWeatherData = null;
    }
    homeWeatherCity = coords.name;
    renderHomeWeather();
    const data = await getWeather(coords.lat, coords.lng, force);
    if (seq !== homeWeatherReqSeq) return;
    if (data) {
      homeWeatherData = data;
      renderHomeWeather();
    }
  }

  // =========================================================================
  // 旅遊行程卡片天氣評估（5 種狀態：ended / far / no-spot / mid / near）
  // =========================================================================
  function pickStopCoordsForDay(tripData, dayIdx) {
    const days = Array.isArray(tripData?.days) ? tripData.days : [];
    const targetDay = days[dayIdx];
    const findInDay = (d) => {
      const stops = Array.isArray(d?.stops) ? d.stops : [];
      for (const s of stops) {
        if (s && Number.isFinite(Number(s.lat)) && Number.isFinite(Number(s.lng))) {
          return { lat: Number(s.lat), lng: Number(s.lng) };
        }
      }
      return null;
    };
    const direct = findInDay(targetDay);
    if (direct) return direct;
    // 若該天沒有景點，退回找整個行程第一個有座標的景點
    for (const d of days) {
      const found = findInDay(d);
      if (found) return found;
    }
    return null;
  }

  function evaluateTripWeatherTarget(tripData, todayIso = localTodayIso()) {
    const startDate = tripData?.startDate || '';
    const days = Array.isArray(tripData?.days) ? tripData.days : [];
    const daysCount = Math.max(1, days.length);
    if (!isValidIsoDate(startDate)) {
      return { status: 'undated' };
    }
    const endDate = isValidIsoDate(tripData?.endDate || '')
      ? tripData.endDate
      : addDaysIso(startDate, daysCount - 1);

    const daysUntilStart = diffDaysIso(todayIso, startDate);
    const daysUntilEnd = diffDaysIso(todayIso, endDate);
    if (!Number.isFinite(daysUntilStart) || !Number.isFinite(daysUntilEnd)) {
      return { status: 'undated' };
    }

    // 1. 已結束的旅遊行程：維持原簡約樣式、不顯示預報
    if (daysUntilEnd < 0) {
      return { status: 'ended' };
    }

    // 2. 出發前 > 16 天（尚未進入預報視窗）
    if (daysUntilStart >= 16) {
      return { status: 'far', message: '出發前 16 天顯示預報' };
    }

    // 決定目標是「當天（旅遊進行中）」還是「第一天（尚未出發）」
    const isOngoing = daysUntilStart <= 0;
    const targetDayIdx = isOngoing ? Math.min(daysCount - 1, Math.max(0, -daysUntilStart)) : 0;
    const targetDate = isOngoing ? todayIso : startDate;
    const coords = pickStopCoordsForDay(tripData, targetDayIdx);

    // 3. 尚無任何景點座標
    if (!coords) {
      return { status: 'no-spot', message: '尚無景點位置' };
    }

    // 4. 有景點且在 16 天內
    return {
      status: 'ready',
      isOngoing,
      dayNumber: targetDayIdx + 1,
      targetDate,
      daysAhead: Math.max(0, diffDaysIso(todayIso, targetDate)),
      lat: coords.lat,
      lng: coords.lng
    };
  }

  async function resolveTripCardWeather(tripData) {
    const target = evaluateTripWeatherTarget(tripData);
    if (target.status !== 'ready') return target;

    const data = await getWeather(target.lat, target.lng);
    if (!data || !data.daily) return { status: 'unavailable' };

    let dayRec = data.daily[target.targetDate];
    if (!dayRec && target.isOngoing) {
      // 跨時區旅遊首末日時，目的地時區可能差一天，優先取最接近今日的預報日
      const dailyKeys = Object.keys(data.daily).sort();
      if (dailyKeys.length) dayRec = data.daily[dailyKeys[0]];
    }
    if (!dayRec) {
      return { status: 'far', message: '出發前 16 天顯示預報' };
    }

    const useCurrent = target.isOngoing && target.daysAhead === 0 && data.current;
    const isDay = useCurrent ? data.current.isDay : true;
    const code = useCurrent ? data.current.code : dayRec.code;
    const cls = classifyWeather(code, isDay);
    const uv = formatUv(useCurrent ? data.current.uv : dayRec.uv);
    // 僅未來 5 天內（daysAhead <= 4）才顯示 AQI
    const rawAqi = target.daysAhead <= 4 ? (useCurrent ? data.current.aqi : dayRec.aqi) : null;
    const aqi = formatAqi(rawAqi);

    const rain = Number.isFinite(dayRec.rain) ? dayRec.rain : (useCurrent ? data.current.rain : 0);
    const tempText = useCurrent && Number.isFinite(data.current.temp)
      ? `${data.current.temp}°`
      : (Number.isFinite(dayRec.low) && Number.isFinite(dayRec.high) ? `${dayRec.low}°–${dayRec.high}°` : '');

    const parts = [
      cls.label,
      `降雨 ${rain}%`,
      uv ? `UV ${uv.label}` : '',
      aqi ? `AQI ${aqi.short}` : ''
    ].filter(Boolean);

    return {
      status: 'ok',
      weatherId: cls.id,
      icon: cls.icon,
      badge: target.isOngoing ? `Day ${target.dayNumber}` : '首日',
      isOngoing: target.isOngoing,
      tempText,
      summaryLine: parts.join(' · ')
    };
  }

  // =========================================================================
  // 設定頁綁定（首頁天氣位置，純文字無圖示）
  // =========================================================================
  function bindSettingsUi() {
    const sel = document.getElementById('selectWeatherLocation');
    if (sel) {
      sel.innerHTML = [
        '<option value="gps">自動定位（GPS）</option>',
        ...CITIES.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`)
      ].join('');
      sel.value = getHomeLocationId();
      sel.addEventListener('change', (e) => {
        setHomeLocationId(e.target.value);
      });
    }
  }

  // 等開機過場動畫完全結束後再執行遠端請求與背景繪製，避免開機動畫卡頓
  function runAfterBootReady(fn) {
    const rootEl = document.documentElement;
    if (!rootEl || !rootEl.dataset || rootEl.dataset.appBoot === 'ready' || !rootEl.dataset.appBoot) {
      fn();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      obs?.disconnect();
      clearTimeout(fallbackTimer);
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => fn());
      else fn();
    };
    const obs = typeof MutationObserver === 'function'
      ? new MutationObserver(() => { if (rootEl.dataset.appBoot === 'ready') finish(); })
      : null;
    if (obs) obs.observe(rootEl, { attributes: true, attributeFilter: ['data-app-boot'] });
    const fallbackTimer = setTimeout(finish, 1800);
  }

  // 啟動初始化
  function init() {
    applyBgAnimClass(isBgAnimOff());
    bindSettingsUi();

    // 若本機已有快取，先以零網路消耗同步預填，等開機畫面退場後再啟動遠端更新
    const locId = getHomeLocationId();
    if (locId !== 'gps') {
      const city = findCityById(locId);
      homeWeatherCity = city.name;
      const key = `${roundCoord(city.lat)},${roundCoord(city.lng)}`;
      const cached = loadCacheMap()[key];
      if (cached && cached.success) {
        homeWeatherData = cached;
        renderHomeWeather();
      }
    }

    runAfterBootReady(() => {
      refreshHomeWeather(false);
    });

    // 視窗恢復前景時若快取過期自動靜默更新
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshHomeWeather(false);
    });
  }

  window.ExpiryWeather = {
    CITIES,
    getWeather,
    classifyWeather,
    formatUv,
    formatAqi,
    buildWeatherSceneHtml,
    renderHomeWeather,
    refreshHomeWeather,
    evaluateTripWeatherTarget,
    resolveTripCardWeather,
    getHomeLocationId,
    setHomeLocationId,
    isBgAnimOff,
    setBgAnimOff,
    setDevWeatherOverride,
    getDevWeatherOverride
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
