// 展覧会ごとのパース壁色、作品画像の取り込み・保存・平面図と壁面図への同期を管理します。
let perspectiveAppearance = { wallColor: '#eeeae4', floorWallColors: {} };
const validWallColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
window.getFloorWallColor = (floorId = selectedFloorId) => perspectiveAppearance.floorWallColors?.[floorId] || perspectiveAppearance.wallColor;
window.getMovableWallColor = wall => validWallColor(wall?.movableWallColor) ? wall.movableWallColor
    : window.getFloorWallColor(wall?.movableFloorId || selectedFloorId);
const wallColorVector = color => color.match(/[a-f0-9]{2}/ig).map(value => parseInt(value, 16) / 255 * .66);
let wallColorCanvasFloor = null;
window.refreshFloorWallColorControls = () => {
    const select = document.getElementById('wallColorFloor');
    const input = document.getElementById('floorWallColor');
    if (!select || !input) return;
    fillVenueFloorSelect(select);
    if (wallColorCanvasFloor !== selectedFloorId || !isVenueFloor(select.value)) select.value = selectedFloorId;
    wallColorCanvasFloor = selectedFloorId;
    input.value = window.getFloorWallColor(select.value);
    input.disabled = window.CURATOR_ROLE === 'viewer';
};
let pendingArtworkImage = '';
let pendingArtworkImageRotation = 0;
const normalizeArtworkImageRotation = value => Number.isFinite(Number(value)) ? ((Math.round(Number(value) / 90) * 90) % 360 + 360) % 360 : 0;
const isArtworkImageType = artwork => ['wall', 'hanging-panel'].includes(typeof artwork === 'string' ? artwork : artwork?.displayType || 'wall');
const validArtworkImage = value => typeof value === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : '';
const artworkImageSource = artwork => validArtworkImage(artwork?.artworkImage || savedArtworkCatalog.find(item => item.id === artwork?.artworkCatalogId)?.artworkImage);
const artworkImageRotation = artwork => normalizeArtworkImageRotation(artwork?.artworkImageRotation ?? savedArtworkCatalog.find(item => item.id === artwork?.artworkCatalogId)?.artworkImageRotation);
// 画像本体は展示品一覧に一度だけ保存し、各図面では展示品IDで参照します。
window.compactPerspectiveArtworkImages = state => {
    const sources = new Map((state.savedArtworkCatalog || []).map(item => [item.id, item.artworkImage]));
    const compact = layout => {
        for (const record of [...Object.values(layout.floorPlanData || {}), ...Object.values(layout.wallPlanJsonData || {})]) {
            if (!record.json) continue;
            let plan;
            try { plan = typeof record.json === 'string' ? JSON.parse(record.json) : record.json; } catch { continue; }
            let changed = false;
            for (const object of plan.objects || []) {
                if (object.artworkImage && object.artworkImage === sources.get(object.artworkCatalogId)) {
                    delete object.artworkImage; changed = true;
                }
            }
            if (changed) record.json = typeof record.json === 'string' ? JSON.stringify(plan) : plan;
        }
        if (layout.floorPlanData?.[layout.selectedFloorId]) layout.floorPlanJsonData = layout.floorPlanData[layout.selectedFloorId].json;
    };
    compact(state);
    for (const variant of state.layoutVariants || []) if (variant.layout) compact(variant.layout);
};
window.getPendingArtworkImage = () => isArtworkImageType(document.getElementById('displayType')?.value) ? pendingArtworkImage : '';
window.getPendingArtworkImageRotation = () => pendingArtworkImage ? pendingArtworkImageRotation : 0;
window.setPendingArtworkImage = (image, rotation = 0) => {
    pendingArtworkImage = validArtworkImage(image);
    pendingArtworkImageRotation = pendingArtworkImage ? normalizeArtworkImageRotation(rotation) : 0;
    refreshArtworkImageControls();
};
window.restorePerspectiveAppearance = settings => {
    perspectiveAppearance = {
        wallColor: validWallColor(settings?.wallColor) ? settings.wallColor : '#eeeae4',
        floorWallColors: Object.fromEntries(Object.entries(settings?.floorWallColors || {})
            .filter(([id, color]) => Object.hasOwn(ALL_FLOOR_PLANS, id) && validWallColor(color)))
    };
    window.refreshFloorWallColorControls();
    refreshArtworkImageControls();
};
window.perspectiveWallMaterial = (floorId = selectedFloorId) => wallColorVector(window.getFloorWallColor(floorId));
window.perspectiveMovableWallMaterial = wall => wallColorVector(window.getMovableWallColor(wall));

function refreshArtworkImageControls() {
    const active = canvas.getActiveObject();
    for (const [prefix, enabled, image] of [
        ['artwork', isArtworkImageType(document.getElementById('displayType')?.value), pendingArtworkImage],
        ['editArtwork', Boolean(active?.isArtwork && !active.isFixture && isArtworkImageType(active)), artworkImageSource(active)]
    ]) {
        const fields = document.getElementById(prefix + 'ImageFields');
        if (fields) fields.hidden = !enabled;
        const preview = document.getElementById(prefix + 'ImagePreview');
        if (preview) {
            const source = validArtworkImage(image);
            preview.hidden = !source;
            if (source && preview.getAttribute('src') !== source) preview.src = source;
            if (!source) preview.removeAttribute('src');
            preview.style.transform = `rotate(${prefix === 'artwork' ? pendingArtworkImageRotation : artworkImageRotation(active)}deg)`;
            preview.parentElement.hidden = !source;
        }
        const remove = document.getElementById(prefix + 'ImageRemove');
        if (remove) remove.disabled = !image || window.CURATOR_ROLE === 'viewer';
        const rotate = document.getElementById(prefix + 'ImageRotate');
        if (rotate) rotate.disabled = !image || window.CURATOR_ROLE === 'viewer';
    }
}

