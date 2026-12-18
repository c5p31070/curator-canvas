// 平面図・壁面図・展示物一覧などをまとめ、縮尺付きの印刷画面とPDF出力を作成します。
// ----------------------------------------------------
// 📄 平面＋全壁面をまとめたマルチページPDF生成機能
// ----------------------------------------------------

function pdfImageDimensions(widthPx, heightPx, maxWidthMm = 165, maxHeightMm = 210) {
    if (![widthPx, heightPx, maxWidthMm, maxHeightMm].every(value => Number.isFinite(value) && value > 0)) {
        throw new Error('図面の出力寸法を計算できません。');
    }
    const mmPerPixel = Math.min(maxWidthMm / widthPx, maxHeightMm / heightPx);
    return { imageWidthMm: widthPx * mmPerPixel, imageHeightMm: heightPx * mmPerPixel };
}

function pdfFloorPageLayout(orientation) {
    const landscape = orientation === 'landscape';
    return { widthMm:landscape ? 297 : 210,heightMm:landscape ? 210 : 297,
        imageWidthMm:landscape ? 267 : 180,imageHeightMm:landscape ? 164 : 251 };
}

function pdfInkBounds(pixels, width, height) {
    let left=width,top=height,right=-1,bottom=-1;
    for(let y=0;y<height;y++)for(let x=0;x<width;x++) {
        const i=(y*width+x)*4;
        if(pixels[i+3]>16 && (pixels[i]<246 || pixels[i+1]<246 || pixels[i+2]<246)) {
            left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
        }
    }
    if(right<left)return {left:0,top:0,width,height};
    left=Math.max(0,left-8);top=Math.max(0,top-8);
    return {left,top,width:Math.min(width,right+9)-left,height:Math.min(height,bottom+9)-top};
}

// 印刷寸法から300dpi相当を目安に再描画します。整数倍率で縮尺計算の丸め誤差を避けます。
function pdfCaptureMultiplier(width, height, maxWidthMm, maxHeightMm) {
    const size = pdfImageDimensions(width, height, maxWidthMm, maxHeightMm);
    const desired = Math.ceil(size.imageWidthMm / 25.4 * 300 / width);
    const limit = Math.max(1, Math.floor(Math.min(8192 / width, 8192 / height, Math.sqrt(16000000 / (width * height)))));
    return Math.max(1, Math.min(desired, limit));
}

// 画像URLは印刷タブで作成し、編集画面を閉じても再印刷できるようにする。
async function capturePdfImage(bounds, maxWidthMm, maxHeightMm, printWindow) {
    const multiplier = pdfCaptureMultiplier(bounds.width, bounds.height, maxWidthMm, maxHeightMm);
    // グループ内の文字も元の形状から描き直し、画面用の低解像度キャッシュを拡大しません。
    const cached = [];
    const visit = object => {
        if (!object) return;
        cached.push([object, object.objectCaching]);
        object.objectCaching = false;
        (object.getObjects?.() || []).forEach(visit);
    };
    canvas.getObjects().forEach(visit);
    visit(canvas.backgroundImage);
    let image;
    try {
        image = canvas.toCanvasElement(multiplier, bounds);
    } finally {
        cached.forEach(([object, caching]) => { object.objectCaching = caching;object.dirty = true; });
    }
    try {
        let imgUrl;
        if (image.toBlob && printWindow.URL?.createObjectURL) {
            const blob = await new Promise(resolve=>image.toBlob(resolve,'image/png'));
            if (!blob || printWindow.closed) throw new Error('印刷画像を作成できませんでした。');
            imgUrl = printWindow.URL.createObjectURL(blob);
        } else imgUrl = image.toDataURL('image/png');
        return {imgUrl, sourceWidthPx:bounds.width*multiplier, sourceHeightPx:bounds.height*multiplier, multiplier};
    } finally { image.width = image.height = 0; }
}

async function capturePdfFloor(scale, printWindow) {
    const snapshot=canvas.toCanvasElement(1);
    const pixels=snapshot.getContext('2d').getImageData(0,0,snapshot.width,snapshot.height).data;
    const crop=pdfInkBounds(pixels,snapshot.width,snapshot.height);
    snapshot.width = snapshot.height = 0;
    const capture = await capturePdfImage(crop, 267, 251, printWindow);
    return {...capture, scale:scale*capture.multiplier};
}

// A4の印刷幅194mmを2列に分け、各列に縮尺用の余白を確保する。
const pdfWallSize = { width: 78, height: 48 };

// 壁面の外側を白くし、実際の壁の輪郭だけを細い線で印刷します。
function capturePdfWallImage(outline, bounds, printWindow) {
    const background = canvas.backgroundColor;
    const original = { fill: outline.fill, stroke: outline.stroke, strokeWidth: outline.strokeWidth };
    try {
        canvas.backgroundColor = '#ffffff';
        Object.assign(outline, { fill: '#ffffff', stroke: '#8a9298', strokeWidth: 1, dirty: true });
        return capturePdfImage(bounds, pdfWallSize.width, pdfWallSize.height, printWindow);
    } finally {
        canvas.backgroundColor = background;
        Object.assign(outline, original, { dirty: true });
    }
}

