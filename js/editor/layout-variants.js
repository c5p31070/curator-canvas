// 一つの展覧会に複数の配置案を保存し、切り替え・名前変更・削除を行います。
// All layout alternatives belong to the same exhibition JSON record.
let layoutVariants = [{ id: 'plan_a', name: '配置案A', layout: null }];
let selectedLayoutVariantId = 'plan_a';
let isChangingLayoutVariant = false;
window.isLayoutVariantBusy = () => isChangingLayoutVariant;

function extractVariantLayout(state) {
    const keys = ['currentViewMode', 'selectedFloorId', 'selectedWallInfo',
        'floorPlanJsonData', 'floorPlanData', 'wallPlanJsonData', 'archivedWallPlans', 'generalLightingFloors'];
    const layout = {};
    keys.forEach(key => {
        if (state[key] !== undefined) layout[key] = state[key];
    });
    return JSON.parse(JSON.stringify(layout));
}

// 図面・縮尺・固定設備を残し、配置案に引き継ぐ配置物だけを選別します。
function createVariantLayout(state, mode = 'all') {
    const layout = extractVariantLayout(state);
    if (mode === 'all') return layout;
    layout.generalLightingFloors = [];
    if (!['walls', 'empty'].includes(mode)) throw new Error('不明な複製範囲です。');
    const filterPlan = raw => {
        if (!raw) return raw;
        const plan = typeof raw === 'string' ? JSON.parse(raw) : raw;
        plan.objects = (plan.objects || []).filter(object =>
            !(object.isLightObject && object.lightKind === 'spot') &&
            (object.isFixture || object.isWallOutline || object.isLightRail ||
                (object.isLightObject && object.lightKind === 'fixed') ||
                (mode === 'walls' && object.isMovableWall)))
            .map(object => {
                // 固定照明の位置は共通設備、点灯状態は案ごとの設定です。
                if (object.isLightRail || (object.isLightObject && object.lightKind === 'fixed')) object.lightOn = true;
                return object;
            });
        return typeof raw === 'string' ? JSON.stringify(plan) : plan;
    };
    Object.values(layout.floorPlanData || {}).forEach(floor => { floor.json = filterPlan(floor.json); });
    layout.floorPlanJsonData = layout.floorPlanData?.[layout.selectedFloorId]?.json
        ?? filterPlan(layout.floorPlanJsonData);
    layout.wallPlanJsonData = Object.fromEntries(Object.entries(layout.wallPlanJsonData || {})
        .filter(([, wall]) => mode === 'walls' || !wall.movableWallId)
        .map(([id, wall]) => {
            delete wall.wallExhibition;
            wall.json = filterPlan(wall.json);
            return [id, wall];
        }));
    layout.archivedWallPlans = {};
    layout.currentViewMode = 'floor';
    layout.selectedWallInfo = { id: '', title: '', widthCm: 0, heightCm: 0 };
    return layout;
}

window.getLayoutVariantsData = state => {
    const current = layoutVariants.find(variant => variant.id === selectedLayoutVariantId);
    if (current) current.layout = extractVariantLayout(state);
    return { layoutVariants, selectedLayoutVariantId };
};

window.restoreLayoutVariants = state => {
    const usedIds = new Set();
    layoutVariants = (Array.isArray(state.layoutVariants) ? state.layoutVariants : [])
        .filter(variant => {
            if (!variant || typeof variant.id !== 'string' || usedIds.has(variant.id) ||
                !variant.layout || typeof variant.layout !== 'object') return false;
            usedIds.add(variant.id);
            return true;
        })
        .map(variant => ({
            id: variant.id,
            name: String(variant.name || '配置案').slice(0, 80),
            layout: extractVariantLayout(variant.layout)
        }));
    if (!layoutVariants.length) {
        layoutVariants = [{ id: 'plan_a', name: '配置案A', layout: extractVariantLayout(state) }];
    }
    selectedLayoutVariantId = layoutVariants.some(variant => variant.id === state.selectedLayoutVariantId)
        ? state.selectedLayoutVariantId : layoutVariants[0].id;
    refreshLayoutVariants();
};

function nextLayoutVariantName() {
    for (let index = 0; ; index++) {
        let number = index + 1;
        let suffix = '';
        while (number > 0) {
            number--;
            suffix = String.fromCharCode(65 + number % 26) + suffix;
            number = Math.floor(number / 26);
        }
        const name = `配置案${suffix}`;
        if (!layoutVariants.some(variant => variant.name === name)) return name;
    }
}

