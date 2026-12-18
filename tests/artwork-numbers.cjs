// 履歴と全配置案での番号の予約、欠番整理、キャンセル時のデータ保護を検証する。
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const art = n => ({isArtwork:true,artworkCatalogId:'id'+n,artworkNumber:n,
    cmWidth:120,cmDepth:5,left:125,objects:[{}, {text:'No.'+n}]});
const plan = (...objects) => ({json:JSON.stringify({objects})});
const a = {id:'A',layout:{floorPlanData:{lobby:plan(art(2))}}};
const b = {id:'B',layout:{wallPlanJsonData:{wall:plan(art(3))},archivedWallPlans:{old:plan(art(4))}}};
const ctx = vm.createContext({
    savedArtworkCatalog:[1,2,7].map(n=>({id:'id'+n,artworkNumber:n})),
    selectedLayoutVariantId:'A',layoutVariants:[a,b],canvas:{getObjects:()=>[]},
    floorPlanData:{lobby:plan(art(1),art(7))},wallPlanJsonData:{w:plan(art(7))},
    archivedWallPlans:{},selectedFloorId:'lobby',scale:.5
});
ctx.window=ctx;
vm.runInContext(fs.readFileSync('js/editor/artwork-numbers.js','utf8'),ctx);
assert.equal(ctx.nextArtworkNumber(),5); // 2は図面から消しても履歴がある
ctx.savedArtworkCatalog.splice(1,1);
assert.equal(ctx.nextArtworkNumber(),2); // 現在案の古いコピーは無視
ctx.canvas.getObjects=()=>[art(2)];
assert.equal(ctx.nextArtworkNumber(),5); // 他案と保留壁が3と4を予約
ctx.canvas.getObjects=()=>[];
const snapshot=JSON.stringify({scale:.5,selectedFloorId:'lobby',floorPlanData:ctx.floorPlanData,
    floorPlanJsonData:ctx.floorPlanData.lobby.json,wallPlanJsonData:ctx.wallPlanJsonData,
    layoutVariants:[{id:'A',layout:{floorPlanData:ctx.floorPlanData}},b],savedArtworkCatalog:ctx.savedArtworkCatalog});
const {changes,data}=ctx.prepareArtworkRenumbering(snapshot);
assert.deepEqual(structuredClone([...changes]),[[3,2],[4,3],[7,4]]);
assert.equal(ctx.savedArtworkCatalog[1].artworkNumber,7);
assert.equal(ctx.floorPlanData.lobby.json,plan(art(1),art(7)).json);
assert.equal(data.scale,.5);
assert.equal(data.floorPlanJsonData,plan(art(1),{...art(7),artworkNumber:4,objects:[{},{text:'No.4'}]}).json);
assert.equal(data.layoutVariants[0].layout.floorPlanData.lobby.json,data.floorPlanJsonData);
assert.equal(JSON.parse(data.wallPlanJsonData.w.json).objects[0].artworkNumber,4);
assert.equal(JSON.parse(data.layoutVariants[1].layout.archivedWallPlans.old.json).objects[0].artworkNumber,3);
assert.equal(data.savedArtworkCatalog[1].artworkNumber,4);
assert.equal(ctx.prepareArtworkRenumbering(JSON.stringify(data)).changes.size,0);
data.savedArtworkCatalog.push({id:'other',artworkNumber:4});
assert.throws(()=>ctx.prepareArtworkRenumbering(JSON.stringify(data)),/重複/);
console.log('PASS: artwork number reuse, variants, archives, linked labels, duplicate protection');
// 表示中の階はキャンバスを優先。別案や保留中の壁は配置済みに数えない。
ctx.currentViewMode='floor';
ctx.canvas.getObjects=()=>[art(2),{...art(8),isFixture:true}];
ctx.floorPlanData.upper=plan(art(5));
ctx.archivedWallPlans.old=plan(art(9));
assert.deepEqual([...ctx.placedArtworkIds()].sort(),['id2','id5','id7']);
const history=JSON.parse(snapshot);
history.savedArtworkCatalog=[];
history.wallPlanJsonData.w=plan({...art(7),artworkName:'履歴から削除した作品'});
assert.equal(ctx.prepareArtworkRenumbering(JSON.stringify(history)).names.get(7),'履歴から削除した作品');
