/** 本地 UTF-8 文本读取，不上传文件或请求任意链接。 */
export async function readExperienceFile(file: File): Promise<string> {
  if(!/\.(txt|md|markdown)$/i.test(file.name))throw new Error('仅支持 .txt / .md / .markdown 文本文件。');
  if(file.size>65536)throw new Error('文件不能超过 64 KB。');
  let text: string;
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());}
  catch{throw new Error('文件不是可读取的 UTF-8 文本，请转换编码后重试。');}
  text=text.replace(/^\uFEFF/,'').trim();
  if(!text||text.includes('\0'))throw new Error('文件为空或不是纯文本。');
  if(text.length>20000)throw new Error('原文最多 20000 字符，请先缩短内容。');
  return text;
}
