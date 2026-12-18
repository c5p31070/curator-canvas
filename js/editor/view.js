// 平面図・壁面図・階の切り替え、図面画像の読み込み、展示物の寸法と高さの反映を管理します。
// ============================================================
// curator-canvas
// view.js
// 平面図・壁面図・背景画像・壁面管理
// ============================================================

let diagramReady = false;
let initialDiagramLoaded = false;
const floorImageRequests = new Map();
window.isDiagramReady = () => diagramReady;

function normalizeFixedWallHeights() {
    Object.values(wallPlanJsonData).forEach(wall => {
        const floor = getWallFloorId(wall);
        const height = wall.movableWallId ? venueMovableWallDefaults(floor).height : venueCeilingHeightCm(floor);
        if (Number(wall.heightCm) > 0 && Number(wall.heightCm) !== height) {
            wall.legacyHeightCm ||= Number(wall.heightCm);
        }
        wall.heightCm = height;
    });
    const wall = wallPlanJsonData[selectedWallInfo.id];
    if (wall) selectedWallInfo.heightCm = wall.heightCm;
}

let artworkWallHeights = new Map();

function findArtworkCatalogReference(artwork) {
    if (!artwork?.isArtwork || artwork.isFixture) return null;
    const exact = savedArtworkCatalog.find(item => item.id === artwork.artworkCatalogId);
    if (exact) return exact;
    // 履歴から削除した作品を同名・同寸の別作品に再接続しない。
    if (artwork.artworkCatalogId) return null;
    // Older plans were catalogued without writing the resulting ID back to
    // their objects. Recover only an unambiguous name-and-size match.
    const name = String(artwork.artworkName || artwork.objects?.[1]?.text || artwork.item?.(1)?.text || '').trim();
    const matches = savedArtworkCatalog.filter(item =>
        (!artwork.artworkNumber || artwork.artworkNumber === item.artworkNumber) &&
        (!artwork.displayType || !item.displayType || artwork.displayType === item.displayType) &&
        String(item.name || '').trim() === name &&
        Number(item.cmWidth) === (Number(artwork.cmWidth) || 150) &&
        Number(item.cmHeight) === (Number(artwork.cmHeight) || 100) &&
        Number(item.cmDepth) === (Number(artwork.cmDepth) || 5) &&
        JSON.stringify(item.artworkOutline || null) === JSON.stringify(artwork.artworkOutline || null) &&
        (!isHangingArtwork(artwork) || (item.displayType === artwork.displayType && hangingArtworkDropCm(item) === hangingArtworkDropCm(artwork))) &&
        (artwork.displayType !== 'sculpture' || (item.displayType === 'sculpture' &&
            normalizeSculptureBaseShape(item.sculptureBaseShape) === normalizeSculptureBaseShape(artwork.sculptureBaseShape) &&
            JSON.stringify(normalizeSculpturePedestal(item.sculpturePedestal)) === JSON.stringify(normalizeSculpturePedestal(artwork.sculpturePedestal)))));
    if (matches.length !== 1) return null;
    artwork.artworkCatalogId = matches[0].id;
    return matches[0];
}

function updateArtworkPlan(raw, visitArtwork) {
    if (!raw) return raw;
    try {
        const plan = typeof raw === 'string' ? JSON.parse(raw) : raw;
        let changed = false;
        const visit = objects => (objects || []).forEach(object => {
            if (object.isArtwork) changed = visitArtwork(object) || changed;
            if (Array.isArray(object.objects)) visit(object.objects);
        });
        visit(plan.objects);
        return changed ? (typeof raw === 'string' ? JSON.stringify(plan) : plan) : raw;
    } catch { return raw; }
}

window.repairArtworkHeightLinks = () => {
    const heights = new Map();
    const repair = (object, wall = false) => {
        const previousId = object.artworkCatalogId;
        const catalog = findArtworkCatalogReference(object);
        if (wall && catalog && !object.fixedWallArtworkId && object.artworkCenterHeightCm != null &&
            Number.isFinite(Number(object.artworkCenterHeightCm))) {
            if (!heights.has(catalog.id)) heights.set(catalog.id, new Set());
            heights.get(catalog.id).add(Number(object.artworkCenterHeightCm));
        }
        return previousId !== object.artworkCatalogId;
    };
    Object.values(wallPlanJsonData).forEach(wall => { wall.json = updateArtworkPlan(wall.json, object => repair(object, true)); });
    artworkWallHeights = new Map();
    heights.forEach((values, id) => {
        if (values.size !== 1) return;
        const height = values.values().next().value;
        artworkWallHeights.set(id, height);
        const catalog = savedArtworkCatalog.find(item => item.id === id);
        if (catalog) catalog.artworkCenterHeightCm = height;
    });
    Object.values(floorPlanData).forEach(floor => { floor.json = updateArtworkPlan(floor.json, object => repair(object)); });
    floorPlanJsonData = floorPlanData[selectedFloorId]?.json || null;
};

window.applyArtworkCatalogHeightsToFloor = () => {
    if (currentViewMode !== 'floor') return;
    const visit = objects => objects.forEach(object => {
        if (object.isArtwork) {
            if (isHangingArtwork(object)) {
                object.artworkCenterHeightCm = hangingArtworkCenterHeightCm(object);
                return;
            }
            const catalog = findArtworkCatalogReference(object);
            const height = object.fixedWallArtworkId ? object.artworkCenterHeightCm
                : artworkWallHeights.get(catalog?.id) ?? object.artworkCenterHeightCm ?? catalog?.artworkCenterHeightCm;
            if (height != null && Number.isFinite(Number(height))) {
                object.artworkCenterHeightCm = Number(height);
            }
        }
        if (object.type === 'activeSelection') visit(object.getObjects());
    });
    visit(canvas.getObjects());
};

