// 実データに接続せず、共有保存・操作履歴・照明・印刷一覧の境界条件を確認する。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(__dirname + '/../js/editor/' + file + '.js', 'utf8');
const title = { value: 'A' };
const button = { addEventListener(event, handler) { this.click = handler; } };
const c = vm.createContext({
    console, setTimeout, clearTimeout, crypto: require('node:crypto').webcrypto,
    STORAGE_KEY:'draft', isHangingArtwork:()=>false,
    CURATOR_TEAM:{id:'T'}, CURATOR_USER:{id:'U'}, CURATOR_ROLE:'editor',
    isTransitioning:false, isUndoRedoOperation:false, addEventListener(){},
    isAdminMode:true, selectedFloorId:'lobby', ALL_FLOOR_PLANS:{lobby:{}, floor1:{}},
    FLOOR_PLANS:{lobby:{title:'Lobby'}}, venueLightingData:{}, lightingStorageKey:()=> 'key',
    editorStorage:{getItem(){}, setItem(){}}, alert(){}, confirm:()=>true,
    document:{getElementById:id=>({exhibitionTitle:title, publishVenueLights:button,venueLightingStatus:{}})[id]},
});
c.window = c;
const run = code => vm.runInContext(code,c);
let server = {id:'A',title:'A',updated_at:'v1',data:{}}, updates = [], lights = [], gate;
c.curatorSupabase = {from(table) {
    let payload,filters={};
    return {
        select(){return this}, eq(key,value){filters[key]=value;return this},
        order(){return {data:[structuredClone(server)]}},
        update(value){payload=value;return this},
        insert(value){payload=value;return this},
        then(resolve){resolve({data:structuredClone(lights)})},
        async maybeSingle(){
            if (table==='venue_lighting') {
                if(filters.revision!==lights[0].revision)return {data:null};
                Object.assign(lights[0],payload);
                return {data:lights[0]};
            }
            if (!filters.id) return {data:{id:payload.id,updated_at:'copy'}};
            if (gate) await gate;
            updates.push(filters.updated_at);
            if (filters.updated_at!==server.updated_at) return {data:null};
            server = {...server,...payload,updated_at:'s'+updates.length};
            return {data:{updated_at:server.updated_at}};
        }
    };
}};
const json = n => JSON.stringify({exhibitionTitle:'A',n});
const attach = () => {
    c.record = structuredClone(server);
    run("selectedExhibitionId='A';setCloudBaseline(record, JSON.stringify(record.data))");
};
async function test(){
    run(read('exhibition-storage'));
    attach();
    run("recoveredSnapshot={kind:'draft'}");
    c.queueCloudExhibitionSave(json(7));
    assert.equal(await c.flushCloudSave(),false);
    assert.equal(await c.saveExhibitionSnapshot(),undefined);
    assert.equal(updates.length,0);
    attach();
    c.queueCloudExhibitionSave(json(1));
    server.updated_at='v2';
    server.data={n:99};
    await c.refreshCloudExhibitions();
    assert.equal(await c.flushCloudSave(),false);
    assert.deepEqual(updates,['v1']);
    assert.equal(server.data.n,99);
    assert(run('cloudExhibitionConflict'));
    attach();
    let release;
    gate=new Promise(resolve=>release=resolve);
    c.queueCloudExhibitionSave(json(2));
    const first=c.flushCloudSave();
    c.queueCloudExhibitionSave(json(3));
    release();
    assert(await first);
    await c.flushCloudSave();
    assert.deepEqual(updates,['v1','v2','s2']);
    assert.equal(server.data.n,3);
    c.CURATOR_ROLE='guest';
    c.queueCloudExhibitionSave(json(4));
    await c.deleteExhibitionSnapshot();
    assert(!await c.saveExhibitionSnapshot());
    assert.equal(updates.length,3);
    c.getSerializedCanvasData=()=>json(4);
    const copy=await c.saveExhibitionSnapshot({saveAs:true,title:'B'});
    assert.notEqual(copy.id,'A');
    assert.equal(server.data.n,3);
    c.CURATOR_ROLE='editor';

    run(read('canvas-state'));
    c.getSerializedCanvasData=()=>json(3);
    c.saveLocalStorage=()=>{};
    c.historyStack=[json(1),json(2),json(3)];
    c.redoStack=[];
    c.applyStateData=async()=>{await gate;return true;};
    await Promise.all([c.undo(),c.undo(),c.redo()]);
    assert.equal(c.historyStack.length,2);
    assert.equal(c.redoStack.length,1);
    c.applyStateData=async()=>false;
    await c.undo();
    assert.equal(c.historyStack.length,2);
    assert.equal(c.isUndoRedoOperation,false);
    c.applyStateData=async()=>true;
    await c.redo();
    assert.equal(c.historyStack.length,3);

    run(read('lighting').split('const isVenueEquipment =')[1].split('const fixedLightSize')[0].replace(/^/,'isVenueEquipment ='));
    run(read('shared-lighting'));
    lights=[{floor_id:'lobby',revision:2,equipment:[{isLightRail:true,lightId:'r'}]}];
    c.venueLightingData.floor1={objects:[{isLightRail:true,lightId:'keep'}]};
    await c.refreshSharedLighting();
    assert.equal(c.venueLightingData.lobby.objects[0].lightId,'r');
    assert.equal(c.venueLightingData.floor1.objects[0].lightId,'keep');
    c.venueLightingData.lobby.objects.push({isLightObject:true,lightKind:'spot'},{isLightObject:true,lightKind:'fixed',lightOn:false});
    c.queueVenueLighting('lobby');
    await new Promise(resolve=>setTimeout(resolve,550));
    assert.equal(lights[0].revision,3);
    assert.equal(lights[0].equipment.length,2);
    assert(lights[0].equipment[1].lightOn);
    assert(!c.hasPendingLighting());
    c.persistVenueLighting=()=>{};
    c.currentViewMode='wall';
    const equipment=[{isLightRail:true,lightId:'retry'}];
    assert.equal(await c.retryLightingDraft('lobby',2,equipment),false);
    assert.equal(await c.retryLightingDraft('lobby',3,[{lightKind:'spot'}]),false);
    assert.equal(await c.retryLightingDraft('lobby',3,equipment),true);
    assert.equal(lights[0].revision,4);
    assert.equal(lights[0].equipment[0].lightId,'retry');

    const pdf=read('pdf');
    const collect=pdf.slice(pdf.indexOf('const linkedWorks'),pdf.indexOf('floorObjects.forEach(collectPdfItem)'));
    run('const artworkList=[],pinList=[],cmToMm=n=>10*n,sculpturePedestalDescription=()=>null;'+collect);
    const obj={isArtwork:true,displayType:'wall',artworkNumber:29,fixedWallArtworkId:'a'};
    for(const item of [obj,obj,{...obj,isFixture:true,fixedWallArtworkId:'b'},{...obj,visible:false,fixedWallArtworkId:'c'},
        {...obj,artworkNumber:30,fixedWallArtworkId:null},{isPin:true,pinLabel:'pin'}]) c.collectPdfItem({obj:item,floorTitle:'Wall'},0);
    assert.equal(run('artworkList.length'),2);
    assert.equal(run('pinList.length'),1);
    console.log('PASS: conflict, sequential saves, guest copy, undo/redo, lighting, PDF list');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
