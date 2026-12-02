// 平面図に線を引いて移動壁を作り、固定壁・移動壁の端と接続角度に合わせます。
(() => {
    const $ = id => document.getElementById(id);
    let picker = null, start = null, source = null, floorId = null, scale = null;
    let endpoints = [], fixedSegments = [], lastPointer = null, pointerDown = null, preview, marker, guide;
    const canDraw = () => window.CURATOR_ROLE !== 'viewer' && !isTransitioning && !isUndoRedoOperation &&
        !window.isCombinedPdfBusy && !window.isLayoutVariantBusy?.();
    const status = text => { $('movableWallDrawStatus').textContent = text; };
    const geometry = (a, b, pxPerCm, depthCm) => {
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (!(pxPerCm > 0) || ![a.x, a.y, b.x, b.y, depthCm, length].every(Number.isFinite)) return null;
        return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, widthCm: length / pxPerCm,
            depthCm, angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI + 360) % 360 };
    };
    window.movableWallLineGeometry = geometry;
    window.getMovableWallDrawingEnds = wall => {
        const body = wall.item?.(0);
        if (!body || !wall.isMovableWall) return null;
        const matrix = body.calcTransformMatrix();
        const point = sign => fabric.util.transformPoint(new fabric.Point(sign * body.width / 2, 0), matrix);
        return { start: point(-1), end: point(1) };
    };
    window.cancelMovableWallDrawing = () => {
        picker?.remove();picker = null;start = source = lastPointer = pointerDown = null;
        endpoints = [];fixedSegments = [];
        const button = $('btnDrawMovableWall');
        button?.setAttribute('aria-pressed', 'false');
        if (button) button.textContent = '線で追加';
        status('');
    };
    const isCurrent = () => picker && canDraw() && currentViewMode === 'floor' && floorId === selectedFloorId &&
        scale === configuredScale && window.isDiagramReady?.();
    function collectEndpoints() {
        const result = [];
        const add = (ends, name) => {
            const angle = Math.atan2(ends.end.y - ends.start.y, ends.end.x - ends.start.x) * 180 / Math.PI;
            for (const end of ['start', 'end']) result.push({ point: ends[end], name,
                angle: angle + (end === 'start' ? 180 : 0) });
        };
        fixedSegments = window.getFixedWallSegments?.(floorId, scale) || [];
        for (const wall of fixedSegments) {
            add({ start: { x: wall.start.x, y: wall.start.z }, end: { x: wall.end.x, y: wall.end.z } },
                wallPlanJsonData[wall.id]?.title || '固定壁');
        }
        for (const wall of canvas.getObjects()) {
            if (!wall.isMovableWall || wall.visible === false || wall.group) continue;
            const ends = window.getMovableWallDrawingEnds(wall);
            if (ends) add(ends, wall.movableWallName);
        }
        return result;
    }
    const zoom = () => picker.getBoundingClientRect().width / canvas.getWidth() || 1;
    function nearest(point) {
        let best = null, distance = 22 / zoom();
        for (const candidate of endpoints) {
            const delta = Math.hypot(point.x - candidate.point.x, point.y - candidate.point.y);
            if (delta < distance) { best = candidate;distance = delta; }
        }
        if (best) return best;
        // 固定壁は端だけでなく壁面の途中からも生やせる。端点の吸着を優先する。
        distance = 12 / zoom();
        for (const wall of fixedSegments) {
            const dx = wall.end.x - wall.start.x, dy = wall.end.z - wall.start.z;
            const lengthSquared = dx * dx + dy * dy;
            if (!(lengthSquared > 0)) continue;
            const t = Math.max(0, Math.min(1, ((point.x-wall.start.x)*dx + (point.y-wall.start.z)*dy) / lengthSquared));
            const target = {x:wall.start.x+t*dx,y:wall.start.z+t*dy};
            const delta = Math.hypot(point.x-target.x,point.y-target.y);
            if (delta < distance) {
                best = {point:target,name:wallPlanJsonData[wall.id]?.title || '固定壁',surface:true,
                    angle:Math.atan2(dy,dx)*180/Math.PI + (wall.faceSide === -1 ? -90 : 90)};
                distance = delta;
            }
        }
        return best;
    }
    function pointFromEvent(event) {
        const bounds = picker.getBoundingClientRect();
        return { x: (event.clientX - bounds.left) * canvas.getWidth() / bounds.width,
            y: (event.clientY - bounds.top) * canvas.getHeight() / bounds.height };
    }
    function resolvePoint(point, shift) {
        const snap = nearest(point);
        let end = snap?.point || window.snapPointToGrid?.(point) || point;
        if (!start) return { point: end, snap };
        const relative = $('movableWallJoinAngle').value.trim();
        let angle = null;
        if (source && relative !== '' && Number.isFinite(Number(relative))) angle = source.angle + Number(relative);
        else if (shift) angle = Math.round(Math.atan2(end.y - start.y, end.x - start.x) * 2 / Math.PI) * 90;
        if (angle !== null) {
            const radians = angle * Math.PI / 180;
            const ux = Math.cos(radians), uy = Math.sin(radians);
            const distance = Math.max(0, (end.x - start.x) * ux + (end.y - start.y) * uy);
            const constrained = { x: start.x + ux * distance, y: start.y + uy * distance };
            // 角度指定時は、その方向にある端だけに吸着。角度も接続点もずらさない。
            const aligned = snap && Math.hypot(constrained.x - snap.point.x, constrained.y - snap.point.y) < 1e-5;
            end = aligned ? snap.point : constrained;
            return { point: end, snap: aligned ? snap : null };
        }
        return { point: end, snap };
    }
    function paint(event) {
        if (!isCurrent()) return window.cancelMovableWallDrawing();
        lastPointer = event;
        const resolved = resolvePoint(pointFromEvent(event), event.shiftKey);
        const end = resolved.point;
        marker.setAttribute('cx', end.x);marker.setAttribute('cy', end.y);
        marker.setAttribute('r', 4 / zoom());marker.setAttribute('fill', resolved.snap ? '#8a3547' : '#4b6d7c');
        if (!start) return resolved;
        const depth = mmToCm($('movableWallDepth').value);
        const data = geometry(start, end, scale, depth);
        if (!data || !(depth >= 1 && depth <= 10000)) { preview.setAttribute('points', '');return resolved; }
        const radians = data.angle * Math.PI / 180, half = depth * scale / 2;
        const nx = -Math.sin(radians) * half, ny = Math.cos(radians) * half;
        preview.setAttribute('points', [[start.x+nx,start.y+ny],[end.x+nx,end.y+ny],
            [end.x-nx,end.y-ny],[start.x-nx,start.y-ny]].map(p => p.join(',')).join(' '));
        status(`${Math.round(cmToMm(data.widthCm))} mm ／ ${Number(data.angle.toFixed(1))}°` +
            (resolved.snap ? ` ／ ${resolved.snap.name}${resolved.snap.surface ? 'の壁面' : 'の端'}` : '') + '　終点を指定');
        return resolved;
    }
    async function finish(event) {
        if (!isCurrent()) return window.cancelMovableWallDrawing();
        const resolved = paint(event);
        const data = geometry(start, resolved.point, scale, mmToCm($('movableWallDepth').value));
        if (!data || data.depthCm < 1 || data.depthCm > 10000) return status('厚さは10～100000 mmで指定してください。');
        if (data.widthCm < 1 || data.widthCm > 10000) return status('長さは10～100000 mmで指定してください。');
        window.cancelMovableWallDrawing();
        const wall = await window.addMovableWallFromLine(data);
        if (wall) status('追加しました。長さの変更は始点を固定して反映します。');
    }
    async function begin() {
        if (picker) return window.cancelMovableWallDrawing();
        if (!canDraw()) return;
        if (isPublicFloor(selectedFloorId)) return status('公募展の移動壁は、登録した固定位置から追加してください。');
        if (!(configuredScale > 0)) return status('先に平面図の縮尺を設定してください。');
        const depth = mmToCm($('movableWallDepth').value);
        if (!Number.isFinite(depth) || depth < 1 || depth > 10000) return status('厚さは10～100000 mmで指定してください。');
        window.cancelLightingPlacement?.();window.cancelDimensionDrawing?.();window.cancelPerspectivePick?.();
        window.cancelMovableWallSlotPick?.();
        if (isFreeDrawingMode) toggleFreeDrawingMode(false);
        if (currentViewMode !== 'floor' && !await switchViewMode('floor')) return;
        if (!canDraw() || !window.isDiagramReady?.()) return;
        // グループ選択の変換を解いてから、実際の端座標を取得する。
        canvas.discardActiveObject();canvas.requestRenderAll();
        floorId = selectedFloorId;scale = configuredScale;endpoints = collectEndpoints();
        picker = document.createElement('div');picker.className = 'perspective-picker movable-wall-picker';
        const ns = 'http://www.w3.org/2000/svg';
        const element = (tag, attrs) => {
            const node = document.createElementNS(ns, tag);
            for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
            guide.append(node);return node;
        };
        guide = document.createElementNS(ns,'svg');guide.classList.add('perspective-wall-guide');
        guide.setAttribute('viewBox',`0 0 ${canvas.getWidth()} ${canvas.getHeight()}`);
        guide.setAttribute('preserveAspectRatio','none');guide.setAttribute('aria-hidden','true');
        picker.append(guide);canvas.wrapperEl.append(picker);
        for (const endpoint of endpoints) element('circle', { cx:endpoint.point.x,cy:endpoint.point.y,r:3/zoom(),fill:'#f3f5f6',stroke:'#4b6d7c','stroke-width':1,'vector-effect':'non-scaling-stroke' });
        preview = element('polygon', {fill:'#30373d','fill-opacity':.65,stroke:'#496b7c','stroke-width':1,'vector-effect':'non-scaling-stroke'});
        marker = element('circle', { r:0 });
        $('btnDrawMovableWall').textContent='作図を終了';$('btnDrawMovableWall').setAttribute('aria-pressed','true');
        status('始点を指定。固定壁の壁面・壁の端に吸着します。');
        picker.addEventListener('pointermove',paint);
        picker.addEventListener('pointerdown',event=>{
            if (event.button !== 0 || !event.isPrimary || !isCurrent()) return;
            event.preventDefault();
            if (start) { finish(event);return; }
            const resolved=paint(event);start=resolved.point;source=resolved.snap;
            pointerDown={x:event.clientX,y:event.clientY};
            element('circle',{cx:start.x,cy:start.y,r:4/zoom(),fill:'#8a3547'});
            picker.setPointerCapture(event.pointerId);
            status((source ? `${source.name}${source.surface ? 'の壁面' : 'の端'}から` : '始点を指定しました。')+' 終点を指定してください。');
        });
        picker.addEventListener('pointerup',event=>{
            if (!pointerDown) return;
            const dragged=Math.hypot(event.clientX-pointerDown.x,event.clientY-pointerDown.y)>6;
            pointerDown=null;
            if (dragged && start) finish(event);
        });
        picker.addEventListener('pointercancel',window.cancelMovableWallDrawing);
    }
    document.addEventListener('DOMContentLoaded',()=>{
        $('btnDrawMovableWall').addEventListener('click',begin);
        for (const id of ['movableWallDepth','movableWallJoinAngle']) $(id).addEventListener('input',()=>{if(lastPointer)paint(lastPointer);});
        document.querySelector('.tool-palette')?.addEventListener('click',window.cancelMovableWallDrawing,true);
    });
    window.addEventListener('keydown',event=>{
        if (picker && event.key==='Escape') { window.cancelMovableWallDrawing();event.preventDefault(); }
        else if (picker && event.key==='Shift' && lastPointer) paint({...lastPointer,clientX:lastPointer.clientX,clientY:lastPointer.clientY,shiftKey:true});
    });
    window.addEventListener('keyup',event=>{
        if(picker && event.key==='Shift' && lastPointer)paint({...lastPointer,clientX:lastPointer.clientX,clientY:lastPointer.clientY,shiftKey:false});
    });
    window.addEventListener('resize',window.cancelMovableWallDrawing);
    canvas.on('after:render',()=>{if(picker && !isCurrent())window.cancelMovableWallDrawing();});
})();
