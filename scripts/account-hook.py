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
    return bundle.replace(anchor, code + anchor)
