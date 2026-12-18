// 展覧会の保存・読み込み・削除と、ローカル保存・チーム共有保存を管理します。
// Exhibition records, team permissions, and local and cloud storage.

let selectedExhibitionId = '';
let cloudExhibitionCache = [];
let cloudExhibitionRefreshPending = false;
let cloudExhibitionRefreshPromise = null;
let cloudExhibitionSaveTimer = null;
let cloudExhibitionConflict = false;
let exhibitionWriteBusy = false;

// 一覧の再取得で、編集を開始した時点の更新日時を差し替えない。
let editingRecord = null;
let pendingCloudJson = null;
let cloudWrite = null;
let lastCloudJson = null;
let guestDraft = false;
let recoveredSnapshot = null;
function getActiveExhibitionRecord() {
    if (window.CURATOR_TEAM) return editingRecord?.id === selectedExhibitionId ? editingRecord : null;
    return getSavedExhibitions().find(item => item.id === selectedExhibitionId);
}

function cloudStatus(text, detail = text) {
    const badge = document.getElementById('cloudSaveIndicator');
    if (badge) {
        badge.hidden = !text;
        badge.textContent = text;
        badge.title = detail;
    }
    const status = document.getElementById('saveStatus');
    if (status) status.textContent = detail;
}
function isGuestSession() {
    return window.CURATOR_ROLE === 'guest';
}
function setCloudBaseline(record, json) {
    recoveredSnapshot = null;
    editingRecord = record ? { ...record } : null;
    lastCloudJson = json;
    pendingCloudJson = null;
    guestDraft = false;
    cloudExhibitionConflict = false;
    cloudStatus(record && window.CURATOR_ROLE !== 'viewer' ? (isGuestSession() ? '別名保存のみ' : '共有済み') : '');
}
function warnConflict() {
    cloudExhibitionConflict = true;
    cloudStatus('更新競合', '他の変更があります。編集中の内容は別名保存で残せます。');
}
let leavingAfterConfirmation = false;
window.addEventListener('beforeunload', event => {
    if (leavingAfterConfirmation) return;
    window.flushPendingItemEditHistory?.();
    window.flushPendingLightingEdit?.();
    if (!pendingCloudJson && !cloudWrite && !exhibitionWriteBusy && !guestDraft && !recoveredSnapshot &&
        !window.hasPendingLighting?.() && !window.hasPendingWalls?.()) return;
    event.preventDefault();
    event.returnValue = '';
});
window.addEventListener('online', () => { if (pendingCloudJson && !exhibitionWriteBusy) flushCloudSave(); });

function canEditSharedExhibitions() {
    return canEditSharedVenue() || Boolean(window.CURATOR_USER && window.CURATOR_TEAM && window.CURATOR_ROLE === 'guest');
}

function canEditSharedVenue() {
    return Boolean(window.CURATOR_USER && window.CURATOR_TEAM && ['owner', 'editor'].includes(window.CURATOR_ROLE));
}

function refreshCloudExhibitions() {
    if (cloudExhibitionRefreshPromise) return cloudExhibitionRefreshPromise;
    if (!window.curatorSupabase || !window.CURATOR_TEAM) return Promise.resolve(false);
    cloudExhibitionRefreshPending = true;
    cloudExhibitionRefreshPromise = (async () => {
        try {
            const { data, error } = await window.curatorSupabase
                .from('exhibitions')
                .select('id, team_id, title, data, updated_at')
                .eq('team_id', window.CURATOR_TEAM.id)
                .order('updated_at', { ascending: false });
            if (error) throw error;
            cloudExhibitionCache = data || [];
            refreshExhibitionList(false);
            return true;
        } catch (error) {
            const status = document.getElementById('saveStatus');
            if (status) status.textContent = '共有データを読み込めませんでした。管理者に設定を確認してください。';
            console.error('共有展覧会の取得に失敗しました:', error);
            return false;
        } finally {
            cloudExhibitionRefreshPending = false;
            cloudExhibitionRefreshPromise = null;
        }
    })();
    return cloudExhibitionRefreshPromise;
}

