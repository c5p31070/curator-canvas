// 展示品履歴の一覧表示・検索・選択を担当します。追加と削除は既存の展示品処理を使います。
function initializeArtworkHistoryUi() {
    const dialog = document.getElementById('artworkHistoryDialog');
    const list = document.getElementById('artworkHistoryList');
    const search = document.getElementById('artworkHistorySearch');
    const select = document.getElementById('savedArtworkSelect');
    if (!dialog || !list || !search || !select) return;
    const order = document.getElementById('numberOrderDialog');
    const openOrder = document.getElementById('btnNumberOrder');
    const applyOrder = document.getElementById('applyNumberOrder');
    let preview = '';
    function blocked() {
        return window.CURATOR_ROLE === 'viewer' || exhibitionWriteBusy || isTransitioning ||
            isUndoRedoOperation || window.isLayoutVariantBusy() || !window.isDiagramReady() ||
            window.isCombinedPdfBusy || window.isVenueWallRendering?.() || isMeasuringMode ||
            isDimensionDrawingMode || window.isLightingRenderBusy?.() || window.isLightingPlacementActive?.();
    }
    openOrder.addEventListener('click', () => {
        if (blocked()) return alert('現在の操作が完了してから番号を整理してください。');
        window.flushPendingLightingEdit?.();
        try {
            const {changes,names} = window.prepareArtworkRenumbering(getSerializedCanvasData());
            if (!changes.size) return alert('作品番号に欠番はありません。');
            preview = JSON.stringify([...changes]);
            document.getElementById('numberOrderList').textContent = [...changes].map(([from,to]) =>
                `No.${from} → No.${to}　${names.get(from) || ''}`).join('\n');
            order.showModal();
        } catch (error) { alert('番号を整理できません。' + error.message); }
    });
    document.getElementById('cancelNumberOrder').addEventListener('click',()=>order.close());
    applyOrder.addEventListener('click', async () => {
        if (blocked() || applyOrder.disabled) return;
        applyOrder.disabled = true;
        try {
            const before = getSerializedCanvasData();
            const {changes,data} = window.prepareArtworkRenumbering(before);
            if (preview !== JSON.stringify([...changes])) return alert('作品番号が変わりました。再度確認してください。');
            isUndoRedoOperation = true;
            try {
                if (!await applyStateData(JSON.stringify(data))) {
                    const restored = await applyStateData(before);
                    return alert(restored ? '番号を変更できなかったため元に戻しました。' : '読み込みに失敗しました。保存せずに開き直してください。');
                }
            } finally { isUndoRedoOperation = false; }
            saveState();
            search.value = '';
            refreshArtworkCatalog();
        } catch (error) { alert('番号の整理中にエラーが発生しました。' + error.message); }
        finally { applyOrder.disabled = false; order.close(); }
    });
    let placed = new Set();
    window.refreshArtworkHistory = () => {
        const query = search.value.trim().toLocaleLowerCase();
        const labels = new Map([...select.options].map(option => [option.value, option.textContent]));
        const entries = savedArtworkCatalog.filter(item =>
            `No.${item.artworkNumber} ${item.name} ${item.description || ''}`.toLocaleLowerCase().includes(query))
            .slice().sort((a, b) => Number(a.artworkNumber) - Number(b.artworkNumber));
        if (!entries.some(item => item.id === select.value)) select.value = '';
        list.replaceChildren();
        for (const item of entries) {
            const row = document.createElement('button');
            row.type = 'button';row.className = 'exhibition-history-item artwork-history-item';
            row.setAttribute('aria-pressed', String(item.id === select.value));
            const title = document.createElement('span');
            title.className = 'exhibition-history-title';
            title.textContent = `No.${item.artworkNumber} ${item.name}`;
            if (placed.has(item.id)) {
                const mark = document.createElement('span');
                mark.className = 'artwork-placed';
                mark.textContent = '配置済み';
                title.appendChild(mark);
            }
            const meta = document.createElement('span');
            meta.className = 'exhibition-history-meta';
            const label = labels.get(item.id) || '';
            meta.textContent = label.slice(`No.${item.artworkNumber} ${item.name}`.length).replace(/^ · /, '');
            row.append(title, meta);
            row.addEventListener('click', () => {
                select.value = item.id;
                // 一覧を再生成せず、選択時のキーボードフォーカスを保ちます。
                [...list.children].forEach(button => button.setAttribute('aria-pressed', String(button === row)));
                select.dispatchEvent(new Event('change', { bubbles: true }));
                refreshActions();
            });
            list.appendChild(row);
        }
        if (!entries.length) {
            const empty = document.createElement('p');
            empty.className = 'exhibition-history-empty';
            empty.textContent = savedArtworkCatalog.length ? '該当する展示品はありません' : '保存済み展示品はありません';
            list.appendChild(empty);
        }
        refreshActions();
    };
    function refreshActions() {
        openOrder.hidden = window.CURATOR_ROLE === 'viewer';
        const item = savedArtworkCatalog.find(entry => entry.id === select.value);
        const disabled = !item || window.CURATOR_ROLE === 'viewer';
        document.getElementById('btnAddSavedArtwork').disabled = disabled;
        document.getElementById('btnDeleteSavedArtwork').disabled = disabled;
        const description = document.getElementById('artworkHistoryDescription');
        description.textContent = item?.description || '';
        description.hidden = !description.textContent;
    }
    document.getElementById('btnArtworkHistory')?.addEventListener('click', () => {
        window.flushPendingItemEditHistory?.();
        placed = window.placedArtworkIds();
        search.value = '';
        refreshArtworkCatalog();
        dialog.showModal();search.focus();
    });
    document.getElementById('btnCloseArtworkHistory')?.addEventListener('click', () => dialog.close());
    search.addEventListener('input', () => window.refreshArtworkHistory());
    window.refreshArtworkHistory();
}