function refreshLayoutVariants() {
    const select = document.getElementById('layoutVariants');
    if (select) {
        select.replaceChildren();
        layoutVariants.forEach(variant => {
            const option = document.createElement('option');
            option.value = variant.id;
            option.textContent = variant.name + (variant.id === selectedLayoutVariantId ? '（表示中）' : '');
            select.appendChild(option);
        });
        select.value = selectedLayoutVariantId;
        select.disabled = isChangingLayoutVariant;
    }
    const readOnly = window.CURATOR_ROLE === 'viewer';
    const save = document.getElementById('btnSaveLayoutVariant');
    const remove = document.getElementById('btnDeleteLayoutVariant');
    const rename = document.getElementById('btnRenameLayoutVariant');
    if (save) save.disabled = readOnly || isChangingLayoutVariant;
    if (rename) rename.disabled = readOnly || isChangingLayoutVariant;
    if (remove) remove.disabled = readOnly || isChangingLayoutVariant || layoutVariants.length < 2;
}

async function applyVariantLayout(variant, sharedState) {
    try { window.checkArtworkLayout?.(variant.layout); }
    catch { throw new Error('「'+variant.name+'」に読み込めない図面があります。'); }
    const state = {
        ...variant.layout,
        exhibitionTitle: sharedState.exhibitionTitle,
        venueId: sharedState.venueId,
        scale: sharedState.scale,
        savedArtworkCatalog: sharedState.savedArtworkCatalog,
        perspectiveAppearance: sharedState.perspectiveAppearance,
        layoutVariants,
        selectedLayoutVariantId
    };
    isUndoRedoOperation = true;
    const loaded = await applyStateData(JSON.stringify(state));
    isUndoRedoOperation = false;
    if (!loaded) throw new Error('配置案の図面を読み込めませんでした。');
    window.applyCuratorRoleRestrictions?.();
}

// 切り替え、追加、削除、名前変更をひとまとまりで扱い、失敗時は元の案へ戻す。
async function changeVariant(change, persist = true) {
    if (isChangingLayoutVariant || isUndoRedoOperation || isTransitioning || exhibitionWriteBusy ||
        window.isCombinedPdfBusy || !window.isDiagramReady()) return false;
    isChangingLayoutVariant = true;
    refreshLayoutVariants();
    const workspace = document.querySelector('.main-layout');
    const wasInert = workspace?.inert;
    let before, committed = false;
    try {
        window.cancelDimensionDrawing?.();
        window.cancelMovableWallDrawing?.();
        window.cancelLightingPlacement?.();
        window.flushPendingItemEditHistory?.();
        window.flushPendingLightingEdit?.();
        if (workspace) workspace.inert = true;
        if (persist && !isGuestSession() && !await flushCloudSave()) {
            throw new Error('現在の配置を共有できません。通信状態と保存状況を確認してください。');
        }
        before = getSerializedCanvasData();
        await change(JSON.parse(before));
        if (persist && !isGuestSession()) {
            if (!await saveExhibitionSnapshot()) throw new Error('配置案を保存できませんでした。');
            committed = true;
        }
        saveState(!committed);
        return true;
    } catch (error) {
        console.error(error);
        if (before && !committed) {
            isUndoRedoOperation = true;
            if (!await applyStateData(before)) {
                alert('配置を復元できません。保存せずに開き直してください。');
                return false;
            }
        }
        alert(committed ? '保存済みです。画面を開き直してください。' : error.message + ' 配置案の変更を中止しました。');
        return false;
    } finally {
        isUndoRedoOperation = false;
        isChangingLayoutVariant = false;
        if (workspace) workspace.inert = wasInert || document.getElementById('teamScaleNotice')?.hidden === false;
        refreshLayoutVariants();
        window.applyCuratorRoleRestrictions?.();
    }
}

async function switchLayoutVariant(id) {
    const variant = layoutVariants.find(item => item.id === id);
    if (!variant || id === selectedLayoutVariantId) return refreshLayoutVariants();
    const switched = await changeVariant(async state => {
        selectedLayoutVariantId = id;
        await applyVariantLayout(variant, state);
    }, false);
    if (!switched) refreshLayoutVariants();
}