window.getArtworkCenterHeightCm = artwork => {
    if (isHangingArtwork(artwork)) return hangingArtworkCenterHeightCm(artwork);
    if (artwork?.fixedWallArtworkId) return Number.isFinite(artwork.artworkCenterHeightCm) ? artwork.artworkCenterHeightCm : null;
    const catalog = findArtworkCatalogReference(artwork);
    const sharedHeight = currentViewMode === 'floor' ? artworkWallHeights.get(catalog?.id) : null;
    const value = sharedHeight ?? artwork?.artworkCenterHeightCm ?? catalog?.artworkCenterHeightCm;
    return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
};

function wallArtworkScale() {
    const outline = canvas.getObjects().find(object => object.isWallOutline);
    if (outline && selectedWallInfo.heightCm > 0) return outline.height * (outline.scaleY || 1) / selectedWallInfo.heightCm;
    return configuredScale ?? 0.5;
}

window.placeArtworkAtSavedHeight = artwork => {
    if (currentViewMode !== 'wall' || !artwork?.isArtwork || artwork.group) return false;
    const height = window.getArtworkCenterHeightCm(artwork);
    const outline = canvas.getObjects().find(object => object.isWallOutline);
    if (height === null || !outline) return false;
    const floorY = outline.top + outline.height * (outline.scaleY || 1);
    const center = artwork.getCenterPoint();
    const bodyCenter = artwork.item?.(0)
        ? fabric.util.transformPoint(new fabric.Point(0, 0), artwork.item(0).calcTransformMatrix()) : center;
    artwork.setPositionByOrigin(new fabric.Point(center.x, center.y + floorY - height * wallArtworkScale() - bodyCenter.y), 'center', 'center');
    artwork.artworkCenterHeightCm = height;
    artwork.setCoords();
    if (artwork.crowdCircle) positionCrowdSemicircle(artwork);
    return true;
};

window.shareArtworkCenterHeight = artwork => {
    if (isHangingArtwork(artwork)) {
        artwork.artworkCenterHeightCm = hangingArtworkCenterHeightCm(artwork);
        return;
    }
    if (window.shareFixedWallArtworkHeight?.(artwork)) return;
    const catalog = findArtworkCatalogReference(artwork);
    if (!artwork?.artworkCatalogId) return;
    const height = artwork.artworkCenterHeightCm ?? null;
    if (height !== null && catalog) artworkWallHeights.set(catalog.id, height);
    else if (catalog) artworkWallHeights.delete(catalog.id);
    const matches = object => {
        if (!object.isArtwork || object.isFixture || object.fixedWallArtworkId) return false;
        findArtworkCatalogReference(object);
        return object.artworkCatalogId === artwork.artworkCatalogId;
    };
    if (catalog) catalog.artworkCenterHeightCm = height;
    const updatePlan = raw => {
        return updateArtworkPlan(raw, object => {
            const previousId = object.artworkCatalogId;
            const previousHeight = object.artworkCenterHeightCm;
            if (matches(object)) object.artworkCenterHeightCm = height;
            return previousId !== object.artworkCatalogId || previousHeight !== object.artworkCenterHeightCm;
        });
    };
    Object.values(floorPlanData).forEach(floor => { floor.json = updatePlan(floor.json); });
    floorPlanJsonData = floorPlanData[selectedFloorId]?.json || null;
    Object.values(wallPlanJsonData).forEach(wall => { wall.json = updatePlan(wall.json); });
    canvas.getObjects().filter(object => object !== artwork && matches(object)).forEach(object => {
        object.artworkCenterHeightCm = height;
        window.placeArtworkAtSavedHeight(object);
    });
};

window.updateArtworkHeightFromWall = (object, share = false, scaleOverride = null) => {
    if (currentViewMode !== 'wall' || !object) return;
    if (object.type === 'activeSelection') {
        object.getObjects().forEach(child => window.updateArtworkHeightFromWall(child, share));
        return;
    }
    if (!object.isArtwork || isHangingArtwork(object)) return;
    const outline = canvas.getObjects().find(item => item.isWallOutline);
    if (!outline) return;
    const center = object.item?.(0)
        ? fabric.util.transformPoint(new fabric.Point(0, 0), object.item(0).calcTransformMatrix()) : object.getCenterPoint();
    const height = (outline.top + outline.height * (outline.scaleY || 1) - center.y) / (scaleOverride || wallArtworkScale());
    object.artworkCenterHeightCm = Math.round(height * 1000) / 1000;
    if (share) window.shareArtworkCenterHeight(object);
    window.refreshArtworkHeightEditor?.(object);
};
window.syncWallArtworkHeights = () => {
    if (currentViewMode !== 'wall') return;
    canvas.getObjects().filter(object => object.isArtwork).forEach(object => window.updateArtworkHeightFromWall(object, true));
    window.refreshArtworkCatalog?.();
};

function showDiagramStatus(message = '', failed = false) {
    const notice = document.getElementById('diagramLoadNotice');
    if (!notice) return;
    notice.hidden = !message;
    document.getElementById('diagramLoadMessage').textContent = message;
    document.getElementById('btnRetryDiagram').hidden = !failed;
    const viewport = document.getElementById('canvasViewport');
    if (viewport) viewport.inert = Boolean(message);
}

