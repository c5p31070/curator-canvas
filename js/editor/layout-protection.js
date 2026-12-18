// 展示品履歴の削除と共通壁の変更から、各配置案の作品と画像を保護する。
(() => {
    const parse = raw => typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw || {objects:[]});
    const encode = (raw, plan) => typeof raw === 'string' ? JSON.stringify(plan) : plan;
    // 履歴削除時は不足分のみ補い、明示的な画像編集時は削除・回転も全配置案に反映する。
    window.syncPlacedArtworkImages = (item,replace = false) => {
        if (!item.id || (!replace && !item.artworkImage)) return true;
        const patches = [];
        const assign = object => {
            if (!object.isArtwork || object.isFixture || object.artworkCatalogId !== item.id) return false;
            if (replace || !object.artworkImage) object.artworkImage = item.artworkImage;
            if (replace || object.artworkImageRotation == null) object.artworkImageRotation = item.artworkImageRotation || 0;
            return true;
        };
        try {
            const layouts = [{floorPlanData,wallPlanJsonData,archivedWallPlans:window.archivedWallPlans},
                ...layoutVariants.map(v=>v.layout).filter(Boolean)];
            for (const layout of layouts) {
                const records = [layout.floorPlanData,layout.wallPlanJsonData,layout.archivedWallPlans];
                if (layout.floorPlanJsonData && !layout.floorPlanData?.[layout.selectedFloorId]?.json) {
                    records.push([{json:layout.floorPlanJsonData,legacy:layout}]);
                }
                for (const group of records) {
                    for (const record of Object.values(group || {})) {
                        if (!record.json) continue;
                        const plan = parse(record.json);
                        let changed = false;
                        function visit(objects) {
                            for (const obj of objects) {
                                if (assign(obj)) changed = true;
                                if (Array.isArray(obj.objects)) visit(obj.objects);
                            }
                        }
                        visit(plan.objects);
                        if (changed) patches.push([record,encode(record.json,plan)]);
                    }
                }
            }
            for (const [record,json] of patches) {
                if (record.legacy) record.legacy.floorPlanJsonData = json;
                else record.json = json;
            }
            for (const layout of layouts.slice(1)) {
                const floor = layout.floorPlanData?.[layout.selectedFloorId];
                if (floor?.json) layout.floorPlanJsonData = floor.json;
            }
            floorPlanJsonData = floorPlanData[selectedFloorId]?.json ?? floorPlanJsonData;
            canvas.getObjects().forEach(assign);
            return true;
        } catch (error) {
            console.warn('作品画像を保護できませんでした。',error);
            return false;
        }
    };
    window.preservePlacedArtworkImages = item => window.syncPlacedArtworkImages(item);

    // 壁の左端と床を基準に再配置する。背景画像上の座標と管理設備は別に扱う。
    window.rescaleWallContents = (objects, frame, next, scale, oldHeight) => {
        if (!frame || !(scale > 0 && oldHeight > 0)) return;
        const oldPixels = frame.height * (frame.scaleY || 1);
        const factor = scale * oldHeight / oldPixels;
        if (!(factor > 0 && Number.isFinite(factor)) || Math.abs(factor-1)<1e-7) return;
        const floor = frame.top + oldPixels;
        for (const object of objects) {
            if (object.isWallOutline || object.isFixture || object.isArtwork || object.isCrowdCircle ||
                object.excludeFromExport || object.isWallExhibitionPreview) continue;
            const fixedIcon = object.isPin || object.isFreePin || object.isGuard;
            const center = object.getCenterPoint();
            if (!fixedIcon) object.set({scaleX:object.scaleX*factor, scaleY:object.scaleY*factor});
            if (object.isDimension) object.dimensionLengthPx *= factor;
            object.setPositionByOrigin(new fabric.Point(next.left + (center.x-frame.left)*factor,
                next.top + next.height - (floor-center.y)*factor),'center','center');
            object.setCoords();
        }
    };

    const panel = document.getElementById('archivedWalls');
    const source = document.getElementById('archivedWallSource');
    const target = document.getElementById('archivedWallTarget');
    const restore = document.getElementById('restoreArchivedWall');
    const hasContent = wall => wall.wallExhibition || parse(wall.json).objects.some(o=>!o.isWallOutline && !o.isFixture);
    function compatible(old,wall) {
        if (!old || !wall || wall.movableWallId || old.floorId !== wall.floorId ||
            Number(old.widthCm)!==Number(wall.widthCm) || Number(old.heightCm)!==Number(wall.heightCm)) return false;
        try {
            if (hasContent(wall)) return false;
            // 平面図に連動する作品を別の場所に移してしまわないよう登録位置も照合。
            if (!parse(old.json).objects.some(o=>o.fixedWallArtworkId)) return true;
            return !!old.planPosition && JSON.stringify(old.planPosition)===JSON.stringify(wall.planPosition);
        } catch { return false; }
    }
    function targets() {
        const old = window.archivedWallPlans?.[source.value];
        target.replaceChildren();
        for (const [id,wall] of Object.entries(wallPlanJsonData)) {
            if (compatible(old,wall)) target.add(new Option(wall.title,id));
        }
        restore.disabled = !target.value || window.CURATOR_ROLE==='viewer';
        if (!target.value) target.add(new Option('一致する壁なし',''));
    }
    window.refreshArchivedWalls = () => {
        const selected = source.value;
        source.replaceChildren();
        for (const [id,wall] of Object.entries(window.archivedWallPlans || {})) {
            try { if (!hasContent(wall)) continue; } catch { continue; }
            source.add(new Option((FLOOR_PLANS[wall.floorId]?.title || '')+' / '+wall.title,id));
        }
        panel.hidden = !source.length;
        if (panel.hidden) return;
        if ([...source.options].some(option=>option.value===selected)) source.value=selected;
        targets();
    };
    source.addEventListener('change',targets);
    restore.addEventListener('click',async()=>{
        if (window.CURATOR_ROLE==='viewer' || isTransitioning || isUndoRedoOperation || exhibitionWriteBusy ||
            window.isCombinedPdfBusy || window.isLayoutVariantBusy() || !window.isDiagramReady()) return;
        const from=source.value, to=target.value;
        window.flushPendingItemEditHistory?.();
        window.flushPendingLightingEdit?.();
        const before=getSerializedCanvasData();
        const data=JSON.parse(before);
        const old=data.archivedWallPlans[from], next=data.wallPlanJsonData[to];
        if (!compatible(old,next)) return window.refreshArchivedWalls();
        if (!confirm('「'+old.title+'」の配置を「'+next.title+'」に復元しますか？')) return;
        const plan=parse(old.json);
        const links=new Set();
        for (const o of plan.objects) if (o.fixedWallId===from && o.fixedWallArtworkId) {
            links.add(o.fixedWallArtworkId);
            o.fixedWallId=to;
        }
        next.json=JSON.stringify(plan);
        if (old.wallExhibition) next.wallExhibition=old.wallExhibition;
        if (old.legacyHeightCm) next.legacyHeightCm=old.legacyHeightCm;
        const floor=data.floorPlanData[old.floorId];
        if (floor?.json && links.size) {
            const drawing=parse(floor.json);
            for (const o of drawing.objects) if (o.fixedWallId===from && links.has(o.fixedWallArtworkId)) o.fixedWallId=to;
            floor.json=encode(floor.json,drawing);
        }
        delete data.archivedWallPlans[from];
        isUndoRedoOperation=true;
        try {
            if (!await applyStateData(JSON.stringify(data))) {
                const ok=await applyStateData(before);
                alert(ok?'復元できなかったため、元の配置に戻しました。':'読み込みに失敗しました。保存せずに開き直してください。');
                return;
            }
        } finally { isUndoRedoOperation=false; }
        saveState();
    });
})();
