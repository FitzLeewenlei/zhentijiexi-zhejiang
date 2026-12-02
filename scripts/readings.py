"""Extract the 56 reading passages from the supplied compilation, keeping printed numbering."""
import json
import re
import sys
from pathlib import Path

def strip_hint(text):
    return re.sub(r'\s*[（(](?=[^()（）]*[\u3400-\u9fff])[\u3400-\u9fff\d\s，、；。：·…“”]+[）)]', '', text)

def clean(text):
    text = strip_hint(text)
    return re.sub(r'[\t\r\n\u00a0\u3000 ]+', ' ', text).strip()

def collect(rows):
    start = {int(m[1]): i for i, s in enumerate(rows) if i >= 50 and (m := re.fullmatch(r'(20\d\d) 年浙江专升本英语试卷',s))}
    years = {}
    for year, begin in start.items():
        limit = start.get(year+1,len(rows))
        passage_starts = [i for i in range(begin,limit) if re.fullmatch(r'Passages?\s+(?:One|Two|Three|Four|[1-4])',rows[i],re.I)]
        assert len(passage_starts)==4,(year,passage_starts)
        units=[]
        for p, head in enumerate(passage_starts):
            num=p*5+1
            questions=[]
            cursor=head+1
            if re.match(r'Questions?\b',rows[cursor],re.I):
                cursor+=1
            first=next(i for i in range(cursor,limit) if re.match(fr'^{num}[.．]\s*',rows[i]))
            paragraphs=[clean(s) for s in rows[cursor:first] if clean(s)]
            cursor=first
            for n in range(num,num+5):
                stem = clean(re.sub(fr'^{n}[.．]\s*','',rows[cursor]))
                cursor+=1
                parts=[]
                while cursor<limit and len(re.findall(r'(?<![A-Za-z])[ABCD][.．]\s*', ' '.join(parts)))<4:
                    parts.append(rows[cursor]);cursor+=1
                opts = list(re.finditer(r'(?<![A-Za-z])([ABCD])[.．]\s*', ' '.join(parts)))
                text=' '.join(parts)
                options={m[1]:clean(text[m.end():opts[j+1].start() if j+1<len(opts) else None]) for j,m in enumerate(opts)}
                assert list(options)==list('ABCD') and all(options.values()),(year,n,options,parts)
                questions.append(dict(n=n,stem=stem,options=options))
                if n<num+4:
                    assert re.match(fr'^{n+1}[.．]\s*',rows[cursor]),(year,n,cursor,rows[cursor],parts)
            units.append(dict(id=f'r{p+1}',title='阅读理解',paragraphs=paragraphs, questions=questions))
        years[year]=units
    return years

if __name__ == '__main__':
    rows=json.loads(Path(sys.argv[1]).read_text())
    years=collect(rows)
    out=Path(sys.argv[2])
    for year,units in years.items():
        (out/f'reading-source-{year}.json').write_text(json.dumps(units,ensure_ascii=False,indent=1))
    print(f'{len(years)} papers, {sum(len(u["questions"]) for v in years.values() for u in v)} reading questions')
