const assert=require('node:assert/strict'),{test}=require('node:test'),vm=require('node:vm');
const {readFileSync}=require('node:fs'),path=require('node:path'),ts=require('typescript');
const result={};vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname,'../lib/format.ts'),'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText,{exports:result,URL});
test('Baidu references retain their provider label and currency',()=>{
 const label=result.describeCost({amount:30,currency:'USD',source:'baidu_poi'});
 assert.match(label,/百度 POI/);assert.match(label,/USD/);assert.doesNotMatch(label,/高德|门票/);
});
