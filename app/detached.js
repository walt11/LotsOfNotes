let markup, current;
const finder = LotsFindReplace.mount(document.querySelector('.ln-find'), {
  getNote: () => current,
  getBody: () => document.querySelector('main .lon-rich'),
  // The owner only opens a detached view for one authorized, private note.
  canAccess: note => !!current && note === current
});
document.addEventListener('keydown', event => {
  if (!event.defaultPrevented && event.key === 'Escape' && !document.querySelector('.ln-find').hidden) {
    event.preventDefault();
    finder.close();
  }
});
const applyWriting = values => LotsWritingSettings.applyAppearance(document.body,values);
const writer=LotsEditor.mount(document.querySelector('main'),{
  capabilities:{internalLink:false,attach:false,formula:false,info:false,notebook:false},
  renderMarkdown:()=>markup,
  onChange:snapshot=>{writer.setStatus('Saving…');writerBridge.send(snapshot);}
});
writerBridge.receive(data=>{
  if (data.action === 'writing-settings') return applyWriting(data.writing);
  if (data.action === 'undo' || data.action === 'redo') return LotsEditor.menuHistory(data.action);
  if (data.action === 'find-next' || data.action === 'find-previous')
    return document.querySelector('.ln-find').hidden ? finder.open(false) : finder.next(data.action === 'find-next' ? 1 : -1);
  if (data.action === 'find' || data.action === 'replace') return finder.open(data.action === 'replace');
  if(data.message){writer.setStatus(data.message);return;}
  applyWriting(data.writing);
  current = data;
  markup=data.markup;
  writer.open(data);
  writer.focusBody();
});
