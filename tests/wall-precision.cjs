// 図面の縮尺とは独立した画面上の吸着距離と移動壁の追従を検証する。
const assert=require('node:assert/strict');
const vm=require('node:vm');
const read=name=>require('fs').readFileSync('js/editor/'+name+'.js','utf8');
let zoom=1, objects=[];
const ctx=vm.createContext({
    console, currentViewMode:'floor', selectedFloorId:'lobby', configuredScale:.5,
    wallPlanJsonData:{front:{movableWallId:'m'},back:{movableWallId:'m'}},
    getFixedWallSegments:()=>[{id:'fixed',start:{x:0,z:0},end:{x:400,z:0},faceSide:1}],
    getWallCollisionScore:()=>0,isHangingArtwork:()=>false,isWallDataLoaded:true,
    fabric:{Point:class {constructor(x,y){this.x=x;this.y=y;}}},
    alert(){},canvas:{getWidth:()=>1000,lowerCanvasEl:{getBoundingClientRect:()=>({width:1000*zoom})},getObjects:()=>objects}
});
ctx.window=ctx;
const run=s=>vm.runInContext(s,ctx);
run(read('fixed-wall-artwork'));
const m=read('movable-walls');
run(m.slice(m.indexOf('const faceDefinitions'),m.indexOf('const linkedFaces')));
run(m.slice(m.indexOf('const faceCache'),m.indexOf('function updateWall()')));
run('const artworkSnaps=new WeakMap(),canEdit=()=>true;'+m.slice(m.indexOf('function artworkSurfaces'),m.indexOf('function bodyCorners')));
const interaction=read('interaction');
// 公募展の固定位置では、斜めの衝突時にも長手方向の軸を外れない。
{
    const scope=vm.createContext({isPublicFloor:id=>id==='public', canEdit:()=>true,
        getWallCollisionScore:o=>o.left>15 ? 1 : 0});
    scope.window=scope;
    vm.runInContext(m.slice(m.indexOf('const slidesOnSlot'),m.indexOf('window.configureMovableWall =')),scope);
    const begin=interaction.indexOf('function slideObjectAlongWall');
    vm.runInContext(interaction.slice(begin,interaction.indexOf('\n}',begin)+2),scope);
    const origin={left:10,top:20};
    const wall={isMovableWall:true,movableWallSlotId:'S',movableFloorId:'public',
        set(p){Object.assign(this,p)},setCoords(){}};
    for(const [angle,x,y] of [[0,30,20],[90,10,30],[45,25,35]]) {
        wall.set({angle,left:30,top:30});
        assert.ok(scope.constrainSlotWallDrag(wall,origin));
        assert.ok(Math.hypot(wall.left-x,wall.top-y)<1e-8);
    }
    scope.slideObjectAlongWall(wall,origin,{left:25,top:35},0,true);
    assert.ok(wall.left<=15 && wall.left>14.98 && Math.abs(wall.top-wall.left-10)<1e-8);
    wall.placementLocked=true;
    assert.equal(scope.constrainSlotWallDrag(wall,origin),false);
    wall.placementLocked=false;
    wall.movableFloorId='lobby';
    assert.equal(scope.constrainSlotWallDrag(wall,origin),false);
}
run(interaction.slice(interaction.indexOf('function snapObjectToFloorWall'),interaction.indexOf('function slideObjectAlongWall')));
const shape=(width,height,left,top)=>({
    left,top,angle:0,item:()=>({width,height}),getCenterPoint(){return {x:this.left,y:this.top};},
    set(k,v){if(typeof k==='string')this[k]=v;else Object.assign(this,k);},
    setCoords(){},setPositionByOrigin(p){this.left=p.x;this.top=p.y;}
});
const piece=gap=>({...shape(20,4,100,2.75+gap/zoom),isArtwork:true,displayType:'wall'});
const wall={...shape(400,10,200,-5),isMovableWall:true,movableWallId:'m',movableFrontId:'front',movableBackId:'back'};
objects=[wall];
for (zoom of [.5,1,2,4]) {
    const limits=[];
    for(const fn of [ctx.snapArtworkToFixedWall,ctx.snapArtworkToMovableWall,ctx.snapObjectToFloorWall]){
        ctx.getWallCollisionScore=fn===ctx.snapObjectToFloorWall ? o=>Number(o.top<=2.75) : ()=>0;
        let gap=0;
        while(gap<60 && fn(piece(gap+1))) gap++;
        limits.push(gap);
    }
    assert.deepEqual(limits,[20,14,14]);
}
zoom=1;
ctx.getWallCollisionScore=()=>0;
const near=(a,b)=>assert(Math.abs(a-b)<1e-7,a+' != '+b);
const attached=piece(5);
assert(ctx.snapArtworkToFixedWall(attached));
attached.top=2.75+23;
assert(ctx.snapArtworkToFixedWall(attached));
attached.top=2.75+27;
assert(!ctx.snapArtworkToFixedWall(attached));
const diagonal=piece(0);
ctx.getFixedWallSegments=()=>[{id:'diagonal',start:{x:0,z:0},end:{x:300,z:300},faceSide:1}];
diagonal.top=110;
assert(ctx.snapArtworkToFixedWall(diagonal));
near(diagonal.angle,45);
near((diagonal.top-diagonal.left)/Math.SQRT2,2.75);