function canSaveLayoutVariant() {
    if (window.CURATOR_ROLE === 'viewer' || isTransitioning || isUndoRedoOperation || isChangingLayoutVariant) return false;
    if (recoveredSnapshot) {
        alert('復旧した内容を別名保存してから配置案を変更してください。');
        return false;
    }
    if (cloudExhibitionConflict) {
        alert('最新の展覧会を読み込んでから配置案を保存してください。');
        return false;
    }
    if (!(document.getElementById('exhibitionTitle')?.value || '').trim()) {
        alert('展覧会タイトルを入力してください。');
        return false;
    }
    return true;
}

async function saveNewLayoutVariant(mode = 'all') {
    if (!canSaveLayoutVariant()) return;
    const nameInput = document.getElementById('newLayoutVariantName');
    const name = (nameInput?.value || '').trim() || nextLayoutVariantName();
    if (layoutVariants.some(variant => variant.name === name)) {
        alert('同じ名前の配置案があります。別の名前を入力してください。');
        return;
    }
    const saved = await changeVariant(async state => {
        const variant = { id: crypto.randomUUID(), name, layout: createVariantLayout(state, mode) };
        layoutVariants.push(variant);
        selectedLayoutVariantId = variant.id;
        await applyVariantLayout(variant, state);
    });
    if (saved && nameInput) nameInput.value = '';
    return saved;
}

async function deleteLayoutVariant() {
    if (!canSaveLayoutVariant() || layoutVariants.length < 2) return;
    const current = layoutVariants.find(variant => variant.id === selectedLayoutVariantId);
    if (!confirm(`「${current.name}」を削除しますか？`)) return;
    return changeVariant(async state => {
        layoutVariants = layoutVariants.filter(variant => variant.id !== selectedLayoutVariantId);
        selectedLayoutVariantId = layoutVariants[0].id;
        await applyVariantLayout(layoutVariants[0], state);
    });
}

document.addEventListener('DOMContentLoaded', () => {
    const dialog = document.getElementById('layoutVariantDialog');
    const input = document.getElementById('newLayoutVariantName');
    const status = document.getElementById('layoutVariantStatus');
    let mode = 'copy', sourceId = '', submitting = false;
    const open = action => {
        if (!canSaveLayoutVariant()) return;
        mode = action;
        document.getElementById('layoutVariantCopyFields').hidden = action === 'rename';
        document.getElementById('layoutVariantCopyMode').value = 'all';
        sourceId = selectedLayoutVariantId;
        input.value = action === 'rename'
            ? layoutVariants.find(item => item.id === sourceId).name : nextLayoutVariantName();
        document.getElementById('layoutVariantHeading').textContent = action === 'rename' ? '配置案の名前変更' : '配置案を追加';
        document.getElementById('btnConfirmLayoutVariant').textContent = action === 'rename' ? '変更' : '追加';
        status.textContent = '';
        dialog.showModal();input.focus();input.select();
    };
    document.getElementById('layoutVariantForm')?.addEventListener('submit', async event => {
        event.preventDefault();
        if (submitting || !canSaveLayoutVariant() || sourceId !== selectedLayoutVariantId) return;
        const name = input.value.trim();
        if (!name) { status.textContent = '配置案の名前を入力してください。';return; }
        if (layoutVariants.some(item => item.name === name && (mode !== 'rename' || item.id !== sourceId))) {
            status.textContent = '同じ名前の配置案があります。';return;
        }
        submitting = true;
        const controls = [...dialog.querySelectorAll('button, input, select')];
        controls.forEach(control => control.disabled = true);
        try {
            if (mode === 'rename') {
                if (await changeVariant(() => {
                    layoutVariants.find(item => item.id === sourceId).name = name;
                })) dialog.close();
            } else if (await saveNewLayoutVariant(document.getElementById('layoutVariantCopyMode').value)) dialog.close();
        } catch (error) {
            console.error('配置案の保存に失敗しました。', error);
            status.textContent = '保存できませんでした。もう一度お試しください。';
        } finally {
            submitting = false;
            controls.forEach(control => control.disabled = false);
        }
    });
    dialog?.addEventListener('cancel', event => { if (submitting) event.preventDefault(); });
    document.getElementById('btnCancelLayoutVariant')?.addEventListener('click', () => dialog.close());
    refreshLayoutVariants();
    document.getElementById('layoutVariants')?.addEventListener('change', event => switchLayoutVariant(event.target.value));
    document.getElementById('btnSaveLayoutVariant')?.addEventListener('click', () => open('copy'));
    document.getElementById('btnRenameLayoutVariant')?.addEventListener('click', () => open('rename'));
    document.getElementById('btnDeleteLayoutVariant')?.addEventListener('click', deleteLayoutVariant);
});
