"""Populate missing single-word entries from Youdao. Existing entries keep their source."""
import concurrent.futures, datetime, json, re, sys, time, urllib.parse, urllib.request
from pathlib import Path

def query(word):
    query_string = urllib.parse.urlencode({'q':word,'dicts':'{"count":99,"dicts":[["ec"],["simple"]]}'})
    with urllib.request.urlopen('https://dict.youdao.com/jsonapi?'+query_string,timeout=14) as resp:
        data=json.load(resp)
    def first(name):
        v=(data.get(name) or {}).get('word') or []
        return v[0] if isinstance(v,list) and v else v if isinstance(v,dict) else {}
    w=first('ec') or first('simple') or {}
    senses=[]
    for tr in w.get('trs',[]):
        for item in tr.get('tr',[]):
            v=item.get('l',{}).get('i',[])
            senses.extend(v if isinstance(v,list) else [v])
    return dict(word=word,uk=w.get('ukphone'),us=w.get('usphone'),phone=w.get('phone'),
                senses=[s for s in dict.fromkeys(senses) if isinstance(s,str)],prototype=w.get('prototype'),
                checkedAt=datetime.date.today().isoformat(),available=bool(senses),source='有道词典',
                sourceUrl='https://dict.youdao.com/result?'+urllib.parse.urlencode({'word':word,'lang':'en'}))

def main():
    source,old,out=map(Path,sys.argv[1:4])
    out.mkdir(exist_ok=True)
    vocab=set(re.findall(r"[a-z]+(?:[-'][a-z]+)*",source.read_text().lower().replace('’',"'")))
    have=json.loads(old.read_text())
    todo=sorted(w for w in vocab if w not in have and not (out/(w+'.json')).exists() and len(w)>1)
    def fetch(w):
        try:
            obj=query(w)
            path=out/(w+'.json');tmp=path.with_suffix('.part')
            tmp.write_text(json.dumps(obj,ensure_ascii=False));tmp.replace(path)
            return True
        except (ValueError,OSError,KeyError,TypeError): return False
    print('lookup',len(todo),flush=True)
    success=0
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        for i,res in enumerate(pool.map(fetch,todo),1):
            success+=int(res)
            if i%300==0: print(i,success,flush=True)
    print('done',success,'of',len(todo),flush=True)
if __name__=='__main__':main()
