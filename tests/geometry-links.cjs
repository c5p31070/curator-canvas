// 第4段階の実寸・壁面リンク・スポット照射位置を、架空の図面で検証します。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = name => fs.readFileSync('js/editor/'+name+'.js','utf8');
const near = (actual, expected) => assert(Math.abs(actual-expected)<1e-7, actual+' != '+expected);
const set = function(values) { Object.assign(this,values); };
const ctx = vm.createContext({
    console, currentViewMode:'wall', selectedFloorId:'lobby', selectedWallInfo:{id:'w'},
    configuredScale:.5, wallPlanJsonData:{}, floorPlanData:{}, isUndoRedoOperation:false, isTransitioning:false,
    fabric:{ Point:class {constructor(x,y){this.x=x;this.y=y;}},
        util:{transformPoint:({x,y},[a,b,c,d,u,v])=>({x:a*x+c*y+u,y:b*x+d*y+v})}},
    cmToMm:x=>10*x, configureSculptureBase(){}, isHangingArtwork:()=>false,
    normalizeSculpturePedestal:p=>p, getArtworkCenterHeightCm:o=>o.artworkCenterHeightCm,
    canvas:{getObjects:()=>[small]}
});
ctx.window=ctx;
const run = code => vm.runInContext(code,ctx);
for(const [file,fn] of [['canvas-objects','updateArtworkHitArea'],['view','applyArtworkDimensions'],
    ['view','updateArtworkPlan'],['pdf','pdfWallArtworkPositions']]) {
    const src=read(file), start=src.indexOf('function '+fn+'(');
    assert(start>=0);
    run(src.slice(start,src.indexOf('\n}',start)+2));
}
run(read('fixed-wall-artwork'));
const lights=read('lighting');
run(lights.slice(lights.indexOf('const lightTargetPercent'),lights.indexOf('function refreshLightTargetPoint')));

// 高さ80mmの作品を4mの壁の中央に配置。旧版の最小6pxも実寸に戻す。
const body={set,height:6,calcTransformMatrix:()=>[1,0,0,1,100,100]};
const small={isArtwork:true,displayType:'wall',cmWidth:30,cmHeight:8,cmDepth:2,
    item:i=>i===0?body:null,set,setCoords(){}};
ctx.applyArtworkDimensions(small,.5);
assert.equal(body.height,4);
assert.equal(small.padding,2);
const frame={isWallOutline:true,width:200,height:200,top:0,left:0,scaleX:1,scaleY:1};
const pos=ctx.pdfWallArtworkPositions(frame,{widthCm:400,heightCm:400})[0];
assert.equal(pos.top,1960);
assert.equal(pos.bottom,1960);
ctx.currentViewMode='floor';
ctx.applyArtworkDimensions(small,.5);
assert.equal(body.height,1);
assert.equal(small.cmDepth,2);

// 表示上の最低厚みと、実寸・当たり判定の高さを分けて確認する。
{
    const ui={currentViewMode:'floor',getArtworkAppearance:()=>({text:'#000'})};
    ui.window=ui;
    vm.runInNewContext(read('artwork-numbers'),ui);
    ui.getArtworkNumber=()=>1;
    for (const displayType of ['wall','hanging-panel','floor','sculpture']) {
        const rect={type:'rect',width:40,height:1,getCenterPoint:()=>({x:0,y:0}),_renderPaintInOrder(){}};
        const label={set,width:20,height:10,initDimensions(){}};
        const work={...small,displayType,item:i=>i?label:rect};
        ui.refreshArtworkNumberLabel(work);
        if (['wall','hanging-panel'].includes(displayType)) {
            let painted;
            const draw={beginPath(){},rect(x,y,w,h){painted=h;}};
            rect._render(draw);
            assert.equal(painted,8);
            near(label.scaleY,.64);
            assert.equal(work.height,1);
            assert.equal(rect.height,1);
            rect.height=12;
            rect._render(draw);
            assert.equal(painted,12);
        } else assert.equal(rect._render,undefined);
    }
}

const link = id => ({isArtwork:true,displayType:'wall',fixedWallId:'w',fixedWallArtworkId:id,
    cmWidth:40,cmHeight:80,cmDepth:4,artworkCenterHeightCm:150});
