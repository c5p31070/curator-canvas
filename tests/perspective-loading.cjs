// 作品画像の同時読み込み数・重複排除・失敗と中断を検証する。
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync('js/editor/perspective.js','utf8');
let active=0,peak=0,requests=0;
class Image {
    set src(source) {
        requests++;
        peak=Math.max(peak,++active);
        this.pending=true;
        this.task=setImmediate(()=>{
            this.pending=false;
            active--;
            if(source==='bad') this.onerror();
            else this.onload();
        });
    }
    removeAttribute(){
        if(this.onload===null && this.pending){clearImmediate(this.task);active--;}
    }
}
const context={Image,setTimeout,clearTimeout};
require('node:vm').runInNewContext(source.slice(source.indexOf('async function decodeArtworkImages'),source.indexOf('const pointAt =')),context);
async function test(){
    const controller=new AbortController();
    const faces=[...Array.from({length:12},(_,i)=>String(i)),'0','bad'].map(source=>({source}));
    let count=0;
    const result=await context.decodeArtworkImages(faces,controller.signal,done=>count=done);
    assert.equal(result.length,13);
    assert.equal(result[0].image,result[12].image);
    assert.equal(count,13);
    assert.equal(peak,4);
    assert.equal(requests,13);
    const pending=context.decodeArtworkImages(faces,controller.signal,()=>assert.fail());
    controller.abort();
    assert.equal((await pending).length,0);
    assert.equal(requests,17);
    assert.equal(active,0);
    console.log('PASS: bounded image loading, duplicate, failure and cancellation');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
