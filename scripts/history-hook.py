"""Pass the pinned Joplin revision model and reconstruction service to the note history view."""


def patch_renderer(bundle: bytes) -> bytes:
    anchor = b"window.lotsRuntime = {"
    if bundle.count(anchor) != 1:
        raise ValueError("The Joplin service hook must run before the history hook.")
    extra = b"""window.lotsHistoryRuntime = {
        revisions:G1e().default, get service() { return L7().default.instance(); },
        note:i7u.default, settings:oSe.default
    }, """
    return bundle.replace(anchor, extra + anchor)
