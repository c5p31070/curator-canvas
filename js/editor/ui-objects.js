// 展示物・ピンの追加、保存済み展示品の再利用、混雑設定やPDFボタンの操作を処理します。
let pendingArtworkCatalogId = '';

function refreshArtworkCatalog() {
    window.ensureArtworkCatalogNumbers?.();
    const select = document.getElementById('savedArtworkSelect');
    const addButton = document.getElementById('btnAddSavedArtwork');
    const deleteButton = document.getElementById('btnDeleteSavedArtwork');
    if (!select) return;
    const selected = select.value;
    select.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = savedArtworkCatalog.length ? '展示品を選択してください' : '保存済み展示品はありません';
    select.appendChild(placeholder);
    savedArtworkCatalog.forEach(item => {
        const option = document.createElement('option');
        option.value = item.id;
        const typeLabel = isHangingArtwork(item) ? (item.displayType === 'hanging-panel' ? '吊り下げパネル' : '吊り下げ立体物')
            : item.displayType === 'sculpture' ? `彫刻・台座${sculptureBaseShapeLabel(item.sculptureBaseShape)}` : item.displayType === 'wall' ? '壁面' : '床置';
        const dimensions = ['wall', 'hanging-panel'].includes(item.displayType)
            ? `幅 ${cmToMm(item.cmWidth)} × 高さ ${cmToMm(item.cmHeight)} × 厚み ${cmToMm(item.cmDepth)} mm`
            : `幅 ${cmToMm(item.cmWidth)} × 奥行 ${cmToMm(item.cmDepth)} × 高さ ${cmToMm(item.cmHeight)} mm`;
        const pedestal = isHangingArtwork(item) ? `天井から上端 ${cmToMm(hangingArtworkDropCm(item))} mm`
            : sculpturePedestalDescription(item.sculpturePedestal);
        option.textContent = `No.${item.artworkNumber} ${item.name} · ${typeLabel} · ${dimensions}${pedestal ? ` · ${pedestal}` : ''}${item.artworkCenterHeightCm != null ? ` · 中央高 ${cmToMm(item.artworkCenterHeightCm)} mm` : ''}`;
        select.appendChild(option);
    });
    select.value = savedArtworkCatalog.some(item => item.id === selected) ? selected : '';
    if (addButton) addButton.disabled = !select.value || window.CURATOR_ROLE === 'viewer';
    if (deleteButton) deleteButton.disabled = !select.value || window.CURATOR_ROLE === 'viewer';
    window.refreshArtworkHistory?.();
}

