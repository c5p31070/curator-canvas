// 彫刻の下部台座・立方体台座・作品寸法の入力と、全高の自動計算を共通化します。
// Creation and editing use the same component dimensions and total-height calculation.
function initializeSculpturePedestalControls(prefix, { widthInput, depthInput, heightInput, centerHeightInput, onChange, isSculpture }) {
    const element = suffix => document.getElementById(prefix + suffix);
    const enabled = element('OnPedestal');
    const inputs = {
        columnHeightCm: element('ColumnHeight'), workWidthCm: element('WorkWidth'),
        workDepthCm: element('WorkDepth'), workHeightCm: element('WorkHeight')
    };
    let previousHeight = null;
    let active = false, baseHeightValue = null;
    const read = () => isSculpture() ? {
        baseHeightCm: mmToCm(heightInput.value),
        ...Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key,
            key === 'columnHeightCm' && !enabled.checked ? 0 :
                key === 'columnHeightCm' && !(Number(input.value) > 0) ? NaN : mmToCm(input.value)]))
    } : null;
    const refresh = () => {
        if (isSculpture() && !active) {
            const total = Number(heightInput.value) || 1000;
            if (!inputs.workHeightCm.value) {
                heightInput.value = Number((total * .16).toFixed(3));
                inputs.workHeightCm.value = Number((total * .84).toFixed(3));
                inputs.workWidthCm.value = Number((Number(widthInput.value) * .92).toFixed(3));
                inputs.workDepthCm.value = Number((Number(depthInput.value) * .56).toFixed(3));
            } else if (baseHeightValue !== null) heightInput.value = baseHeightValue;
            active = true;
        }
        element('PedestalFields').hidden = false;
        inputs.columnHeightCm.closest('.form-group').hidden = !enabled.checked;
        const data = normalizeSculpturePedestal(read());
        element('TotalHeight').textContent = data ? `全高 ${cmToMm(sculpturePedestalTotalHeight(data))} mm` : '';
        const total = data ? sculpturePedestalTotalHeight(data) : null;
        if (total !== null && Number.isFinite(total) && total > 0) {
            const centerText = centerHeightInput?.value.trim() || '';
            if (previousHeight !== null && centerText &&
                Math.abs(mmToCm(centerText) - previousHeight/2) < .001) centerHeightInput.value = cmToMm(total/2);
            previousHeight = total;
        }
        if (active) baseHeightValue = heightInput.value;
    };
    const deactivate = () => {
        if (!active) return;
        const data = normalizeSculpturePedestal({baseHeightCm:mmToCm(heightInput.value),
            ...Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,
                key === 'columnHeightCm' && !enabled.checked ? 0 : mmToCm(input.value)]))});
        baseHeightValue = heightInput.value;
        if (data) heightInput.value = cmToMm(sculpturePedestalTotalHeight(data));
        active = false;
    };
    enabled.addEventListener('change', () => {
        if (enabled.checked && !(Number(inputs.columnHeightCm.value) > 0)) inputs.columnHeightCm.value = 500;
        refresh();
        onChange();
    });
    Object.values(inputs).forEach(input => input.addEventListener('input', () => { refresh(); onChange(); }));
    const load = artwork => {
        previousHeight = null;
        active = artwork.displayType === 'sculpture';
        // 旧データは全高と平面寸法を維持し、従来の比率を初期値として分離する。
        const data = normalizeSculpturePedestal(artwork.sculpturePedestal) || (active ? {
            baseHeightCm: artwork.cmHeight * .16, columnHeightCm:0,
            workHeightCm:artwork.cmHeight * .84,workWidthCm:artwork.cmWidth * .92,workDepthCm:artwork.cmDepth * .56
        } : null);
        enabled.checked = Boolean(data && data.columnHeightCm > 0);
        for (const [key, input] of Object.entries(inputs)) input.value = data ? cmToMm(data[key]) : '';
        heightInput.value = cmToMm(data ? data.baseHeightCm : artwork.cmHeight);
        baseHeightValue = data ? heightInput.value : null;
        refresh();
    };
    refresh();
    return { read, refresh, load, deactivate, enabled };
}
