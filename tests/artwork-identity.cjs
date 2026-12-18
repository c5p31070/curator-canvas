// 同名作品、旧形式の番号、破損した別案、保留中の壁面の画像を架空のデータで確認。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const warning = {};
const canvasObjects = [];
const c = vm.createContext({
    console:{warn(){}}, crypto:require('node:crypto').webcrypto, structuredClone,
    document:{getElementById:id=>id==='artworkNumberWarning'?warning:{addEventListener(){}}},
    canvas:{getObjects:()=>canvasObjects}, floorPlanData:{}, selectedFloorId:'a',
    floorPlanJsonData:null, wallPlanJsonData:{}, archivedWallPlans:{},
    layoutVariants:[], selectedLayoutVariantId:'one', savedArtworkCatalog:[],
    refreshArtworkCatalog(){}, isHangingArtwork:()=>false, getArtworkCenterHeightCm:()=>null,
    normalizeSculpturePedestal:()=>null, artworkImageSource:o=>o.artworkImage || '',
    artworkImageRotation:o=>o.artworkImageRotation || 0
});
c.window=c;
const read=name=>fs.readFileSync('js/editor/'+name+'.js','utf8');
const run=source=>vm.runInContext(source,c);
run(read('artwork-numbers'));
run(read('layout-protection'));
const view=read('view');
run(view.slice(view.indexOf('function findArtworkCatalogReference'),view.indexOf('window.repairArtworkHeightLinks')));
const ui=read('ui-objects');
run(ui.slice(ui.indexOf('function upsertArtworkCatalogEntry'),ui.indexOf('function initializeObjectControlsUi')));
const base={name:'無題',displayType:'wall',cmWidth:60,cmHeight:90,cmDepth:5};
const original={...base,artworkNumber:8,id:'old',description:'注意',artworkImage:'image'};
c.savedArtworkCatalog.push({...original});
const id=c.upsertArtworkCatalogEntry({...base,description:'',artworkImage:''});
assert.notEqual(id,'old');
assert.equal(c.savedArtworkCatalog[1].artworkNumber,1);
assert.deepEqual(c.savedArtworkCatalog[0],original);
const work={...base,isArtwork:true,artworkName:base.name,artworkNumber:8};
assert.equal(c.getArtworkNumber({...work}),8);
assert.equal(c.getArtworkNumber({...work,artworkNumber:17}),17);
assert.equal(c.findArtworkCatalogReference({...work,artworkCatalogId:'removed'}),null);
const raw='{"objects":[{"artworkNumber":43,';
const broken={wallPlanJsonData:{w:{json:raw}}};
c.layoutVariants.push({id:'two',name:'案B',layout:broken});
assert.equal(c.nextArtworkNumber(),44);
assert.match(warning.textContent,/案B/);
assert.throws(()=>c.checkArtworkLayout(broken));
assert.equal(broken.wallPlanJsonData.w.json,raw);
const placed={...work,artworkCatalogId:'old'};
const archived={json:JSON.stringify({objects:[placed,{...work,artworkCatalogId:id}]})};
c.archivedWallPlans.w=archived;
const update={id:'old',artworkImage:'new',artworkImageRotation:90};
assert.equal(c.syncPlacedArtworkImages(update,true),false);
assert.equal(JSON.parse(archived.json).objects[0].artworkImage,undefined);
c.layoutVariants=[];
assert.equal(c.nextArtworkNumber(),2);
assert(warning.hidden);
assert(c.syncPlacedArtworkImages(update,true));
const [first,second]=JSON.parse(archived.json).objects;
assert.equal(first.artworkImage,'new');
assert.equal(first.artworkImageRotation,90);
assert.equal(second.artworkImage,undefined);
assert(c.syncPlacedArtworkImages({...update,artworkImage:'',artworkImageRotation:0},true));
assert.equal(JSON.parse(archived.json).objects[0].artworkImage,'');
c.archivedWallPlans={};
c.savedArtworkCatalog=[];
c.floorPlanData.a={json:JSON.stringify({objects:[placed,{...work,artworkNumber:17}]})};
c.wallPlanJsonData.w={json:{objects:[{...placed,artworkImage:'wall-image'}]}};
c.migrateArtworkCatalogFromPlans();
assert.equal(c.savedArtworkCatalog.length,2);
assert.equal(c.savedArtworkCatalog[0].artworkNumber,8);
assert.equal(c.savedArtworkCatalog[0].artworkImage,'wall-image');
assert.equal(c.savedArtworkCatalog[1].artworkNumber,17);
assert.equal(JSON.parse(c.floorPlanData.a.json).objects[0].artworkCatalogId,'old');
console.log('PASS: separate artwork IDs, legacy numbers, damaged variants, archived images');
