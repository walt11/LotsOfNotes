// Called by joplin-backend.cjs against the installed Joplin models and disposable profiles.
'use strict';

const assert = require('node:assert/strict');

const rich = '<h2>Agenda</h2><p><em>Discuss findings</em></p>';
const markdown = '# Journal\n\n- [ ] Check the experiment';

async function verifyTemplates(core, api) {
    const templates = window.LotsTemplates;
    assert.deepEqual(await templates.folderIds(), []);
    assert.deepEqual(await templates.list(), []);
    const unrelated = await api.createNotebook('Templates');
    const ordinary = await api.createNote(unrelated, 'An ordinary note', '<p>Keep me</p>');
    const destination = await api.createNotebook('Meetings');
    const richSource = await api.createNote(destination, 'Decision log', rich);
    const legacySource = await api.createNote(destination, 'Journal', markdown, 1);
    await assert.rejects(templates.saveFromNote('missing-id'), /unavailable/);
    await assert.rejects(templates.saveFromNote(richSource, '   '), /name/);
    assert.deepEqual(await templates.folderIds(), [], 'An invalid save should not create a notebook');

    const [richTemplate, legacyTemplate] = await Promise.all([
        templates.saveFromNote(richSource), templates.saveFromNote(legacySource),
    ]);
    const [catalog] = await templates.folderIds();
    assert.deepEqual(await templates.folderIds(), [catalog], 'Concurrent saves share one catalog');
    assert.notEqual(catalog, unrelated);
    assert.notEqual(richTemplate, richSource);
    const saved = await core.Note.load(richTemplate);
    assert.equal(saved.parent_id, catalog);
    assert.equal(saved.body, rich);
    assert.equal(saved.markup_language, 2);
    const marker = JSON.parse((await core.Folder.load(catalog)).user_data);
    assert.equal(marker['net.lotsofnotes.mac-desktop'].templateCatalog.v, 1);
    await api.renameNotebook(catalog, 'My reusable outlines');
    await api.saveNote(richSource, { title: 'Final log', body: '<p>Different source</p>' });
    assert.equal((await core.Note.load(ordinary)).parent_id, unrelated);
    assert.deepEqual((await templates.list()).map(t => t.id), [richTemplate, legacyTemplate]);

    const richCopy = await templates.createNote(richTemplate, destination, 'Monday decisions');
    const legacyCopy = await templates.createNote(legacyTemplate, destination);
    assert.equal(new Set([richSource, richTemplate, richCopy]).size, 3);
    assert.equal((await core.Note.load(richCopy)).parent_id, destination);
    assert.equal((await core.Note.load(richCopy)).title, 'Monday decisions');
    assert.equal((await core.Note.load(richCopy)).body, rich);
    assert.equal((await core.Note.load(legacyCopy)).body, markdown);
    assert.equal((await core.Note.load(legacyCopy)).markup_language, 1);
    await assert.rejects(templates.createNote(richSource, destination), /saved template/);
    await assert.rejects(templates.createNote(richTemplate, catalog), /outside/);
    await assert.rejects(templates.createNote(richTemplate, 'missing-id'), /writable/);
    const dynamic=await api.createNote(destination,'Log {{date}} {{YYYY}}-{{MM}}-{{DD}}','<p>{{Time}} {{datetime}} {{HH}}:{{mm}} {{EEEE}}</p>');
    const template=await templates.saveFromNote(dynamic);
    const expanded=await core.Note.load(await templates.createNote(template,destination));
    assert.ok(!expanded.title.includes('{{') && !expanded.body.includes('{{'));
    assert.match((await core.Note.load(template)).body,/Time/);
    await api.trashNote(legacyCopy);
    await assert.rejects(templates.saveFromNote(legacyCopy), /unavailable/);

}

async function verifySharedTemplateAttachments(core, api) {
    const templates = window.LotsTemplates;
    const destination = await api.createNotebook('Links and media');
    const ordinary = await api.createNote(destination, 'Referenced note', '<p>Reference</p>');
    // Same private account can retain canonical resource and internal note links.
    const attachmentId = 'd'.repeat(32);
    const body = '<p><a href=":/' + ordinary + '">Related</a></p><img src=":/' + attachmentId + '">';
    const linked = await api.createNote(destination, 'Links', body);
    const linkedTemplate = await templates.saveFromNote(linked);
    assert.equal((await core.Note.load(linkedTemplate)).body, body);
    const shared = await api.createNotebook('Shared team');
    await core.Folder.save({ id: shared, share_id: 'e'.repeat(32) });
    await assert.rejects(templates.createNote(linkedTemplate, shared), /unavailable links or attachments/);
    // The real resource database and filesystem are used here. A disposable
    // resource directory is isolated from sync fixtures and from the user's profile.
    const fs = require('node:fs/promises');
    const path = require('node:path');
    const dir = path.join(core.Setting.value('profileDir'), 'template-test-resources');
    await fs.mkdir(dir, { recursive: true });
    core.Setting.setValue('resourceDir', dir);
    const resource = await core.Resource.save({ id: attachmentId, title: 'diagram.png', mime: 'image/png', file_extension: 'png' }, { isNew: true });
    await assert.rejects(templates.createNote(linkedTemplate, shared), /Download the attachments/);
    await fs.writeFile(core.Resource.fullPath(resource), Buffer.from('disposable attachment bytes'));
    await core.Resource.setLocalState(resource, { fetch_status: core.Resource.FETCH_STATUS_DONE });
    const sharedCopy = await templates.createNote(linkedTemplate, shared);
    const newBody = (await core.Note.load(sharedCopy)).body;
    const clonedId = /<img src=":\/([a-f0-9]{32})">/.exec(newBody)[1];
    assert.notEqual(clonedId, attachmentId);
    assert.ok(newBody.includes(':/' + ordinary), 'The internal note link remains unchanged');
    const clone = await core.Resource.load(clonedId);
    assert.equal(clone.share_id, 'e'.repeat(32));
    assert.deepEqual(await fs.readFile(core.Resource.fullPath(clone)), await fs.readFile(core.Resource.fullPath(resource)));
    assert.equal((await core.Note.load(linkedTemplate)).body, body);
}

async function verifySyncedTemplates() {
    const templates = await window.LotsTemplates.list();
    const saved = templates.find(t => t.title === 'Decision log');
    assert.equal(saved?.body, rich);
    assert.equal(saved.markupLanguage, 2);
    assert.equal(templates.find(t => t.title === 'Journal')?.body, markdown);
    assert.equal(templates.some(t => t.title === 'An ordinary note'), false);
    assert.deepEqual(await window.LotsTemplates.folderIds(), [saved.notebookId]);
}

module.exports = { verifyTemplates, verifySyncedTemplates, verifySharedTemplateAttachments };
