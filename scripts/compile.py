"""Compile each local lesson to a separately downloadable page with contextual token data."""
import json,re,sys,argparse,unicodedata
from pathlib import Path
from functools import lru_cache
from language import syntax,english_sentences
from readings import strip_hint
from contextual import contextual
ROOT=Path(__file__).resolve().parents[1]
def read(p):return json.loads(p.read_text())
def compact(p,d):p.write_text(json.dumps(d,ensure_ascii=False,separators=(',',':')))
def normalize(t):
    t=re.sub(r"(?<=\d)\.\s+(?=\d)",".",t) if re.search(r'(?:£\s*4\.\s*8|\$\s*\d+\.\s*\d+)',t) else t
    t=re.sub(r'\bPh\.\s+D\.', 'Ph.D.', t)
    t=re.sub(r'\b([Uu])\.\s+([KkSsNn])\.',r'\1.\2.',t)
    return t
def fill_paragraph(p,u):
    p=normalize(p)
    qs={q['n']:q for q in u.get('questions',[])}
    spans=[];parts=[];last=0;length=0
    for m in re.finditer(r'\{\{(\d+)\}\}',p):
        before=p[last:m.start()]
        if parts and u['id']=='gap' and parts[-1][-1:] in '.!?' and before[:1] in '.!?':before=before[1:]
        parts.append(before);length+=len(before)
        n=int(m[1]);q=qs[n];opts=q.get('options') or u.get('options',{})
        word=(opts.get(q.get('a')) or q.get('answerText') or '').strip()
        if u['id']!='gap':
            if not p[:m.start()].strip() or re.search(r'[.!?]["“”\s]*$',p[:m.start()]):word=word[:1].upper()+word[1:]
            elif word not in ('I','English') and word[:2].isupper()==False:word=word[:1].lower()+word[1:]
        elif p[m.end():].lstrip()[:1] in ['.','!','?'] and word[-1:] in '.!?':word=word[:-1]
        parts.append(word);spans.append([length,length+len(word),n]);length+=len(word);last=m.end()
    parts.append(p[last:]);return ''.join(parts),spans
def keynorm(s):
    s=strip_hint(s)
    return ''.join(ch.lower() for ch in unicodedata.normalize('NFKC',s) if ch.isalnum())
def get_paras(u):
    if u['id']=='writing':return [' '.join(line['en'] for line in p) for p in u['model']]
    if u['id']=='c2e':return [q['answerText'] for q in u['questions']]
    paras=u.get('paragraphs',[])
    if u['id']=='e2c':
        # The five translation prompts carry the number and target. Keep their context as sentences.
        return [re.sub(r'(?<!\w)\(?(?:6[6-9]|70)\s*[.．)）、]\s*','',p) for p in paras if not p.lstrip().startswith(('——','— —'))]
    return paras
def study(u):
    par=[]
    for i,raw in enumerate(get_paras(u)):
        en,spans=fill_paragraph(raw,u)
        if u['id']=='writing':
            sentences=[s['en'] for s in u['model'][i]]
        elif u['id']=='gap' and spans and spans[0][0]==0:
            end=spans[0][1]
            after=en[end:].strip()
            if after[:1].isupper() and en[end-1] not in '.!?':
                sentences=[en[:end]]+english_sentences(after)
            else:sentences=english_sentences(en)
        else:sentences=english_sentences(en)
        last=0;ss=[]
        for s in sentences:
            a=en.index(s,last);b=a+len(s);last=b
            ss.append({'en':s,'offset':a,'spans':[[max(0,l-a),min(b,h)-a,n] for l,h,n in spans if l<b and h>a]})
        if ss:par.append({'en':en,'spans':spans,'sentences':ss})
    return par
def other_texts(u):
    opts=u.get('options',{})
    found=list(opts.values())+u.get('prompt',[])+[u.get('essayTitle','')]
    for q in u.get('questions',[]):
        found += [q.get('stem',''),q.get('answerText',''),q.get('quote',''),q.get('fill','')]
        found+=list(q.get('options',{}).values())
        for pair in q.get('mapping',[]):found+=pair[:2]
    return list(dict.fromkeys(text for text in found if re.search(r'[A-Za-z]{2,}',text)))
