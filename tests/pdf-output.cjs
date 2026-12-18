// 空壁の省略と、2列印刷の縮尺・長い設置表を仮の図面で確認する。
const assert=require('node:assert/strict');
const vm=require('node:vm');
const walls={},definitions={},loaded=[];
for(let i=0;i<50;i++){
    const id='wall'+i;
    walls[id]={title:id,widthCm:780,heightCm:450,json:null};
    definitions[id]={json:{objects:[{isWallOutline:true}]}};
}
definitions.wall1.json.objects.push({isFixture:true});
walls.wall2.json=JSON.stringify({objects:[{isArtwork:true}]});
walls.wall3={...walls.wall3,movableWallId:'m',json:{objects:[{isPin:true}]}};
const ctx=vm.createContext({
    document:{getElementById:()=>null}, MessageChannel, selectedFloorId:'a',currentViewMode:'floor',
    selectedWallInfo:{},configuredScale:1,FLOOR_PLANS:{a:{title:'A'}},floorPlanData:{a:{}},
    floorBackgroundImages:new Map(),wallPlanJsonData:walls,getVenueWallData:()=>definitions,
    captureCurrentCanvasState(){},getWallFloorId:()=>'a',isDiagramReady:()=>true,
    handleFloorSelectChange:async()=>{ctx.currentViewMode='floor';},cmToMm:n=>10*n,
    switchViewMode:async mode=>{ctx.currentViewMode=mode;if(mode==='wall')loaded.push(ctx.selectedWallInfo.id);},
    isHangingArtwork:()=>false,sculpturePedestalDescription:()=>null,
    canvas:{getObjects:()=>ctx.currentViewMode==='floor'?[{isArtwork:true,displayType:'floor',cmWidth:60,cmDepth:50,cmHeight:90}]:[{isWallOutline:true,width:780,height:450},{isFixture:true}]}
});
ctx.window=ctx;
vm.runInContext(require('node:fs').readFileSync('js/editor/pdf.js','utf8'),ctx);
const image={imgUrl:'example',sourceWidthPx:780,sourceHeightPx:450,multiplier:1,scale:1};
ctx.capturePdfFloor=()=>image;
ctx.pdfWallCaptureBounds=()=>({});
ctx.capturePdfWallImage=()=>image;
ctx.pdfWallArtworkPositions=(_,wall)=>wall.title==='wall2'
    ?Array.from({length:17},(_,i)=>({number:i+1,left:102,right:103,top:104,bottom:105})):[];
let html='';
const printWindow={document:{open(){},write(s){html=s;},close(){}}};
async function test(){
    assert(!ctx.pdfWallIsEmpty({json:'{'},{}));
    assert(!ctx.pdfWallIsEmpty({wallExhibition:{}},{}));
    assert(!ctx.pdfWallIsEmpty({},undefined));
    await ctx.renderCombinedPdf(printWindow);
    assert.deepEqual(loaded,['wall1','wall2','wall3']);
    assert(html.includes('column-count: 2'));
    assert(html.includes('@page detailSheets { size: A4 portrait; margin: 5mm 8mm; }'));
    assert(html.includes('.portrait-page { page: detailSheets; }'));
    assert(html.includes('.floor-layout-portrait { page: portrait; }'));
    assert(html.includes('.artwork-list td { width: 50%; padding: 1mm 2.5mm;'));
    assert(html.includes('A / wall1'));
    assert(html.includes('幅:600×奥:500×高:900 mm'));
    const buffer={width:100,height:100,toBlob:fn=>fn({})};
    ctx.canvas.toCanvasElement=()=>buffer;
    const result=await ctx.capturePdfImage({width:100,height:100},78,48,{URL:{createObjectURL:()=> 'blob:test'}});
    assert.equal(result.imgUrl,'blob:test');
    assert.equal(buffer.width,0);
    assert.equal(html.split('<td>105</td>').length-1,17);
    assert.equal(html.split('width:78mm;height:45mm').length-1,3);
    assert.equal(html.split('>1:100</span>').length-1,3);
    assert.equal(ctx.currentViewMode,'floor');
    console.log('PASS: 50 walls, 3 renders, 2 columns, 17 positions, 1:100, floor height, PNG buffer');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
