// Forced command for a dedicated, non-administrative, read-only SSH identity.
// The supplied directory must only contain completed, encrypted backup archives.
import { createHash } from 'node:crypto';
import { open,readdir,lstat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { isAbsolute,join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
const safe=/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}\.(age|gpg|enc|aes|sealed|p7m|encrypted)$/i;

export async function serve(folder,request,output){
  if(!isAbsolute(folder)||!(await lstat(folder)).isDirectory())throw Error('Choose a dedicated backup directory');
  if(!/^(list|get [a-f0-9]{64})$/.test(request||''))throw Error('Read-only backup command required');
  const rows=[];
  for(const name of await readdir(folder)){
    if(!safe.test(name))continue;
    const file=join(folder,name);
    const meta=await lstat(file);
    if(!meta.isFile()||meta.size<32)continue;
    const id=createHash('sha256').update(name+'\n'+meta.size+'\n'+meta.mtimeMs).digest('hex');
    const row={id,size:meta.size,created:Math.trunc(meta.mtimeMs),ext:name.split('.').pop().toLowerCase()};
    if(request!=='list'&&request!=='get '+id)continue;
    const fd=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
    try{
      const current=await fd.stat();
      if(!current.isFile()||current.ino!==meta.ino||current.size!==meta.size||current.mtimeMs!==meta.mtimeMs)throw Error('Archive changed');
      if(request!=='list'){
        await pipeline(fd.createReadStream({autoClose:false}),output);
        return;
      }
      const hash=createHash('sha256');
      for await(const block of fd.createReadStream({autoClose:false}))hash.update(block);
      rows.push({...row,sha256:hash.digest('hex')});
    }finally{await fd.close();}
  }
  if(request!=='list'||!rows.length||rows.length>128)throw Error('Archive missing or staging directory needs review');
  output.end(JSON.stringify(rows.sort((a,b)=>b.created-a.created)));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await serve(process.argv[2],process.env.SSH_ORIGINAL_COMMAND,process.stdout);}
  catch(e){console.error('Backup export failed:',e.code||e.name);process.exitCode=1;}
}
