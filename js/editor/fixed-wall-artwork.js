// 壁にスナップした作品を壁面図へ登録し、平面図と壁面図の位置・高さを連携します。
(() => {
    const pendingSnaps = new WeakMap();
    const canLink = artwork => currentViewMode === 'floor' && artwork?.isArtwork &&
        artwork.displayType === 'wall' && !artwork.isFixture && !artwork.group &&
        window.CURATOR_ROLE !== 'viewer';

    window.snapArtworkToFixedWall = (artwork, snappedToMovableWall = false) => {
        if (artwork?.type === 'activeSelection') return false;
        if (!canLink(artwork)) return false;
        const previousWallId = pendingSnaps.has(artwork) ? pendingSnaps.get(artwork)?.id : artwork.fixedWallId;
        pendingSnaps.set(artwork, null);
        if (snappedToMovableWall) {
            const snap = window.getMovableWallArtworkSnap?.(artwork);
            pendingSnaps.set(artwork, snap || null);
            return Boolean(snap);
        }
        const body = artwork.item(0);
        if (!body) return false;
        const center = artwork.getCenterPoint();
        const zoom = canvas.lowerCanvasEl.getBoundingClientRect().width / canvas.getWidth() || 1;
        const snapDistance = Math.min(40, 20 / zoom);
        const releaseDistance = Math.min(52, 26 / zoom);
        const maxClearance = 40;
        const halfWidth = body.width * Math.abs(artwork.scaleX || 1) / 2;
        const halfDepth = body.height * Math.abs(artwork.scaleY || 1) / 2;
        const original = { left: artwork.left, top: artwork.top, angle: artwork.angle };
        let best = null;
        for (const { id, start, end, faceSide } of window.getFixedWallSegments(selectedFloorId, configuredScale)) {
            const length = Math.hypot(end.x - start.x, end.z - start.z);
            if (!(length > 0) || halfWidth * 2 > length) continue;
            const tx = (end.x - start.x) / length, ty = (end.z - start.z) / length;
            const side = faceSide === -1 ? -1 : 1;
            const nx = -ty * side, ny = tx * side;
            const dx = center.x - start.x, dy = center.y - start.z;
            const away = dx * nx + dy * ny;
            if (away < 0) continue;
            const projection = dx * tx + dy * ty;
            const along = Math.max(halfWidth, Math.min(length - halfWidth, projection));
            const continuing = id === previousWallId && projection >= 0 && projection <= length;
            const threshold = continuing ? releaseDistance : snapDistance;
            const nearestClearance = Math.max(.75, Math.min(maxClearance, away - halfDepth));
            if (Math.hypot(along - projection, halfDepth + nearestClearance - away) > threshold) continue;
            const x = start.x + tx * along, y = start.z + ty * along;
            // Fabricの作品正面（ローカル+Y）を、壁から作品側への法線に合わせます。
            const angle = (Math.atan2(-nx, ny) * 180 / Math.PI + 360) % 360;
            const fraction = (side > 0 ? along : length - along) / length;
            artwork.set('angle', angle);
            // The registered line may sit inside the black pixels of the floor plan.
            // Find the wall contact point before checking the snap distance.
            for (let clearance = .75; clearance <= maxClearance; clearance += 1) {
                const distance = halfDepth + clearance;
                const point = new fabric.Point(x + nx * distance, y + ny * distance);
                artwork.setPositionByOrigin(point, 'center', 'center');
                if (getWallCollisionScore(artwork) > 0) continue;
                const gap = Math.hypot(point.x - center.x, point.y - center.y);
                const score = gap - (continuing ? 5 / zoom : 0);
                if (gap <= threshold && (!best || score < best.score)) best = { id, point, angle, fraction, score };
                break;
            }
        }
        if (best) {
            artwork.set('angle', best.angle);
            artwork.setPositionByOrigin(best.point, 'center', 'center');
            artwork.setCoords();
            pendingSnaps.set(artwork, best);
            if (artwork.crowdCircle && original.angle !== best.angle) updateCrowdSemicircle(artwork);
            return true;
        }
        if (artwork.left === original.left && artwork.top === original.top && artwork.angle === original.angle) return false;
        artwork.set(original);
        artwork.setCoords();
        return false;
    };

    function readWallPlan(wall) {
        if (!wall) return null;
        try {
            return typeof wall.json === 'string' ? JSON.parse(wall.json) : (wall.json || { objects: [] });
        } catch (error) {
            console.error('固定壁の配置を読み込めませんでした。', error);
            return null;
        }
    }

    // 照明の再描画ごとに同じ壁面JSONを何度も読み込まない。
    const elevationCache = new WeakMap();
    window.linkedElevation = artwork => {
        const wall = wallPlanJsonData[artwork.fixedWallId];
        if (!wall) return null;
        let entry = elevationCache.get(wall);
        if (!entry || entry.json !== wall.json || typeof wall.json !== 'string') {
            const works = readWallPlan(wall)?.objects?.filter(o => o.isArtwork && o.fixedWallArtworkId) || [];
            entry = {json:wall.json, byId:new Map(works.map(o => [o.fixedWallArtworkId,o]))};
            elevationCache.set(wall,entry);
        }
        return entry.byId.get(artwork.fixedWallArtworkId);
    };

    window.removeFixedWallArtwork = (artwork, unlinkOnly = false) => {
        if (!artwork?.fixedWallArtworkId || !artwork.fixedWallId) return;
        if (currentViewMode === 'wall') {
            if (artwork.fixedWallId !== selectedWallInfo.id) return;
            const floor = floorPlanData[selectedFloorId];
            const plan = readWallPlan(floor);
            const peer = plan?.objects?.find(o => o.isArtwork && o.fixedWallId === artwork.fixedWallId &&
                o.fixedWallArtworkId === artwork.fixedWallArtworkId);
            if (!peer) return;
            if (unlinkOnly) {
                peer.fixedWallId = peer.fixedWallArtworkId = null;
            } else {
                plan.objects = plan.objects.filter(o => o !== peer &&
                    !(o.isCrowdCircle && peer.crowdLinkId && o.crowdLinkId === peer.crowdLinkId));
                for (const light of plan.objects) {
                    if (light.isLightObject && peer.lightingTargetId && light.lightAimTargetId === peer.lightingTargetId) {
                        light.lightAimTargetId = null;
                        light.lightAimMode = 'free';
                    }
                }
            }
            floorPlanJsonData = floor.json = JSON.stringify(plan);
            return;
        }
        if (currentViewMode !== 'floor') return;
        const wall = wallPlanJsonData[artwork.fixedWallId];
        const plan = readWallPlan(wall);
        if (!Array.isArray(plan?.objects)) return;
        const elevation = plan.objects.find(object => object.fixedWallArtworkId === artwork.fixedWallArtworkId);
        if (!elevation) return;
        const remaining = plan.objects.filter(object => object !== elevation &&
            !(object.isCrowdCircle && elevation.crowdLinkId && object.crowdLinkId === elevation.crowdLinkId));
        if (remaining.length !== plan.objects.length) wall.json = JSON.stringify({ ...plan, objects: remaining });
    };

    function detach(artwork) {
        if (!artwork.fixedWallArtworkId) return;
        window.removeFixedWallArtwork(artwork);
        artwork.fixedWallId = null;
        artwork.fixedWallArtworkId = null;
    }

    // 壁面を正面から見た左端を原点とする。単位は平面図の描画座標。
    window.linkedWallAxis = id => {
        const segment = wallPlanJsonData[id]?.movableWallId
            ? window.getMovableWallSegment(id, selectedFloorId)
            : window.getFixedWallSegments(selectedFloorId, configuredScale).find(item => item.id === id);
        if (!segment) return null;
        const [start,end] = segment.faceSide === -1 ? [segment.end,segment.start] : [segment.start,segment.end];
        const x = end.x-start.x, y = end.z-start.z, len = Math.hypot(x,y);
        if (!(len > 0)) return null;
        return { start, len, tx:x/len, ty:y/len,
            along: p => ((p.x-start.x)*x + (p.y-start.z)*y)/len };
    };

    const halfWidth = o => (o.item(0).width * Math.abs(o.scaleX || 1)) / 2;
    window.wallArrowStep = (artwork, dx, dy) => {
        if (!canLink(artwork) || !artwork.fixedWallArtworkId) return {dx,dy};
        const axis = window.linkedWallAxis(artwork.fixedWallId);
        if (!axis || Math.min(Math.abs(axis.tx),Math.abs(axis.ty)) < 1e-7) return {dx,dy};
        const step = Math.sign(dx*axis.tx + dy*axis.ty) * Math.hypot(dx,dy);
        return {dx:axis.tx*step, dy:axis.ty*step};
    };

    // グループの子の座標は相対値なので、作品本体の変換行列から絶対位置を取る。
    const worldCenter = o => {
        const m = o.item(0).calcTransformMatrix();
        return {x:m[4],y:m[5]};
    };
    const linkedItems = group => group.getObjects().filter(o => o.isArtwork && o.fixedWallArtworkId);
    window.limitArtworkDrag = (target, original) => {
        if (currentViewMode === 'wall') {
            const items = target.type === 'activeSelection' ? target.getObjects() : [target];
            const frame = canvas.getObjects().find(o => o.isWallOutline);
            if (!frame) return;
            let min = -Infinity, max = Infinity, minY = -Infinity, maxY = Infinity;
            for (const o of items) {
                if (!o.isArtwork || o.isFixture) continue;
                const b = o.item(0), m = b.calcTransformMatrix();
                const half = (Math.abs(m[0]*b.width)+Math.abs(m[2]*b.height))/2;
                min = Math.max(min, frame.left + half - m[4]);
                max = Math.min(max, frame.left + frame.width*(frame.scaleX || 1) - half - m[4]);
                const halfY = (Math.abs(m[1]*b.width)+Math.abs(m[3]*b.height))/2;
                minY = Math.max(minY, frame.top + halfY - m[5]);
                maxY = Math.min(maxY, frame.top + frame.height*(frame.scaleY || 1) - halfY - m[5]);
            }
            if (min <= max) target.set({left:target.left + Math.max(min,Math.min(0,max))});
            if (minY <= maxY) target.set({top:target.top + Math.max(minY,Math.min(0,maxY))});
            return;
        }
        if (!original || target.type !== 'activeSelection') return;
        // 壁と一緒に選択した作品は、壁に対する位置が変わらないため移動方向を制限しない。
        const movingWalls = new Set(target.getObjects().filter(o=>o.isMovableWall).map(o=>o.movableWallId));
        const items = linkedItems(target).filter(o=>!movingWalls.has(wallPlanJsonData[o.fixedWallId]?.movableWallId));
        if (!items.length) return;
        const dx = target.left-original.left, dy = target.top-original.top;
        const reset = () => target.set({left:original.left,top:original.top});
        const axes = new Map();
        const axis = window.linkedWallAxis(items[0].fixedWallId);
        if (!axis) return reset();
        axes.set(items[0].fixedWallId,axis);
        let min = -Infinity, max = Infinity;
        for (const o of items) {
            if (!axes.has(o.fixedWallId)) axes.set(o.fixedWallId,window.linkedWallAxis(o.fixedWallId));
            const a = axes.get(o.fixedWallId);
            if (!a || Math.abs(a.tx*axis.ty-a.ty*axis.tx)>1e-6) return reset();
            const p = worldCenter(o);
            const along = a.along({x:p.x-dx,y:p.y-dy});
            const sign = Math.sign(a.tx*axis.tx+a.ty*axis.ty);
            const low = (halfWidth(o)-along)*sign, high = (a.len-halfWidth(o)-along)*sign;
            min = Math.max(min,Math.min(low,high));
            max = Math.min(max,Math.max(low,high));
        }
        if (min > max) return reset();
        const d = Math.max(min,Math.min(max,dx*axis.tx+dy*axis.ty));
        target.set({left:original.left+d*axis.tx,top:original.top+d*axis.ty});
    };

    window.planPreciseFloorMove = (artwork, dx, dy) => {
        if (!canLink(artwork) || !artwork.fixedWallArtworkId) return;
        const id = artwork.fixedWallId;
        const axis = window.linkedWallAxis(id);
        if (!axis) return false;
        const along = axis.along(artwork.getCenterPoint()), margin = halfWidth(artwork);
        if (Math.abs(axis.tx*dy-axis.ty*dx) > .0001 || along < margin-1e-6 || along > axis.len-margin+1e-6) {
            return false;
        }
        return () => {
            pendingSnaps.set(artwork, { id, fraction: along / axis.len });
            window.commitFixedWallArtwork(artwork);
        };
    };

    window.commitFixedWallArtwork = artwork => {
        if (currentViewMode !== 'floor') return;
        if (artwork.type === 'activeSelection') {
            // 作品数にかかわらず壁ごとに一度だけ読み書きする。
            const groups = new Map();
            for (const o of linkedItems(artwork)) {
                if (!groups.has(o.fixedWallId)) groups.set(o.fixedWallId,new Map());
                groups.get(o.fixedWallId).set(o.fixedWallArtworkId,worldCenter(o));
            }
            for (const [id,centers] of groups) {
                const wall = wallPlanJsonData[id], axis = window.linkedWallAxis(id);
                const plan = readWallPlan(wall);
                const frame = plan?.objects?.find(item => item.isWallOutline);
                if (!frame || !axis) continue;
                let changed = false;
                for (const peer of plan.objects) {
                    const center = centers.get(peer.fixedWallArtworkId);
                    if (!center || !peer.isArtwork || peer.fixedWallId !== id) continue;
                    const x = frame.left + axis.along(center)*frame.width*(frame.scaleX || 1)/axis.len;
                    if (!Number.isFinite(x) || Math.abs(x-peer.left)<1e-7) continue;
                    peer.left = x;
                    changed = true;
                }
                if (changed) wall.json = JSON.stringify(plan);
            }
            return;
        }
        if (!pendingSnaps.has(artwork)) return;
        const snap = pendingSnaps.get(artwork);
        pendingSnaps.delete(artwork);
        if (!canLink(artwork)) return;
        if (!snap) {
            detach(artwork);
            return;
        }
        const wall = wallPlanJsonData[snap.id];
        const plan = readWallPlan(wall);
        if (!Array.isArray(plan?.objects)) return;
        const height = Number(wall.heightCm);
        if (!(height > 0)) return;
        const frame = plan.objects.find(object => object.isWallOutline) ||
            createWallOutline(wall, configuredScale).toObject(getCustomProperties());
        const wallWidth = frame.width * (frame.scaleX || 1);
        const wallHeight = frame.height * (frame.scaleY || 1);
        const old = plan.objects.find(object => artwork.fixedWallArtworkId && object.fixedWallArtworkId === artwork.fixedWallArtworkId);
        const centerHeight = old?.artworkCenterHeightCm ?? artwork.artworkCenterHeightCm ?? height / 2;
        if (artwork.fixedWallId !== snap.id) window.removeFixedWallArtwork(artwork);
        artwork.fixedWallArtworkId ||= crypto.randomUUID();
        artwork.fixedWallId = snap.id;
        artwork.artworkCenterHeightCm = centerHeight;
        const elevation = {
            ...(old || {
                ...artwork.toObject(getCustomProperties()),
                angle: 0, crowdLinkId: null, crowdCountValue: 0, crowdRadius: null
            }),
            originX: 'center', originY: 'center',
            left: frame.left + snap.fraction * wallWidth,
            top: frame.top + wallHeight * (1 - centerHeight / height)
        };
        const objects = plan.objects.slice();
        if (!objects.includes(frame)) objects.unshift(frame);
        const previous = objects.indexOf(old);
        if (previous >= 0) objects[previous] = elevation;
        else objects.push(elevation);
        wall.json = JSON.stringify({ ...plan, objects });
    };

    function updateLinkedArtwork(plan, artwork, update) {
        plan.json = updateArtworkPlan(plan.json, object =>
            object.fixedWallArtworkId === artwork.fixedWallArtworkId && object.fixedWallId === artwork.fixedWallId
            && update(object));
    }

    // 配置固有の位置・向き・照明IDは相手側の値を維持する。
    window.syncLinkedArtworkDetails = artwork => {
        if (!artwork.fixedWallArtworkId || !artwork.fixedWallId) return;
        const floor = currentViewMode === 'wall';
        const plan = floor ? floorPlanData[selectedFloorId] : wallPlanJsonData[artwork.fixedWallId];
        if (!plan) return;
        updateLinkedArtwork(plan, artwork, peer => {
            for (const key of ['artworkName','description','cmWidth','cmHeight','cmDepth','artworkOutline']) {
                if (artwork[key] !== undefined) peer[key] = artwork[key];
            }
            return true;
        });
        if (floor) floorPlanJsonData = plan.json;
    };

    window.syncLinkedPlacementLock = artwork => {
        if (!artwork.fixedWallArtworkId || !artwork.fixedWallId) return;
        const floor = currentViewMode === 'wall';
        const plan = floor ? floorPlanData[selectedFloorId] : wallPlanJsonData[artwork.fixedWallId];
        if (!plan) return;
        updateLinkedArtwork(plan, artwork, object => {
            object.placementLocked = artwork.placementLocked;
            return true;
        });
        if (floor) floorPlanJsonData = plan.json;
    };

    window.syncFixedWallArtworkPosition = event => {
        const target = event.target;
        if (currentViewMode !== 'wall' || isTransitioning || isUndoRedoOperation || window.CURATOR_ROLE === 'viewer' ||
            (event.action || event.transform?.action) !== 'drag' || !target ||
            event.transform?.original?.left === target.left) return;
        const artworks = target.type === 'activeSelection' ? target.getObjects() : [target];
        const linked = artworks.filter(artwork => artwork.fixedWallArtworkId && artwork.fixedWallId === selectedWallInfo.id);
        if (!linked.length) return;
        const frame = canvas.getObjects().find(object => object.isWallOutline);
        const width = frame?.width * (frame?.scaleX || 1);
        const floor = floorPlanData[selectedFloorId];
        const axis = window.linkedWallAxis(selectedWallInfo.id);
        if (!floor || !(width > 0) || !axis) return;
        const {start,tx,ty,len:length} = axis;
        for (const artwork of linked) {
            const body = artwork.item?.(0);
            const center = body ? fabric.util.transformPoint(new fabric.Point(0, 0), body.calcTransformMatrix()) : artwork.getCenterPoint();
            const along = (center.x - frame.left) * length / width;
            if (!Number.isFinite(along)) continue;
            updateLinkedArtwork(floor, artwork, object => {
                if (![object.left, object.top].every(Number.isFinite)) return false;
                const previous = (object.left - start.x) * tx + (object.top - start.z) * ty;
                const delta = along - previous;
                if (Math.abs(delta) < 1e-7) return false;
                object.left += tx * delta;
                object.top += ty * delta;
                return true;
            });
        }
        floorPlanJsonData = floor.json;
    };

    window.shareFixedWallArtworkHeight = artwork => {
        if (!artwork?.fixedWallArtworkId || !artwork.fixedWallId) return false;
        const height = artwork.artworkCenterHeightCm;
        const update = object => {
            if (object.artworkCenterHeightCm === height) return false;
            object.artworkCenterHeightCm = height;
            return true;
        };
        if (currentViewMode === 'wall') {
            const floor = floorPlanData[selectedFloorId];
            if (floor) {
                updateLinkedArtwork(floor, artwork, update);
                floorPlanJsonData = floor.json;
            }
        } else {
            const wall = wallPlanJsonData[artwork.fixedWallId];
            if (wall) updateLinkedArtwork(wall, artwork, update);
        }
        return true;
    };
})();
