// パースの全画面切り替えと、操作部を含まないPNG保存を担当します。
(() => {
    const dialog = document.getElementById('perspectiveDialog');
    const surface = document.getElementById('perspectiveCanvas');
    const expand = document.getElementById('expandPerspective');
    const save = document.getElementById('savePerspectivePng');
    const root = document.getElementById('perspectiveViewport');
    let ownsFullscreen = false;

    function setExpanded(on) {
        dialog.classList.toggle('is-expanded', on);
        expand.setAttribute('aria-pressed', String(on));
        expand.textContent = on ? '全画面解除' : '全画面';
    }
    function collapse() {
        setExpanded(false);
        if (ownsFullscreen && document.fullscreenElement === root) {
            document.exitFullscreen().catch(() => {});
        }
        ownsFullscreen = false;
    }
    expand.addEventListener('click', async () => {
        if (dialog.classList.contains('is-expanded')) return collapse();
        setExpanded(true);
        // ダイアログ内の描画領域と操作ボタンを一緒に最前面へ出す。
        if (document.fullscreenElement || !root?.requestFullscreen) return;
        expand.disabled = true;
        try {
            await root.requestFullscreen();
            ownsFullscreen = document.fullscreenElement === root;
            if (!dialog.open || !dialog.classList.contains('is-expanded')) collapse();
        } catch {
            // 非対応の端末ではブラウザ内の最大表示を維持する。
        } finally { expand.disabled = false; }
    });
    document.addEventListener('fullscreenchange', () => {
        if (ownsFullscreen && document.fullscreenElement !== root) collapse();
    });
    dialog.addEventListener('cancel', event => {
        if (!dialog.classList.contains('is-expanded')) return;
        event.preventDefault();
        collapse();
    });
    dialog.addEventListener('close', () => {
        collapse();
        save.disabled = true;
    });

    save.addEventListener('click', () => {
        const title = document.getElementById('currentExhibitionName').textContent.trim();
        const view = document.getElementById('perspectiveDialogTitle').textContent.trim();
        const name = [title, view].filter(Boolean).join('_').replace(/[\\/:*?"<>|]/g, '_');
        const failed = () => window.alert('パース画像を保存できませんでした。');
        try {
            surface.toBlob(blob => {
                if (!blob) return failed();
                const link = document.createElement('a');
                link.download = name + '.png';
                link.href = URL.createObjectURL(blob);
                document.body.appendChild(link);
                link.click();
                link.remove();
                setTimeout(() => URL.revokeObjectURL(link.href), 30000);
            }, 'image/png');
        } catch { failed(); }
    });
})();
