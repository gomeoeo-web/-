/* 1.10.0 UI and offline-first shared spaces. Existing storage keys stay intact. */
window.installExpiry110 = function (app) {
  'use strict';
  const L=window.ExpiryLifecycle, $=id=>document.getElementById(id), esc=app.escape;
  const SHOP='lifespan_shopping_v110', BACKUP='lifespan_backup_time_v110', RECOVERY='lifespan_restore_recovery_v110';
  const SYNC='lifespan_shared_space_v110';
  const EDITOR_PROFILE='lifespan_shared_editor_profile_v1';
  const AUTH_STORE_KEY='lifespan_google_auth_v1';
  function isGoogleSignedIn() {
    if(window.ExpiryGoogleAuth&&typeof window.ExpiryGoogleAuth.isSignedIn==='function') {
      return window.ExpiryGoogleAuth.isSignedIn();
    }
    try {
      const raw=localStorage.getItem(AUTH_STORE_KEY);
      if(!raw)return false;
      const parsed=JSON.parse(raw);
      if(!parsed||typeof parsed.sessionToken!=='string'||!parsed.user?.sub)return false;
      if(parsed.expiresAt&&parsed.expiresAt<=Date.now())return false;
      return true;
    } catch { return false; }
  }
  function requireGoogleAuthForShared(message='請先登入 Google 帳號以使用共享空間') {
    if(isGoogleSignedIn())return true;
    if(typeof window.ExpiryGoogleAuth?.openAccountModal==='function') {
      window.ExpiryGoogleAuth.openAccountModal();
    } else {
      app.toast(message);
    }
    return false;
  }
  let sharedAbort=new AbortController();
  function createSharedSignal(ms) {
    const ctrl=new AbortController();
    const timer=setTimeout(()=>ctrl.abort(),ms);
    const parent=sharedAbort.signal;
    const onParent=()=>ctrl.abort();
    if(parent.aborted)ctrl.abort();
    else parent.addEventListener('abort',onParent,{once:true});
    return {
      signal:ctrl.signal,
      cleanup(){clearTimeout(timer);parent.removeEventListener('abort',onParent);}
    };
  }
  let editorProfile=isGoogleSignedIn()?read(EDITOR_PROFILE,null):null;
  if(!isGoogleSignedIn()){try{localStorage.removeItem(EDITOR_PROFILE);}catch{}}
  const validAvatar=value=>typeof value==='string'&&value.length<=100000&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value);
  function editorIdentity() {
    if(!isGoogleSignedIn())return {id:'',name:'未命名編輯人',avatar:''};
    if(!editorProfile?.id){editorProfile={id:crypto.randomUUID(),name:'未命名編輯人',avatar:''};localStorage.setItem(EDITOR_PROFILE,JSON.stringify(editorProfile));}
    return {id:editorProfile.id,name:String(editorProfile.name||'未命名編輯人').slice(0,30),avatar:validAvatar(editorProfile.avatar)?editorProfile.avatar:''};
  }
  function resolveLatestEditor(editor) {
    if(!editor||typeof editor!=='object')return editor;
    const id=typeof editor.id==='string'?editor.id:'';
    const name=String(editor.name||'').trim();
    if(id&&editorProfile?.id&&id===editorProfile.id){
      return {id,name:String(editorProfile.name||name||'未命名編輯人').slice(0,30),avatar:validAvatar(editorProfile.avatar)?editorProfile.avatar:''};
    }
    const members=Array.isArray(connection?.members)?connection.members:[];
    const byId=id?members.find(m=>m&&m.id===id):null;
    const resolvedName=byId?String(byId.name||name||'未命名編輯人').trim().slice(0,30):name;
    let resolvedAvatar=byId&&validAvatar(byId.avatar)?byId.avatar:(validAvatar(editor.avatar)?editor.avatar:'');
    if(!resolvedAvatar&&resolvedName){
      if(editorProfile?.name&&String(editorProfile.name).trim()===resolvedName&&validAvatar(editorProfile.avatar)){
        resolvedAvatar=editorProfile.avatar;
      } else {
        const byName=members.filter(m=>m&&String(m.name||'').trim()===resolvedName&&validAvatar(m.avatar));
        if(byName.length===1){
          resolvedAvatar=byName[0].avatar;
        } else if(Array.isArray(sharedData?.boardMessages)){
          let newest=null;
          for(const msg of sharedData.boardMessages){
            const a=msg?.author;
            if(a&&String(a.name||'').trim()===resolvedName&&validAvatar(a.avatar)){
              if(!newest||(Number(msg.createdAt)||0)>(Number(newest.createdAt)||0))newest=msg;
            }
          }
          if(newest)resolvedAvatar=newest.author.avatar;
        }
      }
    }
    return {id,name:resolvedName||'未命名編輯人',avatar:resolvedAvatar};
  }
  function editorAvatar(editor,className='shared-editor-avatar') {
    const resolved=resolveLatestEditor(editor);
    const badge=document.createElement('span');badge.className=className;
    const name=String(resolved?.name||'未命名編輯人');badge.title=name;badge.setAttribute('aria-label','編輯人：'+name);
    if(validAvatar(resolved?.avatar)){const image=document.createElement('img');image.src=resolved.avatar;image.alt='';badge.append(image);}
    else badge.textContent=Array.from(name.trim())[0]||'人';
    return badge;
  }
  function sharedRecordTime(value) {
    return Number.isFinite(value)&&value>0?new Date(value).toLocaleString('zh-TW',{hour12:false}):'時間未記錄';
  }
  function sharedEditorDetails(item) {
    const details=document.createElement('div');details.className='shared-editor-history';
    for(const [label,timeLabel,editor,time] of [
      ['建立人','建立時間',item.createdBy,item.createdByAt||item.createdAt],
      ['最後編輯人','最後修改時間',item.lastEditedBy,item.lastEditedAt||item.updatedAt]
    ]){
      const row=document.createElement('div');row.className='shared-editor-detail';
      const text=document.createElement('span');
      text.textContent=`${label}：${editor?.name||'尚未記錄'} · ${timeLabel}：${sharedRecordTime(time)}`;
      row.append(editorAvatar(editor),text);details.append(row);
    }
    return details;
  }
  function sharedOperationText(item,filter='active') {
    const label=filter==='deleted'?'刪除人':filter==='archived'?'封存人':'新增人';
    const editor=filter==='active'?item.createdBy:item.lastEditedBy;
    return `${label}：${editor?.name||'尚未記錄'}`;
  }
  function editProfile(backToShared=false) {
    if(!requireGoogleAuthForShared('請先登入 Google 帳號以設定共享空間編輯人'))return;
    let avatar=validAvatar(editorProfile?.avatar)?editorProfile.avatar:'',loading=false;
    open('共享空間編輯人',`<p>設定此裝置的編輯人。編輯共享物品時會記錄名稱、頭像與時間。</p><div id="sharedProfilePreview" class="shared-profile-preview"></div><label>編輯人名稱<input id="sharedProfileName" maxlength="30" placeholder="例如：小明" value="${esc(editorProfile?.name||'')}"></label><label>頭像<input id="sharedProfileAvatar" type="file" accept="image/png,image/jpeg,image/webp"><span id="sharedProfileUploadStatus" class="upload-status-text" hidden>上傳中…</span></label><div class="feature-actions">${button('sharedProfileRemove','移除頭像')}${button('sharedProfileSave','儲存')}${button('sharedProfileCancel','取消')}</div>`,'sharedProfile');
    const preview=()=>{$('sharedProfilePreview').replaceChildren(editorAvatar({name:$('sharedProfileName').value||'人',avatar}));};preview();
    $('sharedProfileName').oninput=preview;
    $('sharedProfileRemove').onclick=()=>{avatar='';$('sharedProfileAvatar').value='';preview();};
    $('sharedProfileAvatar').onchange=caught(async()=>{
      const input=$('sharedProfileAvatar'),file=input.files[0];if(!file)return;
      if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>5*1024*1024)throw new Error('請選擇 5 MB 以下的 PNG、JPEG 或 WebP 圖片');
      loading=true;$('sharedProfileSave').disabled=true;$('sharedProfileRemove').disabled=true;
      $('sharedProfilePreview')?.classList.add('is-uploading');if($('sharedProfileUploadStatus'))$('sharedProfileUploadStatus').hidden=false;
      const url=URL.createObjectURL(file);
      try {await new Promise(r=>requestAnimationFrame(r));const image=new Image();image.src=url;await image.decode();if(!input.isConnected)return;
        const canvas=document.createElement('canvas');canvas.width=canvas.height=96;const size=Math.min(image.naturalWidth,image.naturalHeight);
        canvas.getContext('2d').drawImage(image,(image.naturalWidth-size)/2,(image.naturalHeight-size)/2,size,size,0,0,96,96);avatar=canvas.toDataURL('image/jpeg',.8);preview();
      }finally{URL.revokeObjectURL(url);loading=false;if(input.isConnected){$('sharedProfileSave').disabled=false;$('sharedProfileRemove').disabled=false;$('sharedProfilePreview')?.classList.remove('is-uploading');if($('sharedProfileUploadStatus'))$('sharedProfileUploadStatus').hidden=true;}}
    });
    $('sharedProfileSave').onclick=caught(()=>{
      if(loading)return;const name=$('sharedProfileName').value.trim();if(!name)throw new Error('請填寫編輯人名稱');
      const profile={id:editorProfile?.id||crypto.randomUUID(),name,avatar};localStorage.setItem(EDITOR_PROFILE,JSON.stringify(profile));editorProfile=profile;
      backfillCachedEditors();
      const profileChanged=propagateEditorProfile(profile);
      const settingsRow=$('sharedEditorProfileSettings');
      if(settingsRow){settingsRow.querySelector('.settings-icon')?.replaceChildren(editorAvatar(profile));const desc=settingsRow.querySelector('.settings-desc');if(desc)desc.textContent=profile.name;}
      if(app.sheetScope()==='shared'){const activeItem=sharedData.items.find(x=>x.id===app.activeId());if(activeItem)sheet(activeItem);}
      refresh();
      window.ExpiryGoogleAuth?.schedulePersonalSync?.();
      window.expiryTrips?.syncEditorProfileToCloudTrips?.();
      if(connection&&!profileChanged)sync(false);
      app.toast('編輯人設定已儲存');if(backToShared)openSharedSettings();else dialog.close();
    });
    $('sharedProfileCancel').onclick=()=>backToShared?openSharedSettings():dialog.close();
  }
  const SHARED_DATA='lifespan_shared_data_v1_', SHARED_BASE='lifespan_shared_base_v1_', SHARED_UI='lifespan_shared_ui_v1';
  const SHARED_CACHE_ORDER_KEY='lifespan_shared_cache_order_v1';
  const SHARED_MEM_CACHE_MAX=3, SHARED_IDB_CACHE_MAX=5;
  const sharedMemCache=new Map();
  const SHARED_SETTINGS=[...L.SETTINGS.filter(key=>/categories|category_overrides/.test(key)),L.BOARD_SETTING_KEY];
  const SYNC_ENDPOINT='https://expiry-ai.gomeoeo.workers.dev';
  const largeStore=(()=>{
    const DB_NAME='lifespan_large_store_v1', STORE='kv';
    let dbPromise=null;
    function withTimeout(promise,ms,fallback) {
      let timer;
      return Promise.race([
        promise.finally(()=>clearTimeout(timer)),
        new Promise(resolve=>{timer=setTimeout(()=>resolve(fallback),ms);})
      ]);
    }
    function openDb() {
      if(dbPromise)return dbPromise;
      if(typeof indexedDB==='undefined')return Promise.resolve(null);
      let timedOut=false;
      const rawOpen=new Promise(resolve=>{
        try {
          const req=indexedDB.open(DB_NAME,1);
          req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE);};
          req.onsuccess=()=>{
            const db=req.result;
            if(timedOut){try{db.close();}catch{}resolve(null);return;}
            db.onversionchange=()=>{try{db.close();}catch{}dbPromise=null;};
            resolve(db);
          };
          req.onerror=()=>{dbPromise=null;resolve(null);};
          req.onblocked=()=>{dbPromise=null;resolve(null);};
        } catch {dbPromise=null;resolve(null);}
      });
      const guarded=withTimeout(rawOpen,3000,null).then(db=>{
        if(!db){timedOut=true;if(dbPromise===guarded)dbPromise=null;}
        return db;
      });
      dbPromise=guarded;
      return guarded;
    }
    window.addEventListener('pagehide',()=>{const p=dbPromise;dbPromise=null;if(p)p.then(db=>{try{db?.close?.();}catch{}}).catch(()=>{});});
    async function get(key) {
      const db=await openDb();if(!db)return null;
      return withTimeout(new Promise(resolve=>{
        try {
          const tx=db.transaction(STORE,'readonly'),req=tx.objectStore(STORE).get(key);
          req.onsuccess=()=>resolve(req.result??null);
          req.onerror=()=>resolve(null);
          tx.onabort=()=>resolve(null);
        } catch {resolve(null);}
      }),3000,null);
    }
    async function set(key,value) {
      const db=await openDb();if(!db)return false;
      return withTimeout(new Promise(resolve=>{
        try {
          const tx=db.transaction(STORE,'readwrite');
          tx.objectStore(STORE).put(value,key);
          tx.oncomplete=()=>resolve(true);
          tx.onerror=()=>resolve(false);
          tx.onabort=()=>resolve(false);
        } catch {resolve(false);}
      }),4000,false);
    }
    async function delPrefixes(prefixes) {
      const db=await openDb();if(!db)return;
      await withTimeout(new Promise(resolve=>{
        try {
          const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),req=store.getAllKeys();
          req.onsuccess=()=>{for(const k of req.result||[])if(typeof k==='string'&&prefixes.some(p=>k.startsWith(p)))store.delete(k);};
          tx.oncomplete=()=>resolve();
          tx.onerror=()=>resolve();
          tx.onabort=()=>resolve();
        } catch {resolve();}
      }),3000,undefined);
    }
    async function delKeys(keys) {
      if(!Array.isArray(keys)||!keys.length)return;
      const db=await openDb();if(!db)return;
      await withTimeout(new Promise(resolve=>{
        try {
          const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);
          for(const k of keys)if(typeof k==='string'&&k)store.delete(k);
          tx.oncomplete=()=>resolve();
          tx.onerror=()=>resolve();
          tx.onabort=()=>resolve();
        } catch {resolve();}
      }),3000,undefined);
    }
    return {get,set,delKeys,delPrefixes,available:typeof indexedDB!=='undefined'};
  })();
  function touchSharedMemCache(id,entry) {
    if(!id||!entry)return;
    sharedMemCache.delete(id);
    sharedMemCache.set(id,entry);
    while(sharedMemCache.size>SHARED_MEM_CACHE_MAX){
      const oldestKey=sharedMemCache.keys().next().value;
      if(oldestKey==null)break;
      sharedMemCache.delete(oldestKey);
    }
  }
  function getSharedMemCache(id) {
    if(!id||!sharedMemCache.has(id))return null;
    const entry=sharedMemCache.get(id);
    sharedMemCache.delete(id);
    sharedMemCache.set(id,entry);
    return entry;
  }
  function evictSharedSpaceCache(id) {
    if(!id)return;
    sharedMemCache.delete(id);
    try {
      localStorage.removeItem(SHARED_DATA+id);
      localStorage.removeItem(SHARED_BASE+id);
      const order=read(SHARED_CACHE_ORDER_KEY,[]);
      if(Array.isArray(order)){
        const nextOrder=order.filter(x=>typeof x==='string'&&x&&x!==id);
        if(nextOrder.length)localStorage.setItem(SHARED_CACHE_ORDER_KEY,JSON.stringify(nextOrder));
        else localStorage.removeItem(SHARED_CACHE_ORDER_KEY);
      }
    } catch {}
    largeStore.delKeys([SHARED_DATA+id,SHARED_BASE+id]).catch(()=>{});
  }
  function recordSharedCacheAccess(id) {
    if(!id)return;
    let order=[];
    try {
      const raw=read(SHARED_CACHE_ORDER_KEY,[]);
      if(Array.isArray(raw))order=raw.filter(x=>typeof x==='string'&&x&&x!==id);
    } catch {}
    order.unshift(id);
    const overflow=order.slice(SHARED_IDB_CACHE_MAX);
    const kept=order.slice(0,SHARED_IDB_CACHE_MAX);
    try { localStorage.setItem(SHARED_CACHE_ORDER_KEY,JSON.stringify(kept)); } catch {}
    if(overflow.length){
      const keysToDelete=[];
      for(const oldId of overflow){
        sharedMemCache.delete(oldId);
        keysToDelete.push(SHARED_DATA+oldId,SHARED_BASE+oldId);
        try {
          localStorage.removeItem(SHARED_DATA+oldId);
          localStorage.removeItem(SHARED_BASE+oldId);
        } catch {}
      }
      largeStore.delKeys(keysToDelete).catch(()=>{});
    }
  }
  let shopping=read(SHOP,[]), connection=loadConnection(), busy=false, conflict=null, applying=false;
  let generation=0, sharedResetEpoch=0, dialogPurpose='', importData=null, syncTimer;
  let liveSocket=null,liveKey='',liveRetryTimer,liveHeartbeatTimer,livePongTimer,liveAttempts=0,liveRevision=0,liveBlockedKey='';
  const formSources={}, originalDates={}, pendingDates={};
  const emptyShared=()=>L.validateSnapshot({items:[],settings:{}});
  let sharedData=emptyShared();
  let sharedBase=connection?read(SHARED_BASE+connection.id,null):null;
  let hasLocalSharedCache=false;
  if(connection) {
    const cached=read(SHARED_DATA+connection.id,null);
    if(cached) {
      try {sharedData=L.validateSnapshot(cached);hasLocalSharedCache=true;}
      catch {hasLocalSharedCache=false;}
    }
    if(!hasLocalSharedCache&&!largeStore.available){connection.needsRead=true;connection.dirty=false;}
  }
  const idbReady=(async()=>{
    try {
      const legacyRecovery=localStorage.getItem(RECOVERY);
      if(legacyRecovery){
        const parsed=JSON.parse(legacyRecovery);
        if(await largeStore.set(RECOVERY,parsed))localStorage.removeItem(RECOVERY);
      }
    } catch {try{localStorage.removeItem(RECOVERY);}catch{}}
    if(!connection||!largeStore.available)return;
    const roomId=connection.id, dataKey=SHARED_DATA+roomId, baseKey=SHARED_BASE+roomId;
    if(hasLocalSharedCache) {
      const okData=await largeStore.set(dataKey,sharedData);
      if(okData)try{localStorage.removeItem(dataKey);}catch{}
      if(sharedBase){
        const okBase=await largeStore.set(baseKey,sharedBase);
        if(okBase)try{localStorage.removeItem(baseKey);}catch{}
      }
      return;
    }
    const idbData=await largeStore.get(dataKey);
    const idbBase=await largeStore.get(baseKey);
    if(!connection||connection.id!==roomId)return;
    if(idbData) {
      try {
        sharedData=L.validateSnapshot(idbData);
        if(idbBase){try{sharedBase=L.validateSnapshot(idbBase);}catch{sharedBase=null;}}
        if(!sharedBase&&!connection.dirty&&!connection.needsRead)sharedBase=structuredClone(sharedData);
        cleanupSharedDeleted();backfillCachedEditors();refresh();
        return;
      } catch {}
    }
    connection.needsRead=true;connection.dirty=false;
  })();
  let sharedUI=read(SHARED_UI,{filter:'active',sort:'expiry',view:'cards'}), sharedSearch='', sharedPillFilter='all';
  sharedUI.sort={expiry:'expiry_asc',name:'name_asc',newest:'created_desc'}[sharedUI.sort]||sharedUI.sort||'expiry_asc';
  sharedUI.filter='active';sharedUI.view='cards';
  // Upgrade old connections by reading the cloud into the isolated store. Never upload local items.
  if(connection&&!connection.isolated){connection.isolated=true;connection.dirty=false;connection.needsRead=true;persistConnection();}
  function read(key,fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
  function loadConnection() {
    if(!isGoogleSignedIn()) {
      try {
        localStorage.removeItem(SYNC);
        sessionStorage.removeItem(SYNC);
        Object.keys(localStorage)
          .filter(key=>key.startsWith(SHARED_DATA)||key.startsWith(SHARED_BASE)||key===SHARED_UI)
          .forEach(key=>localStorage.removeItem(key));
      } catch {}
      largeStore.delPrefixes([SHARED_DATA,SHARED_BASE]);
      return null;
    }
    const legacy=read(SYNC,null);let session;try{session=JSON.parse(sessionStorage.getItem(SYNC));}catch{}
    const saved=legacy?.token?legacy:(legacy?.id&&session?.id===legacy.id?session:null);if(!saved?.token)return null;
    localStorage.setItem(SYNC,JSON.stringify(saved));sessionStorage.setItem(SYNC,JSON.stringify(saved));return saved;
  }
  if(connection&&hasLocalSharedCache&&!connection.dirty&&!connection.needsRead)sharedBase=structuredClone(sharedData);
  function rememberSharedBase(data) {
    const next=L.validateSnapshot(data);
    sharedBase=next;
    if(!connection)return;
    const baseKey=SHARED_BASE+connection.id;
    const epoch=sharedResetEpoch;
    if(largeStore.available) {
      largeStore.set(baseKey,next).then(ok=>{if(ok&&epoch===sharedResetEpoch)try{localStorage.removeItem(baseKey);}catch{}});
    } else {
      try{localStorage.setItem(baseKey,JSON.stringify(next));}catch{}
    }
  }
  function persistConnection() {
    if(connection){localStorage.setItem(SYNC,JSON.stringify(connection));sessionStorage.setItem(SYNC,JSON.stringify(connection));}
    else {localStorage.removeItem(SYNC);sessionStorage.removeItem(SYNC);}
  }
  function resetSharedSpace() {
    sharedResetEpoch++;
    stopLiveUpdates();clearTimeout(syncTimer);
    try { sharedAbort.abort(); } catch {}
    sharedAbort=new AbortController();
    connection=null;sharedData=emptyShared();sharedBase=null;conflict=null;generation++;
    sharedUI={filter:'active',sort:'expiry_asc',view:'cards'};
    sharedSearch='';sharedPillFilter='all';liveBlockedKey='';syncRetryCount=0;sharedMemberRegisteredKey='';
    editorRoom=null;editorRecord=null;
    const keys=Object.keys(localStorage).filter(key=>key.startsWith(SHARED_DATA)||key.startsWith(SHARED_BASE)||key===SHARED_UI);
    keys.forEach(key=>localStorage.removeItem(key));
    largeStore.delPrefixes([SHARED_DATA,SHARED_BASE]);
    persistConnection();
    const search=$('sharedSearch');if(search)search.value='';
    if(app.editorScope()==='shared')app.closeEditor();
    if(app.sheetScope()==='shared')app.closeSheet();
    if(dialog.open)dialog.close();
    refresh();
  }
  if(typeof CanvasRenderingContext2D!=='undefined'&&!CanvasRenderingContext2D.prototype.roundRect){
    CanvasRenderingContext2D.prototype.roundRect=function(x,y,w,h,r){
      const rad=Math.min(Array.isArray(r)?r[0]:(r||0),w/2,h/2);
      this.moveTo(x+rad,y);this.arcTo(x+w,y,x+w,y+h,rad);this.arcTo(x+w,y+h,x,y+h,rad);
      this.arcTo(x,y+h,x,y,rad);this.arcTo(x,y,x+w,y,rad);this.closePath();
    };
  }
  function snapshot() {
    const settings={}; for(const key of L.SETTINGS) {const value=localStorage.getItem(key);if(value!==null)settings[key]=value;}
    return {schemaVersion:1,version:'2.0.1',exportedAt:Date.now(),...app.data(),shoppingList:shopping,settings};
  }
  function canvasHasTransparency(ctx,w,h) {
    try {
      const pixels=ctx.getImageData(0,0,w,h).data;
      const step=Math.max(4,Math.floor(pixels.length/4096)*4);
      for(let i=3;i<pixels.length;i+=step)if(pixels[i]<250)return true;
      return false;
    } catch {return true;}
  }
  function encodeOptimizedImage(canvas,ctx,quality=0.82) {
    if(canvasHasTransparency(ctx,canvas.width,canvas.height)){
      try {
        const webp=canvas.toDataURL('image/webp',quality);
        if(/^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(webp)){
          const png=canvas.toDataURL('image/png');
          return webp.length<png.length?webp:png;
        }
      } catch {}
      return canvas.toDataURL('image/png');
    }
    return canvas.toDataURL('image/jpeg',quality);
  }
  async function normalizeSnapshotImages(source,{strict=true,maxSide=512,quality=0.82}={}) {
    if(!source||typeof source!=='object')return {data:source,droppedImages:0};
    const data=structuredClone(source);
    const lists=Array.isArray(data)?[data]:L.COLLECTIONS.map(key=>Array.isArray(data[key])?data[key]:[]);
    const pngLimit=maxSide<=256?28000:45000;
    const jpegLimit=maxSide<=256?60000:120000;
    let droppedImages=0;
    for(const list of lists)for(const item of list) {
      if(!item||typeof item!=='object'||!item.image)continue;
      if(typeof item.image!=='string'){
        if(strict)throw new Error('「'+(item.name||'物品')+'」的照片無法同步，請重新選取照片');
        continue;
      }
      const isLargePng=/^data:image\/png;base64,/i.test(item.image)&&item.image.length>pngLimit;
      const isLargeJpeg=/^data:image\/jpe?g;base64,/i.test(item.image)&&item.image.length>jpegLimit;
      const isLargeWebp=/^data:image\/webp;base64,/i.test(item.image)&&item.image.length>jpegLimit;
      const isOversized=isLargePng||isLargeJpeg||isLargeWebp;
      if(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(item.image)&&!isOversized)continue;
      const trimmed=item.image.trim();
      if(!trimmed){item.image=null;continue;}
      const base64Match=trimmed.match(/^data:image\/(jpg|jpeg|png|webp)(?:;[^;,]+)*;base64,([\s\S]+)$/i);
      if(base64Match&&!isOversized){
        const mime=base64Match[1].toLowerCase()==='jpg'?'jpeg':base64Match[1].toLowerCase();
        const cleaned=base64Match[2].replace(/\s+/g,'');
        if(/^[A-Za-z0-9+/=]+$/.test(cleaned)){item.image=`data:image/${mime};base64,${cleaned}`;continue;}
      }
      if(!/^data:image\/(svg\+xml|gif|bmp|avif|heic|heif|x-icon|vnd\.microsoft\.icon|jpg|jpeg|png|webp)[;,]/i.test(trimmed)){
        if(strict)throw new Error('「'+(item.name||'物品')+'」的照片無法同步，請重新選取照片');
        continue;
      }
      try {
        const image=new Image();
        await new Promise((resolve,reject)=>{
          const timer=setTimeout(()=>{image.src='';reject(new Error('「'+(item.name||'物品')+'」的照片讀取逾時'));},5000);
          image.onload=()=>{clearTimeout(timer);resolve();};
          image.onerror=()=>{clearTimeout(timer);reject(new Error('「'+(item.name||'物品')+'」的照片無法讀取，請重新選取照片'));};
          image.src=trimmed;
        });
        const isSvg=/^data:image\/svg\+xml/i.test(trimmed);
        const width=image.naturalWidth||image.width||(isSvg?256:0);
        const height=image.naturalHeight||image.height||(isSvg?256:0);
        if(!width||!height)throw new Error('「'+(item.name||'物品')+'」的照片尺寸不正確');
        const ratio=Math.min(1,maxSide/width,maxSide/height),canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.round(width*ratio));canvas.height=Math.max(1,Math.round(height*ratio));
        const ctx=canvas.getContext('2d');
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        const optimized=encodeOptimizedImage(canvas,ctx,quality);
        if(!isOversized||optimized.length<trimmed.length)item.image=optimized;
      } catch(error) {
        if(isOversized)continue;
        if(strict)throw error;
        item.image=null;
        droppedImages++;
      }
    }
    return {data,droppedImages};
  }
  async function sharedSnapshot(source=sharedData) {
    const {data}=await normalizeSnapshotImages(source,{strict:true,maxSide:256,quality:0.78});
    data.settings=Object.fromEntries(Object.entries(data.settings).filter(([key])=>SHARED_SETTINGS.includes(key)));
    data.settings[L.BOARD_SETTING_KEY]=L.packBoardSetting(data.boardMessages||[],data.sharedGarden||null);
    return L.validateSnapshot(data);
  }
  function downloadable(data,name) {
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
  }
  let exportingBackup=false;
  function recordBackup(time) {
    try {localStorage.setItem(BACKUP,JSON.stringify(time));refresh();app.toast('備份已儲存，上次備份時間已更新');}
    catch {app.toast('備份已儲存，但無法記錄備份時間');}
  }
  async function backup() {
    if(exportingBackup)return;
    exportingBackup=true;
    let writable;
    try {
      const rawData=snapshot(), name='花間時光備份_'+app.today()+'.json';
      const plugin=window.Capacitor?.Plugins?.ExpiryWidget;
      const isNative=!!(window.Capacitor&&(typeof window.Capacitor.isNativePlatform==='function'?window.Capacitor.isNativePlatform():false));
      if(isNative||typeof plugin?.exportBackupFile==='function') {
        const data=(await normalizeSnapshotImages(rawData,{strict:false})).data;
        const jsonText=JSON.stringify(data,null,2);
        if(typeof plugin?.exportBackupFile==='function') {
          const res=await plugin.exportBackupFile({fileName:name,content:jsonText});
          recordBackup(Date.now());
          const savedLocation=res?.location||('下載/花間時光/'+name);
          const shareBtn=typeof plugin?.shareBackupFile==='function'?button('backupShareNative','分享 / 另存備份檔'):'';
          open('備份已儲存',`<p>備份檔案已儲存至「${esc(savedLocation)}」。</p><p>上次備份時間已更新。若要傳送到其他裝置或雲端，也可點擊下方分享。</p><div class="feature-actions">${shareBtn}${button('backupDoneClose','完成')}</div>`,'backupDoneClose');
          $('backupDoneClose').onclick=()=>dialog.close();
          if($('backupShareNative'))$('backupShareNative').onclick=caught(async()=>{await plugin.shareBackupFile({fileName:name,content:jsonText,title:'分享花間時光備份'});});
          return;
        }
        downloadable(data,name);
        open('確認備份已儲存',`<p>請先確認「${esc(name)}」已成功下載並儲存在裝置上。</p><p>若裝置無法直接下載，也可點擊「複製備份內容」貼到記事本保存。</p><div class="feature-actions">${button('backupCopyJson','複製備份內容')}${button('backupNotSaved','尚未儲存')}${button('backupSaved','已確認儲存')}</div>`,'backupSaved');
        $('backupCopyJson').onclick=caught(async()=>{await navigator.clipboard.writeText(jsonText);app.toast('已複製備份 JSON 內容');});
        $('backupNotSaved').onclick=()=>dialog.close();
        $('backupSaved').onclick=()=>{recordBackup(Date.now());dialog.close();};
        return;
      }
      if(typeof window.showSaveFilePicker==='function') {
        const handle=await window.showSaveFilePicker({suggestedName:name,types:[{description:'JSON 備份檔案',accept:{'application/json':['.json']}}]});
        const data=(await normalizeSnapshotImages(rawData,{strict:false})).data;
        writable=await handle.createWritable();
        await writable.write(JSON.stringify(data,null,2));
        await writable.close();writable=null;
        recordBackup(Date.now());
      } else {
        const data=(await normalizeSnapshotImages(rawData,{strict:false})).data;
        downloadable(data,name);
        open('確認備份已儲存',`<p>請先確認「${esc(name)}」已成功下載並儲存在裝置上。</p><p>確認已儲存後，才會更新上次備份時間。</p><div class="feature-actions">${button('backupNotSaved','尚未儲存')}${button('backupSaved','已確認儲存')}</div>`,'backupSaved');
        $('backupNotSaved').onclick=()=>dialog.close();
        $('backupSaved').onclick=()=>{recordBackup(Date.now());dialog.close();};
      }
    } catch(error) {
      if(writable)try {await writable.abort();}catch {}
      app.toast(error.name==='AbortError'?'已取消匯出，備份時間未更新':'備份儲存失敗，備份時間未更新');
    } finally {exportingBackup=false;}
  }
  async function applySnapshot(data,{recovery=true}={}) {
    data=L.validateSnapshot((await normalizeSnapshotImages(data,{strict:false})).data);
    const before=snapshot(), stored={};
    const keys=[...L.SETTINGS,'lifespan_tracker_ios_v10','lifespan_archive_items_v1','lifespan_recently_deleted_v1',SHOP];
    for(const key of keys)stored[key]=localStorage.getItem(key);
    // Free legacy localStorage recovery/shared caches before writing local items.
    try{localStorage.removeItem(RECOVERY);}catch{}
    if(recovery)await largeStore.set(RECOVERY,before);
    const writeLocal=target=>{
      for(const key of L.SETTINGS){if(target.settings[key]!=null)localStorage.setItem(key,target.settings[key]);else localStorage.removeItem(key);}
      localStorage.setItem('lifespan_tracker_ios_v10',JSON.stringify(target.items));
      localStorage.setItem('lifespan_archive_items_v1',JSON.stringify(target.archivedItems));
      localStorage.setItem('lifespan_recently_deleted_v1',JSON.stringify(target.recentlyDeletedItems));
      localStorage.setItem(SHOP,JSON.stringify(target.shoppingList));
    };
    const rollback=()=>{for(const [key,value] of Object.entries(stored)){if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}};
    // Write everything before touching in-memory data. Roll back on quota errors.
    try {
      writeLocal(data);
    } catch {
      // Evict any legacy shared caches still in localStorage (already stored in IndexedDB) and retry.
      if(largeStore.available) {
        if(connection&&sharedData)await largeStore.set(SHARED_DATA+connection.id,sharedData);
        if(connection&&sharedBase)await largeStore.set(SHARED_BASE+connection.id,sharedBase);
        for(const k of Object.keys(localStorage))if(k.startsWith(SHARED_DATA)||k.startsWith(SHARED_BASE)||k===RECOVERY||k==='trips_route_cache_v1'||k==='trips_place_cache_v1')try{localStorage.removeItem(k);}catch{}
      }
      try {
        writeLocal(data);
      } catch {
        try {
          data=L.validateSnapshot((await normalizeSnapshotImages(data,{strict:false,maxSide:256,quality:0.72})).data);
          writeLocal(data);
        } catch {
          const offloaded=typeof window.__offloadLocalImagesForStorage==='function'?window.__offloadLocalImagesForStorage(data):null;
          if(offloaded) {
            try {
              writeLocal(offloaded.compactData);
              await offloaded.persistImages();
            } catch {
              rollback();
              throw new Error('儲存空間不足，原有資料已保留');
            }
          } else {
            rollback();
            throw new Error('儲存空間不足，原有資料已保留');
          }
        }
      }
    }
    applying=true;
    try {
      shopping=data.shoppingList;app.replace(data);app.render();
      const reloadedProfile=read(EDITOR_PROFILE,null);
      if(reloadedProfile&&typeof reloadedProfile==='object'){
        editorProfile=reloadedProfile;
        const settingsRow=$('sharedEditorProfileSettings');
        if(settingsRow){settingsRow.querySelector('.settings-icon')?.replaceChildren(editorAvatar(editorProfile));const desc=settingsRow.querySelector('.settings-desc');if(desc&&editorProfile.name)desc.textContent=editorProfile.name;}
      }
    }
    finally { applying=false; }
    try { await app.reschedule(); } catch { app.toast('資料已儲存，但通知排程未確認，請在設定重新檢查'); }
    refresh();
  }
  const dialog=document.createElement('dialog');dialog.id='featuresDialog';dialog.className='features-dialog ios-modal-backdrop';dialog.style.display='none';
  dialog.innerHTML='<div class="ios-modal-card"><div class="sheet-drag-handle"></div><div class="feature-dialog-header ios-modal-header"><h2 id="featureDialogTitle"></h2><button type="button" class="btn-modal-close" id="featureDialogClose" aria-label="關閉">✕</button></div><div class="ios-modal-scroll"><div id="featureDialogBody"></div><p id="featureDialogError" role="alert"></p></div></div>';
  dialog.setAttribute('aria-labelledby','featureDialogTitle');document.body.append(dialog);
  $('featureDialogClose').onclick=()=>dialog.close();
  const nativeClose=dialog.close.bind(dialog);
  let closingFeature=null, disposeFeature=null;
  function cleanupFeature() {const dispose=disposeFeature;disposeFeature=null;dispose?.();}
  dialog.close=value=>{
    if(closingFeature)return closingFeature;
    cleanupFeature();
    closingFeature=new Promise(resolve=>app.closeOverlay(dialog,()=>{nativeClose(value);resolve();}));
    closingFeature.finally(()=>{closingFeature=null;});return closingFeature;
  };
  dialog.addEventListener('cancel',event=>{event.preventDefault();if(dialogPurpose!=='conflict')dialog.close();});
  window.SheetGestures.bindSheetDrag(dialog,()=>{if(dialogPurpose!=='shared'&&dialogPurpose!=='conflict')dialog.close();},dialog.querySelector('.ios-modal-scroll'));
  window.SheetGestures.containModalScroll(dialog);
  dialog.addEventListener('close',()=>{cleanupFeature();dialog.querySelector('.ios-modal-card')?.classList.remove('is-opening-pop');app.unlockOverlay();});
  dialog.addEventListener('click',e=>{if(e.target===dialog&&dialogPurpose!=='shared'&&dialogPurpose!=='conflict')dialog.close();});
  let botanicalGalleryScrollTop=0, sharedGardenScrollTop=0;
  function open(title,html,purpose='') {
    const wasOpen=dialog.open, prevPurpose=dialogPurpose;
    const titleEl=$('featureDialogTitle'), bodyEl=$('featureDialogBody'), cardEl=dialog.querySelector('.ios-modal-card');
    if(wasOpen&&prevPurpose==='botanicalDetail'&&purpose!=='botanicalDetail'&&bodyEl){
      botanicalGalleryScrollTop=bodyEl.scrollTop||0;
    }
    if(wasOpen&&prevPurpose==='sharedGarden'&&purpose!=='sharedGarden'&&bodyEl){
      sharedGardenScrollTop=bodyEl.scrollTop||0;
    }
    cleanupFeature();
    dialogPurpose=purpose;dialog.dataset.purpose=purpose;titleEl.textContent=title;bodyEl.innerHTML=html;$('featureDialogError').textContent='';
    if(wasOpen&&prevPurpose&&prevPurpose!==purpose&&bodyEl){
      const skipBodySwap=prevPurpose==='dailySlipDraw'&&purpose==='dailySlip';
      const isBack=(
        ((prevPurpose==='botanicalSpecimen'||prevPurpose==='visitorSpecimen')&&purpose==='botanicalDetail')||
        (prevPurpose==='sharedGardenSpecimen'&&purpose==='sharedGarden')||
        (prevPurpose==='sharedMemberAvatar'&&purpose==='sharedMembers')||
        ((prevPurpose==='sharedMembers'||prevPurpose==='sharedRecords')&&purpose==='shared')||
        (prevPurpose==='sharedRecord'&&purpose==='sharedRecords')||
        (prevPurpose==='sharedAddSpace'&&purpose==='sharedSwitcher')
      );
      bodyEl.scrollTop=(isBack&&purpose==='botanicalDetail')?botanicalGalleryScrollTop:(isBack&&purpose==='sharedGarden')?sharedGardenScrollTop:0;
      bodyEl.classList.remove('is-view-forward','is-view-back');
      titleEl.classList.remove('is-title-swap');
      void bodyEl.offsetWidth;
      if(!skipBodySwap){
        bodyEl.classList.add(isBack?'is-view-back':'is-view-forward');
        titleEl.classList.add('is-title-swap');
      }
    } else if(bodyEl){
      bodyEl.classList.remove('is-view-forward','is-view-back');
      titleEl.classList.remove('is-title-swap');
      bodyEl.scrollTop=0;
    }
    const popPurposes=purpose==='botanicalDetail'||purpose==='dailySlipDraw'||purpose==='dailySlip'||purpose==='dailySlipWall'||purpose==='sharedGarden';
    if(!dialog.open){
      dialog.classList.remove('modal-closing');
      cardEl?.classList.remove('sheet-gesture-controlled','is-opening-pop');
      if(cardEl){cardEl.style.transform='';cardEl.style.transition='';}
      if(popPurposes&&cardEl){
        cardEl.classList.add('is-opening-pop');
      }
      app.lockOverlay();
      dialog.style.display='flex';
      dialog.showModal();
    }
  }
  function button(id,text) {return `<button type="button" class="feature-button" id="${id}">${text}</button>`;}
  function caught(action) {return async()=>{try{await action();}catch(e){$('featureDialogError').textContent=e.message;app.toast(e.message);}};}
  function counts(data) {return `使用中／待用 ${data.items.length} 件 · 封存 ${data.archivedItems.length} 件 · 最近刪除 ${data.recentlyDeletedItems.length} 件`;}
  async function previewImport(raw) {
    const {data:normalized,droppedImages}=await normalizeSnapshotImages(raw,{strict:false});
    importData=L.validateSnapshot(normalized);
    if(Array.isArray(raw)||!Object.hasOwn(raw,'settings')) importData.settings=snapshot().settings;
    const dropNote=droppedImages?`<p>有 ${droppedImages} 張無法讀取的舊照片已略過，其餘物品資料會完整保留。</p>`:'';
    open('匯入備份',`<p>${counts(importData)}</p><p>目前資料：${counts(snapshot())}</p>${dropNote}<p>合併會保留其他物品，同識別碼採用備份內容；取代會還原整份備份。套用前會保存本機復原點。</p><div class="feature-actions">${button('importMerge','合併')}${button('importReplace','取代')}</div>`,'import');
    $('importMerge').onclick=caught(async()=>{const {data:localNormalized}=await normalizeSnapshotImages(snapshot(),{strict:false});await applySnapshot(L.mergeSnapshots(localNormalized,importData));changed();dialog.close();app.toast('備份已合併');});
    $('importReplace').onclick=caught(async()=>{await applySnapshot(importData);changed();dialog.close();app.toast('備份已還原');});
  }
  // Add opened-life and provenance controls to both creation paths.
  function createForm(prefix,host) {
    const block=document.createElement('fieldset');block.className='feature-form';block.id=prefix+'Lifecycle';block.hidden=true;block.setAttribute('aria-hidden','true');
    block.innerHTML=`<legend>開封期限與日期來源</legend><label>包裝到期日（可空）<input id="${prefix}PackageDate" type="date"></label><label>開封日期（未開封留空）<input id="${prefix}OpenedDate" type="date"></label><label>開封後使用天數<input id="${prefix}OpenedDays" type="number" min="1" max="3650" placeholder="依包裝標示填寫"></label><p id="${prefix}EffectiveDate" aria-live="polite"></p><p id="${prefix}DateSource"></p><label id="${prefix}EstimateWrap" hidden><input id="${prefix}EstimateConfirmed" type="checkbox">我已確認這是估算日期，會核對包裝標示</label>`;
    host.append(block);
    block.addEventListener('input',()=>updateForm(prefix));
    $(prefix+'PackageDate').addEventListener('input',()=>{
      const original=$(prefix==='item'?'itemEndDate':'nlpConfirmDate');if(original)original.value=$(prefix+'PackageDate').value;
      originalDates[prefix]=original?.value;
      if($(prefix+'Pending')?.checked){$(prefix+'PendingEnd').value=$(prefix+'PackageDate').value;pendingDates[prefix]=$(prefix+'PendingEnd').value;}
      formSources[prefix]='manual';$(prefix+'EstimateWrap').hidden=true;updateForm(prefix);
    });
  }
  createForm('item',$('itemForm'));
  createForm('nlp',document.querySelector('#nlpConfirmModal .ios-modal-scroll') || document.querySelector('#nlpConfirmModal .ios-modal-body'));
  function fillForm(prefix,item={}) {
    formSources[prefix]=item.dateSource || (item.expirySource==='package'?'package':item.isEstimated?'estimated':item.source?.startsWith('cloud')?'legacy':'manual');
    $(prefix+'PackageDate').value=item.packageEndDate || (item.hasEndDate===false?'':item.endDate || item.expiryDate) || '';
    $(prefix+'OpenedDate').value=item.openedDate||'';$(prefix+'OpenedDays').value=item.openedShelfDays||'';
    $(prefix+'EstimateConfirmed').checked=!!item.estimateConfirmed;
    originalDates[prefix]=$(prefix==='item'?'itemEndDate':'nlpConfirmDate')?.value;
    pendingDates[prefix]=$(prefix+'PendingEnd')?.value;
    $(prefix+'EstimateWrap').hidden=formSources[prefix]!=='estimated';
    if(prefix==='item'){
      const pInput=$('itemPriceInput'), tInput=$('itemTrackUsageToggle'), tStatus=$('trackUsageStatus');
      if(pInput)pInput.value=(typeof item.price==='number'&&Number.isFinite(item.price))?String(item.price):'';
      if(tInput)tInput.checked=!!item.trackUsage;
      if(tStatus)tStatus.textContent=item.trackUsage?'已開啟・主頁卡片顯示使用次數與 +1 打卡':'已關閉・適合保養品、保健品或高單價日用品';
    }
    updateForm(prefix);
  }
  function readForm(prefix) {
    const oldField=$(prefix==='item'?'itemEndDate':'nlpConfirmDate');
    const waiting=$(prefix+'Pending')?.checked,oldDate=waiting?$(prefix+'PendingEnd')?.value:oldField?.value;
    const previous=waiting?pendingDates[prefix]:originalDates[prefix];
    if(oldDate!==previous){$(prefix+'PackageDate').value=oldDate||'';formSources[prefix]='manual';$(prefix+'EstimateWrap').hidden=true;}
    if(waiting)pendingDates[prefix]=oldDate;else originalDates[prefix]=oldDate;
    const elapsed=$(prefix==='item'?'btnModeElapsed':'btnNlpTrackElapsed')?.classList.contains('active');
    const packageDate=!waiting&&elapsed?'':$(prefix+'PackageDate').value;
    const out={packageEndDate:packageDate || null,openedDate:$(prefix+'OpenedDate').value||null,
      openedShelfDays:$(prefix+'OpenedDays').value?Number($(prefix+'OpenedDays').value):null,dateSource:formSources[prefix]||'manual',estimateConfirmed:$(prefix+'EstimateConfirmed').checked};
    if(prefix==='item'){
      const rawPrice=$('itemPriceInput')?.value?.trim()??'';
      out.price=rawPrice===''?null:Number(rawPrice);
      out.trackUsage=!!$('itemTrackUsageToggle')?.checked;
    }
    return out;
  }
  function validateForm(prefix) {
    const d=readForm(prefix);
    if(d.openedShelfDays!==null&&(!Number.isInteger(d.openedShelfDays)||d.openedShelfDays<1||d.openedShelfDays>3650)){app.toast('開封後天數需為 1–3650 的整數');return false;}
    if(d.openedDate&&!d.openedShelfDays){app.toast('請填寫開封後使用天數');return false;}
    if(d.openedDate&&d.openedDate>app.today()){app.toast('開封日期不能晚於今天');return false;}
    if(prefix==='item'&&d.price!==null&&(!Number.isFinite(d.price)||d.price<0||d.price>10000000)){app.toast('購入金額需為 0 至 10,000,000 的數字');return false;}
    return true;
  }
  if($('itemTrackUsageToggle'))$('itemTrackUsageToggle').addEventListener('change',()=>{
    const tStatus=$('trackUsageStatus');
    if(tStatus)tStatus.textContent=$('itemTrackUsageToggle').checked?'已開啟・主頁卡片顯示使用次數與 +1 打卡':'已關閉・適合保養品、保健品或高單價日用品';
  });
  function updateForm(prefix) {
    const d=readForm(prefix),sample=L.normalize({...d,usageState:$(prefix+'Pending')?.checked?'pending':'active'});
    $(prefix+'EffectiveDate').textContent='提醒到期日：'+(sample.endDate||'未設定')+'（包裝與開封期限取較早日期）';
    $(prefix+'DateSource').textContent='日期來源：'+L.SOURCES[d.dateSource];
  }
  function decorate(item,prefix) {
    const d=readForm(prefix);
    const elapsed=prefix==='item'?document.getElementById('btnModeElapsed')?.classList.contains('active'):document.getElementById('btnNlpTrackElapsed')?.classList.contains('active');
    if(elapsed&&!d.openedDate)d.packageEndDate=null;
    Object.assign(item,d,{endDate:d.packageEndDate,updatedAt:Date.now(),snoozedUntil:null});L.normalize(item);return item;
  }
  for(const [prefix,id] of [['item','itemEndDate'],['nlp','nlpConfirmDate']])for(const event of ['input','change'])$(id)?.addEventListener(event,()=>{
    $(prefix+'PackageDate').value=$(id).value;formSources[prefix]='manual';$(prefix+'EstimateWrap').hidden=true;updateForm(prefix);
  });
  const settings=document.createElement('div');settings.className='settings-group feature-settings';
  settings.innerHTML=`<button type="button" class="settings-row-btn" id="manageSharedSpace"><span class="settings-icon" aria-hidden="true"><svg class="app-ui-icon" width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h18m-5-5 5 5-5 5M21 17H3m5-5-5 5 5 5"/></svg></span><span class="settings-info"><span class="settings-title">共享空間設定</span><span class="settings-desc" id="manageSharedSpaceDesc">管理目前共享空間、成員與編輯人</span></span><span class="settings-row-actions"><span class="settings-chevron" aria-hidden="true">›</span></span></button><div class="shared-sync-footer"><p id="syncStatus" aria-live="polite"></p></div>`;
  document.querySelector('#settingsModal .settings-version-wrap').before(settings);
  $('manageSharedSpace').onclick=()=>{if(!requireGoogleAuthForShared())return;if(connection)openSharedSettings();else openShared();};
  function changed() {
    if(applying)return;
    refresh();
    window.ExpiryGoogleAuth?.schedulePersonalSync?.();
  }
  function applySharedSnapshot(data,{dirty=false,fromRemote=false}={}) {
    if(!connection)throw new Error('請先建立或加入共享空間');
    const next=L.validateSnapshot(data);
    if(pruneSharedDeleted(next)&&!fromRemote)dirty=true;
    if(backfillSharedEditors(next)&&!fromRemote)dirty=true;
    next.settings=Object.fromEntries(Object.entries(next.settings).filter(([key])=>SHARED_SETTINGS.includes(key)));
    const dataKey=SHARED_DATA+connection.id, baseKey=SHARED_BASE+connection.id;
    const epoch=sharedResetEpoch;
    if(largeStore.available) {
      try {
        if(dirty){localStorage.setItem(SYNC,JSON.stringify({...connection,dirty:true}));sessionStorage.setItem(SYNC,JSON.stringify({...connection,dirty:true}));}
      } catch {
        throw new Error('儲存空間不足，共享變更未儲存');
      }
      largeStore.set(dataKey,next).then(ok=>{if(ok&&epoch===sharedResetEpoch)try{localStorage.removeItem(dataKey);}catch{}});
      if(dirty&&sharedBase)largeStore.set(baseKey,sharedBase).then(ok=>{if(ok&&epoch===sharedResetEpoch)try{localStorage.removeItem(baseKey);}catch{}});
    } else {
      const previous=localStorage.getItem(dataKey);let wrote=false;
      try {
        if(dirty&&sharedBase)localStorage.setItem(baseKey,JSON.stringify(sharedBase));
        localStorage.setItem(dataKey,JSON.stringify(next));
        wrote=true;
        if(dirty){localStorage.setItem(SYNC,JSON.stringify({...connection,dirty:true}));sessionStorage.setItem(SYNC,JSON.stringify({...connection,dirty:true}));}
      } catch {
        if(wrote){if(previous===null)localStorage.removeItem(dataKey);else localStorage.setItem(dataKey,previous);}
        throw new Error('儲存空間不足，共享變更未儲存');
      }
    }
    if(editorRoom===connection&&editorRecord){
      const canonical=next.items.find(item=>item.id===editorRecord.id);
      const content=item=>{const copy={...item};for(const key of ['createdBy','createdByAt','createdBySource','lastEditedBy','lastEditedAt','lastEditedBySource'])delete copy[key];return JSON.stringify(copy);};
      if(canonical&&content(canonical)===content(editorRecord))editorRecord=structuredClone(canonical);
    }
    sharedData=next;
    recordSharedCacheAccess(connection.id);
    if(dirty){connection.dirty=true;generation++;clearTimeout(syncTimer);syncTimer=setTimeout(()=>sync(false),0);}
    refresh();
  }
  function mutateShared(action) {
    const data=structuredClone(sharedData);action(data);
    const previous=new Map(['items','archivedItems','recentlyDeletedItems'].flatMap(key=>sharedData[key].map(item=>[item.id,{key,item}])));
    const now=Date.now();let editor;
    for(const key of ['items','archivedItems','recentlyDeletedItems'])for(const item of data[key]){
      const old=previous.get(item.id);
      if(!old||old.key!==key||JSON.stringify(old.item)!==JSON.stringify(item)){
        editor??=editorIdentity();
        if(!old){item.createdBy={...editor};item.createdByAt=now;}
        else if(old.item.createdBy){item.createdBy=structuredClone(old.item.createdBy);item.createdByAt=old.item.createdByAt;}
        item.lastEditedBy={...editor};item.lastEditedAt=now;item.lastEditedBySource='self-reported';
      }
    }
    applySharedSnapshot(data,{dirty:true});
  }
  function pruneSharedDeleted(data) {
    const now=Date.now(),before=data.recentlyDeletedItems.length;
    data.recentlyDeletedItems=data.recentlyDeletedItems.filter(item=>{
      const deletedAt=Number(item.deletedAt);
      return !Number.isFinite(deletedAt)||deletedAt<=0||now-deletedAt<7*86400000;
    });
    return data.recentlyDeletedItems.length!==before;
  }
  function backfillSharedEditors(data) {
    let changed=false;
    for(const key of ['items','archivedItems','recentlyDeletedItems'])for(const item of data[key]){
      const known=item.lastEditedBy?.name?item.lastEditedBy:editorProfile?.name?editorIdentity():null;
      if(!known)continue;
      if(!item.createdBy){item.createdBy=structuredClone(known);item.createdBySource='legacy-backfill';changed=true;}
      if(!item.lastEditedBy){item.lastEditedBy=structuredClone(known);changed=true;}
      if(!Number.isFinite(item.lastEditedAt)&&Number.isFinite(item.updatedAt)){item.lastEditedAt=item.updatedAt;changed=true;}
    }
    return changed;
  }
  function backfillCachedEditors() {
    if(!connection||connection.needsRead)return;
    const data=structuredClone(sharedData);
    if(backfillSharedEditors(data))applySharedSnapshot(data,{dirty:true});
  }
  function propagateEditorProfile(profile) {
    if(!connection||connection.needsRead||!profile?.id)return false;
    const nextName=String(profile.name||'未命名編輯人').slice(0,30);
    const nextAvatar=validAvatar(profile.avatar)?profile.avatar:'';
    const data=structuredClone(sharedData);
    let updated=false;
    for(const key of ['items','archivedItems','recentlyDeletedItems']){
      if(!Array.isArray(data[key]))continue;
      for(const item of data[key]){
        for(const field of ['createdBy','lastEditedBy','claimedBy','lastOperationBy']){
          const ref=item?.[field];
          if(ref&&ref.id===profile.id&&(ref.name!==nextName||(ref.avatar||'')!==nextAvatar)){
            ref.name=nextName;
            ref.avatar=nextAvatar;
            updated=true;
          }
        }
      }
    }
    if(Array.isArray(data.boardMessages)){
      for(const msg of data.boardMessages){
        const ref=msg?.author;
        if(ref&&ref.id===profile.id&&(ref.name!==nextName||(ref.avatar||'')!==nextAvatar)){
          ref.name=nextName;
          ref.avatar=nextAvatar;
          updated=true;
        }
      }
    }
    if(updated)applySharedSnapshot(data,{dirty:true});
    return updated;
  }
  function cleanupSharedDeleted() {
    if(!connection)return;
    const data=structuredClone(sharedData);
    if(pruneSharedDeleted(data))applySharedSnapshot(data,{dirty:true});
  }
  function safeEndpoint(value) {
    if(value!==SYNC_ENDPOINT)throw new Error('此裝置曾連線其他同步服務，請先中斷後重新加入');
    return SYNC_ENDPOINT;
  }
  function randomHex(bytes) {return [...crypto.getRandomValues(new Uint8Array(bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');}
  let creationChallenge='';
  function encodeInvite(c) {
    return btoa(String.fromCharCode(...(c.id+c.token).match(/../g).map(x=>parseInt(x,16)))).replace(/\+/g,'-').replace(/\//g,'_');
  }
  function decodeInvite(value) {
    const code=value.trim();
    if(/^OWNER1\.[A-Za-z0-9_-]{107}$/.test(code)){
      const hex=Array.from(atob(code.slice(7).replace(/-/g,'+').replace(/_/g,'/')),x=>x.charCodeAt(0).toString(16).padStart(2,'0')).join('');
      return [hex.slice(0,32),hex.slice(32,96),hex.slice(96,160)];
    }
    if(/^[A-Za-z0-9_-]{64}$/.test(code)){
      const hex=Array.from(atob(code.replace(/-/g,'+').replace(/_/g,'/')),x=>x.charCodeAt(0).toString(16).padStart(2,'0')).join('');
      return [hex.slice(0,32),hex.slice(32)];
    }
    const parts=code.split('.');
    if(parts.length===2&&/^[a-f0-9]{32}$/.test(parts[0])&&/^[a-f0-9]{64}$/.test(parts[1]))return parts;
    throw new Error('請貼上完整邀請碼');
  }
  function openShared() {
    if(!requireGoogleAuthForShared())return;
    let operating=false,creationReady=false,active=true,challengeId;
    creationChallenge='';
    const invite=connection?encodeInvite(connection):'';
    open('共享同步空間設定',`${connection?`<div id="sharedFriendInviteMount"></div><section class="shared-invite-panel" aria-labelledby="sharedInviteTitle"><h3 id="sharedInviteTitle">共享空間邀請碼</h3><p>家人在另一台裝置登入 Google 帳號並選擇「加入共享空間」，貼上此碼即可加入。</p><textarea id="sharedInviteCode" readonly rows="3" aria-label="共享空間邀請碼" spellcheck="false">${esc(invite)}</textarea>${button('copyInvite','複製完整邀請碼')}<p>邀請碼可讀取與修改共享資料，請只交給信任的人。</p></section>`:`<label>用戶名稱（加入時必填）<input id="sharedJoinName" maxlength="30" required autocomplete="nickname" placeholder="例如：小明" value="${esc(editorProfile?.name && editorProfile.name !== '未命名編輯人' ? editorProfile.name : '')}"></label><p id="sharedJoinNameError" role="alert" hidden></p><p>頭像可保持預設，加入後可在共享空間編輯人設定中修改。</p><label>加入家人的共享空間<input id="syncInvite" autocomplete="off" spellcheck="false" placeholder="貼上共享空間邀請碼"></label><p>建立新空間會從空白清單開始；加入空間只載入共享物品。本機物品與設定保持原樣。</p>`}<div class="feature-actions">${connection?button('disconnectSpace','中斷此裝置')+(connection.ownerToken?button('rotateInvite','更新邀請碼')+button('deleteSpace','刪除雲端共享空間'):''):button('createSpace','建立共享空間')+button('joinSpace','加入共享空間')}</div><p id="sharedDetail"></p>`,'shared');
    disposeFeature=()=>{active=false;if(challengeId!==undefined)window.turnstile?.remove(challengeId);};
    const sessionNotice=document.createElement('p');sessionNotice.textContent='此共享空間會自動綁定至你的 Google 帳號；登出後將清除此裝置快取，重新登入即可還原。';$('sharedDetail').before(sessionNotice);
    if(connection?.ownerToken){
      const recovery='OWNER1.'+btoa(String.fromCharCode(...(connection.id+connection.token+connection.ownerToken).match(/../g).map(x=>parseInt(x,16)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
      const panel=document.createElement('section');panel.className='shared-invite-panel';panel.innerHTML='<h3>建立者復原碼</h3><p>請自行保存在安全處。此碼可恢復建立者管理權限，請勿分享給其他成員。</p><textarea id="sharedOwnerRecovery" readonly rows="4" aria-label="建立者復原碼" spellcheck="false"></textarea>'+button('copyOwnerRecovery','複製建立者復原碼');$('sharedDetail').before(panel);$('sharedOwnerRecovery').value=recovery;
      $('copyOwnerRecovery').onclick=caught(async()=>{try{await navigator.clipboard.writeText(recovery);app.toast('建立者復原碼已複製');}catch{$('sharedOwnerRecovery').focus();$('sharedOwnerRecovery').select();app.toast('請複製已選取的建立者復原碼');}});
    }
    if(!connection) {
      $('createSpace').disabled=true;
      const createButton=$('createSpace');
      const joinButton=$('joinSpace'),inviteInput=$('syncInvite');
      const updateActions=()=>{
        if(!active)return;
        createButton.disabled=operating||!creationReady||!!inviteInput.value.trim();
        joinButton.disabled=operating;
      };
      inviteInput.addEventListener('input',updateActions);
      inviteInput.addEventListener('change',updateActions);
      const challenge=document.createElement('div');challenge.id='sharedCreationChallenge';createButton.closest('.feature-actions').before(challenge);
      challenge.textContent='正在確認建立空間的安全驗證…';
      (async()=>{
        const response=await fetch(SYNC_ENDPOINT+'/api/shared-config',{redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(10000)});
        if(!response.ok)throw new Error('無法確認安全驗證');
        const config=await response.json();if(!active)return;
        if(config.requireChallenge===false){creationReady=true;updateActions();challenge.remove();return;}
        if(!config.siteKey){challenge.textContent='暫時無法建立共享空間，請稍後再試。仍可加入既有空間。';return;}
        if(!window.turnstile)await new Promise((resolve,reject)=>{
          const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.onload=resolve;script.onerror=reject;document.head.append(script);
        });
        if(!active)return;challenge.textContent='';
        challengeId=window.turnstile.render(challenge,{sitekey:config.siteKey,action:'shared_create',callback:token=>{if(!active)return;creationChallenge=token;creationReady=true;updateActions();},'expired-callback':()=>{if(!active)return;creationChallenge='';creationReady=false;updateActions();},'error-callback':()=>{if(!active)return;creationChallenge='';creationReady=false;updateActions();}});
      })().catch(()=>{if(active)challenge.textContent='無法完成安全驗證，請關閉後重試。';});
      const resetActions=()=>{operating=false;updateActions();};
      $('createSpace').onclick=caught(async()=>{
        if(!active||connection||busy||operating||!creationReady||inviteInput.value.trim())return;
        operating=true;
        $('createSpace').disabled=true;$('joinSpace').disabled=true;
        try {
          connection={endpoint:SYNC_ENDPOINT,id:randomHex(16),token:randomHex(32),ownerToken:randomHex(32),revision:0,dirty:true,isolated:true,connectedAt:Date.now(),status:'待同步'};
          sharedBase=emptyShared();
          try {applySharedSnapshot(emptyShared());}catch(error){connection=null;throw error;}
          generation++;persistConnection();
          await sync(true);
          if(connection?.revision>0){window.ExpiryGoogleAuth?.syncSpaceBinding?.('shared',connection);if(active)openShared();}
          else {const reason=connection?.status||'未收到建立成功的回應';connection=null;creationReady=false;creationChallenge='';persistConnection();refresh();const notice=document.createElement('p');notice.setAttribute('role','alert');notice.textContent='建立未完成：'+reason+'。請關閉後重新驗證再試。';$('sharedCreationChallenge')?.after(notice);app.toast('建立未完成：'+reason);}
        } finally {resetActions();}
      });
      $('joinSpace').onclick=caught(async()=>{
        if(!active||connection||busy||operating)return;
        const nameInput=$('sharedJoinName'),name=nameInput.value.trim();
        const nameError=$('sharedJoinNameError');
        if(!name || name.length>30){
          nameError.textContent='請填寫用戶名稱（最多 30 字）';nameError.hidden=false;
          nameInput.setAttribute('aria-invalid','true');nameInput.focus();return;
        }
        nameError.hidden=true;nameInput.removeAttribute('aria-invalid');
        const [id,token,ownerToken]=decodeInvite($('syncInvite').value);
        const profile={id:editorProfile?.id||crypto.randomUUID(),name,avatar:validAvatar(editorProfile?.avatar)?editorProfile.avatar:''};
        localStorage.setItem(EDITOR_PROFILE,JSON.stringify(profile));editorProfile=profile;
        const profileRow=$('sharedEditorProfileSettings');
        if(profileRow){profileRow.querySelector('.settings-icon')?.replaceChildren(editorAvatar(profile));const d=profileRow.querySelector('.settings-desc');if(d)d.textContent=name;}
        const next={endpoint:SYNC_ENDPOINT,id,token,...(ownerToken?{ownerToken}:{}),revision:0,dirty:false};
        const epoch=sharedResetEpoch;
        operating=true;$('createSpace').disabled=true;$('joinSpace').disabled=true;
        try {
        const remote=await request(next,'POST',{revision:0,action:'registerMember',asMember:!ownerToken});
        if(epoch!==sharedResetEpoch||!isGoogleSignedIn())return;
        if(!remote.snapshot)throw new Error('共享空間不存在或邀請碼已失效');
        const data=L.validateSnapshot(remote.snapshot);connection={...next,revision:remote.revision,dirty:false,isolated:true,status:'已同步',lastSyncedAt:Date.now()};
        try {rememberSharedBase(data);applySharedSnapshot(data);}catch(e){connection=null;throw e;}
        generation++;persistConnection();refresh();if(active)openShared();
        window.ExpiryGoogleAuth?.syncSpaceBinding?.('shared',connection);
        } finally {resetActions();}
      });
    } else {
      window.ExpiryGoogleAuth?.renderFriendInvitePanel?.($('sharedFriendInviteMount'),{
        kind:'shared',
        spaceId:connection.id,
        spaceName:connection.name||'共享空間',
        token:connection.token,
        isOwner:Boolean(connection.ownerToken),
        memberSubs:Array.isArray(connection.accountSubs)?connection.accountSubs:[]
      });
      const roleText=connection.ownerToken?'您是建立者':'成員';
      $('sharedDetail').textContent=`${connection.name?`${connection.name} · ${connection.id.slice(0,8)}`:`空間 ${connection.id.slice(0,8)}`} · ${connection.status||'待同步'} · ${roleText}`;
      const namePanel=document.createElement('section');namePanel.className='shared-invite-panel';
      namePanel.innerHTML=`<h3>共享空間名稱</h3><p>自訂此共享空間的顯示名稱（會同步到你的 Google 帳號，方便跨裝置辨識與切換）。</p><input id="sharedSpaceNameInput" maxlength="30" autocomplete="off" placeholder="例如：家裡、和另一半的家" value="${esc(connection.name||'')}"><div class="feature-actions"><button type="button" id="saveSharedSpaceName" class="app-btn app-btn-secondary app-btn-block">儲存空間名稱</button></div>`;
      $('sharedDetail').before(namePanel);
      let savingSpaceName=false;
      $('saveSharedSpaceName').onclick=caught(async()=>{
        if(!connection||savingSpaceName)return;
        const btn=$('saveSharedSpaceName');
        savingSpaceName=true;
        if(btn){btn.disabled=true;btn.classList.add('is-loading');btn.innerHTML='<span class="app-btn-spinner" aria-hidden="true"></span>儲存中…';}
        try {
          const nextName=($('sharedSpaceNameInput')?.value||'').trim().slice(0,30);
          connection.name=nextName;
          persistConnection();
          renderSharedSpaceSwitcherPill();
          $('sharedDetail').textContent=`${connection.name?`${connection.name} · ${connection.id.slice(0,8)}`:`空間 ${connection.id.slice(0,8)}`} · ${connection.status||'待同步'} · ${roleText}`;
          if(window.ExpiryGoogleAuth?.isSignedIn?.()){
            await window.ExpiryGoogleAuth.syncSpaceBinding('shared',connection);
          }
          app.toast(nextName?`空間名稱已更新為「${nextName}」`:'已清除自訂空間名稱');
        } finally {
          savingSpaceName=false;
          if(btn?.isConnected){btn.disabled=false;btn.classList.remove('is-loading');btn.textContent='儲存空間名稱';}
        }
      });
      $('copyInvite').onclick=caught(async()=>{try{await navigator.clipboard.writeText(invite);app.toast('完整邀請碼已複製');}catch{$('sharedInviteCode').focus();$('sharedInviteCode').select();app.toast('請複製已選取的完整邀請碼');}});
      $('sharedInviteCode').onclick=()=> $('sharedInviteCode').select();
      let leavingSpace=false;
      $('disconnectSpace').onclick=caught(async()=>{
        if(busy||leavingSpace){app.toast('請等待同步完成');return;}
        const current=connection;
        if(!current)return;
        const confirmMsg=current.ownerToken
          ?'確定離開此共享空間？將從你的 Google 帳號解除此空間綁定並清空此裝置快取（如需刪除整個雲端空間，請改用「刪除雲端空間」）。'
          :'確定離開此共享空間？將從你的 Google 帳號解除綁定並清空此裝置的共享物品與快取，本機物品不受影響。';
        if(!confirm(confirmMsg))return;
        const btn=$('disconnectSpace');
        leavingSpace=true;busy=true;
        if(btn){btn.disabled=true;btn.classList.add('is-loading');btn.innerHTML='<span class="app-btn-spinner" aria-hidden="true"></span>離開中…';}
        try {
          const removedId=current.id;
          if(window.ExpiryGoogleAuth?.isSignedIn?.()){
            await window.ExpiryGoogleAuth.removeSpaceBinding('shared',removedId);
          }
          evictSharedSpaceCache(removedId);
          resetSharedSpace();
          app.toast('已離開共享空間');
        } finally {
          leavingSpace=false;busy=false;
          if(btn?.isConnected){btn.disabled=false;btn.classList.remove('is-loading');btn.textContent='中斷此裝置同步';}
        }
      });
      if(connection.ownerToken) {
        $('rotateInvite').onclick=caught(async()=>{
          if(busy||conflict)throw new Error('請先完成同步或處理衝突');
          if(!confirm('更新邀請碼後，舊邀請碼立即失效，其他成員需使用新碼重新加入。'))return;
          const btn=$('rotateInvite');
          const current=connection,nextToken=randomHex(32);busy=true;
          if(btn){btn.disabled=true;btn.classList.add('is-loading');btn.innerHTML='<span class="app-btn-spinner" aria-hidden="true"></span>更新中…';}
          try {const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(nextToken));
            const result=await request(current,'POST',{revision:current.revision,nextTokenHash:[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('')});
            if(result.conflict)throw new Error('雲端已有新資料，請立即同步後再更新邀請碼');
            current.token=nextToken;current.revision=result.revision;persistConnection();
            stopLiveUpdates();startLiveUpdates();
            await window.ExpiryGoogleAuth?.syncSpaceBinding?.('shared',current);
            openShared();app.toast('邀請碼已更新，舊碼已失效');
          } finally {busy=false;if(btn?.isConnected){btn.disabled=false;btn.classList.remove('is-loading');btn.textContent='更新邀請碼';}}
        });
        $('deleteSpace').onclick=caught(async()=>{
          if(busy)throw new Error('請等待同步完成');
          if(!confirm('確定刪除整個雲端共享空間？所有成員的邀請碼將失效，本機資料保留。'))return;
          const btn=$('deleteSpace');
          const current=connection,deletedId=current.id;busy=true;
          if(btn){btn.disabled=true;btn.classList.add('is-loading');btn.innerHTML='<span class="app-btn-spinner" aria-hidden="true"></span>刪除中…';}
          try{
            await request(current,'DELETE');
            await window.ExpiryGoogleAuth?.removeSpaceBinding?.('shared',deletedId);
            evictSharedSpaceCache(deletedId);
            resetSharedSpace();
            dialog.close();
            app.toast('共享空間已刪除');
          }finally{busy=false;if(btn?.isConnected){btn.disabled=false;btn.classList.remove('is-loading');btn.textContent='刪除雲端共享空間';}}
        });
      }
    }
  }
  async function request(c,method,data) {
    if(!isGoogleSignedIn())throw new Error('請先登入 Google 帳號以使用共享空間');
    if(!c.editorToken){c.editorToken=randomHex(32);if(c===connection)persistConnection();}
    if(method==='PUT'||data?.action==='registerMember')data={...data,editorProfile:editorIdentity()};
    const userSession=window.ExpiryGoogleAuth?.getSessionToken?.();
    const reqSig=createSharedSignal(15000);
    let response;
    try {
      response=await fetch(`${safeEndpoint(c.endpoint)}/api/spaces/${c.id}`,{method,headers:{Authorization:'Bearer '+c.token,...(c.ownerToken?{'X-Space-Owner':c.ownerToken}:{}),'X-Editor-Token':c.editorToken,...(userSession?{'X-User-Session':userSession}:{}),...(method==='PUT'&&c.revision===0&&creationChallenge?{'X-Turnstile-Token':creationChallenge}:{}),...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined,redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:reqSig.signal});
    } finally {
      reqSig.cleanup();
    }
    const body=await response.json().catch(()=>({message:'同步服務回應格式不正確'}));
    if(response.ok&&Array.isArray(body.members)){c.members=body.members;if(Array.isArray(body.accountSubs))c.accountSubs=body.accountSubs;if(c===connection){persistConnection();try{document.dispatchEvent(new CustomEvent('expiry-shared-members-updated'));}catch{}}}
    if(response.status===409)return {...body,conflict:true};
    if(response.status===429){c.retryAfter=Date.now()+Math.max(60,Math.min(3600,Number(response.headers.get('Retry-After'))||60))*1000;throw new Error(body.message||'同步過於頻繁，請稍後再試');}
    if(response.status===401&&/登入 Google 帳號|過期|無效/.test(body.message||'')) {
      window.ExpiryGoogleAuth?.handleSessionExpired?.(body.message);
      const error=new Error(body.message||'登入狀態已過期，請重新登入 Google 帳號');error.status=401;throw error;
    }
    if(c===connection && (([401,403].includes(response.status)&&/移除共享空間|邀請碼不正確或已失效/.test(body.message||'')) || [404,410].includes(response.status))) {
      resetSharedSpace();app.toast('已離開共享空間，共享物品已清空');
    }
    if(data?.action==='registerMember'&&((response.status===400&&body.message==='邀請碼格式不正確')||(response.status===403&&body.message==='只有建立者可以更新邀請碼')))throw new Error('雲端共享服務尚未更新，請部署新版後端後再查看成員');
    if(!response.ok){const error=new Error(body.message||'同步失敗，資料保留於本機');error.status=response.status;throw error;}return body;
  }
  let syncFlight=null;
  let syncRetryCount=0;
  let manualSyncRequested=false;
  function updateSharedSyncUi() {
    const btn=$('sharedLiveSyncNow'), label=$('sharedLiveSyncLabel');
    const syncing=!!(busy||syncFlight);
    if(btn)btn.disabled=syncing;
    if(label)label.textContent=syncing?'同步中…':'立即同步';
  }
  function showSharedSyncError(message) {
    if(dialog.open&&dialogPurpose==='sharedSettings'&&$('featureDialogError')) {
      $('featureDialogError').textContent=message||'';
    }
  }
  function retryPendingSync(current) {
    if(connection!==current||conflict||liveBlockedKey===liveIdentity()||!navigator.onLine||(!current.dirty&&liveRevision<=current.revision))return;
    const delay=Math.max(Math.min(300000,1000*2**Math.min(syncRetryCount++,9)),(current.retryAfter||0)-Date.now());
    clearTimeout(syncTimer);syncTimer=setTimeout(()=>sync(false),delay+Math.random()*500);
  }
  function stopLiveUpdates() {
    clearTimeout(liveRetryTimer);clearTimeout(liveHeartbeatTimer);clearTimeout(livePongTimer);
    liveRetryTimer=null;liveHeartbeatTimer=null;livePongTimer=null;
    const socket=liveSocket;liveSocket=null;liveKey='';liveRevision=0;
    if(socket){socket.onclose=null;socket.close();}
  }
  function liveIdentity(){return connection?[connection.endpoint,connection.id,connection.token,connection.ownerToken||'',connection.editorToken||''].join('|'):'';}
  function resetLiveBackoffAndStart() {
    clearTimeout(liveRetryTimer);liveRetryTimer=null;liveAttempts=0;
    startLiveUpdates();
  }
  function requestLiveRevision() {
    if(connection&&!conflict&&(connection.dirty||liveRevision>connection.revision))sync(false);
  }
  function startLiveUpdates() {
    if(!isGoogleSignedIn()||!connection||connection.revision<1||document.hidden||!navigator.onLine){stopLiveUpdates();return;}
    const key=liveIdentity();if(liveBlockedKey===key)return;
    if(liveSocket&&liveKey===key)return;
    if(liveRetryTimer&&liveKey===key)return;
    stopLiveUpdates();liveKey=key;
    const current=connection;let socket;
    try {
      const endpoint=new URL(safeEndpoint(current.endpoint));endpoint.protocol='wss:';endpoint.pathname='/api/spaces/'+current.id;
      socket=new WebSocket(endpoint.href,['expiry-sync','token.'+current.token,...(current.ownerToken?['owner.'+current.ownerToken]:[]),...(current.editorToken?['editor.'+current.editorToken]:[])]);
    } catch {return;}
    liveSocket=socket;
    const heartbeat=()=>{
      if(liveSocket!==socket||socket.readyState!==WebSocket.OPEN)return;
      socket.send('ping');livePongTimer=setTimeout(()=>socket.close(),20000);
    };
    socket.onopen=()=>{if(liveSocket!==socket)return;liveAttempts=0;liveHeartbeatTimer=setTimeout(heartbeat,60000);};
    socket.onmessage=event=>{
      if(liveSocket!==socket||connection!==current||liveIdentity()!==key)return;
      if(event.data==='pong'){clearTimeout(livePongTimer);liveHeartbeatTimer=setTimeout(heartbeat,60000);return;}
      let message;try{message=JSON.parse(event.data);}catch{return;}
      if(message.type==='revision'&&Number.isSafeInteger(message.revision)&&message.revision>0){
        liveRevision=Math.max(liveRevision,message.revision);requestLiveRevision();
      } else if(message.type==='deleted'||message.type==='revoked') {
        resetSharedSpace();app.toast(message.type==='deleted'?'共享空間已刪除，共享物品已清空':'已離開共享空間，共享物品已清空');
      }
    };
    socket.onclose=event=>{
      if(liveSocket!==socket)return;
      liveSocket=null;clearTimeout(liveHeartbeatTimer);clearTimeout(livePongTimer);
      if(event.code===4003||event.code===4004){resetSharedSpace();app.toast('已離開共享空間，共享物品已清空');return;}
      if(connection!==current||document.hidden||!navigator.onLine)return;
      const delay=Math.min(300000,1000*2**Math.min(liveAttempts++,9))+Math.random()*500;
      liveRetryTimer=setTimeout(()=>{liveRetryTimer=null;startLiveUpdates();},delay);
    };
  }
  function sync(manual=false) {
    if(manual)manualSyncRequested=true;
    if(syncFlight){
      updateSharedSyncUi();
      if(manual)app.toast('正在同步中，請稍候');
      return syncFlight;
    }
    syncFlight=performSync(manual).finally(()=>{
      syncFlight=null;
      manualSyncRequested=false;
      updateSharedSyncUi();
      if(connection&&!conflict&&!(connection.retryAfter>Date.now())&&['已同步','本機變更待同步'].includes(connection.status)&&liveRevision>connection.revision){clearTimeout(syncTimer);syncTimer=setTimeout(()=>sync(false),250);}
    });
    updateSharedSyncUi();
    return syncFlight;
  }
  let sharedMemberRegisteredKey='';
  async function ensureSharedMemberRegistered(current) {
    if(!isGoogleSignedIn()||!current||current.revision<1||!navigator.onLine)return;
    const profile=editorIdentity();
    const sig=`${current.id}|${profile.name}|${profile.avatar?profile.avatar.length:0}`;
    if(sharedMemberRegisteredKey===sig)return;
    sharedMemberRegisteredKey=sig;
    try {
      await request(current,'POST',{revision:0,action:'registerMember'});
    } catch {
      if(sharedMemberRegisteredKey===sig)sharedMemberRegisteredKey='';
    }
  }
  async function performSync(manual=false) {
    if(!isGoogleSignedIn()){stopLiveUpdates();if(manual)requireGoogleAuthForShared();return;}
    const isManual=()=>manual||manualSyncRequested;
    await idbReady;
    cleanupSharedDeleted();
    if(!connection){if(isManual()){showSharedSyncError('請先建立或加入共享空間');app.toast('請先在共享空間頁建立或加入空間');}return;}
    if(connection.retryAfter>Date.now()){
      retryPendingSync(connection);
      if(isManual()){
        const waitSec=Math.max(1,Math.ceil((connection.retryAfter-Date.now())/1000));
        const msg=`同步暫停中，請約 ${waitSec} 秒後再試`;
        showSharedSyncError(msg);app.toast(msg);
      }
      return;
    }
    if(busy){if(isManual())app.toast('正在同步中，請稍候');return;}
    if(conflict){if(isManual())showConflict();return;}
    if(!navigator.onLine){connection.status='離線，變更已保存在本機';persistConnection();refresh();if(isManual()){showSharedSyncError(connection.status);app.toast(connection.status);}return;}
    busy=true;const current=connection;let again=false;current.status='同步中';updateSharedSyncUi();refresh();
    try {
      for(let attempt=0;attempt<3;attempt++) {
      const version=generation;
      const payload=current.dirty?{revision:current.revision,snapshot:await sharedSnapshot()}:null;
      const result=await request(current,payload?'PUT':'GET',payload);
      if(connection!==current)return;
      if(result.conflict||(!payload&&result.snapshot&&(generation!==version||current.dirty))) {
        const merged=L.rebaseShared(sharedBase||emptyShared(),sharedData,result.snapshot);
        if(merged.conflicts.length){conflict={...result,conflict:true};current.status='同一物品有其他裝置變更，請處理同步衝突';app.toast(current.status);showConflict();return;}
        applySharedSnapshot(merged.snapshot,{dirty:true});rememberSharedBase(result.snapshot);current.revision=result.revision;current.needsRead=false;
        again=true;continue;
      }
      if(payload){
        current.revision=result.revision;liveRevision=result.revision;rememberSharedBase(result.snapshot||payload.snapshot);
        if(generation===version){current.dirty=false;if(result.snapshot)applySharedSnapshot(result.snapshot,{fromRemote:true});}
      }
      else if(result.snapshot&&(result.revision!==current.revision||current.needsRead)) {
        current.revision=result.revision;current.needsRead=false;liveRevision=result.revision;
        rememberSharedBase(result.snapshot);applySharedSnapshot(result.snapshot,{fromRemote:true});
      } else if(!result.snapshot&&current.revision>0)throw new Error('共享空間已刪除，請中斷後重新建立');
      else if(result.snapshot&&Number.isSafeInteger(result.revision)){liveRevision=result.revision;}
      again=current.dirty;
      if(again)continue;
      break;
      }
      if(connection===current&&current.revision>0){
        ensureSharedMemberRegistered(current).catch(()=>{});
      }
      current.status=current.dirty?'本機變更待同步':'已同步';current.lastSyncedAt=Date.now();showSharedSyncError('');if(isManual())app.toast(current.status);
      syncRetryCount=0;
    } catch(error) {again=false;if(connection===current)current.status=error.message+'；本機資料保留';if(isManual())showSharedSyncError(error.message);if(isManual()||current.dirty)app.toast(error.message);if(![400,401,403,404,410,413,415].includes(error.status))retryPendingSync(current);}
    finally {busy=false;if(connection===current){persistConnection();if(again&&!conflict){clearTimeout(syncTimer);syncTimer=setTimeout(()=>sync(false),250);}}updateSharedSyncUi();refresh();}
  }
  function showConflict() {
    const remote=conflict;if(!remote?.snapshot){app.toast('同步衝突，請稍後再試');return;}
    open('同步衝突',`<p>此裝置的共享資料：${counts(sharedData)}</p><p>雲端共享資料：${counts(L.validateSnapshot(remote.snapshot))}</p><p>合併時同識別碼採用雲端資料。採用雲端資料會取代此裝置尚未同步的共享變更，可先匯出共享備份。</p><div class="feature-actions">${button('conflictBackup','匯出共享備份')}${button('conflictMerge','合併並同步')}${button('conflictRemote','採用雲端資料')}</div>`,'conflict');
    $('conflictBackup').onclick=()=>downloadable(sharedData,'共享空間備份_'+app.today()+'.json');
    $('conflictMerge').onclick=caught(async()=>{applySharedSnapshot(L.mergeSnapshots(sharedData,remote.snapshot),{dirty:true});rememberSharedBase(remote.snapshot);connection.revision=remote.revision;conflict=null;dialog.close();await sync(true);});
    $('conflictRemote').onclick=caught(async()=>{
      const before=generation;rememberSharedBase(remote.snapshot);applySharedSnapshot(remote.snapshot);connection.revision=remote.revision;
      connection.dirty=generation!==before;connection.status=connection.dirty?'本機變更待同步':'已同步';
      connection.lastSyncedAt=Date.now();conflict=null;persistConnection();dialog.close();refresh();
    });
  }
  function sheet(item) {
    if(!item)return;
    $('btnSheetAddShared').hidden=app.sheetScope()==='shared';
    if($('btnSheetAddLocal'))$('btnSheetAddLocal').hidden=app.sheetScope()!=='shared';
    $('btnSheetPending').hidden=app.sheetScope()==='shared';
    const useBtn=$('btnSheetUseToday');
    if(useBtn){
      const canUse=app.sheetScope()==='local'&&item.usageState!=='pending';
      useBtn.hidden=!canUse;
      if(canUse){
        const uses=Number.isInteger(item.usageCount)&&item.usageCount>0?item.usageCount:0;
        const usedToday=item.lastUsedDate===app.today();
        $('btnSheetUseTodayText').textContent=usedToday?`再記一次使用（今日已打卡・累計 ${uses} 次）`:uses>0?`記錄今日使用 (+1) · 已用 ${uses} 次`:'記錄今日使用 (+1)';
        useBtn.classList.toggle('use-today-done',usedToday);
      }
    }
    const claimBtn=$('btnSheetClaim');
    if(claimBtn){
      const isShared=app.sheetScope()==='shared';
      claimBtn.hidden=!isShared;
      if(isShared){
        const me=editorIdentity();
        const claimedByMe=item.claimedBy?.id===me.id;
        $('btnSheetClaimText').textContent=claimedByMe?'取消認領':item.claimedBy?`改由我處理（目前：${item.claimedBy.name}）`:'我來處理';
        claimBtn.classList.toggle('claim-active',claimedByMe);
      }
    }
    const old=$('sheetLifecycleDetails');if(old)old.remove();
    const detail=document.createElement('div');detail.id='sheetLifecycleDetails';detail.className='feature-sheet-detail';
    const dateSource=item.dateSource==='legacy'?'未記錄':L.SOURCES[item.dateSource]||'未記錄';
    const parts=[`日期來源：${dateSource}`];
    const uses=Number.isInteger(item.usageCount)&&item.usageCount>0?item.usageCount:0;
    const price=typeof item.price==='number'&&Number.isFinite(item.price)&&item.price>0?item.price:0;
    if(uses>0||price>0){
      const costText=price>0&&uses>0?`・每次約 $${Math.round(price/uses)}`:price>0?`・購入 $${Math.round(price)}`:'';
      parts.push(`使用紀錄：累計 ${uses} 次${costText}`);
    }
    detail.textContent=parts.join(' ｜ ');
    $('sheetDetailsList').append(detail);
    $('sheetSharedEditor')?.remove();
    if(app.sheetScope()==='shared'){
      const editor=sharedEditorDetails(item);editor.id='sheetSharedEditor';$('sheetDetailsList').append(editor);
    }
  }
  function stripCategoryMeta(cat) {
    if(!cat||typeof cat!=='object')return {label:'其他',emoji:'📦',items:[]};
    const clean=structuredClone(cat);
    delete clean.isPreset;
    delete clean.isCustom;
    return clean;
  }
  function categorySignature(cat) {
    return JSON.stringify(stripCategoryMeta(cat));
  }
  function resolvePresetCategoryId(catId,cat) {
    const presets=window.DEFAULT_CATEGORIES||{};
    if(catId&&Object.hasOwn(presets,catId))return catId;
    if(!cat||typeof cat!=='object')return null;
    const isSynthetic=typeof catId==='string'&&(catId.startsWith('shared_')||catId.startsWith('local_'));
    if(!isSynthetic&&!cat.isPreset)return null;
    const sig=categorySignature(cat);
    for(const [id,preset] of Object.entries(presets)) {
      if(categorySignature(preset)===sig)return id;
    }
    for(const [id,preset] of Object.entries(presets)) {
      if(preset.label===cat.label&&(cat.isPreset||preset.emoji===cat.emoji))return id;
    }
    return null;
  }
  let addingToShared=false;
  $('btnSheetAddShared').onclick=async()=>{
    if(addingToShared||app.sheetScope()!=='local')return;
    if(!requireGoogleAuthForShared('請先登入 Google 帳號，即可將物品加入共享空間'))return;
    if(!connection){openShared();app.toast('請先建立或加入共享空間，再點擊「加入共享空間」');return;}
    const source=app.data().items.find(item=>item.id===app.activeId());if(!source)return;
    const room=connection,rawCategory=app.categories()[source.category]||{label:'其他',emoji:'📦',items:[]},category=stripCategoryMeta(rawCategory);
    const copy=structuredClone(source);if(copy.usageState==='pending'){copy.usageState='active';if(!copy.startDate)copy.startDate=app.today();copy.plannedStartDate=null;}copy.id=crypto.randomUUID();copy.createdAt=copy.updatedAt=Date.now();
    addingToShared=true;$('btnSheetAddShared').disabled=true;
    try {
      const prepared=await sharedSnapshot({items:[copy],settings:{}});
      if(connection!==room)throw new Error('共享空間已變更，請重新加入物品');
      mutateShared(data=>{
        const record=prepared.items[0],existingCats=sharedCategories();
        const presetId=resolvePresetCategoryId(copy.category,rawCategory);
        if(presetId&&existingCats[presetId]) {
          record.category=presetId;
        } else {
          const sig=categorySignature(category);
          const existing=existingCats[copy.category];
          if(!existing||categorySignature(existing)!==sig) {
            const matched=Object.entries(existingCats).find(([,v])=>categorySignature(v)===sig);
            if(matched) {
              record.category=matched[0];
            } else {
              const id='shared_'+crypto.randomUUID(),key='lifespan_tracker_custom_categories_v1',cats=JSON.parse(data.settings[key]||'{}');
              cats[id]=category;data.settings[key]=JSON.stringify(cats);record.category=id;
            }
          }
        }
        data.items.unshift(record);
      });
      app.closeSheet();app.toast('已加入共享空間，本機物品保留');
    } catch(error){app.toast(error.message);}
    finally {addingToShared=false;$('btnSheetAddShared').disabled=false;}
  };
  let addingToLocal=false;
  const SHARED_ONLY_FIELDS=['claimedBy','claimedAt','createdBy','createdByAt','lastEditedBy','lastEditedAt','lastOperation','lastOperationAt','lastOperationBy'];
  async function copySharedItemsToLocal(sourceItems) {
    if(!Array.isArray(sourceItems)||!sourceItems.length)throw new Error('共享空間目前沒有可加入的物品');
    const localSnap=snapshot();
    const localCats=structuredClone(app.categories());
    const sharedCats=sharedCategories();
    const customKey='lifespan_tracker_custom_categories_v1';
    let customCats={};
    try {customCats=JSON.parse(localSnap.settings[customKey]||'{}');}catch {customCats={};}
    let customChanged=false;
    const matchedCatBySignature=new Map();
    for(const [id,val] of Object.entries(localCats))matchedCatBySignature.set(categorySignature(val),id);
    const now=Date.now();
    for(let i=sourceItems.length-1;i>=0;i--) {
      const source=sourceItems[i];
      if(!source||typeof source!=='object')continue;
      const copy=structuredClone(source);
      for(const k of SHARED_ONLY_FIELDS)delete copy[k];
      copy.id=crypto.randomUUID();
      copy.createdAt=copy.updatedAt=now;
      const rawCat=sharedCats[source.category]||{label:'其他',emoji:'📦',items:[]};
      const cat=stripCategoryMeta(rawCat);
      const presetId=resolvePresetCategoryId(source.category,rawCat);
      if(presetId&&localCats[presetId]) {
        copy.category=presetId;
      } else {
        const sig=categorySignature(cat);
        const existing=localCats[copy.category];
        if(!existing||categorySignature(existing)!==sig) {
          if(matchedCatBySignature.has(sig)) {
            copy.category=matchedCatBySignature.get(sig);
          } else {
            const id='local_'+crypto.randomUUID();
            customCats[id]=cat;
            localCats[id]=cat;
            matchedCatBySignature.set(sig,id);
            copy.category=id;
            customChanged=true;
          }
        }
      }
      localSnap.items.unshift(copy);
    }
    if(customChanged)localSnap.settings[customKey]=JSON.stringify(customCats);
    await applySnapshot(localSnap,{recovery:false});
    changed();
  }
  if($('btnSheetAddLocal'))$('btnSheetAddLocal').onclick=async()=>{
    if(addingToLocal||app.sheetScope()!=='shared')return;
    const source=sharedData.items.find(item=>item.id===app.activeId());if(!source)return;
    addingToLocal=true;$('btnSheetAddLocal').disabled=true;
    try {
      await copySharedItemsToLocal([source]);
      app.closeSheet();app.toast('已加入本機物品，共享物品保留');
    } catch(error){app.toast(error.message);}
    finally {addingToLocal=false;$('btnSheetAddLocal').disabled=false;}
  };
  function sharedCategories() {
    const cats=structuredClone(window.DEFAULT_CATEGORIES||{other:{label:'其他'}});
    for(const key of SHARED_SETTINGS) {
      if(key===L.BOARD_SETTING_KEY)continue;
      let values;try {values=JSON.parse(sharedData.settings[key]||(key.includes('deleted')?'[]':'{}'));}catch {continue;}
      if(key.includes('deleted')){for(const id of values)delete cats[id];}
      else for(const [id,value] of Object.entries(values))cats[id]={...cats[id],...value};
    }
    return cats;
  }
  function saveSharedUI() {localStorage.setItem(SHARED_UI,JSON.stringify(sharedUI));renderShared();}
  const sharedSortLabels={custom:'自訂義順序',expiry_asc:'到期日 升冪',expiry_desc:'到期日 降冪',created_desc:'加入時間 降冪',created_asc:'加入時間 升冪',name_asc:'名稱'};
  function openSharedSort() {
    const ids=sharedData.items.map(item=>item.id);
    let order=[...new Set([...(sharedUI.order||[]).filter(id=>ids.includes(id)),...ids])];
    function render() {
      const options=$('sortModalOptionsList').cloneNode(true);
      options.removeAttribute('id');
      for(const card of options.querySelectorAll('[data-sort]')) {
        const mode=card.dataset.sort;
        delete card.dataset.sort;card.dataset.sharedSort=mode;
        card.classList.toggle('active',sharedUI.sort===mode);
        card.setAttribute('aria-pressed',String(sharedUI.sort===mode));
        const description=card.querySelector('.sort-card-desc');
        description.textContent=description.textContent.replaceAll('主頁','共享');
      }
      const nameOption=options.querySelector('[data-shared-sort="created_asc"]').cloneNode(true);
      nameOption.dataset.sharedSort='name_asc';nameOption.classList.toggle('active',sharedUI.sort==='name_asc');nameOption.setAttribute('aria-pressed',String(sharedUI.sort==='name_asc'));
      nameOption.querySelector('.sort-card-title').textContent=sharedSortLabels.name_asc;
      nameOption.querySelector('.sort-card-desc').textContent='依物品名稱排列共享物品';options.append(nameOption);
      const customSection=$('customOrderSection').cloneNode(true);customSection.removeAttribute('id');customSection.style.display=sharedUI.sort==='custom'?'block':'none';
      const customList=customSection.querySelector('.custom-order-items-list');customList.removeAttribute('id');
      customList.innerHTML=order.map((id,index)=>`<div class="order-item-row"><div class="order-item-left"><span class="order-rank-badge">${String(index+1).padStart(2,'0')}</span><span class="order-item-title">${esc(sharedData.items.find(item=>item.id===id)?.name||'')}</span></div><div class="order-item-actions"><button type="button" class="btn-move-order btn-move-up" data-shared-order="${index}" data-step="-1" aria-label="上移" ${index===0?'disabled':''}>▲</button><button type="button" class="btn-move-order btn-move-down" data-shared-order="${index}" data-step="1" aria-label="下移" ${index===order.length-1?'disabled':''}>▼</button></div></div>`).join('');
      open('排序方式與自訂順序',`<p class="modal-section-intro">選擇共享空間物品清單的排列依據與順序：</p>${options.outerHTML}${customSection.outerHTML}`,'sharedSort');
      dialog.querySelectorAll('[data-shared-sort]').forEach(el=>el.onclick=()=>{sharedUI.sort=el.dataset.sharedSort;sharedUI.order=order;saveSharedUI();render();});
      dialog.querySelectorAll('[data-shared-order]').forEach(el=>el.onclick=()=>{const index=Number(el.dataset.sharedOrder),next=index+Number(el.dataset.step);[order[index],order[next]]=[order[next],order[index]];sharedUI.order=order;saveSharedUI();render();});
    }
    render();
  }
  document.querySelectorAll('[data-shared-filter]').forEach(button=>button.onclick=()=>{sharedPillFilter=button.dataset.sharedFilter;renderShared();});
  $('sharedSort').onclick=openSharedSort;
  const sharedSettings=document.createElement('button');
  sharedSettings.type='button';sharedSettings.id='sharedSettingsButton';sharedSettings.setAttribute('aria-label','共享空間設定');sharedSettings.title='共享空間設定';
  sharedSettings.innerHTML='<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="9" cy="18" r="2" fill="currentColor"/></svg>';
  sharedSettings.querySelector('svg').setAttribute('aria-hidden','true');
  const sharedSettingsLabel=document.createElement('span');sharedSettingsLabel.textContent='共享空間設定';sharedSettings.append(sharedSettingsLabel);
  const sharedCountSettings=document.createElement('div');sharedCountSettings.className='shared-count-settings';
  $('sharedSortCount').after(sharedCountSettings);sharedCountSettings.append(sharedSettings,$('sharedSort'));sharedSettings.onclick=openSharedSettings;
  function openSharedSettings() {
    if(!requireGoogleAuthForShared())return;
    cleanupSharedDeleted();
    const settingsRow=(source,id,title,description,icon)=>{
      const row=$(source).cloneNode(true);row.id=id;
      row.querySelectorAll('[id]').forEach(node=>node.removeAttribute('id'));
      row.querySelector('.settings-title').textContent=title;
      row.querySelector('.settings-desc').textContent=description;
      row.querySelector('.trash-badge-count')?.remove();
      if(icon)row.querySelector('.settings-icon').innerHTML=icon;
      return row.outerHTML;
    };
    const currentSpaceLabel=connection?((connection.name||'').trim()||`空間 ${connection.id.slice(0,8)}`):'';
    const manage=settingsRow('btnOpenArchive','sharedSpaceManage','目前空間與邀請管理',currentSpaceLabel?`${currentSpaceLabel} · 改名、好友邀請與邀請碼`:'建立或加入共享空間',sharedSettings.querySelector('svg').outerHTML);
    const copyAllLocal=settingsRow('btnOpenArchive','sharedCopyAllToLocal','全部加入本機物品',sharedData.items.length?`將共享空間的 ${sharedData.items.length} 項物品複製到本機（共享物品保留）`:'共享空間目前沒有物品','<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21V9M6 15l6-6 6 6M4 7V3h16v4"/></svg>');
    const archive=settingsRow('btnOpenArchive','sharedArchivedRecords','已封存共享空間物品','永久封存不刪除，隨時可解除封存');
    const deleted=settingsRow('btnOpenRecentlyDeleted','sharedDeletedRecords','最近刪除共享空間物品','保留 7 天內刪除之物品，7 天後自動清除');
    const profile=settingsRow('btnOpenArchive','sharedEditorProfile','共享空間編輯人',editorProfile?.name||'自訂編輯人名稱與頭像',editorAvatar(editorProfile).outerHTML);
    const members=settingsRow('btnOpenArchive','sharedMembers','查看共享空間成員','查看成員與編輯人資訊','<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6M21 21v-3a6 6 0 0 0-4-5.65"/></svg>');
    open('共享空間設定',`<div class="settings-group">${manage}${profile}${members}</div><div class="settings-group">${copyAllLocal}${archive}${deleted}</div><div class="feature-actions">${button('sharedLiveSyncNow','<span id="sharedLiveSyncLabel">立即同步</span>')}</div>`,'sharedSettings');
    const syncTime=document.createElement('span');syncTime.id='sharedLastSyncTime';syncTime.setAttribute('aria-live','polite');
    $('sharedLiveSyncNow').append(syncTime);updateSharedSyncTime();updateSharedSyncUi();
    $('sharedLiveSyncNow').onclick=()=>{showSharedSyncError('');sync(true);};
    $('sharedMembers').onclick=openSharedMembers;
    $('sharedEditorProfile').onclick=()=>editProfile(true);
    const deletedCount=sharedData.recentlyDeletedItems.length;
    if(deletedCount){const badge=document.createElement('span');badge.id='sharedTrashBadgeCount';badge.className='trash-badge-count';badge.textContent=deletedCount;badge.setAttribute('aria-label',`最近刪除 ${deletedCount} 項`);$('sharedDeletedRecords').querySelector('.settings-row-actions').prepend(badge);}
    $('sharedSpaceManage').onclick=openShared;
    $('sharedCopyAllToLocal').onclick=()=>{
      if(!sharedData.items.length){app.toast('共享空間目前沒有物品');return;}
      const count=sharedData.items.length;
      open('全部加入本機物品',`<p>將共享空間目前的 ${count} 項物品複製到本機物品清單？</p><p>共享空間原有物品會保留，不會被刪除；本機既有物品也會保留。</p><div class="feature-actions">${button('sharedCopyAllCancel','取消')}${button('sharedCopyAllConfirm','確認加入本機')}</div>`,'sharedCopyAllToLocal');
      $('sharedCopyAllCancel').onclick=openSharedSettings;
      $('sharedCopyAllConfirm').onclick=caught(async()=>{
        if(addingToLocal)return;
        addingToLocal=true;$('sharedCopyAllConfirm').disabled=true;
        try {
          await copySharedItemsToLocal(sharedData.items);
          dialog.close();app.toast(`已將 ${count} 項共享物品加入本機`);
        } finally {addingToLocal=false;if($('sharedCopyAllConfirm'))$('sharedCopyAllConfirm').disabled=false;}
      });
    };
    $('sharedDeletedRecords').onclick=()=>openSharedRecords('deleted');
    $('sharedArchivedRecords').onclick=()=>openSharedRecords('archived');
  }
  async function openSharedMembers() {
    if(!connection){app.toast('請先建立或加入共享空間');return;}
    const current=connection;
    open('共享空間成員','<p id="sharedMembersStatus" role="status">正在載入成員…</p><div id="sharedMemberList"></div>'+button('sharedMembersBack','返回共享空間設定'),'sharedMembers');
    $('sharedMembersBack').onclick=openSharedSettings;
    try {
      const result=await request(current,'POST',{revision:current.revision,action:'registerMember'});
      if(connection!==current||!$('sharedMemberList'))return;
      const myHashedSub=await window.ExpiryGoogleAuth?.hashAccountSub?.(window.ExpiryGoogleAuth?.getUser?.()?.sub||'').catch(()=>'')||'';
      let myEditorHash='';
      if(current.editorToken){
        try{
          const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(current.editorToken));
          myEditorHash=[...new Uint8Array(buf)].map(x=>x.toString(16).padStart(2,'0')).join('');
        }catch{}
      }
      $('sharedMembersStatus').textContent=`目前 ${result.members.length} 位成員（依裝置）`;
      for(const member of result.members){
        const row=document.createElement('div');row.className='shared-member-row';
        const avatar=document.createElement('button');avatar.type='button';avatar.className='shared-member-avatar';avatar.setAttribute('aria-label','查看 '+member.name+' 的頭貼');avatar.append(editorAvatar(member));
        avatar.onclick=()=>{open(member.name+' 的頭貼','<div id="sharedMemberPortrait"></div>'+button('sharedAvatarBack','返回成員列表'),'sharedMemberAvatar');const portrait=editorAvatar(member);portrait.classList.add('shared-member-portrait');$('sharedMemberPortrait').append(portrait);$('sharedAvatarBack').onclick=openSharedMembers;};
        const label=document.createElement('span');label.textContent=member.name+(member.isOwner?' · 建立者':member.legacy?' · 舊版成員':'');row.append(avatar,label);
        const isSelf=(myEditorHash&&member.id===myEditorHash)||Boolean(myHashedSub&&member.accountSub&&member.accountSub===myHashedSub);
        if(current.ownerToken&&!isSelf){const remove=document.createElement('button');remove.type='button';remove.className='app-btn app-btn-danger app-btn-sm';remove.textContent='移除';remove.onclick=caught(async()=>{if(!confirm('確定移除「'+member.name+'」？此成員將無法繼續存取共享空間。'))return;remove.disabled=true;remove.classList.add('is-loading');try{const result=await request(current,'POST',{revision:current.revision,action:'removeMember',memberId:member.id});if(result.conflict)throw new Error('請同步後重新載入成員');if(Number.isSafeInteger(result.revision)){current.revision=result.revision;persistConnection();}current.needsRead=true;await openSharedMembers();app.toast('成員已移除');}finally{remove.disabled=false;remove.classList.remove('is-loading');}});row.append(remove);}
        $('sharedMemberList').append(row);
      }
    }catch(error){if($('sharedMembersStatus'))$('sharedMembersStatus').textContent='無法載入成員：'+error.message;}
  }
  function openSharedRecords(filter) {
    cleanupSharedDeleted();
    const room=connection,key=filter==='deleted'?'recentlyDeletedItems':'archivedItems';
    const records=connection?sharedData[key]:[];
    open(filter==='deleted'?'最近刪除共享空間物品':'已封存共享空間物品','<div id="sharedRecordList"></div>'+button('sharedRecordsBack','返回共享空間設定'),'sharedRecords');
    const list=$('sharedRecordList');
    if(!records.length){const empty=document.createElement('p');empty.textContent=filter==='deleted'?'尚無最近刪除的共享物品':'尚無封存的共享物品';list.append(empty);}
    for(const item of records) {
      const row=document.createElement('button');row.type='button';row.className='shared-record-row';
      const timestamp=filter==='deleted'?item.deletedAt:item.archivedAt;
      const date=timestamp?new Date(timestamp).toLocaleDateString('zh-TW'):'';
      row.innerHTML=`<span class="shared-record-icon" aria-hidden="true">${sharedIcon(item)}</span><span class="shared-record-copy"><span class="shared-record-name">${esc(item.name)}</span><span class="shared-record-meta">${esc(sharedCategories()[item.category]?.label||'其他')} · ${filter==='deleted'?'已刪除':'已封存'}${date?' · '+esc(date):''}</span></span><span class="shared-record-chevron" aria-hidden="true">›</span>`;
      row.setAttribute('aria-label','查看'+(filter==='deleted'?'已刪除':'封存')+'共享物品 '+item.name);
      const operator=document.createElement('span');operator.className='shared-record-meta shared-operation';operator.textContent=sharedOperationText(item,filter);row.querySelector('.shared-record-copy').append(operator);
      row.onclick=()=>{if(connection!==room){app.toast('共享空間已變更');openSharedSettings();return;}openSharedRecord(item,filter);};list.append(row);
    }
    $('sharedRecordsBack').onclick=openSharedSettings;
  }
  $('sharedCleanExpired').onclick=cleanExpiredShared;
  $('btnAddSharedEmpty').onclick=()=>openSharedItem();
  function cleanExpiredShared() {
    const room=connection;
    const expired=sharedData.items.filter(item=>item.usageState!=='pending'&&app.metrics(item).hasEndDate&&app.metrics(item).status==='expired');
    if(!room||!expired.length)return;
    confirmShared('清除已過期共享物品',`將 ${expired.length} 項已過期物品移至共享空間的「最近刪除」？`,()=>{
      if(connection!==room)throw new Error('共享空間已變更，請重新操作');
      const now=Date.now(),expiredIds=new Set(expired.map(item=>item.id));
      mutateShared(data=>{
        const moved=data.items.filter(item=>expiredIds.has(item.id)&&item.usageState!=='pending'&&app.metrics(item).hasEndDate&&app.metrics(item).status==='expired');
        if(!moved.length)throw new Error('共享物品狀態已變更，請重新操作');
        data.items=data.items.filter(item=>!expiredIds.has(item.id));
        data.recentlyDeletedItems.unshift(...moved.map(item=>({...item,deletedAt:now})));
      });
      app.toast(`已將 ${expired.length} 項過期共享物品移至最近刪除`);
    });
  }
  let wasSharedSignedIn=isGoogleSignedIn();
  function renderShared() {
    const signedIn=isGoogleSignedIn();
    const justUnlocked=signedIn&&!wasSharedSignedIn;
    wasSharedSignedIn=signedIn;
    const connected=signedIn&&!!connection,cats=sharedCategories(),filter='active';
    const allItems=signedIn?sharedData.items:[];
    const overviewFrame=document.querySelector('#viewPanelShared .shared-overview-frame');
    const sortToolbar=$('sharedSortToolbar');
    if(overviewFrame){
      overviewFrame.hidden=!signedIn;
      if(justUnlocked){overviewFrame.classList.remove('g-shared-unlock-in');void overviewFrame.offsetWidth;overviewFrame.classList.add('g-shared-unlock-in');}
    }
    if(sortToolbar){
      sortToolbar.hidden=!signedIn;
      if(justUnlocked){sortToolbar.classList.remove('g-shared-unlock-in');void sortToolbar.offsetWidth;sortToolbar.classList.add('g-shared-unlock-in');}
    }
    const expiredCount=allItems.filter(item=>app.metrics(item).hasEndDate&&app.metrics(item).status==='expired').length;
    const urgentCount=allItems.filter(item=>app.metrics(item).hasEndDate&&app.metrics(item).status==='urgent').length;
    $('sharedPillCountAll').textContent=allItems.length;
    $('sharedPillCountUrgent').textContent=urgentCount;
    $('sharedPillCountExpired').textContent=expiredCount;
    document.querySelectorAll('[data-shared-filter]').forEach(button=>button.classList.toggle('active',button.dataset.sharedFilter===sharedPillFilter));
    $('sharedCleanExpired').hidden=!expiredCount;
    const icon=$('sharedNoticeIconWrapper');
    if(expiredCount){
      icon.className='notice-icon-wrapper expired';
      icon.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>';
      $('sharedNoticeTitle').innerHTML=urgentCount?`有 <span class="notice-num expired">${expiredCount}</span> 項已過期、<span class="notice-num urgent">${urgentCount}</span> 項即將到期`:`有 <span class="notice-num expired">${expiredCount}</span> 項已過期`;
    }else if(urgentCount){
      icon.className='notice-icon-wrapper warning';
      icon.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>';
      $('sharedNoticeTitle').innerHTML=`有 <span class="notice-num urgent">${urgentCount}</span> 項即將到期`;
    }else{
      icon.className='notice-icon-wrapper';
      icon.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>';
      $('sharedNoticeTitle').textContent='今天都在週期內';
    }
    $('sharedSortLabel').textContent=sharedSortLabels[sharedUI.sort]||sharedSortLabels.expiry_asc;
    let list=allItems;
    if(sharedPillFilter==='urgent')list=list.filter(item=>app.metrics(item).hasEndDate&&app.metrics(item).status==='urgent');
    else if(sharedPillFilter==='expired')list=list.filter(item=>app.metrics(item).hasEndDate&&app.metrics(item).status==='expired');
    const query=sharedSearch.trim().toLocaleLowerCase();
    list=list.filter(x=>!query||[x.name,x.location,x.notes,cats[x.category]?.label].join(' ').toLocaleLowerCase().includes(query));
    list=app.sortShared(list,sharedUI.sort,sharedUI.order||[]);
    $('sharedSortCount').textContent=sharedPillFilter==='urgent'?`將到期 共 ${list.length} 項物品`:sharedPillFilter==='expired'?`已過期 共 ${list.length} 項物品`:`共 ${list.length} 項物品`;
    const grid=$('sharedItemsGrid');grid.classList.toggle('shared-list-mode',sharedUI.view==='list'||document.documentElement.dataset.screenFit==='tablet');grid.replaceChildren();
    for(const item of list) {
      if(filter==='active') {
        const card=app.sharedCard(item,sharedIcon(item),cats[item.category]?.label||'其他');
        if(item.createdBy){const avatar=editorAvatar(item.createdBy);avatar.title='建立人：'+(item.createdBy.name||'未命名編輯人');avatar.setAttribute('aria-label',avatar.title);avatar.classList.add('shared-card-editor');card.append(avatar);}
        if(item.claimedBy){const claim=document.createElement('div');claim.className='shared-card-claim';claim.append(editorAvatar(item.claimedBy,'shared-editor-avatar shared-claim-avatar'));const claimText=document.createElement('span');claimText.textContent=`由 ${item.claimedBy.name} 處理`;claim.append(claimText);card.querySelector('.card-summary')?.append(claim);}
        const operator=document.createElement('div');operator.className='shared-operation';operator.textContent=sharedOperationText(item);card.querySelector('.card-summary')?.append(operator);
        card.classList.add('shared-item-card');card.dataset.sharedId=item.id;card.setAttribute('aria-label','管理共享物品 '+item.name);grid.append(card);continue;
      }
      const card=document.createElement('article');card.className='ios-item-card shared-item-card';card.dataset.sharedId=item.id;card.tabIndex=0;card.setAttribute('role','button');card.setAttribute('aria-label','管理共享物品 '+item.name);
      const status=window.getItemStatusConfig(item,app.today());
      const icon=sharedIcon(item);
      const metric=filter==='archived'?({used:'已用完',discarded:'已丟棄'}[item.completionStatus]||'已封存'):filter==='deleted'?'已刪除':filter==='pending'?'待用 · '+(item.plannedStartDate||'未設定開始日'):status.text;
      card.innerHTML=`<div class="card-summary"><div class="card-top-row"><div class="card-icon-box">${icon}</div><span class="card-category-tag">${esc(cats[item.category]?.label||item.category||'其他')}</span></div><div class="card-item-title">${esc(item.name)}</div><div class="card-status-progress"><div class="card-metric-sub ${status.subMetricClass}">${esc(metric)}</div>${filter==='active'?`<div class="card-progress-bar progress-bar-container"><div class="card-progress-fill progress-bar-fill ${status.progressClass}" style="width:${status.width};background-color:${status.color}"></div></div>`:''}</div><div class="shared-card-date">${item.endDate?'到期 '+esc(item.endDate):'未設定到期日'}${item.location?' · '+esc(item.location):''}</div>${item.notes?`<div class="card-note-preview">${esc(item.notes)}</div>`:''}</div>`;
      app.bindCard(card,item.id,()=>filter==='archived'||filter==='deleted'?openSharedRecord(item,filter):app.openSharedSheet(item.id));
      const operator=document.createElement('div');operator.className='shared-operation';operator.textContent=sharedOperationText(item,filter);card.querySelector('.card-summary')?.append(operator);
      card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();filter==='archived'||filter==='deleted'?openSharedRecord(item,filter):app.openSharedSheet(item.id);}};grid.append(card);
    }
    $('sharedEmpty').hidden=signedIn&&list.length>0;
    $('sharedEmpty').style.display=(signedIn&&list.length)?'none':'flex';
    const addEmptyBtn=$('btnAddSharedEmpty');
    if(addEmptyBtn)addEmptyBtn.hidden=!signedIn;
    let loginCta=$('btnSharedLoginCta');
    if(!signedIn) {
      if(!loginCta) {
        loginCta=document.createElement('button');
        loginCta.type='button';
        loginCta.id='btnSharedLoginCta';
        loginCta.className='feature-button g-auth-btn-primary';
        loginCta.textContent='登入 Google 帳號';
        loginCta.onclick=()=>window.ExpiryGoogleAuth?.openAccountModal?.();
        $('sharedEmpty').append(loginCta);
      }
      loginCta.hidden=false;
    } else if(loginCta) {
      loginCta.hidden=true;
    }
    $('sharedEmptyTitle').textContent=!signedIn?'登入後即可使用共享空間':!connected?'建立屬於你們的共享空間':query?'沒有符合條件的物品':sharedPillFilter==='urgent'?'目前沒有將到期的共享物品':sharedPillFilter==='expired'?'目前沒有已過期的共享物品':'尚無共享物品';
    $('sharedEmptyDescription').textContent=!signedIn?'登入 Google 帳號即可建立或加入共享空間，與家人好友一起管理日常物品與共育植栽。':!connected?'建立新空間，或使用邀請碼加入家人的空間。':query?'試試其他名稱或分類。':'點擊「＋」新增物品，和家人一起管理。';
    app.resizePage();
  }
  function quickShared(text) {
    if(!requireGoogleAuthForShared())return;
    const parsed=window.parseNaturalInput(text,new Date(),structuredClone(sharedData.items),null);
    if(!parsed?.success){app.toast('請輸入共享物品名稱');return;}
    window.openNlpConfirmModal({...parsed,destination:'shared'});
  }
  let editorRoom=null,editorRecord=null,resetConfirmation=null;
  function prepareSharedEditor() {
    if(!requireGoogleAuthForShared())return false;
    if(!connection){openShared();app.toast('請先建立或加入共享空間');return false;}
    editorRoom=connection;editorRecord=null;
    return true;
  }
  function sharedIcon(item,imageClass='card-thumb-img') {
    if(item.image)return `<img src="${esc(item.image)}" class="${esc(imageClass)}" alt="${esc(item.name||'物品')}">`;
    const cats=sharedCategories();
    const catObj=cats[item.category];
    const presetId=resolvePresetCategoryId(item.category,catObj);
    if(presetId)return window.getItemIcon({...item,category:presetId},null);
    return window.getItemIcon(item,catObj?.emoji||'📦');
  }
  function openSharedPicker(entry) {
    open(entry.detail?'選擇細項':'選擇分類','<div class="icon-picker-options" role="listbox" aria-labelledby="featureDialogTitle"></div>','sharedPicker');
    const list=dialog.querySelector('[role="listbox"]');
    for(const option of entry.select.options) {
      const row=document.createElement('button');row.type='button';row.className='icon-picker-option';row.setAttribute('role','option');row.disabled=option.disabled;
      row.setAttribute('aria-selected',String(option.selected));row.tabIndex=option.selected?0:-1;
      const icon=sharedIcon({category:entry.detail?entry.category.value:option.value,subCategory:entry.detail?option.value:''});
      row.innerHTML=`<span>${icon}</span><span>${esc(option.textContent.replace(/^➕\s*/,''))}</span><span class="icon-picker-check" aria-hidden="true">${option.selected?'✓':''}</span>`;
      row.onclick=()=>{entry.select.value=option.value;dialog.close().then(()=>{entry.select.dispatchEvent(new Event('input',{bubbles:true}));entry.select.dispatchEvent(new Event('change',{bubbles:true}));window.syncIconPickers?.();});};
      list.append(row);
    }
    list.onkeydown=event=>{const rows=[...list.querySelectorAll('button:not(:disabled)')];let index=rows.indexOf(document.activeElement);if(event.key==='ArrowDown')index=(index+1)%rows.length;else if(event.key==='ArrowUp')index=(index-1+rows.length)%rows.length;else if(event.key==='Home')index=0;else if(event.key==='End')index=rows.length-1;else return;event.preventDefault();rows.forEach((row,i)=>row.tabIndex=i===index?0:-1);rows[index]?.focus();};
    const selected=list.querySelector('[aria-selected="true"]')||list.querySelector('button');selected?.focus();selected?.scrollIntoView({block:'nearest'});
  }
  function openSharedItem(input={}) {
    if(!requireGoogleAuthForShared())return;
    if(!connection){if(!dialog.open||dialogPurpose!=='shared')openShared();return;}
    if($('itemModal').style.display==='flex'&&!Object.keys(input).length)return;
    editorRoom=connection;
    const existing=sharedData.items.find(x=>x.id===(input.targetId||input.id));
    editorRecord=existing?structuredClone(existing):null;
    if(existing)app.openSharedEditor({...existing,...input,id:existing.id});
    else if(Object.keys(input).length)app.openSharedEditor({...input,id:'',endDate:input.expiryDate||input.endDate||null,packageEndDate:input.expiryDate||input.endDate||null,hasEndDate:!!(input.expiryDate||input.endDate),dateSource:input.isEstimated||input.autoInferred?.hasEndDate?'estimated':input.expirySource==='package'?'package':'manual',reminderType:input.reminderType||'none',history:[],startDate:input.startDate||app.today()});
    else app.openSharedEditor(null);
  }
  function saveSharedItem(record) {
    if(record.usageState==='pending'){record={...record,usageState:'active',startDate:record.startDate||app.today(),plannedStartDate:null};}
    if(connection!==editorRoom)throw new Error('共享空間已變更，請重新開啟物品');
    const current=sharedData.items.find(x=>x.id===record.id);
    if(editorRecord&&JSON.stringify(current)!==JSON.stringify(editorRecord))throw new Error('此物品已在其他裝置變更，請重新開啟');
    mutateShared(data=>{const isNew=!current;const next={...current,...record,history:current?.history||[],createdAt:current?.createdAt||Date.now(),updatedAt:Date.now()};const index=data.items.findIndex(x=>x.id===next.id);if(index<0)data.items.unshift(next);else data.items[index]=next;if(isNew)pushSharedBoardActivity(data,`${editorIdentity().name} 新增了「${next.name}」`);});
    editorRecord=structuredClone(sharedData.items.find(x=>x.id===record.id));
  }
  function confirmShared(title,message,action) {
    open(title,`<p>${esc(message)}</p><div class="feature-actions">${button('sharedConfirmCancel','取消')}${button('sharedConfirmApply','確認')}</div>`,'sharedConfirm');
    $('sharedConfirmCancel').onclick=()=>dialog.close();
    $('sharedConfirmApply').onclick=caught(()=>{action();dialog.close();});
  }
  function sharedAction(action,id=app.activeId()) {
    const room=connection,item=sharedData.items.find(x=>x.id===id);if(!room||!item)return;
    const content=record=>{if(!record)return null;const copy={...record};for(const key of ['createdBy','createdByAt','createdBySource','lastEditedBy','lastEditedAt','lastEditedBySource'])delete copy[key];return JSON.stringify(copy);};
    const ensure=()=>{if(connection!==room)throw new Error('共享空間已變更');if(content(sharedData.items.find(x=>x.id===id))!==content(item))throw new Error('物品已在其他裝置變更，請重新開啟');};
    const update=change=>{ensure();mutateShared(data=>{const record=data.items.find(x=>x.id===id);change(record,data);record.updatedAt=Date.now();});};
    const finish=()=>{app.closeSheet();if($('itemModal').style.display==='flex'&&app.editorScope()==='shared')app.closeEditor();};
    if(action==='edit'){app.closeSheet();openSharedItem(item);return;}

    if(action==='duplicate') {
      ensure();mutateShared(data=>{const cloned=structuredClone(item);cloned.id=crypto.randomUUID();cloned.name+=' (複製)';cloned.createdAt=cloned.updatedAt=Date.now();if(cloned.usageState!=='pending'&&!cloned.startDate){cloned.startDate=app.today();}data.items.unshift(L.normalize(cloned));});finish();app.toast('已複製共享物品');return;
    }
    if(action==='pending')return;
    if(action==='start') {
      const start=item.startDate||item.plannedStartDate||app.today();
      if(start>app.today()){app.toast('開始日期尚未到，可在「編輯物品資訊」修改');return;}
      if(item.endDate&&item.endDate<start){app.toast('到期日期早於開始日期，請先修改');return;}
      update(record=>{record.usageState='active';record.startDate=start;record.plannedStartDate=null;if(record.openedShelfDays&&!record.openedDate)record.openedDate=app.today();record.durationDays=record.durationDays||(record.endDate?Math.max(1,Math.round((Date.parse(record.endDate)-Date.parse(start))/86400000)):null);L.normalize(record);});sharedUI.filter='active';saveSharedUI();finish();app.toast('已開始使用');return;
    }
    if(action==='reset') {
      if(!resetConfirmation||resetConfirmation.id!==id||resetConfirmation.until<Date.now()||!$('btnSheetReset').classList.contains('confirm-active')) {resetConfirmation={id,until:Date.now()+4000};$('btnSheetResetText').textContent='確定重設？再次點擊確認';$('btnSheetReset').classList.add('confirm-active');app.toast('請再次點擊以確認重設週期');setTimeout(()=>{if(resetConfirmation?.id===id&&resetConfirmation.until<=Date.now()){resetConfirmation=null;if(app.sheetScope()==='shared'&&app.activeId()===id){$('btnSheetResetText').textContent='重設週期';$('btnSheetReset').classList.remove('confirm-active');}}},4000);return;}
      resetConfirmation=null;
      update((record,data)=>{record.history=[...(record.history||[]),{resetDate:app.today(),daysUsed:app.metrics(record).elapsedDays,note:'定期換新/重新開始'}];record.startDate=app.today();if(record.hasEndDate)record.endDate=L.offset(app.today(),Number(record.durationDays)||180);record.packageEndDate=record.endDate;record.openedDate=record.openedShelfDays?app.today():null;record.dateSource='manual';record.snoozedUntil=null;delete record.claimedBy;delete record.claimedAt;L.normalize(record);pushSharedBoardActivity(data,`${editorIdentity().name} 重設了「${record.name}」週期`);});finish();app.toast('已重設共享物品週期');
      return;
    }
    if(action==='claim') {
      const me=editorIdentity();
      const unclaim=item.claimedBy?.id===me.id;
      update((record,data)=>{
        if(unclaim){delete record.claimedBy;delete record.claimedAt;}
        else {record.claimedBy=me;record.claimedAt=Date.now();pushSharedBoardActivity(data,`${me.name} 認領處理「${record.name}」`);}
      });
      finish();app.toast(unclaim?'已取消認領':`已標記由你處理「${item.name}」`);
      return;
    }
    if(['archive','delete'].includes(action)) {
      const deleting=action==='delete';
      confirmShared(deleting?'刪除物品':'封存物品',deleting?`將「${item.name}」移至最近刪除？`:`確定將「${item.name}」保存至封存紀錄？`,()=>{update((record,data)=>{data.items=data.items.filter(x=>x.id!==id);if(deleting)data.recentlyDeletedItems.unshift({...record,deletedAt:Date.now()});else data.archivedItems.unshift({...record,archivedAt:Date.now()});});finish();app.toast(deleting?'已移至共享最近刪除':'已保存至共享封存紀錄');});
    }
  }
  const sharedCommands={btnSheetEdit:'edit',btnSheetReset:'reset',btnSheetDuplicate:'duplicate',btnSheetPending:'pending',btnSheetStart:'start',btnSheetArchive:'archive',btnSheetDelete:'delete',btnSheetClaim:'claim'};
  document.addEventListener('click',event=>{
    const control=event.target.closest('button');if(!control)return;
    if(control.id==='btnModalDeleteItem'&&app.editorScope()==='shared'&&$('itemModal').style.display==='flex'){event.preventDefault();event.stopImmediatePropagation();sharedAction('delete',app.editorId());return;}
    if(app.sheetScope()!=='shared'||$('actionSheet').style.display!=='flex'||!sharedCommands[control.id])return;
    event.preventDefault();event.stopImmediatePropagation();try{sharedAction(sharedCommands[control.id]);}catch(error){app.toast(error.message);}
  },true);
  function openSharedRecord(item,filter) {
    const room=connection;
    open('共享物品紀錄',`<h3>${esc(item.name)}</h3><p>${esc(item.location||'')} ${esc(item.notes||'')}</p><p>${filter==='deleted'?'刪除':'封存'}時間：${new Date(item.deletedAt||item.archivedAt).toLocaleString('zh-TW',{hour12:false})}</p>${button('sharedRecordRestore','還原至共享物品')}${button('sharedRecordBack','返回清單')}`,'sharedRecord');
    const operator=document.createElement('p');operator.className='shared-operation';operator.textContent=sharedOperationText(item,filter);
    $('sharedRecordRestore').before(operator,sharedEditorDetails(item));
    $('sharedRecordBack').onclick=()=>openSharedRecords(filter);
    $('sharedRecordRestore').onclick=caught(()=>{if(connection!==room)throw new Error('共享空間已變更');mutateShared(data=>{const list=filter==='deleted'?data.recentlyDeletedItems:data.archivedItems,index=list.findIndex(x=>x.id===item.id);if(index<0)throw new Error('紀錄已變更');const [record]=list.splice(index,1);for(const key of ['deletedAt','archivedAt','completedAt','completionStatus'])delete record[key];record.updatedAt=Date.now();data.items.unshift(record);});dialog.close();});
  }
  function openSharedCategories() {
    if(!requireGoogleAuthForShared())return;
    const room=connection,cats=sharedCategories();
    open('共享分類',`<p>${Object.values(cats).map(x=>esc(x.label)).join(' · ')}</p><label>新增共享分類<input id="sharedCategoryName" maxlength="60" placeholder="例如：公共備品"></label>${button('sharedCategoryAdd','新增分類')}`,'sharedCategories');
    $('sharedCategoryAdd').onclick=caught(()=>{if(connection!==room)throw new Error('共享空間已變更');const name=$('sharedCategoryName').value.trim();if(!name)throw new Error('請輸入分類名稱');const id='shared_'+crypto.randomUUID();mutateShared(data=>{const key='lifespan_tracker_custom_categories_v1',cats=JSON.parse(data.settings[key]||'{}');cats[id]={label:name,emoji:'📦',items:[]};data.settings[key]=JSON.stringify(cats);});app.selectSharedCategory(id);openSharedCategories();});
  }
  // ==========================================
  // 共享空間頂部單行留言板與互動
  // ==========================================
  const BOARD_QUICK_PHRASES=['辛苦了','我來處理','我明天吃','已換好','謝謝'];
  const BOARD_RECENT_LIMIT=8;
  let boardActiveTab='recent', pendingDeleteBoardId='', pendingDeleteBoardTimer=null;
  function deleteSharedBoardMessage(msgId) {
    if(!connection||!msgId)return false;
    let removed=false;
    mutateShared(data=>{
      const before=(data.boardMessages||[]).length;
      data.boardMessages=(data.boardMessages||[]).filter(m=>m.id!==msgId);
      removed=data.boardMessages.length<before;
    });
    if(removed)app.toast('已刪除留言');
    return removed;
  }
  function pushSharedBoardActivity(data,text) {
    const clean=String(text||'').trim().slice(0,120);
    if(!clean)return;
    data.boardMessages=Array.isArray(data.boardMessages)?data.boardMessages:[];
    data.boardMessages.unshift({id:crypto.randomUUID(),type:'activity',text:clean,author:editorIdentity(),createdAt:Date.now(),likes:[]});
    if(data.boardMessages.length>50)data.boardMessages.length=50;
  }
  function postSharedBoardNote(text) {
    if(!connection){openShared();app.toast('請先建立或加入共享空間');return false;}
    const clean=String(text||'').trim().slice(0,120);
    if(!clean){app.toast('請輸入留言內容');return false;}
    mutateShared(data=>{
      data.boardMessages=Array.isArray(data.boardMessages)?data.boardMessages:[];
      data.boardMessages.unshift({id:crypto.randomUUID(),type:'note',text:clean,author:editorIdentity(),createdAt:Date.now(),likes:[]});
      if(data.boardMessages.length>50)data.boardMessages.length=50;
    });
    syncAndroidWidget();
    return true;
  }
  function toggleSharedBoardLike(msgId) {
    if(!connection||!msgId)return;
    const me=editorIdentity().id;
    mutateShared(data=>{
      const target=(data.boardMessages||[]).find(m=>m.id===msgId);
      if(!target)return;
      const likes=Array.isArray(target.likes)?[...target.likes]:[];
      const idx=likes.indexOf(me);
      if(idx>=0)likes.splice(idx,1);else if(likes.length<64)likes.push(me);
      target.likes=likes;
    });
  }
  function formatBoardTime(ts) {
    if(!Number.isFinite(ts)||ts<=0)return '';
    const d=new Date(ts), now=new Date();
    const sameDay=d.getFullYear()===now.getFullYear()&&d.getMonth()===now.getMonth()&&d.getDate()===now.getDate();
    return sameDay
      ? d.toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false})
      : d.toLocaleDateString('zh-TW',{month:'numeric',day:'numeric'})+' '+d.toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false});
  }
  function renderSharedBoardBar() {
    const bar=$('sharedBoardBar');if(!bar)return;
    if(!isGoogleSignedIn()||!connection){bar.hidden=true;return;}
    bar.hidden=false;
    const list=Array.isArray(sharedData.boardMessages)?sharedData.boardMessages:[];
    const latest=list[0]||null;
    const avatarWrap=$('sharedBoardAvatar'), textEl=$('sharedBoardText'), likeBtn=$('sharedBoardQuickLike'), likeCount=$('sharedBoardLikeCount');
    if(latest){
      avatarWrap.replaceChildren(editorAvatar(latest.author,'shared-editor-avatar shared-board-mini-avatar'));
      textEl.textContent=latest.type==='note'?`${latest.author?.name||'成員'}：${latest.text}`:latest.text;
      const me=editorIdentity().id;
      const liked=Array.isArray(latest.likes)&&latest.likes.includes(me);
      const count=Array.isArray(latest.likes)?latest.likes.length:0;
      likeBtn.classList.toggle('liked',liked);
      likeBtn.setAttribute('aria-pressed',String(liked));
      likeBtn.setAttribute('aria-label',liked?'取消致意':'致意最新留言');
      likeCount.hidden=count===0;
      likeCount.textContent=String(count);
    } else {
      avatarWrap.replaceChildren();
      textEl.textContent='留言板：留一句話給空間成員';
      likeBtn.classList.remove('liked');
      likeBtn.setAttribute('aria-pressed','false');
      likeBtn.setAttribute('aria-label','開啟留言板');
      likeCount.hidden=true;
    }
    if(dialog.open&&dialogPurpose==='sharedBoard')renderSharedBoardList();
    syncAndroidWidget();
  }
  function renderSharedBoardList() {
    const container=$('sharedBoardList');if(!container)return;
    const all=Array.isArray(sharedData.boardMessages)?sharedData.boardMessages:[];
    const recent=all.slice(0,BOARD_RECENT_LIMIT);
    const history=all.slice(BOARD_RECENT_LIMIT);
    const tabRecent=$('boardTabRecent'), tabHistory=$('boardTabHistory');
    if(tabRecent){tabRecent.textContent=`最新留言 (${recent.length})`;tabRecent.classList.toggle('active',boardActiveTab==='recent');tabRecent.setAttribute('aria-selected',String(boardActiveTab==='recent'));}
    if(tabHistory){tabHistory.textContent=`歷史紀錄 (${history.length})`;tabHistory.classList.toggle('active',boardActiveTab==='history');tabHistory.setAttribute('aria-selected',String(boardActiveTab==='history'));}
    const composer=$('sharedBoardComposer');
    if(composer)composer.hidden=boardActiveTab!=='recent';
    const list=boardActiveTab==='history'?history:recent;
    const me=editorIdentity().id;
    const emptyText=boardActiveTab==='history'
      ? '超過 8 則的留言會自動收納在這裡。'
      : '還沒有留言，留一句簡短的話或點選上方快捷語吧。';
    container.innerHTML=list.length?list.map(msg=>{
      const liked=Array.isArray(msg.likes)&&msg.likes.includes(me);
      const count=Array.isArray(msg.likes)?msg.likes.length:0;
      const confirming=pendingDeleteBoardId===msg.id;
      const confirmBar=confirming
        ? `<div class="board-delete-confirm"><span>確定刪除此則留言？</span><div class="board-delete-confirm-actions"><button type="button" class="board-confirm-cancel" data-del-cancel="${esc(msg.id)}">取消</button><button type="button" class="board-confirm-apply" data-del-confirm="${esc(msg.id)}">確認刪除</button></div></div>`
        : '';
      return `<div class="board-msg-row ${msg.type==='activity'?'is-activity':''} ${confirming?'is-confirming-delete':''}" data-msg-id="${esc(msg.id)}"><div class="board-msg-main"><div class="board-msg-avatar"></div><div class="board-msg-body"><div class="board-msg-meta"><span class="board-msg-author">${esc(resolveLatestEditor(msg.author)?.name||'成員')}</span><span class="board-msg-time">${esc(formatBoardTime(msg.createdAt))}</span></div><div class="board-msg-text">${esc(msg.text)}</div></div><div class="board-msg-actions"><button type="button" class="board-msg-like ${liked?'liked':''}" data-like-msg="${esc(msg.id)}" aria-pressed="${liked}" aria-label="${liked?'取消致意':'致意'}"><svg width="14" height="14" viewBox="0 0 24 24" fill="${liked?'currentColor':'none'}" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>${count?`<span>${count}</span>`:''}</button><button type="button" class="board-msg-del ${confirming?'active':''}" data-del-msg="${esc(msg.id)}" aria-label="刪除此則留言" title="刪除此則留言"><svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button></div></div>${confirmBar}</div>`;
    }).join(''):`<p class="board-empty-hint">${emptyText}</p>`;
    list.forEach(msg=>{
      const slot=container.querySelector(`[data-msg-id="${CSS.escape(msg.id)}"] .board-msg-avatar`);
      if(slot)slot.replaceChildren(editorAvatar(msg.author));
    });
    container.querySelectorAll('[data-like-msg]').forEach(btn=>{
      btn.onclick=()=>{toggleSharedBoardLike(btn.dataset.likeMsg);renderSharedBoardList();};
    });
    container.querySelectorAll('[data-del-msg]').forEach(btn=>{
      btn.onclick=()=>{
        const id=btn.dataset.delMsg;
        clearTimeout(pendingDeleteBoardTimer);
        if(pendingDeleteBoardId===id){pendingDeleteBoardId='';renderSharedBoardList();return;}
        pendingDeleteBoardId=id;
        pendingDeleteBoardTimer=setTimeout(()=>{if(pendingDeleteBoardId===id){pendingDeleteBoardId='';renderSharedBoardList();}},5000);
        renderSharedBoardList();
      };
    });
    container.querySelectorAll('[data-del-cancel]').forEach(btn=>{
      btn.onclick=()=>{clearTimeout(pendingDeleteBoardTimer);pendingDeleteBoardId='';renderSharedBoardList();};
    });
    container.querySelectorAll('[data-del-confirm]').forEach(btn=>{
      btn.onclick=()=>{
        const id=btn.dataset.delConfirm;
        clearTimeout(pendingDeleteBoardTimer);pendingDeleteBoardId='';
        deleteSharedBoardMessage(id);
        renderSharedBoardList();
      };
    });
  }
  function openSharedBoard() {
    if(!requireGoogleAuthForShared())return;
    if(!connection){openShared();return;}
    boardActiveTab='recent';pendingDeleteBoardId='';clearTimeout(pendingDeleteBoardTimer);
    const chips=BOARD_QUICK_PHRASES.map(p=>`<button type="button" class="board-quick-chip" data-board-phrase="${esc(p)}">${esc(p)}</button>`).join('');
    open('空間留言板',`<div class="board-tabs" role="tablist" aria-label="留言板分頁"><button type="button" id="boardTabRecent" class="board-tab-btn active" role="tab" aria-selected="true">最新留言 (0)</button><button type="button" id="boardTabHistory" class="board-tab-btn" role="tab" aria-selected="false">歷史紀錄 (0)</button></div><div id="sharedBoardComposer"><div class="board-quick-row">${chips}</div><form id="sharedBoardForm" class="board-input-row"><input id="sharedBoardInput" type="text" maxlength="120" autocomplete="off" placeholder="留一句簡短的話給成員…"><button type="submit" class="feature-button board-send-btn">送出</button></form></div><div id="sharedBoardList" class="board-msg-list"></div>`,'sharedBoard');
    $('boardTabRecent').onclick=()=>{boardActiveTab='recent';renderSharedBoardList();};
    $('boardTabHistory').onclick=()=>{boardActiveTab='history';renderSharedBoardList();};
    renderSharedBoardList();
    dialog.querySelectorAll('[data-board-phrase]').forEach(btn=>{
      btn.onclick=()=>{if(postSharedBoardNote(btn.dataset.boardPhrase))renderSharedBoardList();};
    });
    $('sharedBoardForm').onsubmit=e=>{
      e.preventDefault();
      const input=$('sharedBoardInput');
      if(postSharedBoardNote(input.value)){input.value='';renderSharedBoardList();}
    };
  }
  if($('sharedBoardPreview'))$('sharedBoardPreview').onclick=openSharedBoard;
  if($('sharedBoardQuickLike'))$('sharedBoardQuickLike').onclick=()=>{
    const latest=(sharedData.boardMessages||[])[0];
    if(!latest){openSharedBoard();return;}
    toggleSharedBoardLike(latest.id);
    app.toast('已送出致意');
  };

  // ==========================================
  // 主頁成長樹苗、節日花朵與每日澆水提醒
  // ==========================================
  const B=window.ExpiryBotanical;
  const BOTANICAL_DEV_KEY='lifespan_botanical_dev_v1';
  let lastTransitionShown='', lastRenderedDay='', waterFxTimer=null;
  function loadBotanicalDev() {
    const raw=read(BOTANICAL_DEV_KEY,null);
    return {
      unlocked:!!raw?.unlocked,
      unlimited:!!raw?.unlimited,
      holidayOverride:typeof raw?.holidayOverride==='string'?raw.holidayOverride:'',
      disableHoliday:!!raw?.disableHoliday,
      weatherOverride:typeof raw?.weatherOverride==='string'?raw.weatherOverride:''
    };
  }
  function saveBotanicalDev(next) {
    localStorage.setItem(BOTANICAL_DEV_KEY,JSON.stringify({
      unlocked:!!next?.unlocked,
      unlimited:!!next?.unlimited,
      holidayOverride:typeof next?.holidayOverride==='string'?next.holidayOverride:'',
      disableHoliday:!!next?.disableHoliday,
      weatherOverride:typeof next?.weatherOverride==='string'?next.weatherOverride:''
    }));
  }
  function resolveEffectiveHolidayId(dev, todayStr) {
    if (dev?.unlocked && dev?.disableHoliday) return '';
    return (dev?.unlocked && dev?.holidayOverride) || getAmbientHolidayId(todayStr);
  }
  function renderBotanicalDev() {
    const dev=loadBotanicalDev();
    const group=$('groupBotanicalDev'), sw=$('toggleUnlimitedWatering'), desc=$('settingsUnlimitedWaterDesc'), sel=$('selectDevHoliday');
    const disSw=$('toggleDevDisableHoliday'), disDesc=$('settingsDevDisableHolidayDesc'), wxSel=$('selectDevWeather');
    if(group)group.hidden=!dev.unlocked;
    if(sw)sw.checked=dev.unlocked&&dev.unlimited;
    if(sel)sel.value=dev.unlocked?(dev.holidayOverride||''):'';
    if(disSw)disSw.checked=dev.unlocked&&dev.disableHoliday;
    if(wxSel)wxSel.value=dev.unlocked?(dev.weatherOverride||''):'';
    if(window.ExpiryWeather&&typeof window.ExpiryWeather.setDevWeatherOverride==='function'){
      window.ExpiryWeather.setDevWeatherOverride(dev.unlocked?(dev.weatherOverride||''):'');
    }
    if(desc)desc.textContent=dev.unlimited?'已開啟：每次點擊植物都會立即推進 1 天成長':'開啟後可不限次數點擊植物推進成長';
    if(disDesc)disDesc.textContent=dev.disableHoliday?'已關閉節日背景：首頁直接顯示天氣狀況與背景':'開啟後隱藏節日背景，改顯示首頁天氣背景';
  }
  let versionTapCount=0, versionTapTimer=null;
  if($('appVersionBadge')){
    $('appVersionBadge').style.cursor='pointer';
    $('appVersionBadge').onclick=()=>{
      versionTapCount++;
      clearTimeout(versionTapTimer);
      versionTapTimer=setTimeout(()=>{versionTapCount=0;},2500);
      if(versionTapCount>=7){
        versionTapCount=0;clearTimeout(versionTapTimer);
        const cur=loadBotanicalDev();
        const next=cur.unlocked?{unlocked:false,unlimited:false}:{unlocked:true,unlimited:cur.unlimited};
        saveBotanicalDev(next);
        renderBotanicalDev();
        if(next.unlocked)$('groupBotanicalDev')?.scrollIntoView({behavior:'smooth',block:'nearest'});
        app.toast(next.unlocked?'已開啟植物測試選項':'已隱藏植物測試選項');
      }
    };
  }
  if($('toggleUnlimitedWatering'))$('toggleUnlimitedWatering').onchange=e=>{
    const cur=loadBotanicalDev();
    saveBotanicalDev({...cur,unlimited:e.target.checked});
    renderBotanicalDev();
    app.toast(e.target.checked?'已開啟無限澆水測試模式':'已關閉無限澆水測試模式');
  };
  if($('toggleDevDisableHoliday'))$('toggleDevDisableHoliday').onchange=e=>{
    const cur=loadBotanicalDev();
    const next={...cur,disableHoliday:!!e.target.checked};
    saveBotanicalDev(next);
    renderBotanicalDev();
    syncHolidayAmbient(resolveEffectiveHolidayId(next,app.today()),!next.disableHoliday);
    app.toast(next.disableHoliday?'已暫時關閉節日背景（顯示天氣背景）':'已恢復節日背景');
  };
  if($('selectDevWeather'))$('selectDevWeather').onchange=e=>{
    const cur=loadBotanicalDev();
    const nextWx=e.target.value||'';
    const next={...cur,weatherOverride:nextWx,disableHoliday:nextWx?true:cur.disableHoliday};
    saveBotanicalDev(next);
    renderBotanicalDev();
    syncHolidayAmbient(resolveEffectiveHolidayId(next,app.today()),!next.disableHoliday);
    const label=e.target.options[e.target.selectedIndex]?.textContent||'自動';
    app.toast(`已切換天氣預覽：${label}`);
  };
  if($('selectDevHoliday'))$('selectDevHoliday').onchange=e=>{
    const cur=loadBotanicalDev();
    const nextOverride=e.target.value||'';
    const next={...cur,holidayOverride:nextOverride,disableHoliday:nextOverride?false:cur.disableHoliday};
    saveBotanicalDev(next);
    renderBotanical();
    syncHolidayAmbient(resolveEffectiveHolidayId(next,app.today()),true);
    const label=e.target.options[e.target.selectedIndex]?.textContent||'自動';
    app.toast(`已切換節日預覽（背景與花卉）：${label}`);
  };
  if($('btnResetTodayWater'))$('btnResetTodayWater').onclick=()=>{
    if(!B)return;
    const state=loadBotanicalState();
    state.lastWateredDate=null;
    if(state.holiday)state.holiday.lastWateredDate=null;
    saveBotanicalState(state);
    renderBotanical();
    app.syncWateringReminder?.();
    app.toast('已重設今日為未澆水狀態');
  };
  let devVisitorCursor=0;
  if($('btnDevSpawnVisitor'))$('btnDevSpawnVisitor').onclick=()=>{
    if(!B||!Array.isArray(B.VISITORS)||!B.VISITORS.length)return;
    const state=loadBotanicalState();
    const chosen=B.VISITORS[devVisitorCursor%B.VISITORS.length];
    devVisitorCursor=(devVisitorCursor+1)%B.VISITORS.length;
    state.forcedVisitorId=chosen.id;
    if(state.visitorGreetedDate===app.today())state.visitorGreetedDate=null;
    saveBotanicalState(state);
    renderBotanical();
    app.toast(`已召喚「${chosen.name}」來到主頁植物上`);
  };
  if($('btnDevUnlockAllFlowers'))$('btnDevUnlockAllFlowers').onclick=()=>{
    if(!B||typeof B.getAllCatalogEntries!=='function')return;
    const state=loadBotanicalState();
    const today=app.today();
    const existingIds=new Set((state.collection||[]).map(c=>c.id));
    let added=0;
    for(const entry of B.getAllCatalogEntries()){
      if(existingIds.has(entry.id))continue;
      state.collection.push({
        id:entry.id,
        name:entry.name,
        type:entry.type||'regular',
        holidayName:entry.holidayName||'',
        bloomedAt:today
      });
      existingIds.add(entry.id);
      added++;
    }
    if(state.holiday)state.holiday.collected=true;
    saveBotanicalState(state);
    renderBotanical();
    app.toast(added>0?`已不受節日限制解鎖 ${added} 朵花`:'所有常駐與節日花朵皆已解鎖');
  };
  if($('btnDevResetFlowers'))$('btnDevResetFlowers').onclick=()=>{
    if(!B)return;
    const state=loadBotanicalState();
    state.collection=[];
    state.holiday=null;
    state.pausedRegular=null;
    state.speciesIndex=0;
    state.days=0;
    state.lastWateredDate=null;
    state.preferredFlowerId=null;
    saveBotanicalState(state);
    renderBotanical();
    app.syncWateringReminder?.();
    app.toast('已重置所有花朵為未解鎖狀態');
  };
  const FIRST_FLOWER_GIFT_KEY='lifespan_first_flower_gift_claimed_v1';
  const FIRST_FLOWER_TOPUP_KEY='lifespan_first_flower_topup_v2';
  let v2BonusToastShown=false;
  function loadBotanicalState() {
    if(!B)return null;
    const raw=read(B.STORAGE_KEY,null);
    let synced=B.syncState(raw,app.today());
    let alreadyClaimed=false;
    let topupDone=false;
    try{
      alreadyClaimed=localStorage.getItem(FIRST_FLOWER_GIFT_KEY)==='1';
      topupDone=localStorage.getItem(FIRST_FLOWER_TOPUP_KEY)==='1';
    }catch{}
    const isUnbloomedStarter=!(synced.collection&&synced.collection.length)
      &&!synced.holiday
      &&(synced.bonusWaterCharges||0)===0
      &&(synced.days||0)<14
      &&!topupDone;
    if((synced.v2BonusGranted||alreadyClaimed)&&!isUnbloomedStarter){
      if(!synced.v2BonusGranted)synced.v2BonusGranted=true;
      if(!alreadyClaimed){try{localStorage.setItem(FIRST_FLOWER_GIFT_KEY,'1');}catch{}}
    }else if(typeof B.grantV2UpdateWaterBonus==='function'){
      const giftAmount=Math.max(1,14-(synced.days||0));
      if(isUnbloomedStarter)synced.v2BonusGranted=false;
      const gifted=B.grantV2UpdateWaterBonus(synced,app.today(),giftAmount);
      synced=gifted.state;
      try{
        localStorage.setItem(FIRST_FLOWER_GIFT_KEY,'1');
        localStorage.setItem(FIRST_FLOWER_TOPUP_KEY,'1');
      }catch{}
      if(gifted.granted&&!v2BonusToastShown){
        v2BonusToastShown=true;
        setTimeout(()=>app.toast(`首次種花禮：已贈送 ${giftAmount} 次澆水次數，點擊植物即可培育至完全體`),650);
      }
    }
    if(JSON.stringify(raw)!==JSON.stringify(synced)){try{localStorage.setItem(B.STORAGE_KEY,JSON.stringify(synced));}catch{}}
    return synced;
  }
  function saveBotanicalState(next) {
    if(!B)return;
    try{localStorage.setItem(B.STORAGE_KEY,JSON.stringify(B.validateState(next)));}catch{}
    if(!applying)window.ExpiryGoogleAuth?.schedulePersonalSync?.();
  }
  function loadWaterReminder() {
    if(!B)return {enabled:false,time:'09:00'};
    return B.validateWaterReminderConfig(read(B.WATER_REMINDER_KEY,null));
  }
  function saveWaterReminder(next) {
    if(!B)return;
    localStorage.setItem(B.WATER_REMINDER_KEY,JSON.stringify(B.validateWaterReminderConfig(next)));
  }
  function applyDevHolidayPreview(baseView, dev) {
    if(!B||!baseView||!dev?.unlocked||!dev?.holidayOverride)return baseView;
    const h=B.HOLIDAY_CATALOG?.[dev.holidayOverride];
    if(!h)return baseView;
    return {
      ...baseView,
      isHoliday:true,
      holidayId:h.id,
      holidayName:h.name,
      speciesId:h.id,
      plantName:h.plantName,
      latinName:h.latinName,
      effect:h.effect||'none',
      accent:h.accent,
      stemDark:h.stemDark,
      leafColor:h.leafColor,
      leafLight:h.leafLight,
      bloomColor:h.bloomColor,
      petalDeep:h.petalDeep,
      petalOuter:h.petalOuter,
      petalInner:h.petalInner,
      centerColor:h.centerColor,
      stage:'full_bloom',
      days:7,
      phase:'bloom',
      isPreview:true
    };
  }
  let homeCropConfirm=null;
  function renderBotanical(growFromStep = null) {
    if(!B)return;
    const state=loadBotanicalState();
    const today=app.today();
    const devState=loadBotanicalDev();
    lastRenderedDay=today;
    const view=applyDevHolidayPreview(B.describeView(state,today),devState);
    if(Number.isInteger(growFromStep)&&!view.isPreview)view.growFromStep=growFromStep;
    const heading=$('homeJournalHeading');
    const isFullBloom=view.stage==='full_bloom'||view.days>=14;
    if(heading){
      heading.classList.toggle('is-watered',view.wateredToday);
      heading.classList.toggle('is-unwatered',!view.wateredToday);
      heading.classList.toggle('is-holiday',view.isHoliday);
      heading.classList.toggle('is-full-bloom',isFullBloom);
      heading.style.setProperty('--botanical-accent',view.accent||'#52796f');
      heading.style.setProperty('--botanical-bloom',view.bloomColor||'#c9a97c');
    }
    const canWaterNow=view.canWaterNow!==undefined?!!view.canWaterNow:!view.wateredToday;
    const bonusLeft=view.bonusWaterCharges||0;
    const isHolidaySwitch=!!view.pendingHolidaySwitch;
    if(homeCropConfirm&&!(isHolidaySwitch||(!view.isHoliday&&state.days>=14&&(canWaterNow||(devState.unlocked&&devState.unlimited)))))homeCropConfirm.hide(true);
    const isFirstGuide=canWaterNow&&(isHolidaySwitch||(!view.isHoliday&&!(state.collection&&state.collection.length)&&view.days<14));
    const bg=$('homeBotanicalBg');
    if(bg){
      const guideText=isHolidaySwitch?'迎接節日花':(view.days===0?'點我澆水':`${view.days}/14`);
      const dropHint=canWaterNow?(isFirstGuide
        ?`<span class="botanical-drop-hint is-first-guide" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg><span class="botanical-drop-label">${guideText}</span></span>`
        :'<span class="botanical-drop-hint" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg></span>'):'';
      let svgWrap=bg.querySelector('.botanical-svg-wrap');
      if(!svgWrap){
        bg.innerHTML='<span class="botanical-svg-wrap"></span>';
        svgWrap=bg.querySelector('.botanical-svg-wrap');
      }
      const svgKey=[view.speciesId||view.holidayId||view.plantName||'',view.stage||'',view.days??'',view.effect||'',view.wateredToday?1:0,view.isHoliday?1:0,canWaterNow?1:0,isFirstGuide?1:0,guideText,Number.isInteger(view.growFromStep)?view.growFromStep:''].join('|');
      if(Number.isInteger(view.growFromStep)||svgWrap.dataset.svgKey!==svgKey){
        svgWrap.innerHTML=B.renderBotanicalSvg(view)+dropHint;
        svgWrap.dataset.svgKey=svgKey;
      }
      bg.style.color=view.accent||'var(--ink-green)';
      bg.classList.toggle('needs-water',canWaterNow);
      bg.classList.toggle('is-watered',!canWaterNow);
      const waterLabel=canWaterNow?(bonusLeft>0?`點擊${view.plantName}澆水（贈送次數剩餘 ${bonusLeft} 次）`:`點擊${view.plantName}澆水`):`${view.plantName}（今日已澆水）`;
      bg.setAttribute('aria-label',waterLabel);
      bg.title=waterLabel;
    }
    if(window.ExpiryWeather&&typeof window.ExpiryWeather.renderHomeWeather==='function'){
      window.ExpiryWeather.renderHomeWeather();
    }
    const btn=$('btnWaterPlant'), label=$('botanicalWaterLabel');
    if(btn&&label){
      label.textContent=bonusLeft>0?`${view.plantName} · +${bonusLeft}`:view.plantName;
      btn.classList.toggle('is-watered',!canWaterNow);
      btn.classList.toggle('is-holiday',view.isHoliday);
      btn.setAttribute('aria-label',`查看${view.plantName}詳細資訊與花朵圖鑑`);
    }
    if(view.transitionNotice?.text&&lastTransitionShown!==view.transitionNotice.date+view.transitionNotice.text){
      lastTransitionShown=view.transitionNotice.date+view.transitionNotice.text;
      app.toast(view.transitionNotice.text);
    }
    // 1. 渲染停駐於植物上的花間小訪客
    const visitorBtn=$('btnBotanicalVisitor');
    if(visitorBtn&&typeof B.getDailyVisitor==='function'){
      const vInfo=B.getDailyVisitor(state,app.data().items,today,new Date());
      if(vInfo&&vInfo.visitor){
        visitorBtn.hidden=false;
        visitorBtn.dataset.visitorId=vInfo.visitor.id;
        const headingW=heading?.offsetWidth||362;
        const botH=bg?.offsetHeight||118;
        const sizePx=Math.max(30,Math.min(58,Number(vInfo.visitor.sizePx)||40));
        const halfPx=Math.ceil(sizePx/2);
        const scaleX=Math.min(1,headingW/362);
        const perchRightPx=Math.max(halfPx+6,Math.min(Math.round(headingW*0.42),Math.round(((100-vInfo.perch.x)/100)*362*scaleX)));
        const perchTopPx=Math.max(10,Math.min(botH-Math.max(10,halfPx-10),16+Math.round((vInfo.perch.y/100)*botH)));
        visitorBtn.style.setProperty('--visitor-size',sizePx+'px');
        visitorBtn.style.left='auto';
        visitorBtn.style.bottom='auto';
        visitorBtn.style.right=perchRightPx+'px';
        visitorBtn.style.top=perchTopPx+'px';
        visitorBtn.classList.toggle('is-greeted',!!vInfo.greeted);
        visitorBtn.classList.toggle('is-rare',vInfo.visitor.rarity==='rare');
        visitorBtn.innerHTML=B.renderVisitorSvg(vInfo.visitor.id);
        visitorBtn.setAttribute('aria-label',vInfo.greeted?`${vInfo.visitor.name}（今日已互動）`:`點擊與${vInfo.visitor.name}打招呼`);
        visitorBtn.title=vInfo.visitor.name;
      } else {
        visitorBtn.hidden=true;
        visitorBtn.dataset.visitorId='';
        visitorBtn.innerHTML='';
      }
    }
    // 2. 更新「今日抽籤」按鈕狀態與未抽提示
    const slipBtn=$('btnDailySlip'), slipDot=$('dailySlipUnreadDot'), slipLabel=$('dailySlipBtnLabel');
    if(B.DAILY_SLIPS_KEY){
      const slips=loadDailySlips();
      const todayRec=slips.find(s=>s.date===today);
      if(slipDot)slipDot.hidden=!!todayRec;
      if(slipBtn)slipBtn.classList.toggle('is-drawn',!!todayRec);
      if(slipLabel)slipLabel.textContent=todayRec?`今日・${todayRec.fortuneLevel||'吉'}`:'今日抽籤';
    }
    renderBotanicalDev();
    renderWaterReminderSettings(state);
    if(heading)heading.classList.toggle('has-care-sunlight',!!view.careSunlightActive);
    syncHolidayAmbient(resolveEffectiveHolidayId(devState,today));
    syncAndroidWidget();
  }
  function getAmbientHolidayId(todayStr){
    if(!B||typeof B.buildYearHolidays!=='function'||typeof B.diffDays!=='function'||!todayStr)return '';
    const year=Number(String(todayStr).slice(0,4));
    if(!year)return '';
    const candidates=[
      ...B.buildYearHolidays(year-1),
      ...B.buildYearHolidays(year),
      ...B.buildYearHolidays(year+1)
    ];
    let best=null, bestAbs=Infinity;
    for(const h of candidates){
      if(!h?.coreDate)continue;
      const abs=Math.abs(B.diffDays(h.coreDate,todayStr));
      if(abs<=3&&abs<bestAbs){best=h;bestAbs=abs;}
    }
    return best?best.id:'';
  }
  const HOLIDAY_AMBIENT_ENABLED_KEY='lifespan_holiday_ambient_enabled_v1';
  const HOLIDAY_AMBIENT_COUNTS={
    christmas:14,new_year:12,spring_festival:12,lantern_festival:10,
    valentine:12,qingming:14,mothers_day:12,dragon_boat:12,
    fathers_day:10,qixi:14,mid_autumn:12,halloween:12
  };
  function isBgAnimationDisabled(){
    if(window.ExpiryWeather&&typeof window.ExpiryWeather.isBgAnimOff==='function'){
      return window.ExpiryWeather.isBgAnimOff();
    }
    try{
      const v=localStorage.getItem('lifespan_bg_animation_off_v1');
      if(v!==null)return v==='1';
      return localStorage.getItem(HOLIDAY_AMBIENT_ENABLED_KEY)==='0';
    }catch(_){return false;}
  }
  function isHolidayAmbientEnabled(){
    return true;
  }
  if($('toggleHolidayAmbient')){
    const sw=$('toggleHolidayAmbient');
    const desc=$('settingsHolidayAmbientDesc');
    const applyState=off=>{
      sw.checked=!off;
      document.body.classList.toggle('bg-anim-off',off);
      if(desc)desc.textContent=off?'已關閉：節日與天氣背景保持靜止不動':'已開啟：節日與天氣背景顯示柔和動態';
    };
    applyState(isBgAnimationDisabled());
    sw.onchange=e=>{
      const enabled=!!e.target.checked;
      const off=!enabled;
      if(window.ExpiryWeather&&typeof window.ExpiryWeather.setBgAnimOff==='function'){
        window.ExpiryWeather.setBgAnimOff(off);
      } else {
        try{localStorage.setItem('lifespan_bg_animation_off_v1',off?'1':'0');}catch(_){}
        document.body.classList.toggle('bg-anim-off',off);
      }
      applyState(off);
      const dev=loadBotanicalDev();
      syncHolidayAmbient(resolveEffectiveHolidayId(dev,app.today()),enabled);
      app.toast(enabled?'已開啟背景動畫':'已關閉背景動畫');
    };
  }
  const HOLIDAY_AMBIENT_HEIGHT=340;
  const HOLIDAY_AMBIENT_PLAY_MS=15000;
  const HOLIDAY_AMBIENT_FADE_START_MS=13000;
  const haState={id:'',dark:false,raf:0,lastTs:0,playStartTs:0,finished:false,particles:[],sprites:[],w:0,h:0,canvas:null,ctx:null};
  function stopHolidayAmbientLoop(){
    if(haState.raf){cancelAnimationFrame(haState.raf);haState.raf=0;}
  }
  function isDarkTheme(){
    const t=document.documentElement.getAttribute('data-theme');
    return t==='dark'||t==='amoled';
  }
  function makeSprite(drawFn){
    const c=document.createElement('canvas');
    c.width=48;c.height=48;
    const g=c.getContext('2d');
    g.save();
    g.translate(24,24);
    drawFn(g);
    g.restore();
    return c;
  }
  function drawSpark4(g,r,fill,core){
    g.beginPath();
    for(let i=0;i<8;i++){
      const ang=(i*Math.PI)/4;
      const rad=i%2===0?r:r*0.24;
      const x=Math.cos(ang)*rad, y=Math.sin(ang)*rad;
      if(i===0)g.moveTo(x,y);else g.lineTo(x,y);
    }
    g.closePath();
    g.fillStyle=fill;
    g.fill();
    if(core){
      g.beginPath();
      g.arc(0,0,r*0.22,0,Math.PI*2);
      g.fillStyle=core;
      g.fill();
    }
  }
  function drawSoftOrb(g,r,inner,outer){
    const grad=g.createRadialGradient(0,0,0,0,0,r);
    grad.addColorStop(0,inner);
    grad.addColorStop(0.55,outer);
    grad.addColorStop(1,'rgba(255,255,255,0)');
    g.fillStyle=grad;
    g.beginPath();
    g.arc(0,0,r,0,Math.PI*2);
    g.fill();
  }
  function drawBlossom(g,petals,r,fill,center,rot=0){
    g.save();
    g.rotate(rot);
    g.fillStyle=fill;
    for(let i=0;i<petals;i++){
      g.save();
      g.rotate((i*Math.PI*2)/petals);
      g.beginPath();
      g.ellipse(0,-r*0.62,r*0.36,r*0.52,0,0,Math.PI*2);
      g.fill();
      g.restore();
    }
    g.beginPath();
    g.arc(0,0,r*0.24,0,Math.PI*2);
    g.fillStyle=center;
    g.fill();
    g.restore();
  }
  function drawPetal(g,c1,c2,rot=-0.4){
    g.save();
    g.rotate(rot);
    const grad=g.createLinearGradient(0,-13,0,13);
    grad.addColorStop(0,c1);
    grad.addColorStop(1,c2);
    g.fillStyle=grad;
    g.beginPath();
    g.moveTo(0,-12);
    g.bezierCurveTo(9,-8,10,5,0,12);
    g.bezierCurveTo(-8,5,-7,-7,0,-12);
    g.closePath();
    g.fill();
    g.restore();
  }
  function drawCrescent(g,r,fill,rot=-0.35){
    g.save();
    g.rotate(rot);
    g.fillStyle=fill;
    g.beginPath();
    g.arc(0,0,r,0,Math.PI*2);
    g.fill();
    g.globalCompositeOperation='destination-out';
    g.beginPath();
    g.arc(r*0.42,-r*0.18,r*0.84,0,Math.PI*2);
    g.fill();
    g.restore();
  }
  function buildHolidaySprites(id){
    const dark=isDarkTheme();
    switch(id){
      case 'christmas':{
        const main=dark?'rgba(242,250,255,0.92)':'rgba(120,178,232,0.88)';
        const soft=dark?'rgba(210,235,255,0.6)':'rgba(155,205,245,0.52)';
        const core=dark?'rgba(255,255,255,0.98)':'rgba(255,255,255,0.9)';
        return [
          makeSprite(g=>{
            g.strokeStyle=main;g.lineWidth=2.1;g.lineCap='round';
            for(let i=0;i<6;i++){
              g.save();g.rotate((i*Math.PI)/3);
              g.beginPath();g.moveTo(0,0);g.lineTo(0,-15);g.stroke();
              g.beginPath();g.moveTo(0,-8);g.lineTo(-4.2,-11.5);g.moveTo(0,-8);g.lineTo(4.2,-11.5);g.stroke();
              g.restore();
            }
            g.beginPath();g.arc(0,0,2.4,0,Math.PI*2);g.fillStyle=core;g.fill();
          }),
          makeSprite(g=>{drawSoftOrb(g,10,core,soft);}),
          makeSprite(g=>{drawSpark4(g,12,main,core);})
        ];
      }
      case 'new_year':
        return [
          makeSprite(g=>{drawSpark4(g,15,'rgba(245,196,72,0.92)','rgba(255,248,215,0.95)');}),
          makeSprite(g=>{drawSoftOrb(g,11,'rgba(255,242,185,0.95)','rgba(242,188,68,0.45)');}),
          makeSprite(g=>{
            g.rotate(0.45);
            g.fillStyle='rgba(248,206,92,0.86)';
            g.beginPath();g.moveTo(0,-9);g.lineTo(6,0);g.lineTo(0,9);g.lineTo(-6,0);g.closePath();g.fill();
          })
        ];
      case 'spring_festival':
        return [
          makeSprite(g=>{drawBlossom(g,5,12,'rgba(232,90,78,0.86)','rgba(255,220,115,0.96)',0.2);}),
          makeSprite(g=>{
            g.fillStyle='rgba(222,72,62,0.88)';
            g.beginPath();g.moveTo(0,-11);g.lineTo(11,0);g.lineTo(0,11);g.lineTo(-11,0);g.closePath();g.fill();
            g.strokeStyle='rgba(252,212,102,0.92)';g.lineWidth=1.8;g.stroke();
            g.beginPath();g.arc(0,0,2.4,0,Math.PI*2);g.fillStyle='rgba(255,232,145,0.95)';g.fill();
          }),
          makeSprite(g=>{drawSpark4(g,11,'rgba(248,198,82,0.9)','rgba(255,244,195,0.95)');})
        ];
      case 'lantern_festival':
        return [
          makeSprite(g=>{
            const grad=g.createLinearGradient(0,-13,0,12);
            grad.addColorStop(0,'rgba(244,116,52,0.88)');
            grad.addColorStop(0.65,'rgba(255,186,88,0.92)');
            grad.addColorStop(1,'rgba(255,242,175,0.96)');
            g.fillStyle=grad;
            g.beginPath();
            g.moveTo(-8,-11);g.quadraticCurveTo(0,-15,8,-11);
            g.quadraticCurveTo(11,-2,6,10);g.lineTo(-6,10);
            g.quadraticCurveTo(-11,-2,-8,-11);g.closePath();g.fill();
            g.fillStyle='rgba(175,78,34,0.65)';g.fillRect(-5,10,10,2);
            drawSoftOrb(g,5,'rgba(255,250,210,0.95)','rgba(255,195,95,0.25)');
          }),
          makeSprite(g=>{drawSoftOrb(g,11,'rgba(255,236,160,0.92)','rgba(248,150,62,0.38)');}),
          makeSprite(g=>{drawSpark4(g,9,'rgba(255,205,105,0.86)','rgba(255,248,215,0.92)');})
        ];
      case 'valentine':
        return [
          makeSprite(g=>{drawPetal(g,'rgba(255,196,214,0.92)','rgba(235,108,148,0.86)',-0.45);}),
          makeSprite(g=>{
            g.fillStyle='rgba(238,112,150,0.86)';
            g.beginPath();g.moveTo(0,9);
            g.bezierCurveTo(-12,1,-12,-10,-5,-10);
            g.bezierCurveTo(-1,-10,0,-6,0,-5);
            g.bezierCurveTo(0,-6,1,-10,5,-10);
            g.bezierCurveTo(12,-10,12,1,0,9);g.closePath();g.fill();
          }),
          makeSprite(g=>{drawSoftOrb(g,9,'rgba(255,222,234,0.92)','rgba(242,135,172,0.36)');})
        ];
      case 'qingming':
        return [
          makeSprite(g=>{
            g.rotate(0.18);
            const grad=g.createLinearGradient(0,-16,0,14);
            grad.addColorStop(0,'rgba(120,185,168,0)');
            grad.addColorStop(0.75,'rgba(105,175,158,0.72)');
            grad.addColorStop(1,'rgba(145,205,190,0.88)');
            g.strokeStyle=grad;g.lineWidth=2.2;g.lineCap='round';
            g.beginPath();g.moveTo(0,-15);g.lineTo(0,13);g.stroke();
          }),
          makeSprite(g=>{
            g.rotate(-0.55);
            g.fillStyle='rgba(118,182,148,0.82)';
            g.beginPath();g.moveTo(0,-13);g.quadraticCurveTo(6,0,0,13);g.quadraticCurveTo(-5,0,0,-13);g.closePath();g.fill();
          }),
          makeSprite(g=>{drawSoftOrb(g,7,'rgba(195,232,222,0.86)','rgba(120,185,168,0.28)');})
        ];
      case 'mothers_day':
        return [
          makeSprite(g=>{drawPetal(g,'rgba(255,205,218,0.94)','rgba(236,122,155,0.84)',0.35);}),
          makeSprite(g=>{drawBlossom(g,5,11,'rgba(246,154,182,0.86)','rgba(255,236,188,0.95)',0.4);}),
          makeSprite(g=>{drawSoftOrb(g,9,'rgba(255,232,238,0.92)','rgba(245,158,184,0.34)');})
        ];
      case 'dragon_boat':
        return [
          makeSprite(g=>{
            g.rotate(-0.5);
            const grad=g.createLinearGradient(0,-15,0,15);
            grad.addColorStop(0,'rgba(138,205,148,0.92)');
            grad.addColorStop(1,'rgba(68,148,98,0.86)');
            g.fillStyle=grad;
            g.beginPath();g.moveTo(0,-15);g.quadraticCurveTo(7.5,-2,0,15);g.quadraticCurveTo(-6.5,-2,0,-15);g.closePath();g.fill();
            g.strokeStyle='rgba(220,248,218,0.55)';g.lineWidth=1.1;
            g.beginPath();g.moveTo(0,-12);g.lineTo(0,12);g.stroke();
          }),
          makeSprite(g=>{
            g.rotate(0.45);
            g.fillStyle='rgba(116,192,135,0.82)';
            g.beginPath();g.moveTo(0,-11);g.quadraticCurveTo(5.5,0,0,11);g.quadraticCurveTo(-5,0,0,-11);g.closePath();g.fill();
          }),
          makeSprite(g=>{drawSoftOrb(g,8,'rgba(218,248,220,0.88)','rgba(110,185,132,0.3)');})
        ];
      case 'fathers_day':
        return [
          makeSprite(g=>{drawSpark4(g,13,'rgba(104,162,228,0.88)','rgba(232,245,255,0.94)');}),
          makeSprite(g=>{drawSoftOrb(g,10,'rgba(222,240,255,0.9)','rgba(102,160,228,0.36)');}),
          makeSprite(g=>{
            g.fillStyle='rgba(128,178,234,0.84)';
            g.beginPath();g.moveTo(0,-9);g.lineTo(6.5,0);g.lineTo(0,9);g.lineTo(-6.5,0);g.closePath();g.fill();
          })
        ];
      case 'qixi':
        return [
          makeSprite(g=>{drawSpark4(g,14,'rgba(182,158,246,0.92)','rgba(248,244,255,0.96)');}),
          makeSprite(g=>{drawSoftOrb(g,10,'rgba(235,226,255,0.92)','rgba(165,142,240,0.42)');}),
          makeSprite(g=>{drawCrescent(g,9,'rgba(212,196,255,0.88)',-0.4);})
        ];
      case 'mid_autumn':
        return [
          makeSprite(g=>{drawBlossom(g,4,10,'rgba(246,194,64,0.92)','rgba(255,244,196,0.96)',0.4);}),
          makeSprite(g=>{drawPetal(g,'rgba(255,222,118,0.94)','rgba(236,174,48,0.88)',0.5);}),
          makeSprite(g=>{drawCrescent(g,10,'rgba(250,208,88,0.92)',-0.3);})
        ];
      case 'halloween':
        return [
          makeSprite(g=>{drawCrescent(g,10,'rgba(250,158,62,0.92)',-0.35);}),
          makeSprite(g=>{
            g.fillStyle=dark?'rgba(195,148,238,0.88)':'rgba(132,88,178,0.84)';
            g.beginPath();
            g.moveTo(0,-3);
            g.quadraticCurveTo(4,-9,14,-5);
            g.quadraticCurveTo(10,2,5,3);
            g.quadraticCurveTo(2,0,0,5);
            g.quadraticCurveTo(-2,0,-5,3);
            g.quadraticCurveTo(-10,2,-14,-5);
            g.quadraticCurveTo(-4,-9,0,-3);
            g.closePath();g.fill();
          }),
          makeSprite(g=>{drawSoftOrb(g,9,'rgba(255,212,135,0.92)','rgba(245,135,52,0.4)');})
        ];
      default:
        return [makeSprite(g=>{drawSpark4(g,11,'rgba(255,255,255,0.85)','rgba(255,255,255,0.95)');})];
    }
  }
  function resizeHolidayCanvas(){
    if(!haState.canvas)return;
    const w=window.innerWidth||390, h=HOLIDAY_AMBIENT_HEIGHT;
    if(haState.w===w&&haState.h===h)return;
    haState.w=w;haState.h=h;
    haState.canvas.width=w;
    haState.canvas.height=h;
  }
  function seedHolidayParticles(id){
    const rawCount=HOLIDAY_AMBIENT_COUNTS[id]||12;
    const isAndroid=document.documentElement.classList.contains('is-android')||/Android/i.test(navigator.userAgent||'');
    const count=isAndroid?Math.max(6,Math.round(rawCount*0.68)):rawCount;
    const rising=id==='new_year'||id==='spring_festival'||id==='lantern_festival'||id==='fathers_day'||id==='halloween';
    const drifting=id==='qixi';
    const w=haState.w||window.innerWidth||390, h=HOLIDAY_AMBIENT_HEIGHT;
    const list=[];
    for(let i=0;i<count;i++){
      const s=0.78+((i*0.17)%0.5);
      const speed=rising?-(18+((i*7)%20)):(drifting?(8+((i*5)%12)):(id==='qingming'?(56+((i*9)%28)):(18+((i*7)%22))));
      const drift=(i%2===0?1:-1)*(id==='qingming'?-8:(4+((i*3)%8)));
      list.push({
        x:(((i*37+11)%94)+3)/100*w,
        y:((i*53+17)%100)/100*h,
        s,
        vy:speed,
        vx:drift,
        swayAmp:id==='qingming'?0:(8+((i*5)%14)),
        swayFreq:0.7+((i*0.23)%0.9),
        phase:(i*1.37)%(Math.PI*2),
        sprite:i%Math.max(1,haState.sprites.length),
        alpha:0.62+((i*0.11)%0.32)
      });
    }
    haState.particles=list;
  }
  let haSliderViewport=null;
  function tickHolidayAmbient(ts){
    haState.raf=0;
    if(!haState.id||document.hidden||!haState.ctx)return;
    if(!haState.playStartTs)haState.playStartTs=ts;
    const elapsed=ts-haState.playStartTs;
    if(elapsed>=HOLIDAY_AMBIENT_PLAY_MS){
      haState.ctx.clearRect(0,0,haState.w,haState.h);
      haState.finished=true;
      return;
    }
    const isAndroid=document.documentElement.classList.contains('is-android');
    if(!haSliderViewport||!haSliderViewport.isConnected)haSliderViewport=document.getElementById('viewsSliderViewport');
    const isBusy=document.body.classList.contains('is-scrolling')
      ||document.documentElement.dataset.imeOpen==='true'
      ||!!haSliderViewport?.classList.contains('is-swiping');
    const frameInterval=isAndroid?33:16;
    if(!isBusy&&ts-haState.lastTs>=frameInterval){
      const dt=Math.min(0.1,(ts-(haState.lastTs||ts))/1000);
      haState.lastTs=ts;
      const tSec=ts/1000;
      const fade=elapsed>HOLIDAY_AMBIENT_FADE_START_MS
        ?Math.max(0,1-(elapsed-HOLIDAY_AMBIENT_FADE_START_MS)/(HOLIDAY_AMBIENT_PLAY_MS-HOLIDAY_AMBIENT_FADE_START_MS))
        :1;
      const ctx=haState.ctx, w=haState.w, h=haState.h;
      ctx.clearRect(0,0,w,h);
      for(let i=0;i<haState.particles.length;i++){
        const p=haState.particles[i];
        p.x+=p.vx*dt;
        p.y+=p.vy*dt;
        if(p.vy<0&&p.y<-28){p.y=h+18;p.x=Math.random()*w;}
        else if(p.vy>0&&p.y>h+28){p.y=-18;p.x=Math.random()*w;}
        if(p.x<-24)p.x=w+18;
        else if(p.x>w+24)p.x=-18;
        const edgeFade=p.y>h-44?Math.max(0,(h-p.y)/44):1;
        const sp=haState.sprites[p.sprite];
        if(sp){
          const sz=34*p.s;
          const swayX=p.swayAmp?Math.sin(tSec*p.swayFreq+p.phase)*p.swayAmp:0;
          ctx.globalAlpha=p.alpha*fade*edgeFade;
          ctx.drawImage(sp,p.x+swayX-sz/2,p.y-sz/2,sz,sz);
        }
      }
      ctx.globalAlpha=1;
    } else if(isBusy) {
      haState.lastTs=ts;
    }
    haState.raf=requestAnimationFrame(tickHolidayAmbient);
  }
  let haBootWaitTimer=0;
  function startHolidayAmbientLoop(replay=false){
    if(isBgAnimationDisabled()){stopHolidayAmbientLoop();return;}
    // 開機過場動畫播放期間不啟動粒子 rAF，等畫面退場後再流暢開跑
    const bootState=document.documentElement?.dataset?.appBoot;
    if(bootState&&bootState!=='ready'){
      stopHolidayAmbientLoop();
      if(!haBootWaitTimer){
        haBootWaitTimer=setTimeout(()=>{
          haBootWaitTimer=0;
          startHolidayAmbientLoop(replay);
        },320);
      }
      return;
    }
    if(replay){haState.playStartTs=0;haState.finished=false;}
    if(haState.raf||haState.finished||!haState.id||document.hidden)return;
    if(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    haState.lastTs=0;
    haState.raf=requestAnimationFrame(tickHolidayAmbient);
  }
  function syncHolidayAmbientPause(){
    if(document.hidden)stopHolidayAmbientLoop();
    else startHolidayAmbientLoop(false);
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)stopHolidayAmbientLoop();
    else startHolidayAmbientLoop(true);
  });
  window.addEventListener('resize',()=>{if(haState.id)resizeHolidayCanvas();},{passive:true});
  if(typeof MutationObserver==='function'){
    new MutationObserver(()=>{
      if(haState.id&&haState.dark!==isDarkTheme()){
        haState.dark=isDarkTheme();
        haState.sprites=buildHolidaySprites(haState.id);
      }
    }).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  }
  const _haDecorCache={};
  function _haPineBranch(x1,y1,cx,cy,x2,y2,n=22,len=16){
    const out=[];
    for(let i=0;i<=n;i++){
      const t=i/n, mt=1-t;
      const x=mt*mt*x1+2*mt*t*cx+t*t*x2;
      const y=mt*mt*y1+2*mt*t*cy+t*t*y2;
      const dx=2*mt*(cx-x1)+2*t*(x2-cx);
      const dy=2*mt*(cy-y1)+2*t*(y2-cy);
      const a=Math.atan2(dy,dx);
      const l=len*(0.55+0.45*Math.sin(t*Math.PI));
      const c1=i%3===0?'#1b4a32':(i%3===1?'#2a6847':'#418c62');
      for(const s of [-1,1]){
        const na=a+s*(0.58+((i*7)%10)*0.03);
        const nx=x+Math.cos(na)*l, ny=y+Math.sin(na)*l;
        out.push(`<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="${c1}" stroke-width="${(1.8+0.6*(1-t)).toFixed(1)}" stroke-linecap="round"/>`);
      }
    }
    out.push(`<path d="M${x1} ${y1} Q${cx} ${cy} ${x2} ${y2}" fill="none" stroke="#4d3626" stroke-width="2.6" stroke-linecap="round"/>`);
    return out.join('');
  }
  function _haHollyLeaf(x,y,ang,sc=1){
    return `<g transform="translate(${x} ${y}) rotate(${ang}) scale(${sc})">
      <path d="M0 0 C6 -8 10 -6 14 -12 C14 -5 20 -6 24 -2 C19 2 20 8 26 10 C18 11 16 16 12 20 C8 15 4 14 0 12 C4 8 2 4 0 0 Z" fill="url(#xmHolly)"/>
      <path d="M1 2 Q11 6 22 9" fill="none" stroke="#80be93" stroke-width="0.9" opacity=".65"/>
    </g>`;
  }
  function _haBerryCluster(x,y){
    return `<g><circle cx="${x}" cy="${y}" r="4.6" fill="url(#xmBerry)"/><circle cx="${x+5.8}" cy="${y+3.2}" r="4.1" fill="url(#xmBerry)"/><circle cx="${x-1.2}" cy="${y+6.2}" r="3.9" fill="url(#xmBerry)"/></g>`;
  }
  function _haBauble(x,y,r,topY,grad,accent='#f5d98a'){
    return `<g><line x1="${x}" y1="${topY}" x2="${x}" y2="${y-r-2}" stroke="#c99f3c" stroke-width="1" opacity=".82"/>
      <rect x="${x-3.4}" y="${y-r-4.2}" width="6.8" height="4.4" rx="1.2" fill="#d9ad42"/>
      <path d="M${x-2.4} ${y-r-4.2} A2.4 2.4 0 0 1 ${x+2.4} ${y-r-4.2}" fill="none" stroke="#b58924" stroke-width="1.1"/>
      <circle cx="${x}" cy="${y}" r="${r}" fill="url(#${grad})"/>
      <path d="M${(x-r*0.78).toFixed(1)} ${(y+r*0.18).toFixed(1)} Q${x} ${(y+r*0.58).toFixed(1)} ${(x+r*0.78).toFixed(1)} ${(y+r*0.18).toFixed(1)}" fill="none" stroke="${accent}" stroke-width="1" opacity=".48"/>
      <ellipse cx="${(x-r*0.32).toFixed(1)}" cy="${(y-r*0.32).toFixed(1)}" rx="${(r*0.26).toFixed(1)}" ry="${(r*0.15).toFixed(1)}" fill="#fff" opacity=".62" transform="rotate(-28 ${(x-r*0.32).toFixed(1)} ${(y-r*0.32).toFixed(1)})"/>
    </g>`;
  }
  function _haFirework(cx,cy,r,rays,col,tip){
    const out=[`<circle cx="${cx}" cy="${cy}" r="${r*1.15}" fill="url(#nyGlow)"/>`];
    for(let i=0;i<rays;i++){
      const a=(i*Math.PI*2)/rays;
      const len=r*(i%2===0?1:0.68);
      const ex=cx+Math.cos(a)*len, ey=cy+Math.sin(a)*len+len*0.12;
      const mx=cx+Math.cos(a)*len*0.55, my=cy+Math.sin(a)*len*0.55;
      out.push(`<path d="M${cx} ${cy} Q${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="${col}" stroke-width="${i%2===0?'1.4':'0.9'}" stroke-linecap="round" opacity="${i%2===0?'0.72':'0.48'}"/>`);
      out.push(`<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="${i%2===0?'2':'1.3'}" fill="${tip}" opacity=".88"/>`);
    }
    out.push(`<circle cx="${cx}" cy="${cy}" r="3.6" fill="#fff7d4" opacity=".9"/>`);
    return out.join('');
  }
  function _haPlumBlossom(x,y,r,rot=0){
    const p=[];
    for(let i=0;i<5;i++){
      const a=rot+i*72;
      p.push(`<ellipse cx="0" cy="${(-r*0.62).toFixed(1)}" rx="${(r*0.44).toFixed(1)}" ry="${(r*0.52).toFixed(1)}" fill="url(#sfPetal)" transform="rotate(${a})"/>`);
    }
    for(let i=0;i<5;i++){
      const a=(rot+i*72+36)*Math.PI/180;
      p.push(`<line x1="0" y1="0" x2="${(Math.cos(a)*r*0.46).toFixed(1)}" y2="${(Math.sin(a)*r*0.46).toFixed(1)}" stroke="#ffe28a" stroke-width="0.7"/>`);
      p.push(`<circle cx="${(Math.cos(a)*r*0.48).toFixed(1)}" cy="${(Math.sin(a)*r*0.48).toFixed(1)}" r="0.9" fill="#ffe89c"/>`);
    }
    return `<g transform="translate(${x} ${y})">${p.join('')}<circle r="${(r*0.2).toFixed(1)}" fill="#c8372d"/></g>`;
  }
  function _haRose(x,y,r,outer,mid,inner){
    const out=[];
    for(let i=0;i<6;i++)out.push(`<ellipse cx="0" cy="${(-r*0.52).toFixed(1)}" rx="${(r*0.52).toFixed(1)}" ry="${(r*0.46).toFixed(1)}" fill="${outer}" transform="rotate(${i*60})" opacity=".86"/>`);
    for(let i=0;i<5;i++)out.push(`<ellipse cx="0" cy="${(-r*0.32).toFixed(1)}" rx="${(r*0.38).toFixed(1)}" ry="${(r*0.34).toFixed(1)}" fill="${mid}" transform="rotate(${i*72+24})" opacity=".9"/>`);
    out.push(`<circle r="${(r*0.26).toFixed(1)}" fill="${inner}"/><path d="M-${(r*0.14).toFixed(1)} 0 A${(r*0.14).toFixed(1)} ${(r*0.14).toFixed(1)} 0 1 1 ${(r*0.12).toFixed(1)} ${(r*0.06).toFixed(1)}" fill="none" stroke="#fff4f7" stroke-width="1" opacity=".7"/>`);
    return `<g transform="translate(${x} ${y})">${out.join('')}</g>`;
  }
  function _haBambooLeaf(x,y,ang,len=44,w=7.5){
    return `<g transform="translate(${x} ${y}) rotate(${ang})">
      <path d="M0 0 Q${(len*0.45).toFixed(1)} ${(-w).toFixed(1)} ${len} 0 Q${(len*0.45).toFixed(1)} ${(w*0.85).toFixed(1)} 0 0 Z" fill="url(#dbLeaf)"/>
      <path d="M2 0 Q${(len*0.48).toFixed(1)} -0.8 ${(len-2).toFixed(1)} 0" fill="none" stroke="#b9e3b8" stroke-width="0.7" opacity=".55"/>
    </g>`;
  }
  function _haWeb(cx,cy,r,startDeg,endDeg,spokes=6,rings=5){
    const out=[];
    const pts=[];
    for(let i=0;i<spokes;i++){
      const a=(startDeg+(endDeg-startDeg)*(i/(spokes-1)))*Math.PI/180;
      const ex=cx+Math.cos(a)*r, ey=cy+Math.sin(a)*r;
      pts.push(a);
      out.push(`<line x1="${cx}" y1="${cy}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" stroke="#8f6bb8" stroke-width="0.9" opacity=".52"/>`);
    }
    for(let k=1;k<=rings;k++){
      const rr=r*(k/rings);
      let d='';
      for(let i=0;i<pts.length;i++){
        const a=pts[i], x=cx+Math.cos(a)*rr, y=cy+Math.sin(a)*rr;
        if(i===0)d+=`M${x.toFixed(1)} ${y.toFixed(1)}`;
        else{
          const pa=pts[i-1], ma=(pa+a)/2, mr=rr*0.86;
          d+=` Q${(cx+Math.cos(ma)*mr).toFixed(1)} ${(cy+Math.sin(ma)*mr).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
        }
      }
      out.push(`<path d="${d}" fill="none" stroke="#9b78c2" stroke-width="0.8" opacity=".46"/>`);
    }
    return out.join('');
  }
  function buildHolidayDecorSvg(id){
    if(_haDecorCache[id])return _haDecorCache[id];
    let svg='';
    switch(id){
      case 'christmas':
        svg=`<svg class="ha-decor" viewBox="0 0 400 220" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
          <defs>
            <linearGradient id="xmHolly" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1b5235"/><stop offset="1" stop-color="#489166"/></linearGradient>
            <radialGradient id="xmBerry" cx="35%" cy="30%"><stop offset="0" stop-color="#ff9ca3"/><stop offset="0.4" stop-color="#d62d38"/><stop offset="1" stop-color="#7a121a"/></radialGradient>
            <radialGradient id="xmGold" cx="34%" cy="28%"><stop offset="0" stop-color="#fff8d4"/><stop offset="0.48" stop-color="#e5b342"/><stop offset="1" stop-color="#8c6212"/></radialGradient>
            <radialGradient id="xmRed" cx="34%" cy="28%"><stop offset="0" stop-color="#ffd1d5"/><stop offset="0.45" stop-color="#d63541"/><stop offset="1" stop-color="#78131b"/></radialGradient>
            <radialGradient id="xmPineBall" cx="34%" cy="28%"><stop offset="0" stop-color="#b7e8c9"/><stop offset="0.5" stop-color="#357d55"/><stop offset="1" stop-color="#163d28"/></radialGradient>
          </defs>
          <g opacity=".68">
            ${_haPineBranch(-10,12,96,54,202,16,24,17)}
            ${_haPineBranch(410,12,304,54,198,16,24,17)}
            ${_haPineBranch(-6,36,42,78,86,108,16,15)}
            ${_haPineBranch(406,36,358,78,314,108,16,15)}
          </g>
          <path d="M-8 14 Q96 58 200 22 Q304 58 408 14" fill="none" stroke="#c99e3a" stroke-width="1.5" opacity=".7"/>
          <path d="M-8 19 Q96 63 200 27 Q304 63 408 19" fill="none" stroke="#d9424b" stroke-width="1.2" opacity=".48"/>
          <g opacity=".82">
            ${_haHollyLeaf(42,40,-18,1.05)}${_haHollyLeaf(56,42,52,0.9)}${_haBerryCluster(48,40)}
            ${_haHollyLeaf(358,40,198,1.05)}${_haHollyLeaf(344,42,128,0.9)}${_haBerryCluster(352,40)}
            ${_haHollyLeaf(186,18,-25,0.8)}${_haHollyLeaf(214,18,155,0.8)}${_haBerryCluster(199,18)}
          </g>
          ${_haBauble(34,90,9,32,'xmGold','#fff2be')}
          ${_haBauble(74,70,11.5,24,'xmRed','#ffd5d8')}
          ${_haBauble(114,56,7.5,22,'xmPineBall','#d4f5df')}
          ${_haBauble(286,58,8,22,'xmGold','#fff2be')}
          ${_haBauble(326,74,12,24,'xmRed','#ffd5d8')}
          ${_haBauble(366,92,9,34,'xmPineBall','#d4f5df')}
          <g fill="#ffffff" opacity=".82">
            <path d="M150 38 L152 45 L159 47 L152 49 L150 56 L148 49 L141 47 L148 45 Z"/>
            <path d="M248 34 L250 42 L258 44 L250 46 L248 54 L246 46 L238 44 L246 42 Z"/>
          </g>
        </svg>`;
        break;
      case 'new_year':
        svg=`<svg class="ha-decor" viewBox="0 0 400 220" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
          <defs>
            <radialGradient id="nyGlow" cx="50%" cy="50%"><stop offset="0" stop-color="#fff9db" stop-opacity=".75"/><stop offset="0.5" stop-color="#f2be42" stop-opacity=".28"/><stop offset="1" stop-color="#f2be42" stop-opacity="0"/></radialGradient>
          </defs>
          ${_haFirework(66,58,50,18,'#e5b33e','#fff4c2')}
          ${_haFirework(330,66,58,20,'#e8b842','#fff7d6')}
          ${_haFirework(202,38,34,14,'#f0c456','#fff8dc')}
          <path d="M-8 16 Q102 58 200 18 Q298 58 408 16" fill="none" stroke="#e5b138" stroke-width="1.4" opacity=".55"/>
          <path d="M-8 24 Q102 66 200 26 Q298 66 408 24" fill="none" stroke="#f5d273" stroke-width="1" stroke-dasharray="4 5" opacity=".62"/>
          <g fill="#f2c44d" opacity=".78">
            <rect x="128" y="34" width="5" height="2.4" transform="rotate(28 128 34)"/>
            <rect x="268" y="38" width="5.5" height="2.4" transform="rotate(-32 268 38)"/>
            <rect x="174" y="64" width="4.5" height="2.2" transform="rotate(52 174 64)"/>
            <rect x="228" y="62" width="4.8" height="2.2" transform="rotate(-48 228 62)"/>
            <rect x="94" y="92" width="4.5" height="2" transform="rotate(18 94 92)"/>
            <rect x="298" y="98" width="4.8" height="2" transform="rotate(-22 298 98)"/>
          </g>
        </svg>`;
        break;
      case 'spring_festival':
        svg=`<svg class="ha-decor" viewBox="0 0 400 220" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
          <defs>
            <linearGradient id="sfLan" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#a81d18"/><stop offset="0.3" stop-color="#e33e32"/><stop offset="0.55" stop-color="#f26b55"/><stop offset="0.82" stop-color="#d43026"/><stop offset="1" stop-color="#9e1915"/></linearGradient>
            <radialGradient id="sfPetal" cx="40%" cy="35%"><stop offset="0" stop-color="#ffd5d2"/><stop offset="0.6" stop-color="#e86258"/><stop offset="1" stop-color="#b82e26"/></radialGradient>
          </defs>
          <path d="M0 10 Q100 32 200 12 Q300 32 400 10" fill="none" stroke="#d9a13a" stroke-width="1.6" opacity=".62"/>
          <path d="M-8 38 Q56 18 118 46 M408 38 Q344 18 282 46" fill="none" stroke="#4f372d" stroke-width="2.6" stroke-linecap="round" opacity=".55"/>
          <path d="M120 22 Q138 6 158 20 Q176 8 190 24 Q170 32 152 28 Q134 36 120 22 Z" fill="#f0c259" opacity=".32"/>
          <path d="M214 24 Q232 8 252 22 Q270 10 284 26 Q264 34 246 30 Q228 38 214 24 Z" fill="#f0c259" opacity=".32"/>
          <g opacity=".85">
            <line x1="42" y1="0" x2="42" y2="26" stroke="#d9a13a" stroke-width="1.5"/>
            <rect x="24" y="26" width="36" height="40" rx="17" fill="url(#sfLan)"/>
            <path d="M33 27 Q29 46 33 65 M42 26 L42 66 M51 27 Q55 46 51 65" fill="none" stroke="#f5cb62" stroke-width="1" opacity=".72"/>
            <rect x="31" y="23" width="22" height="5" rx="1.5" fill="#e0aa36"/><rect x="31" y="64" width="22" height="5" rx="1.5" fill="#e0aa36"/>
            <path d="M42 69 L37 76 L42 83 L47 76 Z" fill="#d9a13a"/><path d="M38 83 L36 108 M42 83 L42 114 M46 83 L48 108" stroke="#d9a13a" stroke-width="1.5" stroke-linecap="round"/>
            <line x1="358" y1="0" x2="358" y2="26" stroke="#d9a13a" stroke-width="1.5"/>
            <rect x="340" y="26" width="36" height="40" rx="17" fill="url(#sfLan)"/>
            <path d="M349 27 Q345 46 349 65 M358 26 L358 66 M367 27 Q371 46 367 65" fill="none" stroke="#f5cb62" stroke-width="1" opacity=".72"/>
            <rect x="347" y="23" width="22" height="5" rx="1.5" fill="#e0aa36"/><rect x="347" y="64" width="22" height="5" rx="1.5" fill="#e0aa36"/>
            <path d="M358 69 L353 76 L358 83 L363 76 Z" fill="#d9a13a"/><path d="M354 83 L352 108 M358 83 L358 114 M362 83 L364 108" stroke="#d9a13a" stroke-width="1.5" stroke-linecap="round"/>
          </g>
          <g opacity=".8">
            ${_haPlumBlossom(74,34,10,12)}${_haPlumBlossom(98,42,7.5,35)}${_haPlumBlossom(18,48,7,22)}
            ${_haPlumBlossom(324,34,10,18)}${_haPlumBlossom(300,42,7.5,42)}${_haPlumBlossom(382,48,7,8)}
          </g>
        </svg>`;
        break;
      case 'lantern_festival':
        svg=`<svg class="ha-decor" viewBox="0 0 400 220" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
          <defs>
            <radialGradient id="lfGlow" cx="50%" cy="62%"><stop offset="0" stop-color="#fff8cc"/><stop offset="0.45" stop-color="#f79f40" stop-opacity=".85"/><stop offset="1" stop-color="#d95c1e" stop-opacity="0"/></radialGradient>
            <linearGradient id="lfPaper" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e36d2d"/><stop offset="0.55" stop-color="#f7a448"/><stop offset="1" stop-color="#ffe9a6"/></linearGradient>
          </defs>
          <path d="M0 14 Q200 44 400 14" fill="none" stroke="#d99a42" stroke-width="1.2" opacity=".52"/>
          ${[[38,40,1.15],[82,66,0.85],[126,38,0.72],[200,44,0.68],[274,36,0.74],[318,68,0.9],[364,42,1.2]].map(([x,y,s])=>`
            <g transform="translate(${x} ${y}) scale(${s})">
              <line x1="0" y1="${-y/s}" x2="0" y2="-15" stroke="#c98e3a" stroke-width="1.1" opacity=".68"/>
              <circle r="24" fill="url(#lfGlow)" opacity=".6"/>
              <path d="M-11 -13 Q0 -17 11 -13 Q15 -2 8 11 L-8 11 Q-15 -2 -11 -13 Z" fill="url(#lfPaper)"/>
              <path d="M-5 -14 Q-7 -1 -4 11 M5 -14 Q7 -1 4 11" fill="none" stroke="#c45f26" stroke-width="0.7" opacity=".42"/>
              <ellipse cx="0" cy="4" rx="5.5" ry="6.5" fill="#fff3bd" opacity=".82"/>
              <rect x="-7" y="11" width="14" height="2.8" rx="1" fill="#8f4318" opacity=".8"/>
            </g>`).join('')}
        </svg>`;
        break;
      case 'valentine':
      case 'mothers_day':{
        const isV=id==='valentine';
        const cOut=isV?'#d95f86':'#e67aa0', cMid=isV?'#f08cab':'#f4a4c0', cIn=isV?'#ffd1e0':'#ffdfea';
        svg=`<svg class="ha-decor" viewBox="0 0 400 220" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
          <path d="M-8 22 Q54 6 108 42 Q144 66 176 34 M408 22 Q346 6 292 42 Q256 66 224 34" fill="none" stroke="#5b8a6b" stroke-width="2.2" stroke-linecap="round" opacity=".52"/>
          <path d="M12 0 Q42 46 22 98 M388 0 Q358 46 378 98" fill="none" stroke="#6c9979" stroke-width="1.4" opacity=".45"/>
          <g fill="#6ea07d" opacity=".58">
            <path d="M22 28 Q12 16 20 8 Q32 16 22 28 Z"/><path d="M62 28 Q74 14 84 22 Q76 34 62 28 Z"/><path d="M98 44 Q112 32 122 42 Q112 52 98 44 Z"/>
            <path d="M378 28 Q388 16 380 8 Q368 16 378 28 Z"/><path d="M338 28 Q326 14 316 22 Q324 34 338 28 Z"/><path d="M302 44 Q288 32 278 42 Q288 52 302 44 Z"/>
          </g>
          ${_haRose(42,36,15,cOut,cMid,cIn)}${_haRose(76,52,10.5,cOut,cMid,cIn)}${_haRose(20,62,9,cOut,cMid,cIn)}
          ${_haRose(358,36,15,cOut,cMid,cIn)}${_haRose(324,52,10.5,cOut,cMid,cIn)}${_haRose(380,62,9,cOut,cMid,cIn)}
          ${isV?`<path d="M196 34 C186 24 186 12 194 12 C198 12 200 16 200 17 C200 16 202 12 206 12 C214 12 214 24 200 34 Z" fill="#eb7fa2" opacity=".62"/>`:''}
        </svg>`;
        break;
      }
      case 'qingming':
        svg=`<svg class="ha-decor" viewBox="0 0 400 220" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
          <path d="M0 98 Q68 58 148 82 Q232 46 318 76 Q364 62 400 74 L400 0 L0 0 Z" fill="#9bc2b3" opacity=".14"/>
          ${[12,34,58,84,316,342,366,388].map((bx,idx)=>{
            const sway=idx<4?-14:14, len=76+((idx*17)%56);
            const leaves=[];
            for(let k=1;k<=6;k++){
              const t=k/7, lx=bx+sway*t*t, ly=len*t;
              const col=k%2===0?'#66a388':'#80bca0';
              leaves.push(`<path d="M${lx.toFixed(1)} ${ly.toFixed(1)} Q${(lx+(k%2?8:-8)).toFixed(1)} ${(ly+6).toFixed(1)} ${(lx+(k%2?5:-5)).toFixed(1)} ${(ly+15).toFixed(1)} Q${(lx+(k%2?-2:2)).toFixed(1)} ${(ly+7).toFixed(1)} ${lx.toFixed(1)} ${ly.toFixed(1)} Z" fill="${col}" opacity=".62"/>`);
            }
            return `<path d="M${bx} 0 Q${bx-sway*0.4} ${len*0.45} ${bx+sway} ${len}" fill="none" stroke="#538f76" stroke-width="${idx%3===0?'1.8':'1.2'}" stroke-linecap="round" opacity=".55"/>${leaves.join('')}`;
          }).join('')}
        </svg>`;
        break;
      case 'dragon_boat':
        svg=`<svg class="ha-decor" viewBox="0 0 400 220" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
          <defs>
            <linearGradient id="dbLeaf" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2e6f46"/><stop offset="0.6" stop-color="#58a36f"/><stop offset="1" stop-color="#9ad49f"/></linearGradient>
          </defs>
          <path d="M-8 0 Q24 46 68 88 M408 0 Q376 46 332 88" fill="none" stroke="#3c734e" stroke-width="3" opacity=".48"/>
          <g opacity=".72">
            ${_haBambooLeaf(8,10,12,68,9.5)}${_haBambooLeaf(24,24,38,62,8.5)}${_haBambooLeaf(34,42,64,52,7.5)}${_haBambooLeaf(12,38,78,48,7)}${_haBambooLeaf(52,58,28,46,6.8)}
            ${_haBambooLeaf(392,10,168,68,9.5)}${_haBambooLeaf(376,24,142,62,8.5)}${_haBambooLeaf(366,42,116,52,7.5)}${_haBambooLeaf(388,38,102,48,7)}${_haBambooLeaf(348,58,152,46,6.8)}
          </g>
          <path d="M112 24 Q156 12 200 24 Q244 12 288 24" fill="none" stroke="#76b88d" stroke-width="1.4" opacity=".42"/>
          <path d="M138 34 Q169 26 200 34 Q231 26 262 34" fill="none" stroke="#90cfa0" stroke-width="1" opacity=".36"/>
        </svg>`;
        break;
      case 'fathers_day':
        svg=`<svg class="ha-decor" viewBox="0 0 400 220" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
          <g stroke="#5086c2" stroke-linecap="round" opacity=".46">
            <line x1="0" y1="18" x2="128" y2="18" stroke-width="1.5"/><line x1="0" y1="30" x2="92" y2="30" stroke-width="1.1"/><line x1="0" y1="42" x2="56" y2="42" stroke-width="0.9"/>
            <line x1="272" y1="18" x2="400" y2="18" stroke-width="1.5"/><line x1="308" y1="30" x2="400" y2="30" stroke-width="1.1"/><line x1="344" y1="42" x2="400" y2="42" stroke-width="0.9"/>
          </g>
          <g transform="translate(56 42)" fill="none" stroke="#6aa0d9" opacity=".62">
            <circle r="14" stroke-width="1"/><circle r="9" stroke-width="0.7" stroke-dasharray="2 2"/>
            <path d="M0 -18 L3 -3 L18 0 L3 3 L0 18 L-3 3 L-18 0 L-3 -3 Z" fill="#82b4eb" stroke="none" opacity=".72"/>
          </g>
          <g transform="translate(344 42)" fill="none" stroke="#c9a864" opacity=".62">
            <circle r="14" stroke-width="1"/><circle r="9" stroke-width="0.7" stroke-dasharray="2 2"/>
            <path d="M0 -18 L3 -3 L18 0 L3 3 L0 18 L-3 3 L-18 0 L-3 -3 Z" fill="#e2c27a" stroke="none" opacity=".72"/>
          </g>
        </svg>`;
        break;
      case 'qixi':
        svg=`<svg class="ha-decor" viewBox="0 0 400 220" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
          <defs>
            <linearGradient id="qxBand" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#9e82f0" stop-opacity="0"/><stop offset="0.35" stop-color="#9e82f0" stop-opacity=".22"/><stop offset="0.65" stop-color="#7eb8fc" stop-opacity=".22"/><stop offset="1" stop-color="#f2a2d8" stop-opacity="0"/></linearGradient>
          </defs>
          <path d="M-10 88 Q120 12 220 46 Q320 80 410 10 L410 42 Q320 108 220 74 Q120 40 -10 116 Z" fill="url(#qxBand)"/>
          <path d="M22 42 L66 18 L112 46 L154 22 L188 42 M234 26 L278 48 L322 18 L358 38 L382 22" fill="none" stroke="#a68ef0" stroke-width="1.1" stroke-dasharray="3 4" opacity=".58"/>
          <g fill="#dfd2ff" opacity=".88">
            <circle cx="22" cy="42" r="3"/><circle cx="66" cy="18" r="2.4"/><circle cx="112" cy="46" r="3.4"/><circle cx="154" cy="22" r="2.2"/><circle cx="188" cy="42" r="2.6"/>
            <circle cx="234" cy="26" r="2.4"/><circle cx="278" cy="48" r="3.2"/><circle cx="322" cy="18" r="3"/><circle cx="358" cy="38" r="2.6"/><circle cx="382" cy="22" r="2.2"/>
          </g>
          <g fill="#6d56a8" opacity=".52">
            <path d="M168 38 Q174 30 184 34 Q178 40 172 40 Q168 42 164 46 Q165 40 160 36 Q166 36 168 38 Z"/>
            <path d="M222 40 Q216 32 206 36 Q212 42 218 42 Q222 44 226 48 Q225 42 230 38 Q224 38 222 40 Z"/>
          </g>
          <g fill="#fff7ff" opacity=".9">
            <path d="M112 34 L114.2 43.8 L124 46 L114.2 48.2 L112 58 L109.8 48.2 L100 46 L109.8 43.8 Z"/>
            <path d="M322 8 L323.8 16.2 L332 18 L323.8 19.8 L322 28 L320.2 19.8 L312 18 L320.2 16.2 Z"/>
          </g>
        </svg>`;
        break;
      case 'mid_autumn':
        svg=`<svg class="ha-decor" viewBox="0 0 400 220" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
          <defs>
            <radialGradient id="maMoon" cx="38%" cy="32%"><stop offset="0" stop-color="#fffdf0"/><stop offset="0.62" stop-color="#fce28d"/><stop offset="1" stop-color="#e3ad38"/></radialGradient>
            <linearGradient id="maLeaf" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#58704a"/><stop offset="1" stop-color="#879e6a"/></linearGradient>
          </defs>
          <circle cx="328" cy="54" r="54" fill="#f7d26a" opacity=".14"/>
          <circle cx="328" cy="54" r="40" fill="#f7d26a" opacity=".22"/>
          <circle cx="328" cy="54" r="30" fill="url(#maMoon)" opacity=".88"/>
          <g fill="#dfab3c" opacity=".2"><circle cx="318" cy="46" r="6"/><circle cx="338" cy="60" r="8"/><circle cx="322" cy="66" r="4"/></g>
          <path d="M256 70 Q278 56 304 68 Q326 60 352 74 Q326 84 298 76 Q274 84 256 70 Z" fill="#fff7e0" opacity=".76"/>
          <path d="M312 34 Q332 22 354 32 Q370 24 388 38 Q364 46 342 40 Q324 46 312 34 Z" fill="#fff7e0" opacity=".48"/>
          <path d="M12 36 Q42 20 76 34 Q98 26 122 40 Q94 50 66 42 Q38 48 12 36 Z" fill="#faeab8" opacity=".52"/>
          <path d="M-8 32 Q42 48 92 22 Q112 12 132 18" fill="none" stroke="#61503b" stroke-width="3" stroke-linecap="round" opacity=".68"/>
          <g fill="url(#maLeaf)" opacity=".72">
            <ellipse cx="28" cy="42" rx="9" ry="4" transform="rotate(-24 28 42)"/>
            <ellipse cx="56" cy="30" rx="8.5" ry="3.8" transform="rotate(28 56 30)"/>
            <ellipse cx="88" cy="28" rx="9" ry="3.8" transform="rotate(-18 88 28)"/>
          </g>
          <g fill="#f5c038" opacity=".88">
            <circle cx="40" cy="38" r="3"/><circle cx="46" cy="35" r="2.8"/><circle cx="43" cy="42" r="2.6"/><circle cx="36" cy="43" r="2.4"/>
            <circle cx="72" cy="24" r="3"/><circle cx="78" cy="28" r="2.6"/><circle cx="68" cy="30" r="2.5"/><circle cx="74" cy="33" r="2.4"/>
            <circle cx="106" cy="18" r="2.6"/><circle cx="112" cy="22" r="2.4"/><circle cx="102" cy="24" r="2.2"/>
          </g>
        </svg>`;
        break;
      case 'halloween':
        svg=`<svg class="ha-decor" viewBox="0 0 400 220" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
          <defs>
            <radialGradient id="hwPump" cx="38%" cy="32%"><stop offset="0" stop-color="#ffc27a"/><stop offset="0.55" stop-color="#f07e28"/><stop offset="1" stop-color="#a8420c"/></radialGradient>
          </defs>
          ${_haWeb(0,0,118,6,84,6,5)}
          ${_haWeb(400,0,98,96,174,5,4)}
          <line x1="72" y1="36" x2="72" y2="82" stroke="#7c56a8" stroke-width="1" opacity=".62"/>
          <g fill="#4c2d70" opacity=".82">
            <circle cx="72" cy="86" r="4.4"/><circle cx="72" cy="80.5" r="2.6"/>
            <path d="M68 83 L63 79 M68 86 L62 86 M68 89 L64 93 M76 83 L81 79 M76 86 L82 86 M76 89 L80 93" stroke="#4c2d70" stroke-width="1" fill="none"/>
          </g>
          <g fill="#6b4299" opacity=".66">
            <path d="M306 42 Q314 30 332 36 Q323 46 316 46 Q310 44 306 52 Q302 44 296 46 Q289 46 280 36 Q298 30 306 42 Z"/>
            <path d="M348 66 Q354 57 368 62 Q361 69 355 69 Q351 67 348 73 Q345 67 341 69 Q335 69 328 62 Q342 57 348 66 Z"/>
            <path d="M128 32 Q133 26 144 29 Q138 35 134 35 Q130 33 128 38 Q126 33 122 35 Q118 35 112 29 Q123 26 128 32 Z"/>
          </g>
          <g transform="translate(40 58)" opacity=".84">
            <ellipse cx="-6" cy="0" rx="6" ry="8" fill="url(#hwPump)"/>
            <ellipse cx="6" cy="0" rx="6" ry="8" fill="url(#hwPump)"/>
            <ellipse cx="0" cy="0" rx="6.5" ry="9" fill="url(#hwPump)"/>
            <path d="M0 -8 Q2 -14 6 -15" fill="none" stroke="#537d3d" stroke-width="2" stroke-linecap="round"/>
          </g>
        </svg>`;
        break;
      default:
        svg='';
    }
    _haDecorCache[id]=svg;
    return svg;
  }
  function syncHolidayAmbient(holidayId,forceReplay=false){
    const id=isHolidayAmbientEnabled()&&HOLIDAY_AMBIENT_COUNTS[holidayId]?holidayId:'';
    document.body.classList.toggle('has-holiday-ambient',!!id);
    let layer=$('holidayAmbientLayer');
    if(!id){
      stopHolidayAmbientLoop();
      haState.id='';
      haState.finished=false;
      if(layer)layer.remove();
      haState.canvas=null;haState.ctx=null;
      window.ExpiryWeather?.renderHomeWeather?.();
      return;
    }
    if(!layer){
      layer=document.createElement('div');
      layer.id='holidayAmbientLayer';
      layer.className='holiday-ambient-layer';
      layer.setAttribute('aria-hidden','true');
      document.body.prepend(layer);
    }
    if(!haState.canvas||!haState.canvas.isConnected){
      layer.innerHTML='<div class="ha-decor-wrap"></div><canvas class="holiday-ambient-canvas"></canvas>';
      haState.canvas=layer.querySelector('canvas');
      haState.ctx=haState.canvas?haState.canvas.getContext('2d',{alpha:true}):null;
      haState.w=0;haState.h=0;
    }
    const decorWrap=layer.querySelector('.ha-decor-wrap');
    if(decorWrap&&decorWrap.dataset.decor!==id){
      decorWrap.dataset.decor=id;
      decorWrap.innerHTML=buildHolidayDecorSvg(id);
    }
    resizeHolidayCanvas();
    const darkNow=isDarkTheme();
    const changed=layer.dataset.holiday!==id||haState.id!==id||haState.dark!==darkNow;
    if(changed){
      layer.dataset.holiday=id;
      haState.id=id;
      haState.dark=darkNow;
      haState.sprites=buildHolidaySprites(id);
      seedHolidayParticles(id);
    }
    if(changed||forceReplay)startHolidayAmbientLoop(true);
    else syncHolidayAmbientPause();
    window.ExpiryWeather?.renderHomeWeather?.();
  }
  function openVisitorSpecimen(visitor, rec, locked = false) {
    if(!B||!visitor)return;
    if(locked){
      open('尚未遇見的訪客',`<div class="botanical-specimen-stage is-locked"><div class="botanical-specimen-portrait is-locked-silhouette">${B.renderVisitorSvg(visitor.id,{silhouette:true})}<span class="botanical-lock-mark" aria-hidden="true">?</span></div></div><div class="botanical-modal-head"><h3>？？？</h3><span class="botanical-stage-tag">${esc(visitor.rarityLabel||'花間訪客')}・未遇見</span></div><div class="botanical-lore-card"><div class="botanical-lore-row"><span class="botanical-lore-label">遇見線索</span><span class="botanical-lore-value">${esc(visitor.unlockHint||'定期照料植物與物品就有機會遇見')}</span></div><p class="botanical-lore-intro">當這名小訪客飛到主頁植物上時，點擊它打聲招呼即可點亮圖鑑並留下相遇紀錄。</p></div><div class="feature-actions">${button('visitorSpecimenBack','返回植物與訪客圖鑑')}</div>`,'visitorSpecimen');
      $('visitorSpecimenBack').onclick=openBotanicalDetail;
      return;
    }
    const metaInfo=[visitor.rarityLabel,rec?.firstSeenAt?`首次來訪：${rec.firstSeenAt}`:'',rec?.count?`累計造訪 ${rec.count} 次`:''].filter(Boolean).join(' · ');
    const giftLine=visitor.bonusGrowth?'<div class="botanical-lore-row"><span class="botanical-lore-label">見面小禮</span><span class="botanical-lore-value">初次打招呼可協助植物額外推進 1 天成長</span></div>':'';
    open('花間訪客圖鑑',`<div class="botanical-specimen-stage visitor-stage"><div class="botanical-specimen-portrait visitor-portrait" id="visitorSpecimenPortrait" role="button" tabindex="0" title="點擊試聽訪客音效與特效" aria-label="點擊試聽${esc(visitor.name)}音效與特效">${B.renderVisitorSvg(visitor.id)}</div></div><div class="botanical-modal-head"><h3>${esc(visitor.name)}</h3><span class="botanical-stage-tag">${esc(visitor.rarityLabel||'訪客')}</span></div>${metaInfo?`<p class="botanical-detail-sub">${esc(metaInfo)}</p>`:''}<div class="botanical-lore-card">${giftLine}<p class="botanical-lore-intro">${esc(visitor.intro||'')}</p><p class="botanical-lore-story">${esc(visitor.greeting||'')}</p></div><div class="feature-actions">${button('visitorSpecimenBack','返回植物與訪客圖鑑')}</div>`,'visitorSpecimen');
    const previewPortrait=$('visitorSpecimenPortrait');
    if(previewPortrait){
      const previewFx=()=>{playVisitorSound(visitor.id);triggerVisitorEffect(visitor.id,previewPortrait,previewPortrait.parentElement);};
      previewPortrait.onclick=previewFx;
      bindRoleButtonKeydown(previewPortrait,previewFx);
    }
    $('visitorSpecimenBack').onclick=openBotanicalDetail;
  }
  function openBotanicalSpecimen(entry, locked = false) {
    if(!B||!entry)return;
    const meta=B.getSpeciesMeta(entry.id||entry.name);
    if(locked){
      const lockedTag=meta.type==='holiday'?'節日限定・未解鎖':'常駐植物・未解鎖';
      open('尚未解鎖的花朵',`<div class="botanical-specimen-stage is-locked"><div class="botanical-specimen-portrait is-locked-silhouette">${B.renderFlowerPortraitSvg(meta.id)}<span class="botanical-lock-mark" aria-hidden="true">?</span></div></div><div class="botanical-modal-head"><h3>？？？</h3><span class="botanical-stage-tag">${esc(lockedTag)}</span></div><div class="botanical-lore-card"><div class="botanical-lore-row"><span class="botanical-lore-label">解鎖方式</span><span class="botanical-lore-value">${esc(meta.unlockHint||'持續澆水盛開即可解鎖')}</span></div><p class="botanical-lore-intro">這株花朵目前處於隱藏狀態。等到它為你完整盛開後，這裡將會點亮彩色花朵插畫，並解鎖完整的植物介紹、花期習性與花語故事。</p></div><div class="feature-actions">${button('botanicalSpecimenBack','返回植物圖鑑')}</div>`,'botanicalSpecimen');
      $('botanicalSpecimenBack').onclick=openBotanicalDetail;
      return;
    }
    const previewView={
      isHoliday:meta.type==='holiday',speciesId:meta.id,holidayId:meta.type==='holiday'?meta.id:null,
      plantName:meta.name,accent:meta.accent,stemDark:meta.stemDark,leafColor:meta.leafColor,leafLight:meta.leafLight,
      bloomColor:meta.bloomColor,petalDeep:meta.petalDeep,petalOuter:meta.petalOuter,petalInner:meta.petalInner,centerColor:meta.centerColor,
      effect:meta.type==='holiday'?(meta.effect||'none'):'none',stage:'full_bloom',days:14,wateredToday:true
    };
    const state=loadBotanicalState();
    const isPreferred=state.preferredFlowerId===meta.id;
    const tag=meta.holidayName?`${meta.holidayName}限定`:'常駐植物';
    const metaInfo=[meta.season,entry.bloomedAt?`最近收錄：${entry.bloomedAt}`:'',entry.count>1?`已盛開 ${entry.count} 次`:''].filter(Boolean).join(' · ');
    open('花朵圖鑑鑑賞',`<div class="botanical-specimen-stage" style="--botanical-accent:${esc(meta.accent)};--botanical-bloom:${esc(meta.bloomColor)};color:${esc(meta.accent)}"><div class="botanical-specimen-portrait">${B.renderFlowerPortraitSvg(meta.id)}</div><div class="botanical-specimen-scene">${B.renderBotanicalSvg(previewView)}</div></div><div class="botanical-modal-head"><h3>${esc(meta.name)}</h3><span class="botanical-stage-tag">${esc(tag)}</span></div>${metaInfo?`<p class="botanical-detail-sub">${esc(metaInfo)}</p>`:''}<div class="botanical-lore-card">${meta.latinName?`<div class="botanical-lore-row"><span class="botanical-lore-label">學名</span><span class="botanical-lore-value" style="font-style:italic">${esc(meta.latinName)}</span></div>`:''}<div class="botanical-lore-row"><span class="botanical-lore-label">花語</span><span class="botanical-lore-value">${esc(meta.language||'')}</span></div><p class="botanical-lore-intro">${esc(meta.intro||'')}</p>${meta.story?`<p class="botanical-lore-story">${esc(meta.story)}</p>`:''}</div><div class="feature-actions">${button('btnTogglePreferredFlower',isPreferred?'取消窗台守護花':'設為窗台守護花')}${button('botanicalSpecimenBack','返回植物圖鑑')}</div>`,'botanicalSpecimen');
    $('btnTogglePreferredFlower').onclick=()=>{
      const cur=loadBotanicalState();
      const res=B.setPreferredFlower(cur,isPreferred?null:meta.id);
      if(res.changed){
        saveBotanicalState(res.state);
        renderBotanical();
        app.toast(isPreferred?'已恢復由今日植物擔任運勢守護花':`已將「${meta.name}」設為窗台守護花與日籤花朵`);
        openBotanicalSpecimen(entry,false);
      }
    };
    $('botanicalSpecimenBack').onclick=openBotanicalDetail;
  }
  function openBotanicalDetail() {
    if(!B)return;
    const state=loadBotanicalState(), today=app.today(), view=B.describeView(state,today);
    const meta=B.getSpeciesMeta(view.speciesId||view.plantName);
    const pct=Math.min(100,Math.round((view.days/view.maxDays)*100));
    const pausedLine=view.pausedRegular
      ? `<p class="botanical-detail-note">暫存中：${esc(view.pausedRegular.name)}（第 ${view.pausedRegular.days}/14 天），節日後將自動接續成長。</p>`
      : '';
    const noticeLine=view.transitionNotice
      ? `<p class="botanical-detail-note">${esc(view.transitionNotice.text)}</p>`
      : '';
    const sunlightBanner=view.careSunlightActive
      ? `<div class="care-sunlight-banner"><strong>今日惜物暖陽加成生效</strong><span>${esc(view.sunlightReason||'完成日常惜物照料')} · 累計 ${view.sunlightCareCount||1} 天暖陽，稀有訪客機率提升</span></div>`
      : `<div class="care-sunlight-banner is-idle"><strong>惜物暖陽加成</strong><span>今日完成任一次「物盡其用 (+1)」或期限內封存，即可為小花點亮額外成長與稀有訪客加成</span></div>`;
    const prefMeta=state.preferredFlowerId&&state.collection.some(c=>c.id===state.preferredFlowerId)?B.getSpeciesMeta(state.preferredFlowerId):null;
    const preferredShelf=prefMeta
      ? `<div class="window-specimen-shelf"><span class="wss-art">${B.renderFlowerPortraitSvg(prefMeta.id)}</span><div class="wss-info"><span class="wss-label">窗台守護花標本</span><strong>${esc(prefMeta.name)}</strong><span>${esc(prefMeta.language||'')}</span></div><button type="button" class="wss-clear-btn" id="btnClearPreferredFlower">改回今日植物</button></div>`
      : '';

    const unlockedMap=new Map();
    for(const c of (state.collection||[])){
      const cm=B.getSpeciesMeta(c.id||c.name);
      const prev=unlockedMap.get(cm.id);
      if(!prev)unlockedMap.set(cm.id,{...c,id:cm.id,count:1});
      else {prev.count++;if(c.bloomedAt&&(!prev.bloomedAt||c.bloomedAt>prev.bloomedAt))prev.bloomedAt=c.bloomedAt;}
    }

    const catalog=B.getAllCatalogEntries();
    const regularCatalog=catalog.filter(x=>x.type==='regular');
    const holidayCatalog=catalog.filter(x=>x.type==='holiday');
    const regularUnlocked=regularCatalog.filter(x=>unlockedMap.has(x.id)).length;
    const holidayUnlocked=holidayCatalog.filter(x=>unlockedMap.has(x.id)).length;
    const totalUnlocked=regularUnlocked+holidayUnlocked;

    const renderCard=entry=>{
      const rec=unlockedMap.get(entry.id);
      if(rec){
        return `<button type="button" class="botanical-card ${entry.type==='holiday'?'is-holiday':''}" data-catalog-id="${esc(entry.id)}" data-locked="false" aria-label="查看${esc(entry.name)}花朵圖鑑與花語"><span class="botanical-card-art">${B.renderFlowerPortraitSvg(entry.id)}</span><span class="botanical-card-info"><span class="botanical-card-title">${esc(entry.name)}</span><span class="botanical-card-meta">${esc(entry.holidayName||'常駐')}${rec.bloomedAt?`・${esc(rec.bloomedAt.slice(5))}`:''}</span><span class="botanical-card-lang">${esc(entry.language||'')}</span></span></button>`;
      }
      return `<button type="button" class="botanical-card is-locked ${entry.type==='holiday'?'is-holiday':''}" data-catalog-id="${esc(entry.id)}" data-locked="true" aria-label="尚未解鎖的${entry.type==='holiday'?'節日':'常駐'}花朵"><span class="botanical-card-art is-locked-silhouette">${B.renderFlowerPortraitSvg(entry.id)}<span class="botanical-lock-mark" aria-hidden="true">?</span></span><span class="botanical-card-info"><span class="botanical-card-title">？？？</span><span class="botanical-card-meta">${entry.type==='holiday'?'節日限定':'常駐花朵'}・尚未解鎖</span><span class="botanical-card-lang">盛開收錄後解鎖介紹與花語</span></span></button>`;
    };

    const allVisitors=typeof B.getAllVisitors==='function'?B.getAllVisitors():[];
    const visitorMap=new Map((state.visitors||[]).map(v=>[v.id,v]));
    const visitorUnlocked=allVisitors.filter(v=>visitorMap.has(v.id)).length;
    const renderVisitorCard=v=>{
      const rec=visitorMap.get(v.id);
      if(rec){
        return `<button type="button" class="botanical-card ${v.rarity==='rare'?'is-holiday':''}" data-visitor-card="${esc(v.id)}" data-locked="false" aria-label="查看${esc(v.name)}訪客介紹"><span class="botanical-card-art visitor-card-art">${B.renderVisitorSvg(v.id)}</span><span class="botanical-card-info"><span class="botanical-card-title">${esc(v.name)}</span><span class="botanical-card-meta">${esc(v.rarityLabel)}・來訪 ${rec.count} 次</span><span class="botanical-card-lang">${v.bonusGrowth?'授粉加速小幫手':'花間日常陪伴'}</span></span></button>`;
      }
      return `<button type="button" class="botanical-card is-locked ${v.rarity==='rare'?'is-holiday':''}" data-visitor-card="${esc(v.id)}" data-locked="true" aria-label="尚未遇見的花間訪客"><span class="botanical-card-art visitor-card-art is-locked-silhouette">${B.renderVisitorSvg(v.id,{silhouette:true})}<span class="botanical-lock-mark" aria-hidden="true">?</span></span><span class="botanical-card-info"><span class="botanical-card-title">？？？</span><span class="botanical-card-meta">${esc(v.rarityLabel)}・尚未遇見</span><span class="botanical-card-lang">在植物上遇見並點擊即可收錄</span></span></button>`;
    };

    const stageDesc=view.isHoliday
      ? (view.phase==='bloom'?`${view.holidayName}盛開中（完整盛開）`:view.phase==='afterglow'?'節後餘韻綻放（明日恢復常駐植物）':`距離${view.holidayName}還有 ${view.daysUntil} 天`)
      : (view.days>=14?'已達完整盛開，下次澆水將換種新植物':view.days>=7?'已進入開花期，每次澆水都會再多開一朵花，第 14 天完整盛開':'第 7 天初綻開花，第 14 天完整盛開並更換新植物');
    open('今日植物與圖鑑',`<div class="botanical-modal-stage" style="--botanical-accent:${esc(view.accent)};--botanical-bloom:${esc(view.bloomColor)};color:${esc(view.accent)}">${B.renderBotanicalSvg(view)}</div><div class="botanical-modal-head"><h3>${esc(view.plantName)}</h3><span class="botanical-stage-tag">${esc(view.stageLabel)}</span></div><p class="botanical-detail-sub">${esc(meta.season?`${meta.season} · ${stageDesc}`:stageDesc)}</p><div class="botanical-progress-track"><div class="botanical-progress-fill" style="width:${pct}%;background:${esc(view.bloomColor)}"></div></div><div class="botanical-stats-row"><span>本輪進度：第 ${view.days}/${view.maxDays} 天</span><span>保留澆水：${view.bonusWaterCharges||0} 次｜累計照料：${state.totalWatered} 天</span></div>${sunlightBanner}${preferredShelf}<div class="botanical-lore-card">${meta.latinName?`<div class="botanical-lore-row"><span class="botanical-lore-label">學名</span><span class="botanical-lore-value" style="font-style:italic">${esc(meta.latinName)}</span></div>`:''}<div class="botanical-lore-row"><span class="botanical-lore-label">花語</span><span class="botanical-lore-value">${esc(meta.language||'')}</span></div><p class="botanical-lore-intro">${esc(meta.intro||'')}</p>${meta.story?`<p class="botanical-lore-story">${esc(meta.story)}</p>`:''}</div>${pausedLine}${noticeLine}<div class="botanical-gallery-section"><div class="botanical-gallery-header"><h4>全植物圖鑑</h4><span class="botanical-gallery-progress">已解鎖 ${totalUnlocked} / ${catalog.length}</span></div><h5 class="botanical-gallery-subhead">常駐花朵（${regularUnlocked} / ${regularCatalog.length}）</h5><div class="botanical-gallery-grid">${regularCatalog.map(renderCard).join('')}</div><h5 class="botanical-gallery-subhead">節日限定花朵（${holidayUnlocked} / ${holidayCatalog.length}）</h5><div class="botanical-gallery-grid">${holidayCatalog.map(renderCard).join('')}</div>${allVisitors.length?`<div class="botanical-gallery-header" style="margin-top:16px;"><h4>花間訪客圖鑑</h4><span class="botanical-gallery-progress">已遇見 ${visitorUnlocked} / ${allVisitors.length}</span></div><div class="botanical-gallery-grid">${allVisitors.map(renderVisitorCard).join('')}</div>`:''}</div>`,'botanicalDetail');
    if($('btnClearPreferredFlower'))$('btnClearPreferredFlower').onclick=()=>{
      const cur=loadBotanicalState();
      const res=B.setPreferredFlower(cur,null);
      saveBotanicalState(res.state);
      renderBotanical();
      app.toast('已恢復由今日植物擔任運勢守護花');
      openBotanicalDetail();
    };
    dialog.querySelectorAll('[data-catalog-id]').forEach(btn=>{
      btn.onclick=()=>{
        const id=btn.dataset.catalogId, locked=btn.dataset.locked==='true';
        const entry=unlockedMap.get(id)||catalog.find(x=>x.id===id);
        if(entry)openBotanicalSpecimen(entry,locked);
      };
    });
    dialog.querySelectorAll('[data-visitor-card]').forEach(btn=>{
      btn.onclick=()=>{
        const id=btn.dataset.visitorCard, locked=btn.dataset.locked==='true';
        const v=allVisitors.find(x=>x.id===id);
        if(v)openVisitorSpecimen(v,visitorMap.get(id),locked);
      };
    });
  }
  const SOUND_EFFECTS_KEY='lifespan_sound_effects_v110';
  let audioCtx=null, fortuneAudioBus=null;
  function isSoundEnabled() {
    try { return localStorage.getItem(SOUND_EFFECTS_KEY)!=='0'; } catch { return true; }
  }
  function setSoundEnabled(enabled) {
    try { localStorage.setItem(SOUND_EFFECTS_KEY,enabled?'1':'0'); } catch {}
    renderSoundSettings();
  }
  function renderSoundSettings() {
    const on=isSoundEnabled();
    const sw=$('toggleSoundEffects'), desc=$('settingsSoundEffectsDesc');
    if(sw)sw.checked=on;
    if(desc)desc.textContent=on?'開啟澆水、抽籤與訪客互動音效':'已靜音所有互動音效';
  }
  if($('toggleSoundEffects'))$('toggleSoundEffects').onchange=e=>{
    const on=!!e.target.checked;
    setSoundEnabled(on);
    if(on)playVisitorChimeSound();
    app.toast(on?'已開啟互動音效':'已靜音互動音效');
  };
  renderSoundSettings();
  let holidayReverbNode=null, holidayReverbGain=null, holidayReverbCtx=null;
  let holidayAudioBus=null;
  let cachedNoiseCtx=null, cachedPinkNoise=null, cachedWhiteNoise=null;
  let audioCtxJustResumedAt=0;
  function isAndroidAudioMode() {
    const d=document.documentElement;
    return d.dataset.platform==='android'||d.dataset.androidVendor==='sony'||/Android/i.test(navigator.userAgent||'');
  }
  function getMasterTargetGain() {
    if(document.documentElement.dataset.androidVendor==='sony')return 0.74;
    return isAndroidAudioMode()?0.78:0.90;
  }
  function getAudioScheduleNow(ctx, extra = 0) {
    const mobile=isAndroidAudioMode();
    const recentlyResumed=(performance.now()-audioCtxJustResumedAt)<260;
    const baseLead=mobile?(recentlyResumed?0.095:0.06):(recentlyResumed?0.045:0.02);
    return ctx.currentTime+baseLead+extra;
  }
  function clearAudioRefs(targetCtx=null) {
    if(targetCtx&&audioCtx&&audioCtx!==targetCtx)return;
    audioCtx=null;
    soundMasterNode=null;
    soundMasterGain=null;
    fortuneAudioBus=null;
    holidayAudioBus=null;
    holidayReverbNode=null;
    holidayReverbGain=null;
    holidayReverbCtx=null;
    cachedNoiseCtx=null;
    cachedPinkNoise=null;
    cachedWhiteNoise=null;
  }
  function getAudioCtx() {
    if(!isSoundEnabled()||document.hidden)return null;
    try {
      const Ctx=window.AudioContext||window.webkitAudioContext;
      if(!Ctx)return null;
      if(!audioCtx||audioCtx.state==='closed'){
        try {
          audioCtx=new Ctx({latencyHint:'playback'});
        } catch {
          audioCtx=new Ctx();
        }
        soundMasterNode=null;
        soundMasterGain=null;
        fortuneAudioBus=null;
        holidayAudioBus=null;
        holidayReverbNode=null;
        holidayReverbGain=null;
        holidayReverbCtx=null;
        cachedNoiseCtx=null;
        cachedPinkNoise=null;
        cachedWhiteNoise=null;
      }
      if(audioCtx.state==='suspended'||audioCtx.state==='interrupted'){
        audioCtxJustResumedAt=performance.now();
        audioCtx.resume().catch(()=>{});
      }
      return audioCtx;
    } catch { return null; }
  }
  function holdGainParam(param, now) {
    const current=Math.max(0,Number.isFinite(param.value)?param.value:0);
    if(typeof param.cancelAndHoldAtTime==='function'){
      try{param.cancelAndHoldAtTime(now);}catch{param.cancelScheduledValues(now);param.setValueAtTime(current,now);}
    } else {
      param.cancelScheduledValues(now);
      param.setValueAtTime(current,now);
    }
    return Math.max(0,Number.isFinite(param.value)?param.value:current);
  }
  function resumeAudioIfNeeded() {
    if(audioSuspendTimer){clearTimeout(audioSuspendTimer);audioSuspendTimer=null;}
    if(!audioCtx||document.hidden||!isSoundEnabled())return;
    try {
      if(audioCtx.state==='closed'){
        clearAudioRefs(audioCtx);
      } else {
        if(audioCtx.state==='suspended'||audioCtx.state==='interrupted'){
          audioCtxJustResumedAt=performance.now();
          audioCtx.resume().catch(()=>{});
        }
        if(soundMasterGain&&soundMasterGain.context===audioCtx){
          const target=getMasterTargetGain();
          if(Math.abs(soundMasterGain.gain.value-target)>0.01){
            const now=audioCtx.currentTime;
            const cur=holdGainParam(soundMasterGain.gain,now);
            soundMasterGain.gain.setValueAtTime(cur,now);
            soundMasterGain.gain.linearRampToValueAtTime(target,now+0.06);
          }
        }
      }
    } catch {}
  }
  function finalizeAudioShutdown(ctx, node, gain) {
    if(audioCtx===ctx){
      stopFortuneDrawAudio(true);
      if(typeof stopHolidayAudio==='function')stopHolidayAudio(true);
      clearAudioRefs(ctx);
    }
    if(!ctx)return;
    try {
      if(gain&&gain.context===ctx){
        const now=ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(0,now);
        try{gain.disconnect();}catch{}
      }
      if(node&&node.context===ctx){
        try{node.disconnect();}catch{}
      }
      if(ctx.state!=='closed'){
        ctx.close().catch(()=>{});
      }
    } catch {}
  }
  function pauseAudioForBackground() {
    const ctx=audioCtx;
    if(!ctx){
      if(audioSuspendTimer){clearTimeout(audioSuspendTimer);audioSuspendTimer=null;}
      return;
    }
    if(audioSuspendTimer)return;
    const node=soundMasterNode;
    const gain=soundMasterGain;
    let fadeMs=0;
    try {
      if(ctx.state==='closed'){
        finalizeAudioShutdown(ctx,node,gain);
        return;
      }
      if(gain&&gain.context===ctx){
        const now=ctx.currentTime;
        const cur=holdGainParam(gain.gain,now);
        if(cur<=0.0001){
          gain.gain.setValueAtTime(0,now);
          fadeMs=40;
        } else {
          gain.gain.setValueAtTime(cur,now);
          gain.gain.exponentialRampToValueAtTime(0.0001,now+0.28);
          gain.gain.linearRampToValueAtTime(0,now+0.32);
          fadeMs=380;
        }
      } else {
        fadeMs=40;
      }
    } catch {
      fadeMs=40;
    }
    audioSuspendTimer=setTimeout(()=>{
      audioSuspendTimer=null;
      if(audioCtx===ctx&&!document.hidden&&isSoundEnabled()){
        resumeAudioIfNeeded();
        return;
      }
      finalizeAudioShutdown(ctx,node,gain);
    },fadeMs);
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)pauseAudioForBackground();
    else resumeAudioIfNeeded();
  });
  window.addEventListener('pagehide',pauseAudioForBackground);
  window.addEventListener('pageshow',resumeAudioIfNeeded);
  document.addEventListener('pointerdown',resumeAudioIfNeeded,{passive:true,capture:true});
  function stopFortuneDrawAudio(immediate = false) {
    if(!fortuneAudioBus)return;
    const bus=fortuneAudioBus;
    fortuneAudioBus=null;
    try {
      if(immediate||!audioCtx){
        if(audioCtx){
          const now=audioCtx.currentTime;
          bus.gain.cancelScheduledValues(now);
          bus.gain.setValueAtTime(0,now);
        }
        bus.disconnect();
      } else {
        const now=audioCtx.currentTime;
        const cur=holdGainParam(bus.gain,now);
        if(cur<=0.0001){
          bus.gain.setValueAtTime(0,now);
          setTimeout(()=>{try{bus.disconnect();}catch{}},20);
        } else {
          bus.gain.setValueAtTime(cur,now);
          bus.gain.exponentialRampToValueAtTime(0.0001,now+0.10);
          bus.gain.linearRampToValueAtTime(0,now+0.12);
          setTimeout(()=>{try{bus.disconnect();}catch{}},160);
        }
      }
    } catch {}
  }
  let soundMasterNode=null, soundMasterGain=null, audioSuspendTimer=null;
  function getSoundMaster(ctx) {
    if(!ctx)return null;
    if(soundMasterNode&&soundMasterNode.context===ctx)return soundMasterNode;
    try {
      const mobile=isAndroidAudioMode();
      const input=ctx.createGain();
      input.gain.value=1;
      const hp=ctx.createBiquadFilter();
      hp.type='highpass';
      hp.frequency.value=mobile?115:40;
      hp.Q.value=0.7;
      const lp=ctx.createBiquadFilter();
      lp.type='lowpass';
      lp.frequency.value=mobile?7600:10500;
      lp.Q.value=0.65;
      const comp=ctx.createDynamicsCompressor();
      comp.threshold.value=mobile?-14:-16;
      comp.knee.value=12;
      comp.ratio.value=10;
      comp.attack.value=0.003;
      comp.release.value=0.14;
      const masterGain=ctx.createGain();
      masterGain.gain.value=getMasterTargetGain();
      input.connect(hp);
      hp.connect(lp);
      lp.connect(comp);
      comp.connect(masterGain);
      masterGain.connect(ctx.destination);
      soundMasterNode=input;
      soundMasterGain=masterGain;
      return input;
    } catch { return ctx.destination; }
  }
  function createNoiseBuffer(ctx, duration = 0.35, pink = true) {
    if(duration<=1.4){
      if(cachedNoiseCtx!==ctx){
        cachedNoiseCtx=ctx;
        cachedPinkNoise=null;
        cachedWhiteNoise=null;
      }
      if(pink&&cachedPinkNoise)return cachedPinkNoise;
      if(!pink&&cachedWhiteNoise)return cachedWhiteNoise;
      const poolLen=Math.max(1,Math.floor(ctx.sampleRate*1.5));
      const poolBuf=ctx.createBuffer(1,poolLen,ctx.sampleRate);
      const poolData=poolBuf.getChannelData(0);
      let b0=0,b1=0,b2=0;
      for(let i=0;i<poolLen;i++){
        const w=Math.random()*2-1;
        if(pink){
          b0=0.997*b0+w*0.029;
          b1=0.985*b1+w*0.032;
          b2=0.950*b2+w*0.048;
          poolData[i]=Math.max(-0.9,Math.min(0.9,(b0+b1+b2+w*0.18)*1.4));
        } else {
          poolData[i]=w*0.85;
        }
      }
      if(pink)cachedPinkNoise=poolBuf;
      else cachedWhiteNoise=poolBuf;
      return poolBuf;
    }
    const len=Math.max(1,Math.floor(ctx.sampleRate*duration));
    const buf=ctx.createBuffer(1,len,ctx.sampleRate);
    const data=buf.getChannelData(0);
    let b0=0,b1=0,b2=0;
    for(let i=0;i<len;i++){
      const w=Math.random()*2-1;
      if(pink){
        b0=0.997*b0+w*0.029;
        b1=0.985*b1+w*0.032;
        b2=0.950*b2+w*0.048;
        data[i]=Math.max(-0.9,Math.min(0.9,(b0+b1+b2+w*0.18)*1.4));
      } else {
        data[i]=w*0.85;
      }
    }
    return buf;
  }
  function playBellPartial(ctx, out, freq, startTime, dur = 0.65, vol = 0.055, detuneRatio = 2.0) {
    const osc=ctx.createOscillator(), g=ctx.createGain();
    osc.type='sine';
    osc.frequency.setValueAtTime(freq,startTime);
    g.gain.setValueAtTime(0.0001,startTime);
    g.gain.linearRampToValueAtTime(vol,startTime+0.012);
    g.gain.exponentialRampToValueAtTime(0.0001,startTime+dur);
    g.gain.linearRampToValueAtTime(0,startTime+dur+0.015);
    osc.connect(g);g.connect(out);
    osc.start(startTime);
    osc.stop(startTime+dur+0.025);
    const overtoneFreq=freq*detuneRatio;
    const maxOvertone=isAndroidAudioMode()?5600:9000;
    if(overtoneFreq<=maxOvertone){
      const sub=ctx.createOscillator(), sg=ctx.createGain();
      sub.type=overtoneFreq>3200?'sine':'triangle';
      sub.frequency.setValueAtTime(overtoneFreq,startTime);
      const subScale=overtoneFreq>3800?0.12:0.22;
      const subDur=dur*0.45;
      sg.gain.setValueAtTime(0.0001,startTime);
      sg.gain.linearRampToValueAtTime(vol*subScale,startTime+0.008);
      sg.gain.exponentialRampToValueAtTime(0.0001,startTime+subDur);
      sg.gain.linearRampToValueAtTime(0,startTime+subDur+0.012);
      sub.connect(sg);sg.connect(out);
      sub.start(startTime);
      sub.stop(startTime+subDur+0.022);
    }
  }
  function warmAcousticFreq(freq, maxF = 560) {
    let f = Math.max(110, Number(freq) || 261.63) * 0.75;
    while (f > maxF) f *= 0.5;
    while (f < 130) f *= 2;
    return f;
  }
  function createKSStringBuffer(ctx, freq, dur, opts = {}) {
    const sr = ctx.sampleRate;
    const totalSamples = Math.max(256, Math.floor(sr * Math.min(2.4, Math.max(0.25, dur))));
    const buf = ctx.createBuffer(1, totalSamples, sr);
    const out = buf.getChannelData(0);
    const N = Math.max(16, Math.round(sr / Math.max(90, freq)));
    const ring = new Float32Array(N);
    const pluckPos = opts.pluckPos ?? 0.28;
    const smoothPasses = opts.smoothPasses ?? 8;
    const damping = opts.damping ?? 0.9968;
    const stretch = opts.stretch ?? 0.5;
    for (let i = 0; i < N; i++) ring[i] = Math.random() * 2 - 1;
    for (let p = 0; p < smoothPasses; p++) {
      let prev = ring[N - 1];
      for (let i = 0; i < N; i++) {
        const cur = ring[i];
        ring[i] = 0.5 * cur + 0.5 * prev;
        prev = cur;
      }
    }
    const pluckIdx = Math.max(1, Math.floor(N * pluckPos));
    const shaped = new Float32Array(N);
    let mean = 0;
    for (let i = 0; i < N; i++) {
      shaped[i] = ring[i] - ring[(i + N - pluckIdx) % N] * 0.62;
      mean += shaped[i];
    }
    mean /= N;
    let peak = 0.001;
    for (let i = 0; i < N; i++) {
      shaped[i] -= mean;
      const a = Math.abs(shaped[i]);
      if (a > peak) peak = a;
    }
    for (let i = 0; i < N; i++) ring[i] = shaped[i] / peak;
    let ptr = 0, prevSample = 0;
    const attackSamples = Math.max(1, Math.floor(sr * (opts.attackSec ?? 0.016)));
    const fadeTail = Math.min(1200, Math.floor(totalSamples * 0.2));
    for (let i = 0; i < totalSamples; i++) {
      const cur = ring[ptr];
      const nextPtr = (ptr + 1) % N;
      const next = ring[nextPtr];
      ring[ptr] = damping * (stretch * cur + (1 - stretch) * next);
      ptr = nextPtr;
      let env = 1.0;
      if (i < attackSamples) env = i / attackSamples;
      if (i > totalSamples - fadeTail) env *= (totalSamples - i) / fadeTail;
      prevSample = prevSample * 0.22 + cur * 0.78;
      out[i] = prevSample * env;
    }
    return buf;
  }
  function playKSStringNote(ctx, out, freq, startTime, dur, vol, opts = {}) {
    const mobile = isAndroidAudioMode();
    const safeDur = Math.min(mobile ? 1.35 : 1.9, Math.max(0.45, dur));
    const src = ctx.createBufferSource();
    src.buffer = createKSStringBuffer(ctx, freq, safeDur, opts);
    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = opts.bodyFreq ?? 230;
    body.Q.value = 1.3;
    body.gain.value = opts.bodyGain ?? 4.2;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = opts.lpFreq ?? 1050;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol * 1.45, startTime);
    src.connect(body); body.connect(lp); lp.connect(g); g.connect(out);
    src.start(startTime);
    if (opts.unison && !mobile) {
      const src2 = ctx.createBufferSource();
      src2.buffer = createKSStringBuffer(ctx, freq * 1.0014, safeDur, opts);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(vol * 0.62, startTime + 0.005);
      src2.connect(body);
      src2.start(startTime + 0.005);
    }
  }
  function playPhysicalMarimbaNote(ctx, out, freq, startTime, dur = 0.78, vol = 0.085) {
    const f = warmAcousticFreq(freq, 560);
    const sr = ctx.sampleRate;
    const knockLen = Math.max(32, Math.floor(sr * 0.02));
    const kBuf = ctx.createBuffer(1, knockLen, sr);
    const kd = kBuf.getChannelData(0);
    for (let i = 0; i < knockLen; i++) kd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / knockLen, 3.6);
    const kSrc = ctx.createBufferSource(); kSrc.buffer = kBuf;
    const kBp = ctx.createBiquadFilter();
    kBp.type = 'bandpass'; kBp.frequency.value = Math.min(1050, f * 1.8 + 200); kBp.Q.value = 1.8;
    const kG = ctx.createGain(); kG.gain.value = vol * 0.42;
    kSrc.connect(kBp); kBp.connect(kG); kG.connect(out);
    kSrc.start(startTime);

    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 980;
    const g1 = ctx.createGain(), g2 = ctx.createGain();
    o1.type = 'sine'; o2.type = 'sine';
    o1.frequency.setValueAtTime(f, startTime);
    o2.frequency.setValueAtTime(f * 3.98, startTime);
    g1.gain.setValueAtTime(0.0001, startTime);
    g1.gain.linearRampToValueAtTime(vol * 1.2, startTime + 0.014);
    g1.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);
    g1.gain.linearRampToValueAtTime(0, startTime + dur + 0.015);
    g2.gain.setValueAtTime(0.0001, startTime);
    g2.gain.linearRampToValueAtTime(vol * 0.08, startTime + 0.005);
    g2.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.06);
    g2.gain.linearRampToValueAtTime(0, startTime + 0.072);
    o1.connect(g1); o2.connect(g2); g1.connect(lp); g2.connect(lp); lp.connect(out);
    o1.start(startTime); o2.start(startTime);
    o1.stop(startTime + dur + 0.025); o2.stop(startTime + 0.08);
  }
  function playWaterSound(fullWatering = true) {
    const ctx=getAudioCtx();
    if(!ctx)return;
    try {
      const now=getAudioScheduleNow(ctx), out=getSoundMaster(ctx);
      // 方案 A（溫暖中低音）：林間晨露細霧 × 圓潤水滴 × 暖木琴
      const noiseDur=fullWatering?0.50:0.28;
      const noise=ctx.createBufferSource();
      noise.buffer=createNoiseBuffer(ctx,noiseDur+0.06,true);
      const hp=ctx.createBiquadFilter(); hp.type='highpass'; hp.frequency.value=180;
      const lp=ctx.createBiquadFilter(); lp.type='lowpass';
      lp.frequency.setValueAtTime(580,now);
      lp.frequency.exponentialRampToValueAtTime(980,now+noiseDur*0.72);
      const nGain=ctx.createGain();
      nGain.gain.setValueAtTime(0.0001,now);
      nGain.gain.linearRampToValueAtTime(fullWatering?0.095:0.062,now+noiseDur*0.24);
      nGain.gain.exponentialRampToValueAtTime(0.0001,now+noiseDur);
      nGain.gain.linearRampToValueAtTime(0,now+noiseDur+0.015);
      noise.connect(hp);hp.connect(lp);lp.connect(nGain);nGain.connect(out);
      noise.start(now,0,noiseDur+0.03);

      // 圓潤低沉自然水珠（低通柔化、無尖銳哨音）
      const drops=fullWatering
        ? [{t:0.05,f0:300,f1:470,g:0.072},{t:0.17,f0:355,f1:560,g:0.065},{t:0.29,f0:400,f1:615,g:0.055}]
        : [{t:0.05,f0:340,f1:530,g:0.062},{t:0.15,f0:395,f1:605,g:0.048}];
      for(const d of drops){
        const osc=ctx.createOscillator(), dlp=ctx.createBiquadFilter(), g=ctx.createGain();
        osc.type='sine';
        osc.frequency.setValueAtTime(d.f0,now+d.t);
        osc.frequency.exponentialRampToValueAtTime(d.f1,now+d.t+0.058);
        dlp.type='lowpass'; dlp.frequency.value=920;
        g.gain.setValueAtTime(0.0001,now+d.t);
        g.gain.linearRampToValueAtTime(d.g,now+d.t+0.014);
        g.gain.exponentialRampToValueAtTime(0.0001,now+d.t+0.092);
        g.gain.linearRampToValueAtTime(0,now+d.t+0.105);
        osc.connect(dlp);dlp.connect(g);g.connect(out);
        osc.start(now+d.t);osc.stop(now+d.t+0.115);
      }

      // 完整澆水時的暖玫瑰木馬林巴滋養雙音（中低音域）
      if(fullWatering){
        playPhysicalMarimbaNote(ctx,out,440.0,now+0.32,0.62,0.065);
        playPhysicalMarimbaNote(ctx,out,587.33,now+0.43,0.74,0.062);
      }
    } catch {}
  }
  function playFullBloomSound(grand = true) {
    const ctx=getAudioCtx();
    if(!ctx)return;
    try {
      const now=getAudioScheduleNow(ctx,0.04), out=getSoundMaster(ctx);
      // 方案 A（溫暖中低音）：林間微風 × 玫瑰木馬林巴 Dmaj9 柔和盛開樂句
      const mistDur=grand?0.95:0.45;
      const mist=ctx.createBufferSource();
      mist.buffer=createNoiseBuffer(ctx,mistDur+0.06,true);
      const mlp=ctx.createBiquadFilter(); mlp.type='lowpass';
      mlp.frequency.setValueAtTime(420,now);
      mlp.frequency.exponentialRampToValueAtTime(780,now+mistDur*0.65);
      const mg=ctx.createGain();
      mg.gain.setValueAtTime(0.0001,now);
      mg.gain.linearRampToValueAtTime(grand?0.048:0.032,now+0.22);
      mg.gain.exponentialRampToValueAtTime(0.0001,now+mistDur);
      mist.connect(mlp);mlp.connect(mg);mg.connect(out);
      mist.start(now,0,mistDur+0.03);

      const arp=grand
        ? [293.66,369.99,440.0,554.37,587.33,739.99]
        : [369.99,440.0,587.33,739.99];
      arp.forEach((freq,i)=>{
        const jitter=(Math.random()-0.5)*0.012;
        const t=now+i*(grand?0.125:0.105)+jitter;
        const peak=(grand?0.072:0.055)*(i===arp.length-1?1.15:1);
        playPhysicalMarimbaNote(ctx,out,freq,t,grand?1.15:0.75,peak);
      });
      if(grand){
        [220.0,329.63,440.0].forEach(freq=>{
          const pad=ctx.createOscillator(), plp=ctx.createBiquadFilter(), pg=ctx.createGain();
          pad.type='sine';
          pad.frequency.setValueAtTime(freq,now+0.1);
          plp.type='lowpass'; plp.frequency.value=780;
          pg.gain.setValueAtTime(0.0001,now+0.1);
          pg.gain.linearRampToValueAtTime(0.028,now+0.46);
          pg.gain.exponentialRampToValueAtTime(0.0001,now+2.1);
          pad.connect(plp);plp.connect(pg);pg.connect(out);
          pad.start(now+0.1);pad.stop(now+2.16);
        });
      }
    } catch {}
  }
  const holidayLastTrackMap=new Map();
  function stopHolidayAudio(immediate = false) {
    if(!holidayAudioBus)return;
    const bus=holidayAudioBus;
    holidayAudioBus=null;
    try {
      if(immediate||!audioCtx){
        if(audioCtx){
          const now=audioCtx.currentTime;
          bus.gain.cancelScheduledValues(now);
          bus.gain.setValueAtTime(0,now);
        }
        bus.disconnect();
      } else {
        const now=audioCtx.currentTime;
        const cur=holdGainParam(bus.gain,now);
        if(cur<=0.0001){
          bus.gain.setValueAtTime(0,now);
          setTimeout(()=>{try{bus.disconnect();}catch{}},20);
        } else {
          bus.gain.setValueAtTime(cur,now);
          bus.gain.exponentialRampToValueAtTime(0.0001,now+0.18);
          bus.gain.linearRampToValueAtTime(0,now+0.21);
          setTimeout(()=>{try{bus.disconnect();}catch{}},250);
        }
      }
    } catch {}
  }
  function playSleighShake(ctx, out, startTime, vol = 0.048, dur = 0.12) {
    const mobile=isAndroidAudioMode();
    const noise=ctx.createBufferSource();
    noise.buffer=createNoiseBuffer(ctx,dur,true);
    const bp=ctx.createBiquadFilter();
    bp.type='bandpass';
    bp.frequency.setValueAtTime(mobile?1400:1800,startTime);
    bp.Q.value=1.2;
    const g=ctx.createGain();
    g.gain.setValueAtTime(0.0001,startTime);
    g.gain.linearRampToValueAtTime(vol*0.42,startTime+0.018);
    g.gain.exponentialRampToValueAtTime(0.0001,startTime+dur);
    g.gain.linearRampToValueAtTime(0,startTime+dur+0.012);
    noise.connect(bp);bp.connect(g);g.connect(out);
    noise.start(startTime,0,dur+0.02);
    const freqs=[1046.5,1318.51];
    freqs.forEach((f,idx)=>{
      const o=ctx.createOscillator(), og=ctx.createGain();
      o.type='sine';
      o.frequency.setValueAtTime(f+idx*45,startTime);
      og.gain.setValueAtTime(0.0001,startTime);
      og.gain.linearRampToValueAtTime(vol*0.09,startTime+0.012);
      og.gain.exponentialRampToValueAtTime(0.0001,startTime+dur*1.2);
      og.gain.linearRampToValueAtTime(0,startTime+dur*1.2+0.012);
      o.connect(og);og.connect(out);
      o.start(startTime);o.stop(startTime+dur*1.25+0.02);
    });
  }
  let holidayActivePadMode='warm';
  function getHolidayReverb(ctx, master) {
    if(!ctx)return null;
    if(holidayReverbNode&&holidayReverbGain&&holidayReverbCtx===ctx){
      return { conv:holidayReverbNode, gain:holidayReverbGain };
    }
    try {
      const dest=master||getSoundMaster(ctx);
      if(isAndroidAudioMode()){
        // Android 輕量溫潤延遲殘響（避免 ConvolverNode 即時 FFT 卷積在中階機造成緩衝欠載破音）
        const input=ctx.createGain();
        input.gain.value=1;
        const delay=ctx.createDelay(0.5);
        delay.delayTime.value=0.145;
        const damp=ctx.createBiquadFilter();
        damp.type='lowpass';
        damp.frequency.value=2300;
        const fb=ctx.createGain();
        fb.gain.value=0.25;
        const wet=ctx.createGain();
        wet.gain.value=0.18;
        input.connect(delay);
        delay.connect(damp);
        damp.connect(fb);
        fb.connect(delay);
        damp.connect(wet);
        wet.connect(dest);
        holidayReverbNode=input;
        holidayReverbGain=wet;
        holidayReverbCtx=ctx;
        return { conv:input, gain:wet };
      }
      const conv=ctx.createConvolver();
      const duration=0.95, decay=2.8;
      const len=Math.max(1,Math.floor(ctx.sampleRate*duration));
      const ir=ctx.createBuffer(2,len,ctx.sampleRate);
      for(let ch=0;ch<2;ch++){
        const d=ir.getChannelData(ch);
        let prev=0;
        for(let i=0;i<len;i++){
          const env=Math.pow(1-i/len,decay);
          const n=(Math.random()*2-1)*env;
          prev=prev*0.56+n*0.44;
          d[i]=prev*0.75;
        }
      }
      conv.buffer=ir;
      const gain=ctx.createGain();
      gain.gain.value=0.22;
      conv.connect(gain);
      gain.connect(dest);
      holidayReverbNode=conv;
      holidayReverbGain=gain;
      holidayReverbCtx=ctx;
      return { conv, gain };
    } catch { return null; }
  }
  const HOLIDAY_INSTRUMENTS={
    christmas: {
      id:'celesta', name:'鋼片琴＋小提琴＋星光鈴', reverb:0.28,
      layers:[
        { id:'celesta',  gain:0.86, oct:1 },
        { id:'violin',   gain:0.32, oct:0.5, minDur:0.20, delay:0.012 },
        { id:'musicbox', gain:0.20, oct:1,   delay:0.018 }
      ]
    },
    new_year: {
      id:'chime', name:'鐘樓管鐘＋鋼琴＋星光琴', reverb:0.34,
      layers:[
        { id:'chime',   gain:0.78, oct:1 },
        { id:'piano',   gain:0.46, oct:0.5, delay:0.008 },
        { id:'celesta', gain:0.24, oct:2,   delay:0.022 }
      ]
    },
    spring_festival: {
      id:'guzheng', name:'古箏＋竹笛＋馬林巴', reverb:0.22,
      layers:[
        { id:'guzheng', gain:0.84, oct:1 },
        { id:'flute',   gain:0.34, oct:1,   minDur:0.18, delay:0.010 },
        { id:'marimba', gain:0.26, oct:0.5, delay:0.004 }
      ]
    },
    lantern_festival: {
      id:'flute', name:'清亮竹笛＋豎琴', reverb:0.30,
      layers:[
        { id:'flute', gain:0.82, oct:1 },
        { id:'harp',  gain:0.46, oct:1, delay:0.014 }
      ]
    },
    valentine: {
      id:'violin', name:'小提琴＋鋼琴＋豎琴', reverb:0.32,
      layers:[
        { id:'violin', gain:0.82, oct:1 },
        { id:'piano',  gain:0.42, oct:0.5, delay:0.006 },
        { id:'harp',   gain:0.22, oct:2,   delay:0.020 }
      ]
    },
    qingming: {
      id:'harp', name:'溫柔豎琴＋月夜洞簫', reverb:0.34,
      layers:[
        { id:'harp', gain:0.84, oct:1 },
        { id:'xiao', gain:0.44, oct:1, minDur:0.22, delay:0.018 }
      ]
    },
    mothers_day: {
      id:'piano', name:'柔音鋼琴＋小提琴', reverb:0.26,
      layers:[
        { id:'piano',  gain:0.86, oct:1 },
        { id:'violin', gain:0.36, oct:1, minDur:0.20, delay:0.016 }
      ]
    },
    dragon_boat: {
      id:'marimba', name:'馬林巴＋木吉他＋竹笛', reverb:0.18,
      layers:[
        { id:'marimba', gain:0.84, oct:1 },
        { id:'guitar',  gain:0.44, oct:0.5, delay:0.008 },
        { id:'flute',   gain:0.20, oct:2,   minDur:0.24, delay:0.014 }
      ]
    },
    fathers_day: {
      id:'guitar', name:'暖陽木吉他＋柔音鋼琴', reverb:0.20,
      layers:[
        { id:'guitar', gain:0.86, oct:1 },
        { id:'piano',  gain:0.44, oct:1, delay:0.010 }
      ]
    },
    qixi: {
      id:'musicbox', name:'星光八音盒＋豎琴＋小提琴', reverb:0.32,
      layers:[
        { id:'musicbox', gain:0.82, oct:1 },
        { id:'harp',     gain:0.38, oct:0.5, delay:0.012 },
        { id:'violin',   gain:0.24, oct:1,   minDur:0.26, delay:0.022 }
      ]
    },
    mid_autumn: {
      id:'xiao', name:'月夜洞簫＋古箏', reverb:0.34,
      layers:[
        { id:'xiao',    gain:0.82, oct:1 },
        { id:'guzheng', gain:0.42, oct:1, delay:0.012 }
      ]
    },
    halloween: {
      id:'harpsichord', name:'大鍵琴＋低音馬林巴＋管鐘', reverb:0.26,
      layers:[
        { id:'harpsichord', gain:0.82, oct:1 },
        { id:'marimba',     gain:0.38, oct:0.5, delay:0.005 },
        { id:'chime',       gain:0.18, oct:2,   delay:0.018 }
      ]
    }
  };
  function playWarmPad(ctx, out, freqs, startTime, dur = 1.4, vol = 0.025, mode) {
    const m=mode||holidayActivePadMode||'warm';
    freqs.forEach(f=>{
      const o=ctx.createOscillator(), lp=ctx.createBiquadFilter(), g=ctx.createGain();
      const tone=Math.max(110,f*0.75);
      o.type=m==='organ'?'triangle':'sine';
      o.frequency.setValueAtTime(tone,startTime);
      lp.type='lowpass';
      lp.frequency.value=m==='strings'?620:760;
      g.gain.setValueAtTime(0.0001,startTime);
      g.gain.linearRampToValueAtTime(vol*0.85,startTime+0.32);
      g.gain.exponentialRampToValueAtTime(0.0001,startTime+dur);
      o.connect(lp);lp.connect(g);g.connect(out);
      o.start(startTime);o.stop(startTime+dur+0.06);
    });
  }
  function playHolidayInstrumentNote(ctx, out, inst, freq, startTime, dur = 0.58, vol = 0.056, opts = {}) {
    const mobile = isAndroidAudioMode();
    // 全體節日專屬樂器套用「溫暖中低音 × 物理建模原聲」
    if(inst==='violin'){
      // 情人節：天鵝絨中提琴（柔和揉弦，無鋸齒波）
      const f=warmAcousticFreq(freq,480);
      const attack=Math.min(0.11,Math.max(0.065,dur*0.20));
      const release=Math.min(0.28,Math.max(0.14,dur*0.30));
      const o1=ctx.createOscillator(), o2=ctx.createOscillator();
      const lp=ctx.createBiquadFilter(), env=ctx.createGain();
      o1.type='triangle'; o2.type='sine';
      o1.frequency.setValueAtTime(f,startTime);
      o2.frequency.setValueAtTime(f,startTime); o2.detune.setValueAtTime(4.2,startTime);
      lp.type='lowpass'; lp.Q.value=0.7;
      lp.frequency.setValueAtTime(880,startTime);
      env.gain.setValueAtTime(0.0001,startTime);
      env.gain.linearRampToValueAtTime(vol*1.12,startTime+attack);
      env.gain.exponentialRampToValueAtTime(vol*0.82,startTime+dur);
      env.gain.exponentialRampToValueAtTime(0.0001,startTime+dur+release);
      env.gain.linearRampToValueAtTime(0,startTime+dur+release+0.015);
      o1.connect(lp); o2.connect(lp); lp.connect(env); env.connect(out);
      const stopAt=startTime+dur+release+0.025;
      o1.start(startTime); o2.start(startTime);
      o1.stop(stopAt); o2.stop(stopAt);
      return;
    }
    if(inst==='celesta'){
      // 聖誕節：柔錘暖鋼片琴（羊毛軟錘低通暖音）
      const f=warmAcousticFreq(freq,580);
      const o1=ctx.createOscillator(), o2=ctx.createOscillator();
      const lp=ctx.createBiquadFilter(), g1=ctx.createGain(), g2=ctx.createGain();
      o1.type='sine'; o2.type='sine';
      o1.frequency.setValueAtTime(f,startTime);
      o2.frequency.setValueAtTime(f*2.002,startTime);
      const d=Math.max(0.65,dur*1.35);
      lp.type='lowpass'; lp.frequency.value=1080;
      g1.gain.setValueAtTime(0.0001,startTime); g1.gain.linearRampToValueAtTime(vol*1.12,startTime+0.022); g1.gain.exponentialRampToValueAtTime(0.0001,startTime+d); g1.gain.linearRampToValueAtTime(0,startTime+d+0.015);
      g2.gain.setValueAtTime(0.0001,startTime); g2.gain.linearRampToValueAtTime(vol*0.14,startTime+0.014); g2.gain.exponentialRampToValueAtTime(0.0001,startTime+d*0.48); g2.gain.linearRampToValueAtTime(0,startTime+d*0.48+0.015);
      o1.connect(g1); o2.connect(g2); g1.connect(lp); g2.connect(lp); lp.connect(out);
      o1.start(startTime); o2.start(startTime);
      o1.stop(startTime+d+0.03); o2.stop(startTime+d*0.52+0.03);
      return;
    }
    if(inst==='chime'){
      // 元旦新年：溫厚遠距銅鐘管鐘
      const f=warmAcousticFreq(freq,480);
      const baseD=Math.max(0.85,dur*1.45);
      const o1=ctx.createOscillator(), o2=ctx.createOscillator();
      const lp=ctx.createBiquadFilter(), g1=ctx.createGain(), g2=ctx.createGain();
      o1.type='sine'; o2.type='sine';
      o1.frequency.setValueAtTime(f,startTime);
      o2.frequency.setValueAtTime(f*2.41,startTime);
      lp.type='lowpass'; lp.frequency.value=950;
      g1.gain.setValueAtTime(0.0001,startTime); g1.gain.linearRampToValueAtTime(vol*1.15,startTime+0.026); g1.gain.exponentialRampToValueAtTime(0.0001,startTime+baseD);
      g2.gain.setValueAtTime(0.0001,startTime); g2.gain.linearRampToValueAtTime(vol*0.12,startTime+0.018); g2.gain.exponentialRampToValueAtTime(0.0001,startTime+baseD*0.46);
      o1.connect(g1); o2.connect(g2); g1.connect(lp); g2.connect(lp); lp.connect(out);
      o1.start(startTime); o2.start(startTime);
      o1.stop(startTime+baseD+0.03); o2.stop(startTime+baseD*0.5+0.03);
      return;
    }
    if(inst==='guzheng'){
      // 農曆春節：物理建模絲弦古箏（溫暖中低音）
      const f=warmAcousticFreq(freq,540);
      playKSStringNote(ctx,out,f,startTime,Math.max(0.85,dur*1.45),vol*1.15,{
        pluckPos:0.16, smoothPasses:7, damping:0.9972, attackSec:0.015, bodyFreq:300, bodyGain:4.2, lpFreq:1350
      });
      return;
    }
    if(inst==='flute'||inst==='xiao'){
      // 元宵節竹笛 / 中秋節洞簫：柔和氣息木管
      const isXiao=inst==='xiao';
      const tone=warmAcousticFreq(freq,isXiao?440:560);
      const attack=isXiao?0.095:0.068;
      const release=isXiao?0.26:0.18;
      const o1=ctx.createOscillator(), lp=ctx.createBiquadFilter(), env=ctx.createGain();
      o1.type='sine';
      o1.frequency.setValueAtTime(tone*0.992,startTime);
      o1.frequency.exponentialRampToValueAtTime(tone,startTime+0.06);
      lp.type='lowpass'; lp.frequency.value=isXiao?820:1080;
      env.gain.setValueAtTime(0.0001,startTime);
      env.gain.linearRampToValueAtTime(vol*(isXiao?1.45:1.2),startTime+attack);
      env.gain.exponentialRampToValueAtTime(vol*(isXiao?1.05:0.9),startTime+dur);
      env.gain.exponentialRampToValueAtTime(0.0001,startTime+dur+release);
      o1.connect(lp); lp.connect(env); env.connect(out);
      const breathDur=Math.min(0.18,dur*0.48+0.05);
      const n=ctx.createBufferSource(); n.buffer=createNoiseBuffer(ctx,breathDur,true);
      const nbp=ctx.createBiquadFilter(); nbp.type='bandpass';
      nbp.frequency.value=Math.min(1100,tone*1.7); nbp.Q.value=2.6;
      const ng=ctx.createGain();
      ng.gain.setValueAtTime(0.0001,startTime);
      ng.gain.linearRampToValueAtTime(vol*(isXiao?0.16:0.12),startTime+0.04);
      ng.gain.exponentialRampToValueAtTime(0.0001,startTime+breathDur);
      n.connect(nbp); nbp.connect(ng); ng.connect(out);
      const stopAt=startTime+dur+release+0.04;
      o1.start(startTime); n.start(startTime);
      o1.stop(stopAt); n.stop(startTime+breathDur+0.02);
      return;
    }
    if(inst==='harp'){
      // 清明節：物理建模林間木豎琴
      const f=warmAcousticFreq(freq,540);
      playKSStringNote(ctx,out,f,startTime,Math.max(1.0,dur*1.6),vol*1.12,{
        pluckPos:0.36, smoothPasses:10, damping:0.9978, attackSec:0.018, bodyFreq:260, bodyGain:3.8, lpFreq:1120
      });
      return;
    }
    if(inst==='piano'){
      // 母親節：物理建模雙弦毛氈柔音鋼琴
      const f=warmAcousticFreq(freq,500);
      playKSStringNote(ctx,out,f,startTime,Math.max(0.95,dur*1.55),vol*1.15,{
        pluckPos:0.42, smoothPasses:13, damping:0.9978, attackSec:0.024, bodyFreq:240, bodyGain:4.0, lpFreq:860, unison:!mobile
      });
      return;
    }
    if(inst==='marimba'){
      // 端午節：物理木槌玫瑰木馬林巴
      playPhysicalMarimbaNote(ctx,out,freq,startTime,Math.max(0.42,Math.min(0.88,dur*1.1)),vol*1.25);
      return;
    }
    if(inst==='guitar'){
      // 父親節：物理建模暖陽尼龍木吉他
      const f=warmAcousticFreq(freq,460);
      playKSStringNote(ctx,out,f,startTime,Math.max(0.9,dur*1.45),vol*1.2,{
        pluckPos:0.28, smoothPasses:9, damping:0.9968, attackSec:0.016, bodyFreq:210, bodyGain:5.0, lpFreq:1020
      });
      return;
    }
    if(inst==='harpsichord'){
      // 萬聖節：物理建模古典原木魯特琴（取代刺耳鋸齒大鍵琴）
      const f=warmAcousticFreq(freq,480);
      playKSStringNote(ctx,out,f,startTime,Math.max(0.7,dur*1.25),vol*1.1,{
        pluckPos:0.20, smoothPasses:7, damping:0.9962, attackSec:0.014, bodyFreq:260, bodyGain:4.2, lpFreq:1150
      });
      return;
    }
    // 七夕預設：木質拇指琴（取代高頻金屬八音盒）
    const f=warmAcousticFreq(freq,560);
    const o1=ctx.createOscillator(), o2=ctx.createOscillator();
    const lp=ctx.createBiquadFilter(), g1=ctx.createGain(), g2=ctx.createGain();
    const d=Math.max(0.75,dur*1.3);
    o1.type='sine'; o2.type='sine';
    o1.frequency.setValueAtTime(f,startTime);
    o2.frequency.setValueAtTime(f*2.95,startTime);
    lp.type='lowpass'; lp.frequency.value=1020;
    g1.gain.setValueAtTime(0.0001,startTime); g1.gain.linearRampToValueAtTime(vol*1.12,startTime+0.018); g1.gain.exponentialRampToValueAtTime(0.0001,startTime+d);
    g2.gain.setValueAtTime(0.0001,startTime); g2.gain.linearRampToValueAtTime(vol*0.08,startTime+0.010); g2.gain.exponentialRampToValueAtTime(0.0001,startTime+0.12);
    o1.connect(g1); o2.connect(g2); g1.connect(lp); g2.connect(lp); lp.connect(out);
    o1.start(startTime); o2.start(startTime);
    o1.stop(startTime+d+0.03); o2.stop(startTime+0.15);
  }
  function playLowPercussion(ctx, out, startTime, f0 = 135, f1 = 58, dur = 0.22, vol = 0.095) {
    const o=ctx.createOscillator(), g=ctx.createGain();
    o.type='triangle';
    o.frequency.setValueAtTime(f0,startTime);
    o.frequency.exponentialRampToValueAtTime(f1,startTime+dur*0.7);
    g.gain.setValueAtTime(0.0001,startTime);
    g.gain.linearRampToValueAtTime(vol,startTime+0.008);
    g.gain.exponentialRampToValueAtTime(0.0001,startTime+dur);
    o.connect(g);g.connect(out);
    o.start(startTime);o.stop(startTime+dur+0.03);
  }
  function pickHolidayTrackIndex(key, count) {
    if(count<=1)return 0;
    const prev=holidayLastTrackMap.get(key);
    let idx=Math.floor(Math.random()*count);
    if(typeof prev==='number'&&idx===prev)idx=(idx+1+Math.floor(Math.random()*(count-1)))%count;
    holidayLastTrackMap.set(key,idx);
    return idx;
  }
  function playHolidaySound(view, fullIntensity = true) {
    const ctx=getAudioCtx();
    if(!ctx||!view?.isHoliday)return;
    try {
      stopHolidayAudio();
      const master=getSoundMaster(ctx);
      const bus=ctx.createGain();
      bus.gain.setValueAtTime(1.0,ctx.currentTime);
      bus.connect(master);
      holidayAudioBus=bus;

      const hid=view.holidayId||view.speciesId||'';
      const eff=view.effect||'none';
      const key=HOLIDAY_INSTRUMENTS[hid]?hid
        :eff==='snow'?'christmas'
        :eff==='moonlight'?'mid_autumn'
        :eff==='starlight'?'new_year'
        :eff==='petals'?'valentine'
        :eff==='lanterns'?'spring_festival'
        :eff==='mist'?'dragon_boat'
        :eff==='sunbeams'?'fathers_day'
        :'christmas';
      const instCfg=HOLIDAY_INSTRUMENTS[key]||{id:'celesta',reverb:0.24};
      const rev=getHolidayReverb(ctx,master);
      const mobileAudio=isAndroidAudioMode();
      if(rev&&instCfg.reverb>0){
        const revLevel=mobileAudio?Math.min(0.20,instCfg.reverb*0.7):instCfg.reverb;
        rev.gain.gain.setTargetAtTime(revLevel,ctx.currentTime,0.02);
        bus.connect(rev.conv);
      }

      const now=getAudioScheduleNow(ctx,0.02), out=bus;
      const isPeak=fullIntensity&&view.phase!=='prep';
      const volScale=(isPeak?1:0.78)*(mobileAudio?0.86:1);
      holidayActivePadMode=instCfg.id==='violin'?'strings':(instCfg.id==='chime'||instCfg.id==='harpsichord')?'organ':'warm';
      const playSeq=(notes,opts={})=>{
        const defDur=opts.dur||0.62, defVol=(opts.vol||0.056)*volScale, ratio=opts.ratio||2.0;
        const allLayers=instCfg.layers||[{id:instCfg.id,gain:1,oct:1}];
        const layers=mobileAudio?allLayers.slice(0,2):allLayers;
        notes.forEach((n,i)=>{
          const baseF=Array.isArray(n)?n[0]:n.f;
          const t=(Array.isArray(n)?n[1]:n.t)*1.06;
          const d=Array.isArray(n)?(n[2]||defDur):(n.d||defDur);
          const v=Array.isArray(n)?(n[3]?n[3]*volScale:defVol*(i===notes.length-1?1.15:1)):(n.v?n.v*volScale:defVol*(i===notes.length-1?1.15:1));
          const jitter=(Math.random()-0.5)*0.012;
          layers.forEach(layer=>{
            if(layer.minDur&&d<layer.minDur)return;
            const lf=baseF*Math.min(1,layer.oct||1);
            const lt=Math.max(now,now+t+(layer.delay||0)+jitter);
            const lv=v*(layer.gain||1);
            playHolidayInstrumentNote(ctx,out,layer.id,lf,lt,d,lv,{ratio});
          });
        });
      };

      const library={
        christmas:[
          // 1. Jingle Bells 叮叮噹（鋼片琴＋雪橇搖鈴）
          ()=>{
            playSeq([[659.25,0,.28],[659.25,.19,.28],[659.25,.38,.48],[659.25,.72,.28],[659.25,.91,.28],[659.25,1.10,.48],[659.25,1.44,.28],[783.99,1.62,.28],[523.25,1.80,.34],[587.33,2.02,.28],[659.25,2.18,1.05]],{oct:2,ratio:3.0,vol:0.056});
            playSeq([[659.25,0,.3],[659.25,.38,.45],[659.25,.72,.3],[659.25,1.10,.45],[523.25,1.80,.4],[659.25,2.18,1.0]],{vol:0.032,ratio:2.0});
            [0,.38,.72,1.10,1.44,1.80,2.18].forEach((t,i)=>playSleighShake(ctx,out,now+t,(i===6?0.06:0.04)*volScale,i===6?0.16:0.10));
            playWarmPad(ctx,out,[261.63,329.63,392.0],now,2.6,0.024*volScale);
          },
          // 2. We Wish You a Merry Christmas（暖心八音盒）
          ()=>{
            playSeq([[523.25,0,.34],[698.46,.24,.3],[698.46,.48,.2],[783.99,.62,.2],[698.46,.76,.2],[659.25,.90,.2],[587.33,1.04,.34],[587.33,1.28,.34],[783.99,1.52,.34],[783.99,1.76,.2],[880,1.90,.2],[783.99,2.04,.2],[698.46,2.18,.2],[659.25,2.32,.34],[523.25,2.56,1.05]],{oct:2,ratio:2.002,vol:0.054});
            playWarmPad(ctx,out,[174.61,261.63,349.23],now+0.08,1.5,0.023*volScale);
            playWarmPad(ctx,out,[196.0,293.66,392.0],now+1.4,1.65,0.023*volScale);
            playSleighShake(ctx,out,now,0.03*volScale,0.10);
            playSleighShake(ctx,out,now+2.56,0.046*volScale,0.16);
          },
          // 3. Silent Night 平安夜（空靈鐘琴慢板）
          ()=>{
            playSeq([[783.99,0,.7],[880,.42,.35],[783.99,.66,.55],[659.25,1.02,1.05],[783.99,1.62,.7],[880,2.04,.35],[783.99,2.28,.55],[659.25,2.64,1.15]],{ratio:2.004,vol:0.058,doubleOct:true});
            playWarmPad(ctx,out,[261.63,329.63,392.0],now,3.2,0.024*volScale);
          },
          // 4. O Christmas Tree 聖誕樹（溫潤三拍鐘聲）
          ()=>{
            playSeq([[392.0,0,.35],[523.25,.24,.26],[523.25,.42,.26],[523.25,.60,.45],[587.33,.92,.28],[659.25,1.12,.26],[659.25,1.30,.26],[659.25,1.48,.55],[659.25,1.82,.26],[587.33,2.0,.26],[659.25,2.18,.28],[698.46,2.38,.45],[493.88,2.66,.35],[587.33,2.86,.35],[523.25,3.06,.95]],{oct:2,ratio:2.5,vol:0.052});
            playWarmPad(ctx,out,[261.63,329.63,392.0],now+0.2,3.1,0.022*volScale);
          },
          // 5. 冬夜雪鈴短音（雪鈴＋教堂鐘聲）
          ()=>{
            playSleighShake(ctx,out,now,0.058*volScale,0.14);
            playSleighShake(ctx,out,now+0.22,0.046*volScale,0.12);
            playSeq([[1318.51,.04,.48],[1318.51,.22,.48],[1318.51,.40,.68],[1567.98,.62,.58],[1046.5,.78,1.0],[2093.0,.86,1.0]],{ratio:3.0,vol:0.058});
            playWarmPad(ctx,out,[261.63,392.0,523.25],now+0.4,1.2,0.026*volScale);
            playSleighShake(ctx,out,now+0.78,0.05*volScale,0.16);
          }
        ],
        new_year:[
          // 1. Auld Lang Syne 友誼萬歲開頭
          ()=>{
            playSeq([[392.0,0,.38],[523.25,.28,.5],[523.25,.66,.26],[523.25,.86,.45],[659.25,1.22,.45],[587.33,1.56,.42],[523.25,1.88,.3],[587.33,2.08,.45],[659.25,2.40,.5],[523.25,2.78,.95]],{oct:2,ratio:2.0,vol:0.055});
            playWarmPad(ctx,out,[261.63,329.63,392.0],now+0.2,2.9,0.024*volScale);
          },
          // 2. 明亮鐘樓迎新連音（西敏寺鐘聲風）
          ()=>{
            playSeq([[659.25,0,.62],[523.25,.38,.62],[587.33,.76,.62],[392.0,1.14,1.05],[392.0,1.76,.62],[587.33,2.14,.62],[659.25,2.52,.62],[523.25,2.90,1.1]],{ratio:2.41,vol:0.058});
            playBellPartial(ctx,out,261.63,now+2.9,1.35,0.045*volScale,2.0);
          },
          // 3. 星光倒數琶音
          ()=>{
            playSeq([[523.25,0,.32],[659.25,.14,.32],[783.99,.28,.36],[987.77,.42,.42],[1046.5,.58,.75],[1318.51,.72,.82],[1567.98,.86,.95],[2093.0,1.02,1.15]],{ratio:3.0,vol:0.056});
            playWarmPad(ctx,out,[261.63,392.0,523.25],now+0.55,1.6,0.026*volScale);
          },
          // 4. 金色晨曦號角音型
          ()=>{
            playSeq([[523.25,0,.28],[523.25,.16,.24],[783.99,.32,.48],[659.25,.66,.28],[783.99,.84,.36],[1046.5,1.08,1.15]],{ratio:2.0,vol:0.058,doubleOct:true});
            playWarmPad(ctx,out,[261.63,329.63,392.0],now,2.0,0.026*volScale);
          },
          // 5. 清亮迎春八音盒
          ()=>{
            playSeq([[1046.5,0,.42],[1174.66,.16,.42],[1318.51,.32,.45],[1567.98,.52,.5],[1318.51,.76,.42],[1567.98,.96,.5],[2093.0,1.22,1.05]],{ratio:2.003,vol:0.054});
          }
        ],
        spring_festival:[
          // 1. 恭喜恭喜經典開頭
          ()=>{
            playSeq([[659.25,0,.32],[659.25,.18,.28],[587.33,.36,.28],[523.25,.54,.38],[659.25,.82,.32],[659.25,1.0,.28],[587.33,1.18,.28],[523.25,1.36,.42],[587.33,1.66,.3],[659.25,1.84,.3],[783.99,2.02,.52],[659.25,2.38,.36],[587.33,2.58,.36],[523.25,2.78,.95]],{ratio:2.0,vol:0.058});
            [0,.82,1.66,2.78].forEach(t=>playLowPercussion(ctx,out,now+t,150,64,0.2,0.075*volScale));
          },
          // 2. 鑼鼓迎春銅鐘五聲
          ()=>{
            playLowPercussion(ctx,out,now,125,52,0.34,0.11*volScale);
            playBellPartial(ctx,out,261.63,now,1.5,0.055*volScale,2.41);
            playSeq([[783.99,.12,.45],[880,.28,.45],[1046.5,.44,.55],[1174.66,.64,.55],[1318.51,.84,.65],[1567.98,1.08,1.1]],{ratio:2.0,vol:0.058});
          },
          // 3. 迎春花輕快五聲音型
          ()=>{
            playSeq([[523.25,0,.26],[659.25,.16,.26],[783.99,.32,.34],[880,.52,.26],[783.99,.68,.26],[659.25,.84,.34],[783.99,1.06,.32],[1046.5,1.26,.45],[880,1.56,.28],[1046.5,1.76,.95]],{ratio:2.0,vol:0.056});
            [0,.52,1.06,1.76].forEach(t=>playLowPercussion(ctx,out,now+t,140,62,0.18,0.068*volScale));
          },
          // 4. 新春祥雲上行琶音
          ()=>{
            playSeq([[523.25,0,.4],[587.33,.10,.4],[659.25,.20,.4],[783.99,.30,.45],[880,.40,.45],[1046.5,.52,.55],[1174.66,.64,.6],[1318.51,.76,.7],[1567.98,.90,1.05]],{ratio:2.002,vol:0.052});
            playBellPartial(ctx,out,392.0,now+0.9,1.2,0.042*volScale,2.41);
          },
          // 5. 喜慶宮調鐘磬和鳴
          ()=>{
            playSeq([[783.99,0,.45],[1046.5,.22,.45],[1318.51,.44,.55],[1174.66,.74,.42],[1046.5,.96,.5],[1567.98,1.22,1.15]],{ratio:2.41,vol:0.056});
            playWarmPad(ctx,out,[261.63,392.0,523.25],now,2.0,0.025*volScale);
          }
        ],
        lantern_festival:[
          // 1. 圓燈五聲流水
          ()=>{
            playSeq([[587.33,0,.42],[659.25,.18,.42],[783.99,.36,.48],[987.77,.58,.52],[1174.66,.82,.65],[987.77,1.10,.48],[1174.66,1.34,.95]],{ratio:2.0,vol:0.055});
            playWarmPad(ctx,out,[293.66,440.0],now,2.0,0.022*volScale);
          },
          // 2. 夜市燈籠跳躍音型
          ()=>{
            playSeq([[783.99,0,.28],[880,.16,.28],[1046.5,.32,.36],[783.99,.56,.28],[1046.5,.72,.28],[1174.66,.88,.4],[1318.51,1.12,.55],[1567.98,1.38,.95]],{ratio:2.002,vol:0.054});
          },
          // 3. 湯圓暖月慢板
          ()=>{
            playSeq([[523.25,0,.6],[659.25,.34,.55],[783.99,.68,.6],[659.25,1.02,.52],[587.33,1.34,.58],[783.99,1.72,1.05]],{ratio:2.0,vol:0.056,doubleOct:true});
            playWarmPad(ctx,out,[261.63,329.63,392.0],now,2.5,0.024*volScale);
          },
          // 4. 花燈高照上行旋律
          ()=>{
            playSeq([[659.25,0,.35],[783.99,.18,.35],[987.77,.36,.42],[1174.66,.58,.48],[1318.51,.82,.6],[1567.98,1.08,1.0]],{ratio:3.0,vol:0.052});
          },
          // 5. 古風宮商角徵羽短曲
          ()=>{
            playSeq([[1046.5,0,.38],[880,.20,.38],[783.99,.40,.42],[659.25,.64,.42],[783.99,.88,.48],[1046.5,1.18,1.05]],{ratio:2.0,vol:0.055});
            playBellPartial(ctx,out,261.63,now+1.18,1.2,0.04*volScale,2.41);
          }
        ],
        valentine:[
          // 1. 柔粉大七和弦圓舞曲
          ()=>{
            playSeq([[698.46,0,.42],[880,.26,.34],[1046.5,.52,.34],[1318.51,.78,.58],[1174.66,1.16,.4],[1046.5,1.42,.4],[1318.51,1.68,.95]],{ratio:2.0,vol:0.052});
            playWarmPad(ctx,out,[174.61,220.0,329.63],now,2.3,0.024*volScale);
          },
          // 2. 心跳雙拍甜美音型
          ()=>{
            playSeq([[880,0,.34],[1046.5,.16,.42],[880,.46,.34],[1174.66,.62,.42],[1046.5,.92,.38],[1318.51,1.10,.95]],{ratio:2.002,vol:0.054});
            playWarmPad(ctx,out,[261.63,329.63,440.0],now,1.9,0.022*volScale);
          },
          // 3. 玫瑰花瓣下行慢板
          ()=>{
            playSeq([[1760,0,.55],[1567.98,.28,.55],[1318.51,.56,.58],[1174.66,.86,.58],[1318.51,1.18,.6],[1567.98,1.52,1.0]],{ratio:2.003,vol:0.05});
            playWarmPad(ctx,out,[261.63,349.23,440.0],now,2.2,0.022*volScale);
          },
          // 4. 星空告白琶音
          ()=>{
            playSeq([[523.25,0,.45],[659.25,.12,.45],[783.99,.24,.45],[987.77,.36,.52],[1318.51,.52,.72],[1567.98,.68,.85],[1975.53,.86,1.1]],{ratio:2.0,vol:0.05});
          },
          // 5. 溫柔豎琴雙聲部
          ()=>{
            playSeq([[698.46,0,.5],[1046.5,.2,.5],[1396.91,.4,.65],[1318.51,.72,.52],[1174.66,.96,.52],[1318.51,1.22,1.0]],{ratio:2.0,vol:0.052});
            playSeq([[349.23,0,.9],[440,.72,.9]],{vol:0.032});
          }
        ],
        qingming:[
          // 1. 落櫻五聲泛音
          ()=>{
            playSeq([[1174.66,0,.58],[1046.5,.32,.52],[880,.64,.58],[783.99,.98,.58],[880,1.32,.95]],{ratio:2.0,vol:0.05});
            playWarmPad(ctx,out,[293.66,440.0],now,2.1,0.02*volScale);
          },
          // 2. 細雨古箏輕撥
          ()=>{
            playSeq([[587.33,0,.45],[783.99,.18,.45],[880,.36,.48],[1174.66,.58,.62],[1046.5,.88,.48],[880,1.12,.52],[783.99,1.38,.95]],{ratio:2.0,vol:0.05});
          },
          // 3. 思念小調八音盒
          ()=>{
            playSeq([[880,0,.55],[1046.5,.32,.48],[987.77,.62,.48],[880,.92,.58],[659.25,1.24,.68],[880,1.62,1.05]],{ratio:2.003,vol:0.05});
            playWarmPad(ctx,out,[220.0,261.63,329.63],now,2.4,0.022*volScale);
          },
          // 4. 初春微風長音和鳴
          ()=>{
            playSeq([[523.25,0,.7],[659.25,.35,.7],[783.99,.7,.75],[1046.5,1.1,1.15]],{ratio:2.0,vol:0.052,doubleOct:true});
            playWarmPad(ctx,out,[261.63,392.0],now,2.2,0.022*volScale);
          },
          // 5. 山谷清笛悠揚音型
          ()=>{
            playSeq([[659.25,0,.5],[783.99,.28,.45],[880,.56,.58],[1174.66,.92,.65],[987.77,1.26,.55],[1174.66,1.56,1.0]],{ratio:2.0,vol:0.052});
          }
        ],
        mothers_day:[
          // 1. 搖籃曲溫柔三拍子
          ()=>{
            playSeq([[659.25,0,.38],[659.25,.24,.32],[783.99,.48,.62],[659.25,.92,.38],[659.25,1.16,.32],[783.99,1.40,.62],[659.25,1.84,.34],[783.99,2.04,.34],[1046.5,2.24,.72],[987.77,2.70,.38],[880,2.94,.95]],{ratio:2.0,vol:0.052});
            playWarmPad(ctx,out,[261.63,329.63,392.0],now,3.2,0.023*volScale);
          },
          // 2. 暖心八音盒慢板
          ()=>{
            playSeq([[523.25,0,.48],[659.25,.26,.44],[783.99,.52,.5],[880,.82,.48],[783.99,1.10,.48],[659.25,1.38,.52],[523.25,1.68,1.05]],{oct:2,ratio:2.002,vol:0.05});
            playWarmPad(ctx,out,[261.63,329.63,392.0],now,2.4,0.022*volScale);
          },
          // 3. 康乃馨陽光琶音
          ()=>{
            playSeq([[698.46,0,.4],[880,.16,.4],[1046.5,.32,.45],[1318.51,.50,.55],[1567.98,.72,.68],[1760,.96,1.05]],{ratio:2.0,vol:0.052});
            playWarmPad(ctx,out,[174.61,261.63,349.23],now,1.9,0.024*volScale);
          },
          // 4. 懷抱低音暖墊和弦
          ()=>{
            playWarmPad(ctx,out,[261.63,329.63,392.0,493.88],now,2.2,0.025*volScale);
            playSeq([[1046.5,.18,.58],[1174.66,.52,.52],[1318.51,.84,.68],[1567.98,1.22,1.1]],{ratio:2.0,vol:0.05});
          },
          // 5. 晨光致謝旋律
          ()=>{
            playSeq([[783.99,0,.4],[880,.22,.36],[1046.5,.44,.52],[987.77,.78,.4],[880,1.0,.4],[1046.5,1.24,1.05]],{ratio:2.0,vol:0.054});
          }
        ],
        dragon_boat:[
          // 1. 龍舟鼓點＋五聲齊鳴
          ()=>{
            [0,.22,.44,.72].forEach((t,i)=>playLowPercussion(ctx,out,now+t,i===3?155:125,58,0.2,0.095*volScale));
            playSeq([[587.33,.12,.3],[783.99,.28,.3],[880,.44,.36],[1046.5,.72,.48],[1174.66,.96,.95]],{ratio:2.0,vol:0.056});
          },
          // 2. 艾草清風笛音型
          ()=>{
            playSeq([[659.25,0,.4],[783.99,.22,.38],[987.77,.44,.48],[1174.66,.74,.52],[987.77,1.06,.44],[783.99,1.32,.95]],{ratio:2.0,vol:0.054});
          },
          // 3. 江畔水波琶音
          ()=>{
            playSeq([[523.25,0,.38],[659.25,.14,.38],[783.99,.28,.42],[987.77,.42,.46],[1174.66,.58,.52],[1318.51,.74,.6],[1567.98,.92,1.0]],{ratio:2.0,vol:0.05});
          },
          // 4. 夏日鐘磬短曲
          ()=>{
            playLowPercussion(ctx,out,now,130,56,0.24,0.08*volScale);
            playSeq([[783.99,.04,.48],[1046.5,.28,.48],[1174.66,.52,.52],[1567.98,.82,1.05]],{ratio:2.41,vol:0.056});
          },
          // 5. 菖蒲翠影悠揚旋律
          ()=>{
            playSeq([[587.33,0,.45],[739.99,.22,.42],[880,.44,.5],[1174.66,.76,.62],[1479.98,1.08,1.05]],{ratio:2.0,vol:0.052});
          }
        ],
        fathers_day:[
          // 1. 向日葵陽光進行曲
          ()=>{
            playSeq([[523.25,0,.3],[659.25,.18,.3],[783.99,.36,.42],[1046.5,.64,.48],[880,.94,.32],[1046.5,1.14,.95]],{ratio:2.0,vol:0.058});
            [0,.36,.64,1.14].forEach(t=>playLowPercussion(ctx,out,now+t,135,60,0.18,0.07*volScale));
          },
          // 2. 低音木琴沉穩音型
          ()=>{
            playSeq([[392.0,0,.42],[493.88,.20,.42],[587.33,.40,.45],[783.99,.66,.55],[987.77,.94,.95]],{ratio:2.0,vol:0.06,doubleOct:true});
          },
          // 3. 暖陽九和弦鐘聲
          ()=>{
            playWarmPad(ctx,out,[196.0,293.66,392.0],now,2.1,0.028*volScale);
            playSeq([[783.99,.06,.5],[987.77,.24,.5],[1174.66,.42,.56],[1479.98,.64,.68],[1567.98,.92,1.05]],{ratio:2.0,vol:0.054});
          },
          // 4. 厚實慢板致敬
          ()=>{
            playSeq([[523.25,0,.55],[659.25,.32,.52],[783.99,.64,.62],[659.25,.98,.48],[783.99,1.26,1.05]],{ratio:2.0,vol:0.056});
            playWarmPad(ctx,out,[261.63,329.63,392.0],now,2.3,0.026*volScale);
          },
          // 5. 盛夏晴空明亮琶音
          ()=>{
            playSeq([[587.33,0,.35],[739.99,.14,.35],[880,.28,.4],[1174.66,.44,.48],[1318.51,.62,.55],[1479.98,.82,1.05]],{ratio:2.0,vol:0.054});
          }
        ],
        qixi:[
          // 1. 銀河星塵琶音
          ()=>{
            playSeq([[523.25,0,.45],[783.99,.12,.45],[987.77,.24,.48],[1174.66,.36,.52],[1318.51,.50,.6],[1975.53,.66,1.15]],{ratio:3.0,vol:0.052});
          },
          // 2. 鵲橋古箏五聲上行
          ()=>{
            playSeq([[587.33,0,.4],[659.25,.14,.4],[880,.28,.45],[987.77,.42,.48],[1174.66,.58,.58],[1318.51,.74,.68],[1760,.94,1.1]],{ratio:2.0,vol:0.052});
          },
          // 3. 夏夜雙星對話音型
          ()=>{
            playSeq([[1318.51,0,.45],[1567.98,.22,.45],[1975.53,.46,.55],[1567.98,.82,.45],[1318.51,1.04,.48],[1975.53,1.32,1.05]],{ratio:3.0,vol:0.05});
            playWarmPad(ctx,out,[261.63,392.0,493.88],now,2.2,0.02*volScale);
          },
          // 4. 紫桔梗微光八音盒
          ()=>{
            playSeq([[987.77,0,.42],[1174.66,.2,.42],[1479.98,.42,.52],[1318.51,.72,.45],[1479.98,.96,.52],[1975.53,1.26,1.05]],{ratio:2.004,vol:0.05});
          },
          // 5. 月下誓約空靈和弦
          ()=>{
            playWarmPad(ctx,out,[293.66,440.0,587.33],now,2.4,0.022*volScale);
            playSeq([[1174.66,.12,.6],[1318.51,.44,.58],[1479.98,.78,.7],[1760,1.14,1.15]],{ratio:2.0,vol:0.052});
          }
        ],
        mid_autumn:[
          // 1. 明月幾時有風格宮調音型
          ()=>{
            playSeq([[587.33,0,.42],[739.99,.24,.38],[880,.48,.48],[1174.66,.80,.55],[987.77,1.14,.42],[880,1.38,.48],[739.99,1.66,.46],[880,1.94,1.05]],{ratio:2.0,vol:0.054});
            playWarmPad(ctx,out,[293.66,440.0],now,2.8,0.022*volScale);
          },
          // 2. 桂花飄香五聲流水
          ()=>{
            playSeq([[587.33,0,.42],[739.99,.16,.42],[880,.32,.46],[987.77,.48,.5],[1174.66,.66,.62],[1479.98,.88,1.05]],{ratio:2.0,vol:0.054});
          },
          // 3. 團圓圓舞五聲音型
          ()=>{
            playSeq([[880,0,.38],[1046.5,.24,.34],[1174.66,.48,.48],[1046.5,.80,.34],[880,1.04,.38],[1318.51,1.30,1.05]],{ratio:2.0,vol:0.054});
            playWarmPad(ctx,out,[261.63,392.0],now,2.2,0.022*volScale);
          },
          // 4. 銀盤映水慢板
          ()=>{
            playSeq([[1479.98,0,.55],[1174.66,.32,.52],[987.77,.64,.55],[880,.96,.58],[1174.66,1.34,1.05]],{ratio:2.002,vol:0.052});
          },
          // 5. 玉兔清脆鐘磬短曲
          ()=>{
            playSeq([[783.99,0,.45],[1174.66,.22,.45],[1318.51,.44,.52],[1567.98,.72,1.05]],{ratio:2.41,vol:0.056});
            playBellPartial(ctx,out,293.66,now+0.72,1.25,0.04*volScale,2.0);
          }
        ],
        halloween:[
          // 1. 怪奇南瓜木琴小調
          ()=>{
            playSeq([[880,0,.3],[1046.5,.16,.28],[1244.51,.32,.34],[1174.66,.54,.3],[1046.5,.70,.28],[830.61,.88,.38],[880,1.16,.78]],{ratio:2.75,vol:0.058});
            [0,.54,1.16].forEach(t=>playLowPercussion(ctx,out,now+t,110,48,0.18,0.075*volScale));
          },
          // 2. 月夜蝙蝠滑音琶音
          ()=>{
            playSeq([[659.25,0,.32],[783.99,.12,.32],[987.77,.24,.34],[1244.51,.36,.38],[1567.98,.50,.48],[1479.98,.68,.42],[1244.51,.84,.82]],{ratio:2.75,vol:0.054});
          },
          // 3. 神秘鐘樓減七和弦
          ()=>{
            playSeq([[440,0,.6],[523.25,.24,.6],[622.25,.48,.6],[739.99,.72,.68],[880,1.04,.95]],{ratio:2.41,vol:0.056});
            playWarmPad(ctx,out,[220.0,311.13],now,2.0,0.025*volScale);
          },
          // 4. 搞怪糖果跳音
          ()=>{
            playSeq([[1046.5,0,.22],[830.61,.16,.22],[1046.5,.32,.22],[830.61,.48,.22],[1174.66,.68,.32],[1244.51,.88,.32],[1046.5,1.10,.72]],{ratio:2.75,vol:0.056});
          },
          // 5. 魔法掃帚低音行進
          ()=>{
            playSeq([[440,0,.36],[466.16,.24,.36],[493.88,.48,.36],[523.25,.72,.42],[622.25,1.0,.48],[523.25,1.26,.36],[440,1.48,.9]],{ratio:2.0,vol:0.058,doubleOct:true});
          }
        ]
      };

      const tracks=library[key];
      const idx=pickHolidayTrackIndex(key,tracks.length);
      tracks[idx]();
    } catch {}
  }
  function playVisitorChimeSound() {
    const ctx=getAudioCtx();
    if(!ctx)return;
    try {
      const now=getAudioScheduleNow(ctx), out=getSoundMaster(ctx);
      // 輕盈林間陶笛雙音（G5 -> B5 -> D6 微滑音）
      [{t:0,f0:783.99,f1:987.77,g:0.058},{t:0.095,f0:987.77,f1:1174.66,g:0.05}].forEach(n=>{
        const osc=ctx.createOscillator(), g=ctx.createGain();
        osc.type='sine';
        osc.frequency.setValueAtTime(n.f0,now+n.t);
        osc.frequency.exponentialRampToValueAtTime(n.f1,now+n.t+0.075);
        g.gain.setValueAtTime(0.0001,now+n.t);
        g.gain.linearRampToValueAtTime(n.g,now+n.t+0.014);
        g.gain.exponentialRampToValueAtTime(0.0001,now+n.t+0.26);
        g.gain.linearRampToValueAtTime(0,now+n.t+0.272);
        osc.connect(g);g.connect(out);
        osc.start(now+n.t);osc.stop(now+n.t+0.28);
      });
    } catch {}
  }
  function playVisitorSound(visitorId) {
    const ctx=getAudioCtx();
    if(!ctx)return;
    try {
      const now=getAudioScheduleNow(ctx), out=getSoundMaster(ctx);
      const mobile=isAndroidAudioMode();
      if(visitorId==='honeybee'){
        // 採蜜小蜜蜂：柔和振翅嗡鳴 + 兩聲蜂蜜木琴跳音
        const buzz=ctx.createOscillator(), lfo=ctx.createOscillator(), lfoGain=ctx.createGain();
        const lp=ctx.createBiquadFilter(), bg=ctx.createGain();
        buzz.type=mobile?'triangle':'sawtooth';
        buzz.frequency.setValueAtTime(205,now);
        buzz.frequency.linearRampToValueAtTime(232,now+0.14);
        buzz.frequency.linearRampToValueAtTime(192,now+0.30);
        lp.type='lowpass';lp.frequency.setValueAtTime(680,now);lp.Q.value=1.8;
        lfo.type='sine';lfo.frequency.setValueAtTime(26,now);
        lfoGain.gain.setValueAtTime(10,now);
        bg.gain.setValueAtTime(0.0001,now);
        bg.gain.linearRampToValueAtTime(0.036,now+0.04);
        bg.gain.exponentialRampToValueAtTime(0.0001,now+0.32);
        bg.gain.linearRampToValueAtTime(0,now+0.335);
        lfo.connect(lfoGain);lfoGain.connect(buzz.frequency);
        buzz.connect(lp);lp.connect(bg);bg.connect(out);
        buzz.start(now);lfo.start(now);buzz.stop(now+0.345);lfo.stop(now+0.345);
        [880.0,1108.73,1318.51].forEach((f,i)=>{
          playBellPartial(ctx,out,f,now+0.08+i*0.07,0.34,0.038,2.0);
        });
      } else if(visitorId==='ladybug'){
        // 七星小瓢蟲：可愛甲殼木魚雙擊 + 俏皮彈跳音
        [{t:0,f0:920,f1:520,g:0.068},{t:0.105,f0:1140,f1:640,g:0.062}].forEach(n=>{
          const osc=ctx.createOscillator(), bp=ctx.createBiquadFilter(), g=ctx.createGain();
          osc.type='triangle';
          osc.frequency.setValueAtTime(n.f0,now+n.t);
          osc.frequency.exponentialRampToValueAtTime(n.f1,now+n.t+0.055);
          bp.type='bandpass';bp.frequency.setValueAtTime(n.f0*0.95,now+n.t);bp.Q.value=3.2;
          g.gain.setValueAtTime(0.0001,now+n.t);
          g.gain.linearRampToValueAtTime(n.g,now+n.t+0.006);
          g.gain.exponentialRampToValueAtTime(0.0001,now+n.t+0.09);
          osc.connect(bp);bp.connect(g);g.connect(out);
          osc.start(now+n.t);osc.stop(now+n.t+0.1);
        });
        playBellPartial(ctx,out,1174.66,now+0.20,0.32,0.04,2.0);
      } else if(visitorId==='blue_butterfly'){
        // 琉璃小灰蝶：輕盈振翅風聲 + 琉璃風鈴上行滑音
        const n=ctx.createBufferSource();
        n.buffer=createNoiseBuffer(ctx,0.28,true);
        const bp=ctx.createBiquadFilter(), ng=ctx.createGain();
        bp.type='bandpass';bp.frequency.setValueAtTime(1600,now);bp.frequency.exponentialRampToValueAtTime(3400,now+0.22);bp.Q.value=2.0;
        ng.gain.setValueAtTime(0.0001,now);ng.gain.linearRampToValueAtTime(0.034,now+0.04);ng.gain.exponentialRampToValueAtTime(0.0001,now+0.26);
        n.connect(bp);bp.connect(ng);ng.connect(out);n.start(now);n.stop(now+0.28);
        [1318.51,1661.22,1975.53,2637.02].forEach((f,i)=>{
          playBellPartial(ctx,out,f,now+0.03+i*0.055,0.52,0.032,2.004);
        });
      } else if(visitorId==='white_eye'){
        // 枝頭綠繡眼：清脆靈動三連鳥鳴（啾啾啾！）
        [
          {t:0,f0:2550,f1:3450,f2:2850,d:0.085,g:0.046},
          {t:0.11,f0:2750,f1:3720,f2:3200,d:0.08,g:0.044},
          {t:0.22,f0:2950,f1:4150,f2:3520,d:0.125,g:0.048}
        ].forEach(c=>{
          const osc=ctx.createOscillator(), g=ctx.createGain();
          osc.type='sine';
          osc.frequency.setValueAtTime(c.f0,now+c.t);
          osc.frequency.exponentialRampToValueAtTime(c.f1,now+c.t+c.d*0.52);
          osc.frequency.exponentialRampToValueAtTime(c.f2,now+c.t+c.d);
          g.gain.setValueAtTime(0.0001,now+c.t);
          g.gain.linearRampToValueAtTime(c.g,now+c.t+0.012);
          g.gain.exponentialRampToValueAtTime(0.0001,now+c.t+c.d+0.02);
          osc.connect(g);g.connect(out);
          osc.start(now+c.t);osc.stop(now+c.t+c.d+0.03);
        });
      } else if(visitorId==='firefly'){
        // 暮色夏流螢：夢幻夏夜鋼片琴微光和弦（D5 -> A5 -> E6 -> F#6）
        [587.33,880.0,1318.51,1479.98].forEach((f,i)=>{
          const osc=ctx.createOscillator(), g=ctx.createGain(), t=now+i*0.085;
          osc.type='sine';
          osc.frequency.setValueAtTime(f,t);
          g.gain.setValueAtTime(0.0001,t);
          g.gain.linearRampToValueAtTime(0.038,t+0.03);
          g.gain.exponentialRampToValueAtTime(0.0001,t+0.68);
          osc.connect(g);g.connect(out);
          osc.start(t);osc.stop(t+0.72);
          playBellPartial(ctx,out,f*2,t+0.02,0.52,0.014,2.0);
        });
      } else if(visitorId==='tree_frog'){
        // 翡翠小樹蛙：清脆呱呱兩聲 + 葉尖水珠滴落
        [{t:0,f0:330,f1:630,f2:410},{t:0.16,f0:360,f1:690,f2:440}].forEach(r=>{
          const osc=ctx.createOscillator(), bp=ctx.createBiquadFilter(), g=ctx.createGain();
          osc.type=mobile?'triangle':'sawtooth';
          osc.frequency.setValueAtTime(r.f0,now+r.t);
          osc.frequency.exponentialRampToValueAtTime(r.f1,now+r.t+0.055);
          osc.frequency.exponentialRampToValueAtTime(r.f2,now+r.t+0.11);
          bp.type='bandpass';bp.frequency.setValueAtTime(980,now+r.t);bp.Q.value=mobile?2.6:4.5;
          g.gain.setValueAtTime(0.0001,now+r.t);
          g.gain.linearRampToValueAtTime(0.072,now+r.t+0.014);
          g.gain.exponentialRampToValueAtTime(0.0001,now+r.t+0.12);
          g.gain.linearRampToValueAtTime(0,now+r.t+0.13);
          osc.connect(bp);bp.connect(g);g.connect(out);
          osc.start(now+r.t);osc.stop(now+r.t+0.138);
        });
        const drop=ctx.createOscillator(), dg=ctx.createGain();
        drop.type='sine';
        drop.frequency.setValueAtTime(760,now+0.30);
        drop.frequency.exponentialRampToValueAtTime(1580,now+0.38);
        dg.gain.setValueAtTime(0.0001,now+0.30);
        dg.gain.linearRampToValueAtTime(0.055,now+0.312);
        dg.gain.exponentialRampToValueAtTime(0.0001,now+0.44);
        dg.gain.linearRampToValueAtTime(0,now+0.452);
        drop.connect(dg);dg.connect(out);
        drop.start(now+0.30);drop.stop(now+0.46);
      } else if(visitorId==='luna_moth'){
        // 月神長尾蛾（稀有）：空靈月光豎琴琶音 + 銀白星塵尾韻
        const n=ctx.createBufferSource();
        n.buffer=createNoiseBuffer(ctx,0.42,true);
        const bp=ctx.createBiquadFilter(), ng=ctx.createGain();
        bp.type='bandpass';bp.frequency.setValueAtTime(900,now);bp.frequency.exponentialRampToValueAtTime(2200,now+0.35);bp.Q.value=1.6;
        ng.gain.setValueAtTime(0.0001,now);ng.gain.linearRampToValueAtTime(0.026,now+0.08);ng.gain.exponentialRampToValueAtTime(0.0001,now+0.40);
        n.connect(bp);bp.connect(ng);ng.connect(out);n.start(now);n.stop(now+0.42);
        [987.77,1479.98,1864.66,2217.46,2959.96].forEach((f,i)=>{
          playBellPartial(ctx,out,f,now+0.02+i*0.075,0.85,i===4?0.036:0.042,2.005);
        });
      } else if(visitorId==='golden_finch'){
        // 晨曦金絲雀（稀有）：清亮金色顫音鳥鳴 + 晨光頌讚和弦
        [0,0.048,0.096,0.144].forEach((offset,i)=>{
          const osc=ctx.createOscillator(), g=ctx.createGain(), t=now+offset;
          osc.type='sine';
          osc.frequency.setValueAtTime(i%2===0?2350:2980,t);
          osc.frequency.exponentialRampToValueAtTime(i%2===0?3120:2480,t+0.042);
          g.gain.setValueAtTime(0.0001,t);
          g.gain.linearRampToValueAtTime(0.036,t+0.008);
          g.gain.exponentialRampToValueAtTime(0.0001,t+0.046);
          osc.connect(g);g.connect(out);
          osc.start(t);osc.stop(t+0.05);
        });
        [1046.5,1318.51,1567.98,2093.0,2637.02].forEach((f,i)=>{
          playBellPartial(ctx,out,f,now+0.19+i*0.058,0.78,i>=3?0.042:0.046,2.002);
        });
      } else if(visitorId==='formosan_magpie'){
        // 台灣藍鵲：活潑清脆的「嘎～嘎～嘎」帶鼻音滑音
        [{t:0,f0:1680,f1:1180,d:0.13},{t:0.15,f0:1760,f1:1220,d:0.12},{t:0.29,f0:1880,f1:1320,d:0.15}].forEach(c=>{
          const osc=ctx.createOscillator(), bp=ctx.createBiquadFilter(), g=ctx.createGain();
          osc.type=mobile?'triangle':'sawtooth';
          osc.frequency.setValueAtTime(c.f0,now+c.t);
          osc.frequency.exponentialRampToValueAtTime(c.f1,now+c.t+c.d);
          bp.type='bandpass';bp.frequency.setValueAtTime(1450,now+c.t);bp.Q.value=mobile?2.2:3.2;
          g.gain.setValueAtTime(0.0001,now+c.t);
          g.gain.linearRampToValueAtTime(0.048,now+c.t+0.015);
          g.gain.exponentialRampToValueAtTime(0.0001,now+c.t+c.d+0.02);
          g.gain.linearRampToValueAtTime(0,now+c.t+c.d+0.028);
          osc.connect(bp);bp.connect(g);g.connect(out);
          osc.start(now+c.t);osc.stop(now+c.t+c.d+0.035);
        });
      } else if(visitorId==='mikado_pheasant'){
        // 台灣帝雉：低柔「咕－咕－咕」喉音共鳴
        [0,0.16,0.32].forEach((t,i)=>{
          const osc=ctx.createOscillator(), lp=ctx.createBiquadFilter(), g=ctx.createGain();
          osc.type='triangle';
          osc.frequency.setValueAtTime(340+i*18,now+t);
          osc.frequency.exponentialRampToValueAtTime(240,now+t+0.11);
          lp.type='lowpass';lp.frequency.setValueAtTime(680,now+t);
          g.gain.setValueAtTime(0.0001,now+t);
          g.gain.linearRampToValueAtTime(0.085,now+t+0.018);
          g.gain.exponentialRampToValueAtTime(0.0001,now+t+0.13);
          osc.connect(lp);lp.connect(g);g.connect(out);
          osc.start(now+t);osc.stop(now+t+0.14);
        });
      } else if(visitorId==='swinhoes_pheasant'){
        // 藍腹鷳：溫潤「咯、咯、咯」中低音共鳴短鳴
        [0,0.14,0.28].forEach((t,i)=>{
          const osc=ctx.createOscillator(), bp=ctx.createBiquadFilter(), g=ctx.createGain();
          osc.type=mobile?'triangle':'sawtooth';
          osc.frequency.setValueAtTime(420+i*25,now+t);
          osc.frequency.exponentialRampToValueAtTime(310,now+t+0.095);
          bp.type='bandpass';bp.frequency.setValueAtTime(620,now+t);bp.Q.value=mobile?2.4:4.0;
          g.gain.setValueAtTime(0.0001,now+t);
          g.gain.linearRampToValueAtTime(0.068,now+t+0.014);
          g.gain.exponentialRampToValueAtTime(0.0001,now+t+0.11);
          g.gain.linearRampToValueAtTime(0,now+t+0.12);
          osc.connect(bp);bp.connect(g);g.connect(out);
          osc.start(now+t);osc.stop(now+t+0.128);
        });
      } else if(visitorId==='taiwan_barbet'){
        // 五色鳥：經典木魚般「郭、郭、郭、郭」敲擊鳴叫
        [0,0.135,0.27,0.405].forEach((t)=>{
          const osc=ctx.createOscillator(), bp=ctx.createBiquadFilter(), g=ctx.createGain();
          osc.type='sine';
          osc.frequency.setValueAtTime(790,now+t);
          osc.frequency.exponentialRampToValueAtTime(640,now+t+0.085);
          bp.type='bandpass';bp.frequency.setValueAtTime(740,now+t);bp.Q.value=5.2;
          g.gain.setValueAtTime(0.0001,now+t);
          g.gain.linearRampToValueAtTime(0.092,now+t+0.01);
          g.gain.exponentialRampToValueAtTime(0.0001,now+t+0.11);
          osc.connect(bp);bp.connect(g);g.connect(out);
          osc.start(now+t);osc.stop(now+t+0.12);
        });
      } else if(visitorId==='taiwan_yuhina'){
        // 冠羽畫眉：俏皮「吐～米～酒～」上揚三音節鳥鳴
        [{t:0,f0:1950,f1:2200,d:0.085},{t:0.10,f0:2250,f1:2680,d:0.085},{t:0.20,f0:2650,f1:3420,d:0.15}].forEach(c=>{
          const osc=ctx.createOscillator(), g=ctx.createGain();
          osc.type='sine';
          osc.frequency.setValueAtTime(c.f0,now+c.t);
          osc.frequency.exponentialRampToValueAtTime(c.f1,now+c.t+c.d);
          g.gain.setValueAtTime(0.0001,now+c.t);
          g.gain.linearRampToValueAtTime(0.052,now+c.t+0.012);
          g.gain.exponentialRampToValueAtTime(0.0001,now+c.t+c.d+0.02);
          osc.connect(g);g.connect(out);
          osc.start(now+c.t);osc.stop(now+c.t+c.d+0.03);
        });
      } else if(visitorId==='flamecrest'){
        // 火冠戴菊鳥：極細緻高音「唧－唧－唧－哩」迷你顫鳴
        [0,0.065,0.13,0.195,0.26].forEach((t,i)=>{
          const osc=ctx.createOscillator(), g=ctx.createGain();
          osc.type='sine';
          osc.frequency.setValueAtTime(3800+(i%2)*420,now+t);
          osc.frequency.exponentialRampToValueAtTime(4450-(i%2)*350,now+t+0.05);
          g.gain.setValueAtTime(0.0001,now+t);
          g.gain.linearRampToValueAtTime(0.032,now+t+0.008);
          g.gain.exponentialRampToValueAtTime(0.0001,now+t+0.06);
          osc.connect(g);g.connect(out);
          osc.start(now+t);osc.stop(now+t+0.065);
        });
      } else if(visitorId==='taiwan_sika'){
        // 台灣梅花鹿：可愛輕柔的「咪～」鼻音短鳴
        const osc=ctx.createOscillator(), bp=ctx.createBiquadFilter(), g=ctx.createGain();
        osc.type='triangle';
        osc.frequency.setValueAtTime(640,now);
        osc.frequency.exponentialRampToValueAtTime(980,now+0.09);
        osc.frequency.exponentialRampToValueAtTime(760,now+0.26);
        bp.type='bandpass';bp.frequency.setValueAtTime(1100,now);bp.Q.value=2.8;
        g.gain.setValueAtTime(0.0001,now);
        g.gain.linearRampToValueAtTime(0.072,now+0.025);
        g.gain.exponentialRampToValueAtTime(0.0001,now+0.30);
        osc.connect(bp);bp.connect(g);g.connect(out);
        osc.start(now);osc.stop(now+0.32);
      } else if(visitorId==='taiwan_bear'){
        // 台灣黑熊：軟萌低沉「嗯～呼～」鼻息輕哼
        const osc=ctx.createOscillator(), lp=ctx.createBiquadFilter(), g=ctx.createGain();
        osc.type=mobile?'triangle':'sawtooth';
        osc.frequency.setValueAtTime(185,now);
        osc.frequency.exponentialRampToValueAtTime(225,now+0.12);
        osc.frequency.exponentialRampToValueAtTime(145,now+0.32);
        lp.type='lowpass';lp.frequency.setValueAtTime(420,now);lp.Q.value=1.5;
        g.gain.setValueAtTime(0.0001,now);
        g.gain.linearRampToValueAtTime(0.078,now+0.04);
        g.gain.exponentialRampToValueAtTime(0.0001,now+0.36);
        g.gain.linearRampToValueAtTime(0,now+0.372);
        osc.connect(lp);lp.connect(g);g.connect(out);
        osc.start(now);osc.stop(now+0.38);
      } else if(visitorId==='formosan_serow'){
        // 台灣長鬃山羊：輕快「咩～」微顫羊鳴
        const osc=ctx.createOscillator(), lfo=ctx.createOscillator(), lfoGain=ctx.createGain();
        const bp=ctx.createBiquadFilter(), g=ctx.createGain();
        osc.type=mobile?'triangle':'sawtooth';
        osc.frequency.setValueAtTime(520,now);
        osc.frequency.exponentialRampToValueAtTime(440,now+0.28);
        lfo.type='sine';lfo.frequency.setValueAtTime(16,now);
        lfoGain.gain.setValueAtTime(22,now);
        lfo.connect(lfoGain);lfoGain.connect(osc.frequency);
        bp.type='bandpass';bp.frequency.setValueAtTime(880,now);bp.Q.value=mobile?2.2:3.2;
        g.gain.setValueAtTime(0.0001,now);
        g.gain.linearRampToValueAtTime(0.056,now+0.02);
        g.gain.exponentialRampToValueAtTime(0.0001,now+0.30);
        g.gain.linearRampToValueAtTime(0,now+0.312);
        osc.connect(bp);bp.connect(g);g.connect(out);
        osc.start(now);lfo.start(now);osc.stop(now+0.32);lfo.stop(now+0.32);
      } else if(visitorId==='swallowtail_tw'){
        // 台灣寬尾鳳蝶：絲綢般輕柔拍翅聲 + 花露水滴音
        const n=ctx.createBufferSource();
        n.buffer=createNoiseBuffer(ctx,0.34,true);
        const bp=ctx.createBiquadFilter(), ng=ctx.createGain();
        bp.type='bandpass';bp.frequency.setValueAtTime(1250,now);bp.frequency.exponentialRampToValueAtTime(2600,now+0.26);bp.Q.value=1.8;
        ng.gain.setValueAtTime(0.0001,now);ng.gain.linearRampToValueAtTime(0.032,now+0.05);ng.gain.exponentialRampToValueAtTime(0.0001,now+0.32);
        n.connect(bp);bp.connect(ng);ng.connect(out);n.start(now);n.stop(now+0.34);
        [1567.98,1975.53,2349.32].forEach((f,i)=>{
          const d=ctx.createOscillator(), dg=ctx.createGain(), t=now+0.08+i*0.08;
          d.type='sine';
          d.frequency.setValueAtTime(f*0.85,t);
          d.frequency.exponentialRampToValueAtTime(f,t+0.055);
          dg.gain.setValueAtTime(0.0001,t);
          dg.gain.linearRampToValueAtTime(0.034,t+0.01);
          dg.gain.exponentialRampToValueAtTime(0.0001,t+0.18);
          d.connect(dg);dg.connect(out);
          d.start(t);d.stop(t+0.20);
        });
      } else {
        playVisitorChimeSound();
      }
    } catch {}
  }
  function triggerVisitorEffect(visitorId, anchorEl, hostEl) {
    const vid=String(visitorId||'honeybee');
    if(anchorEl){
      const allAnimClasses=[
        'visitor-flutter',
        'visitor-anim-honeybee','visitor-anim-ladybug','visitor-anim-blue_butterfly',
        'visitor-anim-white_eye','visitor-anim-firefly','visitor-anim-tree_frog',
        'visitor-anim-luna_moth','visitor-anim-golden_finch',
        'visitor-anim-formosan_magpie','visitor-anim-mikado_pheasant','visitor-anim-swinhoes_pheasant',
        'visitor-anim-taiwan_barbet','visitor-anim-taiwan_yuhina','visitor-anim-flamecrest',
        'visitor-anim-taiwan_sika','visitor-anim-taiwan_bear','visitor-anim-formosan_serow',
        'visitor-anim-swallowtail_tw'
      ];
      anchorEl.classList.remove(...allAnimClasses);
      void anchorEl.offsetWidth;
      anchorEl.classList.add('visitor-flutter',`visitor-anim-${vid}`);
    }
    const host=hostEl||$('homeJournalHeading');
    if(!host)return;
    const oldFx=host.querySelectorAll('.visitor-fx-burst');
    if(oldFx.length>=3)oldFx[0].remove();
    const fx=document.createElement('span');
    fx.className=`visitor-fx-burst is-${vid}`;
    fx.setAttribute('aria-hidden','true');
    if(anchorEl){
      const aRect=anchorEl.getBoundingClientRect();
      const hRect=host.getBoundingClientRect();
      if(aRect.width>0&&hRect.width>0){
        fx.style.left=`${(aRect.left-hRect.left)+aRect.width/2}px`;
        fx.style.top=`${(aRect.top-hRect.top)+aRect.height/2}px`;
      } else {
        fx.style.left='50%';
        fx.style.top='50%';
      }
    } else {
      fx.style.left='50%';
      fx.style.top='50%';
    }
    if(vid==='white_eye'){
      fx.innerHTML='<i class="vfx-ring r1"></i><i class="vfx-ring r2"></i><i class="vfx-note n1">♪</i><i class="vfx-note n2">♫</i><i class="vfx-note n3">♪</i><i class="vfx-p p1"></i><i class="vfx-p p2"></i><i class="vfx-p p3"></i><i class="vfx-p p4"></i>';
    } else if(vid==='luna_moth'){
      fx.innerHTML='<i class="vfx-ring r1"></i><i class="vfx-ring r2"></i><i class="vfx-moon"></i><i class="vfx-p p1"></i><i class="vfx-p p2"></i><i class="vfx-p p3"></i><i class="vfx-p p4"></i><i class="vfx-p p5"></i><i class="vfx-p p6"></i><i class="vfx-p p7"></i><i class="vfx-p p8"></i>';
    } else if(vid==='golden_finch'){
      fx.innerHTML='<i class="vfx-ring r1"></i><i class="vfx-rays"></i><i class="vfx-note n1">✦</i><i class="vfx-note n2">✧</i><i class="vfx-p p1"></i><i class="vfx-p p2"></i><i class="vfx-p p3"></i><i class="vfx-p p4"></i><i class="vfx-p p5"></i><i class="vfx-p p6"></i><i class="vfx-p p7"></i><i class="vfx-p p8"></i>';
    } else {
      fx.innerHTML='<i class="vfx-ring r1"></i><i class="vfx-ring r2"></i><i class="vfx-p p1"></i><i class="vfx-p p2"></i><i class="vfx-p p3"></i><i class="vfx-p p4"></i><i class="vfx-p p5"></i><i class="vfx-p p6"></i>';
    }
    host.append(fx);
    setTimeout(()=>fx.remove(),1400);
  }
  function playFortuneShakeSound() {
    const ctx=getAudioCtx();
    if(!ctx)return;
    stopFortuneDrawAudio();
    try {
      const now=getAudioScheduleNow(ctx), out=getSoundMaster(ctx);
      const bus=ctx.createGain();
      bus.gain.setValueAtTime(1,now);
      bus.connect(out);
      fortuneAudioBus=bus;

      // 1. 祈福引磬起手式（清亮銅磬單音宣告開始搖籤）
      playBellPartial(ctx,bus,659.25,now,0.85,0.048,2.76);

      // 2. 14 記密集多層竹籤筒搖動聲（節奏漸進、強弱交錯，尾段收束）
      const hits=[0.06,0.14,0.22,0.30,0.37,0.45,0.52,0.60,0.67,0.75,0.83,0.91,1.00,1.10];
      hits.forEach((offset,i)=>{
        const t=now+offset;
        const accent=(i%3===0)?1.22:0.88;

        // 竹筒空腔低頻木共振
        const bodyOsc=ctx.createOscillator(), bodyGain=ctx.createGain();
        const bodyFreq=230+(i%4)*28;
        bodyOsc.type='sine';
        bodyOsc.frequency.setValueAtTime(bodyFreq,t);
        bodyOsc.frequency.exponentialRampToValueAtTime(bodyFreq*0.66,t+0.055);
        bodyGain.gain.setValueAtTime(0.0001,t);
        bodyGain.gain.linearRampToValueAtTime(0.065*accent,t+0.006);
        bodyGain.gain.exponentialRampToValueAtTime(0.0001,t+0.065);
        bodyOsc.connect(bodyGain);bodyGain.connect(bus);
        bodyOsc.start(t);bodyOsc.stop(t+0.075);

        // 竹籤木質撞擊聲
        const osc=ctx.createOscillator(), g=ctx.createGain();
        const base=680+(i%5)*118+Math.random()*75;
        osc.type='triangle';
        osc.frequency.setValueAtTime(base,t);
        osc.frequency.exponentialRampToValueAtTime(base*0.54,t+0.042);
        g.gain.setValueAtTime(0.0001,t);
        g.gain.linearRampToValueAtTime(0.068*accent,t+0.004);
        g.gain.exponentialRampToValueAtTime(0.0001,t+0.052);
        osc.connect(g);g.connect(bus);
        osc.start(t);osc.stop(t+0.06);

        // 竹片彼此碰撞的高頻清脆沙響
        const n=ctx.createBufferSource();
        n.buffer=createNoiseBuffer(ctx,0.048,false);
        const bp=ctx.createBiquadFilter();
        bp.type='bandpass';
        bp.frequency.setValueAtTime(1950+(i%4)*320,t);
        bp.Q.value=4.8;
        const ng=ctx.createGain();
        ng.gain.setValueAtTime(0.0001,t);
        ng.gain.linearRampToValueAtTime(0.078*accent,t+0.004);
        ng.gain.exponentialRampToValueAtTime(0.0001,t+0.044);
        n.connect(bp);bp.connect(ng);ng.connect(bus);
        n.start(t);n.stop(t+0.052);
      });
    } catch {}
  }
  function playFortuneRiseSound() {
    const ctx=getAudioCtx();
    if(!ctx)return;
    try {
      const now=getAudioScheduleNow(ctx);
      const target=fortuneAudioBus||getSoundMaster(ctx);
      // 1. 靈籤滑出竹筒的氣流摩擦與竹管共鳴
      const osc=ctx.createOscillator(), g=ctx.createGain();
      osc.type='triangle';
      osc.frequency.setValueAtTime(390,now);
      osc.frequency.exponentialRampToValueAtTime(980,now+0.18);
      g.gain.setValueAtTime(0.0001,now);
      g.gain.linearRampToValueAtTime(0.088,now+0.015);
      g.gain.exponentialRampToValueAtTime(0.0001,now+0.24);
      osc.connect(g);g.connect(target);
      osc.start(now);osc.stop(now+0.26);

      const n=ctx.createBufferSource();
      n.buffer=createNoiseBuffer(ctx,0.18,true);
      const bp=ctx.createBiquadFilter();
      bp.type='bandpass';
      bp.frequency.setValueAtTime(1250,now);
      bp.frequency.exponentialRampToValueAtTime(2800,now+0.15);
      bp.Q.value=2.2;
      const ng=ctx.createGain();
      ng.gain.setValueAtTime(0.0001,now);
      ng.gain.linearRampToValueAtTime(0.06,now+0.02);
      ng.gain.exponentialRampToValueAtTime(0.0001,now+0.18);
      n.connect(bp);bp.connect(ng);ng.connect(target);
      n.start(now);n.stop(now+0.19);

      // 2. 出籤星芒三連清鈴（A5 -> D6 -> A6）
      [880.0,1174.66,1760.0].forEach((freq,idx)=>{
        playBellPartial(ctx,target,freq,now+0.12+idx*0.075,0.48,0.045,2.0);
      });
    } catch {}
  }
  function playFortuneRevealSound() {
    const ctx=getAudioCtx();
    if(!ctx)return;
    try {
      const now=getAudioScheduleNow(ctx), out=getSoundMaster(ctx);
      // 1. 廟宇深沉銅缽共鳴基底（D4 + A4 非整數泛音）
      playBellPartial(ctx,out,293.66,now,1.35,0.056,2.76);
      playBellPartial(ctx,out,440.0,now+0.02,1.15,0.036,2.41);

      // 2. 五聲竹風鈴雙層琶音（D5 -> E5 -> F#5 -> A5 -> D6 -> F#6 -> A6）
      [587.33,659.25,739.99,880.0,1174.66,1479.98,1760.0].forEach((freq,i)=>{
        playBellPartial(ctx,out,freq,now+0.06+i*0.062,0.72,i>=5?0.058:0.046,2.003);
      });

      // 3. 展開捲軸金色微光尾韻（D7 + A7 星芒閃音）
      playBellPartial(ctx,out,2349.32,now+0.48,0.68,0.026,2.0);
      playBellPartial(ctx,out,3520.0,now+0.58,0.58,0.018,2.0);
    } catch {}
  }
  function bindRoleButtonKeydown(el, handler) {
    if(!el)return;
    el.addEventListener('keydown',e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();handler();}
    });
  }
  function triggerWaterSplashEffect(fullWatering = true) {
    const heading=$('homeJournalHeading'), bg=$('homeBotanicalBg');
    if(heading&&fullWatering){
      const waves=heading.querySelectorAll('.botanical-burst-wave');
      if(waves.length>=3)waves[0].remove();
      const wave=document.createElement('span');
      wave.className='botanical-burst-wave';
      wave.setAttribute('aria-hidden','true');
      heading.append(wave);
      setTimeout(()=>wave.remove(),2750);
    }
    if(bg){
      // 連點時不中斷正在進行的搖曳，平滑銜接並延長搖曳時間
      if(!bg.classList.contains('watering-pulse'))bg.classList.add('watering-pulse');
      const activeFx=bg.querySelectorAll('.botanical-splash-fx');
      if(activeFx.length>=4)activeFx[0].remove();
      const fx=document.createElement('span');
      fx.className='botanical-splash-fx'+(fullWatering?'':' is-gentle');
      fx.setAttribute('aria-hidden','true');
      fx.innerHTML=fullWatering
        ? '<i class="drop d1"></i><i class="drop d2"></i><i class="drop d3"></i><i class="drop d4"></i><i class="drop d5"></i><i class="drop d6"></i><i class="drop d7"></i>' +
          '<i class="splash sp1"></i><i class="splash sp2"></i><i class="splash sp3"></i><i class="splash sp4"></i><i class="splash sp5"></i><i class="splash sp6"></i>' +
          '<i class="ripple r1"></i><i class="ripple r2"></i><i class="ripple r3"></i>' +
          '<i class="mist m1"></i><i class="mist m2"></i><i class="mist m3"></i><i class="mist m4"></i><i class="mist m5"></i><i class="mist m6"></i>' +
          '<i class="petal pt1"></i><i class="petal pt2"></i><i class="petal pt3"></i><i class="petal pt4"></i>'
        : '<i class="mist m1"></i><i class="mist m2"></i><i class="mist m3"></i><i class="petal pt1"></i><i class="petal pt2"></i>';
      bg.append(fx);
      setTimeout(()=>fx.remove(),fullWatering?3250:2450);
    }
    clearTimeout(waterFxTimer);
    waterFxTimer=setTimeout(()=>{
      bg?.classList.remove('watering-pulse');
    },fullWatering?3000:2400);
  }
  const CROP_CONFIRM_AUTO_HIDE_MS=4500;
  const CROP_CONFIRM_FADE_MS=650;
  function createCropConfirmController(btnId, labelId, onConfirm) {
    let autoHideTimer=null, fadeTimer=null;
    const clearTimers=()=>{
      if(autoHideTimer){clearTimeout(autoHideTimer);autoHideTimer=null;}
      if(fadeTimer){clearTimeout(fadeTimer);fadeTimer=null;}
    };
    const hide=(immediate=false)=>{
      clearTimers();
      const btn=$(btnId);
      if(!btn||btn.hidden)return;
      if(immediate){
        btn.classList.remove('is-entering','is-leaving');
        btn.hidden=true;
        return;
      }
      if(btn.classList.contains('is-leaving'))return;
      btn.classList.remove('is-entering');
      btn.classList.add('is-leaving');
      fadeTimer=setTimeout(()=>{
        btn.hidden=true;
        btn.classList.remove('is-leaving');
        fadeTimer=null;
      },CROP_CONFIRM_FADE_MS);
    };
    const show=(labelText='確認更換')=>{
      const btn=$(btnId), lbl=$(labelId);
      if(!btn)return;
      clearTimers();
      if(lbl&&!lbl.querySelector('span'))lbl.textContent=labelText;
      btn.setAttribute('aria-label',labelText);
      btn.hidden=false;
      btn.classList.remove('is-leaving','is-entering');
      void btn.offsetWidth;
      btn.classList.add('is-entering');
      autoHideTimer=setTimeout(()=>hide(false),CROP_CONFIRM_AUTO_HIDE_MS);
    };
    const btnEl=$(btnId);
    if(btnEl){
      btnEl.onclick=e=>{
        e.stopPropagation();
        if(btnEl.hidden||btnEl.classList.contains('is-leaving'))return;
        hide(false);
        onConfirm();
      };
    }
    return {show,hide,isVisible:()=>{const b=$(btnId);return !!(b&&!b.hidden&&!b.classList.contains('is-leaving'));}};
  }
  function executePlantWater() {
    if(!B)return;
    const state=loadBotanicalState(), today=app.today(), dev=loadBotanicalDev();
    const beforeView=B.describeView(state,today);
    const res=B.waterToday(state,today,{unlimited:dev.unlocked&&dev.unlimited});
    const afterView=applyDevHolidayPreview(res.watered?B.describeView(res.state,today):beforeView,dev);
    if(res.watered){
      saveBotanicalState(res.state);
      if(navigator.vibrate)try{navigator.vibrate([14,35,10]);}catch{}
      const growFrom=afterView.speciesId===beforeView.speciesId?beforeView.days:-1;
      renderBotanical(growFrom);
      app.syncWateringReminder?.();
    }
    if(afterView.isHoliday){
      playHolidaySound(afterView,res.watered||afterView.stage==='full_bloom'||afterView.stage==='afterglow');
    } else {
      playWaterSound(res.watered);
      if(afterView.days>=14||afterView.stage==='full_bloom'){
        playFullBloomSound(res.watered);
      }
    }
    triggerWaterSplashEffect(res.watered);
    if(res.message)app.toast(res.message);
  }
  homeCropConfirm=createCropConfirmController('btnConfirmCropSwitch','cropConfirmLabel',executePlantWater);
  function handlePlantWaterTap() {
    if(!B)return;
    const state=loadBotanicalState(), today=app.today(), dev=loadBotanicalDev();
    const beforeView=B.describeView(state,today);
    const previewView=applyDevHolidayPreview(beforeView,dev);
    const canSwitchNow=beforeView.pendingHolidaySwitch||(!beforeView.isHoliday&&state.days>=14&&(beforeView.canWaterNow||(dev.unlocked&&dev.unlimited)));
    if(canSwitchNow){
      homeCropConfirm.show('確認更換');
      if(navigator.vibrate)try{navigator.vibrate(10);}catch{}
      if(previewView.isHoliday){
        playHolidaySound(previewView,true);
      } else {
        playWaterSound(false);
        playFullBloomSound(true);
      }
      triggerWaterSplashEffect(false);
      return;
    }
    homeCropConfirm.hide(true);
    executePlantWater();
  }
  if($('homeBotanicalBg')){
    $('homeBotanicalBg').onclick=handlePlantWaterTap;
    bindRoleButtonKeydown($('homeBotanicalBg'),handlePlantWaterTap);
  }
  if($('btnWaterPlant'))$('btnWaterPlant').onclick=openBotanicalDetail;
  if($('btnBotanicalVisitor'))$('btnBotanicalVisitor').onclick=e=>{
    e.stopPropagation();
    const vid=$('btnBotanicalVisitor')?.dataset.visitorId;
    if(!B||!vid)return;
    const state=loadBotanicalState(), today=app.today();
    const res=B.interactWithVisitor(state,vid,today);
    saveBotanicalState(res.state);
    playVisitorSound(vid);
    const vBtn=$('btnBotanicalVisitor');
    triggerVisitorEffect(vid,vBtn,$('homeJournalHeading'));
    if(res.bonusApplied)triggerWaterSplashEffect(true);
    renderBotanical();
    if(res.message)app.toast(res.message);
  };

  // ==========================================
  // 2. 每日抽籤動畫「今日運勢與生活日籤」＋日籤牆＋圖卡下載
  // ==========================================
  const FORTUNE_DRAW_RESET_KEY='lifespan_fortune_draw_reset_v2';
  let fortuneDrawTimers=[];
  function clearFortuneTimers() {
    for(const t of fortuneDrawTimers)clearTimeout(t);
    fortuneDrawTimers=[];
    stopFortuneDrawAudio();
  }
  function splitTemplePoemLines(text) {
    const raw=String(text||'').trim();
    if(!raw)return [];
    const parts=raw.split('，').filter(Boolean);
    if(parts.length===4)return [`${parts[0]}，${parts[1]}，`,`${parts[2]}，${parts[3]}`];
    return [raw];
  }
  function loadDailySlips() {
    if(!B||!B.DAILY_SLIPS_KEY)return [];
    let list=B.validateDailySlips(read(B.DAILY_SLIPS_KEY,[]));
    if(localStorage.getItem(FORTUNE_DRAW_RESET_KEY)!=='1'){
      const today=app.today();
      const todaySlip=list.find(s=>s.date===today);
      const hasSyncedSeed=!!(todaySlip&&Number.isInteger(todaySlip.drawR1)&&Number.isInteger(todaySlip.drawR2));
      if(!hasSyncedSeed){
        list=list.filter(s=>s.date!==today);
        localStorage.setItem(B.DAILY_SLIPS_KEY,JSON.stringify(list));
      }
      localStorage.setItem(FORTUNE_DRAW_RESET_KEY,'1');
    }
    return list;
  }
  function saveDailySlips(list) {
    if(!B||!B.DAILY_SLIPS_KEY)return;
    try{localStorage.setItem(B.DAILY_SLIPS_KEY,JSON.stringify(B.validateDailySlips(list)));}catch{}
    if(!applying)window.ExpiryGoogleAuth?.schedulePersonalSync?.();
  }
  function renderFortuneTubeSvg(meta) {
    const accent=meta?.accent||'#496b62';
    const bloom=meta?.bloomColor||'#c9882c';
    return `<svg class="fortune-tube-svg" viewBox="0 0 180 200" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="ft_wood" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#8a623c"/>
          <stop offset="35%" stop-color="#b98a5a"/>
          <stop offset="72%" stop-color="#9e7144"/>
          <stop offset="100%" stop-color="#6e4b2b"/>
        </linearGradient>
        <linearGradient id="ft_rim" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#5c3d22"/>
          <stop offset="50%" stop-color="#8c6239"/>
          <stop offset="100%" stop-color="#4e321a"/>
        </linearGradient>
        <linearGradient id="ft_stick" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#f7e7c1"/>
          <stop offset="100%" stop-color="#d4b077"/>
        </linearGradient>
      </defs>
      <ellipse class="ft-shadow" cx="90" cy="184" rx="44" ry="8" fill="${accent}" opacity=".16"/>
      <g class="ft-cylinder-group">
        <!-- 籤筒後方暗部 -->
        <ellipse cx="90" cy="84" rx="34" ry="9.5" fill="#3b2615"/>
        <!-- 15 支多層竹籤（後排 7 支 + 前排 7 支 + 中央抽出主籤） -->
        <g class="ft-sticks-bundle">
          <g class="ft-stick-item st-5"><rect x="60" y="39" width="5.2" height="54" rx="2.6" transform="rotate(-18 63 66)" fill="#cca66c" stroke="#8a6234" stroke-width=".8"/></g>
          <g class="ft-stick-item st-6"><rect x="69" y="33" width="5.4" height="58" rx="2.7" transform="rotate(-13 72 62)" fill="#d6b278" stroke="#8f6738" stroke-width=".8"/></g>
          <g class="ft-stick-item st-7"><rect x="78" y="29" width="5.4" height="62" rx="2.7" transform="rotate(-7 81 60)" fill="#cfa96f" stroke="#8a6234" stroke-width=".8"/></g>
          <g class="ft-stick-item st-8"><rect x="87" y="27" width="5.4" height="63" rx="2.7" transform="rotate(-1 90 58)" fill="#d8b57c" stroke="#8f6738" stroke-width=".8"/></g>
          <g class="ft-stick-item st-9"><rect x="96" y="29" width="5.4" height="62" rx="2.7" transform="rotate(6 99 60)" fill="#cfa96f" stroke="#8a6234" stroke-width=".8"/></g>
          <g class="ft-stick-item st-10"><rect x="105" y="33" width="5.4" height="58" rx="2.7" transform="rotate(12 108 62)" fill="#d6b278" stroke="#8f6738" stroke-width=".8"/></g>
          <g class="ft-stick-item st-11"><rect x="114" y="39" width="5.2" height="54" rx="2.6" transform="rotate(18 117 66)" fill="#cca66c" stroke="#8a6234" stroke-width=".8"/></g>

          <g class="ft-stick-item st-1"><rect x="64" y="35" width="5.8" height="57" rx="2.9" transform="rotate(-14 67 64)" fill="url(#ft_stick)" stroke="#9e7642" stroke-width=".85"/><rect x="64" y="35" width="5.8" height="7" rx="2.5" transform="rotate(-14 67 64)" fill="#b34a3a" opacity=".78"/></g>
          <g class="ft-stick-item st-2"><rect x="73" y="30" width="5.8" height="60" rx="2.9" transform="rotate(-9 76 60)" fill="url(#ft_stick)" stroke="#9e7642" stroke-width=".85"/></g>
          <g class="ft-stick-item st-12"><rect x="81" y="26" width="5.8" height="64" rx="2.9" transform="rotate(-4 84 58)" fill="url(#ft_stick)" stroke="#9e7642" stroke-width=".85"/><rect x="81" y="26" width="5.8" height="7" rx="2.5" transform="rotate(-4 84 58)" fill="#b34a3a" opacity=".78"/></g>
          <g class="ft-stick-item st-3"><rect x="94" y="27" width="5.8" height="63" rx="2.9" transform="rotate(4 97 58)" fill="url(#ft_stick)" stroke="#9e7642" stroke-width=".85"/></g>
          <g class="ft-stick-item st-13"><rect x="102" y="30" width="5.8" height="60" rx="2.9" transform="rotate(9 105 60)" fill="url(#ft_stick)" stroke="#9e7642" stroke-width=".85"/><rect x="102" y="30" width="5.8" height="7" rx="2.5" transform="rotate(9 105 60)" fill="#b34a3a" opacity=".78"/></g>
          <g class="ft-stick-item st-4"><rect x="110" y="35" width="5.8" height="57" rx="2.9" transform="rotate(14 113 64)" fill="url(#ft_stick)" stroke="#9e7642" stroke-width=".85"/></g>
          <g class="ft-stick-item st-14"><rect x="116" y="42" width="5.2" height="52" rx="2.6" transform="rotate(20 119 68)" fill="url(#ft_stick)" stroke="#9e7642" stroke-width=".8"/></g>

          <!-- 抽出的幸運主籤（紅金頂端） -->
          <g class="ft-stick-chosen">
            <rect x="86.5" y="22" width="7.2" height="74" rx="3.4" fill="#fff5d8" stroke="#a67432" stroke-width="1"/>
            <rect x="86.5" y="22" width="7.2" height="15" rx="3.4" fill="${bloom}"/>
            <line x1="90.1" y1="42" x2="90.1" y2="66" stroke="#8f5d24" stroke-width="1.2" stroke-dasharray="3 3" opacity=".72"/>
          </g>
        </g>
        <!-- 籤筒本體 -->
        <path d="M56 84 L62 172 C63 179 75 184 90 184 C105 184 117 179 118 172 L124 84 Z" fill="url(#ft_wood)" stroke="#593b20" stroke-width="1.5" stroke-linejoin="round"/>
        <!-- 竹節箍環 -->
        <path d="M58 106 C67 112 113 112 122 106" stroke="#664527" stroke-width="3.2" stroke-linecap="round" opacity=".65"/>
        <path d="M61 154 C70 160 110 160 119 154" stroke="#664527" stroke-width="3.2" stroke-linecap="round" opacity=".65"/>
        <!-- 筒口前緣 -->
        <path d="M56 84 C56 90 71 94 90 94 C109 94 124 90 124 84" stroke="url(#ft_rim)" stroke-width="4.2" stroke-linecap="round" fill="none"/>
        <!-- 中央紅底金框「籤」字牌 -->
        <rect x="78" y="116" width="24" height="32" rx="4" fill="#9c382c" stroke="#e6c07b" stroke-width="1.4"/>
        <text x="90" y="138" text-anchor="middle" fill="#fff4d6" font-size="16" font-weight="700" font-family="serif">運</text>
      </g>
      <!-- 抽出時散發的放射光芒與星點 -->
      <g class="ft-aura-rays" stroke="${bloom}" stroke-width="1.6" stroke-linecap="round">
        <line x1="90" y1="-2" x2="90" y2="10"/>
        <line x1="72" y1="4" x2="77" y2="15"/>
        <line x1="108" y1="4" x2="103" y2="15"/>
        <line x1="56" y1="15" x2="65" y2="23"/>
        <line x1="124" y1="15" x2="115" y2="23"/>
        <line x1="44" y1="31" x2="56" y2="35"/>
        <line x1="136" y1="31" x2="124" y2="35"/>
        <circle cx="66" cy="8" r="1.8" fill="${bloom}" stroke="none"/>
        <circle cx="114" cy="8" r="1.8" fill="${bloom}" stroke="none"/>
      </g>
    </svg>`;
  }
  function buildFortunePosterCanvas(slip) {
    const canvas=document.createElement('canvas');
    canvas.width=1080;canvas.height=1920;
    const ctx=canvas.getContext('2d');
    const meta=B.getSpeciesMeta(slip.plantId||slip.plantName);
    const f=slip.fortune||{level:'吉',rankLabel:'吉慶籤',badgeColor:'#4e7c64',tagline:'',stickNumber:1};
    // 1. 9:16 手機限動專用手作和紙底色 + 雙向柔和水彩花暈
    const bgGrad=ctx.createLinearGradient(0,0,1080,1920);
    bgGrad.addColorStop(0,'#faf6ee');bgGrad.addColorStop(0.5,'#f4ede0');bgGrad.addColorStop(1,'#e9dfcc');
    ctx.fillStyle=bgGrad;ctx.fillRect(0,0,1080,1920);
    const halo1=ctx.createRadialGradient(840,360,40,840,360,480);
    halo1.addColorStop(0,(meta.bloomColor||'#c9a97c')+'40');halo1.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=halo1;ctx.fillRect(0,0,1080,1920);
    const halo2=ctx.createRadialGradient(220,1520,30,220,1520,420);
    halo2.addColorStop(0,(meta.accent||'#52796f')+'22');halo2.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=halo2;ctx.fillRect(0,0,1080,1920);
    const wrapLines=(text,maxW,font)=>{
      ctx.font=font;const lines=[];let cur='';
      for(const ch of String(text||'')){if(ctx.measureText(cur+ch).width>maxW){lines.push(cur);cur=ch;}else cur+=ch;}
      if(cur)lines.push(cur);return lines;
    };
    const accentColor=f.badgeColor||'#c24b35';
    // 2. 雙層細緻御守海報框
    ctx.fillStyle='rgba(255,253,249,0.92)';
    ctx.beginPath();ctx.roundRect(64,84,952,1752,44);ctx.fill();
    ctx.strokeStyle='#d4c8b2';ctx.lineWidth=2.5;ctx.stroke();
    ctx.strokeStyle='rgba(196,176,140,0.48)';ctx.lineWidth=1.4;
    ctx.beginPath();ctx.roundRect(88,108,904,1704,32);ctx.stroke();
    // 3. 置中刊頭日期與籤號膠囊（含五行屬性）
    ctx.textAlign='center';
    ctx.fillStyle='#8c8170';ctx.font='600 22px Georgia,"Noto Sans TC",sans-serif';
    ctx.fillText(`DAILY FORTUNE   ·   ${slip.year}.${String(slip.monthNum).padStart(2,'0')}.${String(slip.dayNum).padStart(2,'0')}  ${slip.weekday}`,540,166);
    const stickPillText=`第 ${f.stickNumber} 籤${f.ganzhi?' · '+f.ganzhi:''}${f.element?' · '+f.element:''}`;
    ctx.font='700 22px "Noto Sans TC",sans-serif';
    const stickPillW=Math.max(240,Math.ceil(ctx.measureText(stickPillText).width)+52);
    ctx.fillStyle=accentColor+'1a';
    ctx.beginPath();ctx.roundRect(540-stickPillW/2,188,stickPillW,44,22);ctx.fill();
    ctx.strokeStyle=accentColor+'40';ctx.lineWidth=1.5;ctx.stroke();
    ctx.fillStyle=accentColor;
    ctx.fillText(stickPillText,540,218);
    // 4. 朱印方章（左側）+ 詩題 + 典故 + 守護花（右側）
    ctx.fillStyle=accentColor;
    ctx.beginPath();ctx.roundRect(128,266,180,180,32);ctx.fill();
    ctx.strokeStyle='rgba(255,253,248,0.45)';ctx.lineWidth=2.4;
    ctx.beginPath();ctx.roundRect(142,280,152,152,24);ctx.stroke();
    ctx.fillStyle='#fffdf8';ctx.font='700 62px Georgia,"Noto Serif TC",serif';
    ctx.fillText(f.level,218,360);
    ctx.fillStyle='rgba(255,253,248,0.88)';ctx.font='600 22px "Noto Sans TC",sans-serif';
    ctx.fillText(f.rankLabel||'平安籤',218,408);

    ctx.textAlign='left';
    ctx.fillStyle='#241d15';ctx.font='700 40px "Noto Serif TC","Noto Sans TC",serif';
    ctx.fillText(f.headline||f.tagline||'',340,326);
    if(f.allusion){
      const alText=`典故：${f.allusion}`;
      ctx.font='600 23px "Noto Sans TC",sans-serif';
      const alW=Math.ceil(ctx.measureText(alText).width)+36;
      ctx.fillStyle='#efe7d8';ctx.beginPath();ctx.roundRect(340,350,alW,42,10);ctx.fill();
      ctx.strokeStyle='#dfd3bc';ctx.lineWidth=1.4;ctx.stroke();
      ctx.fillStyle='#5c5040';ctx.fillText(alText,358,379);
    }
    ctx.fillStyle=meta.accent||'#3e6b5e';ctx.font='600 22px "Noto Sans TC",sans-serif';
    ctx.fillText(`守護花：${slip.plantName} · ${slip.flowerLanguage}`,340,428);

    // 5. 古風「詩曰」框
    const py=478;
    ctx.fillStyle='#fcf8f0';ctx.beginPath();ctx.roundRect(128,py,824,154,22);ctx.fill();
    ctx.strokeStyle='#dfd3bc';ctx.lineWidth=1.6;ctx.stroke();
    ctx.strokeStyle=accentColor;ctx.lineWidth=2;
    ctx.beginPath();ctx.roundRect(156,py+38,40,78,8);ctx.stroke();
    ctx.fillStyle=accentColor;ctx.textAlign='center';ctx.font='700 22px "Noto Serif TC",serif';
    ctx.fillText('詩',176,py+69);ctx.fillText('曰',176,py+102);
    const poemFont='700 31px "Noto Serif TC","Noto Sans TC",serif';
    const poemRaw=f.poem||slip.quote||'';
    const poemLines=splitTemplePoemLines(poemRaw).flatMap(l=>wrapLines(l,690,poemFont)).slice(0,2);
    ctx.fillStyle='#2b2218';ctx.font=poemFont;
    poemLines.forEach((line,idx)=>ctx.fillText(line,576,py+64+idx*52));

    // 6. 聖意・解曰
    const sy=py+178;
    const interpLines=wrapLines(f.interpretation||f.tagline||'',752,'500 24px "Noto Sans TC",sans-serif').slice(0,4);
    const sh=76+interpLines.length*38;
    ctx.fillStyle='rgba(255,255,255,0.88)';ctx.beginPath();ctx.roundRect(128,sy,824,sh,22);ctx.fill();
    ctx.strokeStyle='#e6dbc7';ctx.lineWidth=1.4;ctx.stroke();
    ctx.textAlign='left';
    ctx.fillStyle=accentColor;ctx.fillRect(156,sy+26,6,22);
    ctx.font='700 22px "Noto Sans TC",sans-serif';ctx.fillText('聖意・解曰',172,sy+45);
    ctx.fillStyle='#3f362c';ctx.font='500 24px "Noto Sans TC",sans-serif';
    interpLines.forEach((line,idx)=>ctx.fillText(line,156,sy+86+idx*38));

    // 7. 幸運三欄速覽
    const ly=sy+sh+22;
    ctx.fillStyle='#f5eee1';ctx.beginPath();ctx.roundRect(128,ly,824,114,22);ctx.fill();
    ctx.strokeStyle='#e2d6c0';ctx.lineWidth=1.4;ctx.stroke();
    ctx.textAlign='center';
    const cols=[
      {x:265,l:'幸運數字',v:(slip.luckyNumbers||[]).join(' · '),c:accentColor,f:'700 32px Georgia,serif'},
      {x:540,l:'幸運色',v:slip.luckyColor?.name||'青瓷綠',c:'#2b2620',f:'700 26px "Noto Sans TC",sans-serif',sw:slip.luckyColor?.hex||'#5c8a78'},
      {x:815,l:'吉時・方位',v:`${(slip.luckyTime||'').replace(/^\S+\s*/,'')} ${slip.luckyDirection||''}`,c:'#2b2620',f:'600 23px "Noto Sans TC",sans-serif'}
    ];
    cols.forEach((col,i)=>{
      if(i>0){ctx.strokeStyle='#ded1ba';ctx.beginPath();ctx.moveTo(128+275*i,ly+22);ctx.lineTo(128+275*i,ly+92);ctx.stroke();}
      ctx.fillStyle='#7c705f';ctx.font='600 19px "Noto Sans TC",sans-serif';ctx.fillText(col.l,col.x,ly+40);
      ctx.fillStyle=col.c;ctx.font=col.f;
      if(col.sw){ctx.fillText(col.v,col.x+14,ly+84);ctx.fillStyle=col.sw;ctx.beginPath();ctx.arc(col.x-52,ly+76,9,0,Math.PI*2);ctx.fill();}
      else ctx.fillText(col.v,col.x,ly+84);
    });

    // 8. 6 大面向傳統解曰（2×3 矩陣）
    const ay=ly+136;
    const isGrid=(slip.aspects||[]).length>=4;
    const rows=isGrid?Math.ceil((slip.aspects||[]).length/2):(slip.aspects||[]).length;
    const boxH=isGrid?70+rows*104:70+rows*82;
    ctx.fillStyle='rgba(255,255,255,0.9)';ctx.beginPath();ctx.roundRect(128,ay,824,boxH,22);ctx.fill();
    ctx.strokeStyle='#e6dbc7';ctx.lineWidth=1.4;ctx.stroke();
    ctx.textAlign='left';
    ctx.fillStyle=accentColor;ctx.fillRect(156,ay+24,6,22);
    ctx.font='700 22px "Noto Sans TC",sans-serif';ctx.fillText('各項指引（傳統解曰）',172,ay+43);
    if(isGrid){
      (slip.aspects||[]).slice(0,6).forEach((a,idx)=>{
        const col=idx%2, row=Math.floor(idx/2);
        const gx=156+col*392, gy=ay+66+row*102;
        ctx.fillStyle='#faf6ee';ctx.beginPath();ctx.roundRect(gx,gy,376,90,14);ctx.fill();
        ctx.strokeStyle='#e9dfcd';ctx.lineWidth=1.2;ctx.stroke();
        ctx.fillStyle='#2b231a';ctx.font='700 23px "Noto Sans TC",sans-serif';ctx.fillText(a.label,gx+16,gy+34);
        if(a.tag){
          ctx.font='700 18px "Noto Sans TC",sans-serif';
          const tw=Math.ceil(ctx.measureText(a.tag).width)+22;
          ctx.fillStyle=accentColor+'16';ctx.beginPath();ctx.roundRect(gx+360-tw,gy+12,tw,30,15);ctx.fill();
          ctx.fillStyle=accentColor;ctx.textAlign='center';ctx.fillText(a.tag,gx+360-tw/2,gy+34);ctx.textAlign='left';
        }
        ctx.fillStyle='#564b3e';ctx.font='500 21px "Noto Sans TC",sans-serif';
        const nl=wrapLines(a.note,344,'500 21px "Noto Sans TC",sans-serif').slice(0,1)[0]||'';
        ctx.fillText(nl,gx+16,gy+69);
      });
    } else {
      let aRowY=ay+84;
      (slip.aspects||[]).forEach((a,i)=>{
        if(i>0){ctx.strokeStyle='#efe8dc';ctx.beginPath();ctx.moveTo(156,aRowY-26);ctx.lineTo(924,aRowY-26);ctx.stroke();}
        ctx.fillStyle='#2b2620';ctx.font='700 23px "Noto Sans TC",sans-serif';ctx.fillText(a.label,156,aRowY);
        ctx.fillStyle='#5c5448';ctx.font='500 21px "Noto Sans TC",sans-serif';ctx.fillText(a.note,156,aRowY+32);
        aRowY+=80;
      });
    }

    // 9. 雙欄 宜 / 忌（緊扣籤意）
    const by=ay+boxH+22;
    const bh=168;
    ctx.fillStyle='#ffffff';ctx.beginPath();ctx.roundRect(128,by,400,bh,20);ctx.fill();ctx.strokeStyle='#e6dbc7';ctx.stroke();
    ctx.fillStyle='#ffffff';ctx.beginPath();ctx.roundRect(552,by,400,bh,20);ctx.fill();ctx.strokeStyle='#e6dbc7';ctx.stroke();
    ctx.fillStyle='#2f6653';ctx.font='700 23px "Noto Sans TC",sans-serif';ctx.fillText('宜',158,by+40);
    ctx.fillStyle='#3f362c';let y1=by+76;
    for(const line of (slip.doList||[]).slice(0,2)){for(const wl of wrapLines(`· ${line}`,344,'500 20px "Noto Sans TC",sans-serif').slice(0,2)){ctx.fillText(wl,158,y1);y1+=28;}y1+=4;}
    ctx.fillStyle='#9f3e32';ctx.font='700 23px "Noto Sans TC",sans-serif';ctx.fillText('忌',582,by+40);
    ctx.fillStyle='#453e37';let y2=by+76;
    for(const line of (slip.avoidList||[]).slice(0,2)){for(const wl of wrapLines(`· ${line}`,344,'500 20px "Noto Sans TC",sans-serif').slice(0,2)){ctx.fillText(wl,582,y2);y2+=28;}y2+=4;}

    // 10. 幸運陪伴物
    const cy=Math.min(1636,by+bh+22);
    ctx.fillStyle=accentColor+'14';ctx.beginPath();ctx.roundRect(128,cy,824,96,20);ctx.fill();
    ctx.strokeStyle=accentColor+'38';ctx.stroke();
    ctx.fillStyle=accentColor;ctx.font='700 19px "Noto Sans TC",sans-serif';ctx.fillText('今日幸運陪伴物',158,cy+35);
    ctx.fillStyle='#2b2620';ctx.font='700 26px "Noto Sans TC",sans-serif';
    ctx.fillText(slip.luckyItem?`${slip.luckyItem.name}（陪伴 ${slip.luckyItem.elapsedDays} 天）`:'把身邊每一樣物品都好好照顧',158,cy+72);

    // 11. 刊尾署名
    ctx.textAlign='center';
    ctx.fillStyle='#8c7f6c';ctx.font='600 21px Georgia,"Noto Sans TC",sans-serif';
    ctx.fillText('花間時光  ·  把日子，照顧好。',540,1780);
    return canvas;
  }
  function canvasToPngBlob(canvas) {
    return new Promise(resolve=>{
      if(typeof canvas.toBlob==='function'){
        canvas.toBlob(blob=>{
          if(blob){resolve(blob);return;}
          try{
            const dataUrl=canvas.toDataURL('image/png');
            const bin=atob(dataUrl.split(',')[1]||'');
            const arr=new Uint8Array(bin.length);
            for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);
            resolve(new Blob([arr],{type:'image/png'}));
          }catch{resolve(null);}
        },'image/png');
        return;
      }
      try{
        const dataUrl=canvas.toDataURL('image/png');
        const bin=atob(dataUrl.split(',')[1]||'');
        const arr=new Uint8Array(bin.length);
        for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);
        resolve(new Blob([arr],{type:'image/png'}));
      }catch{resolve(null);}
    });
  }
  function isIosMobile() {
    const ua=navigator.userAgent||'';
    return /iPhone|iPad|iPod/i.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  }
  function triggerBlobDownload(blob, dataUrl, fileName) {
    const useBlob=blob&&typeof URL.createObjectURL==='function';
    const url=useBlob?URL.createObjectURL(blob):dataUrl;
    const link=document.createElement('a');
    link.href=url;
    link.download=fileName;
    link.rel='noopener';
    link.style.display='none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    if(useBlob)setTimeout(()=>URL.revokeObjectURL(url),10000);
  }
  function openPosterImagePreview({dataUrl,blob,fileName,shareTitle,shareText,fallbackCopyText,hint}) {
    document.getElementById('posterImagePreviewOverlay')?.remove();
    const overlay=document.createElement('div');
    overlay.id='posterImagePreviewOverlay';
    overlay.style.cssText='position:fixed;inset:0;z-index:2147483640;background:rgba(12,13,16,.92);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:20px;box-sizing:border-box;';
    const tip=document.createElement('p');
    tip.textContent=hint||'長按下方圖片即可「複製圖片」或「儲存至相簿」';
    tip.style.cssText='margin:0;color:#f4f5f7;font-size:14px;font-weight:600;text-align:center;';
    const img=document.createElement('img');
    img.src=dataUrl;
    img.alt=shareTitle||'今日運勢籤';
    img.style.cssText='max-width:min(86vw,340px);max-height:66vh;border-radius:18px;box-shadow:0 16px 40px rgba(0,0,0,.45);-webkit-touch-callout:default;-webkit-user-select:auto;user-select:auto;pointer-events:auto;';
    const actions=document.createElement('div');
    actions.style.cssText='display:flex;flex-wrap:wrap;gap:8px;justify-content:center;';
    const makeBtn=(label,primary,onClick)=>{
      const b=document.createElement('button');
      b.type='button';
      b.className=`app-btn ${primary?'app-btn-primary':'app-btn-secondary'} app-btn-pill`;
      b.textContent=label;
      b.onclick=onClick;
      return b;
    };
    const plugin=getWidgetPlugin();
    const canNativeShare=!!(plugin&&typeof plugin.shareImage==='function');
    const canWebShare=!!(navigator.share&&navigator.canShare);
    if(canNativeShare||canWebShare){
      actions.appendChild(makeBtn('系統分享／存相簿',true,async()=>{
        try{
          if(canNativeShare){await plugin.shareImage({dataUrl,fileName,title:shareTitle,text:shareText});return;}
          if(blob){
            const file=new File([blob],fileName,{type:'image/png'});
            if(navigator.canShare({files:[file]})){await navigator.share({files:[file],title:shareTitle,text:shareText});return;}
          }
          app.toast('此裝置不支援系統圖片分享，請直接長按上方圖片');
        }catch(e){if(e?.name!=='AbortError')app.toast('請直接長按上方圖片儲存或複製');}
      }));
    }
    if(fallbackCopyText&&navigator.clipboard?.writeText){
      actions.appendChild(makeBtn('複製文字版',false,async()=>{
        try{await navigator.clipboard.writeText(fallbackCopyText);app.toast('已複製運勢文字');}
        catch{app.toast('無法存取剪貼簿，請長按上方圖片');}
      }));
    }
    actions.appendChild(makeBtn('關閉',false,()=>overlay.remove()));
    overlay.addEventListener('click',e=>{if(e.target===overlay)overlay.remove();});
    overlay.append(tip,img,actions);
    document.body.appendChild(overlay);
  }
  async function copyDailySlipImage(slip) {
    try {
      const canvas=buildFortunePosterCanvas(slip);
      const fileName=`今日運勢籤_${slip.date}.png`;
      const dataUrl=canvas.toDataURL('image/png');
      const stickLabel=`第 ${slip.fortune?.stickNumber||1} 籤${slip.fortune?.ganzhi?'・'+slip.fortune.ganzhi:''}`;
      const summary=`【今日運勢：${slip.fortune?.level||'吉'}（${stickLabel}）】\n${slip.fortune?.tagline||''}\n幸運數字：${(slip.luckyNumbers||[]).join('、')}｜幸運色：${slip.luckyColor?.name||''}\n${splitTemplePoemLines(slip.fortune?.poem||slip.quote).join('\n')}`;
      const plugin=getWidgetPlugin();
      if(plugin&&typeof plugin.copyImageToClipboard==='function'){
        try {
          await plugin.copyImageToClipboard({dataUrl,fileName});
          app.toast('已複製運勢圖片，可直接貼上分享');
          return;
        } catch {}
      }
      if(navigator.clipboard&&typeof window.ClipboardItem==='function'){
        try {
          const blobPromise=canvasToPngBlob(canvas).then(b=>{if(!b)throw new Error('empty');return b;});
          await navigator.clipboard.write([new window.ClipboardItem({'image/png':blobPromise})]);
          app.toast('已複製運勢圖片，可直接貼上分享');
          return;
        } catch {
          try {
            const blob=await canvasToPngBlob(canvas);
            if(blob){
              await navigator.clipboard.write([new window.ClipboardItem({'image/png':blob})]);
              app.toast('已複製運勢圖片，可直接貼上分享');
              return;
            }
          } catch {}
        }
      }
      const blob=await canvasToPngBlob(canvas);
      openPosterImagePreview({
        dataUrl,blob,fileName,
        shareTitle:`今日運勢：${slip.fortune?.level||'吉'}`,
        shareText:`${slip.date} 今日抽到「${slip.fortune?.level||'吉'}」`,
        fallbackCopyText:summary,
        hint:'此瀏覽器限制直接寫入圖片剪貼簿，請長按下方圖片選擇「複製」'
      });
    } catch {
      app.toast('無法產生運勢圖片，請稍後再試');
    }
  }
  async function shareOrDownloadDailySlip(slip) {
    try {
      const canvas=buildFortunePosterCanvas(slip);
      const fileName=`今日運勢籤_${slip.date}.png`;
      const dataUrl=canvas.toDataURL('image/png');
      const shareTitle=`今日運勢：${slip.fortune?.level||'吉'}`;
      const shareText=`${slip.date} 今日抽到「${slip.fortune?.level||'吉'}」· 幸運數字 ${(slip.luckyNumbers||[]).join('、')}`;
      const plugin=getWidgetPlugin();
      if(plugin&&typeof plugin.shareImage==='function'){
        try {
          await plugin.shareImage({dataUrl,fileName,title:shareTitle,text:shareText});
          return;
        } catch {}
      }
      const blob=await canvasToPngBlob(canvas);
      if(blob&&navigator.share&&navigator.canShare){
        try {
          const file=new File([blob],fileName,{type:'image/png'});
          if(navigator.canShare({files:[file]})){
            await navigator.share({files:[file],title:shareTitle,text:shareText});
            return;
          }
        } catch(err) {
          if(err?.name==='AbortError')return;
        }
      }
      if(plugin&&typeof plugin.saveImageToGallery==='function'){
        try {
          await plugin.saveImageToGallery({dataUrl,fileName});
          app.toast('已儲存運勢圖片至手機相簿（Pictures/花間時光）');
          return;
        } catch {}
      }
      if(isIosMobile()){
        openPosterImagePreview({
          dataUrl,blob,fileName,shareTitle,shareText,
          hint:'請長按下方圖片並選擇「儲存至照片」'
        });
        return;
      }
      triggerBlobDownload(blob,dataUrl,fileName);
      app.toast('已下載 9:16 運勢圖片');
    } catch(err) {
      if(err?.name==='AbortError')return;
      app.toast('無法匯出運勢圖片，請稍後再試');
    }
  }
  function renderDailySlipResult(slip, slips, justDrawn = false) {
    const meta=B.getSpeciesMeta(slip.plantId||slip.plantName);
    const f=slip.fortune||{level:'吉',rankLabel:'吉慶籤',badgeColor:'#4e7c64',tagline:'',stickNumber:1};
    const isGrid=(slip.aspects||[]).length>=4;
    const aspectsHtml=isGrid
      ? `<div class="fortune-pro-section"><div class="fortune-pro-sec-head">各項指引（傳統解曰）</div><div class="fortune-aspects-grid">${(slip.aspects||[]).slice(0,6).map(a=>`<div class="fortune-asp-cell"><div class="fortune-asp-top"><span class="fortune-asp-name">${esc(a.label)}</span>${a.tag?`<span class="fortune-asp-tag">${esc(a.tag)}</span>`:''}</div><div class="fortune-asp-note">${esc(a.note)}</div></div>`).join('')}</div></div>`
      : `<div class="fortune-aspects-box">${(slip.aspects||[]).map(a=>`<div class="fortune-aspect-row"><div class="fortune-aspect-head"><span>${esc(a.label)}</span><span class="fortune-dots" aria-label="${a.score} 分（滿分 5 分）">${[1,2,3,4,5].map(i=>`<i class="${i<=a.score?'on':''}"></i>`).join('')}</span></div><p>${esc(a.note)}</p></div>`).join('')}</div>`;
    const luckyHtml=slip.luckyItem
      ? `<div class="slip-lucky-strip"><div class="slip-lucky-strip-copy"><span class="sls-tag">幸運物</span><strong>${esc(slip.luckyItem.name)}</strong><span class="sls-sub">陪伴 ${slip.luckyItem.elapsedDays} 天</span></div><button type="button" class="slip-lucky-open" id="btnSlipOpenLucky">查看</button></div>`
      : '';
    const doListItems=(slip.doList||[]).slice(0,2).map(d=>`<li>${esc(d)}</li>`).join('');
    const avoidListItems=(slip.avoidList||[]).slice(0,2).map(a=>`<li>${esc(a)}</li>`).join('');
    const poemHtml=splitTemplePoemLines(f.poem||slip.quote).map(esc).join('<br>');
    const stickPillText=`第 ${f.stickNumber} 籤${f.ganzhi?` · ${esc(f.ganzhi)}`:''}${f.element?` · ${esc(f.element)}`:''}`;
    const allusionHtml=f.allusion?`<div class="fortune-allusion-chip">典故：<b>${esc(f.allusion)}</b></div>`:'';
    const interpHtml=f.interpretation?`<div class="fortune-pro-section"><div class="fortune-pro-sec-head">聖意・解曰</div><p class="fortune-interp-text">${esc(f.interpretation)}</p></div>`:'';
    open('今日運勢籤',`<div class="paper-slip-card is-editorial is-pro-slip ${justDrawn?'is-just-drawn':''}" style="--slip-accent:${esc(meta.accent)};--slip-bloom:${esc(meta.bloomColor)};--fortune-color:${esc(f.badgeColor)}"><div class="paper-slip-inner"><div class="fortune-pro-topbar"><span>${slip.year}.${String(slip.monthNum).padStart(2,'0')}.${String(slip.dayNum).padStart(2,'0')} ${esc(slip.weekday)}</span><span class="fortune-stick-no">${stickPillText}</span></div><div class="fortune-compact-hero"><div class="fortune-seal-box"><span class="fortune-seal-level">${esc(f.level)}</span>${f.rankLabel?`<span class="fortune-seal-sub">${esc(f.rankLabel)}</span>`:''}</div><div class="fortune-hero-mid"><p class="fortune-tagline">${esc(f.headline||f.tagline)}</p>${allusionHtml}<div class="fortune-flower-caption">守護花：<strong>${esc(slip.plantName)}</strong> · ${esc(slip.flowerLanguage)}</div></div></div><div class="fortune-poem-frame"><span class="fortune-poem-stamp" aria-hidden="true">詩曰</span><p class="fortune-poem-lines">${poemHtml}</p></div>${interpHtml}<div class="fortune-lucky-grid"><div class="fortune-lucky-cell"><span class="flc-label">幸運數字</span><strong class="flc-value flc-num">${esc((slip.luckyNumbers||[]).join(' · '))}</strong></div><div class="fortune-lucky-cell"><span class="flc-label">幸運色</span><strong class="flc-value"><i class="flc-swatch" style="background:${esc(slip.luckyColor?.hex||'#5c8a78')}"></i>${esc(slip.luckyColor?.name||'青瓷綠')}</strong></div><div class="fortune-lucky-cell"><span class="flc-label">吉時・方位</span><strong class="flc-value flc-small">${esc((slip.luckyTime||'').replace(/^\S+\s*/,''))} ${esc(slip.luckyDirection||'')}</strong></div></div>${aspectsHtml}<div class="paper-slip-almanac is-two-col is-pro-almanac"><div class="slip-col-pro"><span class="slip-badge-pill is-do">宜</span><ul class="slip-pro-list">${doListItems}</ul></div><div class="slip-col-pro"><span class="slip-badge-pill is-avoid">忌</span><ul class="slip-pro-list">${avoidListItems}</ul></div></div>${luckyHtml}<div class="fortune-pro-footer">花間時光 · 把日子，照顧好。</div></div></div><div class="fortune-action-row"><button type="button" class="fortune-share-primary" id="btnShareSlipNative">分享 / 下載</button>${button('btnCopySlipImg','複製圖片')}${button('btnReplayFortuneDraw','重播')}${button('btnOpenSlipWall',`日籤牆(${slips.length})`)}</div>`,'dailySlip');
    $('btnShareSlipNative').onclick=()=>shareOrDownloadDailySlip(slip);
    $('btnCopySlipImg').onclick=()=>copyDailySlipImage(slip);
    $('btnReplayFortuneDraw').onclick=()=>openDailySlip(false,true);
    $('btnOpenSlipWall').onclick=()=>openDailySlip(true,false);
    if($('btnSlipOpenLucky')&&slip.luckyItem?.id){
      $('btnSlipOpenLucky').onclick=()=>{dialog.close();app.openLocalSheet?.(slip.luckyItem.id);};
    }
  }
  function openDailySlip(showWall = false, forceAnimate = false) {
    if(!B||typeof B.generateDailySlip!=='function')return;
    clearFortuneTimers();
    const state=loadBotanicalState(), today=app.today();
    const slip=B.generateDailySlip(state,app.data().items,today,new Date());
    const existingSlips=loadDailySlips();
    const alreadyDrawn=existingSlips.some(s=>s.date===today);

    if(showWall){
      const slips=B.upsertDailySlip(existingSlips,slip);
      saveDailySlips(slips);
      const wallCards=slips.map(s=>{
        const stickBadge=s.stickNumber?`第 ${s.stickNumber} 籤${s.ganzhi?`・${esc(s.ganzhi)}`:''} · `:'';
        const wallPoemHtml=splitTemplePoemLines(s.quote).map(esc).join('<br>');
        return `<div class="slip-wall-item"><div class="slip-wall-art">${B.renderFlowerPortraitSvg(s.plantId||'eucalyptus')}</div><div class="slip-wall-body"><div class="slip-wall-head"><strong>${esc(s.date)} ${esc(s.weekday)}</strong><span class="slip-wall-fortune" style="--wf-color:${esc(s.fortuneColor||'#4e7c64')}">${esc(s.fortuneLevel||'吉')}</span></div><div class="slip-wall-meta">${stickBadge}${esc(s.plantName)}${s.luckyNumbers?.length?` · 幸運數 ${esc(s.luckyNumbers.join(' / '))}`:''}</div>${s.luckyName?`<div class="slip-wall-lucky">幸運陪伴物：${esc(s.luckyName)}</div>`:''}<p class="slip-wall-quote">${wallPoemHtml}</p></div></div>`;
      }).join('');
      open('生活日籤牆',`<p class="slip-wall-sub">已收藏最近 ${slips.length} 張每日運勢籤（最多保留 30 天）</p><div class="slip-wall-list">${wallCards||'<p class="board-empty-hint">尚無抽籤紀錄</p>'}</div><div class="feature-actions">${button('btnBackToTodaySlip','回到今日運勢籤')}</div>`,'dailySlipWall');
      $('btnBackToTodaySlip').onclick=()=>openDailySlip(false,false);
      return;
    }

    if(!alreadyDrawn||forceAnimate){
      const meta=B.getSpeciesMeta(slip.plantId||slip.plantName);
      const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
      open('今日抽籤',`<div class="fortune-draw-stage is-shaking" id="fortuneDrawStage" style="--slip-accent:${esc(meta.accent)};--slip-bloom:${esc(meta.bloomColor)}"><span class="fortune-ritual-halo" aria-hidden="true"></span><span class="fortune-sparks" aria-hidden="true"><i class="fs1"></i><i class="fs2"></i><i class="fs3"></i><i class="fs4"></i><i class="fs5"></i><i class="fs6"></i><i class="fs7"></i><i class="fs8"></i><i class="fs9"></i><i class="fs10"></i><i class="fs11"></i><i class="fs12"></i></span>${renderFortuneTubeSvg(meta)}<p class="fortune-draw-status" id="fortuneDrawStatus">正在搖動籤筒，替你抽出今日運勢…</p><button type="button" class="fortune-skip-btn" id="btnSkipFortuneDraw">立即揭曉</button></div>`,'dailySlipDraw');
      if(!reduced)playFortuneShakeSound();
      if(navigator.vibrate)try{navigator.vibrate([12,45,14,45,18]);}catch{}
      let revealed=false;
      const finishReveal=()=>{
        if(revealed)return;
        if((!dialog.open&&!dialog.hasAttribute('open'))||dialogPurpose!=='dailySlipDraw')return;
        revealed=true;
        clearFortuneTimers();
        try{playFortuneRevealSound();}catch{}
        let nextSlips=existingSlips;
        try{
          nextSlips=B.upsertDailySlip(loadDailySlips(),slip);
          saveDailySlips(nextSlips);
        }catch{
          try{nextSlips=B.upsertDailySlip(existingSlips,slip);}catch{}
        }
        let bonusMsg='';
        try{
          if(!alreadyDrawn&&typeof B.grantFortuneWaterBonus==='function'){
            const curState=loadBotanicalState();
            const bonus=B.grantFortuneWaterBonus(curState,today);
            if(bonus.granted){
              saveBotanicalState(bonus.state);
              bonusMsg=bonus.message||'';
            }
          }
        }catch{}
        renderDailySlipResult(slip,nextSlips,true);
        try{renderBotanical();}catch{}
        if(bonusMsg)setTimeout(()=>app.toast(bonusMsg),420);
      };
      $('btnSkipFortuneDraw').onclick=finishReveal;
      $('fortuneDrawStage').onclick=e=>{if(e.target.id!=='btnSkipFortuneDraw')finishReveal();};
      if(reduced){
        fortuneDrawTimers.push(setTimeout(finishReveal,260));
      } else {
        fortuneDrawTimers.push(setTimeout(()=>{
          if(revealed)return;
          const stage=$('fortuneDrawStage'), status=$('fortuneDrawStatus');
          if(!stage||(!dialog.open&&!dialog.hasAttribute('open'))||dialogPurpose!=='dailySlipDraw')return;
          stage.classList.remove('is-shaking');
          stage.classList.add('is-rising');
          if(status)status.textContent=`抽出第 ${slip.fortune.stickNumber} 籤，展開今日運勢…`;
          const rays=stage.querySelector('.ft-aura-rays');
          if(rays){
            rays.addEventListener('animationend',()=>{
              if(!revealed)fortuneDrawTimers.push(setTimeout(finishReveal,120));
            },{once:true});
          }
          try{playFortuneRiseSound();}catch{}
          if(navigator.vibrate)try{navigator.vibrate(22);}catch{}
        },1150));
        fortuneDrawTimers.push(setTimeout(finishReveal,2000));
        fortuneDrawTimers.push(setTimeout(finishReveal,2550));
      }
      return;
    }

    const slips=B.upsertDailySlip(existingSlips,slip);
    saveDailySlips(slips);
    renderBotanical();
    renderDailySlipResult(slip,slips,false);
  }
  dialog.addEventListener('close',clearFortuneTimers);
  if($('btnDailySlip'))$('btnDailySlip').onclick=()=>openDailySlip(false,false);

  // ==========================================
  // 4. 物盡其用：卡片快速打卡 (+1)、單次成本、長情里程碑與惜物暖陽加成
  // ==========================================
  function awardCareSunlight(reason) {
    if(!B||typeof B.recordCareSunlight!=='function')return null;
    const state=loadBotanicalState(), today=app.today();
    const before=B.describeView(state,today);
    const res=B.recordCareSunlight(state,today,reason);
    if(res.triggered){
      saveBotanicalState(res.state);
      const after=B.describeView(res.state,today);
      const growFrom=after.speciesId===before.speciesId?before.days:-1;
      renderBotanical(growFrom);
      if(res.bonusGrowth){
        playVisitorChimeSound();
        triggerWaterSplashEffect(true);
      }
      if(res.message)setTimeout(()=>app.toast(res.message),350);
    }
    return res;
  }
  function onItemArchived(archiveEntry) {
    if(!archiveEntry)return;
    const today=app.today();
    const onTime=!archiveEntry.endDate||archiveEntry.endDate>=today;
    if(onTime)awardCareSunlight(`期限內用完「${archiveEntry.name||'物品'}」`);
    syncAndroidWidget();
  }
  function logItemUsage(itemId) {
    const item=app.data().items.find(it=>it.id===itemId);
    if(!item)return false;
    const today=app.today(), ym=today.slice(0,7);
    item.usageCount=(Number.isInteger(item.usageCount)&&item.usageCount>0?item.usageCount:0)+1;
    item.lastUsedDate=today;
    if(!item.usageByMonth||typeof item.usageByMonth!=='object')item.usageByMonth={};
    item.usageByMonth[ym]=(Number.isInteger(item.usageByMonth[ym])?item.usageByMonth[ym]:0)+1;
    item.updatedAt=Date.now();
    app.save();
    app.render();
    const price=typeof item.price==='number'&&Number.isFinite(item.price)&&item.price>0?item.price:0;
    const costNote=price>0?`・每次約 $${Math.round(price/item.usageCount)}`:'';
    if(navigator.vibrate)try{navigator.vibrate(12);}catch{}
    const hitMilestone=[10,30,100].includes(item.usageCount);
    if(hitMilestone){
      playVisitorChimeSound();
      app.toast(`達成里程碑！「${item.name}」累計使用滿 ${item.usageCount} 次${costNote}`);
    } else {
      app.toast(`已記錄使用「${item.name}」（累計 ${item.usageCount} 次${costNote}）`);
    }
    awardCareSunlight(`完成「${item.name}」物盡其用打卡`);
    renderBotanical();
    return true;
  }
  function decorateCard(card, item) {
    if(!card||!item||item.usageState==='pending')return;
    const uses=Number.isInteger(item.usageCount)&&item.usageCount>0?item.usageCount:0;
    const price=typeof item.price==='number'&&Number.isFinite(item.price)&&item.price>0?item.price:0;
    const milestone=B&&typeof B.getItemMilestone==='function'?B.getItemMilestone(item,app.today()):null;
    if(!item.trackUsage&&uses===0&&price===0&&!milestone)return;
    const summary=card.querySelector('.card-summary');if(!summary)return;
    summary.querySelector('.card-usage-row')?.remove();
    const row=document.createElement('div');row.className='card-usage-row';
    const left=document.createElement('div');left.className='card-usage-left';
    if(milestone){
      const chip=document.createElement('span');
      chip.className=`card-milestone-chip is-${milestone.tier}`;
      chip.textContent=milestone.label;
      chip.title=milestone.detail;
      left.append(chip);
    }
    if(item.trackUsage||uses>0||price>0){
      const info=document.createElement('span');info.className='card-usage-meta';
      if(uses>0&&price>0)info.textContent=`已用 ${uses} 次・每次 $${Math.round(price/uses)}`;
      else if(uses>0)info.textContent=`已用 ${uses} 次`;
      else if(price>0)info.textContent=`購入 $${Math.round(price)}・待打卡`;
      else info.textContent='尚未打卡';
      left.append(info);
    }
    row.append(left);
    if(item.trackUsage){
      const plus=document.createElement('button');
      plus.type='button';
      plus.className='card-usage-plus-btn'+(item.lastUsedDate===app.today()?' is-used-today':'');
      plus.textContent='+1';
      plus.setAttribute('aria-label',`記錄今日使用 ${item.name}`);
      plus.title='記錄今日使用 (+1)';
      const stop=e=>{e.stopPropagation();};
      plus.addEventListener('pointerdown',stop);
      plus.addEventListener('touchstart',stop,{passive:true});
      plus.addEventListener('click',e=>{e.stopPropagation();e.preventDefault();logItemUsage(item.id);});
      row.append(plus);
    }
    const metricMain=summary.querySelector('.card-metric-main');
    if(metricMain)summary.insertBefore(row,metricMain);
    else summary.append(row);
  }
  if($('btnSheetUseToday'))$('btnSheetUseToday').onclick=()=>{
    if(app.sheetScope()!=='local')return;
    const id=app.activeId();if(!id)return;
    if(logItemUsage(id)){
      const item=app.data().items.find(it=>it.id===id);
      if(item)sheet(item);
    }
  };

  // ==========================================
  // 4B. 月度惜物生活誌（Monthly Digest ＋ 9:16 社群分享圖卡）
  // ==========================================
  function shiftMonthStr(monthStr, delta) {
    const [y,m]=String(monthStr||app.today().slice(0,7)).split('-').map(Number);
    const d=new Date(Date.UTC(y,(m-1)+delta,1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}`;
  }
  function buildMonthlyDigestPosterCanvas(digest) {
    const canvas=document.createElement('canvas');
    canvas.width=1080;canvas.height=1920;
    const ctx=canvas.getContext('2d');
    const bg=ctx.createLinearGradient(0,0,1080,1920);
    bg.addColorStop(0,'#f8f4ec');bg.addColorStop(0.55,'#f1eadc');bg.addColorStop(1,'#e6dcc8');
    ctx.fillStyle=bg;ctx.fillRect(0,0,1080,1920);
    const halo=ctx.createRadialGradient(840,340,40,840,340,460);
    halo.addColorStop(0,'rgba(92,138,120,0.22)');halo.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=halo;ctx.fillRect(0,0,1080,1920);
    ctx.fillStyle='rgba(255,253,249,0.92)';
    ctx.beginPath();ctx.roundRect(72,110,936,1700,44);ctx.fill();
    ctx.strokeStyle='#d4c8b2';ctx.lineWidth=2.5;ctx.stroke();
    ctx.strokeStyle='rgba(196,176,140,0.45)';ctx.lineWidth=1.4;
    ctx.beginPath();ctx.roundRect(96,134,888,1652,32);ctx.stroke();

    ctx.textAlign='center';
    ctx.fillStyle='#8c8170';ctx.font='600 24px Georgia,"Noto Sans TC",sans-serif';
    ctx.fillText('MONTHLY JOURNAL  ·  月度惜物生活誌',540,214);
    ctx.fillStyle='#2b2620';ctx.font='700 62px "Noto Serif TC","Noto Sans TC",serif';
    ctx.fillText(digest.monthLabel,540,308);
    ctx.fillStyle='#5c7b6e';ctx.font='600 26px "Noto Sans TC",sans-serif';
    ctx.fillText('把每一份日常都妥善安放，時間自會回報豐盈',540,364);

    // 4 大核心指標卡（2x2，依該月份實際資料顯示）
    const kpis=[
      {l:'零浪費達成率',v:digest.zeroWasteRate!=null?`${digest.zeroWasteRate}%`:'—',s:digest.archivedTotalCount>0?`期限內完用 ${digest.archivedOnTimeCount}/${digest.archivedTotalCount} 件`:'該月尚無封存紀錄',c:'#3e6b5e'},
      {l:'估計守住金額',v:digest.savedValue>0?`$${digest.savedValue.toLocaleString()}`:'$0',s:'期限內用完物品價值',c:'#c9882c'},
      {l:'當月物盡其用',v:`${digest.totalUsageCheckins} 次`,s:`當月暖陽加成 ${digest.careSunlightDays} 天`,c:'#c9543c'},
      {l:'當月花園收穫',v:`${digest.bloomedThisMonth.length} 朵`,s:`新訪客 ${digest.visitorsMetCount} 位 · 日籤 ${digest.slipsCount} 張`,c:'#5a7fb8'}
    ];
    kpis.forEach((k,idx)=>{
      const col=idx%2, row=Math.floor(idx/2);
      const x=136+col*418, y=428+row*226;
      ctx.fillStyle='#faf6ee';ctx.beginPath();ctx.roundRect(x,y,390,198,26);ctx.fill();
      ctx.strokeStyle='#e5dccb';ctx.lineWidth=1.4;ctx.stroke();
      ctx.textAlign='left';
      ctx.fillStyle='#786f60';ctx.font='600 23px "Noto Sans TC",sans-serif';ctx.fillText(k.l,x+30,y+50);
      ctx.fillStyle=k.c;ctx.font='700 54px Georgia,"Noto Sans TC",sans-serif';ctx.fillText(k.v,x+30,y+122);
      ctx.fillStyle='#5c5448';ctx.font='500 21px "Noto Sans TC",sans-serif';ctx.fillText(k.s,x+30,y+166);
    });

    // 最高 CP 值好物 Top 3
    const by=908;
    ctx.fillStyle='#ffffff';ctx.beginPath();ctx.roundRect(136,by,808,350,26);ctx.fill();
    ctx.strokeStyle='#ebe3d5';ctx.stroke();
    ctx.textAlign='left';
    ctx.fillStyle='#2b2620';ctx.font='700 28px "Noto Sans TC",sans-serif';
    ctx.fillText(`${digest.monthLabel} 高 CP 值愛用好物`,170,by+56);
    if(digest.bestValueItems.length){
      digest.bestValueItems.forEach((it,i)=>{
        const ry=by+122+i*82;
        if(i>0){ctx.strokeStyle='#efe8dc';ctx.beginPath();ctx.moveTo(170,ry-36);ctx.lineTo(910,ry-36);ctx.stroke();}
        ctx.fillStyle='#c9882c';ctx.font='700 26px Georgia,serif';ctx.fillText(`0${i+1}`,170,ry);
        ctx.fillStyle='#2b2620';ctx.font='700 26px "Noto Sans TC",sans-serif';ctx.fillText(String(it.name).slice(0,16),226,ry);
        ctx.textAlign='right';
        ctx.fillStyle='#3e6b5e';ctx.font='700 25px "Noto Sans TC",sans-serif';ctx.fillText(`每次 $${it.unitCost}（累計 ${it.uses} 次）`,910,ry);
        ctx.textAlign='left';
      });
    } else {
      ctx.fillStyle='#786f60';ctx.font='500 24px "Noto Sans TC",sans-serif';
      ctx.fillText('該月份尚無填寫金額與打卡紀錄的愛用好物',170,by+142);
    }

    // 最長情陪伴物 & 本月花朵紀錄
    const cy=1292;
    ctx.fillStyle='#f7f2e8';ctx.beginPath();ctx.roundRect(136,cy,808,290,26);ctx.fill();
    ctx.strokeStyle='#e5dccb';ctx.stroke();
    ctx.fillStyle='#786f60';ctx.font='600 22px "Noto Sans TC",sans-serif';
    ctx.fillText('當月最長情陪伴物',170,cy+52);
    ctx.fillStyle='#2b2620';ctx.font='700 32px "Noto Sans TC",sans-serif';
    ctx.fillText(digest.longestCompanion?`${digest.longestCompanion.name} · 陪伴達 ${digest.longestCompanion.days} 天`:'該月份尚無陪伴天數紀錄',170,cy+102);
    ctx.strokeStyle='#e2d9c8';ctx.beginPath();ctx.moveTo(170,cy+142);ctx.lineTo(910,cy+142);ctx.stroke();
    ctx.fillStyle='#786f60';ctx.font='600 22px "Noto Sans TC",sans-serif';
    ctx.fillText(`當月盛開花朵（${digest.bloomedThisMonth.length} 朵） · 日籤收藏 ${digest.slipsCount} 張`,170,cy+192);
    ctx.fillStyle='#3e6b5e';ctx.font='600 27px "Noto Serif TC","Noto Sans TC",serif';
    const flowerNames=digest.bloomedThisMonth.length?digest.bloomedThisMonth.slice(0,5).map(f=>f.name).join(' · '):'該月份尚無盛開花朵紀錄';
    ctx.fillText(flowerNames,170,cy+244);

    ctx.textAlign='center';
    ctx.fillStyle='#968c7b';ctx.font='600 22px Georgia,"Noto Sans TC",sans-serif';
    ctx.fillText('花間時光  ·  把日子，照顧好。',540,1736);
    return canvas;
  }
  async function copyDigestImage(digest) {
    try {
      const canvas=buildMonthlyDigestPosterCanvas(digest);
      const fileName=`月度惜物生活誌_${digest.month}.png`;
      const plugin=getWidgetPlugin();
      if(plugin&&typeof plugin.copyImageToClipboard==='function'){
        await plugin.copyImageToClipboard({dataUrl:canvas.toDataURL('image/png'),fileName});
        app.toast('已複製月度生活誌圖片，可直接貼上分享');
        return;
      }
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if(blob&&navigator.clipboard&&typeof window.ClipboardItem==='function'){
        await navigator.clipboard.write([new window.ClipboardItem({'image/png':blob})]);
        app.toast('已複製月度生活誌圖片');
        return;
      }
      app.toast('此瀏覽器不支援複製圖片，請改用「下載圖片」');
    } catch { app.toast('無法複製圖片，請改用「下載圖片」'); }
  }
  async function shareOrDownloadDigest(digest, preferShare = false) {
    try {
      const canvas=buildMonthlyDigestPosterCanvas(digest);
      const fileName=`月度惜物生活誌_${digest.month}.png`;
      const shareTitle=`${digest.monthLabel} 惜物生活誌`;
      const shareText=`${digest.monthLabel} 盛開 ${digest.bloomedThisMonth.length} 朵花・物盡其用 ${digest.totalUsageCheckins} 次`;
      const plugin=getWidgetPlugin();
      if(preferShare&&plugin&&typeof plugin.shareImage==='function'){
        await plugin.shareImage({dataUrl:canvas.toDataURL('image/png'),fileName,title:shareTitle,text:shareText});
        return;
      }
      if(!preferShare&&plugin&&typeof plugin.saveImageToGallery==='function'){
        await plugin.saveImageToGallery({dataUrl:canvas.toDataURL('image/png'),fileName});
        app.toast('已儲存月度生活誌至手機相簿（Pictures/花間時光）');
        return;
      }
      if(preferShare&&navigator.share&&navigator.canShare){
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        if(blob){
          const file=new File([blob],fileName,{type:'image/png'});
          if(navigator.canShare({files:[file]})){
            await navigator.share({files:[file],title:shareTitle,text:shareText});
            return;
          }
        }
      }
      const link=document.createElement('a');
      link.download=fileName;link.href=canvas.toDataURL('image/png');link.click();
      app.toast('已下載 9:16 月度生活誌圖卡');
    } catch(err) {
      if(err?.name==='AbortError')return;
      app.toast('無法匯出月度生活誌，請稍後再試');
    }
  }
  function openMonthlyDigestModal(monthStr = '') {
    if(!B||typeof B.buildMonthlyDigest!=='function')return;
    const today=app.today(), curMonth=today.slice(0,7);
    const targetMonth=monthStr||curMonth;
    const d=app.data();
    const digest=B.buildMonthlyDigest(loadBotanicalState(),d.items,d.archivedItems,loadDailySlips(),targetMonth,today);
    const canWebShare=!!((navigator.share&&navigator.canShare)||typeof getWidgetPlugin()?.shareImage==='function');
    const emptyBanner=!digest.hasRecords
      ? `<p class="botanical-detail-note">${esc(digest.monthLabel)} 尚無封存、打卡、抽籤或開花紀錄。</p>`
      : '';
    const topHtml=digest.bestValueItems.length
      ? digest.bestValueItems.map((it,i)=>`<div class="digest-rank-row"><span class="digest-rank-no">0${i+1}</span><strong class="digest-rank-name">${esc(it.name)}</strong><span class="digest-rank-cost">每次 $${it.unitCost}（累計 ${it.uses} 次）</span></div>`).join('')
      : `<p class="digest-empty-note">${targetMonth===curMonth?'在物品中填寫金額並開啟「物盡其用打卡」，就會自動整理高 CP 值好物排行。':'該月份尚無填寫金額與打卡的紀錄。'}</p>`;
    const flowersHtml=digest.bloomedThisMonth.length
      ? `<div class="digest-flower-chips">${digest.bloomedThisMonth.slice(0,8).map(f=>`<span class="digest-flower-chip"><span class="dfc-art">${B.renderFlowerPortraitSvg(f.id)}</span><span>${esc(f.name)}</span></span>`).join('')}</div>`
      : `<p class="digest-empty-note">${targetMonth===curMonth?'本月尚未收錄新盛開花朵，持續澆水與惜物很快就能解鎖。':'該月份沒有收錄盛開花朵紀錄。'}</p>`;
    const compHtml=digest.longestCompanion
      ? `<div class="digest-companion-strip"><span class="sls-tag">當月最長情陪伴</span><strong>${esc(digest.longestCompanion.name)}</strong><span class="sls-sub">陪伴達 ${digest.longestCompanion.days} 天</span></div>`
      : '';
    open('月度惜物生活誌',`<div class="digest-month-nav"><button type="button" class="digest-nav-btn" id="btnDigestPrev" aria-label="上個月">‹ 上月</button><h3>${esc(digest.monthLabel)}</h3><button type="button" class="digest-nav-btn" id="btnDigestNext" ${targetMonth>=curMonth?'disabled':''} aria-label="下個月">下月 ›</button></div>${emptyBanner}<div class="digest-kpi-grid"><div class="digest-kpi-card"><span class="dk-label">零浪費率</span><strong class="dk-val is-green">${digest.zeroWasteRate!=null?`${digest.zeroWasteRate}%`:'—'}</strong><span class="dk-sub">${digest.archivedTotalCount>0?`期限內用完 ${digest.archivedOnTimeCount}/${digest.archivedTotalCount} 件`:'該月無封存紀錄'}</span></div><div class="digest-kpi-card"><span class="dk-label">守住金額</span><strong class="dk-val is-amber">${digest.savedValue>0?`$${digest.savedValue.toLocaleString()}`:'$0'}</strong><span class="dk-sub">該月準時用完總值</span></div><div class="digest-kpi-card"><span class="dk-label">物盡其用</span><strong class="dk-val is-red">${digest.totalUsageCheckins} 次</strong><span class="dk-sub">當月暖陽加成 ${digest.careSunlightDays} 天</span></div><div class="digest-kpi-card"><span class="dk-label">當月盛開</span><strong class="dk-val is-blue">${digest.bloomedThisMonth.length} 朵</strong><span class="dk-sub">新訪客 ${digest.visitorsMetCount} 位 · 日籤 ${digest.slipsCount} 張</span></div></div><div class="digest-section-box"><h4>高 CP 值愛用好物 Top 3</h4>${topHtml}</div>${compHtml}<div class="digest-section-box"><h4>當月盛開花朵（${digest.bloomedThisMonth.length} 朵）</h4>${flowersHtml}</div><div class="fortune-action-row">${canWebShare?'<button type="button" class="fortune-share-primary" id="btnShareDigestNative">分享月誌</button>':''}${button('btnCopyDigestImg','複製圖片')}${button('btnDownloadDigestPng','下載 9:16 圖卡')}</div>`,'monthlyDigest');
    $('btnDigestPrev').onclick=()=>openMonthlyDigestModal(shiftMonthStr(targetMonth,-1));
    if($('btnDigestNext')&&targetMonth<curMonth)$('btnDigestNext').onclick=()=>openMonthlyDigestModal(shiftMonthStr(targetMonth,1));
    if($('btnShareDigestNative'))$('btnShareDigestNative').onclick=()=>shareOrDownloadDigest(digest,true);
    $('btnCopyDigestImg').onclick=()=>copyDigestImage(digest);
    $('btnDownloadDigestPng').onclick=()=>shareOrDownloadDigest(digest,false);
  }
  if($('rowMonthlyDigest'))$('rowMonthlyDigest').onclick=()=>openMonthlyDigestModal();

  // ==========================================
  // 4C. Android 桌面小工具橋接與預覽（精巧 4x1 縮圖版，快過期排最前）
  // ==========================================
  function getWidgetPlugin() {
    return window.Capacitor?.Plugins?.ExpiryWidget||null;
  }
  async function rasterizeWidgetThumb(item) {
    try {
      const size=96;
      const canvas=document.createElement('canvas');
      canvas.width=size;canvas.height=size;
      const ctx=canvas.getContext('2d');
      if(!ctx)return '';
      const loadImg=src=>new Promise((resolve,reject)=>{
        const img=new Image();
        img.onload=()=>resolve(img);
        img.onerror=reject;
        img.src=src;
      });
      if(item?.image&&/^data:image\//.test(item.image)){
        const img=await loadImg(item.image);
        const side=Math.min(img.naturalWidth||size,img.naturalHeight||size);
        const sx=((img.naturalWidth||size)-side)/2, sy=((img.naturalHeight||size)-side)/2;
        ctx.drawImage(img,sx,sy,side,side,0,0,size,size);
        return canvas.toDataURL('image/jpeg',0.78);
      }
      ctx.fillStyle='#f6f1e7';
      ctx.fillRect(0,0,size,size);
      const html=typeof window.renderItemIconHtml==='function'?window.renderItemIconHtml(item):'';
      const svgMatch=html.match(/<svg[\s\S]*?<\/svg>/i);
      if(svgMatch){
        let svg=svgMatch[0]
          .replace(/var\(--[^,)]+,\s*([^)]+)\)/g,'$1')
          .replace(/currentColor/g,'#3d544c');
        if(!/xmlns=/.test(svg))svg=svg.replace('<svg','<svg xmlns="http://www.w3.org/2000/svg"');
        svg=svg.replace(/<svg\b([^>]*)>/,(_,attrs)=>{
          const clean=attrs.replace(/\s(?:width|height)="[^"]*"/gi,'');
          return `<svg${clean} width="72" height="72">`;
        });
        const img=await loadImg('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg));
        ctx.drawImage(img,12,12,72,72);
        return canvas.toDataURL('image/png');
      }
      ctx.fillStyle='#5c7b6e';
      ctx.font='700 42px "Noto Sans TC",sans-serif';
      ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.fillText(Array.from(String(item?.name||'物'))[0]||'物',size/2,size/2+2);
      return canvas.toDataURL('image/png');
    } catch {
      return '';
    }
  }
  function buildTripsWidgetList(today) {
    try {
      const raw = JSON.parse(localStorage.getItem('lifespan_trips_v1') || 'null');
      const trips = Array.isArray(raw?.trips) ? raw.trips : [];
      if (!trips.length) return [];
      const diffD = (a, b) => B?.diffDays ? B.diffDays(a, b) : Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
      const parseHHMM = (s) => {
        const m = String(s || '').match(/^(\d{1,2}):(\d{2})$/);
        return m ? (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) : 570;
      };
      const fmtHHMM = (mins) => {
        const clamped = ((mins % 1440) + 1440) % 1440;
        return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
      };
      const scored = trips.map(t => {
        const d = t?.data || {};
        const daysArr = Array.isArray(d.days) ? d.days : [];
        const totalDays = Math.max(1, daysArr.length);
        const startDate = typeof d.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.startDate) ? d.startDate : '';
        const daysUntil = startDate ? diffD(today, startDate) : 9999;
        const ongoing = !!startDate && daysUntil <= 0 && (-daysUntil) < totalDays;
        const upcoming = !!startDate && daysUntil > 0;
        const priority = ongoing ? 0 : upcoming ? 1 : startDate ? 3 : 2;
        return { t, d, daysArr, totalDays, startDate, daysUntil, ongoing, priority };
      });
      scored.sort((a, b) => a.priority - b.priority || Math.abs(a.daysUntil) - Math.abs(b.daysUntil));
      return scored.slice(0, 5).map(pick => {
        const totalStops = pick.daysArr.reduce((acc, day) => acc + (Array.isArray(day?.stops) ? day.stops.length : 0), 0);
        const days = pick.daysArr.slice(0, 14).map(day => {
          const rawStops = Array.isArray(day?.stops) ? day.stops : [];
          let cursor = parseHHMM(day?.startTime || '09:30');
          const stops = rawStops.slice(0, 12).map(st => {
            const explicitTime = /^\d{1,2}:\d{2}$/.test(String(st?.arriveTime || '')) ? String(st.arriveTime) : '';
            const tStr = explicitTime || fmtHHMM(cursor);
            if (explicitTime) cursor = parseHHMM(explicitTime);
            cursor += Math.max(15, Number(st?.stayMin) || 60);
            const out = { name: String(st?.name || '景點').slice(0, 24), time: tStr };
            const lat = Number(st?.lat), lng = Number(st?.lng);
            if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) { out.lat = lat; out.lng = lng; }
            return out;
          });
          return { stops };
        });
        const dayIdx = pick.ongoing ? Math.max(0, Math.min(days.length - 1, -pick.daysUntil)) : 0;
        return {
          title: String(pick.d.title || '旅遊行程').slice(0, 24),
          startDate: pick.startDate,
          coverPreset: String(pick.d.coverPreset || 'sakura'),
          totalDays: pick.totalDays,
          totalStops,
          daysUntil: pick.daysUntil,
          days,
          todayStops: days[dayIdx]?.stops || []
        };
      });
    } catch {
      return [];
    }
  }
  function buildTripWidgetSummary(today) {
    return buildTripsWidgetList(today)[0] || null;
  }
  function buildExpiringWidgetSummary(today) {
    const active = (app.data().items || []).filter(it => it && it.usageState !== 'pending' && it.usageState !== 'archived');
    const dated = active.map(it => {
      const hasEnd = !!(it.endDate && B?.validDate?.(it.endDate));
      if (!hasEnd) return null;
      const daysLeft = B.diffDays(today, it.endDate);
      const badge = daysLeft < -99 ? '過期99+' : daysLeft < 0 ? `過期${Math.abs(daysLeft)}天` : daysLeft === 0 ? '今天' : daysLeft > 99 ? '剩99+' : `剩${daysLeft}天`;
      return {
        id: String(it.id || ''),
        name: String(it.name || '未命名').slice(0, 20),
        endDate: String(it.endDate || ''),
        daysLeft,
        badge,
        raw: it
      };
    }).filter(Boolean).sort((a, b) => a.daysLeft - b.daysLeft);
    return {
      expiredCount: dated.filter(x => x.daysLeft < 0).length,
      urgentCount: dated.filter(x => x.daysLeft >= 0 && x.daysLeft <= 3).length,
      expiringItems: dated.slice(0, 8)
    };
  }
  function buildSharedItemsWidgetSummary(today) {
    if (!connection) return [];
    return (Array.isArray(sharedData?.items) ? sharedData.items : [])
      .filter(it => it && it.usageState !== 'pending' && it.usageState !== 'archived' && it.endDate && B?.validDate?.(it.endDate))
      .map(it => {
        const daysLeft = B.diffDays(today, it.endDate);
        const badge = daysLeft < -99 ? '過期99+' : daysLeft < 0 ? `過期${Math.abs(daysLeft)}天` : daysLeft === 0 ? '今天' : daysLeft > 99 ? '剩99+' : `剩${daysLeft}天`;
        return { id: String(it.id || ''), name: String(it.name || '未命名').slice(0, 18), daysLeft, badge, raw: it };
      })
      .filter(x => x.daysLeft <= 3)
      .sort((a, b) => a.daysLeft - b.daysLeft)
      .slice(0, 3);
  }
  function buildSharedWidgetSummary(today) {
    const connected = !!connection;
    const garden = connected ? (sharedData?.sharedGarden || B?.createDefaultSharedGarden?.()) : null;
    const gView = garden && B?.describeSharedGardenView ? B.describeSharedGardenView(garden, today) : null;
    const board = Array.isArray(sharedData?.boardMessages) ? sharedData.boardMessages : [];
    const fmtRel = (tsVal) => {
      if (!(tsVal > 0)) return '';
      const diffMin = Math.max(0, Math.floor((Date.now() - tsVal) / 60000));
      return diffMin < 1 ? '剛剛' : diffMin < 60 ? `${diffMin} 分鐘前` : diffMin < 1440 ? `${Math.floor(diffMin / 60)} 小時前` : `${Math.floor(diffMin / 1440)} 天前`;
    };
    const latest = board.length ? board[0] : null;
    const ts = Number(latest?.createdAt || latest?.ts || 0);
    const timeLabel = fmtRel(ts);
    const recentMessages = board.slice(0, 2).map(m => {
      const mts = Number(m?.createdAt || m?.ts || 0);
      return {
        author: String(m?.author?.name || m?.authorName || '空間成員').slice(0, 16),
        text: String(m?.text || '').slice(0, 80),
        createdAt: mts,
        timeLabel: fmtRel(mts)
      };
    });
    const rawAvatar = typeof latest?.author?.avatar === 'string' && latest.author.avatar.startsWith('data:image/') && latest.author.avatar.length <= 90000
      ? latest.author.avatar
      : '';
    return {
      connected,
      author: String(latest?.author?.name || latest?.authorName || (connected ? '空間成員' : '共享空間')).slice(0, 16),
      avatar: rawAvatar,
      text: String(latest?.text || '').slice(0, 80),
      createdAt: ts,
      timeLabel,
      recentMessages,
      gardenProgress: gView ? Number(gView.progress || 0) : 0,
      gardenMax: gView ? Number(gView.maxProgress || 10) : 10,
      gardenPlantName: gView?.plantName || ''
    };
  }
  function buildUpcomingSlips(state, today) {
    const out = {};
    if (!B || typeof B.generateDailySlip !== 'function' || !state) return out;
    const base = new Date(today + 'T12:00:00');
    const items = app.data().items || [];
    for (let i = 0; i < 7; i++) {
      try {
        const d = new Date(base.getTime() + i * 86400000);
        const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const s = B.generateDailySlip(state, items, ymd, d, { previewOnly: i > 0 });
        if (!s) continue;
        out[ymd] = {
          plantName: s.plantName || '晴雨藍繡球',
          fortuneLevel: s.fortuneLevel || s.fortune?.level || '吉',
          quote: String(s.quote || '').replace(/\s+/g, ' ').trim() || '順手整理一件身邊小事，今天會有安穩順心的好節奏。',
          luckyName: s.luckyName || s.luckyItem?.name || '',
          subLabel: s.solarTerm || '宜慢活'
        };
      } catch {}
    }
    return out;
  }
  function buildWidgetPayload() {
    const today=app.today();
    const state=B?loadBotanicalState():null;
    const view=B&&state?B.describeView(state,today):null;
    const meta=B&&view?B.getSpeciesMeta(view.speciesId||view.holidayId||view.plantName||'camellia'):null;
    const slips=B?loadDailySlips():[];
    const drawnSlip=slips.find(s=>s.date===today);
    const upcomingSlips=buildUpcomingSlips(state,today);
    const todaySlip=drawnSlip?{
      plantName:drawnSlip.plantName||view?.plantName||'晴雨藍繡球',
      fortuneLevel:drawnSlip.fortuneLevel||'吉',
      quote:String(drawnSlip.quote||'').replace(/\s+/g,' ').trim()||'順手整理一件身邊小事，今天會有安穩順心的好節奏。',
      luckyName:drawnSlip.luckyName||'',
      subLabel:view?.holidayName||upcomingSlips[today]?.subLabel||'宜慢活'
    }:(upcomingSlips[today]||{
      plantName:view?.plantName||'晴雨藍繡球',
      fortuneLevel:'吉',
      quote:'順手整理一件身邊小事，今天會有安穩順心的好節奏。',
      luckyName:'',
      subLabel:view?.holidayName||'宜慢活'
    });
    upcomingSlips[today]=todaySlip;
    const expirySummary=buildExpiringWidgetSummary(today);
    const tripsList=buildTripsWidgetList(today);
    const theme=document.documentElement.dataset.theme||'light';
    return {
      date:today,
      plantName:view?.plantName||'地中海橄欖枝',
      plantStage:view?.stageLabel||'成長中',
      days:view?.days||1,
      maxDays:view?.maxDays||14,
      wateredToday:view?(view.canWaterNow!==undefined?!view.canWaterNow:!!view.wateredToday):false,
      expiredCount:expirySummary.expiredCount,
      urgentCount:expirySummary.urgentCount,
      expiringItems:expirySummary.expiringItems,
      plantStyle:{
        accent:view?.accent||meta?.accent||'#3F6859',
        leafColor:meta?.leafColor||'#5B8E7D',
        leafLight:meta?.leafLight||'#9BC9BC',
        bloomColor:view?.bloomColor||meta?.bloomColor||'#5A8FD4',
        petalOuter:meta?.petalOuter||view?.bloomColor||'#70A5E8',
        petalInner:meta?.petalInner||'#DCEBFF',
        centerColor:meta?.centerColor||'#F2D06B'
      },
      fortuneDrawn:!!drawnSlip,
      fortuneLevel:todaySlip.fortuneLevel||'吉',
      todaySlip,
      upcomingSlips,
      sharedNote:buildSharedWidgetSummary(today),
      sharedItems:buildSharedItemsWidgetSummary(today),
      sharedSync:connection?{
        endpoint:safeEndpoint(connection.endpoint),
        spaceId:String(connection.id||''),
        token:String(connection.token||''),
        ownerToken:String(connection.ownerToken||''),
        editorToken:String(connection.editorToken||''),
        revision:Number(connection.revision||0)
      }:null,
      trip:tripsList[0]||null,
      trips:tripsList,
      theme,
      updatedAt:new Date().toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false})
    };
  }
  const widgetThumbCache=new Map();
  async function getCachedWidgetThumb(item) {
    if(!item)return '';
    const key=`${item.id||''}|${item.name||''}|${item.icon||''}|${item.category||''}|${String(item.image||'').slice(0,48)}|${String(item.image||'').length}`;
    if(widgetThumbCache.has(key))return widgetThumbCache.get(key);
    const dataUri=await rasterizeWidgetThumb(item);
    if(widgetThumbCache.size>60)widgetThumbCache.clear();
    widgetThumbCache.set(key,dataUri);
    return dataUri;
  }
  async function buildWidgetPayloadWithThumbs() {
    const p=buildWidgetPayload();
    const expiringItems=await Promise.all((p.expiringItems||[]).map(async it=>{
      const thumb=await getCachedWidgetThumb(it.raw);
      return {id:it.id,name:it.name,endDate:it.endDate,daysLeft:it.daysLeft,badge:it.badge,thumb};
    }));
    const sharedItems=await Promise.all((p.sharedItems||[]).map(async it=>{
      const thumb=await getCachedWidgetThumb(it.raw);
      return {id:it.id,name:it.name,daysLeft:it.daysLeft,badge:it.badge,thumb};
    }));
    return {...p,expiringItems,sharedItems};
  }
  let widgetSyncTimer=null;
  function syncAndroidWidget() {
    clearTimeout(widgetSyncTimer);
    widgetSyncTimer=setTimeout(async()=>{
      const plugin=getWidgetPlugin();
      if(!plugin||typeof plugin.syncWidgetData!=='function')return;
      try {
        const payload=await buildWidgetPayloadWithThumbs();
        await plugin.syncWidgetData(payload);
      } catch {}
    },140);
  }
  window.__syncAndroidWidget=syncAndroidWidget;
  async function replayPendingWidgetEvents() {
    const plugin=getWidgetPlugin();
    if(!plugin||typeof plugin.consumePendingWidgetEvents!=='function')return;
    try {
      const res=await plugin.consumePendingWidgetEvents();
      const events=Array.isArray(res?.events)?res.events:[];
      if(!events.length)return;
      const today=app.today();
      let changed=false;
      for(const ev of events){
        const type=ev?.type||'';
        const evDate=typeof ev?.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(ev.date)?ev.date:'';
        if(type==='plant_watered'&&B){
          if(evDate&&evDate!==today)continue;
          const cur=loadBotanicalState();
          const v=B.describeView(cur,today);
          if(v&&(v.canWaterNow!==undefined?v.canWaterNow:!v.wateredToday)){
            const resWater=B.waterToday(cur,today);
            if(resWater?.state){saveBotanicalState(resWater.state);changed=true;}
          }
        } else if(type==='fortune_drawn'&&B&&typeof B.generateDailySlip==='function'){
          if(evDate&&evDate!==today)continue;
          const existing=loadDailySlips();
          if(!existing.some(s=>s.date===today)){
            const slip=B.generateDailySlip(loadBotanicalState(),app.data().items,today,new Date());
            saveDailySlips(B.upsertDailySlip(existing,slip));
            if(typeof B.grantFortuneWaterBonus==='function'){
              const bonus=B.grantFortuneWaterBonus(loadBotanicalState(),today);
              if(bonus?.granted)saveBotanicalState(bonus.state);
            }
            changed=true;
          }
        } else if(type==='shared_reply'&&connection&&ev?.value){
          postSharedBoardNote(String(ev.value).slice(0,60));
          changed=true;
        } else if(type==='shared_water'&&connection){
          if(evDate&&evDate!==today)continue;
          executeSharedPlantWater();
          changed=true;
        } else if(type==='item_done'&&ev?.value){
          const targetId=String(ev.value);
          const d=app.data();
          const list=d.items||[];
          const idx=list.findIndex(it=>it&&it.id===targetId);
          if(idx>=0){
            const [removed]=list.splice(idx,1);
            if(removed){
              const arch=d.archivedItems||(d.archivedItems=[]);
              arch.unshift({...removed,usageState:'archived',archivedAt:Date.now()});
              try{
                localStorage.setItem('lifespan_archive_items_v1',JSON.stringify(arch));
                window.saveItems?.();
                window.renderApp?.();
                app.toast(`已從小工具封存「${removed.name||'物品'}」`);
              }catch{}
              changed=true;
            }
          }
        } else if(type==='item_reset'&&ev?.value){
          const targetId=String(ev.value);
          const list=app.data().items||[];
          const item=list.find(it=>it&&it.id===targetId);
          if(item){
            const duration=Number(item.durationDays)||30;
            const prevElapsed=item.startDate&&B?.validDate?.(item.startDate)?Math.max(0,B.diffDays(item.startDate,today)):0;
            if(!Array.isArray(item.history))item.history=[];
            item.history.push({resetDate:today,daysUsed:prevElapsed,note:'從小工具重設週期'});
            item.startDate=today;
            if(item.hasEndDate!==false&&L?.offset){
              item.endDate=L.offset(today,duration);
              item.packageEndDate=item.endDate;
            }
            if(item.openedShelfDays)item.openedDate=today;
            item.dateSource='manual';
            item.snoozedUntil=null;
            item.updatedAt=Date.now();
            try{
              window.saveItems?.();
              window.renderApp?.();
              app.toast(`已從小工具重設「${item.name||'物品'}」週期`);
            }catch{}
            changed=true;
          }
        }
      }
      if(changed){
        try{renderBotanical();}catch{}
        try{renderSharedGarden();}catch{}
        syncAndroidWidget();
      }
    } catch {}
  }
  async function checkWidgetLaunchAction() {
    await replayPendingWidgetEvents();
    const plugin=getWidgetPlugin();
    if(!plugin||typeof plugin.consumeLaunchAction!=='function')return;
    try {
      const res=await plugin.consumeLaunchAction();
      const action=res?.action||'';
      if(!action)return;
      if(action==='water'){
        $('dockTabToday')?.click();
        setTimeout(handlePlantWaterTap,120);
      } else if(action==='plant'){
        $('dockTabToday')?.click();
      } else if(action==='fortune'){
        openDailySlip(false,false);
      } else if(action==='shared'){
        $('dockTabShared')?.click();
      } else if(action==='trips'){
        $('dockTabTrips')?.click();
      } else if(action==='expiring'){
        $('dockTabToday')?.click();
      } else if(action==='smart_scan'){
        $('dockTabToday')?.click();
        setTimeout(()=>$('btnCameraScan')?.click?.(),160);
      } else if(action==='smart_input'||action==='quick_add'){
        $('dockTabToday')?.click();
        setTimeout(()=>{
          window.scrollTo?.({top:0,behavior:'instant'});
          const input=$('smartQuickAddInput');
          if(input){input.focus();input.click();}
        },160);
      } else if(action==='shared_smart_scan'){
        $('dockTabShared')?.click();
        setTimeout(()=>$('btnCameraScan')?.click?.(),160);
      } else if(action==='shared_smart_input'){
        $('dockTabShared')?.click();
        setTimeout(()=>{
          window.scrollTo?.({top:0,behavior:'instant'});
          const input=$('smartQuickAddInput');
          if(input){input.focus();input.click();}
        },160);
      } else if(action==='digest'){
        openMonthlyDigestModal();
      }
    } catch {}
  }
  function openWidgetPreviewModal() {
    const isNative=app.native();
    const widgets=[
      {type:'expiry',size:'4×2',title:'即期物品清單',desc:'顯示最急需處理的 3 件物品大縮圖，桌面直接點「用完」、智慧拍照辨識或文字智慧輸入。'},
      {type:'fortune',size:'4×2',title:'今日花籤日曆',desc:'手帳感日曆顯示今日即期數與原地翻牌抽籤，點一下直接翻開今日花籤。'},
      {type:'plant',size:'2×2',title:'會動的小盆栽',desc:'附成長進度條的小盆栽，桌面直接澆水、切換日夜光影，澆水後會出現小橘貓。'},
      {type:'shared',size:'4×2',title:'共享桌面便利貼',desc:'直接顯示成員頭像、最新留言與共享即期物品圖片，一鍵快速回覆。'},
      {type:'trip',size:'4×2',title:'旅遊倒數與行程',desc:'支援 ‹ › 切換多趟行程；出發前倒數，當天顯示進度條、路線圖與下一站導航。'}
    ];
    const cardsHtml=widgets.map(w=>`
      <div class="wp-cfg-box" style="margin-top:0;margin-bottom:10px;padding:12px 14px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
          <strong style="font-size:14px;">${esc(w.title)}</strong>
          <span style="font-size:11px;opacity:.72;padding:2px 8px;border-radius:999px;border:1px solid currentColor;">${esc(w.size)}</span>
        </div>
        <p style="font-size:12px;line-height:1.5;opacity:.82;margin:0 0 10px 0;">${esc(w.desc)}</p>
        ${isNative?`<button type="button" class="ios-btn-primary" style="width:100%;padding:8px 12px;font-size:13px;" data-pin-widget-type="${esc(w.type)}">加入手機桌面</button>`:''}
      </div>
    `).join('');
    open('Android 桌面小工具',`${cardsHtml}<p class="botanical-detail-note">${isNative?'可點上方按鈕一鍵釘選，或在手機桌面長按空白處 → 小工具 → 花間時光，自由挑選這 5 款小工具。':'此功能適用於 Android App 版本。安裝後可於手機桌面長按加入這 5 款小工具。'}</p><div class="feature-actions">${button('btnSyncWidgetNow','立即同步全部小工具')}</div>`,'androidWidget');

    document.querySelectorAll('[data-pin-widget-type]').forEach(btn=>{
      btn.onclick=async()=>{
        const widgetType=btn.getAttribute('data-pin-widget-type')||'fortune';
        const plugin=getWidgetPlugin();
        if(!plugin||typeof plugin.requestPinWidget!=='function'){app.toast('請在手機桌面長按空白處 → 小工具 → 花間時光');return;}
        try {
          const payload=await buildWidgetPayloadWithThumbs();
          await plugin.syncWidgetData(payload);
          const res=await plugin.requestPinWidget({widgetType});
          app.toast(res?.pinned?'已送出桌面釘選請求，請依系統提示確認':'此桌面不支援一鍵釘選，請長按桌面空白處手動加入');
        } catch { app.toast('請長按桌面空白處 → 小工具 → 花間時光'); }
      };
    });
    if($('btnSyncWidgetNow'))$('btnSyncWidgetNow').onclick=()=>{syncAndroidWidget();app.toast('已立即同步全部小工具資料');};
  }
  if($('rowAndroidWidget'))$('rowAndroidWidget').onclick=openWidgetPreviewModal;

  // ==========================================
  // 5. 共享空間「共同養成植物」＋ 雙人暖陽加成
  // ==========================================
  let sharedWaterFxTimer=null;
  function triggerSharedWaterSplashEffect(fullWatering = true) {
    const heading=$('sharedJournalHeading'), bg=$('sharedBotanicalBg');
    if(heading&&fullWatering){
      const waves=heading.querySelectorAll('.botanical-burst-wave');
      if(waves.length>=3)waves[0].remove();
      const wave=document.createElement('span');
      wave.className='botanical-burst-wave';
      wave.setAttribute('aria-hidden','true');
      heading.append(wave);
      setTimeout(()=>wave.remove(),2750);
    }
    if(bg){
      if(!bg.classList.contains('watering-pulse'))bg.classList.add('watering-pulse');
      const activeFx=bg.querySelectorAll('.botanical-splash-fx');
      if(activeFx.length>=4)activeFx[0].remove();
      const fx=document.createElement('span');
      fx.className='botanical-splash-fx'+(fullWatering?'':' is-gentle');
      fx.setAttribute('aria-hidden','true');
      fx.innerHTML=fullWatering
        ? '<i class="drop d1"></i><i class="drop d2"></i><i class="drop d3"></i><i class="drop d4"></i><i class="drop d5"></i><i class="splash sp1"></i><i class="splash sp2"></i><i class="splash sp3"></i><i class="splash sp4"></i><i class="ripple r1"></i><i class="ripple r2"></i><i class="mist m1"></i><i class="mist m2"></i><i class="mist m3"></i><i class="petal pt1"></i><i class="petal pt2"></i>'
        : '<i class="mist m1"></i><i class="mist m2"></i><i class="petal pt1"></i>';
      bg.append(fx);
      setTimeout(()=>fx.remove(),fullWatering?3150:2250);
    }
    clearTimeout(sharedWaterFxTimer);
    sharedWaterFxTimer=setTimeout(()=>{
      bg?.classList.remove('watering-pulse');
    },fullWatering?3000:2200);
  }
  let pendingSharedGrowFrom=null;
  function renderSharedGarden() {
    if(!B||typeof B.describeSharedGardenView!=='function')return;
    const today=app.today();
    const garden=connection?(sharedData.sharedGarden||B.createDefaultSharedGarden()):B.createDefaultSharedGarden();
    const view=B.describeSharedGardenView(garden,today);
    const growFrom=pendingSharedGrowFrom;
    pendingSharedGrowFrom=null;
    const me=editorIdentity();
    const iWateredToday=connection&&view.wateredByToday.some(m=>m.id===me.id);
    const heading=$('sharedJournalHeading'), bg=$('sharedBotanicalBg'), label=$('sharedPlantLabel'), copy=$('sharedJournalCopy'), pill=$('btnSharedPlantName');
    if(heading){
      heading.classList.toggle('is-watered',view.wateredToday);
      heading.classList.toggle('is-unwatered',!view.wateredToday);
      heading.classList.toggle('is-double-sunlight',view.doubleSunlight);
      heading.classList.toggle('is-full-bloom',view.stage==='full_bloom');
      heading.style.setProperty('--botanical-accent',view.species.accent||'#376258');
      heading.style.setProperty('--botanical-bloom',view.species.bloomColor||'#5a8fd4');
    }
    if(bg){
      const dropHint=(!connection||!iWateredToday)?'<span class="botanical-drop-hint" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg></span>':'';
      let svgWrap=bg.querySelector('.botanical-svg-wrap');
      if(!svgWrap){
        bg.innerHTML='<span class="botanical-svg-wrap"></span>';
        svgWrap=bg.querySelector('.botanical-svg-wrap');
      }
      svgWrap.innerHTML=B.renderSharedGardenSvg(garden,today,growFrom)+dropHint;
      bg.style.color=view.species.accent||'#376258';
      bg.classList.toggle('needs-water',!iWateredToday);
      bg.classList.toggle('is-watered',view.wateredToday);
      bg.setAttribute('aria-label',iWateredToday?`共同植物「${view.plantName}」（今日已澆水）`:`點擊共同植物「${view.plantName}」澆水`);
    }
    if(label)label.textContent=view.plantName;
    if(pill){
      pill.classList.toggle('is-watered',view.wateredToday);
      pill.classList.toggle('is-holiday',view.doubleSunlight);
    }
    if(copy){
      if(!isGoogleSignedIn())copy.textContent='登入 Google 帳號即可建立或加入共享空間，與家人好友共育植物。';
      else if(!connection)copy.textContent='和家人一起記下期限，也能輪流澆水共育空間植物。';
      else if(view.doubleSunlight)copy.textContent=`今日雙人暖陽加成生效！${view.wateredByToday.map(m=>m.name).slice(0,2).join('與')}一起灌溉了「${view.plantName}」（${view.progress}/${view.maxProgress}）`;
      else if(view.wateredByToday.length===1)copy.textContent=`${view.wateredByToday[0].name}今日已澆水（${view.progress}/${view.maxProgress}），另一位成員同日澆水可觸發暖陽加成。`;
      else copy.textContent=`點擊右側「${view.plantName}」即可澆水（進度 ${view.progress}/${view.maxProgress}），兩人同日澆水享暖陽加成。`;
    }
    if(view.progress<view.maxProgress||!connection){
      sharedCropConfirm.hide(true);
    }
  }
  function executeSharedPlantWater() {
    if(!B)return;
    if(!requireGoogleAuthForShared('登入 Google 帳號即可與成員一起澆水培育植物'))return;
    if(!connection){openShared();app.toast('建立或加入共享空間後，即可和成員一起澆水培育植物');return;}
    const today=app.today(), me=editorIdentity(), dev=loadBotanicalDev();
    let res=null;
    const beforeSharedView=B.describeSharedGardenView(sharedData.sharedGarden||B.createDefaultSharedGarden(),today);
    mutateShared(data=>{
      const current=data.sharedGarden||B.createDefaultSharedGarden();
      res=B.waterSharedGarden(current,me,today,{unlimited:dev.unlocked&&dev.unlimited});
      data.sharedGarden=res.garden;
      if(res.watered){
        const afterSharedView=B.describeSharedGardenView(res.garden,today);
        pendingSharedGrowFrom=afterSharedView.speciesId===beforeSharedView.speciesId?beforeSharedView.days:-1;
        if(res.triggeredDoubleSunlight)pushSharedBoardActivity(data,`雙人暖陽加成！${res.garden.wateredByToday.map(m=>m.name).slice(0,2).join('與')}同日一起灌溉了「${res.species.name}」`);
        else if(res.justBloomed)pushSharedBoardActivity(data,`共同培育的「${res.species.name}」已滿分盛開並收錄至空間圖鑑`);
      }
    });
    if(res?.watered&&navigator.vibrate)try{navigator.vibrate([14,35,10]);}catch{}
    playWaterSound(!!res?.watered);
    if(res?.justBloomed)playFullBloomSound(true);
    triggerSharedWaterSplashEffect(!!res?.watered);
    if(res?.message)app.toast(res.message);
  }
  const sharedCropConfirm=createCropConfirmController('btnSharedConfirmCropSwitch','sharedCropConfirmLabel',executeSharedPlantWater);
  function handleSharedPlantWater() {
    if(!B)return;
    if(!requireGoogleAuthForShared('登入 Google 帳號即可與成員一起澆水培育植物'))return;
    if(!connection){openShared();app.toast('建立或加入共享空間後，即可和成員一起澆水培育植物');return;}
    const today=app.today(), me=editorIdentity(), dev=loadBotanicalDev();
    const beforeSharedView=B.describeSharedGardenView(sharedData.sharedGarden||B.createDefaultSharedGarden(),today);
    const iWateredToday=beforeSharedView.wateredByToday.some(m=>m.id===me.id);
    const canSwitchNow=beforeSharedView.progress>=beforeSharedView.maxProgress&&(!iWateredToday||(dev.unlocked&&dev.unlimited));
    if(canSwitchNow){
      sharedCropConfirm.show('確認更換');
      if(navigator.vibrate)try{navigator.vibrate(10);}catch{}
      playWaterSound(false);
      playFullBloomSound(true);
      triggerSharedWaterSplashEffect(false);
      return;
    }
    sharedCropConfirm.hide(true);
    executeSharedPlantWater();
  }
  function openSharedGardenSpecimen(sp, rec, locked = false) {
    if(!B||!sp)return;
    if(locked){
      open('尚未解鎖的共享花朵',`<div class="botanical-specimen-stage is-locked"><div class="botanical-specimen-portrait is-locked-silhouette">${B.renderFlowerPortraitSvg(sp.id)}<span class="botanical-lock-mark" aria-hidden="true">?</span></div></div><div class="botanical-modal-head"><h3>？？？</h3><span class="botanical-stage-tag">共享限定・未解鎖</span></div><div class="botanical-lore-card"><div class="botanical-lore-row"><span class="botanical-lore-label">解鎖方式</span><span class="botanical-lore-value">在共享空間共同澆水累積達 10 點即可盛開收錄（同日雙人澆水享暖陽加成 +1）</span></div><p class="botanical-lore-intro">這株共享空間限定花朵目前處於隱藏狀態。等到與成員一同培育至完整盛開後，這裡將會點亮彩色花朵插畫，並解鎖完整的植物介紹、花期習性與花語故事。</p></div><div class="feature-actions">${button('sharedSpecimenBack','返回共享空間圖鑑')}</div>`,'sharedGardenSpecimen');
      $('sharedSpecimenBack').onclick=openSharedGardenDetail;
      return;
    }
    const previewView={
      isHoliday:false,speciesId:sp.id,holidayId:null,
      plantName:sp.name,accent:sp.accent,stemDark:sp.stemDark,leafColor:sp.leafColor,leafLight:sp.leafLight,
      bloomColor:sp.bloomColor,petalDeep:sp.petalDeep,petalOuter:sp.petalOuter,petalInner:sp.petalInner,centerColor:sp.centerColor,
      effect:'none',stage:'full_bloom',days:14,wateredToday:true
    };
    const metaInfo=[sp.season,rec?.bloomedAt?`最近收錄：${rec.bloomedAt}`:'',rec?.count>1?`已盛開 ${rec.count} 次`:''].filter(Boolean).join(' · ');
    open('共享花朵圖鑑鑑賞',`<div class="botanical-specimen-stage" style="--botanical-accent:${esc(sp.accent)};--botanical-bloom:${esc(sp.bloomColor)};color:${esc(sp.accent)}"><div class="botanical-specimen-portrait">${B.renderFlowerPortraitSvg(sp.id)}</div><div class="botanical-specimen-scene">${B.renderBotanicalSvg(previewView)}</div></div><div class="botanical-modal-head"><h3>${esc(sp.name)}</h3><span class="botanical-stage-tag">共享空間限定</span></div>${metaInfo?`<p class="botanical-detail-sub">${esc(metaInfo)}</p>`:''}<div class="botanical-lore-card">${sp.latinName?`<div class="botanical-lore-row"><span class="botanical-lore-label">學名</span><span class="botanical-lore-value" style="font-style:italic">${esc(sp.latinName)}</span></div>`:''}<div class="botanical-lore-row"><span class="botanical-lore-label">花語</span><span class="botanical-lore-value">${esc(sp.language||'')}</span></div><p class="botanical-lore-intro">${esc(sp.intro||'')}</p>${sp.story?`<p class="botanical-lore-story">${esc(sp.story)}</p>`:''}</div><div class="feature-actions">${button('sharedSpecimenBack','返回共享空間圖鑑')}</div>`,'sharedGardenSpecimen');
    $('sharedSpecimenBack').onclick=openSharedGardenDetail;
  }
  function openSharedGardenDetail() {
    if(!B)return;
    if(!requireGoogleAuthForShared('登入 Google 帳號即可查看空間共同培育植物'))return;
    const today=app.today();
    const garden=connection?(sharedData.sharedGarden||B.createDefaultSharedGarden()):B.createDefaultSharedGarden();
    const view=B.describeSharedGardenView(garden,today);
    const pct=Math.min(100,Math.round((view.progress/view.maxProgress)*100));
    const unlockedMap=new Map();
    for(const c of (view.collection||[])){
      const prev=unlockedMap.get(c.id);
      if(!prev)unlockedMap.set(c.id,{...c,count:1});
      else {prev.count++;if(c.bloomedAt&&(!prev.bloomedAt||c.bloomedAt>prev.bloomedAt))prev.bloomedAt=c.bloomedAt;}
    }
    const membersHtml=view.wateredByToday.length
      ? `<div class="shared-garden-members"><span class="shared-garden-members-label">今日已澆水成員（${view.wateredByToday.length} 位${view.doubleSunlight?'・雙人暖陽加成生效':''}）</span><div class="shared-garden-chips">${view.wateredByToday.map(m=>`<span class="shared-garden-chip">${esc(m.name)}</span>`).join('')}</div></div>`
      : '<p class="botanical-detail-note">今日尚無成員澆水。任兩位成員在同一天輪流澆水，就會觸發「雙人暖陽加成」額外成長 +1。</p>';
    const gallery=B.SHARED_SPECIES.map(sp=>{
      const rec=unlockedMap.get(sp.id);
      if(rec)return `<button type="button" class="botanical-card" data-shared-catalog-id="${esc(sp.id)}" data-locked="false" aria-label="查看${esc(sp.name)}共享花朵圖鑑與花語"><span class="botanical-card-art">${B.renderFlowerPortraitSvg(sp.id)}</span><span class="botanical-card-info"><span class="botanical-card-title">${esc(sp.name)}</span><span class="botanical-card-meta">共享限定${rec.bloomedAt?`・${esc(rec.bloomedAt.slice(5))}`:'・已盛開'}</span><span class="botanical-card-lang">${esc(sp.language)}</span></span></button>`;
      return `<button type="button" class="botanical-card is-locked" data-shared-catalog-id="${esc(sp.id)}" data-locked="true" aria-label="尚未解鎖的共享限定花朵"><span class="botanical-card-art is-locked-silhouette">${B.renderFlowerPortraitSvg(sp.id)}<span class="botanical-lock-mark" aria-hidden="true">?</span></span><span class="botanical-card-info"><span class="botanical-card-title">？？？</span><span class="botanical-card-meta">共享限定・尚未解鎖</span><span class="botanical-card-lang">共同澆水達 10 點即收錄</span></span></button>`;
    }).join('');
    open('共享空間共同植物',`<div class="botanical-modal-stage" style="--botanical-accent:${esc(view.species.accent)};--botanical-bloom:${esc(view.species.bloomColor)};color:${esc(view.species.accent)}">${B.renderSharedGardenSvg(garden,today)}</div><div class="botanical-modal-head"><h3>${esc(view.plantName)}</h3><span class="botanical-stage-tag">${esc(view.doubleSunlight?'雙人暖陽加成中':view.stageLabel)}</span></div><p class="botanical-detail-sub">${esc(view.species.season)} · 累積 10 點成長即完整盛開</p><div class="botanical-progress-track"><div class="botanical-progress-fill" style="width:${pct}%;background:${esc(view.species.bloomColor)}"></div></div><div class="botanical-stats-row"><span>共同進度：${view.progress} / ${view.maxProgress}</span><span>累計共育：${view.totalWatered} 次</span></div><div class="botanical-lore-card">${view.species.latinName?`<div class="botanical-lore-row"><span class="botanical-lore-label">學名</span><span class="botanical-lore-value" style="font-style:italic">${esc(view.species.latinName)}</span></div>`:''}<div class="botanical-lore-row"><span class="botanical-lore-label">花語</span><span class="botanical-lore-value">${esc(view.species.language)}</span></div><p class="botanical-lore-intro">${esc(view.species.intro)}</p><p class="botanical-lore-story">${esc(view.species.story)}</p></div>${membersHtml}<div class="botanical-gallery-section"><div class="botanical-gallery-header"><h4>共享限定花朵圖鑑</h4><span class="botanical-gallery-progress">已解鎖 ${unlockedMap.size} / ${B.SHARED_SPECIES.length}</span></div><div class="botanical-gallery-grid">${gallery}</div></div>`,'sharedGarden');
    dialog.querySelectorAll('[data-shared-catalog-id]').forEach(btn=>{
      btn.onclick=()=>{
        const id=btn.dataset.sharedCatalogId, locked=btn.dataset.locked==='true';
        const sp=B.SHARED_SPECIES.find(x=>x.id===id);
        if(sp)openSharedGardenSpecimen(sp,unlockedMap.get(id),locked);
      };
    });
  }
  if($('sharedBotanicalBg')){
    $('sharedBotanicalBg').onclick=handleSharedPlantWater;
    bindRoleButtonKeydown($('sharedBotanicalBg'),handleSharedPlantWater);
  }
  function renderSharedSpaceSwitcherPill() {
    const btn=$('btnSharedSpaceSwitcher'), label=$('sharedSpaceSwitcherLabel');
    if(!btn||!label)return;
    const show=Boolean(isGoogleSignedIn()&&connection);
    btn.hidden=!show;
    if(!show)return;
    const title=(connection.name||'').trim()||`空間 ${connection.id.slice(0,8)}`;
    label.textContent=title;
    btn.title=`切換共享空間（目前：${title}）`;
  }
  async function openSharedSwitcher() {
    if(!requireGoogleAuthForShared())return;
    if(!connection){openShared();return;}
    let active=true, switching=false;
    open(
      '切換共享空間',
      '<p class="shared-switcher-intro">點選空間即可立即切換，原本的共享空間會保留在帳號中隨時可切回。</p><div class="shared-switcher-list" id="sharedSwitcherList"></div><div class="shared-switcher-actions"><button type="button" id="sharedSwitcherCreateBtn" class="app-btn app-btn-primary app-btn-block">＋ 建立新共享空間</button><button type="button" id="sharedSwitcherJoinBtn" class="app-btn app-btn-secondary app-btn-block">貼上邀請碼加入其他空間</button></div>',
      'sharedSwitcher'
    );
    disposeFeature=()=>{active=false;};
    $('sharedSwitcherCreateBtn').onclick=()=>openAddSharedSpaceModal('create');
    $('sharedSwitcherJoinBtn').onclick=()=>openAddSharedSpaceModal('join');

    const renderList=(spaces)=>{
      const host=$('sharedSwitcherList');
      if(!active||!host)return;
      host.innerHTML='';
      const curId=connection?.id||'';
      const byId=new Map();
      if(connection){
        byId.set(connection.id,{
          id:connection.id,
          token:connection.token,
          ownerToken:connection.ownerToken||'',
          editorToken:connection.editorToken||'',
          name:connection.name||'',
          role:connection.ownerToken?'owner':'member'
        });
      }
      for(const s of Array.isArray(spaces)?spaces:[]){
        if(!s||!s.id||!s.token)continue;
        const prev=byId.get(s.id);
        byId.set(s.id,{
          ...s,
          name:(s.name||prev?.name||'').trim(),
          role:s.ownerToken||s.role==='owner'||prev?.role==='owner'?'owner':'member'
        });
      }
      const list=[...byId.values()];
      list.sort((a,b)=>(a.id===curId?-1:b.id===curId?1:0));
      for(const entry of list){
        const isCurrent=entry.id===curId;
        const card=document.createElement('button');
        card.type='button';
        card.className='shared-switcher-card'+(isCurrent?' is-active':'');
        const displayName=(entry.name||'').trim()||`空間 ${entry.id.slice(0,8)}`;
        const roleLabel=entry.role==='owner'?'建立者':'成員';
        card.innerHTML=`<span class="shared-switcher-card-main"><span class="shared-switcher-card-title">${esc(displayName)}</span><span class="shared-switcher-card-meta"><span>${esc(entry.id.slice(0,8))}</span><span class="shared-switcher-role-tag">${roleLabel}</span></span></span><span class="shared-switcher-card-state">${isCurrent?'✓ 使用中':'切換 ›'}</span>`;
        card.onclick=caught(async()=>{
          if(switching)return;
          if(isCurrent){dialog.close();return;}
          if(busy){app.toast('請等待目前同步完成');return;}
          switching=true;
          host.querySelectorAll('button').forEach(b=>{b.disabled=true;});
          const stateEl=card.querySelector('.shared-switcher-card-state');
          if(stateEl)stateEl.innerHTML='<span class="app-btn-spinner" aria-hidden="true"></span> 切換中';
          try {
            if(connection?.dirty){
              if(!navigator.onLine)throw new Error('目前離線且有未同步變更，請先連線同步後再切換空間');
              await sync(false);
              if(connection?.dirty||conflict)throw new Error('目前空間仍有未同步變更或衝突，請先完成同步再切換');
            }
            const ok=await restoreSharedFromAccount(entry,{force:true,keepOtherCaches:true,instantSwitch:true});
            if(!ok)throw new Error('切換空間失敗，請稍後再試');
            if(active)dialog.close();
          } finally {
            switching=false;
            if(active&&host.isConnected){
              host.querySelectorAll('button').forEach(b=>{b.disabled=false;});
            }
          }
        });
        host.append(card);
      }
    };

    const cachedSpaces=window.ExpiryGoogleAuth?.getCachedBoundSharedSpaces?.()||[];
    let lastRenderedSig='';
    const renderIfChanged=(spaces)=>{
      const sig=(Array.isArray(spaces)?spaces:[]).map(s=>`${s?.id||''}:${s?.name||''}:${s?.role||''}`).join('|');
      if(lastRenderedSig&&sig===lastRenderedSig)return;
      lastRenderedSig=sig;
      renderList(spaces);
    };
    renderIfChanged(cachedSpaces);
    if(typeof window.ExpiryGoogleAuth?.getBoundSharedSpaces==='function'){
      window.ExpiryGoogleAuth.getBoundSharedSpaces().then(list=>{
        if(active)renderIfChanged(list);
      }).catch(()=>{});
    }
  }
  function openAddSharedSpaceModal(mode='create') {
    if(!requireGoogleAuthForShared())return;
    let active=true, operating=false, creationReady=false, challengeId;
    creationChallenge='';
    if(mode==='create'){
      open(
        '建立新共享空間',
        '<div class="shared-add-space-form"><p class="shared-switcher-intro">建立全新獨立空間並立即切換過去；原本的共享空間仍會安全保留在你的帳號清單中。</p><label>新空間名稱（選填，之後可改）<input id="newSharedSpaceName" maxlength="30" autocomplete="off" placeholder="例如：家裡、辦公室、旅伴空間"></label><div id="newSharedSpaceChallenge">正在確認安全驗證…</div><div class="shared-switcher-actions"><button type="button" id="confirmCreateNewSpace" class="app-btn app-btn-primary app-btn-block" disabled>建立並切換至新空間</button><button type="button" id="backToSharedSwitcher" class="app-btn app-btn-secondary app-btn-block">返回空間列表</button></div></div>',
        'sharedAddSpace'
      );
      disposeFeature=()=>{active=false;if(challengeId!==undefined)window.turnstile?.remove(challengeId);};
      $('backToSharedSwitcher').onclick=openSharedSwitcher;
      const createBtn=$('confirmCreateNewSpace'), challenge=$('newSharedSpaceChallenge');
      const updateCreateBtn=()=>{if(active&&createBtn)createBtn.disabled=operating||!creationReady;};
      (async()=>{
        const response=await fetch(SYNC_ENDPOINT+'/api/shared-config',{redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(10000)});
        if(!response.ok)throw new Error('無法確認安全驗證');
        const config=await response.json();if(!active)return;
        if(config.requireChallenge===false){creationReady=true;updateCreateBtn();challenge.remove();return;}
        if(!config.siteKey){challenge.textContent='暫時無法建立共享空間，請稍後再試。';return;}
        if(!window.turnstile)await new Promise((resolve,reject)=>{
          const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.onload=resolve;script.onerror=reject;document.head.append(script);
        });
        if(!active)return;challenge.textContent='';
        challengeId=window.turnstile.render(challenge,{sitekey:config.siteKey,action:'shared_create',callback:token=>{if(!active)return;creationChallenge=token;creationReady=true;updateCreateBtn();},'expired-callback':()=>{if(!active)return;creationChallenge='';creationReady=false;updateCreateBtn();},'error-callback':()=>{if(!active)return;creationChallenge='';creationReady=false;updateCreateBtn();}});
      })().catch(()=>{if(active&&challenge)challenge.textContent='無法完成安全驗證，請稍後重試。';});

      createBtn.onclick=caught(async()=>{
        if(!active||operating||!creationReady||busy)return;
        operating=true;createBtn.disabled=true;createBtn.classList.add('is-loading');createBtn.textContent='建立中…';
        const epoch=sharedResetEpoch;
        const prevConn=connection?structuredClone(connection):null;
        const prevData=structuredClone(sharedData);
        const prevBase=sharedBase?structuredClone(sharedBase):null;
        try {
          if(connection?.dirty&&navigator.onLine)await sync(false);
          if(epoch!==sharedResetEpoch||!isGoogleSignedIn())return;
          const customName=($('newSharedSpaceName')?.value||'').trim().slice(0,30);
          const fresh={endpoint:SYNC_ENDPOINT,id:randomHex(16),token:randomHex(32),ownerToken:randomHex(32),editorToken:randomHex(32),name:customName,revision:0,dirty:true,isolated:true,connectedAt:Date.now(),status:'同步中'};
          const remote=await request(fresh,'PUT',{revision:0,snapshot:emptyShared()});
          if(epoch!==sharedResetEpoch||!isGoogleSignedIn())return;
          if(!remote||!Number.isSafeInteger(remote.revision))throw new Error('建立未完成，請稍後再試');
          stopLiveUpdates();clearTimeout(syncTimer);
          liveBlockedKey='';syncRetryCount=0;editorRoom=null;editorRecord=null;sharedMemberRegisteredKey='';conflict=null;
          connection={...fresh,revision:remote.revision,dirty:false,needsRead:false,status:'已同步',lastSyncedAt:Date.now()};
          generation++;
          const snap=L.validateSnapshot(remote.snapshot||emptyShared());
          rememberSharedBase(snap);
          applySharedSnapshot(snap,{fromRemote:true});
          persistConnection();
          refresh();
          window.ExpiryGoogleAuth?.syncSpaceBinding?.('shared',connection);
          if(active)openShared();
        } catch(error) {
          if(epoch===sharedResetEpoch&&isGoogleSignedIn()){
            connection=prevConn;sharedData=prevData;sharedBase=prevBase;
            persistConnection();refresh();
          }
          throw error;
        } finally {
          operating=false;
          if(active&&createBtn?.isConnected){createBtn.classList.remove('is-loading');createBtn.textContent='建立並切換至新空間';updateCreateBtn();}
        }
      });
      return;
    }

    open(
      '加入其他共享空間',
      `<div class="shared-add-space-form"><p class="shared-switcher-intro">貼上家人或朋友的共享空間邀請碼即可加入並切換；原本的空間仍會保留在帳號清單中。</p><label>用戶名稱（必填）<input id="addSharedJoinName" maxlength="30" required autocomplete="nickname" placeholder="例如：小明" value="${esc(editorProfile?.name && editorProfile.name !== '未命名編輯人' ? editorProfile.name : '')}"></label><label>共享空間邀請碼<input id="addSharedJoinInvite" autocomplete="off" spellcheck="false" placeholder="貼上共享空間邀請碼"></label><div class="shared-switcher-actions"><button type="button" id="confirmJoinOtherSpace" class="app-btn app-btn-primary app-btn-block">加入並切換至此空間</button><button type="button" id="backToSharedSwitcher" class="app-btn app-btn-secondary app-btn-block">返回空間列表</button></div></div>`,
      'sharedAddSpace'
    );
    disposeFeature=()=>{active=false;};
    $('backToSharedSwitcher').onclick=openSharedSwitcher;
    const joinBtn=$('confirmJoinOtherSpace');
    joinBtn.onclick=caught(async()=>{
      if(!active||operating||busy)return;
      const name=($('addSharedJoinName')?.value||'').trim();
      if(!name||name.length>30)throw new Error('請填寫用戶名稱（最多 30 字）');
      const [id,token,ownerToken]=decodeInvite($('addSharedJoinInvite')?.value||'');
      operating=true;joinBtn.disabled=true;joinBtn.classList.add('is-loading');joinBtn.textContent='加入中…';
      const epoch=sharedResetEpoch;
      const prevConn=connection?structuredClone(connection):null;
      const prevData=structuredClone(sharedData);
      const prevBase=sharedBase?structuredClone(sharedBase):null;
      try {
        if(connection?.dirty&&navigator.onLine)await sync(false);
        if(epoch!==sharedResetEpoch||!isGoogleSignedIn())return;
        const profile={id:editorProfile?.id||crypto.randomUUID(),name,avatar:validAvatar(editorProfile?.avatar)?editorProfile.avatar:''};
        localStorage.setItem(EDITOR_PROFILE,JSON.stringify(profile));editorProfile=profile;
        const next={endpoint:SYNC_ENDPOINT,id,token,...(ownerToken?{ownerToken}:{}),editorToken:randomHex(32),revision:0,dirty:false};
        const remote=await request(next,'POST',{revision:0,action:'registerMember',asMember:!ownerToken});
        if(epoch!==sharedResetEpoch||!isGoogleSignedIn())return;
        if(!remote?.snapshot)throw new Error('共享空間不存在或邀請碼已失效');
        const data=L.validateSnapshot(remote.snapshot);
        stopLiveUpdates();clearTimeout(syncTimer);
        liveBlockedKey='';syncRetryCount=0;editorRoom=null;editorRecord=null;sharedMemberRegisteredKey='';conflict=null;
        connection={...next,revision:remote.revision,dirty:false,needsRead:false,isolated:true,status:'已同步',lastSyncedAt:Date.now()};
        generation++;
        rememberSharedBase(data);
        applySharedSnapshot(data,{fromRemote:true});
        persistConnection();
        refresh();
        window.ExpiryGoogleAuth?.syncSpaceBinding?.('shared',connection);
        if(active)dialog.close();
      } catch(error) {
        if(epoch===sharedResetEpoch&&isGoogleSignedIn()){
          connection=prevConn;sharedData=prevData;sharedBase=prevBase;
          persistConnection();refresh();
        }
        throw error;
      } finally {
        operating=false;
        if(active&&joinBtn?.isConnected){joinBtn.disabled=false;joinBtn.classList.remove('is-loading');joinBtn.textContent='加入並切換至此空間';}
      }
    });
  }
  if($('btnSharedPlantName'))$('btnSharedPlantName').onclick=openSharedGardenDetail;
  if($('btnSharedSpaceSwitcher'))$('btnSharedSpaceSwitcher').onclick=openSharedSwitcher;
  setInterval(()=>{if(B&&!document.hidden&&lastRenderedDay&&lastRenderedDay!==app.today()){renderBotanical();renderSharedGarden();syncAndroidWidget();}},60000);
  setInterval(()=>{if(!document.hidden)syncAndroidWidget();},15*60*1000);
  function renderWaterReminderSettings(botanicalState) {
    if(!B)return;
    const cfg=loadWaterReminder();
    const sw=$('toggleWateringReminder'), timeInput=$('wateringReminderTime'), desc=$('settingsWateringReminderDesc');
    if(sw)sw.checked=cfg.enabled;
    if(timeInput){timeInput.value=cfg.time;timeInput.disabled=!cfg.enabled;}
    if(desc){
      if(!cfg.enabled)desc.textContent='每天固定時間提醒為植物澆水（已關閉）';
      else {
        const next=B.nextWateringReminderDate(cfg,botanicalState||loadBotanicalState(),new Date());
        const nextStr=next?next.toLocaleString('zh-TW',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):cfg.time;
        desc.textContent=app.native()?`下次提醒：${nextStr}（當日已澆水會自動順延）`:`已開啟 ${cfg.time}（網頁版需開啟頁面；Android App 支援背景提醒）`;
      }
    }
  }
  if($('toggleWateringReminder'))$('toggleWateringReminder').onchange=async e=>{
    if(!B)return;
    const enabled=e.target.checked;
    if(enabled){
      const ok=await app.permission();
      if(!ok&&typeof app.requestPermission==='function'){
        const granted=await app.requestPermission();
        if(!granted&&app.native()){e.target.checked=false;app.toast('尚未取得通知權限，請在系統設定開啟');return;}
      }
    }
    const cfg=loadWaterReminder();
    saveWaterReminder({enabled,time:cfg.time});
    renderWaterReminderSettings();
    await app.syncWateringReminder?.();
    app.toast(enabled?`已開啟每日 ${cfg.time} 澆水提醒`:'已關閉每日澆水提醒');
  };
  if($('wateringReminderTime'))$('wateringReminderTime').onchange=async e=>{
    if(!B)return;
    const cfg=loadWaterReminder();
    const next=B.validateWaterReminderConfig({enabled:cfg.enabled,time:e.target.value});
    saveWaterReminder(next);
    renderWaterReminderSettings();
    await app.syncWateringReminder?.();
    app.toast(`澆水提醒時間已更新為 ${next.time}`);
  };

  function updateSharedSyncTime() {
    const label=$('sharedLastSyncTime');if(!label)return;
    label.textContent=connection?.lastSyncedAt
      ? '上次同步：'+new Date(connection.lastSyncedAt).toLocaleString('zh-TW',{hour12:false,timeZone:'Asia/Taipei'})
      : '尚未同步';
  }
  function refresh() {
    const signedIn=isGoogleSignedIn();
    if(!signedIn&&connection){resetSharedSpace();return;}
    updateSharedSyncTime();
    const list=document.documentElement.dataset.screenFit==='tablet';document.body.classList.toggle('compact-list-mode',list);
    const last=read(BACKUP,null);$('lastBackupText').textContent=last?'上次備份：'+new Date(last).toLocaleString('zh-TW',{hour12:false}):'尚未備份，建議定期匯出';
    $('syncStatus').textContent=!signedIn?'請先登入 Google 帳號以使用共享空間':connection?(connection.status||'待同步')+(connection.lastSyncedAt?' · '+new Date(connection.lastSyncedAt).toLocaleString('zh-TW',{hour12:false}):''):'尚未連線；可建立或加入共享空間';
    const manageDesc=$('manageSharedSpaceDesc');
    if(manageDesc){
      if(!signedIn)manageDesc.textContent='登入 Google 帳號即可使用共享空間';
      else if(connection)manageDesc.textContent=`${(connection.name||'').trim()||`空間 ${connection.id.slice(0,8)}`} · 成員、邀請與編輯人`;
      else manageDesc.textContent='尚未加入空間，點擊建立或加入';
    }
    const profileRow=$('sharedEditorProfileSettings');
    if(profileRow){
      profileRow.querySelector('.settings-icon')?.replaceChildren(editorAvatar(signedIn?editorProfile:null));
      const desc=profileRow.querySelector('.settings-desc');
      if(desc)desc.textContent=signedIn?(editorProfile?.name||'自訂編輯人名稱與頭像'):'登入 Google 帳號後即可設定';
    }
    renderBotanical();
    renderSharedGarden();
    renderSharedSpaceSwitcherPill();
    renderSharedBoardBar();
    renderShared();
    syncAndroidWidget();
    startLiveUpdates();
  }
  document.addEventListener('expiry-data-change',()=>{changed();syncAndroidWidget();});
  window.addEventListener('online',()=>{resetLiveBackoffAndStart();if(connection?.dirty)sync(false);else if(connection&&connection.revision>0)sync(false);});
  window.addEventListener('offline',stopLiveUpdates);
  window.addEventListener('pagehide',stopLiveUpdates);
  window.addEventListener('pageshow',e=>{if(e.persisted){resetLiveBackoffAndStart();}});
  window.addEventListener('focus',checkWidgetLaunchAction);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stopLiveUpdates();else {if(B&&lastRenderedDay!==app.today()){renderBotanical();renderSharedGarden();}syncAndroidWidget();resetLiveBackoffAndStart();if(connection?.dirty)sync(false);checkWidgetLaunchAction();}});
  // 啟動後分批背景預熱（圖鑑 32 種花朵 SVG、8 位訪客 SVG、今日抽籤資料、旅遊清單與音效引擎），讓點擊任何功能都即時順暢
  function scheduleStartupPreload() {
    const runIdle = (fn, delay) => {
      setTimeout(() => {
        if (typeof window.requestIdleCallback === 'function') {
          window.requestIdleCallback(() => { try { fn(); } catch {} }, { timeout: 600 });
        } else {
          try { fn(); } catch {}
        }
      }, delay);
    };
    // 1. 預先渲染旅遊行程清單，切換至「旅遊行程」免重建 DOM
    runIdle(() => {
      window.dispatchEvent(new Event('app:preload-trips'));
    }, 180);
    // 2. 分批預熱全植物圖鑑 32 種花朵 SVG（寫入 botanical.js 快取）
    if (B && typeof B.getAllCatalogEntries === 'function' && typeof B.renderFlowerPortraitSvg === 'function') {
      const catalog = B.getAllCatalogEntries();
      const mid = Math.ceil(catalog.length / 2);
      runIdle(() => {
        for (let i = 0; i < mid; i++) B.renderFlowerPortraitSvg(catalog[i].id);
      }, 320);
      runIdle(() => {
        for (let i = mid; i < catalog.length; i++) B.renderFlowerPortraitSvg(catalog[i].id);
      }, 520);
    }
    // 3. 預熱 8 位花間訪客 SVG（原色與剪影）與今日運勢籤資料
    runIdle(() => {
      if (B && typeof B.getAllVisitors === 'function' && typeof B.renderVisitorSvg === 'function') {
        for (const v of B.getAllVisitors()) {
          B.renderVisitorSvg(v.id);
          B.renderVisitorSvg(v.id, { silhouette: true });
        }
      }
      if (B && typeof B.generateDailySlip === 'function') {
        B.generateDailySlip(loadBotanicalState(), app.data().items, app.today(), new Date());
      }
    }, 700);
    // 4. 首次觸控即靜默預熱 Web AudioContext，消除第一次點訪客/澆水/抽籤的音效延遲
    const warmAudioOnce = () => {
      try {
        const ctx = getAudioCtx();
        if (ctx) getSoundMaster(ctx);
      } catch {}
    };
    window.addEventListener('pointerdown', warmAudioOnce, { once: true, passive: true });
  }
  async function batchAddLocalToShared(sourceItems) {
    if (!requireGoogleAuthForShared('請先登入 Google 帳號，即可將物品加入共享空間')) throw new Error('請先登入 Google 帳號');
    if (!connection) throw new Error('請先建立或加入共享空間');
    if (!Array.isArray(sourceItems) || !sourceItems.length) return [];
    const room = connection;
    const copies = [];
    const catMap = new Map();
    const localCats = app.categories();
    for (const source of sourceItems) {
      if (!source || typeof source !== 'object') continue;
      const copy = structuredClone(source);
      if (copy.usageState === 'pending') {
        copy.usageState = 'active';
        if (!copy.startDate) copy.startDate = app.today();
        copy.plannedStartDate = null;
      }
      copy.id = crypto.randomUUID();
      copy.createdAt = copy.updatedAt = Date.now();
      catMap.set(copy.id, structuredClone(localCats[source.category] || { label: '其他', emoji: '📦', items: [] }));
      copies.push(copy);
    }
    const prepared = await sharedSnapshot({ items: copies, settings: {} });
    if (connection !== room) throw new Error('共享空間已變更，請重新操作');
    const createdIds = [];
    mutateShared(data => {
      const key = 'lifespan_tracker_custom_categories_v1';
      let cats = {};
      try { cats = JSON.parse(data.settings[key] || '{}'); } catch { cats = {}; }
      const existingCats = sharedCategories();
      const bySig = new Map();
      for (const [id, val] of Object.entries(existingCats)) bySig.set(categorySignature(val), id);
      for (let i = prepared.items.length - 1; i >= 0; i--) {
        const record = prepared.items[i];
        const rawCategory = catMap.get(record.id) || { label: '其他', emoji: '📦', items: [] };
        const category = stripCategoryMeta(rawCategory);
        const presetId = resolvePresetCategoryId(record.category, rawCategory);
        if (presetId && existingCats[presetId]) {
          record.category = presetId;
        } else {
          const sig = categorySignature(category);
          const existing = existingCats[record.category];
          if (!existing || categorySignature(existing) !== sig) {
            if (bySig.has(sig)) {
              record.category = bySig.get(sig);
            } else {
              const newCatId = 'shared_' + crypto.randomUUID();
              cats[newCatId] = category;
              existingCats[newCatId] = category;
              bySig.set(sig, newCatId);
              record.category = newCatId;
            }
          }
        }
        data.items.unshift(record);
        createdIds.push(record.id);
      }
      data.settings[key] = JSON.stringify(cats);
    });
    return createdIds;
  }

  async function batchRemoveSharedByIds(ids) {
    if (!connection || !Array.isArray(ids) || !ids.length) return;
    const idSet = new Set(ids);
    mutateShared(data => {
      data.items = data.items.filter(x => !idSet.has(x.id));
    });
  }

  async function batchDeleteSharedItems(ids) {
    if (!connection || !Array.isArray(ids) || !ids.length) return;
    const idSet = new Set(ids);
    const now = Date.now();
    mutateShared(data => {
      const keep = [];
      for (const item of data.items) {
        if (idSet.has(item.id)) {
          data.recentlyDeletedItems.unshift({ ...item, deletedAt: now });
        } else {
          keep.push(item);
        }
      }
      data.items = keep;
    });
  }

  async function batchRestoreSharedItems(ids) {
    if (!connection || !Array.isArray(ids) || !ids.length) return;
    const idSet = new Set(ids);
    mutateShared(data => {
      const keepTrash = [];
      const toRestore = [];
      for (const item of data.recentlyDeletedItems) {
        if (idSet.has(item.id)) {
          const clean = { ...item };
          delete clean.deletedAt;
          toRestore.push(clean);
        } else {
          keepTrash.push(item);
        }
      }
      data.recentlyDeletedItems = keepTrash;
      for (let i = toRestore.length - 1; i >= 0; i--) {
        data.items.unshift(toRestore[i]);
      }
    });
  }

  async function batchCopySharedToLocal(sourceItems, targetState = 'active') {
    if (!Array.isArray(sourceItems) || !sourceItems.length) return [];
    const localSnap = snapshot();
    const localCats = structuredClone(app.categories());
    const sharedCats = sharedCategories();
    const customKey = 'lifespan_tracker_custom_categories_v1';
    let customCats = {};
    try { customCats = JSON.parse(localSnap.settings[customKey] || '{}'); } catch { customCats = {}; }
    let customChanged = false;
    const matchedCatBySignature = new Map();
    for (const [id, val] of Object.entries(localCats)) matchedCatBySignature.set(categorySignature(val), id);
    const now = Date.now();
    const createdIds = [];
    for (let i = sourceItems.length - 1; i >= 0; i--) {
      const source = sourceItems[i];
      if (!source || typeof source !== 'object') continue;
      const copy = structuredClone(source);
      for (const k of SHARED_ONLY_FIELDS) delete copy[k];
      copy.id = crypto.randomUUID();
      copy.createdAt = copy.updatedAt = now;
      if (targetState === 'pending') {
        copy.usageState = 'pending';
        copy.plannedStartDate = copy.plannedStartDate || null;
      } else {
        copy.usageState = 'active';
        if (!copy.startDate) copy.startDate = app.today();
        copy.plannedStartDate = null;
      }
      const rawCat = sharedCats[source.category] || { label: '其他', emoji: '📦', items: [] };
      const cat = stripCategoryMeta(rawCat);
      const presetId = resolvePresetCategoryId(source.category, rawCat);
      if (presetId && localCats[presetId]) {
        copy.category = presetId;
      } else {
        const sig = categorySignature(cat);
        const existing = localCats[copy.category];
        if (!existing || categorySignature(existing) !== sig) {
          if (matchedCatBySignature.has(sig)) {
            copy.category = matchedCatBySignature.get(sig);
          } else {
            const id = 'local_' + crypto.randomUUID();
            customCats[id] = cat;
            localCats[id] = cat;
            matchedCatBySignature.set(sig, id);
            copy.category = id;
            customChanged = true;
          }
        }
      }
      localSnap.items.unshift(copy);
      createdIds.push(copy.id);
    }
    if (customChanged) localSnap.settings[customKey] = JSON.stringify(customCats);
    await applySnapshot(localSnap, { recovery: false });
    changed();
    return createdIds;
  }

  cleanupSharedDeleted();backfillCachedEditors();refresh();if(connection)setTimeout(()=>sync(false),500);setTimeout(checkWidgetLaunchAction,350);scheduleStartupPreload();
  async function restoreSharedFromAccount(entry, { force = false, fromInvite = false, keepOtherCaches = false, instantSwitch = false } = {}) {
    if(!isGoogleSignedIn()||!entry||!entry.id||!entry.token)return false;
    if(!fromInvite&&!force&&connection&&connection.id===entry.id)return true;
    if(!fromInvite&&connection&&!force)return false;
    const prevConnection=connection?structuredClone(connection):null;
    const prevSharedData=structuredClone(sharedData);
    const prevSharedBase=sharedBase?structuredClone(sharedBase):null;
    if(keepOtherCaches&&connection?.id&&sharedData){
      touchSharedMemCache(connection.id,{
        data:structuredClone(sharedData),
        base:sharedBase?structuredClone(sharedBase):null,
        revision:connection.revision||0,
        lastSyncedAt:connection.lastSyncedAt||null,
        members:Array.isArray(connection.members)?structuredClone(connection.members):[],
        accountSubs:Array.isArray(connection.accountSubs)?[...connection.accountSubs]:[]
      });
    }
    const next={
      endpoint:SYNC_ENDPOINT,
      id:entry.id,
      token:entry.token,
      // 接受他人邀請時，強制清除 ownerToken 降為一般 member，並核發全新 editorToken 讓曾被移除裝置可重新加入
      ownerToken:fromInvite?'':(entry.ownerToken||''),
      editorToken:fromInvite?randomHex(32):(entry.editorToken||randomHex(32)),
      name:typeof entry.name==='string'?entry.name.trim().slice(0,30):(prevConnection?.id===entry.id?prevConnection.name||'':''),
      revision:0,
      dirty:false,
      isolated:true,
      needsRead:true,
      connectedAt:Date.now(),
      status:'同步中',
      lastSyncedAt:null
    };
    const restoreEpoch=sharedResetEpoch;
    if(fromInvite) {
      try {
        const remote=await request(next,'POST',{revision:0,action:'registerMember',asMember:true});
        if(restoreEpoch!==sharedResetEpoch||!isGoogleSignedIn())return false;
        if(!remote||!remote.snapshot)return false;
        const data=L.validateSnapshot(remote.snapshot);
        stopLiveUpdates();clearTimeout(syncTimer);
        if(!keepOtherCaches){
          const keys=Object.keys(localStorage).filter(key=>key.startsWith(SHARED_DATA)||key.startsWith(SHARED_BASE)||key===SHARED_UI);
          keys.forEach(key=>localStorage.removeItem(key));
          largeStore.delPrefixes([SHARED_DATA,SHARED_BASE]);
        }
        liveBlockedKey='';syncRetryCount=0;editorRoom=null;editorRecord=null;sharedMemberRegisteredKey='';
        connection={
          ...next,
          revision:remote.revision||1,
          dirty:false,
          needsRead:false,
          members:Array.isArray(remote.members)?remote.members:[],
          accountSubs:Array.isArray(remote.accountSubs)?remote.accountSubs:[],
          status:'已同步',
          lastSyncedAt:Date.now()
        };
        conflict=null;
        generation++;
        rememberSharedBase(data);
        applySharedSnapshot(data,{fromRemote:true});
        persistConnection();
        refresh();
        window.ExpiryGoogleAuth?.syncSpaceBinding?.('shared',connection);
        try{document.dispatchEvent(new CustomEvent('expiry-shared-members-updated'));}catch{}
        return true;
      } catch {
        if(restoreEpoch===sharedResetEpoch&&isGoogleSignedIn()){
          connection=prevConnection;
          sharedData=prevSharedData;
          sharedBase=prevSharedBase;
        }
        return false;
      }
    }
    if(force&&connection){
      stopLiveUpdates();clearTimeout(syncTimer);
      if(!keepOtherCaches){
        const keys=Object.keys(localStorage).filter(key=>key.startsWith(SHARED_DATA)||key.startsWith(SHARED_BASE)||key===SHARED_UI);
        keys.forEach(key=>localStorage.removeItem(key));
        largeStore.delPrefixes([SHARED_DATA,SHARED_BASE]);
      }
      liveBlockedKey='';syncRetryCount=0;editorRoom=null;editorRecord=null;sharedMemberRegisteredKey='';
    }
    let cachedSnap=null, cachedBaseSnap=null, cachedMeta=null;
    if(keepOtherCaches){
      const mem=getSharedMemCache(entry.id);
      if(mem?.data){
        cachedSnap=structuredClone(mem.data);
        cachedBaseSnap=mem.base?structuredClone(mem.base):null;
        cachedMeta=mem;
      } else if(largeStore.available){
        try {
          const [rawData,rawBase]=await Promise.all([
            largeStore.get(SHARED_DATA+entry.id),
            largeStore.get(SHARED_BASE+entry.id)
          ]);
          if(restoreEpoch!==sharedResetEpoch||!isGoogleSignedIn())return false;
          if(rawData)cachedSnap=L.validateSnapshot(rawData);
          if(rawBase)cachedBaseSnap=L.validateSnapshot(rawBase);
        } catch {}
      }
    }
    if(restoreEpoch!==sharedResetEpoch||!isGoogleSignedIn())return false;
    connection={
      ...next,
      ...(cachedMeta?{
        revision:cachedMeta.revision||0,
        lastSyncedAt:cachedMeta.lastSyncedAt||null,
        members:cachedMeta.members||[],
        accountSubs:cachedMeta.accountSubs||[],
        status:'已同步'
      }:{})
    };
    sharedData=cachedSnap||emptyShared();
    sharedBase=cachedBaseSnap||cachedSnap||null;
    conflict=null;
    generation++;
    recordSharedCacheAccess(entry.id);
    persistConnection();
    refresh();
    if(instantSwitch&&cachedSnap){
      // 已有本機／記憶體快取時立即完成切換並關閉彈窗，雲端增量同步改在背景進行
      sync(false).catch(()=>{});
      return true;
    }
    try {
      await sync(false);
      return Boolean(connection&&connection.id===entry.id&&connection.revision>0);
    } catch { return false; }
  }
  function ensureDefaultEditorFromGoogle(googleUser) {
    const gName=typeof googleUser?.name==='string'?googleUser.name.trim().slice(0,30):'';
    if(!gName)return false;
    const currentName=typeof editorProfile?.name==='string'?editorProfile.name.trim():'';
    if(currentName&&currentName!=='未命名編輯人')return false;
    const profile={id:editorProfile?.id||crypto.randomUUID(),name:gName,avatar:validAvatar(editorProfile?.avatar)?editorProfile.avatar:''};
    localStorage.setItem(EDITOR_PROFILE,JSON.stringify(profile));
    editorProfile=profile;
    const settingsRow=$('sharedEditorProfileSettings');
    if(settingsRow){settingsRow.querySelector('.settings-icon')?.replaceChildren(editorAvatar(profile));const desc=settingsRow.querySelector('.settings-desc');if(desc)desc.textContent=profile.name;}
    return true;
  }
  async function resetForLogout() {
    clearTimeout(widgetSyncTimer);widgetSyncTimer=null;
    resetSharedSpace();
    sharedMemCache.clear();
    shopping=[];
    for(const key of [SHOP,BACKUP,RECOVERY,EDITOR_PROFILE,SHARED_CACHE_ORDER_KEY,'lifespan_botanical_dev_v1']) {
      try { localStorage.removeItem(key); } catch {}
    }
    await largeStore.delPrefixes([SHARED_DATA,SHARED_BASE,RECOVERY]);
    editorProfile=null;
    const settingsRow=$('sharedEditorProfileSettings');
    if(settingsRow){
      settingsRow.querySelector('.settings-icon')?.replaceChildren(editorAvatar(null));
      const desc=settingsRow.querySelector('.settings-desc');
      if(desc)desc.textContent='登入 Google 帳號後即可設定';
    }
    refresh();
    syncAndroidWidget();
  }
  function getKnownMemberAvatars() {
    if(!isGoogleSignedIn())return [];
    const out=[];
    const seen=new Set();
    const push=(entry)=>{
      if(!entry||typeof entry!=='object')return;
      const name=String(entry.name||'').trim();
      const avatar=validAvatar(entry.avatar)?entry.avatar:'';
      if(!name||!avatar)return;
      const key=`${entry.id||''}|${name}`;
      if(seen.has(key))return;
      seen.add(key);
      out.push({id:String(entry.id||''),name,avatar});
    };
    if(editorProfile)push(editorProfile);
    if(Array.isArray(connection?.members)){
      for(const m of connection.members)push(m);
    }
    if(Array.isArray(sharedData?.boardMessages)){
      const sortedMsgs=[...sharedData.boardMessages].sort((a,b)=>(Number(b?.createdAt)||0)-(Number(a?.createdAt)||0));
      for(const msg of sortedMsgs)push(msg?.author);
    }
    const allSharedItems=[...(sharedData?.items||[]),...(sharedData?.archivedItems||[]),...(sharedData?.recentlyDeletedItems||[])];
    if(allSharedItems.length){
      const sortedItems=allSharedItems.sort((a,b)=>(Number(b?.updatedAt)||0)-(Number(a?.updatedAt)||0));
      for(const item of sortedItems){
        push(item?.lastEditedBy);
        push(item?.createdBy);
        push(item?.claimedBy);
      }
    }
    return out;
  }
  return {snapshot,backup,previewImport,fillForm,validateForm,decorate,decorateCard,logItemUsage,onItemArchived,openMonthlyDigestModal,openWidgetPreviewModal,syncWidget:syncAndroidWidget,openDailySlip,openSharedGardenDetail,openImageViewer:(...args)=>window.openImageViewer?.(...args),refresh,sheet,changed,sync,applySnapshot,openSharedItem,prepareSharedEditor,quickShared,sharedSnapshot:()=>structuredClone(sharedData),applySharedSnapshot,sharedCategories,sharedIcon,saveSharedItem,sharedAction,openSharedCategories,openSharedPicker,sharedConnected:()=>!!connection,getSharedConnection:()=>connection?{...connection}:null,getKnownMemberAvatars,restoreSharedFromAccount,ensureDefaultEditorFromGoogle,resetForLogout,sharedFilter:()=>sharedUI.filter,openSharedSettings:openShared,batchAddLocalToShared,batchRemoveSharedByIds,batchDeleteSharedItems,batchRestoreSharedItems,batchCopySharedToLocal};
};