function loadCanvasState(json, afterLoad = null) {
    return new Promise((resolve, reject) => {
        const data = typeof json === 'string' ? JSON.parse(json) : json;
        canvas.loadFromJSON(data, () => {
            try { afterLoad?.(); resolve(); }
            catch (error) { reject(error); }
        });
    });
}

// ------------------------------------------------------------
// 壁面選択タブ更新（既存の呼び出し元と共通）
// ------------------------------------------------------------

function updateWallDropdownOptions() {

    updateWallTabs();
}

function getWallFloorId(wall) {
    return Object.hasOwn(ALL_FLOOR_PLANS, wall?.floorId) ? wall.floorId : 'lobby';
}

function selectWallForCurrentFloor() {
    normalizeFixedWallHeights();
    const current = wallPlanJsonData[selectedWallInfo.id];
    const entry = current && getWallFloorId(current) === selectedFloorId
        ? [selectedWallInfo.id, current]
        : Object.entries(wallPlanJsonData).find(([, wall]) => getWallFloorId(wall) === selectedFloorId);
    selectedWallInfo = entry
        ? { id: entry[0], title: entry[1].title, widthCm: entry[1].widthCm, heightCm: entry[1].heightCm }
        : { id: '', title: '', widthCm: 0, heightCm: 0 };
}

const wallFaceLabels = { front: '前面', back: '裏面', left: '左側面', right: '右側面' };
const lastMovableWallFaces = new Map();
const lastWallByKind = new Map();

