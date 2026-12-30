// Windows pulls encrypted files over a pinned OpenSSH connection. No database or decryption keys.
import { spawn } from 'node:child_process';
import { createHash,randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir,lstat,rename,unlink,writeFile,readFile,statfs } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { join,dirname } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';

async function sum(file){
  const h=createHash('sha256');
  for await(const block of createReadStream(file))h.update(block);
  return h.digest('hex');
}
function ssh(root,host,action){
  if(!/^[a-z0-9][a-z0-9.-]{0,200}$/i.test(host))throw Error('Invalid host');
  const file=s=>join(root,s).replaceAll('\\','/');
  const sshPath=process.platform==='win32'?join(process.env.SystemRoot,'System32','OpenSSH','ssh.exe'):'/usr/bin/ssh';
  const args=['-F',file('empty_config'),'-T','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','ConnectTimeout=20',
    '-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile="'+file('known_hosts')+'"','-o','GlobalKnownHostsFile="'+file('empty_config')+'"',
    '-o','UpdateHostKeys=no','-o','PasswordAuthentication=no','-o','ClearAllForwardings=yes','-i',file('pull_key'),
    'zhixing-backup@'+host,action];
  return (async function*(){
    const child=spawn(sshPath,args,{stdio:['ignore','pipe','ignore'],windowsHide:true,timeout:900000});
    const finished=new Promise(resolve=>{
      child.once('error',()=>resolve(-1));child.once('close',code=>resolve(code));
    });
    try{
      for await(const data of child.stdout)yield data;
      if(await finished!==0)throw Error('SSH transfer unavailable. Check network, pinned host and download key.');
    }finally{if(child.exitCode===null)child.kill();}
  })();
}
export async function mirror(folder,remote,now=Date.now()){
  await mkdir(folder,{recursive:true,mode:0o700});
  let json='';
  for await(const buf of remote('list')){
    json+=buf.toString('utf8');
    if(json.length>100000)throw Error('Manifest too large');
  }
  const rows=JSON.parse(json);
  if(!Array.isArray(rows)||!rows.length||rows.length>128)throw Error('No usable archives');
  const result={checked:new Date(now).toISOString(),downloaded:0,verified:0,newest:0};
  for(const r of rows){
    if(!/^[a-f0-9]{64}$/.test(r.id)||!/^[a-f0-9]{64}$/.test(r.sha256)||
      !/^(age|gpg|enc|aes|sealed|p7m|encrypted)$/.test(r.ext)||!Number.isSafeInteger(r.size)||r.size<32||
      !Number.isSafeInteger(r.created)||r.created>now+3600000||r.created<0)throw Error('Invalid archive metadata');
    const dest=join(folder,new Date(r.created).toISOString().slice(0,10)+'-'+r.sha256+'.'+r.ext);
    const info=await lstat(dest).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(info){
      if(!info.isFile()||info.size!==r.size||await sum(dest)!==r.sha256)throw Error('Local copy changed. Preserve and move it before retrying.');
    }else{
      const disk=await statfs(folder);
      if(disk.bavail*disk.bsize<r.size+268435456)throw Error('Insufficient space for backup');
      const temp=dest+'.'+randomUUID()+'.part';
      try{
        let size=0;
        const limited=async function*(){
          for await(const block of remote('get '+r.id)){
            size+=block.length;
            if(size>r.size)throw Error('Unexpected length');
            yield block;
          }
        };
        await pipeline(limited(),createWriteStream(temp,{flags:'wx',mode:0o600}));
        if(size!==r.size||await sum(temp)!==r.sha256)throw Error('Archive verification failed');
        await rename(temp,dest);
        result.downloaded++;
      }finally{await unlink(temp).catch(()=>{});}
    }
    result.verified++;
    result.newest=Math.max(result.newest,r.created);
  }
  if(now-result.newest>48*3600000)throw Error('Latest backup is over 48 hours old');
  result.newest=new Date(result.newest).toISOString();
  return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const root=dirname(fileURLToPath(import.meta.url));
  const status=join(root,'status.json');
  try{
    const host=(await readFile(join(root,'host.txt'),'utf8')).trim();
    const result=await mirror(join(root,'archives'),action=>ssh(root,host,action));
    await writeFile(status,JSON.stringify({ok:true,...result},null,2));
    console.log('Verified encrypted archives:',result.verified,'New:',result.downloaded);
  }catch(error){
    const message=error.code||error.message;
    await writeFile(status,JSON.stringify({ok:false,checked:new Date().toISOString(),message},null,2));
    console.error(message);process.exitCode=1;
  }
}