function queueCloudExhibitionSave(json) {
    const record = getActiveExhibitionRecord();
    if (!window.CURATOR_TEAM || !record || !canEditSharedExhibitions()) return;
    if (isGuestSession()) {
        guestDraft = json !== lastCloudJson;
        cloudStatus(guestDraft ? '未共有' : '別名保存のみ', 'ゲストの変更は別名保存で共有できます。');
        return;
    }
    if (cloudExhibitionSaveTimer) clearTimeout(cloudExhibitionSaveTimer);
    cloudExhibitionSaveTimer = null;
    pendingCloudJson = !recoveredSnapshot && !cloudWrite && !exhibitionWriteBusy && json === lastCloudJson ? null : json;
    window.keepRecovery?.(record.id,pendingCloudJson);
    if (recoveredSnapshot) return cloudStatus('復旧中','元の展覧会は変更されません。別名保存してください。');
    if (cloudExhibitionConflict) return warnConflict();
    if (!pendingCloudJson) return cloudStatus('共有済み');
    cloudStatus('未共有', '端末で編集中。チームへの保存待ちです。');
    cloudExhibitionSaveTimer = setTimeout(() => {
        cloudExhibitionSaveTimer = null;
        if (!exhibitionWriteBusy) return flushCloudSave();
    }, 900);
}

// 通信中の編集は最新のスナップショットだけを次の送信に回す。
async function flushCloudSave() {
    if (cloudExhibitionSaveTimer) clearTimeout(cloudExhibitionSaveTimer);
    cloudExhibitionSaveTimer = null;
    if (cloudWrite) return cloudWrite.catch(() => false);
    if (cloudExhibitionConflict || recoveredSnapshot) return false;
    if (!pendingCloudJson) return true;
    cloudWrite = (async () => {
        while (pendingCloudJson) {
            const record = getActiveExhibitionRecord();
            if (!record || !canEditSharedVenue()) return false;
            const json = pendingCloudJson;
            const data = JSON.parse(json);
            if ((data.exhibitionTitle || '').trim() !== record.title.trim()) {
                cloudStatus('未共有', '展覧会名を確認して保存してください。');
                return false;
            }
            cloudStatus('共有保存中');
            const { data: updated, error } = await window.curatorSupabase.from('exhibitions')
                .update({ data, updated_by: window.CURATOR_USER.id, updated_at: new Date().toISOString() })
                .eq('id', record.id).eq('team_id', window.CURATOR_TEAM.id)
                .eq('updated_at', record.updated_at).select('id, updated_at').maybeSingle();
            if (error) throw error;
            if (!updated) { warnConflict(); return false; }
            Object.assign(record, { data, updated_at: updated.updated_at });
            lastCloudJson = json;
            if (pendingCloudJson === json) {
                pendingCloudJson = null;
                window.keepRecovery?.(record.id,null);
            }
            cloudExhibitionCache = [record, ...cloudExhibitionCache.filter(item => item.id !== record.id)];
            refreshExhibitionList(false);
        }
        cloudStatus('共有済み');
        return true;
    })();
    try { return await cloudWrite; }
    catch (error) {
        console.error('共有保存に失敗しました。', error);
        cloudStatus('未共有', '共有保存に失敗しました。通信復旧後に再保存してください。');
        return false;
    } finally { cloudWrite = null; }
}

async function prepareExhibitionSwitch() {
    window.flushPendingItemEditHistory?.();
    window.flushPendingLightingEdit?.();
    if (!await flushSharedEquipment()) return false;
    if (guestDraft || cloudExhibitionConflict || recoveredSnapshot) {
        return confirm('共有していない変更を破棄して切り替えますか？ 残す場合はキャンセル後に別名保存してください。');
    }
    return flushCloudSave();
}

async function flushSharedEquipment() {
    if (window.hasPendingWalls?.() && !await window.flushVenueWallChanges()) {
        alert('共通壁が未保存です。保存完了を待つか再送してください。');
        return false;
    }
    if (window.hasPendingLighting?.() && !await window.flushSharedLighting()) {
        alert('照明設備が未保存です。保存完了を待つか再送してください。');
        return false;
    }
    return true;
}

// サインアウト後には送信できないので、認証が残っている間に確定する。
window.prepareExhibitionLogout = async () => {
    if (exhibitionWriteBusy || isTransitioning || isUndoRedoOperation || window.isCombinedPdfBusy) {
        alert('図面の処理が完了してからログアウトしてください。');
        return false;
    }
    window.flushPendingItemEditHistory?.();
    window.flushPendingLightingEdit?.();
    const equipmentSaved = await flushSharedEquipment();
    if (!equipmentSaved && !confirm('設備を共有できていません。ログアウトを続けますか？')) return false;
    const saved = await flushCloudSave();
    if ((!saved || guestDraft) &&
        !confirm('未共有の変更があります。変更を破棄してログアウトしますか？')) return false;
    leavingAfterConfirmation = true;
    return true;
};

