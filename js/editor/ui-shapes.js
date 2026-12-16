// 図形の種類・線・塗りなどの入力欄と、図形追加ボタンの操作を処理します。
// Shape panel UI. Geometry lives in shape-engine.js.
function initializeShapeTools() {
    const kindInput = document.getElementById('shapeKind');
    const lengthInput = document.getElementById('shapeLength');
    const headInput = document.getElementById('shapeHeadSize');
    const strokeInput = document.getElementById('shapeStroke');
    const fillInput = document.getElementById('shapeFill');
    const addButton = document.getElementById('btnAddShape');
    let updating = false;
    if (!kindInput || !addButton || !window.CuratorShapeEngine) return;

    const number = (input, fallback, min, max) => Math.max(min, Math.min(max, Number(input?.value) || fallback));
    const createShape = (kind, length, head, stroke, fill) => {
        const center = canvas.getCenter();
        return CuratorShapeEngine.create(kind, {
            left: center.left - length / 2,
            top: center.top - 35,
            length, head, stroke, fill
        });
    };
    const getParameters = () => ({
        kind: kindInput.value,
        length: number(lengthInput, 180, 20, 1000),
        head: number(headInput, 22, 4, 120),
        stroke: strokeInput?.value || '#d9e0e3',
        fill: fillInput?.value || '#52616b'
    });

    addButton.addEventListener('click', () => {
        if (window.CURATOR_ROLE === 'viewer') return;
        window.cancelDimensionDrawing?.();
        window.cancelLightingPlacement?.();
        if (isFreeDrawingMode) toggleFreeDrawingMode(false);
        const p = getParameters();
        const object = createShape(p.kind, p.length, p.head, p.stroke, p.fill);
        window.snapObjectToGrid?.(object);
        canvas.add(object);
        canvas.setActiveObject(object);
        canvas.requestRenderAll();
        saveState();
    });

    const updateSelectedShape = event => {
        if (updating || event?.isComposing || window.CURATOR_ROLE === 'viewer' || isUndoRedoOperation || isTransitioning) return;
        const selected = canvas.getActiveObject();
        if (!selected?.isShapeObject || selected.placementLocked) return;
        // 数値の入力途中では形状を初期値に戻さず、有効な値が入った時点で反映します。
        if ([lengthInput, headInput].some(input => !input?.value.trim() || !Number.isFinite(Number(input.value)))) return;
        const p = getParameters();
        if (p.kind === selected.shapeKind && p.length === selected.shapeLength && p.head === selected.shapeHeadSize &&
            p.stroke === selected.shapeStroke && p.fill === selected.shapeFill) return;
        updating = true;
        try {
            const geometryChanged = selected.type === 'group' || p.kind !== selected.shapeKind || p.length !== selected.shapeLength || p.head !== selected.shapeHeadSize;
            if (geometryChanged) {
                const center = selected.getCenterPoint();
                const index = canvas.getObjects().indexOf(selected);
                const replacement = createShape(p.kind, p.length, p.head, p.stroke, p.fill);
                ['angle', 'scaleX', 'scaleY', 'flipX', 'flipY', 'skewX', 'skewY', 'opacity'].forEach(key => {
                    if (selected[key] !== undefined) replacement.set(key, selected[key]);
                });
                replacement.setPositionByOrigin(center, 'center', 'center');
                canvas.remove(selected);
                canvas.add(replacement);
                replacement.moveTo(index);
                canvas.setActiveObject(replacement);
                replacement.setCoords();
            } else {
                // 色だけの変更では、自由変形で編集した頂点をそのまま保ちます。
                const arrow = ['arrow', 'curvedArrow'].includes(selected.shapeKind);
                selected.set({ shapeStroke: p.stroke, shapeFill: p.fill,
                    stroke: arrow ? selected.stroke : p.stroke, fill: arrow ? p.stroke : p.fill });
            }
            canvas.requestRenderAll();
            saveState();
        } finally { updating = false; }
    };
    [kindInput, lengthInput, headInput, strokeInput, fillInput].filter(Boolean).forEach(input => {
        input.addEventListener('input', updateSelectedShape);
        input.addEventListener('change', updateSelectedShape);
    });

    canvas.on('selection:created', syncShapeFields);
    canvas.on('selection:updated', syncShapeFields);
    function syncShapeFields(event) {
        if (updating) return;
        const selected = event.selected?.[0] || canvas.getActiveObject();
        if (!selected?.isShapeObject) return;
        kindInput.value = selected.shapeKind || 'rect';
        if (lengthInput) lengthInput.value = selected.shapeLength || 180;
        if (headInput) headInput.value = selected.shapeHeadSize || 22;
        if (strokeInput) strokeInput.value = selected.shapeStroke || '#d9e0e3';
        if (fillInput) fillInput.value = selected.shapeFill || '#52616b';
    }
}

document.addEventListener('DOMContentLoaded', initializeShapeTools);
