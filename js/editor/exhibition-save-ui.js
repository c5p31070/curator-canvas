// 展覧会名の編集・上書き保存、別名保存、新規作成とレイアウト図履歴の操作を管理します。
function refreshExhibitionSaveUi() {
    const readOnly = window.CURATOR_ROLE === 'viewer';
    const input = document.getElementById('exhibitionTitle');
    const save = document.getElementById('btnSaveData');
    const draftName = (input?.value || '').trim();
    const headerName = document.getElementById('currentExhibitionName');
    if (headerName) {
        headerName.textContent = `【${VENUE_NAMES[activeVenueId]}】${draftName || '名称未設定'}`;
        headerName.title = headerName.textContent;
        const editable = !recoveredSnapshot && !isGuestSession() && !readOnly && !exhibitionWriteBusy && Boolean(getActiveExhibitionRecord());
        headerName.setAttribute('aria-disabled',String(!editable));
        headerName.tabIndex=editable ? 0 : -1;
    }
    const titleEditor=document.getElementById('currentExhibitionTitleEditor');
    if(titleEditor)titleEditor.disabled=exhibitionWriteBusy || readOnly;
    if (input) input.disabled = exhibitionWriteBusy || readOnly;
    if (save) {
        save.textContent = '展覧会を保存';
        save.hidden = isGuestSession() || Boolean(recoveredSnapshot);
        save.disabled = exhibitionWriteBusy || readOnly || isGuestSession();
    }
    const saveAs = document.getElementById('btnSaveExhibitionAs');
    if (saveAs) saveAs.disabled = exhibitionWriteBusy || readOnly;
    const list = document.getElementById('savedExhibitions');
    if (list) list.disabled = exhibitionWriteBusy;
    const history = document.getElementById('btnExhibitionHistory');
    if (history) history.disabled = exhibitionWriteBusy;
    const remove = document.getElementById('btnDeleteExhibition');
    if (remove) remove.hidden = isGuestSession() || Boolean(recoveredSnapshot);
    if (remove) remove.disabled = exhibitionWriteBusy || readOnly || !list?.value;
}
window.refreshExhibitionSaveUi = refreshExhibitionSaveUi;

window.rebaseExhibitionHistoryTitle = (oldTitle, title) => {
    const update = raw => {
        const state = JSON.parse(raw);
        if ((state.exhibitionTitle || '').trim() === oldTitle) state.exhibitionTitle = title;
        return JSON.stringify(state);
    };
    historyStack = historyStack.map(update);
    redoStack = redoStack.map(update);
};

