// 展示物の色・操作設定と、彫刻の台座形状・寸法の共通処理をまとめています。
// Artwork appearance and shared object editing rules.

function normalizeSculptureBaseShape(value) {
    return ['circle', 'ellipse'].includes(value) ? value : 'rectangle';
}

function sculptureBaseShapeLabel(value) {
    return { rectangle: '四角形', circle: '円形', ellipse: '楕円形' }[normalizeSculptureBaseShape(value)];
}

function normalizeSculpturePedestal(value) {
    const keys = ['baseHeightCm', 'columnHeightCm', 'workWidthCm', 'workDepthCm', 'workHeightCm'];
    if (!value || !keys.every(key => Number.isFinite(Number(value[key])) &&
        (key === 'columnHeightCm' ? Number(value[key]) >= 0 : Number(value[key]) > 0))) return null;
    return Object.fromEntries(keys.map(key => [key, Number(value[key])]));
}

function sculpturePedestalTotalHeight(value) {
    return value.baseHeightCm + value.columnHeightCm + value.workHeightCm;
}

function sculpturePedestalDescription(value) {
    const data = normalizeSculpturePedestal(value);
    return data ? `下部台座高 ${cmToMm(data.baseHeightCm)}${data.columnHeightCm > 0 ? ` / 台座立方体高 ${cmToMm(data.columnHeightCm)}` : ''} / 作品 ${cmToMm(data.workWidthCm)}×${cmToMm(data.workDepthCm)}×${cmToMm(data.workHeightCm)} mm` : '';
}

function configureSculptureBase(artwork) {
    if (artwork?.displayType !== 'sculpture') return;
    const body = artwork.item?.(0);
    if (!body) return;
    const rounded = currentViewMode === 'floor' && normalizeSculptureBaseShape(artwork.sculptureBaseShape) !== 'rectangle';
    body.set({ rx: rounded ? body.width / 2 : 0, ry: rounded ? body.height / 2 : 0 });
}

function getArtworkAppearance(artwork) {
    if (artwork.isFixture) return { fill: '#d4d9de', stroke: '#66727d', text: '#26323b', dash: [4, 3] };
    if (isHangingArtwork(artwork)) return { fill: '#bbd5c7', stroke: '#5f8875', text: '#172127', dash: null };
    if (artwork.displayType === 'sculpture') return { fill: '#e8c79f', stroke: '#946e4d', text: '#172127', dash: null };
    return ['floor', 'sculpture'].includes(artwork.displayType)
        ? { fill: '#f3d58b', stroke: '#94702f', text: '#172127', dash: null }
        : { fill: '#a9dce9', stroke: '#427c91', text: '#172127', dash: null };
}

// 小さな作品でも実寸を変えず、選択する範囲だけを広げる。
function updateArtworkHitArea(artwork) {
    const body = artwork.item?.(0);
    if (body) artwork.padding = Math.max(0, (8 - Math.min(body.width, body.height)) / 2);
}

function configureArtworkTransform(artwork) {
    if (!artwork?.isArtwork) return;
    updateArtworkHitArea(artwork);
    configureArtworkVisibility(artwork);
    const appearance = getArtworkAppearance(artwork);
    artwork.item?.(0)?.set({ fill: appearance.fill, stroke: appearance.stroke,
        strokeWidth: 1.5, strokeDashArray: appearance.dash });
    artwork.item?.(1)?.set({ fill: appearance.text });
    configureArtworkOutline(artwork);
    configureSculptureBase(artwork);
    window.refreshArtworkNumberLabel?.(artwork);
    artwork.set({
        dirty: true,
        lockScalingX: true,
        lockScalingY: true,
        lockScalingFlip: true,
        lockSkewingX: true,
        lockSkewingY: true
    });
    artwork.setControlsVisibility?.({
        tl: false,
        tr: false,
        bl: false,
        br: false,
        ml: false,
        mt: false,
        mr: false,
        mb: false,
        mtr: true
    });
    artwork.setCoords();
}

function resizeNumberPin(pin) {
    const text = pin.item?.(1);
    const ring = pin.item?.(0);
    if (!text || !ring) return;
    text.set('fontSize', 12);
    text.initDimensions();
    ring.set({ radius: Math.max(10, text.width / 2 + 4), strokeWidth: 1 });
    pin.addWithUpdate();
    pin.setCoords();
}

function applyFixtureEditability() {
    canvas.getObjects().forEach(obj => {
        if (!obj.isFixture) return;
        obj.set({
            selectable: isAdminMode,
            evented: isAdminMode,
            hasControls: isAdminMode,
            lockMovementX: !isAdminMode,
            lockMovementY: !isAdminMode
        });
        if (obj.isArtwork) configureArtworkTransform(obj);
    });
    if (!isAdminMode && canvas.getActiveObjects().some(obj => obj.isFixture)) {
        canvas.discardActiveObject();
    }
    canvas.requestRenderAll();
}

function applyWallOutlineLock() {
    canvas.getObjects().forEach(obj => {
        const isLegacyWallOutline = obj.type === 'rect' &&
            obj.fill === '#f8fafc' && obj.stroke === '#334155';
        if (!obj.isWallOutline && !isLegacyWallOutline) return;
        obj.set({
            isWallOutline: true,
            // Retain stroke geometry so existing placement coordinates stay put.
            stroke: 'transparent',
            selectable: false,
            evented: false,
            hasControls: false,
            lockMovementX: true,
            lockMovementY: true,
            lockScalingX: true,
            lockScalingY: true,
            lockRotation: true
        });
        obj.setCoords();
    });
    if (canvas.getActiveObjects().some(obj => obj.isWallOutline)) {
        canvas.discardActiveObject();
    }
}
