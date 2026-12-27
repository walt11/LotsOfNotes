'use strict';
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const {promisify} = require('node:util');
const derive = promisify(crypto.pbkdf2);
const magic = Buffer.from('LONENC01');
const header = 36, overhead = header + 16;
const encrypted = data => data.subarray(0,8).equals(magic);
const invalid = () => Error('Wrong password or damaged encrypted backup. No changes were made.');
async function fromPassword(password,salt=crypto.randomBytes(16)) {
  if (!password || salt.length !== 16) throw invalid();
  return codec(await derive(password,salt,600000,32,'sha256'),salt);
}
function codec(key,salt) {
  if (salt.length !== 16 || key.length !== 32) throw invalid();
  function begin(path) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(path));
    return {cipher,prefix:Buffer.concat([magic,salt,iv])};
  }
  function decipher(path,prefix,tag) {
    if (!encrypted(prefix) || !prefix.subarray(8,24).equals(salt)) throw invalid();
    const d = crypto.createDecipheriv('aes-256-gcm',key,prefix.subarray(24,36));
    d.setAuthTag(tag);
    d.setAAD(Buffer.from(path));
    return d;
  }
  function seal(path,bytes) {
    const {cipher,prefix} = begin(path);
    return Buffer.concat([prefix,cipher.update(bytes),cipher.final(),cipher.getAuthTag()]);
  }
  function open(path,bytes) {
    try {
      if(bytes.length<overhead) throw invalid();
      const d=decipher(path,bytes.subarray(0,header),bytes.subarray(-16));
      return Buffer.concat([d.update(bytes.subarray(header,-16)),d.final()]);
    } catch { throw invalid(); }
  }
  // Writes to a private staging directory only. A failed authentication
  // discards the staged bytes before they can reach Joplin.
  async function transfer(input,size,relative,destination,writing) {
    const hash=crypto.createHash('sha256');
    let out,valid=false;
    try {
      let transform, start=0, end=size;
      if (destination!==true) out=await fs.open(destination,'wx',0o600);
      if(writing) {
        const {cipher,prefix}=begin(relative);
        await out.writeFile(prefix);
        transform=cipher;
      } else {
        if(size<overhead)throw invalid();
        const read=async (length,position)=>{
          const {bytesRead,buffer}=await input.read(Buffer.alloc(length),0,length,position);
          if(bytesRead!==length)throw invalid();
          return buffer;
        };
        transform=decipher(relative,await read(header,0),await read(16,size-16));
        start=header;end-=16;
      }
      let offset=start;
      const buffer=Buffer.alloc(256*1024);
      while(offset<end){
        const {bytesRead}=await input.read(buffer,0,Math.min(buffer.length,end-offset),offset);
        if(!bytesRead)throw invalid();
        offset+=bytesRead;
        const bytes=buffer.subarray(0,bytesRead),result=transform.update(bytes);
        hash.update(writing?bytes:result);
        if(out)await out.writeFile(result);
      }
      try { transform.final(); } catch { throw invalid(); }
      if(writing)await out.writeFile(transform.getAuthTag());
      if((await input.stat()).size!==size)throw invalid();
      valid=true;
      return hash.digest('hex');
    } finally {
      if(out){
        await out.close();
        if(!valid)await fs.rm(destination,{force:true});
      }
    }
  }
  return {seal,open,transfer,dispose:()=>key.fill(0)};
}

function install({ipcMain, trustedWorkspace, safeStorage}) {
  ipcMain.handle('lots:backup-secret',async(event,action,value)=>{
    if(!trustedWorkspace(event)||typeof value!=='string'||value.length>16384||!safeStorage.isEncryptionAvailable())return;
    try {
      if(action==='wrap'&&value.length>=12)
        return safeStorage.encryptString('lots-backup-v1:'+value).toString('base64');
      if(action==='derive'){
        const text=safeStorage.decryptString(Buffer.from(value,'base64'));
        if(!text.startsWith('lots-backup-v1:'))return;
        const salt=crypto.randomBytes(16);
        const key=await derive(text.slice(15),salt,600000,32,'sha256');
        if(trustedWorkspace(event))return {key,salt};
      }
    } catch { return; }
  });
}
module.exports={codec,encrypted,fromPassword,install,overhead};
