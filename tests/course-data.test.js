import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lessonDoc,lessonList,forStudent,prepareVersion,assessable} from '../server/lessons.js';
import {parseQuestions} from '../admin/docx.js';

test('read and edit all lesson formats without losing question identity or exposing a key',async()=>{
  const refs=await lessonList({query:()=>[[]]});
  assert.equal(refs.length,618);
  for(const {lesson} of refs){
    const doc=await lessonDoc(null,lesson,0);
    const next=prepareVersion(structuredClone(doc.body),doc);
    const paper=forStudent(next);
    assert.deepEqual(paper.questions.map(q=>q.n),doc.body.questions.map(q=>q.n));
    for(const q of paper.questions)assert.ok(!('answer' in q || 'why' in q || 'reject' in q || 'alternative' in q));
    if(lesson==='zhejiang:2016:cloze'){
      const q=next.questions.find(q=>q.n==='52');
      assert.equal(q.answer,'from');
      assert.ok(!assessable(next,q));
    }
  }
});
test('Word import keeps multi-line stems, option text and references separate',()=>{
  const d=parseQuestions('Passage\n1. Which?\nSecond line\nA. One\nB. Two\n答案：A\n解析：One\n2. Translate.');
  assert.equal(d.passage,'Passage');
  assert.equal(d.questions[0].stem,'Which?\nSecond line');
  assert.equal(d.questions[0].answer,'A');
  assert.equal(d.questions.length,2);
  assert.throws(()=>parseQuestions('No questions'));
});
