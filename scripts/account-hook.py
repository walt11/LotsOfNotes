"""Expose pinned Joplin account services to the trusted top-level UI once."""

def patch_renderer(bundle: bytes) -> bytes:
    # The profile and credential store must be ready before saving preferences.
    # This runs in BaseApplication startup, before it initializes ResourceFetcher,
    # the desktop Redux middleware, and scheduled synchronizations.
    load_anchor = b"await(0,PAl.loadKeychainServiceAndSettings)(n.keychainEnabled?[dAl.default,uAl.default]:[]),"
    if bundle.count(load_anchor) != 1:
        raise ValueError("Could not locate Joplin's profile settings load.")
    bundle = bundle.replace(load_anchor, load_anchor +
        b'await Qe(Qe("path").join(process.resourcesPath,"app.asar","lots","sync-policy.js"))(xo.default),')
    anchor = b"window.lotsRuntime = {"
    if bundle.count(anchor) != 1:
        raise ValueError("The Joplin service hook must run before the account hook.")
    code = b"""window.lotsAccountRuntime = {
        get share() { return fO().default.instance(); }, shareModule: fO(),
        reg: Nl().reg, targets: ly().default, syncInfo: xf(), keys: H8(),
        get encryption() { return Vx().default.instance(); },
        get worker() { return HV().default.instance(); },
        fingerprint: U7().ppkPublicKeyFingerprint,
        settings: oSe.default, folder: r7u.default, store: n7u.default().store()
    }, """
    policy = b'Qe(Qe("path").join(process.resourcesPath,"app.asar","lots","sync-policy.js")).health'
    # Bind to the pinned upstream implementation. Abort packaging on anchor drift.
    def edit(before, after):
        nonlocal bundle
        if bundle.count(before) != 1:
            raise ValueError("Synchronizer hook mismatch: " + before.decode())
        bundle = bundle.replace(before, after)
    edit(b'let m=null,g=null,y=!1,b=new Map;try{try{await wEe.default.updateAllShareIds',
         b'try{await wEe.default.updateAllShareIds')
    edit(b'try{this.resourceService()&&(Fs.info("Indexing resources...")',
         b'let m=null,g=null,y=!1,b=new Map,lotsRun=null;try{if(u===9)'+policy+b'.preflight($v.default,this);try{this.resourceService()&&(Fs.info("Indexing resources...")')
    edit(b'await T.serializeAndUploadItem($,j,B)}catch(Z){',
         b'await T.serializeAndUploadItem($,j,B)}catch(Z){if(lotsRun&&B.type_===BT.default.TYPE_NOTE)lotsRun.uncertainUpload(B);')
    edit(b're.updated_time>B.sync_time?(Q=h(B),H="both remote and local have changes")',
         b're.updated_time>B.sync_time&&!(lotsRun&&B.type_===BT.default.TYPE_NOTE&&await lotsRun.cropRefresh($,B,re))?(Q=h(B),H="both remote and local have changes")')
    edit(b'let P=await(0,JS.fetchSyncInfo)(this.api());Fs.info',
         b'let P=await(0,JS.fetchSyncInfo)(this.api());if(u===9){lotsRun=await '+policy+b'.begin($v.default,!!P.version,this);await lotsRun.trash()}Fs.info')
    edit(b'(P,...M)=>this.apiCall(P,...M),this.api(),P=>this.dispatch(P));let D=new Set',
         b'(P,...M)=>this.apiCall(P,...M),this.api(),P=>this.dispatch(P),lotsRun);let D=new Set')
    edit(b'xN.default=async(e,t,n,r,i,a)=>{let s=i.supportsMultiDelete,l=await Q7.default.deletedItems(e);',
         b'xN.default=async(e,t,n,r,i,a,lotsRun)=>{let s=i.supportsMultiDelete,l=await Q7.default.deletedItems(e);lotsRun?.outgoing(l.filter(row=>[1,2].includes(row.item_type)).map(row=>row.item_id+"@"+row.deleted_time));')
    edit(b'for(let X=0;X<$.length;X++){if(this.cancelling()||this.testingHooks_.indexOf("cancelDeltaLoop2")',
         b'if(lotsRun&&!this.cancelling())await lotsRun.page($,U,gd.default,this.downloadQueue_);for(let X=0;X<$.length;X++){if(this.cancelling()||this.testingHooks_.indexOf("cancelDeltaLoop2")')
    # Being offline does not change who is signed in. Keep the last known user.
    edit(b'VD.default.setValue("sync.userId",this.api().userId)',
         b'this.api().userId&&VD.default.setValue("sync.userId",this.api().userId)')
    # Never advance the cursor past deferred folder deletes. On cancellation or
    # a failed page, return the most recent safe context to the registry.
    edit(b'if(!V){if(t.saveContextHandler){let X=Object.assign({},B.context);',
         b'if(!V&&!this.cancelling()){if(!L.size&&t.saveContextHandler){let X=Object.assign({},B.context);')
    edit(b't.saveContextHandler({delta:X})}if(!B.hasMore)',
         b't.saveContextHandler({delta:X}),p.delta=X}if(!B.hasMore)')
    edit(b'if(p.delta=M||s.delta,!this.cancelling())for(let F of L)',
         b'if(!this.cancelling())for(let F of L)')
    edit(b'await wEe.default.delete(F,$)}this.cancelling()||await gd.default.deleteOrphanSyncItems()',
         b'await wEe.default.delete(F,$)}if(!this.cancelling()){p.delta=M||p.delta;await gd.default.deleteOrphanSyncItems()}')
    edit(b'(!vEe.default.fetchRequestCanBeRetried(x)||T)&&(this.progressReport_.errors.push(x),this.logLastRequests())',
         b'u===9&&vEe.default.fetchRequestCanBeRetried(x)?this.progressReport_.errors.push("Network unavailable"):(!vEe.default.fetchRequestCanBeRetried(x)||T)&&(this.progressReport_.errors.push(x),this.logLastRequests())')
    edit(b'for(let[x,T]of b)this.pendingPlaintextUploadConfirmations_',
         policy+b'.finish(this);for(let[x,T]of b)this.pendingPlaintextUploadConfirmations_')
    code = code.replace(b'get share()', b'health:'+policy+b',get share()')
    return bundle.replace(anchor, code + anchor)