// 前後・左右の壁で、壁面図の左端から1/4のところに連動作品を設定。
Object.assign(wall,{movableLeftId:'left',movableRightId:'right',cmWidth:800,cmDepth:20});
wall.item=()=>({width:wall.cmWidth*.5,height:wall.cmDepth*.5});
for(const [index,id] of ['front','back','left','right'].entries()){
    const widthCm=index<2?800:20;
    const width=widthCm*.5;
    const work={isArtwork:true,fixedWallArtworkId:id,artworkNumber:10+index,
        left:100+width/4,cmWidth:index<2?40:6,cmHeight:50};
    ctx.wallPlanJsonData[id]={movableWallId:'m',widthCm,json:JSON.stringify({objects:[
        {isWallOutline:true,width,left:100},work]})};
    objects.push({...piece(0),fixedWallId:id,fixedWallArtworkId:id,artworkNumber:10+index});
}
const original=JSON.stringify(ctx.wallPlanJsonData);
const perspective=read('perspective');
const lighting=read('lighting');
run(lighting.slice(lighting.indexOf('function wallSurfacePoint'),lighting.indexOf('function exhibitSurfacePoint')));
run('const scale=.5,inCm=p=>({x:p.x/scale,z:p.z/scale}),objectPoint=([a,b,c,d,x,y],u,v)=>({x:x+a*u+c*v,y:y+b*u+d*v});'+
    perspective.slice(perspective.indexOf('const corners = object =>'),perspective.indexOf('const box = (points'))+
    'window.wallCorners=corners;');
assert(ctx.canResizeFaces(wall,{width:600,depth:20}));
assert(!ctx.canResizeFaces(wall,{width:70,depth:20}));
assert(!ctx.canResizeFaces(wall,{width:800,depth:10}));
wall.left=400;wall.top=300;
for(const angle of [0,45,90,180,270,315,360,0]){
    wall.angle=angle;
    ctx.followMovableWall(wall);
    const r=angle*Math.PI/180, c=Math.cos(r), s=Math.sin(r);
    const corners=ctx.wallCorners({...wall,item:()=>({...wall.item(0),calcTransformMatrix:()=>[c,s,-s,c,wall.left,wall.top]})});
    for(const [index,obj] of objects.slice(1).entries()){
        const axis=ctx.linkedWallAxis(obj.fixedWallId);
        const point=obj.getCenterPoint();
        near(axis.along(point),axis.len/4);
        near((point.y-axis.start.z)*axis.tx-(point.x-axis.start.x)*axis.ty,2.75);
        near(Math.cos(obj.angle*Math.PI/180),axis.tx);
        near(Math.sin(obj.angle*Math.PI/180),axis.ty);
        const side=['front','right','back','left'].indexOf(obj.fixedWallId);
        const a=corners[(side+1)%4],b=corners[side];
        const len=Math.hypot(b.x-a.x,b.z-a.z);
        const hit=ctx.wallSurfacePoint(a,{x:(b.x-a.x)/len,z:(b.z-a.z)/len},1,len/4,150,0,0,0,0);
        near(hit[0]*.5,point.x+axis.ty*2.75);
        near(hit[2]*.5,point.y-axis.tx*2.75);
        near(hit[1],150);
        assert.equal(obj.artworkNumber,10+index);
    }
}
near(objects[1].left,500);
near(objects[1].top,292.25);
wall.cmWidth=600;
ctx.followMovableWall(wall);
near(objects[1].left,475);
assert.equal(JSON.stringify(ctx.wallPlanJsonData),original);
// 斜めの作品の外接矩形の空白と、本体上の黒い点を区別する。
run(interaction.slice(interaction.indexOf('let wallCollisionPixels'),interaction.indexOf('function checkCollisionWithWall')));
const pixels=new Uint8ClampedArray(100*100*4);
ctx.wallCtx={getImageData:()=>({data:pixels})};
ctx.wallCanvas={width:100,height:100};
Object.assign(ctx.canvas,{width:100,height:100,on(){}});
const k=Math.SQRT1_2;
const tilted={isArtwork:true,angle:45,getBoundingRect:()=>({left:30,top:30,width:40,height:40}),
    item:()=>({width:52,height:4,calcTransformMatrix:()=>[k,k,-k,k,50,50]})};
pixels[(33*100+67)*4+3]=255;
assert.equal(ctx.getWallCollisionScore(tilted),0);
pixels[(50*100+50)*4+3]=255;
assert(ctx.getWallCollisionScore(tilted)>0);

// 実寸と倍率が異なる壁で画面上の辺の中点と印刷用の4方向の距離を照合する。
ctx.document={addEventListener(){}};
ctx.fabric.util={transformPoint:(p,[a,b,c,d,x,y])=>({x:x+a*p.x+c*p.y,y:y+b*p.x+d*p.y})};
ctx.cmToMm=n=>n*10;
ctx.selectedWallInfo={widthCm:600,heightCm:450};
run(read('artwork-wall-distances'));
const pdf=read('pdf');
run(pdf.slice(pdf.indexOf('function pdfWallArtworkPositions'),pdf.indexOf('function createPdfScaleMarkup')));
for(const scale of [.25,.5,1.5]) for(const deg of [0,30,45,90,135,180,270,315]){
    const r=deg*Math.PI/180, a=Math.cos(r), b=Math.sin(r);
    const frame={left:35,top:80,width:600*scale,height:450*scale};
    const item={isArtwork:true,artworkNumber:11,item:()=>({width:120*scale,height:80*scale,
        calcTransformMatrix:()=>[a,b,-b,a,35+200*scale,80+300*scale]})};
    objects=[item];
    const [row]=ctx.pdfWallArtworkPositions(frame,ctx.selectedWallInfo);
    const guides=ctx.wallDistanceGeometry(item,frame).guides;
    ['top','right','bottom','left'].forEach((side,i)=>near(row[side],Number((guides[i].cm*10).toFixed(1))));
    if (!deg) assert.deepEqual([row.left,row.right,row.top,row.bottom],[1400,3400,2600,1100]);
}
console.log('PASS: zoom 50–400%, snap/release, diagonal contact, four faces, resize, IDs, 24 PDF/ruler comparisons');
