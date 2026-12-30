import {rate,time} from '../study/shared.js';
const encode=s=>new TextEncoder().encode(s);
const xml=s=>Array.from(String(s??'')).filter(c=>c.charCodeAt(0)>=32||'\t\n\r'.includes(c)).join('').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function crc(bytes){
  let c=0xffffffff;
  for(const b of bytes){
    c^=b;
    for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);
  }
  return (c^0xffffffff)>>>0;
}
function zip(files){
  const parts=[],directory=[];
  let offset=0,size=0;
  for(const [path,text] of Object.entries(files)){
    const name=encode(path),data=encode(text);
    const l=new DataView(new ArrayBuffer(30)),c=new DataView(new ArrayBuffer(46));
    l.setUint32(0,0x04034b50,true);c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);
    for(const [h,delta] of [[l,0],[c,2]]){
      h.setUint16(delta+4,20,true);h.setUint16(delta+12,0x21,true);
      h.setUint32(delta+14,crc(data),true);h.setUint32(delta+18,data.length,true);h.setUint32(delta+22,data.length,true);
      h.setUint16(delta+26,name.length,true);
    }
    c.setUint32(42,offset,true);
    parts.push(l,name,data);directory.push(c,name);
    offset+=30+name.length+data.length;size+=46+name.length;
  }
  const end=new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true);
  for(const i of [8,10])end.setUint16(i,parts.length/3,true);
  end.setUint32(12,size,true);end.setUint32(16,offset,true);
  return new Blob([...parts,...directory,end],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
export function workbook({task,students,questions}){
  const rows=[['作业','班级','学生 ID','账号','交卷状态','交卷时间（北京时间）','答对','可评分题数','正确率'],
    ...students.map(s=>[task.title,task.groupName,String(s.id),s.username,s.submitted?'已交':'未交',time(s.submitted),s.correct,s.graded,rate(s.correct,s.graded)])];
  const done=students.filter(s=>s.submitted).length;
  const analysis=[['题号','参考答案','各选项人数','正确率'],...questions.map(q=>[q.n,q.answer,Object.entries(q.counts).map(([k,v])=>k+' '+v).join('  '),q.graded?rate(q.right,done):'—'])];
  const root='http://schemas.openxmlformats.org/', rel=root+'officeDocument/2006/relationships', ns=root+'spreadsheetml/2006/main';
  const sheet=grid=>'<worksheet xmlns="'+ns+'"><cols><col min="1" max="9" width="23" customWidth="1"/></cols><sheetData>'+
    grid.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>'<c r="'+String.fromCharCode(65+j)+(i+1)+'" '+
      (typeof v==='number'?'t="n"><v>'+v+'</v>':'t="inlineStr"><is><t>'+xml(v)+'</t></is>')+'</c>').join('')+'</row>').join('')+'</sheetData></worksheet>';
  const relationships=targets=>'<Relationships xmlns="'+root+'package/2006/relationships">'+targets.map(([type,target],i)=>
    '<Relationship Id="r'+i+'" Type="'+rel+'/'+type+'" Target="'+target+'"/>').join('')+'</Relationships>';
  return zip({
    '[Content_Types].xml':'<Types xmlns="'+root+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
      ['workbook','worksheets/sheet1','worksheets/sheet2'].map((p,i)=>'<Override PartName="/xl/'+p+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.'+(i?'worksheet':'sheet.main')+'+xml"/>').join('')+'</Types>',
    '_rels/.rels':relationships([['officeDocument','xl/workbook.xml']]),
    'xl/workbook.xml':'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets><sheet name="班级成绩" sheetId="1" r:id="r0"/><sheet name="逐题分析" sheetId="2" r:id="r1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':relationships([['worksheet','worksheets/sheet1.xml'],['worksheet','worksheets/sheet2.xml']]),
    'xl/worksheets/sheet1.xml':sheet(rows),'xl/worksheets/sheet2.xml':sheet(analysis)
  });
}
export function exportGrades(report){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(workbook(report));
  a.download='知行拾页-班级成绩-'+report.task.id+'.xlsx';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
