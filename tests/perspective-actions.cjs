// 全画面の解除とPNG出力を簡易DOMで検証する。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const element = () => {
    const attrs = new Set();
    const toggle = (key,on=!attrs.has(key)) => {
        if (on) attrs.add(key); else attrs.delete(key);
        return on;
    };
    return {addEventListener(k,fn){this[k]=fn;},setAttribute(k,v){this[k]=v;},
        classList:{toggle,contains:k=>attrs.has(k)}};
};
const nodes = {};
const get = id => nodes[id] ??= element();
const root = get('perspectiveViewport');
const dialog = get('perspectiveDialog'), expand = get('expandPerspective');
let download;
const document = {...element(),documentElement:element(),getElementById:get,
    body:{appendChild(){}},createElement:()=>({click(){download=this.download;},remove(){}})};
const context = vm.createContext({document,URL,setTimeout:fn=>fn()});
vm.runInContext(fs.readFileSync('js/editor/perspective-actions.js','utf8'),context);
(async()=>{
    dialog.open=true;
    await expand.click();
    assert(dialog.classList.contains('is-expanded'));
    let cancelled=false;
    dialog.cancel({preventDefault(){cancelled=true;}});
    assert(cancelled && !dialog.classList.contains('is-expanded'));
    root.requestFullscreen=async()=>{document.fullscreenElement=root;};
    document.exitFullscreen=async()=>{document.fullscreenElement=null;};
    await expand.click();
    assert.equal(document.fullscreenElement,root);
    document.fullscreenElement=null;
    document.fullscreenchange();
    assert.equal(expand['aria-pressed'],'false');
    await expand.click();
    dialog.close();
    assert.equal(document.fullscreenElement,null);
    assert(get('savePerspectivePng').disabled);
    document.fullscreenElement=document.documentElement;
    await expand.click();
    await expand.click();
    assert.equal(document.fullscreenElement,document.documentElement);
    get('currentExhibitionName').textContent='展示/A';
    get('perspectiveDialogTitle').textContent='1階 — パース';
    get('perspectiveCanvas').toBlob=(cb,type)=>{
        assert.equal(type,'image/png');
        cb(new Blob(['png']));
    };
    get('savePerspectivePng').click();
    assert.equal(download,'展示_A_1階 — パース.png');
    console.log('PASS: fullscreen, fallback, PNG download');
})().catch(error=>{console.error(error);process.exitCode=1;});
