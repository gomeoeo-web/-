/* 花間時光 2.2: Google 帳號登入、個人資料與設定雲端同步、共享／旅程空間綁定 */
window.installExpiryGoogleAuth = function (app) {
  'use strict';

  const OFFICIAL_ENDPOINT = 'https://expiry-ai.gomeoeo.workers.dev';
  const GOOGLE_WEB_CLIENT_ID = '985952595728-g46bahjkfo5h49d0bomam852iitfejjb.apps.googleusercontent.com';
  const AUTH_STORE_KEY = 'lifespan_google_auth_v1';
  const L = window.ExpiryLifecycle;
  const $ = (id) => document.getElementById(id);

  let authState = loadAuthState();
  let syncTimer = null;
  let syncInFlight = null;
  let applyingRemote = false;
  let gisLoadPromise = null;
  let activeModal = null;

  function loadAuthState() {
    try {
      const raw = localStorage.getItem(AUTH_STORE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.sessionToken !== 'string' || !parsed.user?.sub) return null;
      if (parsed.expiresAt && parsed.expiresAt <= Date.now()) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function saveAuthState() {
    try {
      if (!authState) localStorage.removeItem(AUTH_STORE_KEY);
      else localStorage.setItem(AUTH_STORE_KEY, JSON.stringify(authState));
    } catch {}
    renderSettingsRow();
  }

  function getSessionToken() {
    if (!authState || (authState.expiresAt && authState.expiresAt <= Date.now())) return '';
    return authState.sessionToken || '';
  }

  function isSignedIn() {
    return Boolean(getSessionToken() && authState?.user?.sub);
  }

  function esc(str) {
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function formatTime(ts) {
    if (!ts) return '尚未同步';
    try {
      return new Date(ts).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return '剛剛';
    }
  }

  function createTimeoutSignal(ms) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      return { signal: AbortSignal.timeout(ms), cleanup() {} };
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    return { signal: ctrl.signal, cleanup() { clearTimeout(t); } };
  }

  async function apiFetch(path, { method = 'GET', body, auth = true } = {}) {
    const headers = {};
    if (auth) {
      const token = getSessionToken();
      if (!token) throw new Error('請先登入 Google 帳號');
      headers.Authorization = 'Bearer ' + token;
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const reqTimeout = createTimeoutSignal(20000);
    let res;
    try {
      res = await fetch(OFFICIAL_ENDPOINT + path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: reqTimeout.signal
      });
    } finally {
      reqTimeout.cleanup();
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && auth) {
      authState = null;
      saveAuthState();
      throw new Error(data.message || '登入狀態已過期，請重新登入 Google 帳號');
    }
    return { ok: res.ok, status: res.status, data };
  }

  function snapshotHasContent(snap) {
    if (!snap) return false;
    return (
      (snap.items?.length || 0) > 0 ||
      (snap.archivedItems?.length || 0) > 0 ||
      (snap.recentlyDeletedItems?.length || 0) > 0 ||
      (snap.shoppingList?.length || 0) > 0
    );
  }

  async function applyRemotePersonalSnapshot(snap) {
    const features = app.features110?.();
    if (!features || !snap) return;
    applyingRemote = true;
    try {
      await features.applySnapshot(snap, { recovery: true });
      app.applyAllSyncedSettings?.(snap.settings || {});
      app.trips?.()?.reloadFromStorage?.();
      checkNotificationPermissionNotice(snap.settings || {});
    } finally {
      applyingRemote = false;
    }
  }

  function checkNotificationPermissionNotice(settings) {
    if (settings?.lifespan_push_notification_enabled !== 'true') return;
    if (window.Capacitor?.isNativePlatform?.()) return;
    if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
      app.toast?.('已同步提醒設定；請在設定頁重新授權此裝置的通知權限');
    }
  }

  async function pushPersonalSnapshot(expectedRevision, snapOverride = null) {
    const features = app.features110?.();
    if (!features || !isSignedIn()) return null;
    const snap = snapOverride || features.snapshot();
    const res = await apiFetch('/api/account/sync', {
      method: 'PUT',
      body: { revision: expectedRevision, snapshot: snap }
    });
    if (res.status === 409) {
      return { conflict: true, revision: res.data?.revision || 0, snapshot: res.data?.snapshot || null };
    }
    if (!res.ok) {
      throw new Error(res.data?.message || '雲端同步失敗，資料仍保留於本機');
    }
    if (authState) {
      authState.personalRevision = res.data.revision;
      authState.lastSyncedAt = res.data.updatedAt || Date.now();
      saveAuthState();
    }
    return { conflict: false, revision: res.data.revision, snapshot: res.data.snapshot };
  }

  async function syncSpaceBinding(kind, space) {
    if (!isSignedIn() || !space?.id || !space?.token) return;
    try {
      await apiFetch('/api/account/spaces', {
        method: 'POST',
        body: {
          kind,
          action: 'upsert',
          space: {
            id: space.id,
            token: space.token,
            ownerToken: space.ownerToken || undefined,
            editorToken: space.editorToken || undefined,
            role: space.ownerToken ? 'owner' : 'member',
            name: space.name || ''
          }
        }
      });
    } catch {}
  }

  async function removeSpaceBinding(kind, id) {
    if (!isSignedIn() || !id) return false;
    try {
      const res = await apiFetch('/api/account/spaces', {
        method: 'POST',
        body: { kind, action: 'remove', id }
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function getBoundSharedSpaces() {
    if (!isSignedIn()) return [];
    try {
      const res = await apiFetch('/api/account/spaces');
      if (!res.ok || !Array.isArray(res.data?.shared)) return [];
      return res.data.shared;
    } catch {
      return [];
    }
  }

  async function syncBoundSpacesBidirectional() {
    if (!isSignedIn()) return { sharedRestored: false, tripsRestored: 0 };
    const features = app.features110?.();
    const tripsApi = app.trips?.();

    // 1. Auto-upload any solo local trips (without cloud space yet) and push bound spaces into account index
    await tripsApi?.syncLocalTripsToCloud?.();
    const currentShared = features?.getSharedConnection?.();
    if (currentShared?.id && currentShared?.token) {
      await syncSpaceBinding('shared', currentShared);
    }
    const localTrips = tripsApi?.getTrips?.() || [];
    for (const t of localTrips) {
      if (t?.cloud?.id && t?.cloud?.token) {
        await syncSpaceBinding('trip', {
          id: t.cloud.id,
          token: t.cloud.token,
          ownerToken: t.cloud.ownerToken || '',
          editorToken: t.cloud.editorToken || '',
          name: t.data?.title || ''
        });
      }
    }

    // 2. Fetch account's bound spaces and restore missing ones locally
    const res = await apiFetch('/api/account/spaces');
    if (!res.ok) return { sharedRestored: false, tripsRestored: 0 };
    let sharedRestored = false;
    const sharedList = Array.isArray(res.data?.shared) ? res.data.shared : [];
    if (!features?.sharedConnected?.() && sharedList.length > 0) {
      sharedRestored = Boolean(await features?.restoreSharedFromAccount?.(sharedList[0]));
    }
    const tripList = Array.isArray(res.data?.trips) ? res.data.trips : [];
    const tripsRestored = (await tripsApi?.restoreTripSpacesFromAccount?.(tripList)) || 0;
    if (authState) {
      authState.boundCounts = { shared: sharedList.length, trips: tripList.length };
      saveAuthState();
    }
    return { sharedRestored, tripsRestored };
  }

  let activeModalOnClose = null;
  function closeModal() {
    if (!activeModal) return;
    const m = activeModal;
    const onClose = activeModalOnClose;
    activeModal = null;
    activeModalOnClose = null;
    try { m.remove(); } catch {}
    app.unlockOverlay?.();
    if (typeof onClose === 'function') {
      try { onClose(); } catch {}
    }
  }

  function openModal(title, bodyHtml, { onClose } = {}) {
    closeModal();
    const featDlg = $('featuresDialog');
    if (featDlg?.open) {
      try { featDlg.close(); } catch {}
    }
    const backdrop = document.createElement('div');
    backdrop.className = 'ios-modal-backdrop';
    backdrop.id = 'googleAuthModalBackdrop';
    backdrop.style.cssText = 'position:fixed;inset:0;z-index:26000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,0.52);';
    backdrop.innerHTML = `
      <div class="ios-modal-card" style="width:min(420px,100%);max-height:85vh;overflow:auto;border-radius:20px;padding:18px 18px 20px;background:var(--ios-surface);color:var(--ios-text-primary);border:1px solid var(--ios-border);box-shadow:0 20px 50px rgba(0,0,0,0.32);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;">
          <h3 style="margin:0;font-size:17px;font-weight:700;color:var(--ios-text-primary);">${esc(title)}</h3>
          <button type="button" id="gAuthModalClose" aria-label="關閉" style="border:none;background:var(--ios-surface-elevated);color:var(--ios-text-primary);width:30px;height:30px;border-radius:50%;cursor:pointer;font-size:14px;">✕</button>
        </div>
        <div id="gAuthModalBody" style="color:var(--ios-text-primary);">${bodyHtml}</div>
      </div>`;
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });
    document.body.appendChild(backdrop);
    activeModal = backdrop;
    activeModalOnClose = typeof onClose === 'function' ? onClose : null;
    app.lockOverlay?.();
    $('gAuthModalClose')?.addEventListener('click', closeModal);
    return backdrop;
  }

  function showFirstSyncConflictModal(localSnap, cloudSnap, cloudRevision) {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      const localCount = (localSnap.items?.length || 0) + (localSnap.archivedItems?.length || 0);
      const cloudCount = (cloudSnap.items?.length || 0) + (cloudSnap.archivedItems?.length || 0);
      openModal(
        '發現本機與雲端皆有資料',
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.5;opacity:0.9;">
          此裝置目前有 <strong>${localCount}</strong> 筆資料，Google 帳號雲端有 <strong>${cloudCount}</strong> 筆資料。請選擇首次同步方式：
        </p>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <button type="button" id="gSyncMerge" style="padding:12px 14px;border-radius:12px;border:none;background:#0a84ff;color:#fff;font-weight:600;cursor:pointer;text-align:left;">
            合併兩邊資料（建議）<div style="font-size:12px;opacity:0.9;font-weight:400;margin-top:2px;">保留本機與雲端所有物品，同識別碼以雲端為主</div>
          </button>
          <button type="button" id="gSyncUseLocal" style="padding:12px 14px;border-radius:12px;border:1px solid rgba(128,128,128,0.35);background:transparent;color:inherit;font-weight:600;cursor:pointer;text-align:left;">
            以本機覆蓋雲端<div style="font-size:12px;opacity:0.75;font-weight:400;margin-top:2px;">將此裝置的物品與設定上傳覆蓋雲端</div>
          </button>
          <button type="button" id="gSyncUseCloud" style="padding:12px 14px;border-radius:12px;border:1px solid rgba(128,128,128,0.35);background:transparent;color:inherit;font-weight:600;cursor:pointer;text-align:left;">
            以雲端覆蓋本機<div style="font-size:12px;opacity:0.75;font-weight:400;margin-top:2px;">下載帳號雲端資料與設定取代本機</div>
          </button>
        </div>`,
        { onClose: () => settle('cancelled') }
      );
      const finish = async (choice) => {
        activeModalOnClose = null;
        closeModal();
        try {
          if (choice === 'merge') {
            const merged = L.mergeSnapshots(localSnap, cloudSnap);
            await applyRemotePersonalSnapshot(merged);
            await pushPersonalSnapshot(cloudRevision, merged);
            app.toast?.('已合併本機與雲端資料');
          } else if (choice === 'local') {
            await pushPersonalSnapshot(cloudRevision, localSnap);
            app.toast?.('已將本機資料同步至雲端');
          } else if (choice === 'cloud') {
            await applyRemotePersonalSnapshot(cloudSnap);
            if (authState) {
              authState.personalRevision = cloudRevision;
              authState.lastSyncedAt = Date.now();
              saveAuthState();
            }
            app.toast?.('已下載雲端資料至本機');
          }
          settle(choice);
        } catch (err) {
          app.toast?.(err?.message || '首次同步失敗，本機資料已保留');
          settle('error');
        }
      };
      $('gSyncMerge')?.addEventListener('click', () => finish('merge'));
      $('gSyncUseLocal')?.addEventListener('click', () => finish('local'));
      $('gSyncUseCloud')?.addEventListener('click', () => finish('cloud'));
    });
  }

  async function runInitialLoginSync() {
    const features = app.features110?.();
    if (!features || !isSignedIn()) return;
    const remoteRes = await apiFetch('/api/account/sync');
    if (!remoteRes.ok) throw new Error(remoteRes.data?.message || '無法讀取雲端帳號資料');
    const remoteRev = remoteRes.data?.revision || 0;
    const remoteSnap = remoteRes.data?.snapshot || null;
    const localSnap = features.snapshot();
    const hasLocal = snapshotHasContent(localSnap);
    const hasCloud = snapshotHasContent(remoteSnap);

    if (!hasCloud && remoteRev === 0) {
      await pushPersonalSnapshot(0, localSnap);
      app.toast?.('Google 帳號已登入，本機資料與設定已備份至雲端');
    } else if (!hasLocal && hasCloud) {
      await applyRemotePersonalSnapshot(remoteSnap);
      if (authState) {
        authState.personalRevision = remoteRev;
        authState.lastSyncedAt = remoteRes.data?.updatedAt || Date.now();
        saveAuthState();
      }
      app.toast?.('Google 帳號已登入，已自動還原雲端物品與設定');
    } else if (hasLocal && hasCloud) {
      await showFirstSyncConflictModal(localSnap, remoteSnap, remoteRev);
    } else {
      await pushPersonalSnapshot(remoteRev, localSnap);
    }

    const restored = await syncBoundSpacesBidirectional();
    if (restored.sharedRestored || restored.tripsRestored > 0) {
      const parts = [];
      if (restored.sharedRestored) parts.push('共享空間');
      if (restored.tripsRestored > 0) parts.push(`${restored.tripsRestored} 個旅遊行程`);
      app.toast?.(`已從 Google 帳號自動還原：${parts.join('、')}`);
    }
  }

  async function syncPersonalNow({ silent = false } = {}) {
    if (!isSignedIn() || applyingRemote || !navigator.onLine) return false;
    if (syncInFlight) return syncInFlight;
    syncInFlight = (async () => {
      try {
        const expectedRev = Number.isSafeInteger(authState?.personalRevision) ? authState.personalRevision : 0;
        const result = await pushPersonalSnapshot(expectedRev);
        if (result?.conflict && result.snapshot) {
          const features = app.features110?.();
          const localSnap = features.snapshot();
          const merged = L.mergeSnapshots(localSnap, result.snapshot);
          await applyRemotePersonalSnapshot(merged);
          await pushPersonalSnapshot(result.revision, merged);
        }
        await syncBoundSpacesBidirectional();
        if (!silent) app.toast?.('已同步至 Google 帳號雲端');
        return true;
      } catch (err) {
        if (!silent) app.toast?.(err?.message || '雲端同步失敗，資料仍保留於本機');
        return false;
      } finally {
        syncInFlight = null;
      }
    })();
    return syncInFlight;
  }

  async function pullPersonalIfNewer() {
    if (!isSignedIn() || applyingRemote || syncInFlight || !navigator.onLine) return;
    try {
      const res = await apiFetch('/api/account/sync');
      if (!res.ok || !res.data?.snapshot) return;
      const remoteRev = res.data.revision || 0;
      const localRev = Number.isSafeInteger(authState?.personalRevision) ? authState.personalRevision : 0;
      if (remoteRev > localRev) {
        await applyRemotePersonalSnapshot(res.data.snapshot);
        if (authState) {
          authState.personalRevision = remoteRev;
          authState.lastSyncedAt = res.data.updatedAt || Date.now();
          saveAuthState();
        }
      }
      await syncBoundSpacesBidirectional();
    } catch {}
  }

  function schedulePersonalSync() {
    if (!isSignedIn() || applyingRemote) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncPersonalNow({ silent: true });
    }, 2500);
  }

  async function exchangeGoogleIdToken(idToken) {
    const res = await apiFetch('/api/auth/google', {
      method: 'POST',
      auth: false,
      body: { idToken }
    });
    if (!res.ok || !res.data?.sessionToken || !res.data?.user) {
      throw new Error(res.data?.message || 'Google 登入驗證失敗');
    }
    authState = {
      sessionToken: res.data.sessionToken,
      expiresAt: res.data.expiresAt,
      user: res.data.user,
      personalRevision: 0,
      lastSyncedAt: null,
      boundCounts: { shared: 0, trips: 0 }
    };
    saveAuthState();
    app.features110?.()?.ensureDefaultEditorFromGoogle?.(authState.user);
    await runInitialLoginSync();
    refreshInbox({ force: true, silent: true }).catch(() => {});
  }

  function loadGoogleGisScript() {
    if (window.google?.accounts?.id) return Promise.resolve();
    if (gisLoadPromise) return gisLoadPromise;
    gisLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        gisLoadPromise = null;
        reject(new Error('無法載入 Google 登入元件，請檢查網路連線'));
      };
      document.head.appendChild(script);
    });
    return gisLoadPromise;
  }

  async function signInNativeAndroid() {
    const plugin = window.Capacitor?.Plugins?.GoogleAuth;
    if (!plugin?.signIn) {
      throw new Error('尚未載入 Android 原生 Google 登入插件，請重新打包安裝最新版 APK');
    }
    const res = await plugin.signIn({ serverClientId: GOOGLE_WEB_CLIENT_ID });
    if (!res?.idToken) throw new Error('未取得 Google 登入憑證');
    await exchangeGoogleIdToken(res.idToken);
  }

  function openLoginModal() {
    if (window.Capacitor?.isNativePlatform?.()) {
      openModal(
        'Google 帳號登入',
        `<p style="margin:0 0 14px;font-size:14px;line-height:1.5;opacity:0.88;">
          登入後可跨裝置自動同步本機物品、所有偏好與通知設定，以及綁定共享空間與旅遊行程空間。未登入仍可單機使用。
        </p>
        <button type="button" id="gNativeSignInBtn" style="width:100%;padding:12px 16px;border-radius:12px;border:none;background:#0a84ff;color:#fff;font-size:15px;font-weight:600;cursor:pointer;">使用 Google 帳號登入</button>
        <p id="gAuthErr" style="margin:10px 0 0;font-size:13px;color:#ff453a;"></p>`
      );
      $('gNativeSignInBtn')?.addEventListener('click', async () => {
        const btn = $('gNativeSignInBtn');
        const errEl = $('gAuthErr');
        if (btn) { btn.disabled = true; btn.textContent = '登入中…'; }
        if (errEl) errEl.textContent = '';
        try {
          await signInNativeAndroid();
          closeModal();
        } catch (err) {
          if (errEl) errEl.textContent = err?.message || 'Google 登入已取消或失敗';
          if (btn) { btn.disabled = false; btn.textContent = '使用 Google 帳號登入'; }
        }
      });
      return;
    }

    openModal(
      'Google 帳號登入',
      `<p style="margin:0 0 14px;font-size:14px;line-height:1.5;opacity:0.88;">
        登入後可跨裝置自動同步本機物品、全部偏好設定、共享空間與旅遊行程。未登入仍可正常使用本機與舊邀請碼。
      </p>
      <div id="gWebBtnHost" style="display:flex;justify-content:center;min-height:46px;align-items:center;">載入 Google 登入按鈕中…</div>
      <p id="gAuthErr" style="margin:10px 0 0;font-size:13px;color:#ff453a;"></p>`
    );

    loadGoogleGisScript()
      .then(() => {
        const host = $('gWebBtnHost');
        if (!host || !window.google?.accounts?.id) return;
        host.innerHTML = '';
        window.google.accounts.id.initialize({
          client_id: GOOGLE_WEB_CLIENT_ID,
          callback: async (response) => {
            const errEl = $('gAuthErr');
            if (!response?.credential) {
              if (errEl) errEl.textContent = '未收到 Google 登入憑證';
              return;
            }
            host.textContent = '驗證並同步中…';
            try {
              await exchangeGoogleIdToken(response.credential);
              closeModal();
            } catch (err) {
              if (errEl) errEl.textContent = err?.message || '登入失敗，請稍後再試';
              host.textContent = '';
              window.google.accounts.id.renderButton(host, { theme: 'outline', size: 'large', width: 280, text: 'signin_with', locale: 'zh_TW' });
            }
          }
        });
        window.google.accounts.id.renderButton(host, {
          theme: 'outline',
          size: 'large',
          width: 280,
          text: 'signin_with',
          locale: 'zh_TW'
        });
      })
      .catch((err) => {
        const host = $('gWebBtnHost');
        const errEl = $('gAuthErr');
        if (host) host.textContent = '';
        if (errEl) errEl.textContent = err?.message || '無法載入 Google 登入元件';
      });
  }

  function openAccountModal() {
    if (!isSignedIn()) {
      openLoginModal();
      return;
    }
    const u = authState.user;
    const avatarHtml = u.picture
      ? `<img src="${esc(u.picture)}" alt="" referrerpolicy="no-referrer" style="width:44px;height:44px;border-radius:50%;object-fit:cover;">`
      : `<div style="width:44px;height:44px;border-radius:50%;background:#0a84ff;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:18px;">${esc((u.name || u.email || 'G')[0])}</div>`;
    const sharedCount = authState.boundCounts?.shared ?? 0;
    const tripsCount = authState.boundCounts?.trips ?? 0;

    openModal(
      'Google 帳號與雲端同步',
      `<div style="display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:14px;background:var(--ios-surface-elevated);border:1px solid var(--ios-border);margin-bottom:14px;">
        ${avatarHtml}
        <div style="min-width:0;flex:1;">
          <div style="font-weight:700;font-size:15px;color:var(--ios-text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(u.name || 'Google 使用者')}</div>
          <div style="font-size:12px;color:var(--ios-text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(u.email || '')}</div>
        </div>
      </div>
      <div style="font-size:13px;color:var(--ios-text-secondary);line-height:1.65;margin-bottom:14px;">
        <div>上次個人同步：<strong style="color:var(--ios-text-primary);">${esc(formatTime(authState.lastSyncedAt))}</strong></div>
        <div>已綁定雲端空間：共享空間 <strong style="color:var(--ios-text-primary);">${sharedCount}</strong> 個・旅遊行程 <strong style="color:var(--ios-text-primary);">${tripsCount}</strong> 個</div>
      </div>
      <div style="display:flex;flex-direction:column;gap:10px;">
        <button type="button" id="gSyncNowBtn" style="padding:11px 14px;border-radius:12px;border:none;background:#0a84ff;color:#fff;font-weight:600;cursor:pointer;">立即同步個人資料與空間</button>
        <button type="button" id="gLogoutBtn" style="padding:11px 14px;border-radius:12px;border:1px solid rgba(255,69,58,0.55);background:transparent;color:#d9382e;font-weight:600;cursor:pointer;">登出 Google 帳號（保留本機資料）</button>
      </div>
      <p id="gAcctStatus" style="margin:10px 0 0;font-size:12px;color:var(--ios-text-secondary);"></p>`
    );

    $('gSyncNowBtn')?.addEventListener('click', async () => {
      const btn = $('gSyncNowBtn');
      if (btn) { btn.disabled = true; btn.textContent = '同步中…'; }
      await syncPersonalNow({ silent: false });
      closeModal();
    });

    $('gLogoutBtn')?.addEventListener('click', async () => {
      await logout();
      closeModal();
    });
  }

  async function logout() {
    clearTimeout(syncTimer);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', auth: false });
    } catch {}
    try {
      if (window.Capacitor?.isNativePlatform?.() && window.Capacitor?.Plugins?.GoogleAuth?.signOut) {
        await window.Capacitor.Plugins.GoogleAuth.signOut();
      }
    } catch {}
    authState = null;
    clearInboxState();
    saveAuthState();
    app.toast?.('已登出 Google 帳號，本機資料已完整保留');
  }

  function renderHeaderAvatarButton() {
    const btn = $('btnOpenSettings');
    if (!btn) return;
    if (isSignedIn()) {
      const u = authState.user || {};
      const initial = (u.name || u.email || 'G').trim().charAt(0).toUpperCase() || 'G';
      const label = u.name || u.email ? `設定與帳號（${u.name || u.email}）` : '設定與帳號';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.classList.add('has-google-avatar');
      const setFallback = () => {
        btn.innerHTML = `<span class="header-settings-avatar header-settings-avatar-fallback" aria-hidden="true">${esc(initial)}</span>`;
      };
      if (u.picture) {
        const img = document.createElement('img');
        img.className = 'header-settings-avatar';
        img.src = u.picture;
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', setFallback, { once: true });
        btn.innerHTML = '';
        btn.appendChild(img);
      } else {
        setFallback();
      }
    } else {
      btn.title = '設定與帳號';
      btn.setAttribute('aria-label', '設定與帳號');
      btn.classList.remove('has-google-avatar');
      btn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"></circle><path d="M4 20c1.5-4 5-6 8-6s6.5 2 8 6"></path></svg>`;
    }
  }

  function renderSettingsRow() {
    let row = $('googleAccountSettingsRow');
    if (!row) {
      const anchor =
        document.querySelector('#settingsModal .ios-settings-list .settings-group') ||
        document.querySelector('#settingsModal .feature-settings');
      if (!anchor) {
        renderHeaderAvatarButton();
        return;
      }
      row = document.createElement('button');
      row.type = 'button';
      row.id = 'googleAccountSettingsRow';
      row.className = 'settings-row-btn';
      row.addEventListener('click', openAccountModal);
      anchor.prepend(row);
    } else {
      const firstGroup = document.querySelector('#settingsModal .ios-settings-list .settings-group');
      if (firstGroup && firstGroup.firstElementChild !== row) {
        firstGroup.prepend(row);
      }
    }
    if (isSignedIn()) {
      const u = authState.user;
      const iconHtml = u.picture
        ? `<img src="${esc(u.picture)}" alt="" referrerpolicy="no-referrer" style="width:26px;height:26px;border-radius:50%;object-fit:cover;">`
        : `<svg class="app-ui-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-4 5-6 8-6s6.5 2 8 6"/></svg>`;
      row.innerHTML = `<span class="settings-icon" aria-hidden="true">${iconHtml}</span><span class="settings-info"><span class="settings-title">${esc(u.name || 'Google 帳號')}</span><span class="settings-desc">${esc(u.email || '已登入')}・${esc(formatTime(authState.lastSyncedAt))}</span></span><span class="settings-row-actions"><span class="settings-chevron" aria-hidden="true">›</span></span>`;
    } else {
      row.innerHTML = `<span class="settings-icon" aria-hidden="true"><svg class="app-ui-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-4 5-6 8-6s6.5 2 8 6"/></svg></span><span class="settings-info"><span class="settings-title">Google 帳號登入</span><span class="settings-desc">同步本機物品、設定、共享與旅程空間</span></span><span class="settings-row-actions"><span class="settings-chevron" aria-hidden="true">›</span></span>`;
    }
    renderHeaderAvatarButton();
    renderFriendsSettingsRow();
    renderFriendsBadgesAndBanner();
  }

  // ============================================================================
  // 2.3 好友與邀請系統（6 碼好友碼、雙方確認、一鍵邀請、Android 友善動畫）
  // ============================================================================
  const INBOX_STORE_KEY = 'lifespan_google_inbox_v1';
  const INBOX_THROTTLE_MS = 30000;
  let inboxState = loadInboxState();
  let inboxInFlight = null;
  let activeFriendsModal = null;
  let friendsModalTab = 'friends';
  const sessionSentInvites = new Set();

  function emptyInbox() {
    return {
      sub: authState?.user?.sub || '',
      friendCode: authState?.user?.friendCode || '',
      friends: [],
      friendRequests: { incoming: [], outgoing: [] },
      invitations: [],
      loadedAt: 0
    };
  }

  function loadInboxState() {
    if (!authState?.user?.sub) return emptyInbox();
    try {
      const raw = localStorage.getItem(INBOX_STORE_KEY);
      if (!raw) return emptyInbox();
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.sub !== authState.user.sub) return emptyInbox();
      return {
        sub: parsed.sub,
        friendCode: String(parsed.friendCode || authState.user.friendCode || ''),
        friends: Array.isArray(parsed.friends) ? parsed.friends : [],
        friendRequests: {
          incoming: Array.isArray(parsed.friendRequests?.incoming) ? parsed.friendRequests.incoming : [],
          outgoing: Array.isArray(parsed.friendRequests?.outgoing) ? parsed.friendRequests.outgoing : []
        },
        invitations: Array.isArray(parsed.invitations) ? parsed.invitations : [],
        loadedAt: Number(parsed.loadedAt || 0)
      };
    } catch {
      return emptyInbox();
    }
  }

  function saveInboxState() {
    try {
      if (!authState?.user?.sub) {
        localStorage.removeItem(INBOX_STORE_KEY);
      } else {
        inboxState.sub = authState.user.sub;
        localStorage.setItem(INBOX_STORE_KEY, JSON.stringify(inboxState));
      }
    } catch {}
    try { document.dispatchEvent(new CustomEvent('expiry-inbox-updated')); } catch {}
  }

  function clearInboxState() {
    inboxState = emptyInbox();
    inboxState.sub = '';
    inboxState.friendCode = '';
    sessionSentInvites.clear();
    try { localStorage.removeItem(INBOX_STORE_KEY); } catch {}
    closeFriendsModal(true);
    renderFriendsSettingsRow();
    renderFriendsBadgesAndBanner();
  }

  function getPendingInboxCount() {
    if (!isSignedIn()) return 0;
    return (inboxState.friendRequests?.incoming?.length || 0) + (inboxState.invitations?.length || 0);
  }

  async function copyTextWithFallback(text) {
    const clean = String(text ?? '');
    if (!clean) return false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(clean);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = clean;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, clean.length);
      const ok = document.execCommand('copy');
      ta.remove();
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  function bindPressableFeedback(root) {
    if (!root || root.dataset.friendsPressBound === '1') return;
    root.dataset.friendsPressBound = '1';
    let pressedEl = null;
    const clear = () => {
      if (pressedEl) {
        pressedEl.classList.remove('is-pressed');
        pressedEl = null;
      }
    };
    root.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      const target = e.target?.closest?.('.friends-pressable');
      if (!target || target.disabled) return;
      clear();
      pressedEl = target;
      target.classList.add('is-pressed');
    }, { passive: true });
    root.addEventListener('pointerup', clear, { passive: true });
    root.addEventListener('pointercancel', clear, { passive: true });
    root.addEventListener('pointerleave', clear, { passive: true });
  }

  function createAvatarEl(name, picture) {
    const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
    if (picture && /^https:\/\//.test(picture)) {
      const img = document.createElement('img');
      img.className = 'friends-avatar';
      img.src = picture;
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => {
        const fb = document.createElement('span');
        fb.className = 'friends-avatar';
        fb.setAttribute('aria-hidden', 'true');
        fb.textContent = initial;
        img.replaceWith(fb);
      }, { once: true });
      return img;
    }
    const span = document.createElement('span');
    span.className = 'friends-avatar';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = initial;
    return span;
  }

  function collapseAndRemove(wrapperEl, onDone) {
    if (!wrapperEl || !wrapperEl.isConnected) {
      onDone?.();
      return;
    }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced) {
      wrapperEl.remove();
      onDone?.();
      return;
    }
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      wrapperEl.remove();
      onDone?.();
    };
    wrapperEl.addEventListener('transitionend', (e) => {
      if (e.target === wrapperEl) finish();
    }, { once: true });
    requestAnimationFrame(() => wrapperEl.classList.add('is-removing'));
    setTimeout(finish, 240);
  }

  async function refreshInbox({ force = false, silent = true } = {}) {
    if (!isSignedIn()) {
      clearInboxState();
      return inboxState;
    }
    if (!navigator.onLine) {
      if (!silent) app.toast?.('目前離線，連線後將自動更新好友與邀請');
      return inboxState;
    }
    if (!force && inboxState.loadedAt && Date.now() - inboxState.loadedAt < INBOX_THROTTLE_MS) {
      return inboxState;
    }
    if (inboxInFlight) return inboxInFlight;
    inboxInFlight = (async () => {
      try {
        const res = await apiFetch('/api/account/inbox');
        if (!res.ok) {
          if (!silent) app.toast?.(res.data?.message || '讀取好友與邀請失敗');
          return inboxState;
        }
        inboxState = {
          sub: authState?.user?.sub || '',
          friendCode: res.data?.friendCode || inboxState.friendCode || '',
          friends: Array.isArray(res.data?.friends) ? res.data.friends : [],
          friendRequests: {
            incoming: Array.isArray(res.data?.friendRequests?.incoming) ? res.data.friendRequests.incoming : [],
            outgoing: Array.isArray(res.data?.friendRequests?.outgoing) ? res.data.friendRequests.outgoing : []
          },
          invitations: Array.isArray(res.data?.invitations) ? res.data.invitations : [],
          loadedAt: Date.now()
        };
        if (authState?.user && inboxState.friendCode) {
          authState.user.friendCode = inboxState.friendCode;
        }
        saveInboxState();
        renderFriendsBadgesAndBanner();
        renderFriendsSettingsRow();
        if (activeFriendsModal) renderFriendsModalBody();
        return inboxState;
      } catch (err) {
        if (!silent) app.toast?.(err?.message || '目前無法連線至伺服器');
        return inboxState;
      } finally {
        inboxInFlight = null;
      }
    })();
    return inboxInFlight;
  }

  function renderFriendsBadgesAndBanner() {
    const pending = getPendingInboxCount();
    const badge = $('sharedFriendsBadge');
    const dockDot = $('dockSharedInviteDot');
    const bannerWrap = $('sharedInviteBannerWrap');
    const bannerTitle = $('sharedInviteBannerTitle');
    const bannerSub = $('sharedInviteBannerSub');

    if (badge) {
      if (pending > 0) {
        badge.textContent = pending > 99 ? '99+' : String(pending);
        badge.hidden = false;
      } else {
        badge.hidden = true;
      }
    }
    if (dockDot) {
      dockDot.hidden = pending <= 0;
    }
    if (bannerWrap) {
      if (pending > 0) {
        const inv = inboxState.invitations?.[0];
        const req = inboxState.friendRequests?.incoming?.[0];
        if (inv) {
          const kindLabel = inv.kind === 'trip' ? '旅遊行程' : '共享空間';
          const namePart = inv.spaceName ? `《${inv.spaceName}》` : '';
          if (bannerTitle) bannerTitle.textContent = `${inv.fromName || '好友'} 邀請你加入${kindLabel}${namePart}`;
          if (bannerSub) bannerSub.textContent = pending > 1 ? `另有 ${pending - 1} 則待處理通知・點擊查看` : '點擊查看並一鍵加入';
        } else if (req) {
          if (bannerTitle) bannerTitle.textContent = `${req.name || req.email || '新朋友'} 想加你為好友`;
          if (bannerSub) bannerSub.textContent = pending > 1 ? `共 ${pending} 則待處理邀請・點擊查看` : '點擊確認是否同意';
        }
        if (bannerWrap.hidden) {
          bannerWrap.hidden = false;
          requestAnimationFrame(() => bannerWrap.classList.remove('is-collapsed'));
        } else {
          bannerWrap.classList.remove('is-collapsed');
        }
      } else if (!bannerWrap.hidden) {
        bannerWrap.classList.add('is-collapsed');
        setTimeout(() => {
          if (getPendingInboxCount() <= 0) bannerWrap.hidden = true;
        }, 230);
      }
    }
  }

  function renderFriendsSettingsRow() {
    const acctRow = $('googleAccountSettingsRow');
    if (!acctRow) return;
    let row = $('googleFriendsSettingsRow');
    if (!row) {
      row = document.createElement('button');
      row.type = 'button';
      row.id = 'googleFriendsSettingsRow';
      row.className = 'settings-row-btn';
      row.addEventListener('click', () => {
        if (!isSignedIn()) {
          app.toast?.('請先登入 Google 帳號以使用好友功能');
          openAccountModal();
          return;
        }
        openFriendsModal({ initialTab: getPendingInboxCount() > 0 ? 'invites' : 'friends' });
      });
      acctRow.after(row);
    }
    const pending = getPendingInboxCount();
    const fCount = inboxState.friends?.length || 0;
    const desc = isSignedIn()
      ? (pending > 0 ? `${fCount} 位好友・${pending} 則待處理邀請` : `${fCount} 位好友${inboxState.friendCode ? `・好友碼 ${inboxState.friendCode}` : ''}`)
      : '登入 Google 後可加好友並一鍵邀請共享或旅遊';
    const badgeHtml = pending > 0 ? `<span class="friends-badge-count" style="margin-right:6px;">${pending > 99 ? '99+' : pending}</span>` : '';
    row.innerHTML = `<span class="settings-icon" aria-hidden="true"><svg class="app-ui-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg></span><span class="settings-info"><span class="settings-title">好友與邀請管理</span><span class="settings-desc">${esc(desc)}</span></span><span class="settings-row-actions">${badgeHtml}<span class="settings-chevron" aria-hidden="true">›</span></span>`;
  }

  let friendsEscHandler = null;
  function closeFriendsModal(immediate = false) {
    if (!activeFriendsModal) return;
    const backdrop = activeFriendsModal;
    activeFriendsModal = null;
    if (friendsEscHandler) {
      document.removeEventListener('keydown', friendsEscHandler);
      friendsEscHandler = null;
    }
    const reduced = immediate || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced) {
      window.SheetGestures?.destroy?.(backdrop);
      try { backdrop.remove(); } catch {}
      app.unlockOverlay?.();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.SheetGestures?.destroy?.(backdrop);
      try { backdrop.remove(); } catch {}
      app.unlockOverlay?.();
    };
    const card = backdrop.querySelector('.friends-modal-card');
    if (card && card.classList.contains('sheet-gesture-controlled')) {
      card.style.transition = 'transform 160ms cubic-bezier(0.32, 0.72, 0, 1), opacity 160ms ease';
      card.style.transform = 'translateY(100%)';
      card.style.opacity = '0';
    }
    backdrop.classList.add('modal-closing');
    backdrop.classList.remove('is-open');
    card?.addEventListener('transitionend', (e) => {
      if (e.target === card) finish();
    }, { once: true });
    setTimeout(finish, 210);
  }

  async function acceptSpaceInvitation(inv) {
    const features = app.features110?.();
    const tripsApi = app.trips?.();

    if (inv.kind === 'shared' && features?.sharedConnected?.()) {
      const current = features.getSharedConnection?.();
      if (current?.id && current.id !== inv.spaceId) {
        const okSwitch = confirm('你目前已連接其他共享空間，要立即切換到這個新的共享空間嗎？（原本的空間仍保留在你的 Google 帳號清單中，隨時可切回）');
        if (!okSwitch) return { cancelled: true };
        try { await features.sync?.(true); } catch {}
      }
    }

    const res = await apiFetch(`/api/account/invites/${encodeURIComponent(inv.inviteId)}/respond`, {
      method: 'POST',
      body: { action: 'accept' }
    });
    if (!res.ok) {
      throw new Error(res.data?.message || '無法接受此邀請');
    }
    const space = res.data?.space;
    if (!space) return { ok: true };

    if (inv.kind === 'trip') {
      const restored = await tripsApi?.restoreTripSpacesFromAccount?.([space]);
      if (!restored) {
        await removeSpaceBinding('trip', space.id);
        throw new Error('此旅程邀請已失效、邀請碼已更新或行程已刪除');
      }
      app.toast?.(`已加入旅遊行程「${space.name || '共享旅程'}」`);
      return { ok: true };
    }

    const ok = await features?.restoreSharedFromAccount?.(space, { force: true });
    if (!ok) {
      await removeSpaceBinding('shared', space.id);
      throw new Error('此共享空間邀請已失效、邀請碼已更新或空間已刪除');
    }
    app.toast?.(`已加入並切換至共享空間${space.name ? `「${space.name}」` : ''}`);
    return { ok: true };
  }

  function renderFriendsModalBody() {
    const backdrop = activeFriendsModal;
    if (!backdrop) return;
    const scroll = backdrop.querySelector('#friendsModalScroll');
    if (!scroll) return;

    const friends = inboxState.friends || [];
    const incoming = inboxState.friendRequests?.incoming || [];
    const outgoing = inboxState.friendRequests?.outgoing || [];
    const invitations = inboxState.invitations || [];
    const pendingCount = incoming.length + invitations.length;
    const code = inboxState.friendCode || '------';

    const segBar = backdrop.querySelector('#friendsSegBar');
    if (segBar) {
      segBar.dataset.active = friendsModalTab;
      const btnF = segBar.querySelector('[data-tab="friends"]');
      const btnI = segBar.querySelector('[data-tab="invites"]');
      if (btnF) {
        btnF.classList.toggle('is-active', friendsModalTab === 'friends');
        btnF.innerHTML = `好友名單 (${friends.length})`;
      }
      if (btnI) {
        btnI.classList.toggle('is-active', friendsModalTab === 'invites');
        btnI.innerHTML = `收到的邀請${pendingCount > 0 ? ` <span class="friends-badge-count">${pendingCount}</span>` : ''}`;
      }
    }

    const codeEl = backdrop.querySelector('#friendsMyCodeVal');
    if (codeEl) codeEl.textContent = code;

    const stage = backdrop.querySelector('#friendsPanelStage');
    if (!stage) return;

    const newStage = document.createElement('div');
    newStage.id = 'friendsPanelStage';
    newStage.className = 'friends-panel-stage';

    if (friendsModalTab === 'friends') {
      if (!friends.length) {
        newStage.innerHTML = `<div class="friends-empty-box">目前還沒有好友。<br>把你的 6 碼好友碼傳給朋友，或在上方輸入對方的 6 碼好友碼即可送出請求。</div>`;
      } else {
        friends.forEach((f) => {
          const wrap = document.createElement('div');
          wrap.className = 'friends-item-collapse';
          const inner = document.createElement('div');
          inner.className = 'friends-item-collapse-inner';
          const card = document.createElement('div');
          card.className = 'friends-card friends-pressable';
          const row = document.createElement('div');
          row.className = 'friends-card-row';
          row.appendChild(createAvatarEl(f.name || f.email, f.picture));
          const meta = document.createElement('div');
          meta.className = 'friends-meta';
          meta.innerHTML = `<div class="friends-name">${esc(f.name || f.email || '好友')}</div><div class="friends-sub">${esc(f.email || '')}${f.friendCode ? ` · ${esc(f.friendCode)}` : ''}</div>`;
          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'friends-btn-danger friends-pressable';
          rmBtn.textContent = '解除好友';
          rmBtn.addEventListener('click', async () => {
            if (!confirm(`確定要解除與「${f.name || f.email || '此好友'}」的好友關係嗎？`)) return;
            rmBtn.disabled = true;
            rmBtn.textContent = '處理中…';
            try {
              const res = await apiFetch(`/api/account/friends/${encodeURIComponent(f.sub)}`, { method: 'DELETE' });
              if (!res.ok) throw new Error(res.data?.message || '解除好友失敗');
              inboxState.friends = (inboxState.friends || []).filter((x) => x.sub !== f.sub);
              saveInboxState();
              renderFriendsSettingsRow();
              collapseAndRemove(wrap, () => renderFriendsModalBody());
              app.toast?.('已解除好友');
            } catch (err) {
              rmBtn.disabled = false;
              rmBtn.textContent = '解除好友';
              app.toast?.(err?.message || '解除好友失敗');
            }
          });
          row.append(meta, rmBtn);
          card.appendChild(row);
          inner.appendChild(card);
          wrap.appendChild(inner);
          newStage.appendChild(wrap);
        });
      }
    } else {
      if (!incoming.length && !invitations.length && !outgoing.length) {
        newStage.innerHTML = `<div class="friends-empty-box">目前沒有待處理的好友請求或空間／旅遊邀請。</div>`;
      } else {
        if (invitations.length) {
          const h = document.createElement('div');
          h.className = 'friends-section-title';
          h.textContent = `空間與旅遊邀請（${invitations.length}）`;
          newStage.appendChild(h);
          invitations.forEach((inv) => {
            const wrap = document.createElement('div');
            wrap.className = 'friends-item-collapse';
            const inner = document.createElement('div');
            inner.className = 'friends-item-collapse-inner';
            const card = document.createElement('div');
            card.className = 'friends-card';
            const row = document.createElement('div');
            row.className = 'friends-card-row';
            row.appendChild(createAvatarEl(inv.fromName, inv.fromPicture));
            const kindText = inv.kind === 'trip' ? '旅遊行程' : '共享空間';
            const meta = document.createElement('div');
            meta.className = 'friends-meta';
            meta.innerHTML = `<div class="friends-name">${esc(inv.fromName || '好友')}</div><div class="friends-sub">邀請加入${kindText}${inv.spaceName ? `《${esc(inv.spaceName)}》` : ''}</div>`;
            row.appendChild(meta);

            const actions = document.createElement('div');
            actions.className = 'friends-card-actions';
            const acceptBtn = document.createElement('button');
            acceptBtn.type = 'button';
            acceptBtn.className = 'friends-btn-primary friends-pressable';
            acceptBtn.textContent = '接受加入';
            const declineBtn = document.createElement('button');
            declineBtn.type = 'button';
            declineBtn.className = 'friends-btn-soft friends-pressable';
            declineBtn.textContent = '略過';

            acceptBtn.addEventListener('click', async () => {
              acceptBtn.disabled = true;
              declineBtn.disabled = true;
              acceptBtn.textContent = '加入中…';
              try {
                const outcome = await acceptSpaceInvitation(inv);
                if (outcome?.cancelled) {
                  acceptBtn.disabled = false;
                  declineBtn.disabled = false;
                  acceptBtn.textContent = '接受加入';
                  return;
                }
                inboxState.invitations = (inboxState.invitations || []).filter((x) => x.inviteId !== inv.inviteId);
                saveInboxState();
                renderFriendsBadgesAndBanner();
                renderFriendsSettingsRow();
                collapseAndRemove(wrap, () => renderFriendsModalBody());
              } catch (err) {
                inboxState.invitations = (inboxState.invitations || []).filter((x) => x.inviteId !== inv.inviteId);
                saveInboxState();
                renderFriendsBadgesAndBanner();
                renderFriendsSettingsRow();
                app.toast?.(err?.message || '無法加入此邀請');
                collapseAndRemove(wrap, () => renderFriendsModalBody());
              }
            });

            declineBtn.addEventListener('click', async () => {
              acceptBtn.disabled = true;
              declineBtn.disabled = true;
              declineBtn.textContent = '處理中…';
              try {
                await apiFetch(`/api/account/invites/${encodeURIComponent(inv.inviteId)}/respond`, {
                  method: 'POST',
                  body: { action: 'decline' }
                });
                inboxState.invitations = (inboxState.invitations || []).filter((x) => x.inviteId !== inv.inviteId);
                saveInboxState();
                renderFriendsBadgesAndBanner();
                renderFriendsSettingsRow();
                collapseAndRemove(wrap, () => renderFriendsModalBody());
              } catch (err) {
                acceptBtn.disabled = false;
                declineBtn.disabled = false;
                declineBtn.textContent = '略過';
                app.toast?.(err?.message || '操作失敗');
              }
            });

            actions.append(acceptBtn, declineBtn);
            card.append(row, actions);
            inner.appendChild(card);
            wrap.appendChild(inner);
            newStage.appendChild(wrap);
          });
        }

        if (incoming.length) {
          const h = document.createElement('div');
          h.className = 'friends-section-title';
          h.textContent = `好友請求（${incoming.length}）`;
          newStage.appendChild(h);
          incoming.forEach((req) => {
            const wrap = document.createElement('div');
            wrap.className = 'friends-item-collapse';
            const inner = document.createElement('div');
            inner.className = 'friends-item-collapse-inner';
            const card = document.createElement('div');
            card.className = 'friends-card';
            const row = document.createElement('div');
            row.className = 'friends-card-row';
            row.appendChild(createAvatarEl(req.name || req.email, req.picture));
            const meta = document.createElement('div');
            meta.className = 'friends-meta';
            meta.innerHTML = `<div class="friends-name">${esc(req.name || req.email || '新朋友')}</div><div class="friends-sub">請求加你為好友${req.email ? ` · ${esc(req.email)}` : ''}</div>`;
            row.appendChild(meta);

            const actions = document.createElement('div');
            actions.className = 'friends-card-actions';
            const okBtn = document.createElement('button');
            okBtn.type = 'button';
            okBtn.className = 'friends-btn-primary friends-pressable';
            okBtn.textContent = '同意';
            const noBtn = document.createElement('button');
            noBtn.type = 'button';
            noBtn.className = 'friends-btn-soft friends-pressable';
            noBtn.textContent = '略過';

            const respond = async (action) => {
              okBtn.disabled = true;
              noBtn.disabled = true;
              (action === 'accept' ? okBtn : noBtn).textContent = '處理中…';
              try {
                const res = await apiFetch('/api/account/friends/respond', {
                  method: 'POST',
                  body: { sub: req.sub, action }
                });
                if (!res.ok) throw new Error(res.data?.message || '處理失敗');
                inboxState.friendRequests.incoming = (inboxState.friendRequests.incoming || []).filter((x) => x.sub !== req.sub);
                if (action === 'accept' && res.data?.friend) {
                  inboxState.friends = [res.data.friend, ...(inboxState.friends || []).filter((x) => x.sub !== req.sub)];
                }
                saveInboxState();
                renderFriendsBadgesAndBanner();
                renderFriendsSettingsRow();
                app.toast?.(action === 'accept' ? `已和 ${req.name || '對方'} 成為好友` : '已略過好友請求');
                collapseAndRemove(wrap, () => renderFriendsModalBody());
              } catch (err) {
                okBtn.disabled = false;
                noBtn.disabled = false;
                okBtn.textContent = '同意';
                noBtn.textContent = '略過';
                app.toast?.(err?.message || '處理失敗');
              }
            };
            okBtn.addEventListener('click', () => respond('accept'));
            noBtn.addEventListener('click', () => respond('decline'));
            actions.append(okBtn, noBtn);
            card.append(row, actions);
            inner.appendChild(card);
            wrap.appendChild(inner);
            newStage.appendChild(wrap);
          });
        }

        if (outgoing.length) {
          const h = document.createElement('div');
          h.className = 'friends-section-title';
          h.textContent = `已送出、待對方確認（${outgoing.length}）`;
          newStage.appendChild(h);
          outgoing.forEach((req) => {
            const wrap = document.createElement('div');
            wrap.className = 'friends-item-collapse';
            const inner = document.createElement('div');
            inner.className = 'friends-item-collapse-inner';
            const card = document.createElement('div');
            card.className = 'friends-card';
            const row = document.createElement('div');
            row.className = 'friends-card-row';
            row.appendChild(createAvatarEl(req.name || req.email, req.picture));
            const meta = document.createElement('div');
            meta.className = 'friends-meta';
            meta.innerHTML = `<div class="friends-name">${esc(req.name || req.email || '對象')}</div><div class="friends-sub">等待對方同意</div>`;
            const cancelBtn = document.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'friends-btn-soft friends-pressable';
            cancelBtn.textContent = '收回';
            cancelBtn.addEventListener('click', async () => {
              cancelBtn.disabled = true;
              cancelBtn.textContent = '收回中…';
              try {
                const res = await apiFetch('/api/account/friends/respond', {
                  method: 'POST',
                  body: { sub: req.sub, action: 'cancel' }
                });
                if (!res.ok) throw new Error(res.data?.message || '收回失敗');
                inboxState.friendRequests.outgoing = (inboxState.friendRequests.outgoing || []).filter((x) => x.sub !== req.sub);
                saveInboxState();
                collapseAndRemove(wrap, () => renderFriendsModalBody());
                app.toast?.('已收回好友請求');
              } catch (err) {
                cancelBtn.disabled = false;
                cancelBtn.textContent = '收回';
                app.toast?.(err?.message || '收回失敗');
              }
            });
            row.append(meta, cancelBtn);
            card.appendChild(row);
            inner.appendChild(card);
            wrap.appendChild(inner);
            newStage.appendChild(wrap);
          });
        }
      }
    }

    stage.replaceWith(newStage);
  }

  function openFriendsModal({ initialTab } = {}) {
    if (!isSignedIn()) {
      app.toast?.('請先登入 Google 帳號以使用好友與一鍵邀請功能');
      openAccountModal();
      return;
    }
    closeModal();
    closeFriendsModal(true);
    const featDlg = $('featuresDialog');
    if (featDlg?.open) {
      try { featDlg.close(); } catch {}
    }
    friendsModalTab = initialTab || (getPendingInboxCount() > 0 ? 'invites' : 'friends');

    const backdrop = document.createElement('div');
    backdrop.className = 'ios-modal-backdrop friends-modal-backdrop';
    backdrop.id = 'friendsHubBackdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', '好友與邀請');
    backdrop.innerHTML = `
      <div class="ios-modal-card friends-modal-card">
        <div class="sheet-drag-handle" style="margin: 10px auto 4px;"></div>
        <div class="ios-modal-header">
          <h2>好友與邀請</h2>
          <button type="button" id="friendsModalClose" class="friends-btn-close friends-pressable" aria-label="關閉">✕</button>
        </div>
        <div class="ios-modal-scroll" id="friendsModalScroll">
          <div class="friends-seg-bar" id="friendsSegBar" data-active="${friendsModalTab}">
            <span class="friends-seg-pill" aria-hidden="true"></span>
            <button type="button" class="friends-seg-btn friends-pressable ${friendsModalTab === 'friends' ? 'is-active' : ''}" data-tab="friends">好友名單</button>
            <button type="button" class="friends-seg-btn friends-pressable ${friendsModalTab === 'invites' ? 'is-active' : ''}" data-tab="invites">收到的邀請</button>
          </div>
          <div class="friends-code-card">
            <div>
              <div class="friends-code-label">我的 6 碼好友碼</div>
              <div class="friends-code-value" id="friendsMyCodeVal">${esc(inboxState.friendCode || '------')}</div>
            </div>
            <button type="button" id="friendsCopyMyCodeBtn" class="friends-btn-soft friends-pressable">複製</button>
          </div>
          <form class="friends-add-form" id="friendsAddForm">
            <input type="text" id="friendsAddInput" class="friends-add-input" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="輸入對方 6 碼好友碼" />
            <button type="submit" id="friendsAddSubmit" class="friends-btn-primary friends-pressable">加好友</button>
          </form>
          <div class="friends-status-msg" id="friendsAddStatus" aria-live="polite"></div>
          <div id="friendsPanelStage" class="friends-panel-stage"></div>
        </div>
      </div>
    `;

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeFriendsModal();
    });
    document.body.appendChild(backdrop);
    activeFriendsModal = backdrop;
    app.lockOverlay?.();
    bindPressableFeedback(backdrop);

    const scrollEl = backdrop.querySelector('#friendsModalScroll');
    window.SheetGestures?.bindSheetDrag?.(backdrop, () => closeFriendsModal(), scrollEl);
    window.SheetGestures?.containModalScroll?.(backdrop, scrollEl);
    friendsEscHandler = (e) => {
      if (e.key === 'Escape') closeFriendsModal();
    };
    document.addEventListener('keydown', friendsEscHandler);

    backdrop.querySelector('#friendsModalClose')?.addEventListener('click', () => closeFriendsModal());
    backdrop.querySelectorAll('.friends-seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.tab === 'invites' ? 'invites' : 'friends';
        if (nextTab === friendsModalTab) return;
        friendsModalTab = nextTab;
        renderFriendsModalBody();
      });
    });

    backdrop.querySelector('#friendsCopyMyCodeBtn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const code = inboxState.friendCode;
      if (!code) {
        app.toast?.('好友碼載入中，請稍候再試');
        return;
      }
      const ok = await copyTextWithFallback(code);
      if (ok) {
        btn.textContent = '已複製 ✓';
        btn.classList.add('friends-btn-copied');
        app.toast?.(`已複製好友碼 ${code}`);
        setTimeout(() => {
          if (btn.isConnected) {
            btn.textContent = '複製';
            btn.classList.remove('friends-btn-copied');
          }
        }, 1400);
      } else {
        app.toast?.(`好友碼：${code}`);
      }
    });

    const FRIEND_CODE_REGEX = /^[A-HJ-NP-Z2-9]{6}$/;
    const cleanFriendCodeInput = (raw) =>
      String(raw ?? '')
        .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
        .replace(/[\s-]+/g, '')
        .toUpperCase();

    const addInputEl = backdrop.querySelector('#friendsAddInput');
    if (addInputEl) {
      addInputEl.addEventListener('input', (e) => {
        if (e.isComposing) return;
        const cleaned = cleanFriendCodeInput(addInputEl.value).slice(0, 6);
        if (addInputEl.value !== cleaned) {
          addInputEl.value = cleaned;
        }
      });
    }

    backdrop.querySelector('#friendsAddForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = backdrop.querySelector('#friendsAddInput');
      const submitBtn = backdrop.querySelector('#friendsAddSubmit');
      const statusEl = backdrop.querySelector('#friendsAddStatus');
      const rawValue = (input?.value || '').trim();
      const friendCode = cleanFriendCodeInput(rawValue);
      if (!friendCode) {
        if (statusEl) { statusEl.className = 'friends-status-msg is-error'; statusEl.textContent = '請輸入對方的 6 碼好友碼'; }
        input?.focus();
        return;
      }
      if (!FRIEND_CODE_REGEX.test(friendCode)) {
        if (statusEl) { statusEl.className = 'friends-status-msg is-error'; statusEl.textContent = '請輸入正確的 6 碼好友碼（限英數字，不含 0/O/1/I）'; }
        input?.focus();
        return;
      }
      if (input && input.value !== friendCode) {
        input.value = friendCode;
      }
      if (!navigator.onLine) {
        if (statusEl) { statusEl.className = 'friends-status-msg is-error'; statusEl.textContent = '目前離線，請連線後再送出好友請求'; }
        return;
      }
      submitBtn.disabled = true;
      submitBtn.textContent = '送出中…';
      if (statusEl) { statusEl.className = 'friends-status-msg'; statusEl.textContent = ''; }
      try {
        const res = await apiFetch('/api/account/friends/request', {
          method: 'POST',
          body: { friendCode }
        });
        if (!res.ok) {
          throw new Error(res.data?.message || '送出好友請求失敗');
        }
        if (input) input.value = '';
        if (statusEl) {
          statusEl.className = 'friends-status-msg is-ok';
          statusEl.textContent = res.data?.message || '已送出好友請求';
        }
        await refreshInbox({ force: true, silent: true });
      } catch (err) {
        if (statusEl) {
          statusEl.className = 'friends-status-msg is-error';
          statusEl.textContent = err?.message || '送出失敗';
        }
      } finally {
        if (submitBtn?.isConnected) {
          submitBtn.disabled = false;
          submitBtn.textContent = '加好友';
        }
      }
    });

    renderFriendsModalBody();
    requestAnimationFrame(() => requestAnimationFrame(() => backdrop.classList.add('is-open')));
    refreshInbox({ force: true, silent: true });
  }

  function renderFriendInvitePanel(container, opts) {
    if (!container) return;
    const {
      kind = 'shared',
      spaceId = '',
      spaceName = '',
      token = '',
      memberSubs = [],
      ensureCloudSpace = null
    } = opts || {};

    container.innerHTML = '';
    const panel = document.createElement('section');
    panel.className = 'friends-quick-invite-panel';
    bindPressableFeedback(panel);

    if (!isSignedIn()) {
      panel.innerHTML = `
        <div class="friends-quick-invite-head">
          <h3>直接邀請好友</h3>
          <button type="button" class="friends-btn-soft friends-pressable" data-action="login">登入 Google</button>
        </div>
        <p class="friends-quick-invite-sub">登入 Google 並加入好友後，點一下就能邀請對方，對方打開 App 就會看到通知。</p>
      `;
      panel.querySelector('[data-action="login"]')?.addEventListener('click', () => openAccountModal());
      container.appendChild(panel);
      return;
    }

    const memberSet = new Set(Array.isArray(memberSubs) ? memberSubs : []);
    const renderRows = () => {
      const friends = inboxState.friends || [];
      panel.innerHTML = `
        <div class="friends-quick-invite-head">
          <h3>一鍵邀請好友</h3>
          <button type="button" class="friends-btn-soft friends-pressable" data-action="manage" style="padding:5px 11px;font-size:12px;">管理好友</button>
        </div>
        <p class="friends-quick-invite-sub">點擊即可送出邀請，對方打開 App 就會看到並直接加入。</p>
      `;
      panel.querySelector('[data-action="manage"]')?.addEventListener('click', () => openFriendsModal({ initialTab: 'friends' }));

      if (!friends.length) {
        const empty = document.createElement('div');
        empty.className = 'friends-empty-box';
        empty.style.padding = '12px';
        empty.textContent = '尚無好友，點右上「管理好友」輸入 6 碼好友碼即可新增。';
        panel.appendChild(empty);
        return;
      }

      const listWrap = document.createElement('div');
      friends.forEach((f) => {
        const row = document.createElement('div');
        row.className = 'friends-quick-row';
        row.appendChild(createAvatarEl(f.name || f.email, f.picture));
        const meta = document.createElement('div');
        meta.className = 'friends-meta';
        meta.innerHTML = `<div class="friends-name">${esc(f.name || f.email || '好友')}</div><div class="friends-sub">${esc(f.email || '')}</div>`;
        row.appendChild(meta);

        const sentKey = `${kind}:${spaceId}:${f.sub}`;
        if (memberSet.has(f.sub)) {
          const pill = document.createElement('span');
          pill.className = 'friends-state-pill';
          pill.textContent = kind === 'trip' ? '已在行程中' : '已在空間中';
          row.appendChild(pill);
        } else if (spaceId && sessionSentInvites.has(sentKey)) {
          const pill = document.createElement('span');
          pill.className = 'friends-state-pill is-sent';
          pill.textContent = '已送出';
          row.appendChild(pill);
        } else {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'friends-btn-primary friends-pressable';
          btn.style.padding = '7px 13px';
          btn.style.fontSize = '12.5px';
          btn.textContent = '邀請';
          btn.addEventListener('click', async () => {
            if (!navigator.onLine) {
              app.toast?.('目前離線，請連線後再送出邀請');
              return;
            }
            btn.disabled = true;
            btn.textContent = '送出中…';
            try {
              let targetId = spaceId;
              let targetToken = token;
              let targetName = spaceName;
              if ((!targetId || !targetToken) && typeof ensureCloudSpace === 'function') {
                const created = await ensureCloudSpace();
                if (!created?.id || !created?.token) {
                  btn.disabled = false;
                  btn.textContent = '邀請';
                  return;
                }
                targetId = created.id;
                targetToken = created.token;
                targetName = created.name || targetName;
              }
              const res = await apiFetch('/api/account/invites', {
                method: 'POST',
                body: {
                  toSub: f.sub,
                  kind,
                  spaceId: targetId,
                  spaceName: targetName,
                  token: targetToken
                }
              });
              if (!res.ok) throw new Error(res.data?.message || '送出邀請失敗');
              sessionSentInvites.add(`${kind}:${targetId}:${f.sub}`);
              const pill = document.createElement('span');
              pill.className = 'friends-state-pill is-sent';
              pill.textContent = '已送出';
              btn.replaceWith(pill);
              app.toast?.(`已邀請 ${f.name || '好友'}，對方打開 App 就會看到通知`);
            } catch (err) {
              btn.disabled = false;
              btn.textContent = '邀請';
              app.toast?.(err?.message || '送出邀請失敗');
            }
          });
          row.appendChild(btn);
        }
        listWrap.appendChild(row);
      });
      panel.appendChild(listWrap);
    };

    renderRows();
    container.appendChild(panel);
    const onInboxUpdated = () => {
      if (!panel.isConnected) {
        document.removeEventListener('expiry-inbox-updated', onInboxUpdated);
        return;
      }
      renderRows();
    };
    document.addEventListener('expiry-inbox-updated', onInboxUpdated);
    if (!inboxState.loadedAt && navigator.onLine) {
      refreshInbox({ force: false, silent: true }).then(() => {
        if (panel.isConnected) renderRows();
      });
    }
  }

  // Bind Shared Page Entry & Banner & Dock Tab Throttled Refresh
  const btnSharedFriends = $('btnSharedFriends');
  if (btnSharedFriends) {
    bindPressableFeedback(btnSharedFriends.parentElement || btnSharedFriends);
    btnSharedFriends.addEventListener('click', () => {
      openFriendsModal({ initialTab: getPendingInboxCount() > 0 ? 'invites' : 'friends' });
    });
  }
  const btnSharedInviteBannerView = $('btnSharedInviteBannerView');
  if (btnSharedInviteBannerView) {
    bindPressableFeedback($('sharedInviteBannerWrap'));
    btnSharedInviteBannerView.addEventListener('click', () => {
      openFriendsModal({ initialTab: 'invites' });
    });
  }
  $('dockTabShared')?.addEventListener('click', () => {
    if (isSignedIn()) refreshInbox({ force: false, silent: true });
  });
  $('dockTabTrips')?.addEventListener('click', () => {
    if (isSignedIn()) refreshInbox({ force: false, silent: true });
  });

  // Mount UI and background listeners
  renderSettingsRow();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isSignedIn()) {
      pullPersonalIfNewer();
      refreshInbox({ force: false, silent: true });
    }
  });
  window.addEventListener('online', () => {
    if (isSignedIn()) {
      syncPersonalNow({ silent: true });
      refreshInbox({ force: true, silent: true });
    }
  });

  // Verify existing session silently on startup
  if (isSignedIn() && navigator.onLine) {
    apiFetch('/api/auth/me')
      .then((res) => {
        if (res.ok && res.data?.user && authState) {
          authState.user = res.data.user;
          authState.expiresAt = res.data.expiresAt || authState.expiresAt;
          saveAuthState();
          app.features110?.()?.ensureDefaultEditorFromGoogle?.(authState.user);
          pullPersonalIfNewer();
          app.trips?.()?.syncLocalTripsToCloud?.();
          refreshInbox({ force: true, silent: true });
        }
      })
      .catch(() => {});
  }

  return {
    isSignedIn,
    getSessionToken,
    getUser: () => (isSignedIn() ? { ...authState.user } : null),
    openAccountModal,
    openFriendsModal,
    refreshInbox,
    getInbox: () => ({ ...inboxState }),
    renderFriendInvitePanel,
    syncPersonalNow,
    schedulePersonalSync,
    syncSpaceBinding,
    removeSpaceBinding,
    getBoundSharedSpaces,
    logout
  };
};
