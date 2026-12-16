// 選択した展示物やピンの編集欄、情報ポップアップ、入力内容の即時反映を管理します。
function initializeItemDetailsUi() {
    let selectingAddedArtwork = false;
    window.selectAddedArtwork = artwork => {
        selectingAddedArtwork = true;
        try { canvas.setActiveObject(artwork); }
        finally { selectingAddedArtwork = false; }
    };
    let selectedItemForEditing = null;
    const itemEditorFields = document.getElementById('itemEditorFields');
    const itemEditorStatus = document.getElementById('itemEditorStatus');
    const itemNameInput = document.getElementById('editItemName');
    const itemDescriptionInput = document.getElementById('editItemDescription');
    const itemArtworkDimensions = document.getElementById('itemArtworkDimensions');
    const itemWidthInput = document.getElementById('editItemWidth');
    const itemHeightInput = document.getElementById('editItemHeight');
    const itemDepthInput = document.getElementById('editItemDepth');
    const itemCenterHeightInput = document.getElementById('editArtworkCenterHeight');
    const itemDepthLabel = document.getElementById('editItemDepthLabel');
    const hangingDropInput = document.getElementById('editHangingArtworkDrop');
    const sculptureShapeInput = document.getElementById('editSculptureBaseShape');
    const pedestalControls = initializeSculpturePedestalControls('editSculpture', {
        widthInput: itemWidthInput, depthInput: itemDepthInput, heightInput: itemHeightInput,
        onChange: () => { refreshSculptureFields(selectedItemForEditing); applyItemEdit(); },
        isSculpture: () => selectedItemForEditing?.displayType === 'sculpture'
    });
    const refreshSculptureFields = obj => {
        const sculpture = obj?.displayType === 'sculpture';
        const hanging = isHangingArtwork(obj);
        document.getElementById('editHangingArtworkFields').hidden = !hanging;
        document.getElementById('editArtworkCenterHeightGroup').hidden = hanging;
        const circle = sculpture && sculptureShapeInput.value === 'circle';
        document.getElementById('editSculptureBaseFields').hidden = !sculpture;
        document.getElementById('editItemWidthLabel').textContent = sculpture ? (circle ? '台座の直径' : '台座の幅') : '幅';
        document.getElementById('editItemHeightLabel').textContent = sculpture
            ? '下部台座の高さ' : '高さ';
        itemDepthInput.closest('.form-group').hidden = circle;
        if (itemDepthLabel) itemDepthLabel.textContent = sculpture ? '台座の奥行き' : ['floor','hanging-object'].includes(obj?.displayType) ? '奥行き' : '厚み';
        pedestalControls.refresh();
    };
    const itemAngleInput = document.getElementById('editItemAngle');
    const itemPinNumberInput = document.getElementById('editItemPinNumber');
    const itemPinNumberField = document.getElementById('itemPinNumberField');
    const itemTooltip = document.getElementById('canvasTooltip');
    const tooltipTitle = document.getElementById('canvasTooltipTitle');
    const tooltipMeta = document.getElementById('canvasTooltipMeta');
    const tooltipDescription = document.getElementById('canvasTooltipDescription');
    const canvasArea = document.querySelector('.canvas-container-wrapper');
    let hoveredItem = null;
    let saveTimer = null;
    let rotationInputTimer = null;
    let pendingEditedObject = null;
    window.refreshArtworkHeightEditor = obj => {
        if (obj === selectedItemForEditing && itemCenterHeightInput && document.activeElement !== itemCenterHeightInput) {
            const value = window.getArtworkCenterHeightCm(obj);
            itemCenterHeightInput.value = value === null ? '' : cmToMm(value);
        }
    };

    window.flushPendingItemEditHistory = () => {
        if (!saveTimer) return;
        clearTimeout(saveTimer);
        saveTimer = null;
        saveState();
        if (itemEditorStatus && selectedItemForEditing === pendingEditedObject) {
            itemEditorStatus.textContent = '変更を自動保存しました。';
        }
        pendingEditedObject = null;
    };

    const isEditableCanvasItem = obj => Boolean(
        obj && (obj.isArtwork || obj.isPin || obj.isFreePin || obj.isGuard || obj.pinLabel !== undefined)
    );
    const isInspectableCanvasItem = obj => isEditableCanvasItem(obj) || Boolean(obj?.isMovableWall || obj?.isLightObject);
    const getItemName = obj => obj.isLightObject ? (obj.lightName || 'ライト') : obj.isMovableWall ? (obj.movableWallName || '移動壁')
        : obj.isArtwork ? (obj.artworkName || obj.item(1)?.text || '')
            : (obj.pinName || obj.item(3)?.text || '');
    const updateSelectedItemEditor = obj => {
        if (canvas.getActiveObject()?.type === 'activeSelection') obj = null;
        selectedItemForEditing = isEditableCanvasItem(obj) ? obj : null;
        if (itemEditorFields) itemEditorFields.hidden = !selectedItemForEditing || Boolean(obj?.placementLocked);
        if (canvas.getActiveObject()?.type === 'activeSelection') {
            if (itemEditorStatus) itemEditorStatus.textContent = canvas.getActiveObjects().length + '件選択中';
            return;
        }
        if (!selectedItemForEditing) {
            if (itemEditorStatus) itemEditorStatus.textContent = 'キャンバス上の展示物またはピンを選択してください。';
            return;
        }
        if (!selectingAddedArtwork) window.activateToolPanel?.('edit');
        if (itemEditorStatus) {
            itemEditorStatus.textContent = selectedItemForEditing.isArtwork
                ? (selectedItemForEditing.isFixture ? '展示物の情報を編集できます。' : `No.${window.getArtworkNumber(selectedItemForEditing)}`)
                : 'ピンの情報を編集できます。';
        }
        if (itemNameInput) itemNameInput.value = getItemName(selectedItemForEditing);
        if (itemDescriptionInput) itemDescriptionInput.value = selectedItemForEditing.description || '';
        const isArtwork = Boolean(selectedItemForEditing?.isArtwork);
        if (itemPinNumberField) itemPinNumberField.hidden = !selectedItemForEditing.isNumberPin;
        if (itemPinNumberInput && selectedItemForEditing.isNumberPin) itemPinNumberInput.value = selectedItemForEditing.pinNumber;
        if (itemArtworkDimensions) itemArtworkDimensions.hidden = !isArtwork;
        if (isArtwork) {
            hangingDropInput.value = cmToMm(hangingArtworkDropCm(selectedItemForEditing));
            sculptureShapeInput.value = normalizeSculptureBaseShape(selectedItemForEditing.sculptureBaseShape);
            pedestalControls.load(selectedItemForEditing);
            refreshSculptureFields(selectedItemForEditing);
            if (itemWidthInput) itemWidthInput.value = cmToMm(selectedItemForEditing.cmWidth ?? 150);
            // 高さ欄はload()で下部台座高または通常作品高に設定済み。
            if (itemDepthInput) itemDepthInput.value = cmToMm(selectedItemForEditing.cmDepth ?? 5);
            if (itemAngleInput) itemAngleInput.value = Math.round(selectedItemForEditing.angle || 0);
            window.refreshArtworkHeightEditor(selectedItemForEditing);
        }
    };

    canvas.on('selection:created', e => updateSelectedItemEditor(e.selected?.[0] || canvas.getActiveObject()));
    canvas.on('selection:updated', e => updateSelectedItemEditor(e.selected?.[0] || canvas.getActiveObject()));
    canvas.on('selection:cleared', () => updateSelectedItemEditor(null));

    const positionTooltip = nativeEvent => {
        nativeEvent = nativeEvent?.changedTouches?.[0] || nativeEvent?.touches?.[0] || nativeEvent;
        if (!itemTooltip || !canvasArea || !nativeEvent || nativeEvent.clientX === undefined) return;
        const areaRect = canvasArea.getBoundingClientRect();
        itemTooltip.hidden = false;
        const left = nativeEvent.clientX - areaRect.left + 14;
        const top = nativeEvent.clientY - areaRect.top + 14;
        itemTooltip.style.left = `${Math.max(8, Math.min(left, areaRect.width - itemTooltip.offsetWidth - 8))}px`;
        itemTooltip.style.top = `${Math.max(8, Math.min(top, areaRect.height - itemTooltip.offsetHeight - 8))}px`;
    };
    const hideItemTooltip = () => {
        hoveredItem = null;
        if (itemTooltip) itemTooltip.hidden = true;
    };
    const showItemTooltip = e => {
        const obj = e.target;
        if (!isInspectableCanvasItem(obj) || !itemTooltip) return hideItemTooltip();
        hoveredItem = obj;
        const name = getItemName(obj) || (obj.isArtwork ? '展示物' : 'ピン');
        const meta = isHangingArtwork(obj)
            ? `吊り下げ / 幅 ${cmToMm(obj.cmWidth)} × 高さ ${cmToMm(obj.cmHeight)} × ${obj.displayType === 'hanging-panel' ? '厚み' : '奥行き'} ${cmToMm(obj.cmDepth)} mm / 天井から上端 ${cmToMm(hangingArtworkDropCm(obj))} mm`
            : obj.displayType === 'sculpture'
            ? `彫刻 / 台座 ${sculptureBaseShapeLabel(obj.sculptureBaseShape)} / 幅 ${cmToMm(obj.cmWidth)} × 奥行 ${cmToMm(obj.cmDepth)} × 全高 ${cmToMm(obj.cmHeight)} mm`
            : obj.isMovableWall
            ? `幅 ${cmToMm(obj.cmWidth)} × 厚さ ${cmToMm(obj.cmDepth)} × 高さ ${cmToMm(obj.cmHeight || 440)} mm`
            : obj.isArtwork && obj.cmWidth && obj.cmHeight
            ? (['floor', 'sculpture'].includes(obj.displayType)
                ? `幅 ${cmToMm(obj.cmWidth)} × 奥行 ${cmToMm(obj.cmDepth)} × 高さ ${cmToMm(obj.cmHeight)} mm`
                : `幅 ${cmToMm(obj.cmWidth)} × 高さ ${cmToMm(obj.cmHeight)} × 厚み ${cmToMm(obj.cmDepth)} mm`)
            : (obj.isGuard ? '警備員' : 'ピン');
        tooltipTitle.textContent = obj.isArtwork && !obj.isFixture ? `No.${window.getArtworkNumber(obj)} ${name}` : name;
        const pedestal = sculpturePedestalDescription(obj.sculpturePedestal);
        tooltipMeta.textContent = pedestal ? `${meta} / ${pedestal}` : meta;
        const description = obj.isMovableWall
            ? `${FLOOR_PLANS[obj.movableFloorId]?.title || 'ロビー階'} / 回転 ${Number((obj.angle || 0).toFixed(1))}°`
            : obj.description || '';
        tooltipDescription.textContent = description;
        tooltipDescription.hidden = !description;
        if (obj.isLightObject) {
            const details = window.getLightPopupDetails?.(obj);
            if (details) {
                tooltipTitle.textContent = details.title;
                tooltipMeta.textContent = details.meta;
                tooltipDescription.textContent = details.description;
                tooltipDescription.hidden = !details.description;
            }
        }
        positionTooltip(e.e);
    };
    const showFixedWallTooltip = (wall, event, touch = false) => {
        if (!itemTooltip) return;
        hoveredItem = wall.id;
        tooltipTitle.textContent = wall.title;
        tooltipMeta.textContent = '固定壁';
        tooltipDescription.textContent = touch ? 'もう一度タップで壁面図を開く' : 'ダブルクリックで壁面図を開く';
        tooltipDescription.hidden = false;
        positionTooltip(event.e);
    };
    canvas.on('mouse:over', showItemTooltip);
    canvas.on('mouse:move', e => {
        if (hoveredItem && e.target === hoveredItem) {
            positionTooltip(e.e);
            return;
        }
        if (e.e?.touches || e.e?.buttons || e.e?.pointerType === 'touch') return;
        const wall = window.getFixedWallAtPointer?.(e);
        if (wall) showFixedWallTooltip(wall, e);
        else if (typeof hoveredItem === 'string') hideItemTooltip();
    });
    canvas.on('mouse:out', hideItemTooltip);
    canvas.on('mouse:dblclick', event => {
        const wall = window.getFixedWallAtPointer?.(event);
        if (!wall) return;
        hideItemTooltip();
        void handleWallSelectChange(wall.id);
    });
    let tapStart = null;
    let lastWallTap = null;
    const touchPoint = event => event?.changedTouches?.[0] || event?.touches?.[0] || event;
    canvas.on('mouse:down', event => {
        hideItemTooltip();
        // 追加直後から選択されたままの作品でも、図面で押せば編集へ移る。
        if (isEditableCanvasItem(event.target) && event.target === canvas.getActiveObject() &&
            !document.querySelector('[data-tool-panel="edit"].is-open')) window.activateToolPanel?.('edit');
        const point = touchPoint(event.e);
        tapStart = (event.e?.touches || event.e?.pointerType === 'touch' || event.e?.pointerType === 'pen')
            ? { target: event.target, x: point.clientX, y: point.clientY, moved: event.e?.touches?.length > 1 } : null;
    });
    canvas.on('mouse:move', event => {
        const point = touchPoint(event.e);
        if (tapStart && (event.e?.touches?.length > 1 || Math.hypot(point.clientX - tapStart.x, point.clientY - tapStart.y) > 6)) tapStart.moved = true;
    });
    canvas.on('mouse:up', event => {
        const point = touchPoint(event.e);
        if (tapStart && !tapStart.moved && event.target === tapStart.target &&
            Math.hypot(point.clientX - tapStart.x, point.clientY - tapStart.y) <= 6 && !isFreeDrawingMode) {
            const wall = window.getFixedWallAtPointer?.(event);
            if (wall) {
                const now = Date.now();
                if (lastWallTap?.id === wall.id && now - lastWallTap.time < 1200) {
                    lastWallTap = null;
                    void handleWallSelectChange(wall.id);
                } else {
                    lastWallTap = { id: wall.id, time: now };
                    showFixedWallTooltip(wall, event, true);
                }
            } else {
                lastWallTap = null;
                showItemTooltip(event);
            }
        } else lastWallTap = null;
        tapStart = null;
    });

    const applyItemEdit = (applyRotation = false) => {
            const obj = selectedItemForEditing;
            if (!isEditableCanvasItem(obj) || obj.placementLocked || window.CURATOR_ROLE === 'viewer') return false;
            const newName = (itemNameInput?.value || '').trim();
            if (!newName) {
                if (itemEditorStatus) itemEditorStatus.textContent = '名前を入力してください。';
                return false;
            }
            const newDescription = itemDescriptionInput?.value.trim() || '';

            if (obj.isArtwork) {
                const heightText = isHangingArtwork(obj) ? '' : itemCenterHeightInput?.value.trim() || '';
                let centerHeight = heightText === '' ? null : mmToCm(heightText);
                if (centerHeight !== null && (!Number.isFinite(centerHeight) || centerHeight < 0)) {
                    if (itemEditorStatus) itemEditorStatus.textContent = '作品中央の高さは0以上の数値で入力してください。';
                    return false;
                }
                if (applyRotation) {
                    const rawAngle = itemAngleInput?.value?.trim();
                    const enteredAngle = Number(rawAngle);
                    if (!rawAngle || !Number.isFinite(enteredAngle)) {
                        if (itemEditorStatus) itemEditorStatus.textContent = '回転角度を数値で入力してください。';
                        return false;
                    }
                    const previousAngle = obj.angle || 0;
                    const nextAngle = ((enteredAngle % 360) + 360) % 360;
                    obj.set('angle', nextAngle);
                    obj.setCoords();
                    if (checkCollisionWithWall(obj)) {
                        obj.set('angle', previousAngle);
                        obj.setCoords();
                        if (itemAngleInput) itemAngleInput.value = Math.round(previousAngle);
                        if (itemEditorStatus) itemEditorStatus.textContent = 'その角度では壁に接触します。';
                        canvas.requestRenderAll();
                        return false;
                    }
                    if (obj.crowdCircle) updateCrowdSemicircle(obj);
                    if (itemAngleInput) itemAngleInput.value = Math.round(nextAngle);
                }

                const dimensions = {
                    width: mmToCm(itemWidthInput?.value),
                    height: mmToCm(itemHeightInput?.value),
                    depth: mmToCm(itemDepthInput?.value)
                };
                const pedestalInput = obj.displayType === 'sculpture' ? pedestalControls.read() : null;
                const sculpturePedestal = normalizeSculpturePedestal(pedestalInput);
                if (pedestalInput && !sculpturePedestal) {
                    if (itemEditorStatus) itemEditorStatus.textContent = '台座と作品の寸法は0より大きい数値で入力してください。';
                    return false;
                }
                if (sculpturePedestal) dimensions.height = sculpturePedestalTotalHeight(sculpturePedestal);
                const sculptureShape = normalizeSculptureBaseShape(sculptureShapeInput.value);
                if (obj.displayType === 'sculpture' && sculptureShape === 'circle') dimensions.depth = dimensions.width;
                if (Object.values(dimensions).some(value => !Number.isFinite(value) || value <= 0)) {
                    if (itemEditorStatus) itemEditorStatus.textContent = '寸法は0より大きい数値で入力してください。';
                    return false;
                }
                let hangingDropCm;
                if (isHangingArtwork(obj)) {
                    const text = hangingDropInput.value.trim();
                    hangingDropCm = text === '' ? NaN : mmToCm(text);
                    const error = hangingArtworkValidation(hangingDropCm, dimensions.height);
                    if (error) { if (itemEditorStatus) itemEditorStatus.textContent = error; return false; }
                    centerHeight = hangingArtworkCenterHeightCm({ hangingDropCm, cmHeight: dimensions.height });
                }
                if ((sculpturePedestal || obj.sculpturePedestal) && centerHeight !== null &&
                    Math.abs(centerHeight - Number(obj.cmHeight) / 2) < .001) {
                    centerHeight = dimensions.height / 2;
                    itemCenterHeightInput.value = cmToMm(centerHeight);
                }
                obj.cmWidth = dimensions.width;
                obj.cmHeight = dimensions.height;
                obj.cmDepth = dimensions.depth;
                if (isHangingArtwork(obj)) obj.hangingDropCm = hangingDropCm;
                if (obj.displayType === 'sculpture') {
                    obj.sculpturePedestal = sculpturePedestal;
                    obj.sculptureBaseShape = sculptureShape;
                    itemDepthInput.value = cmToMm(dimensions.depth);
                    refreshSculptureFields(obj);
                }
                obj.artworkCenterHeightCm = centerHeight;
                const scale = currentViewMode === 'wall' ? wallArtworkScale() : configuredScale ?? 0.5;
                applyArtworkDimensions(obj, scale);
                obj.artworkName = newName;
                const label = obj.item(1);
                if (label) {
                    if (obj.isFixture) {
                        label.set('text', newName);
                        label.initDimensions();
                        obj.addWithUpdate();
                    } else window.refreshArtworkNumberLabel?.(obj);
                }
                if (currentViewMode === 'wall') {
                    if (!window.placeArtworkAtSavedHeight(obj)) window.updateArtworkHeightFromWall(obj);
                }
                window.shareArtworkCenterHeight(obj);
            } else if (obj.isNumberPin) {
                const number = Number(itemPinNumberInput?.value);
                if (!Number.isInteger(number) || number < 1 || number > 999) {
                    if (itemEditorStatus) itemEditorStatus.textContent = '番号は1〜999の整数で入力してください。';
                    return false;
                }
                obj.pinName = newName;
                obj.pinNumber = number;
                obj.pinLabel = `(${number}) ${newName}`;
                const text = obj.item(1);
                text.set('text', String(number));
                text.initDimensions();
                resizeNumberPin(obj);
            } else {
                obj.pinName = newName;
                const label = obj.item(3);
                const labelBackground = obj.item(2);
                if (label) {
                    label.set('text', newName);
                    label.initDimensions();
                    if (labelBackground) labelBackground.set('width', Math.max(label.width + 8, 24));
                    obj.addWithUpdate();
                }
                const icon = obj.item(1)?.text || '📍';
                obj.pinLabel = `${icon} ${newName}`;
            }

            obj.description = newDescription;
            if (obj.isArtwork) {
                window.syncLinkedArtworkDetails(obj);
                window.updateArtworkCatalogEntry?.(obj);
            }
            obj.setCoords();
            window.refreshCadDistances?.();
            window.queueVenueWallFixtureChange?.(obj);
            window.refreshLighting?.(false);
            canvas.requestRenderAll();
            if (saveTimer) clearTimeout(saveTimer);
            pendingEditedObject = obj;
            saveTimer = setTimeout(() => {
                saveState();
                saveTimer = null;
                if (itemEditorStatus && selectedItemForEditing === obj) itemEditorStatus.textContent = '変更を自動保存しました。';
                pendingEditedObject = null;
            }, 500);
            if (itemEditorStatus) itemEditorStatus.textContent = '変更を反映中…';
            return true;
    };

    [itemNameInput, itemDescriptionInput, itemWidthInput, itemHeightInput, itemDepthInput, itemPinNumberInput, itemCenterHeightInput, hangingDropInput]
        .filter(Boolean)
        .forEach(input => {
            input.addEventListener('input', event => { if (!event.isComposing) applyItemEdit(); });
            input.addEventListener('compositionend', () => applyItemEdit());
        });
    sculptureShapeInput.addEventListener('change', () => applyItemEdit());

    itemAngleInput?.addEventListener('input', () => {
        if (rotationInputTimer) clearTimeout(rotationInputTimer);
        rotationInputTimer = setTimeout(() => {
            rotationInputTimer = null;
            applyItemEdit(true);
        }, 250);
    });
    itemAngleInput?.addEventListener('change', () => {
        if (rotationInputTimer) clearTimeout(rotationInputTimer);
        rotationInputTimer = null;
        applyItemEdit(true);
    });

}
