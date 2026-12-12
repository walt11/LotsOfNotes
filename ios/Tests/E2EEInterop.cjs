// Run with Node 24+ and the compiled E2EEInterop Swift fixture binary as the first argument.
// The stock renderer initializes in a disposable directory, without a network or user profile.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');

function loadStock(directory) {
    const app = process.argv[3] || '/Applications/Joplin.app';
    const file = fs.openSync(path.join(app,'Contents/Resources/app.asar'),'r');
    let javascript;
    try {
        const prefix = Buffer.alloc(16); fs.readSync(file,prefix,0,16,0);
        const json = Buffer.alloc(prefix.readUInt32LE(12)); fs.readSync(file,json,0,json.length,16);
        const entry = JSON.parse(json).files['main-html.bundle.js'];
        const bundle = Buffer.alloc(entry.size);
        fs.readSync(file,bundle,0,bundle.length,8+prefix.readUInt32LE(4)+Number(entry.offset));
        assert.equal(crypto.createHash('sha256').update(bundle).digest('hex'),'1c9d71338b9ff09705a6a461a05eb094ac08c912f05b65b3344f474226d4152f');
        javascript = bundle.toString();
    } finally { fs.closeSync(file); }
    const original = '});w7u();})();';
    assert.ok(javascript.includes(original));
    const pinned = javascript.replace(original,'});module.exports = () => ({Encryption:Vx().default, Logger:gr().default, Setting:An().default, fileDriver:_Xt().default, shimInit:RKt().shimInit, Shim:Nn().default});})();')
        .replaceAll('Qe("./node_modules/node-fetch/lib/index.js")','globalThis.fetch');
    const runtime = path.join(directory,'joplin.cjs');fs.writeFileSync(runtime,pinned);
    global.window = new EventTarget();
    const core = require(runtime)();
    core.shimInit({appVersion:'3.7.24'});
    core.Logger.initializeGlobalLogger(new core.Logger());
    core.Setting.value = key=>key==='appId'?'test.local':undefined;
    const driver = new core.fileDriver();
    core.Shim.fsDriver = ()=>driver;
    core.Shim.waitForFrame = async () => {};
    core.Encryption.fsDriver_ = driver;
    return core.Encryption.instance();
}

async function main() {
    const swift = process.argv[2];
    if (!swift || !fs.statSync(swift).isFile()) throw Error('Pass the compiled Swift interop executable as argument 1.');
    const directory = fs.mkdtempSync(path.join(os.tmpdir(),'lots-e2ee-interop-'));
    const file = name=>path.join(directory,name);
    const password = 'Fixture 🔑 e\u0301';
    try {
        const encryption = loadStock(directory), keys = [];
        // Desktop creates its nonce asynchronously. The GUI normally completes
        // many startup tasks before the first encryption request.
        const started = Date.now();
        while (!encryption.encryptionNonce_ && Date.now()-started < 4000)
            await new Promise(resolve=>setTimeout(resolve,5));
        assert.ok(encryption.encryptionNonce_,'The native encryption service did not initialize');
        for (let i=0;i<2;i++) {
            const key = await encryption.generateMasterKey(password); assert.equal(key.encryption_method,8);
            key.id = crypto.randomUUID().replaceAll('-',''); keys.push(key);
            await encryption.loadMasterKey(key,password);
        }
        const info = {version:3,e2ee:{value:true,updatedTime:1},activeMasterKeyId:{value:keys[0].id,updatedTime:1},
            masterKeys:keys,ppk:{value:null,updatedTime:0},appMinVersion:'3.0.0'};
        fs.writeFileSync(file('info.json'),JSON.stringify(info));
        const text = 'x'.repeat(65535)+'🌙\nA synthetic title\n\nBody e\u0301 with 📝.\n';
        fs.writeFileSync(file('string.txt'),text);
        const blob = crypto.randomBytes(3*encryption.chunkSize(9)+57);
        fs.writeFileSync(file('resource.bin'),blob);
        fs.writeFileSync(file('string.jed'),await encryption.encryptString(text,{masterKeyId:keys[1].id}));
        await encryption.encryptFile(file('resource.bin'),file('resource.jed'),{masterKeyId:keys[0].id});
        execFileSync(path.resolve(swift),[directory],{stdio:'inherit',timeout:120000});
        const swiftString = fs.readFileSync(file('swift-string.jed'),'ascii');
        const header = await encryption.decodeHeaderString(swiftString);
        assert.equal(header.masterKeyId, keys[0].id); assert.equal(header.encryptionMethod,10);
        assert.equal(await encryption.decryptString(swiftString),text);
        const swiftFileHeader = await encryption.decodeHeaderString(fs.readFileSync(file('swift-resource.jed'),'ascii').slice(0,45));
        assert.equal(swiftFileHeader.masterKeyId,keys[0].id); assert.equal(swiftFileHeader.encryptionMethod,9);
        await encryption.decryptFile(file('swift-resource.jed'),file('roundtrip.bin'));
        assert.deepEqual(fs.readFileSync(file('roundtrip.bin')),blob);
        console.log('PASS: stock Joplin encrypted with rotated keys for Swift and decrypted Swift Unicode text and resource output.');
    } finally {fs.rmSync(directory,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
