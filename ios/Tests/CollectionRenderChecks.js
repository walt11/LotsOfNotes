// osascript -l JavaScript ios/Tests/CollectionRenderChecks.js (from repository root)
ObjC.import('Foundation'); ObjC.import('AppKit'); ObjC.import('WebKit');
function run() {
    $.NSApplication.sharedApplication;
    const web = $.WebView.alloc.initWithFrame($.NSMakeRect(0,0,780,680));
    const read = file=>ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(file,$.NSUTF8StringEncoding,null));
    const swift = read('ios/LotsOfNotes/Integrations/NoteFileExporter.swift');
    function fragment(name) {
        const start = swift.indexOf('private static let '+name+' = #"""');
        const body = swift.indexOf('\n',start)+1, end = swift.indexOf('"""#',body);
        if (start < 0 || end < body) throw Error('Missing renderer '+name);
        return swift.slice(body,end);
    }
    const js = source=>ObjC.unwrap(web.stringByEvaluatingJavaScriptFromString(source));
    web.mainFrame.loadHTMLStringBaseURL('<meta charset="utf-8"><h1 id="heading"></h1><main></main>',$());
    const deadline = Date.now() + 5000;
    while(js('String(Boolean(document.querySelector("main")))') !== 'true') {
        if(Date.now() > deadline) throw Error('WebKit did not load the native export document');
        $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(.05));
    }
    js(read('ios/LotsOfNotes/Editor/Vendor/marked.min.js'));
    js(read('ios/LotsOfNotes/Editor/Vendor/katex.min.js'));
    js(read('app/formula.js'));
    const ref='1'.repeat(32), missing='2'.repeat(32), photo='3'.repeat(32);
    const note='# A heading\n\n$x^2$ and **Bold** and [Another](:/'+ref+'). [Map.pdf](:/'+missing+')\n\n![Scan](:/'+photo+')\n\n<script>window.lotsExecuted=1</script> <img src="https://invalid.test/tracker" onerror="window.lotsExecuted=2"/>';
    const result=js('(()=>{try{return JSON.stringify((function(input,markdown,heading){'+fragment('prepare')+'})('+JSON.stringify(note)+',true,"Export"))}catch(e){return e.message+" - "+e.stack}})()');if(!result.startsWith('{')) throw Error(String(result));
    const refs=JSON.parse(result);
    if (refs[ref]!==false || refs[missing]!==false || refs[photo]!==true) throw Error('Resource gathering failed');
    const resolve=(key,filename,missing)=>js('(function(key,filename,missing){'+fragment('resolve')+'})('+[key,filename,missing].map(JSON.stringify).join(',')+')');
    resolve(ref,'Another (2).html',''); resolve(missing,'','Map.pdf'); resolve(photo,'','Scan');
    const html=js('document.querySelector("main").innerHTML');
    if (!html.includes('<math') || !html.includes('<msup>') || !html.includes('<strong>Bold</strong>') || !html.includes('<h1>A heading</h1>') ||
        !html.includes('Another%20(2).html') || !html.includes('Map.pdf (attachment unavailable offline)') ||
        !html.includes('Scan (attachment unavailable offline)') || /invalid.test|<script|onerror/i.test(html) ||
        js('String(Boolean(window.lotsExecuted))')!=='false') throw Error('Unsafe or incomplete HTML export');
    const rich='<h2 id="part">Title</h2><a href="#part">Jump</a><ol start="4"><li value="8">Eight</li></ol><img src=":/'+photo+'"><a href=":/'+photo+'">image.jpeg</a>';
    js('document.querySelector("main").replaceChildren()');
    js('(function(input,markdown,heading){'+fragment('prepare')+'})('+JSON.stringify(rich)+',false,"Portable")');
    js('(async function(key,dataURL,originalURL){'+fragment('fill')+'})("'+photo+'","data:image/png;base64,AA==","data:image/jpeg;base64,AQ==")');
    const portable=js('document.querySelector("main").innerHTML');
    for (const part of ['href="#part"', 'start="4"','value="8"','src="data:image/png;base64,AA=="','href="data:image/jpeg;base64,AQ=="'])
        if(!portable.includes(part))throw Error('Export dropped '+part);
    return 'PASS: native WebKit legacy Markdown and rendered equations, links inside a collection, offline attachment labels, active content and remote image removal.';
}
