// 実データを使わず、壁・作品・配置案・端末の控えを検証する。
const assert=require('node:assert/strict');
const vm=require('node:vm');
const read=name=>require('node:fs').readFileSync('js/editor/'+name+'.js','utf8');
const workspace={inert:false};
const ctx=vm.createContext({
    document:{getElementById:()=>({addEventListener(){},hidden:true}),querySelector:()=>workspace,addEventListener(){}},
    structuredClone,console:{warn(){},error(){}},alert(){},confirm:()=>true,
    fabric:{Point:class {constructor(x,y){Object.assign(this,{x,y});}}},
    isTransitioning:false,isUndoRedoOperation:false,exhibitionWriteBusy:false,isDiagramReady:()=>true,
    isGuestSession:()=>false,flushCloudSave:async()=>true,saveExhibitionSnapshot:async()=>false,
    selectedFloorId:'a',floorPlanData:{},wallPlanJsonData:{},isVenueFloor:()=>true
});
ctx.window=ctx;
const run=s=>vm.runInContext(s,ctx);
async function test(){
    run(read('layout-variants'));
    run(read('layout-protection'));
    const piece={isArtwork:true,artworkCatalogId:'art'};
    const raw=JSON.stringify({objects:[piece]});
    ctx.canvas={getObjects:()=>[piece]};
    ctx.floorPlanData.a={json:raw};
    ctx.wallPlanJsonData={w:{json:raw,heightCm:450},m:{movableWallId:'1'}};
    const walls=read('shared-walls');
    ctx.refreshArchivedWalls=()=>{};
    ctx.ready=true;
    ctx.currentWalls=()=>({});
    run(walls.slice(walls.indexOf('window.applyVenueWallsToPlans ='),walls.indexOf('window.prepareVenueWallPlan =')));
    ctx.applyVenueWallsToPlans();
    assert(ctx.wallPlanJsonData.m);
    assert.equal(ctx.archivedWallPlans.w.json,raw);
    const other={json:JSON.parse(raw)};
    run('layoutVariants')[0].layout={wallPlanJsonData:{a:other}};
    assert(ctx.preservePlacedArtworkImages({id:'art',artworkImage:'img',artworkImageRotation:90}));
    assert.equal(piece.artworkImage,'img');
    assert.equal(other.json.objects[0].artworkImageRotation,90);
    ctx.currentWalls=()=>({w:{heightCm:450}});
    ctx.applyVenueWallsToPlans();
    assert.equal(JSON.parse(ctx.wallPlanJsonData.w.json).objects[0].artworkImage,'img');
    assert(!ctx.archivedWallPlans.w);
    const shape={scaleX:1,scaleY:1,getCenterPoint:()=>({x:150,y:250}),set(v){Object.assign(this,v);},
        setPositionByOrigin(p){this.position=p;},setCoords(){}};
    const dim={...shape,isDimension:true,dimensionLengthPx:80},pin={...shape,isPin:true};
    ctx.rescaleWallContents([dim,pin,{isFixture:true},piece],{left:100,top:100,height:200},
        {left:0,top:0,height:400},1,400);
    assert.deepEqual([dim.position.x,dim.position.y,dim.scaleX,dim.dimensionLengthPx,pin.scaleX],[100,300,2,160,1]);
    ctx.refreshLayoutVariants=()=>{};
    let state='A';
    ctx.getSerializedCanvasData=()=>JSON.stringify({state});
    ctx.applyStateData=async json=>{state=JSON.parse(json).state;return true;};
    ctx.saveState=()=>{};
    assert.equal(await ctx.changeVariant(()=>{state='B';}),false);
    assert.equal(state,'A');
    assert.equal(workspace.inert,false);
    assert.equal(await ctx.changeVariant(()=>{state='C';throw Error();},false),false);
    assert.equal(state,'A');
    ctx.saveExhibitionSnapshot=async()=>true;
    assert(await ctx.changeVariant(()=>{state='B';}));
    assert.equal(state,'B');
    const rows=new Map();
    const store={put(row){rows.set(row.key,row);return {};},delete(key){rows.delete(key);return {};},
        get(key){const r={result:rows.get(key)};queueMicrotask(()=>r.onsuccess());return r;},
        index:()=>({getAll:scope=>({result:[...rows.values()].filter(r=>r.scope===scope)})})};
    ctx.indexedDB={open(){
        const r={result:{transaction(){const t={objectStore:()=>store};setImmediate(()=>t.oncomplete());return t;}}};
        queueMicrotask(()=>r.onsuccess());return r;
    }};
    Object.assign(ctx,{CURATOR_TEAM:{id:'t'},CURATOR_USER:{id:'u'},canEditSharedVenue:()=>true,
        selectedExhibitionId:'1',configuredScale:1});
    run(read('recovery'));
    await ctx.keepRecovery('1','first');
    const [old]=await ctx.recoveryList();
    await ctx.keepRecovery('1','second');
    await ctx.deleteRecovery(old);
    assert.equal((await ctx.recoveryList())[0].json,'second');
    assert(await ctx.backupBeforeScaleChange(2));
    assert.equal(rows.size,2);
    ctx.CURATOR_USER.id='other';
    assert.equal((await ctx.recoveryList()).length,0);
    ctx.canEditSharedVenue=()=>false;
    await ctx.keepRecovery('1','guest');
    assert.equal(rows.size,2);
    // 端末の控えを整理しても編集中の展覧会と設備は削除できない。
    const nodes=new Map();
    const element=()=>({children:[],replaceChildren(){this.children=[];},
        appendChild(child){this.children.push(child);},addEventListener(name,fn){this[name]=fn;}});
    ctx.document.createElement=element;
    ctx.document.getElementById=id=>{
        if (!nodes.has(id)) nodes.set(id,element());
        return nodes.get(id);
    };
    ctx.CURATOR_USER.id='u';
    ctx.canEditSharedVenue=()=>true;
    await ctx.keepRecovery('walls','{}','equipment');
    await ctx.keepRecovery('2','{"exhibitionTitle":"B"}');
    Object.assign(ctx,{Blob,cloudExhibitionCache:[],recoveryRows:await ctx.recoveryList(),
        recoveredSnapshot:null,dialogBusy:false,listLoading:false,updateDialogControls(){},
        refreshExhibitionDialogList(){},status:{}});
    const ui=read('exhibition-save-ui');
    run(ui.slice(ui.indexOf('const backupPanel ='),ui.indexOf('window.refreshExhibitionDialogList ='))+';renderBackups()');
    const buttons=nodes.get('localBackupList').children.flatMap(line=>line.children.filter(o=>o.click));
    assert.equal(buttons.length,1);
    ctx.confirm=()=>false;
    await buttons[0].click();
    assert.equal(rows.size,4);
    ctx.confirm=()=>true;
    await buttons[0].click();
    assert.equal(rows.size,3);
    assert(![...rows.values()].some(row=>row.id==='2'));
    console.log('PASS: wall archives, artwork images, scale, variant rollback, recovery isolation');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
