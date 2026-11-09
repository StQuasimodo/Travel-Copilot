import type { OfflineWorkfile } from './advanced-types';

export function downloadText(text:string, name:string, type='application/json'):void {
  const url=URL.createObjectURL(new Blob([text],{type}));
  const link=document.createElement('a');link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

const runtime=String.raw`(()=>{
'use strict';
const encoded=document.getElementById('workfile').textContent;
const source=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded),character=>character.charCodeAt(0))));
const operations=[];const status=document.getElementById('status');
document.getElementById('title').textContent=source.detail.summary.destination+' · 离线工作副本';
function add(operation){
 if(operation.kind==='completion'){
  const index=operations.findIndex(item=>item.kind==='completion'&&item.day_index===operation.day_index&&item.activity_key===operation.activity_key);
  if(index>=0)operations.splice(index,1);
 }
 if(operation.kind==='reflection'){
  const index=operations.findIndex(item=>item.kind==='reflection');if(index>=0)operations.splice(index,1);
 }
 if(operations.length>=30){status.textContent='最多30项，请先同步。';return;}
 operations.push(operation);render();
}
function render(){
 const list=document.getElementById('operations');list.replaceChildren();
 operations.forEach((operation,index)=>{
  const item=document.createElement('li');const text=document.createElement('span');
  text.textContent=operation.kind==='expense'?'新增账本：'+operation.entry.title+' '+operation.entry.amount+' '+operation.entry.currency:
   operation.kind==='reflection'?'更新个人复盘：'+operation.reflection:
   operation.kind==='reservation'?'新增预约：'+operation.entry.title:
   '完成记录：第'+(operation.day_index+1)+'天 '+operation.activity_key+' '+(operation.completed?'完成':'未完成');
  const remove=document.createElement('button');remove.textContent='移除';remove.onclick=()=>{operations.splice(index,1);render();};item.append(text,remove);list.append(item);
 });status.textContent='待同步 '+operations.length+' 项。';
}
const timeline=document.getElementById('timeline');
for(const day of source.detail.itinerary.days){
 const section=document.createElement('section');const title=document.createElement('h2');title.textContent='第'+(day.day_index+1)+'天 '+(day.date||'日期未定');section.append(title);
 for(const activity of day.activities){
  const line=document.createElement('p');line.textContent=activity.start_time+'–'+activity.end_time+' '+activity.title;
  const record=source.execution.items.find(item=>item.day_index===day.day_index&&item.activity_key===activity.key);
  if(record){const check=document.createElement('input');check.type='checkbox';check.checked=record.completed;check.setAttribute('aria-label','自报完成 '+activity.title);
   check.onchange=()=>add({kind:'completion',day_index:day.day_index,activity_key:activity.key,completed:check.checked});line.prepend(check);}
  section.append(line);
 }timeline.append(section);
}
document.getElementById('expense').onsubmit=event=>{
 event.preventDefault();const values=Object.fromEntries(new FormData(event.currentTarget));
 add({kind:'expense',entry:{category:values.category,title:values.title,amount:Number(values.amount),currency:values.currency,
  kind:values.kind,occurred_on:values.occurred_on||null,note:values.note||''}});event.currentTarget.reset();
};
document.getElementById('booking').onsubmit=event=>{
 event.preventDefault();const values=Object.fromEntries(new FormData(event.currentTarget));
 add({kind:'reservation',entry:{kind:values.kind,title:values.title,status:values.status,timezone:values.timezone,
 starts_at:values.starts_at||null,ends_at:values.ends_at||null,location:values.location||'',note:values.note||''}});event.currentTarget.reset();
};
document.getElementById('reflection').value=source.recap.reflection;
document.getElementById('save-reflection').onclick=()=>add({kind:'reflection',reflection:document.getElementById('reflection').value});
document.getElementById('download').onclick=()=>{
 if(!operations.length){status.textContent='请先添加需要同步的修改。';return;}
 const patch={format:'travel-copilot-offline-patch',schema_version:1,key:source.key,trip_id:source.trip_id,baseline:source.baseline,operations};
 const url=URL.createObjectURL(new Blob([JSON.stringify(patch)],{type:'application/json'}));const link=document.createElement('a');
 link.href=url;link.download='travel-offline-patch.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};render();
})();`;

const style=':root{color-scheme:light dark;--page:#faf9f6;--fg:#262520;--line:#bcb8ac;--space:1rem;--radius:.5rem}*{box-sizing:border-box}body{font:16px/1.6 system-ui;background:var(--page);color:var(--fg);max-width:56rem;margin:auto;padding:var(--space)}section,form{border-top:1px solid var(--line);padding-block:var(--space)}form{display:grid;gap:var(--space)}input,select,textarea,button{font:inherit;max-width:100%;padding:.5rem;border:1px solid var(--line);border-radius:var(--radius)}label{display:grid;gap:.25rem}input[type=checkbox]{margin-right:.5rem}button{cursor:pointer}li{overflow-wrap:anywhere}li button{margin-left:var(--space)}textarea{width:100%}@media(prefers-color-scheme:dark){:root{--page:#171714;--fg:#eeeae0;--line:#656158}}';

export async function offlineHtml(value:OfflineWorkfile):Promise<string> {
  let binary='';for(const byte of new TextEncoder().encode(JSON.stringify(value)))binary+=String.fromCharCode(byte);
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(runtime));
  const digest=btoa(String.fromCharCode(...new Uint8Array(hash)));
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; base-uri 'none'; form-action 'none'"><title>旅行离线工作副本</title><style>${style}</style></head><body>
<h1 id="title">旅行离线工作副本</h1><p>私人工作文件，含完整安排与自报资料，请妥善保存。文件不联网、不定位、不核实票务或到访。下载补丁后回到在线工作区检查并同步；同步完成后重新下载工作副本。关闭前务必下载补丁，否则修改会丢失。</p>
<noscript>需启用JavaScript才能编辑此专用工作副本。</noscript><div id="timeline"></div>
<h2>新增实付／退款（用户自报）</h2><form id="expense"><label>项目<input name="title" required maxlength="120"></label><label>金额<input name="amount" type="number" min="0" max="1000000" step=".01" required></label><label>币种<input name="currency" value="CNY" pattern="[A-Z]{3}" required></label><label>类别<select name="category"><option>activities</option><option>meals</option><option>transport</option><option>lodging</option><option>other</option></select></label><label>记录类型<select name="kind"><option>expense</option><option>refund</option></select></label><label>发生日期<input name="occurred_on" type="date"></label><label>备注<input name="note" maxlength="500"></label><button>加入补丁</button></form>
<h2>新增预约备忘（用户自报）</h2><form id="booking"><label>标题<input name="title" required maxlength="120"></label><label>类别<select name="kind"><option>ticket</option><option>transport</option><option>lodging</option><option>meal</option><option>other</option></select></label><label>状态<select name="status"><option>pending</option><option>confirmed</option><option>cancelled</option></select></label><label>IANA时区<input name="timezone" value="Asia/Shanghai" required></label><label>开始时间（未知时两个时间均留空）<input name="starts_at" type="datetime-local"></label><label>结束时间<input name="ends_at" type="datetime-local"></label><label>地点<input name="location" maxlength="160"></label><label>备注<input name="note" maxlength="500"></label><button>加入补丁</button></form>
<h2>个人复盘</h2><textarea id="reflection" maxlength="1000" rows="5"></textarea><button id="save-reflection">加入复盘修改</button><h2>待同步修改</h2><p id="status" role="status"></p><ol id="operations"></ol><button id="download">下载JSON补丁</button>
<script type="application/octet-stream" id="workfile">${btoa(binary)}</script><script>${runtime}</script></body></html>`;
}