function upsertArtworkCatalogEntry(data, preferredId = '', originalNumber = null) {
    // 同名・同寸でも新規追加は別作品。履歴の更新はIDが一致する場合に限る。
    const existing = preferredId && savedArtworkCatalog.find(item => item.id === preferredId);
    const id = preferredId || (window.crypto?.randomUUID?.() || `artwork_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const entry = { ...existing, ...data, id, artworkNumber: existing?.artworkNumber || originalNumber || window.nextArtworkNumber() };
    if (existing) savedArtworkCatalog = savedArtworkCatalog.map(item => item.id === id ? entry : item);
    else savedArtworkCatalog = [...savedArtworkCatalog, entry];
    window.refreshArtworkCatalog();
    return id;
}

window.refreshArtworkCatalog = refreshArtworkCatalog;
window.updateArtworkCatalogEntry = obj => {
    if (!obj?.artworkCatalogId) return;
    if (!savedArtworkCatalog.some(item => item.id === obj.artworkCatalogId)) return;
    upsertArtworkCatalogEntry({
        name: obj.artworkName || '名称未設定',
        description: obj.description || '',
        displayType: obj.displayType || 'wall',
        hangingDropCm: isHangingArtwork(obj) ? hangingArtworkDropCm(obj) : undefined,
        sculptureBaseShape: obj.sculptureBaseShape,
        sculpturePedestal: normalizeSculpturePedestal(obj.sculpturePedestal),
        cmWidth: Number(obj.cmWidth) || 150,
        cmHeight: Number(obj.cmHeight) || 100,
        cmDepth: Number(obj.cmDepth) || 5,
        artworkOutline: obj.artworkOutline,
        artworkImage: artworkImageSource(obj),
        artworkImageRotation: artworkImageRotation(obj),
        artworkCenterHeightCm: window.getArtworkCenterHeightCm(obj)
    }, obj.artworkCatalogId);
};
window.migrateArtworkCatalogFromPlans = () => {
    const links = new Map();
    const registerPlan = raw => {
        if (!raw) return;
        let plan;
        try { plan = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return; }
        const visit = objects => (objects || []).forEach(obj => {
            if (obj.isArtwork && !obj.isFixture) {
                const number = Number.isSafeInteger(obj.artworkNumber) && obj.artworkNumber > 0 ? obj.artworkNumber : null;
                const previous = findArtworkCatalogReference(obj) ||
                    (!obj.artworkCatalogId && links.get(obj.fixedWallArtworkId));
                if (previous) {
                    obj.artworkCatalogId = previous.id;
                    if (obj.fixedWallArtworkId) links.set(obj.fixedWallArtworkId,previous);
                    if (!previous.artworkImage && obj.artworkImage) {
                        previous.artworkImage = artworkImageSource(obj);
                        previous.artworkImageRotation = artworkImageRotation(obj);
                    }
                    return;
                }
                obj.artworkCatalogId = upsertArtworkCatalogEntry({
                    name: obj.artworkName || '名称未設定',
                    description: obj.description || '',
                    displayType: obj.displayType || 'wall',
                    hangingDropCm: isHangingArtwork(obj) ? hangingArtworkDropCm(obj) : undefined,
                    sculptureBaseShape: obj.sculptureBaseShape,
                    sculpturePedestal: normalizeSculpturePedestal(obj.sculpturePedestal),
                    cmWidth: Number(obj.cmWidth) || 150,
                    cmHeight: Number(obj.cmHeight) || 100,
                    cmDepth: Number(obj.cmDepth) || 5,
                    artworkOutline: obj.artworkOutline,
                    artworkImage: artworkImageSource(obj),
                    artworkImageRotation: artworkImageRotation(obj),
                    artworkCenterHeightCm: window.getArtworkCenterHeightCm(obj)
                }, obj.artworkCatalogId || '', number);
                if (obj.fixedWallArtworkId) links.set(obj.fixedWallArtworkId,savedArtworkCatalog.at(-1));
            }
            if (Array.isArray(obj.objects)) visit(obj.objects);
        });
        visit(plan.objects);
        return typeof raw === 'string' ? JSON.stringify(plan) : plan;
    };
    for (const records of [floorPlanData,wallPlanJsonData,window.archivedWallPlans]) {
        for (const record of Object.values(records || {})) record.json = registerPlan(record.json) ?? record.json;
    }
    refreshArtworkCatalog();
};

function initializeObjectControlsUi() {
    const outlineEditor = initializeArtworkOutlineEditor();
    const saveWallExhibition = initializeWallExhibitionUi();
    const pinKindInput = document.getElementById('pinIcon');
    const refreshPinNumberField = () => {
        const field = document.getElementById('pinNumberField');
        if (field) field.hidden = pinKindInput?.value !== 'number';
    };
    pinKindInput?.addEventListener('change', refreshPinNumberField);
    refreshPinNumberField();
    const displayTypeSelect = document.getElementById("displayType");
    const addButton = document.getElementById("addArtwork");
    const addPinButton = document.getElementById("addPin");
    const updateCrowdButton = document.getElementById("updateCrowd");
    const pdfButton = document.getElementById("generatePdf");
    const savedArtworkSelect = document.getElementById('savedArtworkSelect');
    const addSavedArtworkButton = document.getElementById('btnAddSavedArtwork');
    const deleteSavedArtworkButton = document.getElementById('btnDeleteSavedArtwork');
    refreshArtworkCatalog();
    savedArtworkSelect?.addEventListener('change', () => {
        if (addSavedArtworkButton) addSavedArtworkButton.disabled = !savedArtworkSelect.value || window.CURATOR_ROLE === 'viewer';
        if (deleteSavedArtworkButton) deleteSavedArtworkButton.disabled = !savedArtworkSelect.value || window.CURATOR_ROLE === 'viewer';
    });

    deleteSavedArtworkButton?.addEventListener('click', () => {
        if (window.CURATOR_ROLE === 'viewer') return;
        const item = savedArtworkCatalog.find(entry => entry.id === savedArtworkSelect?.value);
        if (!item || !confirm(`「${item.name}」を保存済み一覧から削除しますか？配置済みの展示物はそのまま残ります。`)) return;
        if (!window.preservePlacedArtworkImages(item)) {
            alert('配置中の作品画像を保護できないため、履歴の削除を中止しました。');
            return;
        }
        savedArtworkCatalog = savedArtworkCatalog.filter(entry => entry.id !== item.id);
        refreshArtworkCatalog();
        saveState();
    });

    addSavedArtworkButton?.addEventListener('click', () => {
        if (window.CURATOR_ROLE === 'viewer' || isTransitioning || isUndoRedoOperation) return;
        const item = savedArtworkCatalog.find(entry => entry.id === savedArtworkSelect?.value);
        if (!item || !addButton) return;
        document.getElementById('artworkName').value = item.name;
        window.setPendingArtworkImage?.(item.artworkImage || '', item.artworkImageRotation);
        document.getElementById('artworkDescription').value = item.description || '';
        document.getElementById('displayType').value = item.displayType || 'wall';
        document.getElementById('hangingArtworkDrop').value = cmToMm(hangingArtworkDropCm(item));
        document.getElementById('sculptureBaseShape').value = normalizeSculptureBaseShape(item.sculptureBaseShape);
        document.getElementById('artworkWidth').value = cmToMm(item.cmWidth);
        document.getElementById('artworkHeight').value = cmToMm(item.cmHeight);
        window.sculpturePedestalCreation.load(item);
        document.getElementById('artworkDepth').value = cmToMm(item.cmDepth);
        document.getElementById('artworkCenterHeight').value = item.artworkCenterHeightCm == null ? '' : cmToMm(item.artworkCenterHeightCm);
        document.getElementById('displayType').dispatchEvent(new Event('change', { bubbles: true }));
        outlineEditor.set(item.artworkOutline);
        pendingArtworkCatalogId = item.id;
        const count = canvas.getObjects().length;
        try { addButton.click(); }
        finally { pendingArtworkCatalogId = ''; }
        if (canvas.getObjects().length > count) document.getElementById('artworkHistoryDialog')?.close();
    });
    initializeArtworkHistoryUi();
    // ----------------------------------------------------
    // 展示品（作品）の追加
    // ----------------------------------------------------

    if (addButton) {

        addButton.addEventListener("click", async function() {

            if (window.CURATOR_ROLE === 'viewer' || isTransitioning) return;
            const preferredCatalogId = pendingArtworkCatalogId;
            pendingArtworkCatalogId = '';
            if (displayTypeSelect.value === 'wall-exhibition') {
                saveWallExhibition();
                return;
            }
            if (!requireVenueScale()) return;
            const centerHeightText = isHangingArtwork(displayTypeSelect.value) ? '' : document.getElementById('artworkCenterHeight').value.trim();
            let centerHeight = centerHeightText === '' ? null : mmToCm(centerHeightText);
            if (centerHeight !== null && (!Number.isFinite(centerHeight) || centerHeight < 0)) {
                alert('作品中央の高さは0以上の数値で入力してください。');
                return;
            }

            artworkCount++;

            const displayType =
                displayTypeSelect
                    ? displayTypeSelect.value
                    : 'wall';

            const nameEl =
                document.getElementById("artworkName");

            const descriptionEl =
                document.getElementById("artworkDescription");

            const widthEl =
                document.getElementById("artworkWidth");

            const heightEl =
                document.getElementById("artworkHeight");

            const depthEl =
                document.getElementById("artworkDepth");

            const currentScale = currentViewMode === 'wall' ? wallArtworkScale() : configuredScale ?? 0.5;

            const nameText =
                (nameEl && nameEl.value)
                    ? nameEl.value
                    : `作品 ${artworkCount}`;

            const cmW =
                (widthEl && widthEl.value)
                    ? mmToCm(widthEl.value)
                    : 150;

            let cmH =
                (heightEl && heightEl.value)
                    ? mmToCm(heightEl.value)
                    : 100;

            const sculptureBaseShape = displayType === 'sculpture'
                ? normalizeSculptureBaseShape(document.getElementById('sculptureBaseShape').value) : undefined;
            const pedestalInput = displayType === 'sculpture' ? window.sculpturePedestalCreation.read() : null;
            const sculpturePedestal = normalizeSculpturePedestal(pedestalInput);
            if (pedestalInput && !sculpturePedestal) {
                alert('台座と作品の寸法は0より大きい数値で入力してください。');
                return;
            }
            if (sculpturePedestal) cmH = sculpturePedestalTotalHeight(sculpturePedestal);
            const cmD = sculptureBaseShape === 'circle' ? cmW :
                (depthEl && depthEl.value)
                    ? mmToCm(depthEl.value)
                    : 5;
            const artworkOutline = outlineEditor.get();
            if (![cmW, cmH, cmD].every(value => Number.isFinite(value) && value > 0)) {
                alert('作品の寸法は0より大きい数値を入力してください。');
                return;
            }
            let hangingDropCm;
            if (isHangingArtwork(displayType)) {
                const text = document.getElementById('hangingArtworkDrop').value.trim();
                hangingDropCm = text === '' ? NaN : mmToCm(text);
                const error = hangingArtworkValidation(hangingDropCm, cmH);
                if (error) { alert(error); return; }
                if (currentViewMode !== 'floor' && !await switchViewMode('floor')) return;
                centerHeight = hangingArtworkCenterHeightCm({ hangingDropCm, cmHeight: cmH });
            }

            const addAsFixture =
                isAdminMode &&
                document.getElementById('addAsFixture')?.checked;
            if (centerHeight === null && ['floor', 'sculpture'].includes(displayType)) centerHeight = cmH / 2;

            if (preferredCatalogId && !savedArtworkCatalog.some(item=>item.id===preferredCatalogId)) {
                return alert('展示品履歴を開き直してください。');
            }
            const catalogId = addAsFixture ? '' : preferredCatalogId || upsertArtworkCatalogEntry({
                name: nameText,
                description: descriptionEl ? descriptionEl.value.trim() : '',
                displayType,
                hangingDropCm,
                sculptureBaseShape,
                sculpturePedestal,
                cmWidth: cmW,
                cmHeight: cmH,
                cmDepth: cmD,
                artworkOutline,
                artworkImage: window.getPendingArtworkImage?.() || '',
                artworkImageRotation: window.getPendingArtworkImageRotation?.() || 0,
                artworkCenterHeightCm: centerHeight
            });

            let pxW = cmW * currentScale;
            const isFloorPlan = currentViewMode === 'floor';
            // 平面図は幅×奥行き（壁面展示では厚み）、壁面図は幅×高さで描画。
            const pxH = (isFloorPlan ? cmD : cmH) * currentScale;

            const appearance = getArtworkAppearance({ displayType, isFixture: Boolean(addAsFixture) });
            const rect = new fabric.Rect({

                width: pxW,
                height: pxH,

                fill: appearance.fill,
                stroke: appearance.stroke,
                strokeWidth: 1.5,
                strokeDashArray: appearance.dash,

                originX: 'center',
                originY: 'center'

            });

            const text = new fabric.Text(
                nameText,
                {

                    fontSize:
                        displayType === 'wall'
                            ? 11
                            : 14,

                    fill: appearance.text,

                    fontFamily: 'sans-serif',

                    originX: 'center',
                    originY: 'center'

                }
            );

            const artworkGroup =
                new fabric.Group(
                    [rect, text],
                    {

                        left: 450,
                        top: 300,

                        originX: 'center',
                        originY: 'center',

                        hasRotatingPoint: true,

                        isArtwork: true,
                        artworkName: nameText,
                        artworkCatalogId: catalogId,
                        artworkOutline,
                        artworkImage: window.getPendingArtworkImage?.() || '',
                        artworkImageRotation: window.getPendingArtworkImageRotation?.() || 0,
                        artworkNumber: savedArtworkCatalog.find(item => item.id === catalogId)?.artworkNumber,
                        description: descriptionEl ? descriptionEl.value.trim() : '',

                        displayType: displayType,
                        hangingDropCm,
                        sculptureBaseShape,
                        sculpturePedestal,
                        isFixture: Boolean(addAsFixture),

                        cmWidth: cmW,
                        cmHeight: cmH,
                        cmDepth: cmD,
                        artworkCenterHeightCm: centerHeight,

                        pxWidth: pxW,
                        pxHeight: pxH

                    }
                );

            configureArtworkTransform(artworkGroup);

            window.snapObjectToGrid?.(artworkGroup);
            const movableWallSnapped = window.snapArtworkToMovableWall?.(artworkGroup);
            if (window.snapArtworkToFixedWall?.(artworkGroup, movableWallSnapped)) window.commitFixedWallArtwork?.(artworkGroup);
            if (currentViewMode === 'wall') {
                if (!window.placeArtworkAtSavedHeight(artworkGroup)) window.updateArtworkHeightFromWall(artworkGroup, true);
            }
            if (artworkGroup.artworkCenterHeightCm != null) window.shareArtworkCenterHeight(artworkGroup);
            canvas.add(artworkGroup);

            if (artworkGroup.visible !== false) window.selectAddedArtwork(artworkGroup);

            canvas.renderAll();

        });

    }

    // ====================================================
    // ピン追加
    // フリーピンと警備員を同じ機能に統合
    // ====================================================

    if (addPinButton) {

        addPinButton.addEventListener(
            "click",
            function() {

                if (window.CURATOR_ROLE === 'viewer') return;
                if (document.getElementById('pinIcon')?.value === 'number') {
                    const numberInput = document.getElementById('pinNumber');
                    const number = Number(numberInput.value);
                    if (!Number.isInteger(number) || number < 1 || number > 999) {
                        alert('番号は1〜999の整数で入力してください。');
                        return;
                    }
                    const name = document.getElementById('pinText')?.value.trim() || `番号 ${number}`;
                    const color = document.getElementById('pinColor')?.value || '#ef4444';
                    const text = new fabric.Text(String(number), { fontSize: 12, fontFamily: 'sans-serif',
                        fill: color, originX: 'center', originY: 'center' });
                    const ring = new fabric.Circle({ radius: Math.max(10, text.width / 2 + 4),
                        fill: 'rgba(255,255,255,0)', stroke: color, strokeWidth: 1,
                        originX: 'center', originY: 'center' });
                    const center = canvas.getCenter();
                    const pin = new fabric.Group([ring, text], { left: center.left, top: center.top,
                        originX: 'center', originY: 'center', isPin: true, isFreePin: true,
                        isNumberPin: true, pinType: 'number', pinNumber: number, pinName: name,
                        pinLabel: `(${number}) ${name}`, description: document.getElementById('pinDescription')?.value.trim() || '',
                        isFixture: Boolean(isAdminMode && document.getElementById('addAsFixture')?.checked) });
                    pinCount++;
                    window.snapObjectToGrid?.(pin);
                    canvas.add(pin);
                    canvas.setActiveObject(pin);
                    canvas.requestRenderAll();
                    saveState();
                    numberInput.value = Math.min(999, number + 1);
                    return;
                }
                pinCount++;

                const textInput =
                    document.getElementById("pinText");

                const descriptionInput =
                    document.getElementById("pinDescription");

                const iconSelect =
                    document.getElementById("pinIcon");

                const colorInput =
                    document.getElementById("pinColor");

                // 選択されたアイコン
                const iconSymbol =
                    iconSelect
                        ? iconSelect.value
                        : "📍";

                // 警備員アイコンを選択した場合だけ警備員扱い
                const isGuardPin =
                    iconSymbol === "👤";

                const pinType =
                    isGuardPin
                        ? "guard"
                        : "free";

                const defaultLabel =
                    isGuardPin
                        ? "警備員"
                        : `ピン ${pinCount}`;

                const labelText =
                    (
                        textInput &&
                        textInput.value.trim()
                    )
                        ? textInput.value.trim()
                        : defaultLabel;

                const selectedColor =
                    colorInput
                        ? colorInput.value
                        : "#ef4444";

                const addAsFixture =
                    isAdminMode &&
                    document.getElementById('addAsFixture')?.checked;

                // ------------------------------------------------
                // アイコン背景
                // ------------------------------------------------

                const iconBgCircle =
                    new fabric.Circle({

                        radius: 12,

                        fill: 'rgba(255, 255, 255, 0)',

                        opacity: 0,

                        originX: 'center',
                        originY: 'center',

                        top: -12

                    });

                // ------------------------------------------------
                // アイコン本体
                // ------------------------------------------------

                const iconTextObj =
                    new fabric.Text(
                        iconSymbol,
                        {

                            // 警備員だけ少し大きくする
                            fontSize:
                                isGuardPin
                                    ? 28
                                    : 22,

                            originX: 'center',
                            originY: 'center',

                            top: -12

                        }
                    );

                // ------------------------------------------------
                // ラベル
                // ------------------------------------------------

                const labelTextObj =
                    new fabric.Text(
                        labelText,
                        {

                            fontSize: 9,

                            fill: '#1e293b',

                            fontFamily:
                                'sans-serif',

                            fontWeight:
                                'bold',

                            originX: 'center',
                            originY: 'center',

                            top: 13

                        }
                    );

                    const labelWidth =
                        Math.max(
                        labelTextObj.width + 8,
                        24
                    );

                // ------------------------------------------------
                // ラベル背景
                // ------------------------------------------------

                const labelBg =
                    new fabric.Rect({

                        width: labelWidth,

                        height: 15,

                        rx: 4,
                        ry: 4,

                        fill:
                            'rgba(255, 255, 255, 0)',

                        stroke:
                            selectedColor,

                        strokeWidth: 1,

                        originX: 'center',
                        originY: 'center',

                        top: 13

                    });

                // ------------------------------------------------
                // ピングループ
                // ------------------------------------------------

                const pinGroup =
                    new fabric.Group(
                        [
                            iconBgCircle,
                            iconTextObj,
                            labelBg,
                            labelTextObj
                        ],
                        {

                            // 通常ピンは350
                            // 警備員は250
                            left: 450,

                            top:
                                isGuardPin
                                    ? 250
                                    : 350,

                            originX: 'center',
                            originY: 'center',

                            hasRotatingPoint: false,

                            // 新しい共通ピン識別子
                            isPin: true,
                            isFixture: Boolean(addAsFixture),
                            pinName: labelText,
                            description: descriptionInput ? descriptionInput.value.trim() : '',

                            // 種類
                            pinType: pinType,

                            // 表示用ラベル
                            pinLabel:
                                `${iconSymbol} ${labelText}`,

                            // ------------------------------------
                            // 旧データとの互換性
                            // ------------------------------------
                            isFreePin:
                                !isGuardPin,

                            isGuard:
                                isGuardPin

                        }
                    );

                window.snapObjectToGrid?.(pinGroup);
                canvas.add(pinGroup);

                canvas.setActiveObject(
                    pinGroup
                );

                canvas.renderAll();

            }
        );

    }

    // ----------------------------------------------------
    // 混雑円追加
    // ----------------------------------------------------

    if (updateCrowdButton) {

        updateCrowdButton.addEventListener(
            "click",
            function() {

                const activeObj =
                    canvas.getActiveObject();

                const crowdInput =
                    document.getElementById(
                        "crowdCount"
                    );

                if (
                    !activeObj ||
                    !activeObj.isArtwork
                ) {

                    alert(
                        "混雑度を更新したい作品をキャンバス上で選択してください。"
                    );

                    return;
                }

                const count =
                    crowdInput
                        ? (
                            parseInt(
                                crowdInput.value
                            ) || 0
                        )
                        : 0;

                if (activeObj.crowdCircle) {

                    canvas.remove(
                        activeObj.crowdCircle
                    );

                    activeObj.crowdCircle = null;

                }

                if (count > 0) {

                    const diagonal =
                        Math.sqrt(
                            Math.pow(
                                activeObj.pxWidth,
                                2
                            ) +
                            Math.pow(
                                activeObj.pxHeight,
                                2
                            )
                        );

                    const radius =
                        ((diagonal / 2) + 25) * 1.1;

                    const colorObj =
                        getCrowdColor(count);

                    const circle = createCrowdSemicircle(
                        activeObj, radius, colorObj.fill, colorObj.stroke, 2
                    );

                    canvas.add(circle);

                    circle.sendToBack();

                    if (canvas.backgroundImage) {
                        circle.bringForward();
                    }

                    activeObj.crowdCircle =
                        circle;

                    activeObj.crowdCountValue =
                        count;

                }

                canvas.renderAll();

                saveState();

            }
        );

    }

    // ----------------------------------------------------
    // PDF
    // ----------------------------------------------------

    if (pdfButton) {

        pdfButton.addEventListener(
            "click",
            generateCombinedPdf
        );

    }
}
