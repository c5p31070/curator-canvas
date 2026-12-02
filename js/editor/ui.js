// 各機能の入力欄やボタンの初期化を、画面の読み込み後にまとめて実行します。
function initializeTextInputs() {
    // 数値専用の欄へのフォーカスでIMEが切れるのを避け、現在の入力モードを使う。
    // 日本語・英字の指定やフォーカス時のモード変更は行わない。
    const numeric = new Set(document.querySelectorAll('input[type="number"]'));
    numeric.forEach(input => {
        input.type = 'text';
        input.removeAttribute('inputmode');
    });
    const normalizeNumber = input => {
        const value = input.value.normalize('NFKC').replace(/\u2212/g, '-');
        if (input.value === value) return;
        const start = input.selectionStart, end = input.selectionEnd;
        input.value = value;
        if (start !== null && end !== null) input.setSelectionRange(start, end);
    };
    document.addEventListener('input', event => {
        if (!numeric.has(event.target)) return;
        // 変換途中の値を寸法・照明などの処理に渡さず、確定後に通常の入力として反映。
        if (event.isComposing) { event.stopImmediatePropagation(); return; }
        normalizeNumber(event.target);
    }, true);
    document.addEventListener('compositionend', event => {
        if (!numeric.has(event.target)) return;
        normalizeNumber(event.target);
        event.target.dispatchEvent(new Event('input', { bubbles: true }));
    }, true);
}

document.addEventListener("DOMContentLoaded", function() {
    initializeTextInputs();
    initializeNavigationUi();
    initializeCanvasControlsUi();
    initializeItemDetailsUi();
    initializeCreationSettingsUi();
    initializeObjectControlsUi();
});
