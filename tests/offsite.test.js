import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,symlink,readFile,rm,readdir,utimes} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough} from 'node:stream';
import {randomBytes} from 'node:crypto';
import {serve} from '../deploy/offsite/source.mjs';
import {mirror} from '../deploy/offsite/client.mjs';

test('only finished archives are served and interrupted backups cannot replace verified files',async()=>{
  const source=await mkdtemp(join(tmpdir(),'source-')),dest=await mkdtemp(join(tmpdir(),'copies-'));
  let broken=false;
  const remote=action=>{
    const sink=new PassThrough();
    if(broken&&action.startsWith('get '))sink.end('partial');
    else serve(source,action,sink).catch(e=>sink.destroy(e));
    return sink;
  };
  try{
    const plain=join(source,'a.sql');
    const archive=join(source,'today.age');
    const bytes=randomBytes(90000);
    await writeFile(plain,bytes);
    await writeFile(archive,bytes);
    await writeFile(archive+'.part',bytes);
    if(process.platform!=='win32')await symlink(plain,join(source,'link.enc'));
    await assert.rejects(serve(source,'get a.sql',new PassThrough()));
    const first=await mirror(dest,remote);
    assert.equal(first.downloaded,1);
    assert.equal((await mirror(dest,remote)).downloaded,0);
    const copy=join(dest,(await readdir(dest))[0]);
    assert.deepEqual(await readFile(copy),bytes);
    await writeFile(join(source,'next.enc'),randomBytes(123));
    broken=true;
    await assert.rejects(mirror(dest,remote));
    assert.equal((await readdir(dest)).length,1);
    broken=false;
    assert.equal((await mirror(dest,remote)).verified,2);
    await writeFile(copy,'corrupted');
    await assert.rejects(mirror(dest,remote),/Local copy changed/);
    await writeFile(copy,bytes);
    await utimes(archive,new Date(),new Date());
    await assert.rejects(mirror(dest,remote,Date.now()+86400000*4),/48 hours/);
  }finally{
    await rm(source,{recursive:true,force:true});await rm(dest,{recursive:true,force:true});
  }
});
