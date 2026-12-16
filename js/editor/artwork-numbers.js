// 作品番号を割り当て、平面図・壁面図・保存済み展示品で番号を揃えて表示します。
// Numbers belong to catalogued works, so plan and elevation share a label.
(() => {
    const valid = value => Number.isSafeInteger(value) && value > 0;
    const visitPlans = visitor => {
        Object.values(floorPlanData).forEach(floor => { floor.json = updateArtworkPlan(floor.json, visitor); });
        Object.values(wallPlanJsonData).forEach(wall => { wall.json = updateArtworkPlan(wall.json, visitor); });
    };
    window.nextArtworkNumber = () => {
        let max = 0;
        const include = number => { if (valid(number)) max = Math.max(max, number); };
        savedArtworkCatalog.forEach(item => include(item.artworkNumber));
        visitPlans(object => { include(object.artworkNumber); return false; });
        canvas.getObjects().filter(object => object.isArtwork && !object.isFixture).forEach(object => include(object.artworkNumber));
        return max + 1;
    };
    window.ensureArtworkCatalogNumbers = () => {
        const used = new Set();
        savedArtworkCatalog.forEach(item => {
            if (!valid(item.artworkNumber) || used.has(item.artworkNumber)) item.artworkNumber = window.nextArtworkNumber();
            used.add(item.artworkNumber);
        });
    };
    window.getArtworkNumber = object => {
        if (!object?.isArtwork || object.isFixture) return null;
        window.ensureArtworkCatalogNumbers();
        const entry = findArtworkCatalogReference(object);
        object.artworkNumber = entry?.artworkNumber || (valid(object.artworkNumber) ? object.artworkNumber : window.nextArtworkNumber());
        return object.artworkNumber;
    };
    window.normalizeArtworkNumbers = () => {
        window.ensureArtworkCatalogNumbers();
        let next = window.nextArtworkNumber();
        const orphanNumbers = new Map();
        visitPlans(object => {
            if (object.isFixture) return false;
            const previous = object.artworkNumber;
            const previousId = object.artworkCatalogId;
            if (!valid(object.artworkNumber) && !findArtworkCatalogReference(object)) {
                object.artworkNumber = orphanNumbers.get(object.artworkCatalogId) || next++;
                if (object.artworkCatalogId) orphanNumbers.set(object.artworkCatalogId, object.artworkNumber);
            }
            window.getArtworkNumber(object);
            return previous !== object.artworkNumber || previousId !== object.artworkCatalogId;
        });
    };
    // 平面図の絵画は描画だけ旧来の最低8pxに広げ、壁への吸着や実寸計算には元の厚みを使う。
    function paintFloorPanel(ctx) {
        const height = Math.max(8, this.height);
        ctx.beginPath();
        ctx.rect(-this.width / 2, -height / 2, this.width, height);
        this._renderPaintInOrder(ctx);
    }

    window.refreshArtworkNumberLabel = object => {
        if (!object?.isArtwork || object.isFixture) return;
        const label = object.item?.(1);
        const body = object.item?.(0);
        if (!label || !body) return;
        const panel = currentViewMode === 'floor' && body.type === 'rect' &&
            (object.displayType === 'wall' || object.displayType === 'hanging-panel');
        if (panel) body._render = paintFloorPanel;
        else if (body._render === paintFloorPanel) delete body._render;
        body.dirty = true;
        label.set({
            text: `No.${window.getArtworkNumber(object)}`,
            fontSize: 9, fontWeight: 'normal', fontFamily: 'sans-serif',
            scaleX: 1, scaleY: 1, originX: 'center', originY: 'center',
            fill: getArtworkAppearance(object).text, backgroundColor: ''
        });
        label.initDimensions();
        const area = currentViewMode === 'wall'
            ? artworkOutlineLabelArea(object.artworkOutline, triangulateArtworkOutline(object.artworkOutline), body.width, body.height) : null;
        const width = area?.size ?? body.width;
        const height = area?.size ?? (panel ? Math.max(8, body.height) : body.height);
        const innerWidth = width - Math.min(2, width * .2);
        const innerHeight = height - Math.min(2, height * .2);
        const fit = Math.min(1, innerWidth / Math.max(1, label.width), innerHeight / Math.max(1, label.height));
        const center = body.getCenterPoint();
        label.set({ left: center.x + (area?.x || 0), top: center.y + (area?.y || 0), scaleX: fit, scaleY: fit });
        // Keep the artwork footprint independent of the label size.
        object.set({ width: body.width, height: body.height, dirty: true });
        object.setCoords();
    };
})();
