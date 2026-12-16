// 固定ライトとレールだけを階単位で共有する。初回は管理画面で明示的に登録する。
(() => {
    const versions = new Map();
    const pending = new Map();
    const conflicts = new Set();
    const running = new Set();
    const timers = new Map();
    let ready = false;
    let initialized = false;
    const button = document.getElementById('publishVenueLights');
    const status = document.getElementById('venueLightingStatus');
    const table = () => window.curatorSupabase.from('venue_lighting');
    const objects = id => (venueLightingData[id]?.objects || []).filter(isVenueEquipment)
        .map(obj => ({ ...obj, visible: true, lightOn: true }));
    window.hasPendingLighting = () => pending.size > 0;
    window.refreshLightingShareUi = () => {
        const id = selectedFloorId;
        const shared = versions.has(id);
        const failed = [...pending.keys()].filter(key => !running.has(key) && !timers.has(key));
        status.textContent = !window.CURATOR_TEAM ? '' : !ready ? '照明設備の共有を確認できません。端末の設定を使用中。'
            : conflicts.size ? '照明設備の更新競合。設定を確認し、再読み込みしてください。'
            : failed.length ? '照明設備が未共有です。再送してください。'
            : pending.size ? '照明設備を共有中'
            : shared ? 'この階の照明設備はチーム共通です。' : 'この階の照明設備は未共有です。';
        button.hidden = !ready || !canEditSharedVenue() || !isAdminMode || (shared && !failed.length);
        button.disabled = !!conflicts.size || running.size > 0;
        button.textContent = failed.length ? '未送信の照明設備を再送' : 'この階の照明設備を共有';
    };
    async function publish(id) {
        if (running.has(id) || conflicts.has(id) || !pending.has(id) || !canEditSharedVenue()) return;
        running.add(id);
        window.refreshLightingShareUi();
        try {
            while (pending.has(id)) {
                const equipment = pending.get(id);
                const version = versions.get(id);
                const team_id = window.CURATOR_TEAM.id;
                const query = version === undefined
                    ? table().insert({ team_id, floor_id: id, equipment })
                    : table().update({ equipment, revision: version + 1 })
                        .eq('team_id', team_id).eq('floor_id', id).eq('revision', version);
                const { data, error } = await query.select('revision').maybeSingle();
                if (error && error.code !== '23505') throw error;
                if (!data) { conflicts.add(id); return; }
                versions.set(id, data.revision);
                if (pending.get(id) === equipment) pending.delete(id);
                window.keepRecovery?.(id,pending.has(id) ? JSON.stringify({revision:data.revision,objects:pending.get(id)}) : null,'equipment');
            }
        } catch (error) { console.warn('照明設備の共有に失敗しました。', error); }
        finally { running.delete(id); window.refreshLightingShareUi(); }
    }
    window.retryLightingDraft = async (id,revision,equipment) => {
        if (!ready || !isAdminMode || !canEditSharedVenue() || pending.has(id) || running.has(id) ||
            !versions.has(id) || versions.get(id)!==revision || !Array.isArray(equipment) ||
            !equipment.every(o=>o && isVenueEquipment(o))) return false;
        pending.set(id,equipment);
        await publish(id);
        if (pending.has(id)) return false;
        venueLightingData[id]={objects:equipment};
        persistVenueLighting();
        if (selectedFloorId===id && currentViewMode==='floor') await switchViewMode('floor',true);
        return true;
    };
    window.flushSharedLighting = async () => {
        if (running.size || conflicts.size) return false;
        const ids = [...pending.keys()];
        for (const id of ids) {
            clearTimeout(timers.get(id));
            timers.delete(id);
            await publish(id);
        }
        return !pending.size && !running.size;
    };
    window.queueVenueLighting = id => {
        if (!ready || !isAdminMode || !canEditSharedVenue() || (!versions.has(id) && !pending.has(id))) return;
        pending.set(id, objects(id));
        if (versions.has(id)) window.keepRecovery?.(id,JSON.stringify({revision:versions.get(id),objects:pending.get(id)}),'equipment');
        clearTimeout(timers.get(id));
        timers.set(id, setTimeout(() => { timers.delete(id); publish(id); }, 500));
        window.refreshLightingShareUi();
    };
    button.addEventListener('click', () => {
        if (!ready || !canEditSharedVenue() || !isAdminMode || isTransitioning || isUndoRedoOperation) return;
        if (pending.size) { for (const id of pending.keys()) publish(id); return; }
        const id = selectedFloorId;
        if (versions.has(id)) return;
        const equipment = objects(id);
        if (!equipment.length) return alert('この階に共有できる固定ライトやレールがありません。');
        if (!confirm(FLOOR_PLANS[id].title + 'の照明設備' + equipment.length + '件をチーム共通にします。以後、この階の設備変更は全展覧会に反映されます。')) return;
        pending.set(id, equipment);
        publish(id);
    });
    // 起動時と展覧会を開く時だけ反映し、作業中の設備やスポットの位置を突然変更しない。
    window.refreshSharedLighting = async () => {
        if (!window.CURATOR_TEAM || pending.size) return;
        if (!initialized) {
            initialized = true;
            try {
                const saved = JSON.parse(editorStorage.getItem(lightingStorageKey()) || 'null');
                if (saved) venueLightingData = { ...venueLightingData, ...saved };
            } catch (error) { console.warn('照明設備の控えを読み込めません。', error); }
        }
        try {
            const { data, error } = await table().select('floor_id,equipment,revision')
                .eq('team_id', window.CURATOR_TEAM.id);
            if (error) throw error;
            if (pending.size) return;
            for (const row of data) {
                if (!Object.hasOwn(ALL_FLOOR_PLANS, row.floor_id) || !Array.isArray(row.equipment) ||
                    !row.equipment.every(obj => obj && isVenueEquipment(obj))) continue;
                versions.set(row.floor_id, row.revision);
                venueLightingData[row.floor_id] = { objects: row.equipment };
            }
            ready = true;
        } catch (error) {
            ready = false;
            console.warn('共有照明を取得できません。', error);
        }
        window.refreshLightingShareUi();
    };
})();