function getSavedExhibitions() {
    try {
        const data = JSON.parse(editorStorage.getItem(EXHIBITIONS_KEY) || '[]');
        return Array.isArray(data) ? data : [];
    } catch (e) {
        console.error('保存済み展覧会の読み込みに失敗しました:', e);
        return [];
    }
}

function refreshExhibitionList(fetchCloud = true) {
    const select = document.getElementById('savedExhibitions');
    if (!select) return;
    const exhibitions = [
        ...(window.CURATOR_SUPABASE_CONFIG ? cloudExhibitionCache : getSavedExhibitions())
    ];
    if (fetchCloud && window.CURATOR_TEAM) refreshCloudExhibitions();
    select.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '保存済み展覧会を選択';
    select.appendChild(placeholder);
    exhibitions.sort((a, b) => (b.updated_at || b.updatedAt || '').localeCompare(a.updated_at || a.updatedAt || ''))
        .forEach(item => {
            const option = document.createElement('option');
            option.value = item.id;
            let data = item.data;
            if (typeof data === 'string') {
                try { data = JSON.parse(data); } catch { data = null; }
            }
            option.textContent = `【${VENUE_NAMES[venueOf(data)]}】${item.title || '名称未設定'}`;
            select.appendChild(option);
        });
    select.value = selectedExhibitionId;
    if (!window.CURATOR_TEAM && select.value !== selectedExhibitionId) selectedExhibitionId = '';
    window.refreshExhibitionSaveUi?.();
    window.refreshExhibitionDialogList?.();
}

async function saveExhibitionSnapshot(options = {}) {
    if (exhibitionWriteBusy || isTransitioning || isUndoRedoOperation || window.isCombinedPdfBusy) return;
    window.flushPendingItemEditHistory?.();
    window.flushPendingLightingEdit?.();
    exhibitionWriteBusy = true;
    window.refreshExhibitionSaveUi?.();
    let saved;
    try {
        if (cloudWrite) await cloudWrite.catch(() => false);
        saved = await persistExhibitionSnapshot(options);
        return saved;
    } finally {
        exhibitionWriteBusy = false;
        if (saved && pendingCloudJson) queueCloudExhibitionSave(pendingCloudJson);
        window.refreshExhibitionSaveUi?.();
    }
}

