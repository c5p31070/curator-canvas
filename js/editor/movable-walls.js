// 移動壁の追加・編集・削除、対応する壁面図の管理、作品のスナップを処理します。
// A movable wall and its elevations belong to the current exhibition/layout.
(() => {
    let defaultsVenue = null;
    let selected = null;
    const faceLabelStorageKey = 'curator_canvas_movable_wall_faces_visible';
    let faceLabelsVisible = true;
    try { faceLabelsVisible = editorStorage.getItem(faceLabelStorageKey) !== 'false'; } catch {}
    let faceLabelOverlay = null;
    let faceLabelFrame = null;
    const canEdit = () => window.CURATOR_ROLE !== 'viewer';
    const artworkSnaps = new WeakMap();
    window.refreshMovableWallVenueDefaults = () => {
        if (defaultsVenue === activeVenueId) return;
        defaultsVenue = activeVenueId;
        const defaults = venueMovableWallDefaults();
        document.getElementById('movableWallWidth').value = cmToMm(defaults.width);
        document.getElementById('movableWallDepth').value = cmToMm(defaults.depth);
        document.getElementById('movableWallAngle').value = 0;
        document.getElementById('movableWallHeightLabel').textContent = `高さ ${cmToMm(defaults.height)} mm（固定）`;
    };
    const faceDefinitions = wall => [
        ['front', wall.movableFrontId, '前面', wall.cmWidth],
        ['back', wall.movableBackId, '裏面', wall.cmWidth],
        ['left', wall.movableLeftId, '左側面', wall.cmDepth],
        ['right', wall.movableRightId, '右側面', wall.cmDepth]
    ].filter(([, id]) => id);
    const linkedFaces = wall => faceDefinitions(wall).map(([, id]) => id);
    const circled = number => number <= 20 ? String.fromCodePoint(0x2460 + number - 1)
        : number <= 35 ? String.fromCodePoint(0x3251 + number - 21)
        : number <= 50 ? String.fromCodePoint(0x32b1 + number - 36) : `(${number})`;

    function renderFaceLabels() {
        faceLabelFrame = null;
        if (!faceLabelOverlay) return;
        const walls = currentViewMode === 'floor' && faceLabelsVisible
            ? canvas.getObjects().filter(object => object.isMovableWall && object.visible !== false) : [];
        faceLabelOverlay.toggleAttribute('hidden', !walls.length);
        if (!walls.length) { faceLabelOverlay.replaceChildren(); return; }
        const zoom = canvas.lowerCanvasEl.getBoundingClientRect().width / canvas.getWidth() || 1;
        faceLabelOverlay.setAttribute('viewBox', `0 0 ${canvas.getWidth()} ${canvas.getHeight()}`);
        faceLabelOverlay.setAttribute('width', canvas.getWidth());
        faceLabelOverlay.setAttribute('height', canvas.getHeight());
        faceLabelOverlay.replaceChildren();
        walls.forEach(wall => {
            const body = wall.item(0);
            const matrix = body.calcTransformMatrix();
            const center = fabric.util.transformPoint(new fabric.Point(0, 0), matrix);
            [-1, 1].forEach(side => {
                if (!(side < 0 ? wall.movableFrontId : wall.movableBackId)) return;
                const edge = fabric.util.transformPoint(new fabric.Point(0, side * body.height / 2), matrix);
                const normal = fabric.util.transformPoint(new fabric.Point(0, side), matrix);
                const length = Math.hypot(normal.x - center.x, normal.y - center.y) || 1;
                const nx = (normal.x - center.x) / length, ny = (normal.y - center.y) / length;
                const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                const color = side < 0 ? '#345c70' : '#646a70';
                const text = document.createElementNS(group.namespaceURI, 'text');
                text.setAttribute('x', edge.x + nx * 13 / zoom);
                text.setAttribute('y', edge.y + ny * 13 / zoom);
                text.setAttribute('text-anchor', 'middle');
                text.setAttribute('dominant-baseline', 'central');
                text.setAttribute('font-size', 10 / zoom);
                text.setAttribute('font-family', 'sans-serif');
                text.setAttribute('fill', color);
                text.setAttribute('stroke', '#f3f5f6');
                text.setAttribute('stroke-width', 2.5 / zoom);
                text.setAttribute('paint-order', 'stroke');
                text.textContent = `${circled(wall.movableWallNumber)} ${side < 0 ? '前面' : '裏面'}`;
                group.appendChild(text);
                faceLabelOverlay.appendChild(group);
            });
        });
    }
    function scheduleFaceLabels() {
        if (faceLabelFrame === null) faceLabelFrame = requestAnimationFrame(renderFaceLabels);
    }
    canvas.on('after:render', scheduleFaceLabels);
    function numberFromName(name = '') {
        const digits = name.match(/^(?:移動壁\s*|壁\s*[（(]?)(\d+)/);
        if (digits) return Number(digits[1]);
        const symbol = name.match(/^壁([①-⑳㉑-㉟㊱-㊿])/);
        if (!symbol) return 0;
        const code = symbol[1].codePointAt(0);
        return code <= 0x2473 ? code - 0x2460 + 1 : code <= 0x325f ? code - 0x3251 + 21 : code - 0x32b1 + 36;
    }
    function wallNumbers() {
        // A wall still owns its number when both elevations have been removed.
        const numbers = new Map();
        Object.values(wallPlanJsonData).filter(face => face.movableWallId).forEach(face => {
            numbers.set(face.movableWallId, Number(face.movableWallNumber) || numberFromName(face.title));
        });
        Object.values(floorPlanData).forEach(floor => {
            try {
                const plan = typeof floor.json === 'string' ? JSON.parse(floor.json) : floor.json;
                (plan?.objects || []).filter(object => object.isMovableWall).forEach(wall => {
                    numbers.set(wall.movableWallId, Number(wall.movableWallNumber) || numberFromName(wall.movableWallName));
                });
            } catch { /* Ignore unavailable legacy snapshots when numbering. */ }
        });
        canvas.getObjects().filter(object => object.isMovableWall).forEach(wall => {
            numbers.set(wall.movableWallId, Number(wall.movableWallNumber) || numberFromName(wall.movableWallName));
        });
        return numbers;
    }
    function nextNumber() {
        return Math.max(0, ...wallNumbers().values()) + 1;
    }
    function normalizeWallName(wall) {
        const front = wallPlanJsonData[wall.movableFrontId];
        let number = Number(front?.movableWallNumber) || Number(wall.movableWallNumber) || numberFromName(wall.movableWallName);
        const duplicate = [...wallNumbers()].some(([id, otherNumber]) => id !== wall.movableWallId && otherNumber === number);
        if (!Number.isInteger(number) || number <= 0 || duplicate) number = nextNumber();
        wall.movableWallNumber = number;
        wall.movableWallName = `壁${circled(number)}`;
        faceDefinitions(wall).forEach(([, id, name]) => {
            const face = wallPlanJsonData[id];
            if (!face) return;
            face.movableWallNumber = number;
            face.title = `${wall.movableWallName}・${name}`;
            if (selectedWallInfo.id === id) selectedWallInfo.title = face.title;
        });
    }

    function registerFaces(wall) {
        const heightCm = venueMovableWallDefaults(wall.movableFloorId).height;
        faceDefinitions(wall).forEach(([face, id, name, widthCm]) => {
            const previous = wallPlanJsonData[id];
            wallPlanJsonData[id] = { ...previous, title: `${wall.movableWallName}・${name}`,
                widthCm, heightCm, json: previous?.json || null,
                movableWallId: wall.movableWallId, movableWallNumber: wall.movableWallNumber, floorId: wall.movableFloorId, face };
        });
        const activeFace = wallPlanJsonData[selectedWallInfo.id];
        if (activeFace?.movableWallId === wall.movableWallId) {
            Object.assign(selectedWallInfo, { title: activeFace.title, widthCm: activeFace.widthCm, heightCm });
        }
        updateWallDropdownOptions();
    }

    const slidesOnSlot = wall => wall.isMovableWall && wall.movableWallSlotId &&
        isPublicFloor(wall.movableFloorId || selectedFloorId) && canEdit() && !wall.placementLocked;

    // ドラッグ開始時の壁の軸に移動量を投影し、会場共通の固定位置は動かさない。
    window.constrainSlotWallDrag = (wall, origin) => {
        if (!slidesOnSlot(wall) || !origin) return false;
        const angle = wall.angle * Math.PI / 180;
        const x = Math.cos(angle), y = Math.sin(angle);
        const distance = (wall.left - origin.left) * x + (wall.top - origin.top) * y;
        wall.set({ left: origin.left + distance * x, top: origin.top + distance * y });
        return true;
    };

    window.configureMovableWall = wall => {
        if (!wall?.isMovableWall) return;
        normalizeWallName(wall);
        const scale = configuredScale ?? 0.5;
        const width = wall.cmWidth * scale, depth = wall.cmDepth * scale;
        wall.cmHeight = venueMovableWallDefaults(wall.movableFloorId || selectedFloorId).height;
        const locked = !canEdit() || Boolean(wall.movableWallSlotId || wall.placementLocked);
        const movementLocked = locked && !slidesOnSlot(wall);
        wall.item(0).set({ width, height: depth, fill: '#30373d', stroke: '#171d22' });
        const label = wall.item(1);
        // Keep the name readable even on thin walls without enlarging the
        // physical group's bounds used for dimensions, snapping and collision.
        label.set({ text: wall.movableWallName, fill: '#edf2f5',
            fontSize: 9, fontFamily: 'sans-serif', visible: true,
            stroke: '#30373d', strokeWidth: 1, paintFirst: 'stroke' });
        label.initDimensions();
        wall.set({ width: width + 1, height: depth + 1, dirty: true,
            lockScalingX: true, lockScalingY: true, lockScalingFlip: true, lockSkewingX: true, lockSkewingY: true,
            selectable: canEdit(), evented: true, lockMovementX: movementLocked, lockMovementY: movementLocked, lockRotation: locked });
        wall.setControlsVisibility({ tl: false, tr: false, bl: false, br: false,
            ml: false, mt: false, mr: false, mb: false, mtr: !locked });
        wall.setCoords();
    };

    function refreshPanel(object = selected) {
        selected = object?.isMovableWall && canvas.getObjects().includes(object) ? object : null;
        const actions = document.getElementById('movableWallSelection');
        if (actions) actions.hidden = !selected;
        if (!selected) return;
        const customColor = document.getElementById('movableWallCustomColor');
        const colorInput = document.getElementById('movableWallColor');
        if (customColor && colorInput) {
            customColor.checked = validWallColor(selected.movableWallColor);
            customColor.disabled = !canEdit();
            colorInput.value = window.getMovableWallColor(selected);
            colorInput.disabled = !canEdit() || !customColor.checked;
        }
        document.getElementById('movableWallName').value = selected.movableWallName;
        document.getElementById('movableWallNumber').value = selected.movableWallNumber;
        document.getElementById('movableWallWidth').value = cmToMm(selected.cmWidth);
        document.getElementById('movableWallDepth').value = cmToMm(selected.cmDepth);
        document.getElementById('movableWallAngle').value = Math.round(selected.angle || 0);
        window.selectMovableWallSlot?.(selected.movableWallSlotId);
        [['Front', 'movableFrontId'], ['Back', 'movableBackId']].forEach(([suffix, key]) => {
            const input = document.getElementById(`movableWall${suffix}Unused`);
            if (input) {
                input.checked = !selected[key];
                input.disabled = !canEdit();
            }
            const button = document.getElementById(`btnMovableWall${suffix}`);
            if (button) button.disabled = !selected[key] || !wallPlanJsonData[selected[key]];
        });
        [['Left', 'movableLeftId', '左'], ['Right', 'movableRightId', '右']].forEach(([suffix, key, name]) => {
            const button = document.getElementById(`btnMovableWall${suffix}`);
            if (button) button.textContent = wallPlanJsonData[selected[key]]
                ? `${name}側面の壁面図` : `${name}側面を追加`;
        });
    }

    function parameters() {
        const width = mmToCm(document.getElementById('movableWallWidth').value);
        const depth = mmToCm(document.getElementById('movableWallDepth').value);
        const angle = Number(document.getElementById('movableWallAngle').value);
        if (![width, depth, angle].every(Number.isFinite) || width <= 0 || depth <= 0 || width > 10000 || depth > 10000) {
            alert('幅・厚さは0より大きく100000 mm以下、回転は数値で入力してください。');
            return null;
        }
        return { width, depth, angle: ((angle % 360) + 360) % 360 };
    }
    window.refreshMovableWallPanel = refreshPanel;

    function renumberSelectedWall() {
        if (!selected || !canEdit() || currentViewMode !== 'floor' || isTransitioning || isUndoRedoOperation ||
            window.isCombinedPdfBusy || window.isLayoutVariantBusy?.() || !canvas.getObjects().includes(selected)) return;
        const number = Number(document.getElementById('movableWallNumber').value);
        if (!Number.isSafeInteger(number) || number < 1) return alert('壁番号は1以上の整数で入力してください。');
        const previous = selected.movableWallNumber;
        if (number === previous) return;
        captureCurrentCanvasState();
        const other = [...wallNumbers()].find(([id, value]) => id !== selected.movableWallId && value === number);
        const changes = new Map([[selected.movableWallId, number]]);
        if (other) changes.set(other[0], previous);
        const rename = wall => {
            if (!wall.isMovableWall || !changes.has(wall.movableWallId)) return;
            wall.movableWallNumber = changes.get(wall.movableWallId);
            wall.movableWallName = `壁${circled(wall.movableWallNumber)}`;
            // 保存済みのFabricグループ内の文字も更新し、他の階の読み込みに備えます。
            if (wall.objects?.[1]) wall.objects[1].text = wall.movableWallName;
        };
        // 両方の番号を先に更新してから再描画し、重複解消処理との競合を避けます。
        Object.values(floorPlanData).forEach(floor => {
            let plan;
            try { plan = typeof floor.json === 'string' ? JSON.parse(floor.json) : floor.json; } catch { return; }
            if (!plan?.objects?.some(wall => wall.isMovableWall && changes.has(wall.movableWallId))) return;
            plan.objects.forEach(rename);
            floor.json = typeof floor.json === 'string' ? JSON.stringify(plan) : plan;
        });
        Object.values(wallPlanJsonData).forEach(face => {
            if (!changes.has(face.movableWallId)) return;
            face.movableWallNumber = changes.get(face.movableWallId);
            const suffix = { front: '前面', back: '裏面', left: '左側面', right: '右側面' }[face.face]
                || face.title?.split('・').pop() || '前面';
            face.title = `壁${circled(face.movableWallNumber)}・${suffix}`;
        });
        const liveWalls = canvas.getObjects().filter(wall => wall.isMovableWall && changes.has(wall.movableWallId));
        liveWalls.forEach(rename);
        liveWalls.forEach(wall => window.configureMovableWall(wall));
        const activeFace = wallPlanJsonData[selectedWallInfo.id];
        if (activeFace && changes.has(activeFace.movableWallId)) selectedWallInfo.title = activeFace.title;
        updateWallDropdownOptions();
        refreshPanel(selected);
        canvas.requestRenderAll();
        saveState();
    }

    async function addWall(placement = null) {
        if (!requireVenueScale()) return;
        if (!canEdit() || isTransitioning || isUndoRedoOperation) return;
        const data = placement ? { width: placement.widthCm, depth: placement.depthCm, angle: placement.angle } : parameters();
        if (!data) return;
        if (placement && (![data.width, data.depth, data.angle, placement.x, placement.y].every(Number.isFinite) ||
            data.width < 1 || data.width > 10000 || data.depth < 1 || data.depth > 10000)) return;
        const slot = placement ? null : window.getChosenMovableWallSlot?.();
        if (isPublicFloor(selectedFloorId) && !slot) return alert('公募展では設置する固定位置を選択してください。未登録の場合は管理者モードで登録してください。');
        window.cancelLightingPlacement?.();
        window.cancelMovableWallDrawing?.();
        window.cancelDimensionDrawing?.();
        if (isFreeDrawingMode) toggleFreeDrawingMode(false);
        if (currentViewMode !== 'floor' && !await switchViewMode('floor')) return;
        if (!window.isDiagramReady?.()) return;
        if (slot && (slot.floorId !== selectedFloorId || window.isMovableWallSlotOccupied(slot.id))) {
            return alert('この固定位置には既に壁があります。別の位置を選択してください。');
        }
        const id = crypto.randomUUID();
        const number = nextNumber();
        const name = `壁${circled(number)}`;
        const center = canvas.getCenter();
        const wall = new fabric.Group([
            new fabric.Rect({ width: 1, height: 1, fill: '#30373d', stroke: '#171d22', strokeWidth: 1,
                originX: 'center', originY: 'center' }),
            new fabric.Text(circled(number), { fontSize: 8, fill: '#edf2f5', fontFamily: 'sans-serif',
                originX: 'center', originY: 'center' })
        ], { left: placement?.x ?? slot?.x ?? center.left, top: placement?.y ?? slot?.y ?? center.top, originX: 'center', originY: 'center', angle: slot?.angle ?? data.angle,
            isMovableWall: true, movableWallId: id, movableWallName: name, movableWallNumber: number, movableFloorId: selectedFloorId,
            movableFrontId: `movable_${id}_front`, movableBackId: `movable_${id}_back`,
            movableWallSlotId: slot?.id || null,
            movableWallLengthAnchor: placement ? 'start' : null,
            cmWidth: data.width, cmDepth: data.depth, cmHeight: venueMovableWallDefaults().height, objectCaching: false });
        window.configureMovableWall(wall);
        if (!slot && !placement) window.snapObjectToGrid?.(wall);
        isUndoRedoOperation = true;
        try { registerFaces(wall); canvas.add(wall); }
        finally { isUndoRedoOperation = false; }
        canvas.setActiveObject(wall);
        canvas.requestRenderAll();
        saveState();
        return wall;
    }
    window.addMovableWallFromLine = placement => addWall(placement);

    // 壁面図の作品中心は、平面図と連動する場合は壁幅に対する比率で保存されている。
    const faceCache = new WeakMap();
    function faceContents(face) {
        if (!face?.json) return null;
        const cached = faceCache.get(face);
        if (cached?.raw === face.json && typeof face.json === 'string') return cached;
        const plan = typeof face.json === 'string' ? JSON.parse(face.json) : face.json;
        const frame = plan.objects.find(o=>o.isWallOutline);
        const width = frame?.width * Math.abs(frame?.scaleX || 1);
        const works = plan.objects.filter(o=>o.isArtwork && !o.isFixture);
        const linked = new Map(works.filter(o=>o.fixedWallArtworkId).map(o=>[o.fixedWallArtworkId,o]));
        const data = {raw:face.json,frame,width,works,linked};
        faceCache.set(face,data);
        return data;
    }

    function canResizeFaces(wall,data) {
        for (const [side,id] of faceDefinitions(wall)) {
            const face = wallPlanJsonData[id];
            const width = ['left','right'].includes(side) ? data.depth : data.width;
            if (!face || width >= face.widthCm) continue;
            let contents;
            try { contents = faceContents(face); }
            catch { alert('壁面図を読み込めないため、寸法変更を中止しました。'); return false; }
            if (!contents?.works.length) continue;
            if (!(contents.width > 0)) {
                alert('壁面図で壁の寸法を確認してください。');
                return false;
            }
            for (const o of contents.works) {
                const fraction = (o.left - contents.frame.left) / contents.width;
                const x = fraction * width;
                const angle = (o.angle || 0)*Math.PI/180;
                const half = (Math.abs(Math.cos(angle)*o.cmWidth) + Math.abs(Math.sin(angle)*o.cmHeight))/2;
                if (!(x >= half-1e-6 && x <= width-half+1e-6)) {
                    alert(face.title+'の作品 '+(o.artworkNumber ? 'No.'+o.artworkNumber : o.artworkName || '')+' が収まりません。作品位置または壁の寸法を確認してください。');
                    return false;
                }
            }
        }
        return true;
    }

    function updateWall() {
        if (!selected || !canEdit() || isTransitioning) return;
        const data = parameters();
        if (!data) return;
        const slot = window.getChosenMovableWallSlot?.();
        if (slot && window.isMovableWallSlotOccupied(slot.id, selected)) return alert('この固定位置には既に壁があります。');
        if (!canResizeFaces(selected,data)) return;
        // 線で描いた壁は長さを直しても、描き始めた端を動かさない。
        const start = !slot && selected.movableWallLengthAnchor === 'start'
            ? window.getMovableWallDrawingEnds?.(selected)?.start : null;
        selected.cmWidth = data.width;
        selected.cmDepth = data.depth;
        if (slot) {
            const keepPosition = slidesOnSlot(selected) && selected.movableWallSlotId === slot.id;
            selected.movableWallSlotId = slot.id;
            if (!keepPosition) {
                selected.setPositionByOrigin(new fabric.Point(slot.x, slot.y), 'center', 'center');
                selected.set('angle', slot.angle);
            }
        } else if (!isPublicFloor(selectedFloorId) || !selected.movableWallSlotId) {
            selected.movableWallSlotId = null;
            selected.set('angle', data.angle);
        }
        window.configureMovableWall(selected);
        if (start) {
            const radians = selected.angle * Math.PI / 180;
            const half = data.width * (configuredScale ?? .5) / 2;
            selected.setPositionByOrigin(new fabric.Point(start.x + Math.cos(radians) * half,
                start.y + Math.sin(radians) * half), 'center', 'center');
            selected.setCoords();
        }
        registerFaces(selected);
        window.followMovableWall(selected);
        refreshPanel(selected);
        canvas.requestRenderAll();
        saveState();
    }

    async function openSideFace(side) {
        if (!selected || !canEdit() || isTransitioning || isUndoRedoOperation) return;
        const wall = selected;
        const key = side === 'left' ? 'movableLeftId' : 'movableRightId';
        if (!wallPlanJsonData[wall[key]]) {
            wall[key] = `movable_${wall.movableWallId}_${side}`;
            registerFaces(wall);
            refreshPanel(wall);
            saveState();
        }
        await handleWallSelectChange(wall[key]);
    }

    function setFaceUnused(face, unused) {
        const wall = selected;
        if (!wall || !canEdit() || currentViewMode !== 'floor' || isTransitioning || isUndoRedoOperation || !window.isDiagramReady?.()) {
            refreshPanel();
            return;
        }
        const key = face === 'front' ? 'movableFrontId' : 'movableBackId';
        if (unused === !wall[key]) return;
        const id = wall[key];
        if (unused) {
            const elevation = wallPlanJsonData[id];
            try {
                const plan = typeof elevation?.json === 'string' ? JSON.parse(elevation.json) : elevation?.json;
                const hasContents = elevation?.wallExhibition ||
                    (plan?.objects || []).some(object => !object.isWallOutline && !object.excludeFromExport);
                if (hasContents && !confirm(`${wall.movableWallName}・${face === 'front' ? '前面' : '裏面'}の壁面図と配置内容を削除しますか？`)) {
                    refreshPanel(wall);
                    return;
                }
            } catch {
                alert('壁面図を読み込めないため削除を中止しました。');
                refreshPanel(wall);
                return;
            }
        }
        window.flushPendingItemEditHistory?.();
        // Null IDs are serialized with the wall; resizing or loading cannot
        // recreate a disabled face. Undo restores its ID and full layout.
        wall[key] = unused ? null : `movable_${wall.movableWallId}_${face}`;
        if (unused) removeFace(id);
        registerFaces(wall);
        selectWallForCurrentFloor();
        updateWallDropdownOptions();
        refreshPanel(wall);
        canvas.requestRenderAll();
        saveState();
    }

    window.confirmMovableWallRemoval = walls => !walls.length || confirm(
        `移動壁 ${walls.length}台と、対応する全壁面の配置データを削除しますか？`);
    function removeFace(id) {
        for (const obj of canvas.getObjects()) {
            if (obj.isArtwork && obj.fixedWallId === id) obj.fixedWallId = obj.fixedWallArtworkId = null;
        }
        delete wallPlanJsonData[id];
    }
    window.removeMovableWallFaces = walls => {
        walls.filter(wall => wall.isMovableWall).forEach(wall => linkedFaces(wall).forEach(removeFace));
        window.applyVenueWallsToPlans?.();
        if (!wallPlanJsonData[selectedWallInfo.id]) {
            const id = Object.keys(wallPlanJsonData)[0];
            selectedWallInfo = id ? { id, title: wallPlanJsonData[id].title,
                widthCm: wallPlanJsonData[id].widthCm, heightCm: wallPlanJsonData[id].heightCm }
                : { id: '', title: '', widthCm: 0, heightCm: 0 };
        }
        updateWallDropdownOptions();
    };

    async function deleteSelectedWall(wall = selected) {
        if (!wall || !canEdit() || !window.confirmMovableWallRemoval([wall])) return;
        isUndoRedoOperation = true;
        try {
            window.removeMovableWallFaces([wall]);
            canvas.discardActiveObject();
            canvas.remove(wall);
        } finally { isUndoRedoOperation = false; }
        refreshPanel(null);
        canvas.requestRenderAll();
        saveState();
    }

    window.deleteMovableWallByFace = async faceId => {
        const face = wallPlanJsonData[faceId];
        if (!face?.movableWallId || !canEdit() || isTransitioning) return;
        // Remove the actual wall and all its elevations together.
        await handleFloorSelectChange(face.floorId, true);
        const wall = canvas.getObjects().find(object => object.isMovableWall && object.movableWallId === face.movableWallId);
        if (wall) await deleteSelectedWall(wall);
    };

    function artworkSurfaces(wall) {
        const body = wall.item?.(0) || wall.objects?.[0];
        if (!body) return [];
        const wallWidth = body.width * Math.abs(wall.scaleX || 1) / 2;
        const wallDepth = body.height * Math.abs(wall.scaleY || 1) / 2;
        const matrix = wall.group ? wall.calcTransformMatrix() : null;
        const center = matrix ? {x:matrix[4],y:matrix[5]} : wall.getCenterPoint?.() || { x: wall.left, y: wall.top };
        const angle = matrix ? Math.atan2(matrix[1],matrix[0]) : (wall.angle || 0) * Math.PI / 180;
        const ux = Math.cos(angle), uy = Math.sin(angle), nx = -uy, ny = ux;
        return [
            { id: wall.movableFrontId, tx: ux, ty: uy, nx: -nx, ny: -ny,
                halfLength: wallWidth, offset: wallDepth, rotation: 180, reverse: true },
            { id: wall.movableBackId, tx: ux, ty: uy, nx, ny,
                halfLength: wallWidth, offset: wallDepth, rotation: 0, reverse: false },
            { id: wall.movableLeftId, tx: nx, ty: ny, nx: -ux, ny: -uy,
                halfLength: wallDepth, offset: wallWidth, rotation: 90, reverse: false },
            { id: wall.movableRightId, tx: nx, ty: ny, nx: ux, ny: uy,
                halfLength: wallDepth, offset: wallWidth, rotation: 270, reverse: true }
        ].filter(surface => wallPlanJsonData[surface.id]).map(surface => ({ ...surface, center }));
    }

    // 毎回壁面図から絶対位置を求め、回転や往復移動による誤差の蓄積を防ぐ。
    window.followMovableWall = (target, refresh = true) => {
        if (currentViewMode !== 'floor' || !target || !canEdit()) return;
        const walls = target.type === 'activeSelection' ? target.getObjects().filter(o=>o.isMovableWall)
            : target.isMovableWall ? [target] : [];
        if (!walls.length) return;
        const faces = new Map();
        for (const wall of walls) for (const surface of artworkSurfaces(wall)) faces.set(surface.id,surface);
        let moved = false;
        for (const obj of canvas.getObjects()) {
            const s = faces.get(obj.fixedWallId);
            if (!s || !obj.isArtwork || !obj.fixedWallArtworkId || obj.group) continue;
            let data;
            try { data = faceContents(wallPlanJsonData[s.id]); } catch { continue; }
            const peer = data?.linked.get(obj.fixedWallArtworkId);
            if (!peer || !(data.width > 0)) continue;
            const fraction = (peer.left-data.frame.left)/data.width;
            if (!(fraction >= 0 && fraction <= 1)) continue;
            const along = (2*fraction-1)*s.halfLength*(s.reverse ? -1 : 1);
            const offset = s.offset + obj.item(0).height * Math.abs(obj.scaleY || 1)/2 + .75;
            const angle = (Math.atan2(-s.nx,s.ny)*180/Math.PI+360)%360;
            const rotated = obj.angle !== angle;
            obj.set('angle',angle);
            obj.setPositionByOrigin(new fabric.Point(s.center.x+s.tx*along+s.nx*offset,
                s.center.y+s.ty*along+s.ny*offset),'center','center');
            obj.setCoords();
            if (obj.crowdCircle) {
                if (rotated) updateCrowdSemicircle(obj);
                else positionCrowdSemicircle(obj);
            }
            moved = true;
        }
        if (moved && refresh) window.refreshLighting?.(false);
    };
    window.getMovableWallArtworkSnap = object => artworkSnaps.get(object) || null;
    window.getMovableWallSegment = (faceId, floorId) => {
        const face = wallPlanJsonData[faceId];
        if (!face?.movableWallId) return null;
        let objects;
        if (currentViewMode === 'floor' && selectedFloorId === floorId) objects = canvas.getObjects();
        else {
            try {
                const raw = floorPlanData[floorId]?.json;
                objects = (typeof raw === 'string' ? JSON.parse(raw) : raw)?.objects || [];
            } catch { return null; }
        }
        const wall = objects.find(object => object.isMovableWall && object.movableWallId === face.movableWallId);
        if (!wall) return null;
        const surface = artworkSurfaces(wall).find(surface => surface.id === faceId);
        if (!surface) return null;
        const endpoint = direction => ({
            x: surface.center.x + surface.nx * surface.offset + surface.tx * surface.halfLength * direction,
            z: surface.center.y + surface.ny * surface.offset + surface.ty * surface.halfLength * direction
        });
        // Match the left-to-right face orientation used by the perspective renderer.
        return { id: faceId, start: endpoint(surface.reverse ? 1 : -1),
            end: endpoint(surface.reverse ? -1 : 1), faceSide: 1 };
    };

    window.snapArtworkToMovableWall = object => {
        const previous = artworkSnaps.has(object) ? artworkSnaps.get(object)?.id : object?.fixedWallId;
        if (object) artworkSnaps.delete(object);
        if (!object?.isArtwork || isHangingArtwork(object) || object.isFixture || object.group || currentViewMode !== 'floor' || !canEdit()) return false;
        const point = object.getCenterPoint();
        const zoom = canvas.lowerCanvasEl.getBoundingClientRect().width / canvas.getWidth() || 1;
        const body = object.item(0);
        const halfWidth = body.width * Math.abs(object.scaleX || 1) / 2;
        const halfDepth = body.height * Math.abs(object.scaleY || 1) / 2;
        let best = null;
        canvas.getObjects().filter(wall => wall.isMovableWall).forEach(wall => {
            const center = wall.getCenterPoint();
            const dx = point.x - center.x, dy = point.y - center.y;
            artworkSurfaces(wall).forEach(surface => {
                if (halfWidth > surface.halfLength || dx * surface.nx + dy * surface.ny < 0) return;
                const along = Math.max(-surface.halfLength + halfWidth,
                    Math.min(surface.halfLength - halfWidth, dx * surface.tx + dy * surface.ty));
                const distance = surface.offset + halfDepth + .75;
                const target = {
                    x: center.x + surface.tx * along + surface.nx * distance,
                    y: center.y + surface.ty * along + surface.ny * distance
                };
                const delta = Math.hypot(target.x - point.x, target.y - point.y);
                const threshold = surface.id === previous ? Math.min(36,18 / zoom) : Math.min(28,14 / zoom);
                if (delta <= threshold && (!best || delta < best.delta)) {
                    const fraction = (surface.halfLength + (surface.reverse ? -along : along)) / (2 * surface.halfLength);
                    best = { id: surface.id, fraction, target, delta,
                        angle: Math.atan2(-surface.nx, surface.ny) * 180 / Math.PI };
                }
            });
        });
        if (!best) return false;
        const nextAngle = ((best.angle % 360) + 360) % 360;
        const changedAngle = Math.abs((object.angle || 0) - nextAngle) > .01;
        object.set('angle', nextAngle);
        object.setPositionByOrigin(new fabric.Point(best.target.x, best.target.y), 'center', 'center');
        object.setCoords();
        artworkSnaps.set(object, best);
        if (changedAngle && object.crowdCircle) updateCrowdSemicircle(object);
        return true;
    };

    function bodyCorners(object) {
        const body = object.item?.(0);
        if (!body) return null;
        const matrix = body.calcTransformMatrix();
        return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) =>
            fabric.util.transformPoint(new fabric.Point(x * body.width / 2, y * body.height / 2), matrix));
    }
    function overlaps(first, second) {
        for (const polygon of [first, second]) {
            for (let index = 0; index < polygon.length; index++) {
                const a = polygon[index], b = polygon[(index + 1) % polygon.length];
                const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
                const nx = -(b.y - a.y) / length, ny = (b.x - a.x) / length;
                const p = first.map(point => point.x * nx + point.y * ny);
                const q = second.map(point => point.x * nx + point.y * ny);
                if (Math.min(Math.max(...p), Math.max(...q)) - Math.max(Math.min(...p), Math.min(...q)) <= .5) return false;
            }
        }
        return true;
    }
    window.getMovableWallCollisionScore = object => {
        if (currentViewMode !== 'floor' || isHangingArtwork(object) || (!object?.isArtwork && !object?.isMovableWall)) return 0;
        const corners = bodyCorners(object);
        if (!corners) return 0;
        return canvas.getObjects().filter(wall => wall !== object && wall.isMovableWall)
            .filter(wall => { const other = bodyCorners(wall); return other && overlaps(corners, other); }).length;
    };

    const onSelection = event => {
        const group = canvas.getActiveObject();
        if (group?.type === 'activeSelection') {
            const locked = group.getObjects().some(object => object.movableWallSlotId || object.placementLocked);
            group.set({ lockMovementX: locked, lockMovementY: locked, lockRotation: locked, lockScalingX: locked, lockScalingY: locked });
        }
        const wall = event.selected?.[0];
        refreshPanel(wall);
        if (wall?.isMovableWall) window.activateToolPanel?.('movable-walls');
    };
    canvas.on('selection:created', onSelection);
    canvas.on('selection:updated', onSelection);
    canvas.on('selection:cleared', () => { refreshPanel(null); window.refreshMovableWallSlots?.(); });
    ['object:added', 'object:removed'].forEach(event =>
        canvas.on(event, ({ target }) => { if (target?.isMovableWall) window.refreshMovableWallSlots?.(); }));
    canvas.on('object:modified', event => { if (event.target?.isMovableWall) refreshPanel(event.target); });
    document.addEventListener('DOMContentLoaded', () => {
        const updateColor = () => {
            if (!selected || !canEdit() || isTransitioning || isUndoRedoOperation || !canvas.getObjects().includes(selected)) return;
            if (document.getElementById('movableWallCustomColor').checked) selected.movableWallColor = document.getElementById('movableWallColor').value;
            else delete selected.movableWallColor;
            refreshPanel();saveState();
        };
        document.getElementById('movableWallCustomColor')?.addEventListener('change', updateColor);
        document.getElementById('movableWallColor')?.addEventListener('change', updateColor);
        document.getElementById('btnRenumberMovableWall')?.addEventListener('click', renumberSelectedWall);
        window.refreshMovableWallVenueDefaults();
        // A display-only overlay keeps wall bounds, snapping and saved geometry intact.
        faceLabelOverlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        faceLabelOverlay.id = 'movableWallFaceOverlay';
        faceLabelOverlay.setAttribute('aria-hidden', 'true');
        faceLabelOverlay.setAttribute('hidden', '');
        faceLabelOverlay.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:3';
        canvas.wrapperEl.appendChild(faceLabelOverlay);
        const visibility = document.getElementById('movableWallFaceVisibility');
        if (visibility) {
            visibility.checked = faceLabelsVisible;
            visibility.addEventListener('change', () => {
                faceLabelsVisible = visibility.checked;
                try { editorStorage.setItem(faceLabelStorageKey, String(faceLabelsVisible)); } catch {}
                scheduleFaceLabels();
            });
        }
        window.addEventListener('resize', scheduleFaceLabels);
        scheduleFaceLabels();
        document.getElementById('btnAddMovableWall')?.addEventListener('click', () => addWall());
        document.getElementById('btnUpdateMovableWall')?.addEventListener('click', updateWall);
        document.getElementById('btnDeleteMovableWall')?.addEventListener('click', () => deleteSelectedWall());
        document.getElementById('movableWallFrontUnused')?.addEventListener('change', event => setFaceUnused('front', event.target.checked));
        document.getElementById('movableWallBackUnused')?.addEventListener('change', event => setFaceUnused('back', event.target.checked));
        document.getElementById('btnMovableWallFront')?.addEventListener('click', () => { if (selected?.movableFrontId) handleWallSelectChange(selected.movableFrontId); });
        document.getElementById('btnMovableWallBack')?.addEventListener('click', () => { if (selected?.movableBackId) handleWallSelectChange(selected.movableBackId); });
        document.getElementById('btnMovableWallLeft')?.addEventListener('click', () => openSideFace('left'));
        document.getElementById('btnMovableWallRight')?.addEventListener('click', () => openSideFace('right'));
    });
})();
