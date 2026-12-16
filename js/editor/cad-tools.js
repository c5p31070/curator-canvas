// 図面上の複製・微調整・整列・固定・壁端からの距離指定と吸着ガイドを管理する。
(() => {
    const panel = document.getElementById('cadTools');
    const note = text => { document.getElementById('cadMessage').textContent = text; };
    const eligible = o => o && !o.isFixture && !o.excludeFromExport &&
        (o.isArtwork || o.isPin || o.isFreePin || o.isGuard || o.isShapeObject || o.isFreeDrawing);
    const selection = () => canvas.getActiveObjects().slice();
    const canEdit = () => window.CURATOR_ROLE !== 'viewer' && !isTransitioning && !isUndoRedoOperation &&
        !window.isCombinedPdfBusy && !window.isLayoutVariantBusy?.() && window.isDiagramReady?.() &&
        !canvas.isDrawingMode && !isMeasuringMode && !isDimensionDrawingMode &&
        !window.isLightingPlacementActive?.() && !window.isLightingRenderBusy?.() &&
        !window.isVenueWallRendering?.() && !canvas._currentTransform;
    const frame = () => currentViewMode === 'wall' && canvas.getObjects().find(o => o.isWallOutline);
    const origin = wall => wall ? { x: wall.left, y: wall.top } : { x: 0, y: 0 };
    const wallMetrics = o => {
        const wall = frame();
        return wall && o?.isArtwork && !o.isFixture ? window.wallDistanceGeometry(o, wall) : null;
    };
    let clipboard = null, pasting = false, guide = null;
    const compatible = () => clipboard && clipboard.mode === currentViewMode &&
        clipboard.exhibition === selectedExhibitionId && clipboard.venue === activeVenueId;
    const edges = [...panel.querySelectorAll('[data-edge]')];

    function distances(force = false) {
        const o = canvas.getActiveObject();
        const metrics = wallMetrics(o);
        document.getElementById('cadDistances').hidden = !metrics;
        if (!metrics) return;
        for (const field of edges) {
            field.disabled = Boolean(o.placementLocked);
            if (!force && document.activeElement === field) continue;
            const side = metrics.guides.find(g => g.name === field.dataset.edge);
            field.value = Number(cmToMm(side.cm).toFixed(1));
        }
    }
    window.refreshCadDistances = () => distances();
    function refresh() {
        const items = selection();
        const valid = items.length && items.every(eligible);
        const locked = items.some(o => o.placementLocked);
        const active = canvas.getActiveObject();
        if (active?.type === 'activeSelection' && items.some(eligible)) {
            const fixed = locked || items.some(o => o.movableWallSlotId);
            active.set({ lockMovementX: fixed, lockMovementY: fixed, lockRotation: fixed,
                lockScalingX: fixed || items.some(o => o.isArtwork),
                lockScalingY: fixed || items.some(o => o.isArtwork) });
        }
        panel.hidden = window.CURATOR_ROLE === 'viewer';
        document.getElementById('cadAlign').hidden = !valid || items.length < 2;
        for (const button of panel.querySelectorAll('button')) {
            const action = button.dataset.cad;
            if (action === 'lock') button.textContent = locked ? '固定を解除' : '位置を固定';
            button.disabled = action === 'paste' ? !compatible() || pasting :
                !valid || (locked && !['lock','copy','duplicate'].includes(action)) ||
                (action.startsWith('space') && items.length < 3);
        }
        const fields = document.getElementById('itemEditorFields');
        fields.inert = locked;
        if (locked) fields.hidden = true;
        const status = document.getElementById('itemEditorStatus');
        if (items.length > 1 && valid) status.textContent = items.length + '件選択中';
        distances();
    }

    window.applyPlacementLock = (o, locked) => {
        if (!eligible(o)) return;
        o.set({ placementLocked: locked, lockMovementX: locked, lockMovementY: locked,
            lockRotation: locked, hasControls: !locked });
        o.setCoords();
    };

    function select(items) {
        canvas.discardActiveObject();
        if (items.length) canvas.setActiveObject(items.length === 1 ? items[0] : new fabric.ActiveSelection(items, { canvas }));
        canvas.requestRenderAll();
    }

    function bounds(o) {
        const body = o.isArtwork && o.item(0);
        if (!body) return o.getBoundingRect(true, true);
        const [a,b,c,d,x,y] = body.calcTransformMatrix();
        const width = Math.abs(a * body.width) + Math.abs(c * body.height);
        const height = Math.abs(b * body.width) + Math.abs(d * body.height);
        return { left: x - width / 2, top: y - height / 2, width, height };
    }

    function arrangement(items, action) {
        const horiz = ['left','cx','right','spaceX'].includes(action);
        const start = horiz ? 'left' : 'top', size = horiz ? 'width' : 'height';
        const sorted = items.map(o => ({ o, box: bounds(o) })).sort((a,b) => a.box[start] - b.box[start]);
        const min = sorted[0].box[start], max = Math.max(...sorted.map(({box}) => box[start] + box[size]));
        const spread = action.startsWith('space');
        const gap = (max - min - sorted.reduce((sum,{box}) => sum + box[size], 0)) / (items.length - 1);
        if (spread && gap < -1e-6) return null;
        let cursor = min;
        const factor = ['cx','cy'].includes(action) ? .5 : ['right','bottom'].includes(action) ? 1 : 0;
        return sorted.map(({o,box}) => {
            const delta = (spread ? cursor : min + (max - min - box[size]) * factor) - box[start];
            cursor += box[size] + gap;
            return { o, dx: horiz ? delta : 0, dy: horiz ? 0 : delta };
        });
    }

    function translate(o, dx, dy) {
        o.set({ left: o.left + dx, top: o.top + dy });
        o.setCoords();
    }
    function fits(o) {
        const wall = frame();
        if (!wall) return !getWallCollisionScore(o);
        const b = bounds(o);
        return b.left >= wall.left - .001 && b.top >= wall.top - .001 &&
            b.left + b.width <= wall.left + wall.width * wall.scaleX + .001 &&
            b.top + b.height <= wall.top + wall.height * wall.scaleY + .001;
    }
    function move(items, action, dx, dy) {
        if (items.some(o => o.placementLocked)) return;
        if (items.length > 1) canvas.discardActiveObject();
        const changes = action ? arrangement(items, action) : items.map(o => ({
            o, ...(currentViewMode === 'floor' ? window.wallArrowStep(o,dx,dy) : {dx,dy})
        }));
        if (!changes) {
            select(items);
            return note('等間隔に並べる余白が足りません。');
        }
        for (const step of changes) {
            step.before = { left: step.o.left, top: step.o.top };
            translate(step.o, step.dx, step.dy);
        }
        if (currentViewMode === 'floor') {
            for (const step of changes) {
                if (step.dx || step.dy) step.commit = window.planPreciseFloorMove(step.o, step.dx, step.dy);
            }
        }
        const unlinked = changes.some(step => step.commit === false);
        if (unlinked || changes.some(({o}) => !fits(o))) {
            for (const {o,before} of changes) {
                o.set(before);
                o.setCoords();
            }
            if (items.length > 1) select(items);
            return note(unlinked ? '壁に沿って移動してください。壁から離すにはドラッグします。' : '壁との重なりや壁面の範囲を確認してください。');
        }
        for (const {o,dx,dy,commit} of changes) {
            if (!o.isArtwork || (!dx && !dy)) continue;
            if (currentViewMode === 'floor') commit?.();
            else {
                if (dx) window.syncFixedWallArtworkPosition({target:o, action:'drag'});
                if (dy) window.updateArtworkHeightFromWall(o, true);
            }
            if (o.crowdCircle) positionCrowdSemicircle(o);
        }
        window.refreshLighting?.(false);
        saveState();
        if (items.length > 1) select(items);
        canvas.requestRenderAll();
        distances(true);
    }

    function copy(items) {
        if (items.length > 1) canvas.discardActiveObject();
        const data = items.map(o => {
            const raw = o.toObject(getCustomProperties());
            if (o.isArtwork) {
                raw.artworkImage = artworkImageSource(o);
                raw.artworkImageRotation = artworkImageRotation(o);
            }
            return raw;
        });
        clipboard = { mode: currentViewMode, venue: activeVenueId, exhibition: selectedExhibitionId,
            scale: getDimensionScale(), origin: origin(frame()), data: JSON.stringify(data), count: 0 };
        if (items.length > 1) select(items);
        refresh();
    }

    async function paste() {
        if (!compatible() || pasting) return;
        const clip = clipboard, floor = selectedFloorId, wall = frame();
        if (currentViewMode === 'wall' && !wall) return;
        pasting = true;
        try {
            const data = JSON.parse(clip.data);
            const copies = await new Promise(resolve => fabric.util.enlivenObjects(data, resolve));
            if (!copies.length || copies.length !== data.length) throw new Error('incomplete copy');
            if (!canEdit() || clipboard !== clip || !compatible() || floor !== selectedFloorId || wall !== frame()) return;
            const scale = getDimensionScale(), ratio = scale / clip.scale;
            const base = origin(wall);
            for (const o of copies) {
                if (!eligible(o)) throw new Error('invalid copy');
                o.set({ left: base.x + (o.left - clip.origin.x) * ratio,
                    top: base.y + (o.top - clip.origin.y) * ratio, fixedWallId: null,
                    fixedWallArtworkId: null, lightingTargetId: null, crowdLinkId: null });
                window.applyPlacementLock(o, false);
                if (o.isArtwork && ratio !== 1) applyArtworkDimensions(o, scale);
                else if (!o.isArtwork && !o.isPin && ratio !== 1) o.set({scaleX:o.scaleX*ratio,scaleY:o.scaleY*ratio});
                o.setCoords();
            }
            // 端や壁に重なるときは、別の方向にも空きを探す。
            const zoom = canvas.lowerCanvasEl.getBoundingClientRect().width / canvas.getWidth() || 1;
            const offset = Math.max(10 * scale, 16 / zoom);
            let placed = false;
            for (const [x,y] of [[1,1],[1,0],[-1,0],[0,1],[0,-1],[-1,-1]]) {
                const d = offset * (clip.count + 1);
                copies.forEach(o => translate(o, x*d, y*d));
                if (copies.every(fits)) { placed = true; break; }
                copies.forEach(o => translate(o, -x*d, -y*d));
            }
            if (!placed) return note('貼り付け先に十分な空きがありません。');
            canvas.discardActiveObject();
            const catalog = savedArtworkCatalog.slice();
            isUndoRedoOperation = true;
            try {
                for (const o of copies) {
                    if (o.isArtwork) {
                        o.artworkCatalogId = crypto.randomUUID();
                        o.artworkNumber = window.nextArtworkNumber();
                        savedArtworkCatalog.push({ id:o.artworkCatalogId, artworkNumber:o.artworkNumber });
                        window.updateArtworkHeightFromWall(o);
                        window.updateArtworkCatalogEntry(o);
                        configureArtworkTransform(o);
                        if (o.crowdCountValue && currentViewMode === 'floor') {
                            const color = getCrowdColor(o.crowdCountValue);
                            const radius = o.crowdRadius || (Math.hypot(o.pxWidth,o.pxHeight)/2 + 25)*1.1;
                            o.crowdCircle = createCrowdSemicircle(o,radius,color.fill,color.stroke);
                            canvas.insertAt(o.crowdCircle,0,false);
                        }
                    }
                    if (o.isFreeDrawing && !document.getElementById('freeDrawVisible').checked) setFreeDrawVisibility(true);
                    canvas.add(o);
                }
            } catch (error) {
                for (const o of copies) {
                    if (canvas.contains(o)) canvas.remove(o);
                    if (o.crowdCircle && canvas.contains(o.crowdCircle)) canvas.remove(o.crowdCircle);
                }
                savedArtworkCatalog = catalog;
                window.refreshArtworkCatalog();
                throw error;
            } finally { isUndoRedoOperation = false; }
            clip.count++;
            window.refreshLighting?.();
            saveState();
            select(copies);
        } finally { pasting = false; refresh(); }
    }

    function execute(action, dx = 0, dy = 0) {
        if (!canEdit() || pasting) return;
        if (currentViewMode === 'floor' && !(configuredScale > 0) && ['copy','paste','duplicate'].includes(action)) {
            return note('縮尺を設定してください。');
        }
        const items = selection();
        if (action !== 'paste' && (!items.length || !items.every(eligible))) return;
        note('');
        window.flushPendingItemEditHistory?.();
        window.endShapeFreeTransform?.();
        if (action === 'copy' || action === 'duplicate') copy(items);
        if (action === 'paste' || action === 'duplicate') {
            paste().catch(error => { console.error(error); note('貼り付けに失敗しました。'); });
        } else if (action === 'lock') {
            const lock = !items.some(o => o.placementLocked);
            canvas.discardActiveObject();
            items.forEach(o => {
                window.applyPlacementLock(o, lock);
                window.syncLinkedPlacementLock(o);
            });
            saveState();
            select(items);
        } else if (action !== 'copy') move(items, action, dx, dy);
    }

    panel.addEventListener('click', event => {
        const button = event.target.closest('[data-cad]');
        if (button && !button.disabled) execute(button.dataset.cad);
    });
    edges.forEach(field => {
        field.addEventListener('keydown', e => {
            if (e.isComposing) return;
            if (e.key === 'Escape') distances(true);
            if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); field.blur(); }
        });
        field.addEventListener('change', () => {
            const m = wallMetrics(canvas.getActiveObject());
            const name = field.dataset.edge;
            const value = Number(field.value);
            if (m && field.value.trim() && Number.isFinite(value) && value >= 0) {
                const delta = mmToCm(value) - m.guides.find(g => g.name === name).cm;
                execute(null, delta*m.scaleX*({左:1,右:-1}[name] || 0), delta*m.scaleY*({上:1,下:-1}[name] || 0));
            }
            distances(true);
        });
    });
    window.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey ||
            event.target.closest?.('input,textarea,select,[contenteditable],dialog') || document.querySelector('dialog[open]') ||
            !canEdit() || pasting) return;
        const items = selection();
        if (event.ctrlKey || event.metaKey) {
            const action = { c:'copy', v:'paste', d:'duplicate' }[event.key.toLowerCase()];
            if (event.shiftKey || !action || (action === 'paste' ? !compatible() : !items.length || !items.every(eligible))) return;
            if (action === 'copy' && window.getSelection()?.toString()) return;
            event.preventDefault();
            if (!event.repeat) execute(action);
            return;
        }
        const vector = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
        if (!vector || !items.length || !items.every(eligible)) return;
        event.preventDefault();
        if (!frame() && !(configuredScale > 0)) return note('縮尺を設定してください。');
        const step = getDimensionScale() * mmToCm(event.shiftKey ? 10 : 1);
        execute(null, vector[0]*step, vector[1]*step);
    });

    // ガイドは画面の描画後だけに重ねる。保存・印刷するオブジェクトには加えない。
    window.showCadSnap = (object, wall, grid) => {
        guide = wall || grid ? {object,wall,grid} : null;
    };
    canvas.on('after:render', ({ctx}) => {
        if (!guide || !ctx || window.isCombinedPdfBusy || guide.object !== canvas.getActiveObject()) return;
        const {object,wall,grid} = guide;
        const zoom = canvas.lowerCanvasEl.getBoundingClientRect().width / canvas.getWidth() || 1;
        const center = wall ? object.getCenterPoint() : grid;
        ctx.save();
        ctx.translate(center.x,center.y);
        ctx.strokeStyle = '#cb6127';
        ctx.lineWidth = 1.5 / zoom;
        ctx.beginPath();
        if (wall) {
            const angle = (object.angle || 0)*Math.PI/180;
            const normal = Number.isFinite(wall.towardX) ? Math.atan2(wall.towardY,wall.towardX)+Math.PI/2 : angle;
            ctx.rotate(normal);
            const xExtent = object.getScaledWidth()/2, yExtent = object.getScaledHeight()/2;
            const c = Math.abs(Math.cos(normal-angle)), s = Math.abs(Math.sin(normal-angle));
            const half = xExtent*c + yExtent*s + 24/zoom;
            const y = -(xExtent*s + yExtent*c);
            ctx.moveTo(-half,y); ctx.lineTo(half,y);
        } else {
            const s = 13/zoom;
            ctx.moveTo(-s,0); ctx.lineTo(s,0); ctx.moveTo(0,-s); ctx.lineTo(0,s);
        }
        ctx.stroke();
        ctx.restore();
    });
    canvas.on('mouse:up', () => { if (guide) { guide = null; canvas.requestRenderAll(); } });
    ['selection:created','selection:updated','selection:cleared'].forEach(event => canvas.on(event, () => {
        note('');
        guide = null;
        refresh();
        const items = selection();
        if (items.length > 1 && items.every(eligible) && window.CURATOR_ROLE !== 'viewer') window.activateToolPanel?.('edit');
    }));
    ['object:modified','object:moving','object:rotating'].forEach(event => canvas.on(event, () => distances()));
    document.addEventListener('DOMContentLoaded', refresh);
    document.querySelector('[data-tool="edit"]').addEventListener('click',refresh);
})();
