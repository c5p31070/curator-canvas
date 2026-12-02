// 新規展覧会の作成、保存欄の表示、名前を付けて保存、展覧会名の変更を処理します。
// Saving under a different title creates a copy; renaming changes only record metadata.
function refreshExhibitionSaveUi() {
    const record = getActiveExhibitionRecord();
    const readOnly = window.CURATOR_ROLE === 'viewer';
    const input = document.getElementById('exhibitionTitle');
    const save = document.getElementById('btnSaveData');
    const draftName = (input?.value || '').trim();
    const headerName = document.getElementById('currentExhibitionName');
    if (headerName) {
        headerName.textContent = `【${VENUE_NAMES[activeVenueId]}】${draftName || '名称未設定'}`;
        headerName.title = headerName.textContent;
    }
    if (input) input.disabled = exhibitionWriteBusy || readOnly;
    if (save) {
        save.textContent = record && draftName && draftName !== record.title ? '名前を付けて保存' : '展覧会を保存';
        save.disabled = exhibitionWriteBusy || readOnly;
    }
    const rename = document.getElementById('renameExhibitionTitle');
    if (rename) {
        if (rename.dataset.sourceId !== (record?.id || '') || rename.dataset.sourceTitle !== (record?.title || '')) {
            rename.value = record?.title || '';
            rename.dataset.sourceId = record?.id || '';
            rename.dataset.sourceTitle = record?.title || '';
        }
        rename.disabled = exhibitionWriteBusy || readOnly || !record;
    }
    const renameButton = document.getElementById('btnRenameExhibition');
    if (renameButton) renameButton.disabled = exhibitionWriteBusy || readOnly || !record;
    const list = document.getElementById('savedExhibitions');
    if (list) list.disabled = exhibitionWriteBusy;
    const load = document.getElementById('btnLoadExhibition');
    if (load) load.disabled = exhibitionWriteBusy || !list?.value;
    const remove = document.getElementById('btnDeleteExhibition');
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

async function renameCurrentExhibition() {
    if (exhibitionWriteBusy || window.CURATOR_ROLE === 'viewer') return;
    const record = getActiveExhibitionRecord();
    if (!record) return alert('名前を編集する展覧会を開いてください。');
    const title = (document.getElementById('renameExhibitionTitle')?.value || '').trim();
    if (!title) return alert('新しい展覧会名を入力してください。');
    if (title === record.title) return;
    const records = window.CURATOR_TEAM ? cloudExhibitionCache : getSavedExhibitions();
    if (records.some(item => item.id !== record.id && item.title.trim() === title)) {
        return alert('同じ名前の展覧会があります。別の名前を入力してください。');
    }
    if (window.CURATOR_TEAM && (!canEditSharedExhibitions() || cloudExhibitionConflict)) {
        return alert('編集権限と最新の展覧会データを確認してください。');
    }
    exhibitionWriteBusy = true;
    if (cloudExhibitionSaveTimer) { clearTimeout(cloudExhibitionSaveTimer); cloudExhibitionSaveTimer = null; }
    refreshExhibitionSaveUi();
    try {
        const oldTitle = record.title;
        const data = typeof record.data === 'string' ? JSON.parse(record.data) : JSON.parse(JSON.stringify(record.data));
        data.exhibitionTitle = title;
        const updatedAt = new Date().toISOString();
        if (window.CURATOR_TEAM) {
            const { data: updated, error } = await window.curatorSupabase.from('exhibitions').update({
                title, data, updated_by: window.CURATOR_USER.id, updated_at: updatedAt
            }).eq('id', record.id).eq('team_id', window.CURATOR_TEAM.id)
                .eq('updated_at', record.updated_at).select('id, updated_at').maybeSingle();
            if (error) throw error;
            if (!updated) {
                cloudExhibitionConflict = true;
                return alert('他のメンバーが先に更新しました。最新の展覧会を読み込んでください。');
            }
            Object.assign(record, { title, data, updated_at: updated.updated_at });
        } else {
            const renamed = records.find(item => item.id === record.id);
            Object.assign(renamed, { title, data: typeof record.data === 'string' ? JSON.stringify(data) : data, updatedAt });
            editorStorage.setItem(EXHIBITIONS_KEY, JSON.stringify(records));
        }
        const draft = document.getElementById('exhibitionTitle');
        if (draft?.value.trim() === oldTitle) draft.value = title;
        window.rebaseExhibitionHistoryTitle(oldTitle, title);
        editorStorage.setItem(STORAGE_KEY, getSerializedCanvasData());
        refreshExhibitionList(false);
        const status = document.getElementById('saveStatus');
        if (status) status.textContent = `「${oldTitle}」を「${title}」に変更しました`;
    } catch (error) {
        console.error('展覧会名の変更に失敗しました:', error);
        alert('展覧会名を変更できませんでした。保存先とネットワークを確認してください。');
    } finally {
        exhibitionWriteBusy = false;
        refreshExhibitionSaveUi();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('btnRenameExhibition')?.addEventListener('click', renameCurrentExhibition);
    const dialog = document.getElementById('newExhibitionDialog');
    const form = document.getElementById('newExhibitionForm');
    const status = document.getElementById('newExhibitionStatus');
    const create = document.getElementById('btnCreateExhibition');
    const venueSelect = document.getElementById('newExhibitionVenue');
    const nameInput = document.getElementById('newExhibitionName');
    const savedSelect = document.getElementById('newSavedExhibitionSelect');
    const openSaved = document.getElementById('btnOpenSavedFromNew');
    const loadSaved = document.getElementById('btnLoadSavedFromDialog');
    const retrySaved = document.getElementById('btnRefreshSavedFromDialog');
    const cancel = document.getElementById('btnCancelNewExhibition');
    let savedMode = false, dialogBusy = false, listLoading = false, listRequest = 0;
    const updateDialogControls = () => {
        create.hidden = savedMode;
        create.disabled = dialogBusy || savedMode || window.CURATOR_ROLE === 'viewer';
        nameInput.disabled = venueSelect.disabled = dialogBusy || savedMode;
        openSaved.disabled = cancel.disabled = dialogBusy;
        savedSelect.disabled = dialogBusy || listLoading;
        loadSaved.disabled = dialogBusy || listLoading || !savedSelect.value;
        retrySaved.disabled = dialogBusy || listLoading;
    };
    const setDialogMode = saved => {
        savedMode = saved;
        listRequest++;
        listLoading = false;
        document.getElementById('newExhibitionFields').hidden = saved;
        document.getElementById('openSavedExhibitionPanel').hidden = !saved;
        document.getElementById('newExhibitionHeading').textContent = saved ? '展覧会を開く' : '新規展覧会';
        openSaved.textContent = saved ? '新規作成に戻る' : '保存済みを開く';
        openSaved.hidden = window.CURATOR_ROLE === 'viewer';
        openSaved.setAttribute('aria-expanded', String(saved));
        status.textContent = '';
        updateDialogControls();
    };
    window.refreshExhibitionDialogList = () => {
        const previous = savedSelect.value;
        const records = [...(window.CURATOR_SUPABASE_CONFIG ? cloudExhibitionCache : getSavedExhibitions())]
            .sort((a, b) => (b.updated_at || b.updatedAt || '').localeCompare(a.updated_at || a.updatedAt || ''));
        savedSelect.replaceChildren(new Option(records.length ? '開く展覧会を選択' : '保存済みの展覧会はありません', ''));
        for (const record of records) {
            let data = record.data;
            if (typeof data === 'string') { try { data = JSON.parse(data); } catch { data = null; } }
            savedSelect.add(new Option(`【${VENUE_NAMES[venueOf(data)]}】${record.title || '名称未設定'}`, record.id));
        }
        if (records.some(record => record.id === previous)) savedSelect.value = previous;
        updateDialogControls();
    };
    const fetchDialogList = async () => {
        const request = ++listRequest;
        listLoading = true;
        status.textContent = '展覧会を読み込み中…';
        updateDialogControls();
        const loaded = !window.CURATOR_SUPABASE_CONFIG || await refreshCloudExhibitions();
        if (request !== listRequest || !dialog.open || !savedMode) return;
        listLoading = false;
        window.refreshExhibitionDialogList();
        status.textContent = loaded ? '' : '共有展覧会を取得できませんでした。通信状態を確認し、再読み込みしてください。';
    };
    window.openNewExhibitionDialog = () => {
        if (!window.isDiagramReady?.() || isTransitioning ||
            isUndoRedoOperation || exhibitionWriteBusy || window.isCombinedPdfBusy || window.isLayoutVariantBusy?.() || dialog.open) return;
        window.cancelDimensionDrawing?.();
        window.cancelLightingPlacement?.();
        window.cancelPerspectivePick?.();
        window.cancelMovableWallDrawing?.();
        form.reset();
        setDialogMode(window.CURATOR_ROLE === 'viewer');
        dialog.showModal();
        if (savedMode) fetchDialogList();
    };
    document.getElementById('btnNewExhibition').addEventListener('click', window.openNewExhibitionDialog);
    cancel.addEventListener('click', () => { if (!dialogBusy) dialog.close(); });
    openSaved.addEventListener('click', () => {
        if (dialogBusy) return;
        setDialogMode(!savedMode);
        if (savedMode) fetchDialogList();
        else nameInput.focus();
    });
    retrySaved.addEventListener('click', fetchDialogList);
    savedSelect.addEventListener('change', updateDialogControls);
    loadSaved.addEventListener('click', async () => {
        if (loadSaved.disabled || !savedMode) return;
        dialogBusy = true;
        updateDialogControls();
        status.textContent = '展覧会を開いています…';
        try {
            const loaded = await loadExhibitionSnapshot(savedSelect.value);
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
            if (!created && previousId) queueCloudExhibitionSave(previous);
        }
    });
    refreshExhibitionSaveUi();
});