function wallTabOrder(faces) {
    const wall = faces[0][1];
    if (!wall.movableWallId) return 0;
    const number = faces.map(([, face]) => Number(face.movableWallNumber))
        .find(value => Number.isInteger(value) && value > 0);
    if (number) return number;
    const legacyNumber = (wall.title || '').normalize('NFKC').match(/^(?:移動)?壁\s*\(?(\d+)/);
    return legacyNumber ? Number(legacyNumber[1]) : Number.MAX_SAFE_INTEGER;
}

function updateWallTabs() {
    window.cancelFixedWallTabReorder?.();
    normalizeFixedWallHeights();
    updateFloorTabs();
    const ceiling = cmToMm(venueCeilingHeightCm());
    const newWallHeight = document.getElementById('newWallHeightCm');
    if (newWallHeight) newWallHeight.value = ceiling;
    const ceilingLabel = document.getElementById('lightingCeilingHeight');
    if (ceilingLabel) ceilingLabel.textContent = `天井高 ${ceiling} mm（固定）`;
    window.refreshMovableWallVenueDefaults?.();
    window.refreshMovableWallSlots?.();
    fillVenueFloorSelect(document.getElementById('wallFloorSelect'));
    window.refreshVenuePresetList?.();
    window.refreshLightRailCopyControls?.();
    window.refreshPerspectiveControls?.();
    window.refreshFloorWallColorControls?.();
    const strip = document.getElementById('wallTabs');
    const tabList = document.getElementById('wallTabList');
    const faceSelect = document.getElementById('wallFaceSelect');
    if (!strip || !tabList || !faceSelect) return;

    strip.hidden = currentViewMode !== 'wall';
    if (strip.hidden) return;
    const previousScroll = tabList.scrollLeft;
    const focusedGroup = tabList.contains(document.activeElement) ? document.activeElement.dataset.wallGroup : null;
    tabList.replaceChildren();
    const groups = new Map();
    Object.entries(wallPlanJsonData).forEach(([id, wall]) => {
        if (getWallFloorId(wall) !== selectedFloorId) return;
        const key = wall.movableWallId ? `movable:${wall.movableWallId}` : `fixed:${id}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push([id, wall]);
    });
    let activeButton = null;
    let focusedButton = null;
    let activeFaces = [];
    const fixedOrder = window.getFixedWallTabOrder?.() || [];
    const fixedRanks = new Map(fixedOrder.map((id, index) => [id, index]));
    const orderedGroups = [...groups].sort(([, a], [, b]) => wallTabOrder(a) - wallTabOrder(b) ||
        (!a[0][1].movableWallId && !b[0][1].movableWallId
            ? (fixedRanks.get(a[0][0]) ?? fixedOrder.length) - (fixedRanks.get(b[0][0]) ?? fixedOrder.length) : 0));
    const selectedGroup = orderedGroups.find(([, faces]) => faces.some(([id]) => id === selectedWallInfo.id));
    const selectedKind = (selectedGroup || orderedGroups[0])?.[1][0][1].movableWallId ? 'movable' : 'fixed';
    if (selectedGroup) lastWallByKind.set(`${selectedFloorId}:${selectedKind}`, selectedWallInfo.id);
    strip.querySelectorAll('[data-wall-kind]').forEach(button => {
        const kind = button.dataset.wallKind;
        const matching = orderedGroups.filter(([, faces]) => Boolean(faces[0][1].movableWallId) === (kind === 'movable'));
        const name = kind === 'movable' ? '移動壁' : '固定壁';
        button.textContent = `${name} ${matching.length}`;
        button.disabled = matching.length === 0;
        button.setAttribute('aria-pressed', String(kind === selectedKind));
        button.setAttribute('aria-label', `${name} ${matching.length}件`);
        button.onclick = () => {
            if (kind === selectedKind) return;
            const faces = matching.flatMap(([, entries]) => entries);
            const remembered = lastWallByKind.get(`${selectedFloorId}:${kind}`);
            const destination = faces.find(([id]) => id === remembered) || faces[0];
            if (destination) handleWallSelectChange(destination[0]);
        };
    });
    tabList.setAttribute('aria-label', selectedKind === 'movable' ? '移動壁を選択' : '固定壁を選択');
    for (const [key, faces] of orderedGroups) {
        const selected = faces.find(([id]) => id === selectedWallInfo.id);
        const movable = Boolean(faces[0][1].movableWallId);
        if (movable !== (selectedKind === 'movable')) continue;
        const [id, wall] = selected || faces.find(([faceId]) => faceId === lastMovableWallFaces.get(key))
            || faces.find(([, face]) => face.face === 'front') || faces[0];
        const title = wall.title || '壁面';
        const label = movable ? title.replace(/・(?:前面|裏面|左側面|右側面)$/, '') : title;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'wall-tab';
        button.dataset.wallGroup = key;
        button.setAttribute('role', 'tab');
        button.setAttribute('aria-selected', String(Boolean(selected)));
        button.classList.toggle('active', Boolean(selected));
        button.textContent = label;
        button.title = `${title} · ${cmToMm(wall.widthCm)} × ${cmToMm(wall.heightCm)} mm`;
        if (!movable) button.title += ' · 1秒長押しして並べ替え';
        button.addEventListener('click', () => handleWallSelectChange(id));
        tabList.appendChild(button);
        if (focusedGroup === key) focusedButton = button;
        if (selected) {
            activeButton = button;
            if (movable) {
                lastMovableWallFaces.set(key, id);
                activeFaces = faces;
            }
        }
    }
    faceSelect.replaceChildren();
    faceSelect.hidden = activeFaces.length === 0;
    faceSelect.disabled = activeFaces.length <= 1;
    for (const [id, wall] of activeFaces) {
        faceSelect.add(new Option(wallFaceLabels[wall.face] || wall.title, id));
    }
    faceSelect.value = selectedWallInfo.id;
    faceSelect.onchange = () => handleWallSelectChange(faceSelect.value);
    tabList.scrollLeft = previousScroll;
    if (activeButton) {
        const viewport = tabList.getBoundingClientRect();
        const bounds = activeButton.getBoundingClientRect();
        if (bounds.left < viewport.left) tabList.scrollLeft += bounds.left - viewport.left;
        else if (bounds.right > viewport.right) tabList.scrollLeft += bounds.right - viewport.right;
    }
    focusedButton?.focus({ preventScroll: true });
}

function updateFloorTabs() {
    const strip = document.getElementById('floorTabs');
    const tabList = document.getElementById('floorTabList');
    const roomSelect = document.getElementById('publicRoomSelect');
    if (!strip || !tabList || !roomSelect) return;
    strip.hidden = false;
    strip.classList.toggle('floor-tabs-compact', currentViewMode === 'wall');
    const room = activeVenueId === 'public' ? FLOOR_PLANS[selectedFloorId]?.room || PUBLIC_ROOMS[0] : null;
    roomSelect.hidden = !room;
    if (room) {
        if (!roomSelect.options.length) roomSelect.replaceChildren(...PUBLIC_ROOMS.map(id => new Option(publicRoomTitle(id), id)));
        roomSelect.value = room;
        roomSelect.onchange = () => {
            if (isTransitioning || isUndoRedoOperation || window.isCombinedPdfBusy || window.isLayoutVariantBusy?.()) {
                roomSelect.value = FLOOR_PLANS[selectedFloorId]?.room || PUBLIC_ROOMS[0];
                return;
            }
            const level = FLOOR_PLANS[selectedFloorId]?.level || 'LBF';
            handleFloorSelectChange(`koubo_${level}_${roomSelect.value}`, false, currentViewMode);
        };
    }
    tabList.replaceChildren();
    Object.entries(FLOOR_PLANS).forEach(([id, floor]) => {
        if (room && floor.room !== room) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'wall-tab';
        button.setAttribute('role', 'tab');
        button.setAttribute('aria-selected', String(id === selectedFloorId));
        button.classList.toggle('active', id === selectedFloorId);
        button.textContent = floor.levelTitle || floor.title;
        button.addEventListener('click', () => handleFloorSelectChange(id, false, currentViewMode));
        tabList.appendChild(button);
    });
}

async function handleFloorSelectChange(floorId, skipSave = false, mode = 'floor') {
    if (!FLOOR_PLANS[floorId] || isTransitioning) return;
    if (selectedFloorId === floorId && currentViewMode === mode && diagramReady) return;
    window.cancelMovableWallDrawing?.();
    window.cancelDimensionDrawing?.();
    window.cancelLightingPlacement?.();
    window.flushPendingItemEditHistory?.();
    captureCurrentCanvasState();
    selectedFloorId = floorId;
    floorPlanJsonData = floorPlanData[floorId].json;
    cachedBackgroundImage = floorBackgroundImages.get(floorId) || null;
    const loaded = await switchViewMode(mode, true, null, true);
    if (loaded && !skipSave) saveState(false);
}

// ------------------------------------------------------------
// 壁面選択変更
// ------------------------------------------------------------

async function handleWallSelectChange(wallId) {
    window.cancelDimensionDrawing?.();
    window.cancelLightingPlacement?.();

    if (isFreeDrawingMode) toggleFreeDrawingMode(false);

    if (
        !wallPlanJsonData[wallId] ||
        !isVenueFloor(wallPlanJsonData[wallId].floorId) ||
        isTransitioning
    ) {
        return;
    }

    if (
        selectedWallInfo.id === wallId &&
        currentViewMode === 'wall' && diagramReady
    ) {
        return;
    }

    // 現在の壁を保存
    captureCurrentCanvasState();
    // 新しい壁を選択
    const targetWall =
        wallPlanJsonData[wallId];
    selectedFloorId = getWallFloorId(targetWall);
    floorPlanJsonData = floorPlanData[selectedFloorId].json;
    cachedBackgroundImage = floorBackgroundImages.get(selectedFloorId) || null;

    selectedWallInfo = {
        id: wallId,
        title: targetWall.title,
        widthCm: targetWall.widthCm,
        heightCm: targetWall.heightCm
    };

    return switchViewMode('wall', false, null, true);
}

// ============================================================
// 平面図 ⇄ 壁面図
// ============================================================

async function switchViewMode(
    mode,
    skipSave = false,
    callback = null,
    skipCapture = false
) {
    window.cancelMovableWallDrawing?.();
    window.cancelMovableWallSlotPick?.();
    window.cancelPerspectivePick?.();
    window.endShapeFreeTransform?.();
    window.cancelDimensionDrawing?.();
    window.cancelLightingPlacement?.();

    if (isFreeDrawingMode) toggleFreeDrawingMode(false);

    if (isTransitioning) {
        return false;
    }

    if (
        currentViewMode === mode &&
        !skipSave &&
        !callback &&
        !skipCapture && diagramReady
    ) {
        return true;
    }

    if (!skipCapture) captureCurrentCanvasState();
    window.applyVenueWallsToPlans?.();
    isTransitioning = true;
    diagramReady = false;
    showDiagramStatus('図面を読み込み中…');

    try {
    currentViewMode = mode;

    removeWallRulers();

    const floorControls =
        document.getElementById("floorPlanControls");

    const wallControls =
        document.getElementById("wallPlanControls");

    const wallBanner =
        document.getElementById("wallInfoBanner");
    const emptyState = document.getElementById('wallEmptyState');
    if (emptyState) emptyState.hidden = true;

    if (mode === 'floor') {
        window.repairArtworkHeightLinks();
        floorPlanJsonData = floorPlanData[selectedFloorId].json;

        updateWallTabs();
        updateViewModeToolState('floor');

        if (floorControls) {
            floorControls.style.display = "block";
        }

        if (wallControls) {
            wallControls.style.display = "none";
        }

        if (wallBanner) {
            wallBanner.style.display = "none";
        }

        // Fetch before clearing the previous canvas so a network error cannot erase it.
        const background = await getFloorBackgroundImage(selectedFloorId);
        canvas.clear();

        let floorJson = floorPlanJsonData
            ? (typeof floorPlanJsonData === 'string' ? JSON.parse(floorPlanJsonData) : { ...floorPlanJsonData })
            : { objects: [] };
        floorJson = window.prepareFloorLighting?.(floorJson, selectedFloorId) || floorJson;
        if (floorPlanJsonData || floorJson.objects?.length) {

            delete floorJson.backgroundImage;
            await loadCanvasState(floorJson);
            applyFloorBackgroundImage(background);
            window.applyArtworkCatalogHeightsToFloor();
            restoreCustomProperties();
            syncFloorArtworkScale();

        } else {

            applyFloorBackgroundImage(background);
            window.refreshLighting?.();
        }

    } else if (mode === 'wall') {

        selectWallForCurrentFloor();
        updateWallTabs();
        updateViewModeToolState('wall');

        if (floorControls) {
            floorControls.style.display = "none";
        }

        if (wallControls) {
            wallControls.style.display = "block";
        }

        if (wallBanner) {
            wallBanner.style.display = selectedWallInfo.id ? 'block' : 'none';
        }
        if (emptyState) {
            emptyState.textContent = `${FLOOR_PLANS[selectedFloorId].title}の壁面は未登録です。`;
            emptyState.hidden = Boolean(selectedWallInfo.id);
        }

        updateWallDropdownOptions();

        updateWallBannerText();

        await renderWallCanvas();

    }

    diagramReady = true;
    showDiagramStatus();
    } catch (error) {
        console.error('図面の読み込みに失敗しました:', error);
        showDiagramStatus('図面を読み込めませんでした。再試行してください。', true);
        return false;
    } finally {
        isTransitioning = false;
    }

    if (!skipSave) {
        saveState(false);
    }

    if (callback) {
        callback();
    }

    if (window.refreshCanvasZoomForView) {
        requestAnimationFrame(() => window.refreshCanvasZoomForView(false));
    }
    window.applyCuratorRoleRestrictions?.();
    window.refreshWallExhibitionUi?.();
    return true;
}

// ============================================================
// 壁情報バナー更新
// ============================================================

function updateWallBannerText() {

    const titleEl =
        document.getElementById("bannerWallTitle");

    const widthEl =
        document.getElementById("bannerWallWidth");

    const heightEl =
        document.getElementById("bannerWallHeight");

    const inputW =
        document.getElementById("wallWidthCm");

    const inputH =
        document.getElementById("wallHeightCm");

    if (titleEl) {
        titleEl.innerText =
            selectedWallInfo.title;
    }

    if (widthEl) {
        widthEl.innerText =
            cmToMm(selectedWallInfo.widthCm);
    }

    if (heightEl) {
        heightEl.innerText =
            cmToMm(selectedWallInfo.heightCm);
    }

    if (inputW) {
        inputW.value =
            cmToMm(selectedWallInfo.widthCm);
    }

    if (inputH) {
        inputH.value =
            cmToMm(selectedWallInfo.heightCm);
    }
    const movable = Boolean(wallPlanJsonData[selectedWallInfo.id]?.movableWallId);
    const renameFields = document.getElementById('fixedWallRenameFields');
    const renameInput = document.getElementById('fixedWallName');
    if (renameFields) renameFields.hidden = !wallPlanJsonData[selectedWallInfo.id] || movable || window.CURATOR_ROLE === 'viewer';
    if (renameInput) renameInput.value = selectedWallInfo.title || '';
    if (inputW) inputW.readOnly = movable;
    if (inputH) inputH.readOnly = true;
    const applySize = document.getElementById('btnApplyWallSize');
    if (applySize) applySize.disabled = !selectedWallInfo.id || movable || window.CURATOR_ROLE === 'viewer';
    const floorSelect = document.getElementById('wallFloorSelect');
    if (floorSelect) {
        floorSelect.value = getWallFloorId(wallPlanJsonData[selectedWallInfo.id]);
        floorSelect.disabled = !selectedWallInfo.id || movable || window.CURATOR_ROLE === 'viewer';
    }
}

// ============================================================
// 壁面キャンバス生成
// ============================================================

function removeWallRulers() {
    document.getElementById('wallRulerOverlay')?.remove();
    document.getElementById('floorRulerOverlay')?.remove();
}

function renderWallRulers() {
    removeWallRulers();
    if (currentViewMode !== 'wall' || !selectedWallInfo) return;

    const wrapper = canvas.wrapperEl;
    const container = document.getElementById('canvasViewport') ||
        document.querySelector('.canvas-container-wrapper');
    if (!wrapper || !container) return;

    const wall = canvas.getObjects().find(obj => obj.isWallOutline);
    if (!wall) return;

    const widthCm = Number(selectedWallInfo.widthCm) || 0;
    const heightCm = Number(selectedWallInfo.heightCm) || 0;
    if (!widthCm || !heightCm) return;

    const bounds = wall.getBoundingRect();
    const wallWidth = bounds.width;
    const wallHeight = bounds.height;
    const left = bounds.left;
    const top = bounds.top;
    const displayZoom = wrapper.getBoundingClientRect().width / canvas.width || 1;
    const screenPixel = 1 / displayZoom;
    const horizontalY = top - 12 * screenPixel;
    const verticalX = left - 12 * screenPixel;
    const verticalOffset = 0;
    const tickStep = dimension => dimension <= 300 ? 10 : dimension <= 1000 ? 20 : 50;
    const majorStep = dimension => dimension <= 300 ? 50 : 100;
    const horizontalTicks = [];
    const verticalTicks = [];

    for (let cm = 0; cm <= widthCm; cm += tickStep(widthCm)) {
        const x = left + wallWidth * cm / widthCm;
        const major = cm % majorStep(widthCm) === 0;
        horizontalTicks.push(`<line x1="${x}" y1="${horizontalY}" x2="${x}" y2="${horizontalY + (major ? 6 : 3) * screenPixel}" class="ruler-tick"/>`);
        if (major) horizontalTicks.push(`<text x="${x}" y="${horizontalY - 3 * screenPixel}" text-anchor="middle" class="ruler-label">${cmToMm(cm)}</text>`);
    }
    if (widthCm % tickStep(widthCm) !== 0) {
        const x = left + wallWidth;
        horizontalTicks.push(`<line x1="${x}" y1="${horizontalY}" x2="${x}" y2="${horizontalY + 6 * screenPixel}" class="ruler-tick"/>`);
        horizontalTicks.push(`<text x="${x}" y="${horizontalY - 3 * screenPixel}" text-anchor="middle" class="ruler-label">${cmToMm(widthCm)}</text>`);
    }

    for (let cm = 0; cm <= heightCm; cm += tickStep(heightCm)) {
        const y = top + wallHeight * (heightCm - cm) / heightCm + verticalOffset;
        const major = cm % majorStep(heightCm) === 0;
        verticalTicks.push(`<line x1="${verticalX}" y1="${y}" x2="${verticalX + (major ? 6 : 3) * screenPixel}" y2="${y}" class="ruler-tick"/>`);
        if (major) verticalTicks.push(`<text x="${verticalX - 3 * screenPixel}" y="${y + 2 * screenPixel}" text-anchor="end" class="ruler-label">${cmToMm(cm)}</text>`);
    }
    if (heightCm % tickStep(heightCm) !== 0) {
        const y = top + verticalOffset;
        verticalTicks.push(`<line x1="${verticalX}" y1="${y}" x2="${verticalX + 6 * screenPixel}" y2="${y}" class="ruler-tick"/>`);
        verticalTicks.push(`<text x="${verticalX - 3 * screenPixel}" y="${y + 2 * screenPixel}" text-anchor="end" class="ruler-label">${cmToMm(heightCm)}</text>`);
    }

    const wrapperRect = wrapper.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'wallRulerOverlay';
    svg.setAttribute('viewBox', `0 0 ${canvas.width} ${canvas.height}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.setProperty('--wall-ruler-zoom', String(displayZoom));
    svg.style.cssText += `position:absolute;left:${wrapperRect.left - containerRect.left + container.scrollLeft}px;top:${wrapperRect.top - containerRect.top + container.scrollTop}px;width:${wrapperRect.width}px;height:${wrapperRect.height}px;overflow:visible;pointer-events:none;z-index:5`;
    svg.innerHTML = `
        <g class="ruler-markings">
            <line x1="${left}" y1="${horizontalY}" x2="${left + wallWidth}" y2="${horizontalY}" class="ruler-line"/>
            ${horizontalTicks.join('')}
            <line x1="${verticalX}" y1="${top + verticalOffset}" x2="${verticalX}" y2="${top + wallHeight + verticalOffset}" class="ruler-line"/>
            ${verticalTicks.join('')}
        </g>`;
    container.appendChild(svg);
}


window.addEventListener('resize', () => {
    if (currentViewMode === 'wall') renderWallRulers();
});

function createWallOutline(wall, scale) {
    const pxW = wall.widthCm * scale;
    const pxH = wall.heightCm * scale;
    return new fabric.Rect({
        left: (canvas.width - pxW) / 2,
        top: (canvas.height - pxH) / 2,
        width: pxW,
        height: pxH,
        fill: '#f8fafc',
        stroke: 'transparent',
        strokeWidth: 3,
        isWallOutline: true,
        selectable: false,
        evented: false
    });
}

async function renderWallCanvas(callback = null) {
    window.beginVenueWallRender?.();
    try {

    removeWallRulers();
    canvas.clear();

    canvas.setBackgroundImage(null);
    if (!wallPlanJsonData[selectedWallInfo.id]) {
        canvas.requestRenderAll();
        return;
    }

    const scale = configuredScale ?? 0.5;
    const wallRect = createWallOutline(selectedWallInfo, scale);
    const pxW = wallRect.width;
    const pxH = wallRect.height;
    canvas.add(wallRect);

    const wallItem =
        wallPlanJsonData[
            selectedWallInfo.id
        ];

    if (
        wallItem &&
        (wallItem.json || !wallItem.movableWallId)
    ) {

        const wallPlan = wallItem.movableWallId ? wallItem.json : window.prepareVenueWallPlan?.(wallItem.json, selectedWallInfo.id, wallRect) || wallItem.json;
        await loadCanvasState(wallPlan, () => {
            canvas.renderAll();
            restoreCustomProperties();
        });

    } else {

        applyWallOutlineLock();

        canvas.renderAll();
    }

    if (wallItem) {
        // Read legacy positions against the original floor before resizing an
        // outline. New positions then use the common scale and saved heights.
        const outline = canvas.getObjects().find(object => object.isWallOutline);
        const previousHeight = Number(wallItem.legacyHeightCm);
        const oldHeight = previousHeight || Number(wallItem.heightCm);
        const oldScale = oldHeight && outline ? outline.height * (outline.scaleY || 1) / oldHeight : null;
        window.rescaleWallContents(canvas.getObjects(), outline, wallRect, scale, oldHeight);
        canvas.getObjects().filter(object => object.isArtwork).forEach(object => {
            if (window.getArtworkCenterHeightCm(object) === null) window.updateArtworkHeightFromWall(object, false, oldScale);
            if (!object.isFixture && outline?.width > 0 && oldScale > 0) {
                const center = object.getCenterPoint();
                // 移動壁の幅変更時はパースと同じく、全作品の壁幅に対する位置を維持する。
                const relative = object.fixedWallArtworkId || wallItem.movableWallId;
                const factor = relative
                    ? pxW / (outline.width * (outline.scaleX || 1)) : scale / oldScale;
                if (relative || Math.abs(factor-1)>1e-7) {
                    object.setPositionByOrigin(new fabric.Point(wallRect.left + (center.x-outline.left)*factor,center.y),'center','center');
                }
            }
        });
        if (outline) {
            outline.set({ width: pxW, height: pxH, scaleX: 1, scaleY: 1,
                originX: 'left', originY: 'top', left: (canvas.width - pxW) / 2, top: (canvas.height - pxH) / 2 });
            outline.setCoords();
        } else {
            canvas.add(wallRect);
            wallRect.sendToBack();
        }
        applyWallOutlineLock();
        canvas.getObjects().filter(object => object.isArtwork).forEach(object => {
            applyArtworkDimensions(object, scale);
            window.placeArtworkAtSavedHeight(object);
        });
        canvas.requestRenderAll();
    }

    window.refreshDimensionLabels?.();
    renderWallExhibition();
    renderWallRulers();

    if (callback) {
        callback();
    }

    if (window.refreshCanvasZoomForView) {
        requestAnimationFrame(() => window.refreshCanvasZoomForView(false));
    }
    } finally { window.endVenueWallRender?.(); }
}

// ============================================================
// 全作品一括サイズ変更
// ============================================================

function applyArtworkDimensions(obj, scale) {
    if (!obj?.isArtwork) return;
    if (isHangingArtwork(obj)) obj.artworkCenterHeightCm = hangingArtworkCenterHeightCm(obj);
    const pedestal = obj.displayType === 'sculpture' ? normalizeSculpturePedestal(obj.sculpturePedestal) : null;
    if (pedestal) obj.cmHeight = sculpturePedestalTotalHeight(pedestal);
    if (obj.displayType === 'sculpture' && normalizeSculptureBaseShape(obj.sculptureBaseShape) === 'circle') obj.cmDepth = obj.cmWidth;

    const newPxW = (Number(obj.cmWidth) || 150) * scale;
    const isFloorPlan = currentViewMode === 'floor';
    const newPxH = (isFloorPlan ? (Number(obj.cmDepth) || 5) : (Number(obj.cmHeight) || 100)) * scale;

    obj.pxWidth = newPxW;
    obj.pxHeight = newPxH;
    const rect = obj.item?.(0);
    if (rect) rect.set({ width: newPxW, height: newPxH });
    configureSculptureBase(obj);

    const textObj = obj.item?.(1);
    if (textObj) textObj.set({ fontSize: obj.displayType === 'wall' ? 10 : 14 });
    window.refreshArtworkNumberLabel?.(obj);

    obj.set({ width: newPxW, height: newPxH });
    updateArtworkHitArea(obj);
    obj.setCoords();

    if (obj.crowdCircle) {
        const diagonal = Math.sqrt(newPxW ** 2 + newPxH ** 2);
        obj.crowdCircle.crowdRadius = ((diagonal / 2) + 25) * 1.1;
        obj.crowdRadius = obj.crowdCircle.crowdRadius;
        updateCrowdSemicircle(obj);
    }
}

function syncFloorArtworkScale() {
    const scale = configuredScale ?? 0.5;
    const resized = [];
    canvas.getObjects().forEach(obj => {
        if (obj.isMovableWall) {
            if (Math.abs(obj.item(0).width-obj.cmWidth*scale)>1e-6 ||
                Math.abs(obj.item(0).height-obj.cmDepth*scale)>1e-6) resized.push(obj);
            window.configureMovableWall?.(obj);
            return;
        }
        if (!obj.isArtwork) return;
        const width = (Number(obj.cmWidth) || 150) * scale;
        const height = (Number(obj.cmDepth) || 5) * scale;
        // Preserve existing crowd geometry when the size already matches.
        if (Math.abs(Number(obj.pxWidth) - width) > 0.01 ||
            Math.abs(Number(obj.pxHeight) - height) > 0.01 ||
            !Number.isFinite(Number(obj.pxWidth)) || !Number.isFinite(Number(obj.pxHeight))) {
            applyArtworkDimensions(obj, scale);
        }
    });
    for (const wall of resized) window.followMovableWall?.(wall,false);
    canvas.renderAll();
    window.refreshLighting?.();
}

function applyScaleToAllArtworks(newScale) {

    canvas.getObjects().forEach(obj => {

        if (obj.isMovableWall) window.configureMovableWall?.(obj);
        if (!obj.isArtwork) {
            return;
        }

        applyArtworkDimensions(obj, newScale);
    });
    for (const wall of canvas.getObjects().filter(o=>o.isMovableWall)) window.followMovableWall?.(wall,false);
    window.refreshDimensionLabels?.();
    window.refreshLighting?.();

    canvas.renderAll();

    saveState();
}

// ============================================================
// 背景図面読み込み
// ============================================================

function requestFloorImage(url) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        let timer;
        const finish = (error = null) => {
            clearTimeout(timer);
            image.onload = image.onerror = null;
            if (error) { image.src = ''; reject(error); }
            else {
                try { resolve(new fabric.Image(image)); }
                catch (creationError) { reject(creationError); }
            }
        };
        image.crossOrigin = 'anonymous';
        image.onload = () => image.naturalWidth > 0 && image.naturalHeight > 0
            ? finish() : finish(new Error('Invalid floor image'));
        image.onerror = () => finish(new Error(`図面画像を取得できません: ${url}`));
        timer = setTimeout(() => finish(new Error('図面画像の取得がタイムアウトしました。')), 12000);
        image.src = url;
    });
}