function pdfWallCaptureBounds() {
    const objects = canvas.getObjects().filter(object => object.visible !== false && !object.excludeFromExport);
    const bounds = objects.map(object => object.getBoundingRect(true, true));
    if (!bounds.length) throw new Error('壁面図が空のため出力できません。');
    const padding = 8;
    const left = Math.max(0, Math.floor(Math.min(...bounds.map(rect => rect.left)) - padding));
    const top = Math.max(0, Math.floor(Math.min(...bounds.map(rect => rect.top)) - padding));
    const right = Math.min(canvas.getWidth(), Math.ceil(Math.max(...bounds.map(rect => rect.left + rect.width)) + padding));
    const bottom = Math.min(canvas.getHeight(), Math.ceil(Math.max(...bounds.map(rect => rect.top + rect.height)) + padding));
    return { left, top, width: right - left, height: bottom - top };
}

// 壁の枠や一時的なガイドだけの壁面は、印刷対象に含めません。
// 共通の固定設備も調べ、空と断定できる壁だけ読み込み前に省く。
function pdfWallIsEmpty(wall, definition) {
    if (wall.wallExhibition || (!wall.movableWallId && !definition)) return false;
    const outlineOnly = raw => {
        if (raw == null) return true;
        try {
            const plan = typeof raw === 'string' ? JSON.parse(raw) : raw;
            return Array.isArray(plan.objects) && plan.objects.every(o => o?.isWallOutline === true);
        } catch { return false; }
    };
    return outlineOnly(wall.json) && (wall.movableWallId ? true : outlineOnly(definition.json));
}

// 印刷タブが前面でも固定時間を待たず、進捗表示と入力処理に制御を返す。
function yieldPdfProgress() {
    if (window.scheduler?.yield) return window.scheduler.yield();
    return new Promise(resolve => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
            channel.port1.close();
            channel.port2.close();
            resolve();
        };
        channel.port2.postMessage(null);
    });
}

function pdfWallHasContent(wall, objects = canvas.getObjects()) {
    return (Boolean(wall.wallExhibition) && (typeof isArtworkTypeVisible !== 'function' || isArtworkTypeVisible('wall-exhibition'))) || objects.some(object =>
        !object.isWallOutline && object.visible !== false && !object.excludeFromExport);
}

// 画面の壁面定規と同じ作品本体の辺の中点を使い、線の太さや表示倍率を除いて実寸を求めます。
function pdfWallArtworkPositions(outline, wallInfo) {
    const width = outline.width * Math.abs(outline.scaleX || 1);
    const height = outline.height * Math.abs(outline.scaleY || 1);
    const scaleX = width / Number(wallInfo.widthCm), scaleY = height / Number(wallInfo.heightCm);
    if (!(scaleX > 0 && scaleY > 0)) throw new Error('作品の設置位置を計算できません。');
    return canvas.getObjects().filter(object => object.isArtwork && !object.isFixture &&
        object.visible !== false && !object.excludeFromExport).map(object => {
        const body = object.item?.(0);
        if (!body) throw new Error('作品の形状を確認できません。');
        const matrix = body.calcTransformMatrix();
        const point = (x, y) => fabric.util.transformPoint(new fabric.Point(x, y), matrix);
        const center = point(0, 0), right = point(body.width / 2, 0);
        const turns = Math.round(Math.atan2(right.y - center.y, right.x - center.x) / (Math.PI / 2));
        const sides = [];
        [point(0, -body.height / 2), point(body.width / 2, 0), point(0, body.height / 2), point(-body.width / 2, 0)]
            .forEach((p, index) => { sides[((index + turns) % 4 + 4) % 4] = p; });
        const mm = cm => { const value = Number(cmToMm(cm).toFixed(1));return Object.is(value, -0) ? 0 : value; };
        return {
            number: object.artworkNumber || '', name: object.artworkName || '',
            left: mm((sides[3].x - outline.left) / scaleX),
            right: mm((outline.left + width - sides[1].x) / scaleX),
            top: mm((sides[0].y - outline.top) / scaleY),
            bottom: mm((outline.top + height - sides[2].y) / scaleY)
        };
    }).sort((a, b) => Number(a.number) - Number(b.number));
}

function createPdfScaleMarkup(scalePxPerCm, imageWidthMm, sourceWidthPx) {

    const appScale = Number(scalePxPerCm);
    if (![appScale, imageWidthMm, sourceWidthPx].every(value => Number.isFinite(value) && value > 0)) {
        throw new Error('縮尺の根拠となる実寸・画像寸法を確認してください。');
    }

    const canvasWidth = sourceWidthPx;
    const targetWidthMm = 18;
    const rawLengthCm =
        (targetWidthMm * canvasWidth) /
        (appScale * imageWidthMm);

    const exponent = Math.floor(Math.log10(rawLengthCm));
    const candidates = [];

    for (let power = exponent - 1; power <= exponent + 1; power++) {
        [1, 2, 5].forEach(multiplier => {
            candidates.push(multiplier * (10 ** power));
        });
    }

    const lengthCm = candidates
        .filter(value => value * appScale * imageWidthMm / canvasWidth <= 22)
        .sort((a, b) => {
            const widthA = a * appScale * imageWidthMm / canvasWidth;
            const widthB = b * appScale * imageWidthMm / canvasWidth;
            return Math.abs(widthA - targetWidthMm) - Math.abs(widthB - targetWidthMm);
        })[0] || rawLengthCm;

    const barWidthMm = lengthCm * appScale * imageWidthMm / canvasWidth;
    const denominator = 10 * canvasWidth / (appScale * imageWidthMm);
    const ratio = Number(denominator.toPrecision(5));
    const approximate = Math.abs(ratio - denominator) > denominator * 1e-9;
    const label = `${cmToMm(lengthCm)} mm`;

    return `
        <div class="pdf-scale" aria-label="縮尺 ${label}">
            <span class="pdf-scale-caption">縮尺</span>
            <span class="pdf-scale-label" title="印刷倍率100%時">${approximate ? '約 ' : ''}1:${ratio}</span>
            <div class="pdf-scale-rule" style="height:${barWidthMm.toFixed(6)}mm">
                <i></i><i></i>
            </div>
            <span class="pdf-scale-label">${label}</span>
        </div>
    `;
}