async function readArtworkImage(file) {
    if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('JPEG・PNG・WebPの画像を選んでください。');
    if (file.size > 15 * 1024 * 1024) throw new Error('15 MB以下の画像を選んでください。');
    const url = URL.createObjectURL(file);
    try {
        const image = await new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('画像を読み込めませんでした。'));
            img.src = url;
        });
        const ratio = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
        const surface = document.createElement('canvas');
        surface.width = Math.max(1, Math.round(image.naturalWidth * ratio));
        surface.height = Math.max(1, Math.round(image.naturalHeight * ratio));
        const ctx = surface.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, surface.width, surface.height);
        ctx.drawImage(image, 0, 0, surface.width, surface.height);
        let result;
        for (const quality of [.86, .72, .58, .42]) {
            result = surface.toDataURL('image/jpeg', quality);
            if (result.length <= 200000) break;
        }
        if (result.length > 200000) throw new Error('保存用に画像を軽量化できませんでした。小さな画像を選んでください。');
        return result;
    } finally { URL.revokeObjectURL(url); }
}

function setSelectedArtworkImage(target, source, rotation = 0) {
    if (!target?.isArtwork || !isArtworkImageType(target) || target.isFixture || window.CURATOR_ROLE === 'viewer' ||
        !canvas.getObjects().includes(target) || isTransitioning || isUndoRedoOperation) return;
    window.flushPendingItemEditHistory?.();
    captureCurrentCanvasState();
    const id = target.artworkCatalogId;
    const matches = object => object.isArtwork && (object === target || (id && object.artworkCatalogId === id));
    const assign = object => {
        object.artworkImage = source;
        object.artworkImageRotation = source ? normalizeArtworkImageRotation(rotation) : 0;
    };
    assign(target);
    canvas.getObjects().filter(matches).forEach(assign);
    const entry = savedArtworkCatalog.find(item => item.id === id);
    if (entry) assign(entry);
    const records = [...Object.values(floorPlanData), ...Object.values(wallPlanJsonData)];
    for (const variant of layoutVariants) if (variant.layout) records.push(...Object.values(variant.layout.floorPlanData || {}), ...Object.values(variant.layout.wallPlanJsonData || {}));
    for (const record of records) {
        if (!record.json || !id) continue;
        let plan;
        try { plan = typeof record.json === 'string' ? JSON.parse(record.json) : record.json; } catch { continue; }
        let changed = false;
        for (const object of plan.objects || []) if (matches(object)) { assign(object); changed = true; }
        if (changed) record.json = typeof record.json === 'string' ? JSON.stringify(plan) : plan;
    }
    refreshArtworkImageControls();
    saveState();
}

document.addEventListener('DOMContentLoaded', () => {
    window.restorePerspectiveAppearance(perspectiveAppearance);
    document.getElementById('wallColorFloor')?.addEventListener('change', () => window.refreshFloorWallColorControls());
    document.getElementById('floorWallColor')?.addEventListener('change', event => {
        if (window.CURATOR_ROLE === 'viewer' || isTransitioning || isUndoRedoOperation) return;
        const floorId = document.getElementById('wallColorFloor').value;
        if (!isVenueFloor(floorId) || !validWallColor(event.target.value)) return;
        perspectiveAppearance.floorWallColors = { ...perspectiveAppearance.floorWallColors, [floorId]: event.target.value };
        window.refreshMovableWallPanel?.();
        saveState();
    });
    document.getElementById('displayType')?.addEventListener('change', refreshArtworkImageControls);
    for (const prefix of ['artwork', 'editArtwork']) {
        const input = document.getElementById(prefix + 'Image');
        let reading = 0;
        input?.addEventListener('change', async () => {
            const target = canvas.getActiveObject(), file = input.files?.[0], token = ++reading;
            const catalog = savedArtworkCatalog;
            if (!file || window.CURATOR_ROLE === 'viewer' || isTransitioning || isUndoRedoOperation) return;
            input.disabled = true;
            try {
                const image = await readArtworkImage(file);
                if (token !== reading || catalog !== savedArtworkCatalog) return;
                if (prefix === 'artwork') window.setPendingArtworkImage(image);
                else if (canvas.getActiveObject() === target) setSelectedArtworkImage(target, image);
            } catch (error) { alert(error.message); }
            finally { input.value = ''; input.disabled = window.CURATOR_ROLE === 'viewer'; }
        });
        document.getElementById(prefix + 'ImageRemove')?.addEventListener('click', () => {
            reading++;
            if (prefix === 'artwork') window.setPendingArtworkImage('');
            else setSelectedArtworkImage(canvas.getActiveObject(), '');
        });
        document.getElementById(prefix + 'ImageRotate')?.addEventListener('click', () => {
            if (window.CURATOR_ROLE === 'viewer' || isTransitioning || isUndoRedoOperation) return;
            if (prefix === 'artwork' && pendingArtworkImage) window.setPendingArtworkImage(pendingArtworkImage, pendingArtworkImageRotation + 90);
            else if (prefix === 'editArtwork') {
                const target = canvas.getActiveObject(), source = artworkImageSource(target);
                if (source) setSelectedArtworkImage(target, source, artworkImageRotation(target) + 90);
            }
        });
    }
    ['selection:created', 'selection:updated', 'selection:cleared'].forEach(event => canvas.on(event, refreshArtworkImageControls));
});
