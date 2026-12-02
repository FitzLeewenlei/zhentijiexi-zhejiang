"""Build study annotations offline. The website ships only their JSON, not an NLP runtime."""
import re
from functools import lru_cache
from pathlib import Path
from hashlib import sha1
from contextual import WORD_FORMS

WORD=re.compile(r"(?:[A-Za-z]\.){2,}|[A-Za-z]+(?:['’\-][A-Za-z]+)*|\d+(?:[,\.]\d+)*(?:st|nd|rd|th|s|%)?")
POS={'NOUN':'n','PROPN':'proper','VERB':'v','AUX':'aux','ADJ':'adj','ADV':'adv','PRON':'pron','ADP':'prep','CCONJ':'conj','SCONJ':'conj','DET':'det','NUM':'num','INTJ':'interj','PART':'particle','X':'n'}
def key(s):return sha1(s.encode()).hexdigest()[:16]
def english_sentences(text):
    if not text.strip():return []
    protect='\u2024'
    def escaped(m):return m[0].replace('.',protect)
    safe=re.sub(r'\b(?:[A-Z]\.\s*){2,}|\b[A-Z]\.(?=\s+[A-Z][a-z])|\bPh\.\s*D\.|\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|e\.g|i\.e|U\.S|U\.K|U\.N|p\.m|a\.m)\.|\b(?:[A-Za-z]\.){2,}|(?<=\d)\.(?=\d)',escaped,text,flags=re.I)
    out=[]; last=0
    for m in re.finditer(r'[.!?]+[”’"\')\]]*(?=\s+|[A-Z]|$)',safe):
        after=safe[m.end():].lstrip()
        if after and (after[0].islower() or after.startswith(',')):continue
        chunk=safe[last:m.end()].strip()
        if chunk:out.append(chunk.replace(protect,'.'))
        last=m.end()
    if safe[last:].strip():out.append(safe[last:].strip().replace(protect,'.'))
    return out