document.addEventListener('DOMContentLoaded', () => {
    const headerName=document.getElementById('currentExhibitionName');
    const titleEditor=document.getElementById('currentExhibitionTitleEditor');
    let editingTitle=false,titleSourceId='',titleCommit=null;
    const closeTitleEditor=()=>{
        editingTitle=false;titleSourceId='';titleEditor.hidden=true;headerName.hidden=false;
        titleEditor.setCustomValidity('');refreshExhibitionSaveUi();
    };
    const editTitle=()=>{
        const record=getActiveExhibitionRecord();
        if(isGuestSession() || editingTitle || !record || exhibitionWriteBusy || isTransitioning || isUndoRedoOperation ||
            window.CURATOR_ROLE==='viewer' || window.isCombinedPdfBusy || window.isLayoutVariantBusy?.())return;
        window.flushPendingItemEditHistory?.();
        editingTitle=true;titleSourceId=record.id;
        titleEditor.value=document.getElementById('exhibitionTitle').value;
        titleEditor.hidden=false;headerName.hidden=true;titleEditor.focus();titleEditor.select();
    };
    window.isExhibitionTitleEditing=()=>editingTitle;
    window.commitExhibitionTitleEdit=()=>{
        if(!editingTitle)return Promise.resolve(true);
        if(titleCommit)return titleCommit;
        const title=titleEditor.value.trim();
        if(!title){titleEditor.setCustomValidity('展覧会名を入力してください。');titleEditor.reportValidity();return Promise.resolve(false);}
        if(titleSourceId!==selectedExhibitionId){closeTitleEditor();return Promise.resolve(false);}
        if(title===document.getElementById('exhibitionTitle').value.trim()){closeTitleEditor();return Promise.resolve(true);}
        // 非同期処理前にPromiseを保持し、blurとEnterで二重保存しない。
        titleCommit=Promise.resolve().then(async()=>{
            try {
                const saved=await saveExhibitionSnapshot({title});
                if(saved){closeTitleEditor();return true;}
                titleEditor.focus();return false;
            } catch(error){
                console.error('展覧会名を変更できませんでした:',error);
                alert('展覧会名を変更できませんでした。通信状態を確認してください。');
                titleEditor.focus();return false;
            }
        }).finally(()=>{titleCommit=null;});
        return titleCommit;
    };
    headerName.addEventListener('dblclick',editTitle);
    headerName.addEventListener('keydown',event=>{
        if(!event.isComposing && ['Enter','F2'].includes(event.key)){event.preventDefault();editTitle();}
    });
    titleEditor.addEventListener('input',()=>titleEditor.setCustomValidity(''));
    titleEditor.addEventListener('keydown',event=>{
        event.stopPropagation();
        if(event.isComposing || event.keyCode===229)return;
        if(event.key==='Enter'){event.preventDefault();window.commitExhibitionTitleEdit();}
        if(event.key==='Escape' && !titleCommit){event.preventDefault();closeTitleEditor();}
    });
    titleEditor.addEventListener('blur',()=>{if(editingTitle)window.commitExhibitionTitleEdit();});
    const copyDialog=document.getElementById('saveExhibitionAsDialog');
    const copyTitle=document.getElementById('saveExhibitionAsTitle');
    const copyStatus=document.getElementById('saveExhibitionAsStatus');
    const copyConfirm=document.getElementById('btnConfirmSaveExhibitionAs');
    const copyCancel=document.getElementById('btnCancelSaveExhibitionAs');
    let copyBusy=false;
    document.getElementById('btnSaveExhibitionAs').addEventListener('click',async()=>{
        if(editingTitle && !await window.commitExhibitionTitleEdit())return;
        if(exhibitionWriteBusy || isTransitioning || isUndoRedoOperation || window.CURATOR_ROLE==='viewer' ||
            window.isCombinedPdfBusy || window.isLayoutVariantBusy?.() || !window.isDiagramReady?.() || copyDialog.open)return;
        window.flushPendingItemEditHistory?.();
        const title=document.getElementById('exhibitionTitle').value.trim() || '展覧会';
        copyTitle.value=title;
        copyStatus.textContent='';copyDialog.showModal();copyTitle.focus();copyTitle.select();
    });
    copyCancel.addEventListener('click',()=>{if(!copyBusy)copyDialog.close();});
    copyDialog.addEventListener('cancel',event=>{if(copyBusy)event.preventDefault();});
    document.getElementById('saveExhibitionAsForm').addEventListener('submit',async event=>{
        event.preventDefault();
        const title=copyTitle.value.trim();
        if(copyBusy || exhibitionWriteBusy || !title || window.CURATOR_ROLE==='viewer')return;
        copyBusy=true;copyConfirm.disabled=copyCancel.disabled=copyTitle.disabled=true;
        copyStatus.textContent='別の展覧会として保存しています…';
        try {
            if(await saveExhibitionSnapshot({saveAs:true,title}))copyDialog.close();
            else copyStatus.textContent='別名保存できませんでした。名前の重複や通信状態を確認してください。';
        } catch(error){
            console.error('別名保存に失敗しました:',error);
            copyStatus.textContent='別名保存できませんでした。通信状態を確認してください。';
        } finally {
            copyBusy=false;copyConfirm.disabled=copyCancel.disabled=copyTitle.disabled=false;
        }
    });
    const dialog = document.getElementById('newExhibitionDialog');
    const form = document.getElementById('newExhibitionForm');
    const status = document.getElementById('newExhibitionStatus');
    const create = document.getElementById('btnCreateExhibition');
    const venueSelect = document.getElementById('newExhibitionVenue');
    const nameInput = document.getElementById('newExhibitionName');
    const historyList = document.getElementById('exhibitionHistoryList');
    const openSaved = document.getElementById('btnOpenSavedFromNew');
    const retrySaved = document.getElementById('btnRefreshSavedFromDialog');
    const cancel = document.getElementById('btnCancelNewExhibition');
    let savedMode = false, dialogBusy = false, listLoading = false, listRequest = 0;
    const updateDialogControls = () => {
        create.hidden = savedMode;
        create.disabled = dialogBusy || savedMode || window.CURATOR_ROLE === 'viewer';
        nameInput.disabled = venueSelect.disabled = dialogBusy || savedMode;
        openSaved.disabled = cancel.disabled = dialogBusy;
        historyList.setAttribute('aria-busy',String(dialogBusy || listLoading));
        historyList.querySelectorAll('button').forEach(button=>{button.disabled=dialogBusy || listLoading;});
        retrySaved.disabled = dialogBusy || listLoading;
    };
    const setDialogMode = saved => {
        savedMode = saved;
        listRequest++;
        listLoading = false;
        document.getElementById('newExhibitionFields').hidden = saved;
        document.getElementById('openSavedExhibitionPanel').hidden = !saved;
        document.getElementById('newExhibitionHeading').textContent = saved ? 'レイアウト図履歴' : '新規展覧会';
        openSaved.textContent = 'レイアウト図履歴';
        openSaved.hidden = saved || window.CURATOR_ROLE === 'viewer';
        openSaved.setAttribute('aria-expanded', String(saved));
        status.textContent = '';
        updateDialogControls();
    };
    let recoveryRows = [];
    const backupPanel = document.getElementById('localBackupPanel');
    const backupList = document.getElementById('localBackupList');
    const backupSize = bytes => bytes < 1048576 ? Math.ceil(bytes/1024)+' KB' : (bytes/1048576).toFixed(1)+' MB';
    function renderBackups() {
        backupList.replaceChildren();
        backupPanel.hidden = !recoveryRows.length;
        let total = 0;
        for (const row of recoveryRows) {
            const bytes = new Blob([row.json]).size;
            total += bytes;
            const line = document.createElement('div');
            const label = document.createElement('span');
            let title = cloudExhibitionCache.find(item=>item.id===row.id)?.title;
            if (row.kind==='equipment') title = row.id==='walls' ? '固定設備' : ALL_FLOOR_PLANS[row.id]?.title+'の照明';
            else if (!title) {
                try { title = JSON.parse(row.json).exhibitionTitle; } catch {}
            }
            const kind = row.kind==='scale' ? '縮尺変更前' : '未共有';
            label.textContent = [title || '名称未設定',kind,new Date(row.time).toLocaleString('ja-JP'),backupSize(bytes)].join(' · ');
            line.appendChild(label);
            // 再送用の設備と作業中の控えは削除対象から外す。
            if (row.kind!=='equipment' && row.id!==selectedExhibitionId && row.key!==recoveredSnapshot?.key) {
                const remove = document.createElement('button');
                remove.type='button';
                remove.className='btn btn-secondary';
                remove.textContent='控えを削除';
                remove.addEventListener('click',async()=>{
                    if (dialogBusy || listLoading || row.id===selectedExhibitionId ||
                        !confirm(label.textContent+'\nこの端末の控えを削除しますか？元に戻せません。共有データは残ります。')) return;
                    dialogBusy=true;
                    updateDialogControls();
                    try {
                        await window.deleteRecovery(row);
                        recoveryRows=await window.recoveryList();
                        if (recoveryRows.some(r=>r.key===row.key)) status.textContent='控えが更新されたか、削除できませんでした。';
                        renderBackups();
                        window.refreshExhibitionDialogList();
                    } finally { dialogBusy=false; updateDialogControls(); }
                });
                line.appendChild(remove);
            }
            backupList.appendChild(line);
        }
        document.getElementById('localBackupTotal').textContent = '端末の控え　'+recoveryRows.length+'件 · 約'+backupSize(total);
    }
    window.refreshExhibitionDialogList = () => {
        const records = [...(window.CURATOR_SUPABASE_CONFIG ? cloudExhibitionCache : getSavedExhibitions())]
            .sort((a, b) => (b.updated_at || b.updatedAt || '').localeCompare(a.updated_at || a.updatedAt || ''));
        historyList.replaceChildren();
        if(!records.length){
            const empty=document.createElement('p');empty.className='exhibition-history-empty';
            empty.textContent='保存済みのレイアウト図はありません。';historyList.appendChild(empty);
        }
        for (const record of records) {
            let data = record.data;
            if (typeof data === 'string') { try { data = JSON.parse(data); } catch { data = null; } }
            const button=document.createElement('button');button.type='button';button.className='exhibition-history-item';
            button.dataset.exhibitionId=record.id;
            const title=document.createElement('span');title.className='exhibition-history-title';
            title.textContent=record.title || '名称未設定';
            const meta=document.createElement('span');meta.className='exhibition-history-meta';
            const date=new Date(record.updated_at || record.updatedAt || '');
            meta.textContent=VENUE_NAMES[venueOf(data)] + (Number.isNaN(date.getTime()) ? '' : ' · '+date.toLocaleString('ja-JP',{
                year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}))
                + (record.id===selectedExhibitionId ? ' · 開いています' : '');
            button.appendChild(title);button.appendChild(meta);historyList.appendChild(button);
            for (const row of recoveryRows.filter(r=>r.id===record.id)) {
                const backup=document.createElement('button');
                backup.type='button';
                backup.className='exhibition-history-item';
                backup.dataset.exhibitionId=record.id;
                backup.dataset.recovery=row.key;
                backup.textContent=(row.kind==='scale'?'縮尺変更前':'未共有の控え')+' · '+new Date(row.time).toLocaleString('ja-JP');
                historyList.appendChild(backup);
            }
        }
        updateDialogControls();
    };
    const fetchDialogList = async () => {
        const request = ++listRequest;
        backupPanel.hidden = true;
        backupPanel.open = false;
        listLoading = true;
        status.textContent = '展覧会を読み込み中…';
        updateDialogControls();
        const loaded = !window.CURATOR_SUPABASE_CONFIG || await refreshCloudExhibitions();
        const backups = await window.recoveryList();
        if (request !== listRequest || !dialog.open || !savedMode) return;
        recoveryRows = backups;
        renderBackups();
        listLoading = false;
        window.refreshExhibitionDialogList();
        status.textContent = loaded ? '' : '共有展覧会を取得できませんでした。通信状態を確認し、再読み込みしてください。';
    };
    window.openNewExhibitionDialog = async (mode = 'new') => {
        if(editingTitle && !await window.commitExhibitionTitleEdit())return;
        if (!window.isDiagramReady?.() || isTransitioning ||
            isUndoRedoOperation || exhibitionWriteBusy || window.isCombinedPdfBusy || window.isLayoutVariantBusy?.() || dialog.open) return;
        window.cancelDimensionDrawing?.();
        window.cancelLightingPlacement?.();
        window.cancelPerspectivePick?.();
        window.cancelMovableWallDrawing?.();
        form.reset();
        setDialogMode(mode === 'history' || window.CURATOR_ROLE === 'viewer');
        dialog.showModal();
        if (savedMode) fetchDialogList();
    };
    window.openExhibitionHistoryDialog = () => window.openNewExhibitionDialog('history');
    document.getElementById('btnExhibitionHistory').addEventListener('click',window.openExhibitionHistoryDialog);
    document.getElementById('btnNewExhibition').addEventListener('click', window.openNewExhibitionDialog);
    cancel.addEventListener('click', () => { if (!dialogBusy) dialog.close(); });
    openSaved.addEventListener('click', () => {
        if (dialogBusy) return;
        setDialogMode(!savedMode);
        if (savedMode) fetchDialogList();
        else nameInput.focus();
    });
    retrySaved.addEventListener('click', fetchDialogList);
    historyList.addEventListener('click', async event => {
        const button=event.target.closest('[data-exhibition-id]');
        if (!button || !historyList.contains(button) || button.disabled || dialogBusy || listLoading || !savedMode) return;
        dialogBusy = true;
        updateDialogControls();
        status.textContent = '展覧会を開いています…';
        try {
            if (!await prepareExhibitionSwitch()) {
                status.textContent='切り替えを中止しました。保存状態を確認してください。';
                return;
            }
            const backup = recoveryRows.find(row=>row.key===button.dataset.recovery);
            if (button.dataset.recovery && !backup) return;
            if (backup && !confirm('端末の控えを現在の共通設定で開きます。共有中の展覧会は上書きせず、別名保存できます。')) {
                status.textContent='';
                return;
            }
            const loaded = await loadExhibitionSnapshot(button.dataset.exhibitionId,backup);
            if (loaded) dialog.close();
            else status.textContent = '展覧会を開けませんでした。通信状態を確認して再度お試しください。';
        } finally {
            dialogBusy = false;
            updateDialogControls();
        }
    });
    dialog.addEventListener('cancel', event => { if (dialogBusy) event.preventDefault(); });
    dialog.addEventListener('close', () => { listRequest++; });
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (savedMode || dialogBusy) return;
        const title = document.getElementById('newExhibitionName').value.trim();
        const venueId = venueSelect.value;
        if (isTransitioning || isUndoRedoOperation || exhibitionWriteBusy) return;
        if (create.disabled || window.CURATOR_ROLE === 'viewer' || !title || !Object.hasOwn(VENUE_NAMES, venueId)) {
            status.textContent = '展覧会名と会場を指定してください。';
            return;
        }
        const records = window.CURATOR_TEAM ? cloudExhibitionCache : getSavedExhibitions();
        if (records.some(item => item.title.trim() === title)) {
            status.textContent = '同じ名前の展覧会があります。別の名前を入力してください。';
            return;
        }
        window.flushPendingItemEditHistory?.();
        dialogBusy = true;
        updateDialogControls();
        const ready = await prepareExhibitionSwitch();
        dialogBusy = false;
        updateDialogControls();
        if (!ready) { status.textContent = '新規作成を中止しました。保存状態を確認してください。'; return; }
        const previous = getSerializedCanvasData();
        const previousId = selectedExhibitionId;
        const previousConflict = cloudExhibitionConflict;
        const previousHistory = [...historyStack], previousRedo = [...redoStack];
        const draft = JSON.parse(previous);
        const hasLayout = Object.values(draft.floorPlanData).some(floor =>
            floor.json && (typeof floor.json === 'string' ? JSON.parse(floor.json) : floor.json).objects?.some(object => !object.isFixture)) ||
            Object.values(draft.wallPlanJsonData).some(wall => wall.movableWallId || wall.wallExhibition || (wall.json &&
                (typeof wall.json === 'string' ? JSON.parse(wall.json) : wall.json).objects?.some(object => !object.isFixture && !object.isWallOutline)));
        if ((hasLayout || draft.exhibitionTitle.trim()) &&
            !confirm('新規展覧会を作成します。現在の下書きを置き換えますが、保存済みの展覧会は残ります。続けますか？')) return;
        dialogBusy = exhibitionWriteBusy = true;
        updateDialogControls();
        refreshExhibitionSaveUi();
        if (cloudExhibitionSaveTimer) { clearTimeout(cloudExhibitionSaveTimer); cloudExhibitionSaveTimer = null; }
        isUndoRedoOperation = true;
        let created = false;
        status.textContent = '会場の図面を読み込み中…';
        try {
            // 起動時の一覧取得が、初回保存直後のキャッシュを古い一覧で置き換えないよう待つ。
            if (window.CURATOR_TEAM && !await refreshCloudExhibitions()) {
                throw new Error('共有展覧会を確認できませんでした。通信状態を確認して、もう一度作成してください。');
            }
            await window.refreshSharedLighting?.();
            const loaded = await applyStateData(JSON.stringify({
                venueId, exhibitionTitle: title, currentViewMode: 'floor',
                floorPlanData: {}, wallPlanJsonData: {}, savedArtworkCatalog: []
            }));
            if (!loaded) {
                throw new Error(venueId === 'public'
                    ? '公募展会場を開けませんでした。通信状態とSupabaseの会場別縮尺設定を確認してください。'
                    : '企画展会場を開けませんでした。通信状態を確認してください。');
            }
            selectedExhibitionId = '';
            cloudExhibitionConflict = false;
            status.textContent = window.CURATOR_TEAM ? '新規展覧会をチームに保存しています…' : '新規展覧会を保存しています…';
            const record = await persistExhibitionSnapshot();
            if (!record) throw new Error('初回保存が完了しませんでした。通信状態を確認して、もう一度作成してください。');
            created = true;
            historyStack = [getSerializedCanvasData()];
            redoStack = [];
            updateUndoRedoButtons();
            refreshExhibitionList(false);
            dialog.close();
            window.activateToolPanel?.('data');
            document.getElementById('saveStatus').textContent = activeVenueId === 'public' && configuredScale === null
                ? '新規展覧会を保存しました。配置を始める前に、管理者モードで公募展の縮尺を設定してください。'
                : isGuestSession() ? '新規展覧会を作成しました。変更は別名保存で共有できます。'
                : window.CURATOR_TEAM ? '新規展覧会をチームに保存しました。以降の編集は自動保存されます。'
                    : '新規展覧会を保存しました。';
        } catch (error) {
            console.error('新規展覧会を作成できませんでした:', error);
            if (!created) {
                selectedExhibitionId = previousId;
                cloudExhibitionConflict = previousConflict;
                await applyStateData(previous);
                historyStack = previousHistory;
                redoStack = previousRedo;
                updateUndoRedoButtons();
                refreshExhibitionList(false);
            }
            status.textContent = error.message || '展覧会を作成できませんでした。通信状態を確認してください。';
        } finally {
            isUndoRedoOperation = false;
            dialogBusy = exhibitionWriteBusy = false;
            updateDialogControls();
            refreshExhibitionSaveUi();
            if (!created && previousConflict) warnConflict();
        }
    });
    refreshExhibitionSaveUi();
});