let pdfPreparing = false;
function updatePdfProgress(printWindow, value, message) {
    if (printWindow.closed) throw new Error('印刷画面が閉じられました。もう一度出力してください。');
    const bar = printWindow.document.getElementById('pdfProgress');
    if (!bar) return;
    const percent = Math.max(0, Math.min(100, Math.round(value)));
    bar.value = percent;
    printWindow.document.getElementById('pdfProgressValue').textContent = `${percent}%`;
    printWindow.document.getElementById('pdfProgressStatus').textContent = message;
}
async function generateCombinedPdf() {
    if (pdfPreparing || window.isCombinedPdfBusy || isTransitioning || !window.isDiagramReady?.()) return;
    // Open within the button gesture so mobile browsers can allow the new tab.
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
        alert('印刷画面を開けませんでした。このサイトのポップアップを許可してください。');
        return;
    }
    pdfPreparing = true;
    let initial = null;
    let completed = false;
    try {
        printWindow.document.write(`<!doctype html><html lang="ja"><meta charset="utf-8">
            <meta name="viewport" content="width=device-width,initial-scale=1"><title>指示書を作成中</title>
            <style>
                body{margin:0;min-height:100vh;display:grid;place-items:center;background:#262b2e;color:#dce1e3;font:14px 'Yu Gothic UI',sans-serif}
                main{width:min(360px,calc(100vw - 48px))}h1{font-size:16px;font-weight:400;margin:0 0 24px}
                .progress-label{display:flex;justify-content:space-between;gap:16px;font-size:12px;color:#aeb8bd;margin-bottom:10px}
                progress{display:block;width:100%;height:4px;border:0;border-radius:0;appearance:none;background:#434b50;accent-color:#a6b5bd}
                progress::-webkit-progress-bar{background:#434b50}progress::-webkit-progress-value{background:#a6b5bd}
                progress::-moz-progress-bar{background:#a6b5bd}
            </style><main><h1>作成中</h1>
            <div class="progress-label"><span id="pdfProgressStatus" role="status">設定を確認しています…</span><span id="pdfProgressValue">2%</span></div>
            <progress id="pdfProgress" value="2" max="100" aria-label="指示書の作成状況"></progress></main></html>`);
        printWindow.document.close();
        // Confirm the common scale before taking any drawing captures.
        if (window.refreshTeamFloorScale && !await window.refreshTeamFloorScale()) return;
        if (!(Number(configuredScale) > 0)) {
            alert('正確な縮尺で出力するため、管理者モードで平面図の縮尺を設定してください。');
            return;
        }
        if (isTransitioning || !window.isDiagramReady?.()) return;
        initial = { floor: selectedFloorId, mode: currentViewMode, wall: { ...selectedWallInfo } };
        window.isCombinedPdfBusy = true;
        await renderCombinedPdf(printWindow, (value, message) => updatePdfProgress(printWindow, value, message));
        completed = true;
    }
    catch (error) {
        console.error('PDF出力に失敗しました。', error);
        alert(`PDF出力を中止しました。${error.message}`);
    } finally {
        if (!completed && !printWindow.closed) printWindow.close();
        try {
            if (initial && (selectedFloorId !== initial.floor || currentViewMode !== initial.mode || (initial.mode === 'wall' && selectedWallInfo.id !== initial.wall.id))) {
                await handleFloorSelectChange(initial.floor, true);
                selectedWallInfo = initial.wall;
                await switchViewMode(initial.mode, true, null, true);
            }
        } finally { window.isCombinedPdfBusy = false; pdfPreparing = false; }
    }
}

