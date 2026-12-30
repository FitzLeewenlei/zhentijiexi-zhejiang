// Read only word/document.xml. Embedded media, scripts and relationships are never followed.
export async function readDocx(file) {
  if(file.size>10*1024*1024||!/\.docx$/i.test(file.name))throw Error('仅支持 10 MB 以内的 .docx 文档。');
  const bytes=new Uint8Array(await file.arrayBuffer()),v=new DataView(bytes.buffer);
  const u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true);
  const invalid=Error('无法读取正文。请另存为未加密的 .docx，或粘贴纯文字。');
  let end=bytes.length-22;
  while(end>=0&&end>bytes.length-65558&&u32(end)!==0x06054b50)end--;
  if(end<0||u32(end)!==0x06054b50||u16(end+10)>4096)throw invalid;
  const decoder=new TextDecoder();
  let i=u32(end+16);
  for(let n=0;n<u16(end+10);n++){
    if(u32(i)!==0x02014b50)throw invalid;
    const len=u16(i+28);
    if(decoder.decode(bytes.subarray(i+46,i+46+len))==='word/document.xml'){
      const local=u32(i+42),method=u16(i+10),size=u32(i+24);
      if(u32(local)!==0x04034b50||![0,8].includes(method)||size>5*1024*1024||u16(i+8)&1)throw invalid;
      const start=local+30+u16(local+26)+u16(local+28);
      let stream=new Blob([bytes.slice(start,start+u32(i+20))]).stream();
      if(method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));
      const reader=stream.getReader();
      const out=new Uint8Array(size);
      let offset=0;
      for(;;){
        const {value,done}=await reader.read();
        if(done)break;
        if(offset+value.length>size){await reader.cancel();throw invalid;}
        out.set(value,offset);offset+=value.length;
      }
      const xml=decoder.decode(out);
      if(offset!==size||/<!DOCTYPE|<!ENTITY/i.test(xml))throw invalid;
      const doc=new DOMParser().parseFromString(xml,'application/xml');
      if(doc.querySelector('parsererror'))throw invalid;
      return [...doc.getElementsByTagNameNS('*','p')].map(p=>[...p.getElementsByTagNameNS('*','t')].map(t=>t.textContent).join('')).join('\n');
    }
    i+=46+len+u16(i+30)+u16(i+32);
  }
  throw invalid;
}
export function parseQuestions(input){
  const questions=[],lines=[];
  let q;
  for(const raw of input.split(/\r?\n/)){
    const s=raw.trim();
    if(!s)continue;
    const number=s.match(/^\d{1,3}\s*[.、．)]\s*(.+)/);
    const opt=s.match(/^([A-J])\s*[.、．)]\s*(.+)/);
    const ref=s.match(/^(答案|参考答案|解析|Answer|Explanation)\s*[:：]\s*(.+)/i);
    if(number){
      q={stem:number[1],options:{},answer:'',why:''};questions.push(q);
    }else if(!q)lines.push(s);
    else if(opt)q.options[opt[1]]=opt[2];
    else if(ref)q[/解析|explanation/i.test(ref[1])?'why':'answer']=ref[2];
    else if(q.why)q.why+='\n'+s;
    else q.stem+='\n'+s;
  }
  if(!questions.length||questions.length>200)throw Error('请使用 1. 起始的题号，每卷 1 至 200 题。');
  return {passage:lines.join('\n'),questions};
}