async function getFloorBackgroundImage(floorId) {
    if (floorBackgroundImages.has(floorId)) return floorBackgroundImages.get(floorId);
    if (floorImageRequests.has(floorId)) return floorImageRequests.get(floorId);
    const request = (async () => {
        let lastError;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const image = await requestFloorImage(FLOOR_PLANS[floorId].image);
                floorBackgroundImages.set(floorId, image);
                return image;
            } catch (error) {
                lastError = error;
                if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
            }
        }
        throw lastError;
    })();
    floorImageRequests.set(floorId, request);
    try { return await request; }
    finally { floorImageRequests.delete(floorId); }
}

function applyFloorBackgroundImage(img) {
        const fit = Math.min(canvas.width / img.width, canvas.height / img.height);
        const left = (canvas.width - img.width * fit) / 2;
        const top = (canvas.height - img.height * fit) / 2;
        img.set({ scaleX: fit, scaleY: fit, left, top, originX: 'left', originY: 'top' });
        cachedBackgroundImage = img;
        canvas.setBackgroundImage(img);
            wallCanvas.width = canvas.width;
            wallCanvas.height = canvas.height;
            wallCtx.fillStyle = '#ffffff';
            wallCtx.fillRect(0, 0, wallCanvas.width, wallCanvas.height);
            wallCtx.drawImage(img._element, left, top, img.width * fit, img.height * fit);
            window.invalidateWallCollisionData?.();
            isWallDataLoaded = true;
            canvas.renderAll();
}