async function renderCombinedPdf(printWindow, onProgress = () => {}) {
    const total = Object.keys(FLOOR_PLANS).length + Object.keys(wallPlanJsonData).length;
    let done = 0;
    const progress = message => onProgress(10 + 80 * done / Math.max(1, total), message);
    progress('平面図を準備しています…');

    const titleInput =
        document.getElementById("exhibitionTitle");

    const currentTitle =
        (
            titleInput &&
            titleInput.value.trim()
        )
            ? titleInput.value.trim()
            : "展示配置指示書";


    const memoEl =
        document.getElementById("pdfMemo");

    const memoText =
        memoEl
            ? memoEl.value
            : "特記事項なし";


    const initialMode =
        currentViewMode;
    const initialFloor = selectedFloorId;

    const initialWall =
        { ...selectedWallInfo };

    const drawingScale = Number(configuredScale);


    // ====================================================
    // 1. 平面図の画像を取得
    // ====================================================

    await switchViewMode(
        'floor',
        true
    );

    const floorCaptureList = [];
    const floorObjects = [];
    for (const [id, floor] of Object.entries(FLOOR_PLANS)) {
        progress(`${floor.title}の平面図を作成しています…`);
        await handleFloorSelectChange(id, true);
        await yieldPdfProgress();
        if (!window.isDiagramReady?.() || selectedFloorId !== id || currentViewMode !== 'floor') throw new Error(`${floor.title}を読み込めませんでした。`);
        floorCaptureList.push({
            floorId: id,
            title: floor.title,
            ...await capturePdfFloor(drawingScale,printWindow)
        });
        floorObjects.push(...canvas.getObjects().map(obj => ({ obj, floorTitle: floor.title })));
        done++;
    }


    const artworkList = [];

    const pinList = [];


    // ====================================================
    // 平面図と壁面図の一覧を共通化し、リンク済み作品だけを重複排除する
    // ====================================================

    const linkedWorks = new Set();
    function collectPdfItem({ obj, floorTitle }, index) {
            if (obj.visible === false || obj.excludeFromExport || obj.isFixture) return;
            if (obj.isArtwork && obj.fixedWallArtworkId) {
                if (linkedWorks.has(obj.fixedWallArtworkId)) return;
                linkedWorks.add(obj.fixedWallArtworkId);
            }


            // ------------------------------------------------
            // 展示作品
            // ------------------------------------------------

            if (obj.isArtwork) {

                const textObj =
                    obj.item
                        ? obj.item(1)
                        : null;


                const number = obj.artworkNumber ? `No.${obj.artworkNumber}` : '';
                const title = obj.artworkName || (number ? '' : textObj?.text || `作品 ${index + 1}`);
                const name = `${[number, title].filter(Boolean).join(' ')} (${floorTitle})`;


                const cmW =
                    obj.cmWidth || 150;

                const cmH =
                    obj.cmHeight || 100;

                const cmD =
                    obj.cmDepth || 5;


                const typeLabel =
                    (
                        obj.displayType === 'wall'
                    )
                        ? '壁面展示'
                        : isHangingArtwork(obj) ? (obj.displayType === 'hanging-panel' ? '吊り下げパネル' : '吊り下げ立体物')
                            : obj.displayType === 'sculpture' ? `彫刻（台座${sculptureBaseShapeLabel(obj.sculptureBaseShape)}）` : '床置展示';


                let dimText =
                    (
                        ['wall','hanging-panel'].includes(obj.displayType)
                    )
                        ? `幅:${cmToMm(cmW)}×高:${cmToMm(cmH)} (厚:${cmToMm(cmD)}) mm`
                        : obj.displayType === 'sculpture'
                            ? `台座 幅:${cmToMm(cmW)}×奥:${cmToMm(cmD)} / 全高:${cmToMm(cmH)} mm`
                            : `幅:${cmToMm(cmW)}×奥:${cmToMm(cmD)}×高:${cmToMm(cmH)} mm`;
                if (isHangingArtwork(obj)) dimText += ` / 天井から上端:${cmToMm(hangingArtworkDropCm(obj))} mm`;
                const pedestal = sculpturePedestalDescription(obj.sculpturePedestal);
                if (obj.displayType === 'sculpture' && pedestal) dimText += ` / ${pedestal}`;


                let crowdStatus =
                    "未設定 / 0人";


                if (obj.crowdCountValue) {

                    crowdStatus =
                        `${obj.crowdCountValue}人`;

                }


                artworkList.push({

                    id:
                        artworkList.length + 1,

                    name:
                        name,

                    type:
                        typeLabel,

                    dimensions:
                        dimText,

                    crowd:
                        crowdStatus

                });

            }


            // ------------------------------------------------
            // ピン・警備員
            // ------------------------------------------------
            // 新しい統合ピンは isPin を持つ。
            // 旧データの isFreePin / isGuard も認識する。
            // ------------------------------------------------

            else if (
                obj.isPin ||
                obj.isFreePin ||
                obj.isGuard
            ) {

                const isGuard =
                    obj.pinType === "guard" ||
                    obj.isGuard;


                pinList.push({

                    id:
                        pinList.length + 1,

                    type:
                        isGuard
                            ? "警備員"
                            : "ピン・注記",
                    floorTitle,

                    label:
                        obj.pinLabel ||
                        (
                            isGuard
                                ? "👤 警備員"
                                : "📍 ピン"
                        )

                });

            }

    }
    floorObjects.forEach(collectPdfItem);


    // ====================================================
    // 2. 登録されている全壁面の画像を取得
    // ====================================================

    const wallCaptureList = [];
    const definitions = window.getVenueWallData?.();

    const wallKeys =
        Object.keys(
            wallPlanJsonData
        );


    for (
        let key of wallKeys
    ) {

        const wallData =
            wallPlanJsonData[key];
        progress(`${wallData.title || '壁面図'}を確認しています…`);
        if (![Number(wallData.widthCm), Number(wallData.heightCm)].every(value => Number.isFinite(value) && value > 0)) {
            throw new Error(`${wallData.title || '壁面'}の幅・高さを確認してください。`);
        }
        if (pdfWallIsEmpty(wallData, definitions?.[key])) {
            done++;
            continue;
        }
        captureCurrentCanvasState();
        selectedFloorId = getWallFloorId(wallData);
        floorPlanJsonData = floorPlanData[selectedFloorId].json;
        cachedBackgroundImage = floorBackgroundImages.get(selectedFloorId) || null;


        selectedWallInfo = {

            id:
                key,

            title:
                wallData.title || "壁面",

            widthCm: Number(wallData.widthCm),
            heightCm: Number(wallData.heightCm)

        };


        await switchViewMode(
            'wall',
            true,
            null,
            true
        );


        await yieldPdfProgress();


        const wallOutline = canvas.getObjects().find(obj => obj.isWallOutline);
        // The vertical scale bar must match the captured wall, including older
        // saved walls whose pixel dimensions predate the current scale setting.
        if (!window.isDiagramReady?.() || currentViewMode !== 'wall' || selectedWallInfo.id !== key || !wallOutline) throw new Error(`${wallData.title}を読み込めませんでした。`);
        if (!pdfWallHasContent(wallData)) { done++;continue; }
        const location = FLOOR_PLANS[selectedFloorId].title + ' / ' + wallData.title;
        canvas.getObjects().forEach((obj, index) => collectPdfItem({ obj, floorTitle: location }, index));
        const wallScale = Number(wallOutline.height) * Math.abs(Number(wallOutline.scaleY) || 1) / Number(wallData.heightCm);
        const horizontalScale = Number(wallOutline.width) * Math.abs(Number(wallOutline.scaleX) || 1) / Number(wallData.widthCm);
        if (!(Number.isFinite(wallScale) && wallScale > 0 && Number.isFinite(horizontalScale) && horizontalScale > 0)
            || Math.abs(wallScale - horizontalScale) > wallScale * 1e-6) {
            throw new Error(`${wallData.title}の縦横の縮尺が一致しません。壁の寸法設定を確認してください。`);
        }
        const crop = pdfWallCaptureBounds();
        const wallImage = await capturePdfWallImage(wallOutline, crop, printWindow);


        wallCaptureList.push({
            artworkPositions: pdfWallArtworkPositions(wallOutline, wallData),
            floorId: getWallFloorId(wallData),

            title: wallData.title || '壁面図',
            wallExhibition: typeof isArtworkTypeVisible === 'function' && !isArtworkTypeVisible('wall-exhibition') ? null : wallData.wallExhibition,

            widthCm:
                wallData.widthCm,

            heightCm:
                wallData.heightCm,

            imgUrl:
                wallImage.imgUrl,
            scale: wallScale * wallImage.multiplier,
            sourceWidthPx: wallImage.sourceWidthPx,
            sourceHeightPx: wallImage.sourceHeightPx

        });
        done++;

    }


    // 元の表示状態に戻す
    await handleFloorSelectChange(initialFloor, true);

    selectedWallInfo =
        initialWall;


    await switchViewMode(
        initialMode,
        true
    );


    // ====================================================
    // 印刷ウィンドウ
    // ====================================================

    if (printWindow.closed) throw new Error('印刷画面が閉じられました。もう一度出力してください。');
    onProgress(95, '出力画面を仕上げています…');
    await yieldPdfProgress();


    const today =
        new Date().toLocaleDateString(
            'ja-JP',
            {
                year: 'numeric',
                month: 'long',
                day: 'numeric'
            }
        );


    // ====================================================
    // PDFページHTML
    // ====================================================

    const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
    const drawing = (capture, label, maxWidth, maxHeight, continuation = false) => {
        const size = pdfImageDimensions(capture.sourceWidthPx, capture.sourceHeightPx, maxWidth, maxHeight);
        const positions = capture.artworkPositions?.length ? `
            <table class="wall-position-list">
                <caption>作品の辺の中点から壁まで（mm）</caption>
                <thead><tr><th>No.</th><th>左から</th><th>右から</th><th>上から</th><th>下から</th></tr></thead>
                <tbody>${capture.artworkPositions.map(item => `<tr><td>${escape(item.number || item.name)}</td>
                    <td>${escape(item.left)}</td><td>${escape(item.right)}</td><td>${escape(item.top)}</td><td>${escape(item.bottom)}</td></tr>`).join('')}</tbody>
            </table>` : '';
        return `
            <figure class="drawing-card">
                <figcaption>${label}</figcaption>
                ${continuation ? '' : `<div class="drawing-scale-row">
                    <img src="${capture.imgUrl}" alt="" style="width:${size.imageWidthMm}mm;height:${size.imageHeightMm}mm">
                    ${createPdfScaleMarkup(capture.scale, size.imageWidthMm, capture.sourceWidthPx)}
                </div>`}
                ${positions}
            </figure>`;
    };
    const floorOrientation = document.getElementById('pdfFloorOrientation')?.value === 'portrait' ? 'portrait' : 'landscape';
    // 両レイアウトの印刷寸法と縮尺を別々に計算し、出力画面でも撮り直さず切り替える。
    const floorPages = ['landscape','portrait'].map(orientation => {
        const layout=pdfFloorPageLayout(orientation);
        return floorCaptureList.map(floor=>`
            <section class="page floor-page floor-layout-${orientation}" aria-label="${escape(floor.title)}の平面図">
                <div class="header">
                    <h1 class="title">${escape(currentTitle)} — ${escape(floor.title)}</h1>
                    <div class="date">発行日: ${escape(today)}</div>
                </div>
                ${drawing(floor,'平面レイアウト図',layout.imageWidthMm,layout.imageHeightMm)}
            </section>`).join('');
    }).join('');
    const wallCards = floorCaptureList.map(floor => {
        const walls = wallCaptureList.filter(wall => wall.floorId === floor.floorId);
        if(!walls.length)return '';
        const cards = [];
        for (const wall of walls) {
            const label = `${escape(floor.title)} / ${escape(wall.title)}${wall.wallExhibition ? ` · ${escape(wall.wallExhibition.title)}` : ''} <span class="drawing-size">${cmToMm(wall.widthCm)} × ${cmToMm(wall.heightCm)} mm</span>`;
            // 多数の作品がある壁は表だけを分割し、続きにも壁名を付ける。
            const entries = wall.artworkPositions;
            const parts = Math.max(1, Math.ceil(entries.length / 16));
            for (let i = 0; i < parts; i++) {
                const suffix = parts > 1 ? ` （${i+1}/${parts}）` : '';
                cards.push(drawing({...wall, artworkPositions:entries.slice(i*16,(i+1)*16)},
                    label + suffix, pdfWallSize.width, pdfWallSize.height, i > 0));
            }
        }
        return cards.join('');
    }).join('');
    const drawings = wallCards ? `<div class="wall-columns">${wallCards}</div>` : '';

    const table = (headers, rows) => `
        <table>
            <thead><tr>${headers.map(header => `<th scope="col">${header}</th>`).join('')}</tr></thead>
            <tbody>${rows.map(row => `<tr>${row.map(value => `<td>${escape(value)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>`;
    const artworkCell = item => item ? `<td>
        <div class="artwork-entry-name"><span class="artwork-entry-index">${escape(item.id)}.</span> ${escape(item.name)}</div>
        <div class="artwork-entry-details">${escape(item.type)}</div>
        <div class="artwork-entry-details">${escape(item.dimensions)}</div>
        <div class="artwork-entry-details">混雑予想: ${escape(item.crowd)}</div>
    </td>` : '<td></td>';
    const artworkRows = [];
    for (let i = 0; i < artworkList.length; i += 2) {
        artworkRows.push(`<tr>${artworkCell(artworkList[i])}${artworkCell(artworkList[i + 1])}</tr>`);
    }
    const pinCell = pin => pin ? `<td>
        <div class="artwork-entry-name"><span class="artwork-entry-index">${escape(pin.id)}.</span> ${escape(pin.label)}</div>
        <div class="artwork-entry-details">${escape(pin.floorTitle)} · ${escape(pin.type)}</div>
    </td>` : '<td></td>';
    const pinRows = [];
    if (pinList.length >= 6) {
        for (let i = 0; i < pinList.length; i += 2) {
            pinRows.push(`<tr>${pinCell(pinList[i])}${pinCell(pinList[i + 1])}</tr>`);
        }
    }
    const wallExhibitions = wallCaptureList.filter(wall => wall.wallExhibition);
    const wallExhibitionNotes = wallExhibitions.map(wall => {
        const exhibition = wall.wallExhibition;
        const floor = floorCaptureList.find(item => item.floorId === wall.floorId);
        return `<div class="wall-exhibition-entry">
            <h4>${escape(exhibition.title)}</h4>
            <div class="artwork-entry-details">${escape(floor?.title)} · ${escape(wall.title)} · ${escape(wallExhibitionKinds[exhibition.kind] || '壁面全体')}</div>
            ${exhibition.description ? `<p class="memo-box">${escape(exhibition.description)}</p>` : ''}
        </div>`;
    }).join('');
    const pagesHtml = `
        <main>
        ${floorPages}
        ${memoText.trim() || drawings ? `<section class="page portrait-page" aria-label="壁面図・指示事項">
            <div class="header">
                <h1 class="title">${escape(currentTitle)}</h1>
                <div class="date">発行日: ${escape(today)}</div>
            </div>
            ${memoText.trim() ? `<h2 class="section-title">特記事項・注意事項</h2><div class="memo-box">${escape(memoText)}</div>` : ''}
            ${drawings}
        </section>` : ''}
        ${artworkRows.length || pinList.length || wallExhibitionNotes ? `<section class="page portrait-page reference-page" aria-label="照合用一覧">
            <div class="header">
                <h2 class="title">${escape(currentTitle)} — 照合用一覧</h2>
            </div>
            ${artworkRows.length ? `<h3 class="section-title">展示作品・設置物一覧</h3>
                <table class="artwork-list"><tbody>${artworkRows.join('')}</tbody></table>` : ''}
            ${wallExhibitionNotes ? `<h3 class="section-title">壁面全体の展示</h3>${wallExhibitionNotes}` : ''}
            ${pinList.length ? `<h3 class="section-title">設置済みピン・警備員</h3>
                ${pinRows.length ? `<table class="artwork-list"><tbody>${pinRows.join('')}</tbody></table>`
                    : table(['No.', '階', '種類', '名称・内容'], pinList.map(pin => [pin.id, pin.floorTitle, pin.type, pin.label]))}` : ''}
        </section>` : ''}
        </main>`;

    // ====================================================
    // 印刷画面生成
    // ====================================================

    printWindow.document.open();
    printWindow.document.write(`

        <!DOCTYPE html>

        <html lang="ja">

        <head>

            <meta charset="UTF-8">

            <title>
                ${escape(currentTitle)}
                - Curator-Canvas 統合指示書
            </title>


            <style>

                /* Preview chrome only: printed pages retain their existing styles. */
                @media screen {
                    body { background: #1b1f21 !important; scrollbar-color: #4c555b #1b1f21; }
                    .page { margin: 16px auto; box-shadow: none !important; outline: 1px solid #3c4347; }
                    .export-toolbar {
                        position: fixed; inset: 0 0 auto; z-index: 9999;
                        display: flex; align-items: center; gap: 14px;
                        min-height: 48px; padding: 0 14px 0 0; box-sizing: border-box;
                        background: #242b30; color: #c9d0d4; border-bottom: 1px solid #454e54;
                        font-family: Arial, 'Yu Gothic', sans-serif; font-size: 11px; font-weight: 400;
                    }
                    .export-brand {
                        display: flex; align-items: center; align-self: stretch;
                        padding: 0 16px; background: #391e23; border-right: 1px solid #58343b;
                        color: #e1d7d9; font-size: 13px; white-space: nowrap;
                    }
                    .export-toolbar-title { color: #aab5bc; white-space: nowrap; }
                    .export-actions { display: flex; gap: 6px; margin-left: auto; }
                    .export-action {
                        display: inline-flex; align-items: center; justify-content: center; gap: 6px;
                        min-height: 28px; padding: 4px 10px; border: 1px solid #525d65; border-radius: 0;
                        background: #303940; color: #dce2e6; font: inherit; cursor: pointer; white-space: nowrap;
                    }
                    .export-action:hover { background: #3c474f; border-color: #74818a; }
                    .export-action:focus-visible { outline: 1px solid #afbec7; outline-offset: 2px; }
                    .export-action-secondary { background: transparent; color: #adb8bf; }
                    .export-action svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.4; }
                    .export-toolbar-spacer { height: 60px; }
                    @media (max-width: 480px) {
                        .export-toolbar { gap: 8px; padding-right: 8px; }
                        .export-brand { padding: 0 10px; font-size: 11px; }
                        .export-toolbar-title { display: none; }
                        .export-action { padding: 4px 7px; }
                    }
                }

                @page {
                    size: A4 portrait;
                    margin: 8mm;
                }
                @page portrait { size: A4 portrait; margin: 8mm; }
                @page detailSheets { size: A4 portrait; margin: 5mm 8mm; }
                @page floorLandscape { size: A4 landscape; margin: 8mm; }
                body[data-floor-orientation="landscape"] .floor-layout-portrait,
                body[data-floor-orientation="portrait"] .floor-layout-landscape { display: none !important; }
                .portrait-page { page: detailSheets; }
                .floor-layout-portrait { page: portrait; }
                .floor-layout-landscape { page: floorLandscape; }


                body {
                    font-family:
                        'Helvetica Neue',
                        Arial,
                        sans-serif;

                    color: #333;

                    margin: 0;
                    padding: 0;

                    background: #e2e8f0;
                }


                .page {
                    box-sizing: border-box;
                    width: 210mm;
                    padding: 8mm;
                    margin: 16px auto;
                    background: #fff;
                    font-size: 10px;
                    line-height: 1.35;
                    overflow-wrap: anywhere;
                }
                .header {
                    display: flex;
                    justify-content: space-between;
                    align-items: baseline;
                    gap: 3mm;
                    padding-bottom: 2mm;
                    border-bottom: 1px solid #555;
                    break-inside: avoid;
                    break-after: avoid;
                }
                .portrait-page .header { padding-bottom: 1mm; }
                .floor-page { display: flex; flex-direction: column; }
                .floor-page .title { font-size: 14px; }
                .floor-page .drawing-card { flex: 1; display: flex; flex-direction: column; justify-content: center; margin: 0; }
                @media screen {
                    .portrait-page { padding: 5mm 8mm; }
                    .floor-layout-landscape { width: 297mm; min-height: 210mm; }
                    .floor-layout-portrait { min-height: 297mm; }
                    .export-layout { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
                    .export-layout select { background: #303940; color: #dce2e6; border: 1px solid #525d65; border-radius: 0; padding: 4px; font: inherit; }
                    .export-toolbar { flex-wrap: wrap; }
                    @media (max-width: 640px) {
                        .export-toolbar { padding: 6px 8px; gap: 6px; }
                        .export-toolbar-spacer { height: 100px; }
                    }
                }
                .title { font-size: 17px; margin: 0; }
                .date { color: #555; flex: 0 0 auto; }
                .section-title {
                    font-size: 12px;
                    margin: 1.5mm 0 .7mm;
                    padding-bottom: .7mm;
                    border-bottom: 1px solid #b2b2b2;
                    break-after: avoid;
                }
                .drawing-card {
                    margin: 0 0 2mm;
                    min-width: 0;
                    break-inside: avoid;
                }
                .drawing-card figcaption { margin: 0 0 1mm; font-weight: 600; }
                .drawing-size { color: #555; font-weight: normal; white-space: nowrap; }
                .wall-columns { column-count: 2; column-gap: 4mm; }
                .wall-columns .drawing-card { border-top: 1px solid #ccc; padding-top: 1mm; margin-bottom: 1mm; break-inside: avoid; }
                .wall-columns figcaption { margin-bottom: .5mm; }
                .wall-columns .pdf-scale { flex-basis: 15mm; }
                .wall-position-list { margin-top: .5mm; font-size: 8pt; font-variant-numeric: tabular-nums; table-layout: fixed; }
                .wall-position-list caption { text-align: left; font-size: 7.5pt; color: #444; margin-bottom: .5mm; }
                .wall-position-list th, .wall-position-list td { text-align: right; padding: .4mm .8mm; }
                .wall-position-list th:first-child, .wall-position-list td:first-child { text-align: left; }
                .drawing-scale-row { display: flex; justify-content: center; align-items: flex-start; gap: 2mm; }
                .drawing-scale-row img {
                    display: block;
                    flex: 0 0 auto;
                    border: 0;
                    outline: .25mm solid #a3a9ad;
                    background: #eef1f3;
                }
                .wall-columns .drawing-scale-row img { outline: none; background: #fff; }
                .pdf-scale {
                    flex: 0 0 12mm;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    gap: .7mm;
                    color: #555;
                    font-size: 8px;
                    line-height: 1.2;
                }
                .pdf-scale-rule { position: relative; width: 0; border-left: 1px solid #555; }
                .pdf-scale-rule i { position: absolute; left: -1mm; width: 2mm; border-top: 1px solid #555; }
                .pdf-scale-rule i:first-child { top: 0; }
                .pdf-scale-rule i:last-child { bottom: 0; }
                table { width: 100%; border-collapse: collapse; font-size: 10px; }
                th, td { padding: 1mm 1.5mm; text-align: left; border-bottom: 1px solid #ccc; vertical-align: top; }
                th { border-bottom-color: #777; }
                thead { display: table-header-group; }
                tr { break-inside: avoid; }
                .artwork-list { table-layout: fixed; font-size: 10pt; line-height: 1.3; }
                .artwork-list td { width: 50%; padding: 1mm 2.5mm; overflow-wrap: anywhere; }
                .artwork-list td + td { border-left: 1px solid #d2d2d2; }
                .artwork-entry-name { font-weight: 600; }
                .artwork-entry-index, .artwork-entry-details { color: #50565b; font-weight: normal; }
                .artwork-entry-details { font-size: 9pt; line-height: 1.3; }
                .memo-box { white-space: pre-wrap; padding: 1mm 0; orphans: 2; widows: 2; }
                .wall-exhibition-entry { margin: 0 0 2mm; overflow-wrap: anywhere; }
                .wall-exhibition-entry h4, .wall-exhibition-entry p { margin: 0; }
                .wall-exhibition-entry h4 { break-after: avoid; }

                @media print {
                    body { background: none; }
                    .page { width: 100%; padding: 0; margin: 0; }
                    .page + .page { break-before: page; }
                    .floor-layout-landscape { height: 194mm; }
                    .floor-layout-portrait { height: 281mm; }
                    .no-print { display: none !important; }
                }

            </style>

        </head>


        <body data-floor-orientation="${floorOrientation}">


            <header class="export-toolbar no-print" aria-label="PDF出力の操作">
                <span class="export-brand">Curator-Canvas</span>
                <span class="export-toolbar-title">PDF出力</span>
                <label class="export-layout">平面図
                    <select id="printFloorOrientation" aria-label="平面図のページ方向">
                        <option value="landscape" ${floorOrientation === 'landscape' ? 'selected' : ''}>横向き・大きく印刷</option>
                        <option value="portrait" ${floorOrientation === 'portrait' ? 'selected' : ''}>縦向き・画面で閲覧</option>
                    </select>
                </label>
                <div class="export-actions">
                    <button type="button" class="export-action" onclick="window.print()">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 11h1"/></svg>
                        PDF保存・印刷
                    </button>
                    <button type="button" class="export-action export-action-secondary" onclick="window.close()">閉じる</button>
                </div>
            </header>
            <div class="export-toolbar-spacer no-print"></div>


            ${pagesHtml}


            <script>
                document.getElementById('printFloorOrientation').addEventListener('change', function() {
                    document.body.dataset.floorOrientation = this.value === 'portrait' ? 'portrait' : 'landscape';
                });

                window.onload = async function() {
                    await document.fonts?.ready;
                    if (Array.from(document.images).some(image=>!image.naturalWidth)) {
                        alert('図面画像の読み込みに失敗しました。印刷せずに出力し直してください。');
                        return;
                    }
                    if (!window.closed) window.print();
                };

            <\/script>


        </body>

        </html>

    `);


    printWindow.document.close();

}
