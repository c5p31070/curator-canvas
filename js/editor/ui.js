// 各機能の入力欄やボタンの初期化を、画面の読み込み後にまとめて実行します。
function initializeArtworkTextInputs() {
    for (const panel of document.querySelectorAll('[data-tool-panel="artwork"], [data-tool-panel="edit"]')) {
        // number型へのフォーカスでIMEが無効化されるのを避ける。
        // 数値の検証とmm換算は従来の追加・編集処理で行う。
        const numeric = new Set(panel.querySelectorAll('input[type="number"]'));
        numeric.forEach(input => {
            input.type = 'text';
            input.inputMode = 'decimal';
        });
        panel.querySelectorAll('input[type="text"], textarea').forEach(input => {
            input.lang = 'ja';
            if (!numeric.has(input)) input.inputMode = 'text';
        });
        const normalizeNumber = event => {
            const input = event.target;
            if (!numeric.has(input) || event.isComposing) return;
            const value = input.value.normalize('NFKC').replace(/\u2212/g, '-');
            if (input.value === value) return;
            const start = input.selectionStart, end = input.selectionEnd;
            input.value = value;
            if (start !== null && end !== null) input.setSelectionRange(start, end);
        };
        panel.addEventListener('input', normalizeNumber, true);
        panel.addEventListener('compositionend', normalizeNumber, true);
    }
}

document.addEventListener("DOMContentLoaded", function() {
    initializeArtworkTextInputs();
    initializeNavigationUi();
    initializeCanvasControlsUi();
    initializeItemDetailsUi();
    initializeCreationSettingsUi();
    initializeObjectControlsUi();
});