async function persistExhibitionSnapshot(options = {}) {
    if (window.isDiagramReady && !window.isDiagramReady()) return alert('図面の読み込み完了後に保存してください。');
    if (window.CURATOR_ROLE === 'viewer') return alert('閲覧者は展覧会を保存できません。');
    if (window.refreshTeamFloorScale && !await window.refreshTeamFloorScale()) return;
    const titleInput = document.getElementById('exhibitionTitle');
    if (recoveredSnapshot && selectedExhibitionId && !options.saveAs) {
        alert('復旧した内容は「別名保存」で新しい展覧会として保存してください。');
        return;
    }
    const draftTitle = (titleInput?.value || '').trim();
    let title = (options.title ?? draftTitle).trim();
    if (!title) {
        alert('展覧会タイトルを入力してください。');
        return;
    }
    const source = getActiveExhibitionRecord();
    if (window.CURATOR_TEAM && isGuestSession() && selectedExhibitionId && !options.saveAs) {
        cloudStatus('別名保存のみ', '変更は別名保存で共有できます。');
        return;
    }
    const saveAs = !source || options.saveAs === true;
    const records = window.CURATOR_TEAM ? cloudExhibitionCache : getSavedExhibitions();
    if(options.saveAs === true && records.some(item=>item.title.trim()===title)) {
        const base=title.replace(/（コピー(?:\d+)?）$/, '');
        let number=1;
        do {
            const suffix=number===1 ? '（コピー）' : `（コピー${number}）`;
            title=base.slice(0,120-suffix.length)+suffix;
            number++;
        } while(records.some(item=>item.title.trim()===title));
    }
    if (records.some(item => item.title.trim() === title && (saveAs || item.id !== source?.id))) {
        alert('同じ名前の展覧会があります。別の名前を入力してください。');
        return;
    }
    if (cloudExhibitionSaveTimer) {
        clearTimeout(cloudExhibitionSaveTimer);
        cloudExhibitionSaveTimer = null;
    }
    if (window.CURATOR_TEAM) {
        if (!canEditSharedExhibitions()) {
            alert('閲覧者は展覧会を保存できません。');
            return;
        }
        if (cloudExhibitionConflict && !saveAs) {
            alert('他のメンバーが先に更新しました。最新のレイアウト図を読み込んでから保存してください。');
            return;
        }
        const id = saveAs ? crypto.randomUUID() : source.id;
        const state = JSON.parse(getSerializedCanvasData());
        state.exhibitionTitle = title;
        const snapshot = JSON.stringify(state);
        const record = {
            id,
            team_id: window.CURATOR_TEAM.id,
            title,
            data: JSON.parse(snapshot),
            updated_by: window.CURATOR_USER.id,
            updated_at: new Date().toISOString()
        };
        const existing = saveAs ? null : source;
        const previousPending = pendingCloudJson;
        cloudStatus('共有保存中');
        const query = existing
            ? window.curatorSupabase.from('exhibitions').update({
                title: record.title,
                data: record.data,
                updated_by: record.updated_by,
                updated_at: record.updated_at
            }).eq('id', id).eq('team_id', record.team_id).eq('updated_at', existing.updated_at).select('id, updated_at').maybeSingle()
            : window.curatorSupabase.from('exhibitions').insert(record).select('id, updated_at').maybeSingle();
        const { data: savedRecord, error } = await Promise.resolve(query).catch(error => ({ error }));
        if (error) {
            cloudStatus('未共有', '共有保存に失敗しました。再保存してください。');
            console.error('共有展覧会の保存に失敗しました:', error);
            alert('共有できませんでした。画面を閉じずに通信状態を確認し、もう一度保存してください。');
            return;
        }
        if (!savedRecord) {
            warnConflict();
            await refreshCloudExhibitions();
            alert('他のメンバーが先に更新しました。最新のレイアウト図を読み込んでから、もう一度保存してください。');
            return;
        }
        record.updated_at = savedRecord.updated_at;
        selectedExhibitionId = id;
        titleInput.value = title;
        const newer = pendingCloudJson !== previousPending ? pendingCloudJson : null;
        if (source && !isGuestSession()) window.keepRecovery?.(source.id,null);
        if (recoveredSnapshot?.kind === 'draft' && source) window.deleteRecovery?.(recoveredSnapshot);
        setCloudBaseline(record, snapshot);
        if (newer) pendingCloudJson = JSON.stringify({ ...JSON.parse(newer), exhibitionTitle: title });
        if (source && source.title !== title) window.rebaseExhibitionHistoryTitle?.(source.title, title);
        if (draftTitle && draftTitle !== source?.title && draftTitle !== title) window.rebaseExhibitionHistoryTitle?.(draftTitle, title);
        cloudExhibitionCache = [record, ...cloudExhibitionCache.filter(item => item.id !== id)];
        // 共有保存が成功していれば、端末側の容量不足で失敗扱いにしない。
        try { editorStorage.setItem(STORAGE_KEY, pendingCloudJson || snapshot); }
        catch (error) { console.warn('共有保存後の端末への控えを保存できませんでした:', error); }
        refreshExhibitionList(false);
        const status = document.getElementById('saveStatus');
        if (status) status.innerText = saveAs ? `「${title}」を新しい展覧会としてチームに保存しました` : `「${title}」をチームに保存しました`;
        return record;
    }
    const exhibitions = getSavedExhibitions();
    const id = saveAs ? crypto.randomUUID() : source.id;
    const state = JSON.parse(getSerializedCanvasData());
    state.exhibitionTitle = title;
    const snapshot = JSON.stringify(state);
    const next = { id, title, data: snapshot, updatedAt: new Date().toISOString() };
    const index = exhibitions.findIndex(item => item.id === id);
    if (index >= 0) exhibitions[index] = next;
    else exhibitions.push(next);
    try {
        editorStorage.setItem(EXHIBITIONS_KEY, JSON.stringify(exhibitions));
        editorStorage.setItem(STORAGE_KEY, snapshot);
        selectedExhibitionId = id;
        titleInput.value = title;
        if (source && source.title !== title) window.rebaseExhibitionHistoryTitle?.(source.title, title);
        if (draftTitle && draftTitle !== source?.title && draftTitle !== title) window.rebaseExhibitionHistoryTitle?.(draftTitle, title);
        refreshExhibitionList();
        const status = document.getElementById('saveStatus');
        if (status) status.innerText = saveAs ? `「${title}」を新しい展覧会として保存しました` : `「${title}」を保存しました`;
        return next;
    } catch (e) {
        console.error('展覧会の保存に失敗しました:', e);
        alert('保存できませんでした。ブラウザの保存容量を確認してください。');
    }
}