// ============================================================
// 初期読み込み
// ============================================================

document.addEventListener('DOMContentLoaded', async function() {
    const initializeDrawing = async () => {
        if (isTransitioning) return;
        try {
            showDiagramStatus('図面を読み込み中…');
            let scaleReady;
            try { scaleReady = await window.TEAM_SCALE_READY; }
            catch (error) {
                console.error('共有設定の初期化に失敗しました:', error);
                scaleReady = false;
            }
            if (scaleReady === false && !await window.refreshTeamFloorScale?.()) {
                showDiagramStatus('共有縮尺を読み込めません。通信状態を確認して再試行してください。', true);
                return;
            }
            const wallsReady = await window.TEAM_WALLS_READY;
            if (wallsReady === false && !await window.refreshVenueWalls?.()) {
                showDiagramStatus('チーム共通の固定壁を取得できません。Supabaseの共通壁設定SQLと通信状態を確認して再試行してください。', true);
                return;
            }
            await window.refreshSharedLighting?.();
            const loaded = await switchViewMode(currentViewMode, true, null, true);
            if (loaded && !initialDiagramLoaded) {
                initialDiagramLoaded = true;
                loadSavedData();
            }
        } catch (error) {
            console.error('図面の初期化に失敗しました:', error);
            showDiagramStatus('図面を読み込めませんでした。再試行してください。', true);
        }
    };
    document.getElementById('btnRetryDiagram')?.addEventListener('click', initializeDrawing);
    window.addEventListener('online', () => {
        if (!diagramReady) initializeDrawing();
    });
    await initializeDrawing();
});
