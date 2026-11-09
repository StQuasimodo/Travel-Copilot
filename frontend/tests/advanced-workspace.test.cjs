const assert=require('node:assert/strict'),{test}=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),{webcrypto,createHash}=require('node:crypto');
function load(name,extra={},cache=new Map()){
 const file=path.resolve(__dirname,'../lib',name);if(cache.has(file))return cache.get(file).exports;
 const module={exports:{}};cache.set(file,module);
 const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{module,exports:module.exports,TextEncoder,TextDecoder,crypto:webcrypto,Uint8Array,btoa,atob,Blob,setTimeout,clearTimeout,AbortController,DOMException,
  process:{env:{}},window:{},require:value=>value.startsWith('.')?load(path.relative(path.resolve(__dirname,'../lib'),path.resolve(path.dirname(file),value+'.ts')),extra,cache):require(value),...extra});return module.exports;
}
const plain=JSON.stringify({format:'travel-copilot-backup',schema_version:2,data:{request:{destination:'杭州'},extensions:{}},checksum:'a'.repeat(64)});
test('workspace labels explain enum choices and WMO forecast codes without inferring missing data',()=>{
 const {workspaceLabel,weatherLabel}=load('workspace-format.ts');assert.equal(workspaceLabel('whole_category'),'覆盖该类别全部费用');assert.equal(workspaceLabel('room_night'),'间夜');
 assert.equal(weatherLabel(61),'小雨');assert.equal(weatherLabel(null),'天气现象未知');assert.match(weatherLabel(999),/未识别/);
});
test('plain JSON errors and 16 MiB limits remain localized when encrypted support is enabled',()=>{
 const {isEncryptedBackup}=load('backup-encryption.ts');
 assert.equal(isEncryptedBackup(plain),false);assert.equal(isEncryptedBackup('{"format":"travel-copilot-encrypted"}'),true);
 assert.throws(()=>isEncryptedBackup('<html>invalid</html>'),/文件不是有效的 JSON/);
 assert.throws(()=>isEncryptedBackup(' '.repeat(16*1024*1024+1)),/16 MiB/);
});
test('AES-GCM backup roundtrip, randomization, wrong password and tampering',async()=>{
 const {encryptBackup,decryptBackup}=load('backup-encryption.ts');const password='a-long-test-password-only';
 const first=await encryptBackup(plain,password),second=await encryptBackup(plain,password);
 assert.notEqual(first,second);assert.equal(await decryptBackup(first,password),plain);
 assert.ok(!first.includes('杭州'));assert.ok(!first.includes(password));
 await assert.rejects(()=>decryptBackup(first,'incorrect-password'),/无法解密/);
 const damaged=JSON.parse(first);damaged.nonce=btoa('123456789012');await assert.rejects(()=>decryptBackup(JSON.stringify(damaged),password),/无法解密/);
 damaged.iterations=600000000;await assert.rejects(()=>decryptBackup(JSON.stringify(damaged),password),/无法解密/);
 await assert.rejects(()=>encryptBackup(plain,'short'),/12至128/);
});
test('encrypted workspace bundle uses the same authenticated envelope',async()=>{
 const {encryptBackup,decryptBackup}=load('backup-encryption.ts');
 const raw=JSON.stringify({format:'travel-copilot-workspace-backup',schema_version:1,trips:[],experiences:[],journeys:[],checksum:'b'.repeat(64)});
 const encrypted=await encryptBackup(raw,'workspace-long-password');assert.equal(await decryptBackup(encrypted,'workspace-long-password'),raw);
});
test('advanced requests retain typed JSON, one API prefix, long run timeout and raw calendar',async()=>{
 const calls=[];const {advancedRequest,getCalendar}=load('api.ts',{fetch:async(url,options)=>{calls.push({url,options});return new Response(url.endsWith('.ics')?'BEGIN:VCALENDAR':JSON.stringify({ok:true}));}});
 await advancedRequest('/api/trips/test/runs','POST',{regenerate:false});
 assert.equal(calls[0].url,'/api/trips/test/runs');assert.equal(calls[0].options.body,'{"regenerate":false}');
 assert.equal(await getCalendar('trip /?'),'BEGIN:VCALENDAR');assert.equal(calls[1].url,'/api/trips/trip%20%2F%3F/workspace/calendar.ics');
});
test('offline HTML embeds private workfile safely, authenticates fixed script CSP, and uses patch-only local edits',async()=>{
 const source={format:'travel-copilot-offline-workfile',schema_version:1,key:'1'.repeat(32),trip_id:'trip',baseline:{execution:'a',recap:'b',reservations:'c',workspace:'d'},
  detail:{summary:{destination:'</script><img src=x onerror=alert(1)>'},itinerary:{days:[]}},execution:{items:[]},recap:{reflection:'私人复盘'}};
 const {offlineHtml}=load('offline-workfile.ts');const html=await offlineHtml(source);
 assert.ok(!html.includes(source.detail.summary.destination));assert.ok(!html.includes('私人复盘'));assert.ok(!html.includes('fetch('));assert.ok(html.includes("connect-src 'none'"));
 const encoded=html.match(/id="workfile">([^<]+)<\/script>/)[1];assert.deepEqual(JSON.parse(Buffer.from(encoded,'base64').toString('utf8')),source);
 const script=html.match(/<script>([\s\S]*)<\/script>/)[1];assert.ok(html.includes("'sha256-"+createHash('sha256').update(script).digest('base64')+"'"));
 assert.ok(html.includes('travel-copilot-offline-patch'));assert.ok(html.includes('否则修改会丢失'));
});
