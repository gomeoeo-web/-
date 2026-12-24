/* 期效管家 2.2: Google 帳號登入、個人資料與設定雲端同步、共享／旅程空間綁定 */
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

  async function apiFetch(path, { method = 'GET', body, auth = true } = {}) {
    const headers = {};
    if (auth) {
      const token = getSessionToken();
      if (!token) throw new Error('請先登入 Google 帳號');
      headers.Authorization = 'Bearer ' + token;
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(OFFICIAL_ENDPOINT + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(20000)
    });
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

    // 1. Push any already-connected local shared / trip spaces into account index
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
    } else if (features?.sharedConnected?.() && sharedList.length > 1 && currentShared?.id) {
      const hasOther = sharedList.some((s) => s?.id && s.id !== currentShared.id);
      if (hasOther) {
        app.toast?.('此帳號綁定了多個共享空間，可在「共享同步空間設定」一鍵切換');
      }
    }
    const tripList = Array.isArray(res.data?.trips) ? res.data.trips : [];
    const tripsRestored = (await tripsApi?.restoreTripSpacesFromAccount?.(tripList)) || 0;
    if (authState) {
      authState.boundCounts = { shared: sharedList.length, trips: tripList.length };
      saveAuthState();
    }
    return { sharedRestored, tripsRestored };
  }

  function closeModal() {
    if (!activeModal) return;
    const m = activeModal;
    activeModal = null;
    try { m.remove(); } catch {}
    app.unlockOverlay?.();
  }

  function openModal(title, bodyHtml) {
    closeModal();
    const backdrop = document.createElement('div');
    backdrop.className = 'ios-modal-backdrop';
    backdrop.id = 'googleAuthModalBackdrop';
    backdrop.style.cssText = 'position:fixed;inset:0;z-index:10050;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,0.52);';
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
    app.lockOverlay?.();
    $('gAuthModalClose')?.addEventListener('click', closeModal);
    return backdrop;
  }

  function showFirstSyncConflictModal(localSnap, cloudSnap, cloudRevision) {
    return new Promise((resolve) => {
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
        </div>`
      );
      const finish = async (choice) => {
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
          resolve(choice);
        } catch (err) {
          app.toast?.(err?.message || '首次同步失敗，本機資料已保留');
          resolve('error');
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
  }

  // Mount UI and background listeners
  renderSettingsRow();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isSignedIn()) {
      pullPersonalIfNewer();
    }
  });
  window.addEventListener('online', () => {
    if (isSignedIn()) {
      syncPersonalNow({ silent: true });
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
        }
      })
      .catch(() => {});
  }

  return {
    isSignedIn,
    getSessionToken,
    getUser: () => (isSignedIn() ? { ...authState.user } : null),
    openAccountModal,
    syncPersonalNow,
    schedulePersonalSync,
    syncSpaceBinding,
    removeSpaceBinding,
    getBoundSharedSpaces,
    logout
  };
};
