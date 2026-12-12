// Run inside the disposable workspace test renderer. deliver() must dispatch an OS-style open-url event in its
// test main process.
async function verifyClipperBrowser(deliver) {
  const api = window.notesAPI, selector = '[role="dialog"][aria-label="Save web clip"]';
  const wait = async fn => {
    for (let i = 0; i < 160; i++) {
      const result = await fn();
      if (result)
        return result;
      await new Promise(r => setTimeout(r, 25));
    }
    throw new Error('Clipper UI timed out');
  };
  window.LotsClipper.installBookmark();
  const setup = await wait(() => document.querySelector('[aria-label="Install Web Clipper"]'));
  if (!setup.querySelector('a[draggable="true"]').getAttribute('href').startsWith('javascript:'))
    throw new Error('Missing bookmark URL');
  setup.querySelector('footer button:last-child').click();
  const clip = {
    kind: 'selection',
    title: 'Mac clipping fixture',
    text: 'Clipped <em>literal</em>\n\nSecond paragraph',
    source: 'https://example.test/read?id=7&private=purge#hide',
    truncated: false
  };
  const uri = 'lotsofnotes://clip/#v1.' + Buffer.from(JSON.stringify(clip)).toString('base64url');
  const count = async () => (await api.snapshot()).notes.length, before = await count();
  const otherSheet=document.createElement('section');
  otherSheet.setAttribute('aria-modal','true');
  otherSheet.setAttribute('role','dialog');
  otherSheet.textContent='Another active sheet';
  document.getElementById('lots-app').append(otherSheet);
  await deliver(uri);
  await new Promise(r=>setTimeout(r,120));
  if(document.querySelector(selector))throw new Error('Clip opened under another sheet');
  otherSheet.remove();
  let dialog = await wait(() => document.querySelector(selector));
  if (dialog.querySelector('textarea').value !== clip.text || dialog.textContent.includes('private=purge'))
    throw new Error('Unexpected clipping preview');
  if (await count() !== before)
    throw new Error('Receiving a URL saved a note before review');
  dialog.querySelector('footer button').click();
  if (await count() !== before)
    throw new Error('Cancel created a note');
  await deliver(uri);
  dialog = await wait(() => document.querySelector(selector));
  dialog.querySelector('[aria-label="Clip title"]').value = clip.title;
  dialog.querySelector('footer button:last-child').click();
  const saved = await wait(async () => (await api.snapshot()).notes.find(n => n.title === clip.title));
  if (saved.markupLanguage !== 2 || !saved.body.includes('&lt;em&gt;literal&lt;/em&gt;') ||
      !saved.body.includes('https://example.test/read?id=7') || saved.body.includes('private=purge') ||
      saved.body.includes('#hide'))
    throw new Error('Saved clip contents differ from preview');
  return 'Clicked clipper bookmark installation, previewed and canceled a clip without writes, and saved reviewed rich text and a sanitized source through Joplin.';
}