def main():
    arg=argparse.ArgumentParser()
    arg.add_argument('--work',type=Path,default=ROOT/'build')
    arg.add_argument('--model',default='en_core_web_sm')
    arg.add_argument('--list',action='store_true')
    opts=arg.parse_args();P=opts.work
    papers=sorted((ROOT/'content').glob('20*.json'))
    if opts.list:
        texts={s['en'] for paper in papers for u in read(paper) for p in study(u) for s in p['sentences']}
        P.mkdir(exist_ok=True,parents=True);compact(P/'sentences.json',sorted(texts));print(len(texts));return
    import spacy
    model_dir=P/'models/spacy/en_core_web_sm'
    model=next(model_dir.glob('en_core_web_sm-*'),opts.model)
    nlp=spacy.load(model,exclude=['ner'])
    source=ROOT/'content'
    manual={keynorm(e):zh for e,zh in read(source/'sentence-translations.json').items()}
    gloss=read(source/'bank-gloss.json')
    corrected_pos=read(source/'bank-pos.json')
    target_fixes=read(source/'translation-targets.json')
    grammar=read(source/'sentence-grammar.json')
    def translated(en):
        if keynorm(en) not in manual:raise ValueError(f'Missing Chinese translation: {en!r}')
        return manual[keynorm(en)]
    catalog={};totals=[0,0,0]
    for paper in papers:
        y=paper.stem;dest=ROOT/'data'/y;dest.mkdir(exist_ok=True,parents=True)
        catalog[y]=[]
        for u in read(paper):
            uid=u['id'];pp=study(u)
            write={s['en']:s for par in u.get('model',[]) for s in par}
            target={keynorm(q.get('stem','')):q for q in u.get('questions',[]) if uid=='e2c'}
            allsent=[s for p in pp for s in p['sentences']]
            for q in u.get('questions',[]):
                if q.get('quote'):q['quote']=strip_hint(q['quote'])
            plain=other_texts(u)
            seen=list(dict.fromkeys([s['en'] for s in allsent]+plain))
            annotated={d.text:syntax(d) for d in nlp.pipe(seen,batch_size=64)}
            for s in allsent:
                en=s['en'];rows,analysis=annotated[en]
                for t in rows:
                    t[2]=corrected_pos.get(en,{}).get(str(t[0]),t[2])
                s['tokens']=rows
                tq=target.get(keynorm(en))
                s['zh']=write.get(en,{}).get('zh') or (tq or {}).get('answerText') or translated(en)
                s['analysis']=write.get(en,{}).get('analysis') or (tq or {}).get('why') or grammar.get(en) or analysis
                if tq:s['examNumber']=tq['n']
                senses=contextual(en,rows)
                senses.update(gloss.get(en,{}))
                if senses:s['gloss']=senses
            u['lex']={text:[r[:4] for r in annotated[text][0]] for text in plain}
            lex_gloss={t:contextual(t,annotated[t][0]) for t in plain}
            u['lexGloss']={t:g for t,g in lex_gloss.items() if g}
            u['passages']=pp;u.pop('paragraphs',None)
            if uid=='e2c':
                for q in u['questions']:
                    n=q['n']
                    loc=target_fixes.get(y,{}).get(str(n))
                    if not loc:
                        for j,p in enumerate(pp):
                            start=p['en'].find(q['stem'])
                            if start>=0:
                                loc=[j,start,start+len(q['stem'])];break
                    if not loc:raise ValueError(f'Cannot locate translation {y}/{n}')
                    j,lo,hi=loc
                    pp[j].setdefault('targets',[]).append([lo,hi,n])

            for q in u.get('questions',[]):
                if not q.get('quote'):
                    hit=next((s['en'] for s in allsent if any(a[2]==q['n'] for a in s['spans'])),None)
                    if hit:q['quote']=hit
                probe=keynorm(q.get('quote',''))
                if probe:
                    hit=next((i for i,s in enumerate(allsent) if keynorm(s['en']) and (probe in keynorm(s['en']) or keynorm(s['en']) in probe)),None)
                    if hit is not None:q['sentenceIndex']=hit
            compact(dest/(uid+'.json'),u)
            catalog[y].append({k:u[k] for k in ['id','title','topic']})
            totals[0]+=1;totals[1]+=len(allsent);totals[2]+=sum(not s['zh'] for s in allsent)
        print(y,totals,flush=True)
    compact(ROOT/'data/catalog.json',catalog)
if __name__=='__main__':main()
