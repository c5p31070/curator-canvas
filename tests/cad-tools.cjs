// 第2段階の編集操作を、実データやサーバーに接続せず検証する。
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const read = name => fs.readFileSync('js/editor/'+name+'.js','utf8');
const scripts = [...fs.readFileSync('editor.html','utf8').matchAll(/src="(js\/[^"]+\.js)"/g)]
    .map(m=>m[1]).filter(f=>!f.includes('vendor'));
assert(scripts.includes('js/editor/cad-tools.js'));
new vm.Script(scripts.map(f=>fs.readFileSync(f,'utf8')).join('\n;\n'));
const element = () => ({addEventListener(k,f){this[k]=f;},querySelectorAll(){return [];}});
const fields = [...'左右上下'].map(edge=>({...element(),dataset:{edge}}));
const panel = {...element(),querySelectorAll:q=>q==='[data-edge]'?fields:[]};
const nodes = {cadTools:panel};
let items=[], objects=[], saves=0;
const ctx = vm.createContext({
    ...element(),console,document:{...element(),getElementById:id=>nodes[id]??=element(),querySelector:q=>q.includes('dialog')?null:element()},
    canvas:{on(){},getObjects:()=>objects,getActiveObjects:()=>items,getActiveObject:()=>items[0],
        discardActiveObject(){items=[];},setActiveObject(o){items=o.list||[o];},requestRenderAll(){},
        getWidth:()=>500,lowerCanvasEl:{getBoundingClientRect:()=>({width:250})},add:o=>objects.push(o)},
    fabric:{ActiveSelection:class{constructor(list){this.list=list;}},Point:class{constructor(x,y){Object.assign(this,{x,y});}},
        util:{transformPoint:({x,y},[a,b,c,d,u,v])=>({x:a*x+c*y+u,y:b*x+d*y+v}),
        enlivenObjects:(arr,cb)=>cb(arr.map(data=>Object.assign(pin(0),data)))}},
    currentViewMode:'floor',configuredScale:0.25,isDiagramReady:()=>true,isTransitioning:false,isUndoRedoOperation:false,
    isMeasuringMode:false,isDimensionDrawingMode:false,selectedFloorId:'L',selectedExhibitionId:'id',activeVenueId:'special',
    getWallCollisionScore:()=>0,saveState:()=>saves++,cmToMm:x=>10*x,mmToCm:x=>x/10,getCustomProperties:()=>[],
    getSelection:()=>null,updateArtworkHeightFromWall(){},wallPlanJsonData:{},floorPlanData:{}
});
ctx.window=ctx;
ctx.savedArtworkCatalog=[];
vm.runInContext(read('view').match(/function updateArtworkPlan\([\s\S]*?\n}/)[0],ctx);
vm.runInContext(read('dimensions').match(/function getDimensionScale\(\)[\s\S]*?\n}/)[0],ctx);
for(const file of ['artwork-wall-distances','fixed-wall-artwork','cad-tools']) vm.runInContext(read(file),ctx);
const key=(key,opts={})=>ctx.keydown({key,target:{},preventDefault(){},...opts});
const click=cad=>panel.click({target:{closest:()=>({dataset:{cad}})}});
function pin(left,width=10){return {left,top:20,isPin:true,width,set(p){Object.assign(this,p);},setCoords(){},
    getBoundingRect(){return {...this,height:10};},toObject(){return {...this};}};}
const state=read('canvas-state');
vm.runInContext(state.match(/function getCustomProperties\(\)[\s\S]*?\n}/)[0],ctx);
assert(ctx.getCustomProperties().includes('placementLocked'));
Object.assign(ctx,{applyFixtureEditability(){},applyWallOutlineLock(){},configureCrowdCircle(){}});
vm.runInContext(state.slice(state.indexOf('function restoreCustomProperties()')),ctx);
objects=[Object.assign(pin(10),{placementLocked:true}),pin(20)];
ctx.restoreCustomProperties();
assert(objects[0].lockMovementY && !objects[0].hasControls);
assert(!objects[1].lockMovementY);
const p=pin(10);
items=[p];
key('ArrowRight');assert.equal(p.left,10.025);
key('ArrowDown',{shiftKey:true});assert.equal(p.top,20.25);
key('ArrowLeft',{isComposing:true});key('ArrowLeft',{target:{closest:()=>true}});
ctx.CURATOR_ROLE='viewer';key('ArrowLeft');ctx.CURATOR_ROLE='editor';
assert.equal(saves,2);
click('lock');key('ArrowLeft');assert(p.lockMovementX);assert.equal(p.left,10.025);
click('lock');assert(!p.placementLocked);
items=[pin(0),pin(20,20),pin(90)];
click('spaceX');assert.equal(items[1].left,40);
click('right');assert.equal(items[1].left,80);
const wall={isWallOutline:true,left:10,top:10,width:1000,height:900,scaleX:1,scaleY:1};
ctx.currentViewMode='wall';ctx.selectedWallInfo={widthCm:500,heightCm:450,id:'w'};
const art={...pin(210),isArtwork:true,top:210,item(){return {width:100,height:60,calcTransformMatrix:()=>[0,1,-1,0,this.left,this.top]};}};
items=[art];objects=[wall,art];
fields[0].value='500';fields[0].change();assert.equal(art.left,140);
assert.equal(fields[1].value,4200);
fields[3].value='100';fields[3].change();assert.equal(art.top,840);
key('ArrowRight');assert.equal(art.left,140.2);
fields[0].value='5100';fields[0].change();assert.equal(art.left,140.2);
ctx.currentViewMode='floor';
Object.assign(art,{fixedWallArtworkId:'a',fixedWallId:'w',displayType:'wall',getCenterPoint(){return {x:this.left,y:this.top};}});
ctx.wallPlanJsonData.w={json:JSON.stringify({objects:[art]})};
click('lock');
assert.equal(JSON.parse(ctx.wallPlanJsonData.w.json).objects[0].placementLocked,true);
click('lock');
ctx.getFixedWallSegments=()=>[{id:'w',start:{x:0,z:840},end:{x:500,z:840}}];
key('ArrowDown');assert.equal(art.top,840);
items=[pin(10)];objects=items.slice();
key('d',{ctrlKey:true});
setImmediate(()=>{
    assert.equal(objects.length,2);assert.equal(objects[1].left,42);assert.equal(objects[0].left,10);
    assert.equal(ctx.isUndoRedoOperation,false);
    console.log('PASS: scripts, mm, IME, viewer, lock, spacing, alignment, rotated distances, rollback, duplicate');
});