async function loadExhibitionSnapshot(id, recovery = null) {
    if (exhibitionWriteBusy || isTransitioning || isUndoRedoOperation || window.isCombinedPdfBusy || window.isLayoutVariantBusy?.()) return;
    const record = window.CURATOR_TEAM
        ? cloudExhibitionCache.find(item => item.id === id)
        : getSavedExhibitions().find(item => item.id === id);
    if (!record) return;
    window.flushPendingItemEditHistory?.();
    const previous = getSerializedCanvasData();
    isUndoRedoOperation = true;
    try {
        if (recovery && (!canEditSharedVenue() || recovery.id!==id)) return false;
        const data = recovery ? JSON.parse(recovery.json) :
            typeof record.data === 'string' ? JSON.parse(record.data) : { ...record.data };
        data.exhibitionTitle = record.title;
        if (!await window.refreshTeamFloorScale?.(venueOf(data))) {
            return alert('会場の縮尺設定を読み込めません。公募展の場合はSupabaseの会場別縮尺設定を確認してください。');
        }
        await window.refreshSharedLighting?.();
        if (!await applyStateData(JSON.stringify(data))) {
            await applyStateData(previous);
            return alert('展覧会の図面を読み込めませんでした。');
        }
        if (cloudExhibitionSaveTimer) { clearTimeout(cloudExhibitionSaveTimer); cloudExhibitionSaveTimer = null; }
        cloudExhibitionConflict = false;
        selectedExhibitionId = id;
        historyStack = [getSerializedCanvasData()];
        redoStack = [];
        updateUndoRedoButtons();
        if (window.CURATOR_TEAM) setCloudBaseline(record, historyStack[0]);
        recoveredSnapshot = recovery;
        if (recovery) cloudStatus('復旧中','別名保存すると新しい展覧会になります。');
        saveLocalStorage(historyStack[0], false);
        window.applyCuratorRoleRestrictions?.();
        const status = document.getElementById('saveStatus');
        if (status) status.innerText = recovery ? '端末の控えを開きました。別名保存してください。' : `「${record.title}」を読み込みました`;
        refreshExhibitionList(false);
        return true;
    } catch (error) {
        console.error('展覧会を読み込めませんでした:', error);
        alert('展覧会のデータを読み込めませんでした。');
    } finally { isUndoRedoOperation = false; }
}

async function deleteExhibitionSnapshot() {
    if (recoveredSnapshot || exhibitionWriteBusy || isGuestSession() || window.CURATOR_ROLE === 'viewer' || isUndoRedoOperation || isTransitioning || cloudWrite) return;
    const targetId = document.getElementById('savedExhibitions')?.value || selectedExhibitionId;
    if (!targetId) {
        alert('削除する展覧会を選択してください。');
        return;
    }
    const record = window.CURATOR_TEAM
        ? cloudExhibitionCache.find(item => item.id === targetId)
        : getSavedExhibitions().find(item => item.id === targetId);
    if (!record || !confirm(`「${record.title}」の保存データを削除しますか？`)) return;
    if (window.CURATOR_TEAM) {
        if (!canEditSharedExhibitions()) return alert('閲覧者は展覧会を削除できません。');
        const base = targetId === selectedExhibitionId ? getActiveExhibitionRecord() : record;
        if (!base || cloudExhibitionConflict || !canEditSharedVenue()) return alert('履歴から最新の図面を開き直してください。');
        exhibitionWriteBusy = true;
        window.refreshExhibitionSaveUi?.();
        try {
            const { data, error } = await window.curatorSupabase.from('exhibitions')
                .delete().eq('id', targetId).eq('team_id', window.CURATOR_TEAM.id)
                .eq('updated_at', base.updated_at).select('id').maybeSingle();
            if (error || !data) return alert('削除できません。変更や権限を確認してください。');
            if (selectedExhibitionId === targetId) setCloudBaseline(null, null);
        } finally {
            exhibitionWriteBusy = false;
            if (pendingCloudJson) queueCloudExhibitionSave(pendingCloudJson);
            window.refreshExhibitionSaveUi?.();
        }
        cloudExhibitionCache = cloudExhibitionCache.filter(item => item.id !== targetId);
        if (selectedExhibitionId === targetId) selectedExhibitionId = '';
        refreshExhibitionList(false);
        return;
    }
    editorStorage.setItem(EXHIBITIONS_KEY, JSON.stringify(getSavedExhibitions().filter(item => item.id !== targetId)));
    if (selectedExhibitionId === targetId) selectedExhibitionId = '';
    refreshExhibitionList();
}