const wall = ctx.wallPlanJsonData.w = {widthCm:400,heightCm:400,json:JSON.stringify({objects:[
    frame,{...link('a'),left:50,top:125,angle:90},{...link('b'),left:90,top:125}
]})};
const contents = obj => JSON.parse(obj.json).objects;
let axis={id:'w',start:{x:0,z:0},end:{x:200,z:0},faceSide:1};
ctx.getFixedWallSegments=()=>[axis];
const group={type:'activeSelection',left:20,top:16,set,getObjects:()=>[a,b]};
function work(id,x) {
    const rect={width:20,height:2,calcTransformMatrix:()=>[1,0,0,1,x+group.left,group.top+2]};
    return {...link(id),item:()=>rect,getCenterPoint:()=>({x:x+group.left,y:group.top+2})};
}
const a=work('a',50), b=work('b',90);
const initial={left:0,top:0};
ctx.snapArtworkToFixedWall(group);
ctx.limitArtworkDrag(group,initial);
assert.equal(group.top,0);
ctx.commitFixedWallArtwork(group);
near(contents(wall)[1].left,70);
near(contents(wall)[2].left,110);
assert.equal(a.fixedWallArtworkId,'a');
group.left=180;
ctx.limitArtworkDrag(group,initial);
assert.equal(group.left,100);
group.left=-48;
assert.equal(ctx.planPreciseFloorMove(a,-1,0),false);
group.left=0;
axis={...axis,end:{x:120,z:160}};
const step=ctx.wallArrowStep(a,.5,0);
near(step.dx,.3); near(step.dy,.4);
near(Math.hypot(step.dx,step.dy),.5);
wall.movableWallId='m';
ctx.getMovableWallSegment=()=>({...axis,faceSide:-1});
near(ctx.wallArrowStep(a,0,-.05).dy,-.04);
delete wall.movableWallId;
axis={...axis,end:{x:200,z:0}};
a.artworkName='作品';a.description='注意';a.cmWidth=60;
ctx.syncLinkedArtworkDetails(a);
assert.equal(contents(wall)[1].cmWidth,60);
assert.equal(contents(wall)[1].angle,90);
assert.equal(contents(wall)[2].cmWidth,40);

// 90度回転した壁面作品の右端は中央より30cm下。奥行き4cmに壁との間隔1cmを加える。
const hit=ctx.artworkLightDestination({lightAimMode:'artwork-point',lightTargetXPercent:100,lightTargetYPercent:50},a);
near(hit.point.x,50);near(hit.point.y,2.5);near(hit.height,120);
const box={displayType:'floor',cmDepth:100,cmHeight:80,item:()=>({width:50,calcTransformMatrix:()=>[1,0,0,1,50,100]})};
const aim=ctx.artworkLightDestination({lightAimMode:'artwork'},box);
near(aim.point.y,125);near(aim.height,40);
const sculpture={...box,displayType:'sculpture',sculpturePedestal:{workWidthCm:20,workDepthCm:30,baseHeightCm:5,columnHeightCm:80,workHeightCm:40}};
const spot=ctx.artworkLightDestination({},sculpture);
near(spot.point.y,107.5);near(spot.height,105);

ctx.currentViewMode='wall';
const floor=ctx.floorPlanData.lobby={json:JSON.stringify({objects:[
    {...link('a'),crowdLinkId:'c',lightingTargetId:'t',angle:180},link('b'),
    {isCrowdCircle:true,crowdLinkId:'c'},{isLightObject:true,lightAimTargetId:'t'}]})};
a.description='変更';
ctx.syncLinkedArtworkDetails(a);
assert.equal(contents(floor)[0].description,'変更');
assert.equal(contents(floor)[0].angle,180);
ctx.removeFixedWallArtwork(a);
assert.equal(contents(floor).length,2);
assert.equal(contents(floor)[0].fixedWallArtworkId,'b');
assert.equal(contents(floor)[1].lightAimMode,'free');
assert.equal(ctx.floorPlanJsonData,floor.json);
ctx.removeFixedWallArtwork(b,true);
assert.equal(contents(floor)[0].fixedWallArtworkId,null);
// 壁面から平面に戻すときの左右、壁の端、連動対象外の作品を確認。
const elevation={...link('a'),left:204,top:1,set,
    item(){return {width:20,height:40,calcTransformMatrix:()=>[1,0,0,1,this.left,this.top]};}};
ctx.canvas.getObjects=()=>[frame,elevation];
ctx.limitArtworkDrag(elevation);
assert.equal(elevation.left,190);
assert.equal(elevation.top,20);
floor.json=JSON.stringify({objects:[{...link('a'),left:40,top:12},{...link('b'),left:60,top:5}]});
ctx.syncFixedWallArtworkPosition({target:elevation,action:'drag'});
near(contents(floor)[0].left,190);
near(contents(floor)[0].top,12);
wall.movableWallId='m';
ctx.syncFixedWallArtworkPosition({target:elevation,action:'drag'});
near(contents(floor)[0].left,10);
near(contents(floor)[1].left,60);
elevation.left=189.995;
ctx.syncFixedWallArtworkPosition({target:elevation,action:'drag'});
near(contents(floor)[0].left,10.005);
delete wall.movableWallId;
ctx.currentViewMode='floor';
ctx.removeFixedWallArtwork(a);
assert.equal(contents(wall)[1].fixedWallArtworkId,'b');
assert.equal(ctx.configuredScale,.5);
console.log('PASS: dimensions, PDF, multi-drag, wall limits, diagonal steps, linked edits/deletion, spotlight targets');
