"""Connect LotsOfNotes to the model instances already initialized by Joplin 3.7.24."""
from hashlib import sha256


def patch_renderer(bundle: bytes) -> bytes:
    # These names belong to this exact esbuild artifact. Fail closed on every other
    # build, including future Joplin versions with similar-looking binding names.
    if sha256(bundle).hexdigest() != "1c9d71338b9ff09705a6a461a05eb094ac08c912f05b65b3344f474226d4152f":
        raise ValueError("Unsupported Joplin renderer. This build requires Joplin Desktop 3.7.24 for Apple silicon.")
    anchor = b"!s||!s.action?(DJo(),wn(U9u))"
    if bundle.count(anchor) != 1:
        raise ValueError("Could not locate the Joplin startup hook")
    # The models, store and command service stay in the trusted top-level renderer.
    # Our separate script consumes this one-time handoff and removes it from window.
    inject = b"""!s||!s.action?(DJo(),wn(U9u),
        window.lotsRuntime = {
            Note:i7u.default, Folder:r7u.default, Tag:o7u.default, NoteTag:a7u.default,
            Resource:qJo.default, ResourceFetcher:$V().default, DecryptionWorker:HV().default,
            Setting:oSe.default, bridge:Ose.default(),
            shim:u7u.default, store:n7u.default().store(), commands:Gi().default.instance(),
            itemIsReadOnly:lN().itemIsReadOnlySync, source:Vp().default.SOURCE_UNSPECIFIED,
            isSoleCacheWorkspace:()=>Qe('electron').ipcRenderer.sendSync('lotsofnotes:cache-single-workspace'),
            readUpNoteIndex:()=>Qe(Qe('path').join(process.resourcesPath,'app.asar','lots','upnote-index.js'))(),
            backupCodec:Qe(Qe('path').join(process.resourcesPath,'app.asar','lots','backup-codec.js')),
            backupSecret:(action,value)=>Qe('electron').ipcRenderer.invoke('lots:backup-secret',action,value),
            reliability:Qe(Qe('path').join(process.resourcesPath,'app.asar','lots','reliability.js')),
            createAttachmentCache:Qe(Qe('path').join(process.resourcesPath,'app.asar','lots','attachment-cache.js')),
            fs:Qe('fs').promises, path:Qe('path'), crypto:Qe('crypto'),
            MarkdownIt:tMt(), MarkdownTasks:Tcr().default.plugin, MarkdownMark:qpr(), HtmlParser:sWe().Parser,
            Katex:Ccr(), MarkdownMath:zcr().default.plugin,
            runAttachmentPreview:(kind,page,side,bytes,frame)=>new Promise((resolve,reject)=>{
                const executable=Qe('path').join(process.resourcesPath,'..','MacOS',kind==='xps'?'LotsXPSPreview':'LotsAttachmentPreview');
                const child=Qe('child_process').execFile(executable,[kind,String(page),String(side),...(frame?[frame]:[])],
                    {encoding:'buffer',timeout:frame?30000:9000,killSignal:'SIGKILL',maxBuffer:(frame?257:12)*1024*1024},
                    (error,result)=>error?reject(new Error('Preview unavailable')):resolve(result));
                child.stdin.on('error',()=>{});
                child.stdin.end(bytes);
            }),
            pathToFileURL:Qe('url').pathToFileURL
        }, window.dispatchEvent(new Event('lots-runtime-ready')))"""
    bundle = bundle.replace(anchor, inject)
    # A batch with one statement, such as saving a note, skips the lock and can land
    # inside another batch's transaction. If that batch fails, its rollback erases the
    # note after the save was reported. Make every batch take its turn.
    unlocked = (b"async transactionExecBatch(t){if(t.length<=0)return;"
                b"if(t.length===1){let r=this.wrapQuery(t[0]);await this.exec(r.sql,r.params);return}"
                b"let n=await this.batchTransactionMutex_.acquire();try{")
    if bundle.count(unlocked) != 1:
        raise ValueError("Could not locate the Joplin batch writer")
    bundle = bundle.replace(unlocked, b"async transactionExecBatch(t){if(t.length<=0)return;"
                b"let n=await this.batchTransactionMutex_.acquire();"
                b"if(t.length===1)try{let r=this.wrapQuery(t[0]);await this.exec(r.sql,r.params);return}finally{n()}"
                b"try{")
    # A setting registered while a save waits for the keychain is missing from its
    # list of rows to replace. The save then fails on a duplicate row.
    insert = b"r.push(SPa.default.insertQuery(this.tableName(),{key:a.key,value:s}))}return{valuesForFile:n,queries:r}"
    if bundle.count(insert) != 1:
        raise ValueError("Could not locate the Joplin settings writer")
    return bundle.replace(insert, b"(t.includes(a.key)||r.push({sql:'DELETE FROM settings WHERE key = ?',params:[a.key]})," +
                          insert.replace(b"}return", b")}return"))
