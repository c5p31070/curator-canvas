// 作品番号を割り当て、平面図・壁面図・保存済み展示品で番号を揃えて表示します。
// Numbers belong to catalogued works, so plan and elevation share a label.
(() => {
    const valid = value => Number.isSafeInteger(value) && value > 0;
    const visitPlans = visitor => {
        Object.values(floorPlanData).forEach(floor => { floor.json = updateArtworkPlan(floor.json, visitor); });
        Object.values(wallPlanJsonData).forEach(wall => { wall.json = updateArtworkPlan(wall.json, visitor); });
    };
    // 現在の案は編集中のデータを優先し、他案・保留壁の番号も予約する。
    function visitLayout(layout, visit, rewrite = false, unreadable = null) {
        function scan(raw) {
            if (!raw) return raw;
            let plan;
            function walk(objects) {
                for (const obj of objects) {
                    if (obj.isArtwork && !obj.isFixture) visit(obj);
                    if (Array.isArray(obj.objects)) walk(obj.objects);
                }
            }
            try {
                plan = typeof raw === 'string' ? JSON.parse(raw) : raw;
                if (!Array.isArray(plan?.objects)) throw new Error('図面データの形式を確認してください。');
                walk(plan.objects);
            } catch (error) {
                if (!unreadable) throw error;
                unreadable(raw);
                return raw;
            }
            return rewrite && typeof raw === 'string' ? JSON.stringify(plan) : raw;
        }
        for (const group of [layout.floorPlanData, layout.wallPlanJsonData, layout.archivedWallPlans]) {
            for (const record of Object.values(group || {})) {
                if (!record?.json) continue;
                const result = scan(record.json);
                if (rewrite) record.json = result;
            }
        }
        if (layout.floorPlanJsonData) {
            const floor = layout.floorPlanData?.[layout.selectedFloorId || 'lobby'];
            const result = floor?.json || scan(layout.floorPlanJsonData);
            if (rewrite) layout.floorPlanJsonData = result;
        }
    }
    window.checkArtworkLayout = layout => visitLayout(layout,()=>{});
    // 現在の配置案だけを調べ、表示中の図面は保存前のキャンバスを優先する。
    window.placedArtworkIds = () => {
        const ids = new Set();
        const collect = o => {
            if (o.isArtwork && !o.isFixture && o.artworkCatalogId) ids.add(o.artworkCatalogId);
        };
        const floors = {...floorPlanData}, walls = {...wallPlanJsonData};
        if (currentViewMode === 'floor') delete floors[selectedFloorId];
        else delete walls[selectedWallInfo.id];
        canvas.getObjects().forEach(collect);
        visitLayout({floorPlanData:floors,wallPlanJsonData:walls},collect,false,()=>{});
        return ids;
    };
    function numberAllocator() {
        const used = new Set();
        let max = 0;
        const damaged = new Set();
        const include = obj => {
            const number = Number(obj.artworkNumber);
            if (!valid(number)) return;
            used.add(number);
            max = Math.max(max,number);
        };
        // 一部が読めない場合も原文は保持し、確認できる最大番号より上で採番する。
        const inspect = (layout,name) => visitLayout(layout,include,false,raw=>{
            damaged.add(name);
            const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
            for (const match of text.matchAll(/"artworkNumber"\s*:\s*"?(\d+)/g)) include({artworkNumber:match[1]});
        });
        savedArtworkCatalog.forEach(include);
        inspect({floorPlanData,wallPlanJsonData,archivedWallPlans:window.archivedWallPlans},'現在の配置案');
        for (const variant of layoutVariants) {
            if (variant.id !== selectedLayoutVariantId && variant.layout) inspect(variant.layout,variant.name || variant.id);
        }
        canvas.getObjects().filter(o => o.isArtwork && !o.isFixture).forEach(include);
        const warning = window.document?.getElementById('artworkNumberWarning');
        if (warning) {
            warning.hidden = !damaged.size;
            warning.textContent = damaged.size ? [...damaged].join('、')+'の一部を読み込めません。欠番の再利用を停止しています。' : '';
        }
        let next = damaged.size ? max + 1 : 1;
        return function takeNumber() {
            while (used.has(next)) next++;
            if (!valid(next)) throw new Error('安全に割り当てられる作品番号がありません。');
            return next++;
        };
    }
    window.nextArtworkNumber = () => {
        const take = numberAllocator();
        return take();
    };

    // 整理は保存データのコピー上で完結させ、確認前は画面にも履歴にも書き込まない。
    window.prepareArtworkRenumbering = snapshot => {
        const data = JSON.parse(snapshot);
        const layouts = [data,...data.layoutVariants.map(v=>v.layout).filter(Boolean)];
        const owners = new Map();
        const numbers = new Map();
        const names = new Map();
        function reserve(number,id) {
            if (!valid(number) || (id && owners.has(number) && owners.get(number)!==id) ||
                (id && numbers.has(id) && numbers.get(id)!==number)) {
                throw new Error('作品番号の重複または未設定があるため、整理を中止しました。');
            }
            if (id) numbers.set(id,number);
            owners.set(number,id || owners.get(number));
        }
        for (const item of data.savedArtworkCatalog) reserve(item.artworkNumber,item.id);
        for (const layout of layouts) visitLayout(layout,o=>{
            reserve(o.artworkNumber,o.artworkCatalogId);
            if (o.artworkName && !names.has(o.artworkNumber)) names.set(o.artworkNumber,o.artworkName);
        });
        for (const item of data.savedArtworkCatalog) if (item.name) names.set(item.artworkNumber,item.name);
        const changes = new Map();
        [...owners.keys()].sort((a,b)=>a-b).forEach((n,i)=>{
            if (n!==i+1) changes.set(n,i+1);
        });
        for (const item of data.savedArtworkCatalog) {
            if (changes.has(item.artworkNumber)) item.artworkNumber=changes.get(item.artworkNumber);
        }
        for (const layout of layouts) visitLayout(layout,o=>{
            if (!changes.has(o.artworkNumber)) return;
            o.artworkNumber=changes.get(o.artworkNumber);
            const label=o.objects?.[1];
            if (label && /^No\.\d+$/.test(label.text)) label.text='No.'+o.artworkNumber;
        },true);
        return {changes,data,names};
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
        let allocate;
        const orphanNumbers = new Map();
        visitPlans(object => {
            if (object.isFixture) return false;
            const previous = object.artworkNumber;
            const previousId = object.artworkCatalogId;
            if (!valid(object.artworkNumber) && !findArtworkCatalogReference(object)) {
                allocate ||= numberAllocator();
                object.artworkNumber = orphanNumbers.get(object.artworkCatalogId) || allocate();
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
