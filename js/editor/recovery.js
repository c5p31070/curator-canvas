// このブラウザの未共有データと縮尺変更前の控え。チーム・利用者・展覧会・タブ単位で区別する。
(() => {
    const session = window.crypto?.randomUUID?.() || Date.now()+'-'+Math.random();
    const scope = () => window.CURATOR_TEAM && window.CURATOR_USER && canEditSharedVenue()
        ? JSON.stringify([window.CURATOR_TEAM.id,window.CURATOR_USER.id]) : null;
    let database, queue = Promise.resolve();
    const open = () => database ||= new Promise((resolve,reject)=>{
        const request = indexedDB.open('curator-canvas-recovery',1);
        request.onupgradeneeded = () => request.result.createObjectStore('snapshots',{keyPath:'key'})
            .createIndex('scope','scope');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    function transaction(mode,action) {
        const task = queue.then(async()=>{
            const db = await open();
            return new Promise((resolve,reject)=>{
                const tx = db.transaction('snapshots',mode);
                const request = action(tx.objectStore('snapshots'));
                tx.oncomplete = () => resolve(request.result);
                tx.onabort = () => reject(tx.error);
            });
        });
        queue = task.catch(error=>{
            console.warn('復旧用の控えを処理できませんでした。',error);
            const notice=document.getElementById('recoveryStatus');
            notice.hidden=false;
            notice.textContent='端末の復旧用保存を確認できません。共有済みの表示を確認してください。';
        });
        return task;
    }
    const keyFor = (id,kind) => JSON.stringify([scope(),id,kind,kind==='scale'?'':session]);
    window.keepRecovery = (id,json,kind='draft') => {
        if (!scope() || !id) return Promise.resolve(true);
        const key=keyFor(id,kind);
        if (!json) return transaction('readwrite',store=>store.delete(key)).then(()=>true,()=>false);
        const row={key,scope:scope(),id,kind,json,time:Date.now()};
        return transaction('readwrite',store=>store.put(row)).then(()=>true,()=>false);
    };
    window.recoveryList = async () => {
        const user=scope();
        if (!user) return [];
        const rows=await transaction('readonly',store=>store.index('scope').getAll(user)).catch(()=>[]);
        return rows.filter(row=>row.scope===scope()).sort((a,b)=>b.time-a.time);
    };
    window.deleteRecovery = row => {
        if (!row || row.scope!==scope()) return;
        return transaction('readwrite',store=>{
            const lookup=store.get(row.key);
            lookup.onsuccess=()=>{
                if (lookup.result?.time===row.time && lookup.result.json===row.json) store.delete(row.key);
            };
            return lookup;
        }).catch(()=>{});
    };
    document.getElementById('retryEquipmentDrafts').addEventListener('click',async event=>{
        if (!isAdminMode || !scope() || isTransitioning || isUndoRedoOperation || window.isCombinedPdfBusy) return;
        const button = event.currentTarget;
        button.disabled=true;
        try {
            if (!await flushSharedEquipment()) return;
            const rows=(await window.recoveryList()).filter(row=>row.kind==='equipment');
            if (!rows.length) return alert('未送信の設備はありません。');
            for (const row of rows) {
                const {revision,objects}=JSON.parse(row.json);
                const label=row.id==='walls'?'共通壁の固定設備':ALL_FLOOR_PLANS[row.id]?.title+'の照明設備';
                if (!confirm(new Date(row.time).toLocaleString('ja-JP')+' の'+label+'を再送しますか？共有先の版が一致するときだけ反映します。')) continue;
                const ok=row.id==='walls' ? await window.retryWallDraft(revision,objects)
                    : await window.retryLightingDraft(row.id,revision,objects);
                if (ok) await window.deleteRecovery(row);
                else alert('設備を再送できません。共有先の変更や通信状態を確認してください。控えは残しています。');
            }
        } finally { button.disabled=false; }
    });
    window.backupBeforeScaleChange = async value => {
        if (!window.isDiagramReady?.() || !selectedExhibitionId || !(configuredScale>0) ||
            value===configuredScale || !scope()) return true;
        if (!confirm('会場の共通縮尺を変更しますか？開いている展覧会の変更前の控えをこの端末に残します。')) return false;
        const id=selectedExhibitionId;
        const saved=await window.keepRecovery(id,getSerializedCanvasData(),'scale');
        if (!saved) alert('変更前の控えを保存できないため、縮尺変更を中止しました。');
        return saved && id===selectedExhibitionId;
    };
})();
