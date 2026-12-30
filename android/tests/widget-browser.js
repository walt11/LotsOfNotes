// Synthetic Android widget tests. Run in a browser with the shared editor and widgets.js.
function checkWidgetTasks() {
    const note = (body,markup_language=2) => ({body,title:'Tasks',f:{markup_language}});
    const assert = (ok,message)=>{ if (!ok) throw Error(message); };
    const r = note('<ul class="joplin-checklist"><li>First<ul><li><input type="checkbox">Nested</li></ul></li><li><input type="checkbox">Last</li></ul>');
    const lines = widgetLines(r);
    assert(pendingTasks(r).map(t=>t.text).join('/')==='First/Nested/Last','task list differs from widget');
    assert(lines.length===3,'missing task');
    const changed = note(toggleBody(r,new Map([[0,true]])));
    assert(widgetLines(changed).map(x=>Number(x.checked)).join('')==='100','tapped task changed a different row');
    assert(lines[0].text==='First','nested text repeated');
    const md = note('    - [ ] literal code\n\n- [ ] real',1);
    assert(pendingTasks(md).map(t=>t.text).join('/')==='real','code appeared in the task list');
    const toggled = toggleBody(md,new Map([[0,true]]));
    assert(toggled==='    - [ ] literal code\n\n- [x] real','indented example changed');
    const imported = note('<ol data-checked="true"><li>Read</li><li>Write</li></ol>');
    assert(widgetLines(note(toggleBody(imported,new Map([[1,false]])))).map(x=>Number(x.checked)).join('')==='10','imported list flag');
    return 'PASS: Android widget task targeting, nested labels, code and imported flags';
}
