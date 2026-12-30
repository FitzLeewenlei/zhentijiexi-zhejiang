import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { bookletRegions } from './booklets.js';
import { editedPaper } from './lessons.js';
import { denied } from './access.js';
import { HttpError } from './errors.js';

// Some cloze passages include the missing words inside their blank spans.
function practiceOnly(unit) {
  const { id,title,topic,options,directions,note,prompt,figure,table,underlined,editionNumber } = unit;
  return {
    id,title,topic,options,directions,note,prompt,figure,table,underlined,editionNumber,withoutAnalysis:true,
    questions: unit.questions?.map(({n,stem,options})=>({n,stem,options})),
    passages: ['writing','c2e'].includes(id) ? [] : unit.passages.map(({en,spans,targets})=>{
      for (const [start,end] of spans) en=en.slice(0,start)+'_'.repeat(end-start)+en.slice(end);
      return {en,spans,targets};
    })
  };
}

export function libraryRouter(pool) {
  const router = Router();
  const root = new URL('./library/',import.meta.url);
  router.get('/word-sources.json',(req,res)=>{
    const a=req.user?.access;
    if (a && (!a.analysis || !a.wordbook || !a.provinces.includes('zhejiang'))) throw denied('未开放浙江原句索引。');
    res.sendFile('word-sources.json',{root:fileURLToPath(root),cacheControl:false});
  });
  router.get(['/:region/:year/:unit.json','/:region/:year.json'], async (req,res)=>{
    const {region,year,unit}=req.params;
    const path = region==='data' ? 'data/'+year+'/'+unit : region+'/'+year;
    const province=region==='data'?'zhejiang':region;
    if (!/^\d{4}$/.test(year) || (region==='data' ? !unit || !/^[a-z0-9]+$/.test(unit) : !bookletRegions.includes(region) || unit)) {
      throw new HttpError(404,'UNKNOWN_PAPER','试题不存在。');
    }
    const a=req.user?.access;
    const view=req.query.view;
    if (!['practice','analysis'].includes(view) || (a && (!a[view] || !a.provinces.includes(province)))) {
      throw denied('当前账号未开通此题库或功能，请联系管理员。');
    }
    let source;
    try { source=await readFile(new URL(path+'.json',root),'utf8'); }
    catch (error) {
      if (error.code==='ENOENT') throw new HttpError(404,'UNKNOWN_PAPER','试题不存在。');
      throw error;
    }
    const data=await editedPaper(pool,region,year,JSON.parse(source),!a||a.analysis);
    if (a && !a.analysis && region==='data') return res.json(practiceOnly(data));
    res.json(data);
  });
  return router;
}