struct={'nsubj':'主语','nsubjpass':'主语','csubj':'主语从句','csubjpass':'主语从句','dobj':'宾语','obj':'宾语','dative':'间接宾语','iobj':'间接宾语','attr':'表语','acomp':'表语','oprd':'宾语补足语','advcl':'状语从句','ccomp':'从句','xcomp':'非谓语补足成分','relcl':'定语从句','acl':'后置定语','advmod':'状语','obl':'状语','expl':'引导词','appos':'同位语','npadvmod':'状语','parataxis':'并列分句','intj':'插入语','discourse':'插入语','pobj':'介词宾语','pcomp':'介词补足成分','cc':'并列连词','mark':'从句引导词','preconj':'并列标记','vocative':'称呼语'}
def syntax(doc):
    dependencies=list(doc)
    if not dependencies:return [],''
    root=next((t for t in doc if t.dep_=='ROOT'),doc[0])
    def role(t):
        if t==root or t.head==t:
            if t.pos_ not in ('VERB','AUX'):return '中心成分'
            if t.lemma_ in ('be','seem','become','feel','look','remain','sound','grow') and any(x.dep_ in ('acomp','attr') for x in t.children):return '系动词'
            return '谓语'
        up=t.head
        if t.dep_ in ('aux','auxpass','neg','prt') and up==root:return role(root)
        if t.dep_=='advmod' and t.lower_ in ('not',"n't",'never','only','just','also','already','still','always') and up==root:return '谓语修饰语'
        if t.dep_ in ('relcl','advcl','ccomp','acl'):
            if t.dep_=='ccomp':
                return '宾语从句' if up.pos_ in ('VERB','AUX') and up.lemma_!='be' else '补充说明从句'
            return struct[t.dep_]
        if t.dep_=='conj' and up==root and t.pos_ in ('VERB','AUX'):
            return '并列分句' if any(c.dep_ in ('nsubj','nsubjpass','csubj','expl') for c in t.children) else '并列谓语'
        if up==root:
            if t.dep_ in ('prep','agent'):return '施事短语' if t.dep_=='agent' else '介词短语'
            if t.dep_=='conj':return '并列成分'
            if t.dep_ in ('compound','det','amod','poss') and root.pos_ not in ('VERB','AUX'):return '中心成分'
            return struct.get(t.dep_,'谓语' if t.dep_=='aux' else '修饰成分')
        return role(up)
    records=[]
    for m in WORD.finditer(doc.text):
        selected=[t for t in dependencies if t.idx<m.end() and t.idx+len(t)>m.start() and not t.is_punct]
        if not selected:continue
        w=selected[0];pos=POS.get(w.pos_,'n')
        if w.lower_ in ('the','a','an'):pos='art'
        if w.tag_=='TO':pos='to'
        if w.dep_=='prt':pos='particle'
        if w.lemma_=='be' and w.dep_ not in ('aux','auxpass'):
            pos='link'
        elif w.lemma_ in ('feel','grow','become','remain','sound','look','seem','appear','stay','turn') and any(c.dep_ in ('acomp','attr') for c in w.children):
            pos='link'
        if w.tag_=='MD':pos='aux'
        if w.dep_ in ('aux','auxpass'):pos='aux'
        if re.search(r"['’](?:t|re|ve|ll|m|d)$",m[0],re.I):pos='contract'
        if m[0].lower() in ("it's","he's","she's","that's","there's","what's","here's"):pos='contract'
        if len(selected)>1 and '-' in m[0]:
            w=next((a for a in selected if a.head not in selected or a==a.head),w);pos=POS.get(w.pos_,pos)
        lemma=w.lemma_.lower().replace('’',"'")
        surface=m[0].lower().replace('’',"'").rstrip('.')
        if surface in WORD_FORMS:
            pos,_,lemma=WORD_FORMS[surface]
        if surface=='hoping':lemma='hope'
        if surface in ('aloud','online') and w.dep_=='advmod':pos='adv'
        records.append([m.start(),m.end(),pos,lemma,role(w)])
    def selected_text(t,trim=False):
        tokens=list(t.subtree)
        if trim:
            others={i.i for x in t.children if x.dep_ in ('relcl','acl','appos','advcl') for i in x.subtree}
            tokens=[k for k in tokens if k.i not in others]
        while tokens and tokens[-1].is_punct:tokens.pop()
        while tokens and tokens[0].is_punct:tokens.pop(0)
        val=''.join(i.text_with_ws for i in tokens).strip()
        return val if len(val)<=125 else t.text
    if not any(t.pos_ in ('AUX','VERB') for t in doc):
        prose='这里的中心词是 '+root.text+'。结合前后文，把这组词作为一个整体来理解。'
    else:
        sub=next((x for x in root.children if x.dep_ in ('nsubj','nsubjpass','csubj','csubjpass')),None)
        vs=[x for x in root.children if x.dep_ in ('auxpass','aux','neg','prt')]+[root]
        pred=' '.join(v.text for v in sorted(vs,key=lambda x:x.i)).replace(" n't","n't")
        if sub is not None:prose='这句话的主语是 '+selected_text(sub,True)+'，'+('系动词' if role(root)=='系动词' else '谓语中心')+'是 '+pred+'。'
        elif root.pos_=='VERB' and root.tag_=='VB':prose='这句话从动词 '+root.text+' 说起，祈使结构中可补出听话人 you。'
        else:prose='先找到句子的中心 '+pred+'。'
        for x in root.children:
            if x.dep_ in ('dobj','attr','acomp','dative','oprd'):
                val=selected_text(x,True)
                if val:prose+=val+' 作'+struct[x.dep_]+'。'
        for x in doc:
            if x.dep_=='relcl':
                prose+='以 '+x.text+' 为谓语中心的定语从句修饰 '+x.head.text+'，说明这里指的是哪一个人或事物。';break
            if x.dep_=='advcl':
                mark=next((a for a in x.children if a.dep_=='mark'),None)
                if mark is not None:
                    meaning={'if':'条件','unless':'条件','when':'时间','while':'时间或对照','before':'时间','after':'时间','although':'让步','though':'让步','because':'原因','once':'时间或条件','until':'时间界限','since':'时间或原因'}.get(mark.lower_,'状语')
                    prose+=mark.text+' 引出的部分补充'+meaning+'关系。';break
            if x.dep_=='ccomp' and x.head==root:
                prose+='从句的谓语中心是 '+x.text+'，这一整部分说明 '+root.text+' 的内容。';break
    return records,prose
