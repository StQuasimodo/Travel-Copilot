const assert=require('node:assert/strict'),{test}=require('node:test'),vm=require('node:vm');
const {readFileSync}=require('node:fs'),path=require('node:path'),ts=require('typescript');
const result={};vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname,'../lib/experience-import.ts'),'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText,{exports:result,TextDecoder});
const file=(name,body,size)=>({name,size:size??new TextEncoder().encode(body).length,arrayBuffer:async()=>new TextEncoder().encode(body).buffer});
test('UTF-8 Markdown and text files become actual trimmed text',async()=>{
 assert.equal(await result.readExperienceFile(file('攻略.md','\uFEFF 西湖原文\n ')),'西湖原文');
 assert.equal(await result.readExperienceFile(file('NOTE.TXT','普通原文')),'普通原文');
});
test('unsupported, oversized, empty, binary and invalid UTF-8 files fail',async()=>{
 for(const f of [file('x.pdf','正文'),file('x.txt','原文',65537),file('x.txt','  '),file('x.txt','a\0b'),file('x.md','x'.repeat(20001)),
 {name:'bad.txt',size:1,arrayBuffer:async()=>new Uint8Array([255]).buffer}]) await assert.rejects(()=>result.readExperienceFile(f));
});
