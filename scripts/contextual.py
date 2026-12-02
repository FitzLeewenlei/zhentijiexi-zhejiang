"""Select a contextual gloss for expressions whose literal dictionary sense can mislead."""
import re,json
from pathlib import Path

WORD_FORMS=json.loads((Path(__file__).resolve().parents[1]/"content"/"word-forms.json").read_text())

# A phrase can span several words. The sense belongs to its specified head.
EXPRESSIONS = [
    (r'\b(look(?:s|ed|ing)?)\s+forward\s+to\b', '期待'), (r'\b(look(?:s|ed|ing)?)\s+after\b','照料'),
    (r'\b(look(?:s|ed|ing)?)\s+for\b','寻找'), (r'\b(look(?:s|ed|ing)?)\s+into\b','调查'),
    (r'\b(look(?:s|ed|ing)?)\s+up\s+to\b','敬仰'), (r'\b(look(?:s|ed|ing)?)\s+at\b','看'),
    (r'\b(tak(?:e|es|ing)|took|taken)\s+part\s+in\b','参加'), (r'\b(tak(?:e|es|ing)|took|taken)\s+(?:good\s+)?care\s+of\b','照顾'),
    (r'\b(tak(?:e|es|ing)|took|taken)\s+advantage\s+of\b','利用'), (r'\b(tak(?:e|es|ing)|took|taken)\s+place\b','发生'),
    (r'\b(pay(?:s|ing)?|paid)\s+(?:(?:more|much|close|special)\s+)?attention\s+to\b','注意'),
    (r'\b(giv(?:e|es|ing)|gave|given)\s+up\b','放弃'), (r'\b(mak(?:e|es|ing)|made)\s+up\s+for\b','弥补'),
    (r'\b(mak(?:e|es|ing)|made)\s+sense\b','讲得通'), (r'\b(get(?:s|ting)?|got)\s+together\b','相聚'),
    (r'\b(get(?:s|ting)?|got)\s+rid\s+of\b','摆脱'), (r'\b(come|comes|coming|came)\s+up\s+with\b','想出'),
    (r'\b(lead(?:s|ing)?|led)\s+to\b','导致'), (r'\b(depend(?:s|ed|ing)?)\s+on\b','取决于'),
    (r'\b(carr(?:y|ies|ied|ying))\s+out\b','实施'), (r'\b(turn(?:s|ed|ing)?)\s+out\s+(?:to|that)\b','结果是'),
    (r'\b(point(?:s|ed|ing)?)\s+out\b','指出'), (r'\b(f(?:ind|inds|inding|ound))\s+out\b','弄清'),
    (r'\b(run|runs|running|ran)\s+out\s+of\b','用尽'), (r'\b(deal|deals|dealing|dealt)\s+with\b','应对'),
    (r'\b(result(?:s|ed|ing)?)\s+in\b','导致'), (r'\b(result(?:s|ed|ing)?)\s+from\b','由……引起'),
    (r'\b(as)\s+a\s+result\b','因此'), (r'\b(in)\s+fact\b','事实上'), (r'\b(for)\s+(?:instance|example)\b','例如'),
    (r'\baccording\s+(to)\b','依照'), (r'\b(reach(?:ed|es|ing)?)\s+(?:a|an)\s+agreement\b','达成'),
    (r'\b(play(?:s|ed|ing)?)\s+(?:an?\s+)?(?:important\s+|vital\s+|key\s+)?role\b','起作用'),
    (r'\b(head)\s+teacher\b','首席的（head teacher 指校长）'),
    (r'\b(primary)\s+schools?\b','小学教育的'), (r'\b(?:school|new|final|spring|fall|summer)\s+(term)\b','学期'),
    (r'\bschool\s+(diary)\b','日程表'), (r'\b(?:good|daily|a)\s+(routine)\b','固定作息'),
    (r'\bhelp(?:s|ed)?\s+with\s+(nerves)\b','紧张情绪'), (r'\b(?:school|teaching)\s+(staff)\b','教职员工'),
    (r'\bat\s+the\s+(age)\s+of\b','年龄'), (r'\bin\s+(charge)\s+of\b','负责'),
    (r'\bby\s+no\s+(means)\b','方法（by no means 意为绝不）'),
    (r'\b(high)\s+school\b','中等教育的'), (r'\b(current)\s+(?:situation|state|generation|level|rate)\b','目前的'),
    (r'\bgo(?:es|ing)?\s+to\s+(bed)\b','床（go to bed 指就寝）'), (r'\bthe\s+(wild)\b','野外'),
    (r'\bnational\s+(holiday)\b','假日'), (r'\b(?:break|lunch)\s+(time)\b','时段'),
    (r'\b(?:catch|caught)\s+(sight)\s+of\b','看见'),
]
COMPILED = [(re.compile(rule,re.I),meaning) for rule,meaning in EXPRESSIONS]
NAMES = {'sandie':'桑迪（人名）','andrews':'安德鲁斯（姓氏）','penwortham':'彭沃瑟姆（校名用词）','goodall':'古道尔（姓氏）','london':'伦敦','paris':'巴黎','china':'中国','chinese':'中国的','america':'美国','africa':'非洲','antarctica':'南极洲','britain':'英国','england':'英格兰','asia':'亚洲','india':'印度','japan':'日本','canada':'加拿大','australia':'澳大利亚','europe':'欧洲','france':'法国','germany':'德国','oxford':'牛津','zhejiang':'浙江','shanghai':'上海','beijing':'北京','april':'四月','january':'一月','february':'二月','march':'三月','may':'五月','june':'六月','july':'七月','august':'八月','september':'九月','october':'十月','november':'十一月','december':'十二月','monday':'星期一','tuesday':'星期二','wednesday':'星期三','thursday':'星期四','friday':'星期五','saturday':'星期六','sunday':'星期日','christmas':'圣诞节','english':'英语','jane':'简（人名）'}

def contextual(text,rows):
    gloss={}
    for pattern,meaning in COMPILED:
        for match in pattern.finditer(text):gloss[str(match.start(1))]=meaning
    for a,b,p,*_ in rows:
        w=text[a:b].lower().replace('’',"'").rstrip('.')
        if w in WORD_FORMS:
            gloss[str(a)]=WORD_FORMS[w][1]
        elif w=='y' and re.search(r'\bgeneration\s*$',text[:a],re.I):gloss[str(a)]='Y 世代中的字母'
        elif p=='link' and w in ('is','are','was','were','be','am','being','been'):
            if re.search(r'\bthere\s*$',text[:a],re.I):gloss[str(a)]='有'
            elif re.match(r'\s+(?:at|in|on|near|under)\b',text[b:],re.I):gloss[str(a)]='在'
            else:gloss[str(a)]='是' if not re.match(r'\s+(?:very|rather|too|more|even|happy|important|different|clear|easy|hard|difficult|possible|necessary|interested|likely)\b',text[b:],re.I) else '处于某种状态'
        elif p=='link' and w.lower() in ('became','becomes','become','becoming','grew','grow','grows','grown','turn','turns','turned'):gloss[str(a)]='变得'
        elif p=='link' and w.lower() in ('looks','look','looked','seems','seem','seemed','appeared','appears'):gloss[str(a)]='显得'
        elif p=='proper' and w in NAMES and w not in ('chinese',):gloss[str(a)]=NAMES[w]
        elif w=='english' and p=='adj':gloss[str(a)]='英语的' if re.search(r'\b(?:lessons?|teachers?|language|words?|classes?|exams?)\b',text[b:b+13],re.I) else '英国的'
        elif w=='chinese' and p=='adj':gloss[str(a)]='中国的'
    return gloss
