// The sheets work with the same account, encryption and membership services as
// the synchronizer. Only the transient password inputs hold candidate secrets.
(() => {
    'use strict';
    let engine, currentSheet;
    let accessRevision = 0;
    window.addEventListener('lots-privacy-change', () => { accessRevision++; });
    function connect() {
        if (!window.lotsAccountRuntime) return;
        engine = window.lotsAccountRuntime;
        delete window.lotsAccountRuntime;
        monitor();
    }
    window.addEventListener('lots-runtime-ready', connect, { once: true });

    function serverAddress(text) {
        const url = new URL(text.trim());
        if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) || !url.hostname ||
            url.username || url.password || url.search || url.hash) {
            throw new Error('Enter the HTTPS address of your server.');
        }
        return url.href.replace(/\/+$/, '');
    }
    function account() {
        const setting = engine.settings;
        return {
            target: Number(setting.value('sync.target')),
            interval: Number(setting.value('sync.interval')),
            path: setting.value('sync.9.path') || '',
            email: setting.value('sync.9.username') || '',
            encrypted: Boolean(engine.syncInfo.getEncryptionEnabled()),
        };
    }
    // A connection check can outlive its sheet or a profile update in another
    // window. Never finish it against a different account or unlock session.
    function accountGuard(current) {
        const revision = accessRevision;
        const id = engine.settings.value('sync.userId');
        return () => {
            const next = account();
            if (revision !== accessRevision || window.LotsPrivacy?.status?.().appLocked ||
                current.target !== next.target || current.email !== next.email || current.path !== next.path ||
                id !== engine.settings.value('sync.userId'))
                throw Error('Access changed. Reopen Sync settings and try again.');
        };
    }
    async function saveConnection({ address, email, password }) {
        const current = account();
        const checkAccess = accountGuard(current);
        if (current.target && current.target !== 9) {
            throw new Error('This profile already syncs to another target.');
        }
        const path = serverAddress(address);
        const username = email.trim();
        const sameAccount = current.email.toLowerCase() === username.toLowerCase() &&
            current.path && serverAddress(current.path) === path;
        // Never send a stored credential to a different endpoint or account.
        if (current.target === 9 && current.path && current.email && !sameAccount) {
            throw new Error('This profile is already linked to another server or account. Use a separate profile to keep the two libraries apart.');
        }
        const secret = password || (sameAccount && engine.settings.value('sync.9.password'));
        if (!username || !secret) throw new Error('Enter your server email and password.');
        let result;
        try {
            result = await engine.targets.classById(9).checkConfig({
                path: () => path, username: () => username, password: () => secret,
                userContentPath: () => '', apiKey: () => '',
            });
        } catch (error) {
            throw safeSyncError(error);
        }
        checkAccess();
        if (!result?.ok) {
            throw new Error('Connection failed. Check the server address, email, and password, then try again.');
        }
        if (engine.store.getState().syncStarted) {
            throw new Error('A sync is running. Wait for it to finish before saving these settings.');
        }
        engine.settings.setValue('sync.9.path', path);
        engine.settings.setValue('sync.9.username', username);
        engine.settings.setValue('sync.9.password', secret);
        engine.settings.setValue('sync.target', 9);
        await engine.settings.saveAll();
        engine.reg.resetSyncTarget(9);
        engine.share.initialize(engine.store, engine.encryption);
    }
    async function unlock(password) {
        const checkAccess = accountGuard(account());
        if (!engine.syncInfo.getEncryptionEnabled() || !(await engine.keys.checkHasMasterPasswordEncryptedData())) {
            throw new Error('Sync first to download the encryption keys for this account.');
        }
        if (!password || !await engine.keys.masterPasswordIsValid(password)) {
            throw new Error('That password could not unlock the encryption keys.');
        }
        checkAccess();
        engine.settings.setValue('encryption.masterPassword', password);
        await engine.settings.saveAll();
        await engine.keys.loadMasterKeysFromSettings(engine.encryption);
        await engine.worker.clearDisabledItems();
        engine.worker.scheduleStart();
    }
    function make(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }
    function paragraph(text) { return make('p', 'la-copy', text); }
    function action(label, className, callback) {
        const button = make('button', className, label);
        button.type = 'button';
        button.addEventListener('click', callback);
        return button;
    }
    function field(label, type, value, placeholder) {
        const root = make('label', 'la-field');
        root.append(make('span', '', label));
        const input = make('input');
        input.type = type; input.value = value || ''; input.placeholder = placeholder || '';
        input.setAttribute('aria-label', label);
        input.autocomplete = 'off'; input.spellcheck = false;
        root.append(input);
        return { root, input };
    }
    function space(title) {
        if (currentSheet) return null;
        const mounted = document.getElementById('lots-app');
        if (!mounted || !engine) throw new Error('Your local profile is still opening.');
        const previous = document.activeElement;
        const outer = make('div', 'ln-dialog-wrap la-overlay');
        const panel = make('section', 'la-sheet');
        panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true');
        panel.setAttribute('aria-label', title);
        const heading = make('header', 'la-head');
        const body = make('div', 'la-body');
        const message = make('div', 'la-message'); message.setAttribute('aria-live', 'polite');
        const spinner = make('div', 'la-busy'); spinner.hidden = true;
        let busy = false, canCloseDuringWork = false, done;
        const promise = new Promise(resolve => { done = resolve; });
        const siblings = [...mounted.children].filter(el => el instanceof HTMLElement && !el.inert);
        const conceal = () => close(true);
        function close(force = false) {
            if (busy && !canCloseDuringWork && force !== true) return;
            window.removeEventListener('lots-privacy-change',conceal);
            outer.querySelectorAll('input[type=password]').forEach(input => { input.value = ''; });
            outer.remove(); siblings.forEach(el => { el.inert = false; });
            currentSheet = null; previous?.focus?.(); done();
        }
        window.addEventListener('lots-privacy-change',conceal,{once:true});
        const dismiss = action('×','la-close',close); dismiss.setAttribute('aria-label','Close sheet');
        heading.append(make('h2','',title),dismiss); panel.append(heading,body,spinner,message); outer.append(panel);
        siblings.forEach(el => { el.inert = true; }); mounted.append(outer);
        outer.addEventListener('click', e => {e.stopPropagation(); if (e.target === outer) close();});
        outer.addEventListener('contextmenu', e => e.stopPropagation());
        outer.addEventListener('keydown', e => {
            e.stopPropagation();
            if (e.key === 'Escape') {e.preventDefault();close();return;}
            if (e.key !== 'Tab') return;
            const buttons = [...panel.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),summary')].filter(n=>n.offsetParent);
            if (!buttons.length) {e.preventDefault();return;}
            if (e.shiftKey && document.activeElement === buttons[0]) {e.preventDefault();buttons.at(-1).focus();}
            if (!e.shiftKey && document.activeElement === buttons.at(-1)) {e.preventDefault();buttons[0].focus();}
        });
        dismiss.focus();
        function tell(text, error=false) {
            message.textContent=text; message.classList.toggle('la-error',error);
            message.setAttribute('role', error?'alert':'status');
        }
        async function run(text, fn, dismissible = false) {
            if (busy) return;
            busy = true; canCloseDuringWork = dismissible; body.inert = true; dismiss.disabled = !dismissible;
            panel.setAttribute('aria-busy','true'); spinner.hidden=false;spinner.textContent=text;tell('');
            try { await fn(); }
            catch (e) { tell(e?.message || 'The request could not be completed.',true); }
            finally { busy=false; canCloseDuringWork=false; body.inert=false; dismiss.disabled=false;spinner.hidden=true;panel.removeAttribute('aria-busy'); }
        }
        currentSheet = {body, run, close, tell, promise};
        return currentSheet;
    }
    function submitForm(form,label,handler) {
        const submit = make('button','la-primary',label);submit.type='submit';
        form.append(submit);
        form.addEventListener('submit',e=>{e.preventDefault();handler();});
    }
    // Joplin report messages can include a URL, account, or a complete
    // response body. Translate known failures instead of echoing secrets.
    class SyncError extends Error {}
    function safeSyncError(error) {
        return new SyncError(syncFailure({syncReport:{errors:[error]}}));
    }
    function syncFailure(state) {
        const errors = state.syncReport?.errors;
        if (state.mustAuthenticate) return 'Sign in again to synchronize your notes.';
        if (!errors?.length) return state.syncReport?.cancelling ? 'Sync was interrupted. Retry to finish checking for changes.' : '';
        const item = errors[0];
        if (item instanceof SyncError) return item.message;
        const text = [item?.code,item?.status,item?.message,typeof item === 'string' ? item : ''].join(' ');
        if (/Bulk deletion awaiting/.test(text)) return 'Review the pending deletions in Sync and recovery before continuing.';
        if (/Sync identity changed/.test(text)) return 'The server, account or library changed. Check the original account and server before syncing.';
        if (/sync identity/.test(text)) return 'Unable to verify this profile. Check the available disk space and permissions.';
        if (/\b(401|invalidCredentials)\b/i.test(text)) return 'Your session expired. Sign in again in Sync settings.';
        if (/\b403\b|forbidden/i.test(text)) return 'The server denied access. Review your notebook permissions.';
        if (/\b413\b|too large/i.test(text)) return 'An item exceeds the server upload limit. Check your file sizes.';
        if (/\b429\b|too many requests/i.test(text)) return 'The server is limiting requests. Wait a few minutes before trying again.';
        if (/\b507\b|quota exceeded|storage quota/i.test(text)) return 'The server is out of storage. Free space on the server before syncing again.';
        if (/\bENOSPC\b|no space left on device/i.test(text)) return 'This Mac is out of storage. Free space before syncing again.';
        if (/\b(409|412)\b|version check|precondition|validator/i.test(text)) return 'The server could not confirm this version. Check for competing changes before retrying.';
        if (/ENOTFOUND|ECONN|ETIMEDOUT|offline|network|fetch failed/i.test(text)) return 'Cannot reach the server. Check your connection and retry.';
        if (/certificate|TLS|SSL/i.test(text)) return 'The secure connection failed. Check the server certificate and address.';
        const status = text.match(/\b5\d\d\b/)?.[0];
        if (status) return 'The server returned HTTP '+status+'. Retry when the service is available.';
        return 'Sync reported an error. Check your connection and account settings before trying again.';
    }
    // A registry request can finish without actually starting a transfer.
    // Only confirm a fresh, completed report from the same account.
    let activeSync, queuedSync;
    function synchronize(lateWrites) {
        const initial = account();
        const user = engine.settings.value('sync.userId');
        const revision = accessRevision;
        function checkConnection() {
            const next = account();
            if (!initial.target || initial.target !== next.target ||
                initial.path !== next.path || initial.email !== next.email ||
                (user && user !== engine.settings.value('sync.userId')) ||
                revision !== accessRevision || window.LotsPrivacy?.status?.().appLocked)
                throw new SyncError('Sync access changed. Check your account before trying again.');
        }
        async function run() {
            checkConnection();
            const previous = Number(engine.store.getState().syncReport?.completedTime);
            let state;
            // Joplin's own schedule can start a pass just before this one. The
            // request then returns at once. Wait for that pass and ask again.
            for (let tries = 0; tries < 5; tries++) {
                try { await engine.reg.waitForSyncFinishedThenSync(); }
                catch (error) { throw safeSyncError(error); }
                checkConnection();
                state = engine.store.getState();
                if (!state.syncStarted || syncFailure(state)) break;
            }
            const error = syncFailure(state);
            if (error) throw new SyncError(error);
            const completed = Number(state.syncReport?.completedTime);
            if (state.syncStarted || !Number.isFinite(completed) || completed <= 0 || completed === previous)
                throw new SyncError('Joplin did not confirm a new sync. Check sync activity and retry.');
        }
        // Edits made after the first snapshot need a follow-up. A burst of
        // requests while it runs should never launch several passes together.
        if (activeSync) {
            if (!queuedSync) queuedSync = activeSync.then(() => {
                queuedSync = undefined;
                checkConnection();
                return synchronize(lateWrites);
            }, error => { queuedSync = undefined; throw error; });
            return queuedSync.then(checkConnection);
        }
        async function drain() {
            await run();
            // Capture saves queued after the renderer took its initial snapshot.
            // Bound the work even if the editor is continuously saving.
            const pending = lateWrites?.();
            if (pending) {
                await pending;
                await run();
            }
        }
        activeSync = drain().finally(() => { activeSync = undefined; });
        return activeSync;
    }
    function downloadPreferenceKey() {
        return 'lots.attachment-download-mode.' + encodeURIComponent(window.lotsDraftNamespace || 'primary');
    }
    function attachmentDownloadMode() {
        try {
            const mode = window.localStorage.getItem(downloadPreferenceKey());
            return ['click','visible'].includes(mode) ? mode : 'note';
        } catch { return 'note'; }
    }
    function downloadPreference(sheet) {
        const label = make('label','la-field la-segment');
        label.append(make('span','','Download attachments'));
        const select = make('select');
        select.setAttribute('aria-label','Download attachments');
        for (const [value, text] of [['note','When I open a note'],['visible','When a preview is visible'],['click','When I click a file']]) {
            const option = make('option','',text);
            option.value = value;
            select.append(option);
        }
        select.value = attachmentDownloadMode();
        select.addEventListener('change', () => {
            try {
                window.localStorage.setItem(downloadPreferenceKey(),select.value);
                window.dispatchEvent(new Event('lots-download-preference'));
            } catch {
                select.value = attachmentDownloadMode();
                sheet.tell('Your download preference could not be saved on this Mac.', true);
            }
        });
        label.append(select);
        return label;
    }
    function intervalText(seconds) {
        if (seconds < 3600) return (seconds / 60) + ' minutes';
        const hours = seconds / 3600;
        return hours + (hours === 1 ? ' hour' : ' hours');
    }
    function drawSettings(sheet) {
        sheet.body.replaceChildren();
        const cfg = account();
        sheet.body.append(paragraph('Once connected, edits sync automatically and your Mac checks for changes every ' +
            intervalText(cfg.interval) + ' while the app is open.'),downloadPreference(sheet),
            paragraph('Downloaded files are available offline. Change retention in a notebook’s Attachment storage menu. This Mac checks the server before removing expired downloads.'));
        if (cfg.target && cfg.target !== 9) {
            sheet.body.append(paragraph('This profile uses another synchronization target. Its existing synchronization settings are active.'));
        } else {
            const form = make('form','la-form');
            const path = field('Server address','url',cfg.path,'https://notes.example.com');
            const email = field('Email','email',cfg.email,'you@example.com');
            const pass = field('Password','password','',cfg.target===9?'Leave blank to keep your saved password':'Server password');
            path.input.required = email.input.required = true;
            pass.input.required = cfg.target !== 9;
            form.append(path.root,email.root,pass.root);
            submitForm(form,cfg.target===9?'Check and save':'Connect to server',()=>sheet.run('Checking connection…',async()=>{
                await saveConnection({address:path.input.value,email:email.input.value,password:pass.input.value});
                pass.input.value='';drawSettings(sheet);sheet.tell('Connected. Sync is starting.');
                // Joplin owns the periodic timer and coalesces sync requests from edits.
                engine.reg.setupRecurrentSync();
                void engine.reg.scheduleSync(0).catch(() => {
                    if (currentSheet === sheet || sheet.body.isConnected) sheet.tell('Connected. The sync could not start. Your Mac will try again automatically.', true);
                });
            }));
            sheet.body.append(form);
        }
        if(cfg.target) {
            sheet.body.append(action('Sync now','la-secondary',()=>sheet.run('Synchronizing…',async()=>{
                await window.lotsFlushDrafts?.();
                await synchronize();
                drawSettings(sheet); sheet.tell('Sync finished.');
            })));
        }
        if(cfg.encrypted) {
            const block=make('form','la-form la-segment');
            block.append(make('h3','','End-to-end encryption'));
            const pass=field('Encryption password','password','','Your encryption master password');
            pass.input.required=true;block.append(pass.root);
            submitForm(block,'Unlock notes',()=>sheet.run('Unlocking…',async()=>{
                await unlock(pass.input.value);pass.input.value='';sheet.tell('Keys unlocked. Encrypted notes are being opened on this Mac.');
            }));sheet.body.append(block);
        }
    }
    // The embedded settings host owns focus and busy state for these two pages.
    // Reuse the same account flows for direct commands and the Settings window.
    async function renderSettingsPage(kind, sheet) {
        await window.notesAPI.ready;
        if (!sheet.body.isConnected) return;
        if (!engine) throw new Error('Your local profile is still opening.');
        if (kind === 'sync') drawSettings(sheet);
        else if (kind === 'sharing' && connected(sheet)) {
            await sheet.run('Loading invitations…',()=>drawInvitations(sheet),true);
        }
    }
    async function openSettings() {
        await window.notesAPI.ready;
        const sheet=space('Sync settings');if(!sheet)return currentSheet.promise;
        drawSettings(sheet);return sheet.promise;
    }
    function connected(sheet) {
        if(engine.share.enabled) return true;
        sheet.body.replaceChildren(paragraph('Connect your account to Joplin Server to share notebooks.'));
        sheet.body.append(action('Sync settings…','la-primary',()=>{if(sheet.select) sheet.select('sync');else {sheet.close();void openSettings();}}));
        return false;
    }
    function confirmInSheet(sheet,question,confirm,fn) {
        sheet.body.replaceChildren(paragraph(question));
        sheet.body.append(action(confirm,'la-primary',()=>sheet.run('Updating access…',fn)),
            action('Cancel','la-secondary',sheet.close));
    }
    const bit = value => [true,1,'1'].includes(value) ? true : [false,0,'0'].includes(value) ? false : null;
    const shareOptions = () => bit(engine.settings.value('sync.10.canUseSharePermissions'));
    function role(row) {
        if ('can_read' in row) {
            if (bit(row.can_read) === false) return 'No read access';
            if (bit(row.can_read) === null) return 'Access not reported by server';
        }
        const write = bit(row.can_write);
        return write === null ? 'Access not reported by server' : write ? 'Can edit' : 'Can view';
    }
    async function checkMoveAccess(from, to) {
        if (!engine?.share.enabled) throw Error('Connect to Joplin Server before changing notebook access.');
        const verify = accountGuard(account());
        const service = engine.share;
        await service.refreshShares();
        await service.refreshShareInvitations();
        verify();
        const user = engine.settings.value('sync.userId');
        for (const id of [from,to].filter(Boolean)) {
            const owner = user && service.shares.some(s => s.id === id && (s.user?.id || s.user_id) === user);
            const member = service.shareInvitations.some(i => i.share?.id === id &&
                Number(i.status) === 1 && role(i) === 'Can edit');
            if (!owner && !member) throw Error('You need edit access to both notebooks. Sync and try again.');
        }
        return verify;
    }
    function invitationSummary(invitation) {
        const share = invitation.share || {}, user = share.user || {};
        const title = share.folder?.title || share.folder_title || 'Notebook name unavailable';
        const sender = [user.full_name,user.email].filter(Boolean).join(' · ') || 'Sender unavailable';
        return {title, sender, role:role(invitation)};
    }
    function reviewText(folder,review,email,permissions) {
        const path = review.path || folder.title || 'Untitled';
        const grant = review.configurable == null ? 'Server default · may allow editing' :
            review.configurable ? role(permissions) : 'Can edit · set by server';
        return [path, email || 'Enter a recipient', grant].join('  ·  ');
    }
    async function invite(sheet,folder,email,permissions,onComplete,review,expectedKey=null) {
        const service=engine.share;
        const checkAccess = () => {
            review.checkAccount();
            if (sheet!==currentSheet || review.configurable!==shareOptions() ||
                review.encrypted!==Boolean(engine.syncInfo.getEncryptionEnabled()))
                throw Error('Access options changed. Review this invitation again.');
        };
        checkAccess();
        if(!email.trim())throw new Error('Enter the recipient’s server email.');
        const fresh=await engine.folder.load(folder.id);
        if (!fresh || fresh.encryption_applied || fresh.deleted_time) throw new Error('This notebook is unavailable.');
        if (fresh.share_id && !service.isSharedFolderOwner(folder.id)) throw new Error('Only the notebook owner can manage its shares.');
        let key;
        if (review.encrypted) {
            key=await service.userPublicKey(email);
            if(!key)throw new Error('The recipient needs to enable end-to-end encryption before accepting this notebook.');
            const status=await service.publicKeyStatus(email,key);
            const fingerprint=await engine.fingerprint(key);
            checkAccess();
            if(expectedKey && expectedKey!==fingerprint)throw new Error('The recipient’s encryption key changed. Reopen sharing to verify it.');
            if(status===engine.shareModule.PublicKeyStatus.Changed && !expectedKey){
                confirmInSheet(sheet,reviewText(folder,review,email,permissions)+'\nThe encryption key changed. Verify this fingerprint directly with the recipient.\n'+fingerprint,
                    'Fingerprints match · Invite',()=>invite(sheet,folder,email,permissions,onComplete,review,fingerprint));
                return;
            }
            if(expectedKey) await service.markPublicKeyAsConfirmed(email,key);
        }
        // The same scope the owner reviewed must still be readable, unchanged
        // and free of protected descendants when the invitation is submitted.
        const final=await window.notesAPI.shareReview(folder.id);
        if (review.digest!==final.digest)
            throw Error('This notebook changed. Reopen sharing to review the current contents.');
        checkAccess();
        const share=await service.shareFolder(folder.id);
        try{
            checkAccess();
            await service.addShareRecipient({shareId:share.id,masterKeyId:share.master_key_id,recipientEmail:email,permissions,publicKey:key});
        }finally{await service.refreshShares();}
        await onComplete(); engine.reg.scheduleSync(1000); sheet.tell('Invitation sent to '+email+'.');
    }
    async function drawShare(sheet,id) {
        const service=engine.share;
        const checkAccount=accountGuard(account());
        const folder=await engine.folder.load(id);
        if (!folder || folder.encryption_applied || folder.deleted_time)throw new Error('This notebook is unavailable.');
        await service.refreshShares();
        const share=service.folderShare(id), owner=share && service.isSharedFolderOwner(id);
        sheet.body.replaceChildren(make('h3','la-notebook',folder.title||'Notebook'));
        if(folder.share_id && !owner) {
            sheet.body.append(paragraph(share?'The notebook owner manages access.':'Manage access from the shared parent notebook.'));return;
        }
        if (Number(engine.settings.value('sync.target'))===10 && Number(engine.settings.value('sync.10.accountType'))===1) {
            sheet.body.append(paragraph('Your account can receive notebook invitations. Sending invitations requires sharing access on the server.'));
            return;
        }
        const showPermissions=shareOptions();
        if(share){
            await service.refreshShareUsers(share.id);
            for(const user of service.state.shareUsers[share.id]||[]){
                const row=make('div','la-row'), identity=make('div','la-identity');
                const grant=role(user);
                identity.append(make('strong','',user.user.email),make('small','',
                    [['Invited','Accepted','Declined'][user.status] || 'Unknown status',grant].join(' · ')));
                row.append(identity);
                if(showPermissions && (grant==='Can edit' || grant==='Can view')){
                    const permission=make('select'); permission.setAttribute('aria-label','Access for '+user.user.email);
                    for(const [value,label] of [['1','Can edit'],['0','Can view']]){const option=make('option','',label);option.value=value;permission.append(option);}
                    permission.value=grant==='Can edit'?'1':'0';
                    permission.onchange=()=>sheet.run('Updating access…',async()=>{
                        try { await service.setPermissions(share.id,user.id,{can_read:1,can_write:Number(permission.value)}); }
                        catch(error){permission.value=grant==='Can edit'?'1':'0';throw error;}
                        await drawShare(sheet,id);
                    });row.append(permission);
                }
                row.append(action('Remove','la-link',()=>confirmInSheet(sheet,'Remove '+user.user.email+' from this notebook?', 'Remove access',async()=>{
                    await service.deleteShareRecipient(user.id);await drawShare(sheet,id);sheet.tell('Access removed.');
                })));sheet.body.append(row);
            }
        }
        let review;
        try { review=await window.notesAPI.shareReview(folder.id); }
        catch (error) { sheet.body.append(paragraph(error.message)); }
        if (review) {
            checkAccount();
            review={...review,configurable:showPermissions,checkAccount,encrypted:account().encrypted};
            const form=make('form','la-form la-segment');
            form.append(make('h3','','Review invitation'),
                paragraph(review.folders+(review.folders===1?' notebook':' notebooks')+' · '+review.notes+
                    (review.notes===1?' note':' notes')+'. Includes attachments, subnotebooks and future changes.'));
            if (review.children?.length) {
                const tree=make('details','la-tree');
                tree.append(make('summary','','Included subnotebooks ('+review.children.length+')'));
                for(const path of review.children) tree.append(paragraph(path));
                form.append(tree);
            }
            const email=field('Invite someone','email','','Their server email');email.input.required=true;form.append(email.root);
            const access=make('select');if(showPermissions){
                access.setAttribute('aria-label','Invitation access');for(const [value,label] of [['1','Can edit'],['0','Can view']]){const op=make('option','',label);op.value=value;access.append(op);}form.append(access);
            }
            if(folder.parent_id)form.append(paragraph('Sharing moves this notebook to the top level, along with its notes and subnotebooks.'));
            const summary=make('div','la-summary');
            const permissions=()=>({can_read:1,can_write:showPermissions && access.value==='0'?0:1});
            function updateReview() {
                summary.textContent=reviewText(folder,review,email.input.value.trim(),permissions());
            }
            email.input.addEventListener('input',updateReview);
            access.addEventListener('change',updateReview);
            updateReview();
            form.append(summary);
            submitForm(form,'Send invitation',()=>sheet.run('Sending invitation…',()=>invite(sheet,folder,email.input.value.trim(),permissions(),()=>drawShare(sheet,id),review)));
            sheet.body.append(form);
        }
        if(share)sheet.body.append(action('Stop sharing…','la-link la-danger',()=>confirmInSheet(sheet,'Remove all recipients from this notebook? You will keep the notebook and its notes.', 'Stop sharing',async()=>{
            await service.unshareFolder(id);await drawShare(sheet,id);engine.reg.scheduleSync(1000);sheet.tell('Sharing stopped.');
        })));
    }
    async function openShare(id){
        await window.notesAPI.ready;
        const sheet=space('Share notebook');if(!sheet)return currentSheet.promise;
        if(connected(sheet))void sheet.run('Loading notebook access…',async()=>{
            await synchronize();
            await drawShare(sheet,id);
        }, true);
        return sheet.promise;
    }
    async function drawInvitations(sheet){
        const service=engine.share;
        const checkAccess=accountGuard(account());
        await service.refreshShareInvitations();
        checkAccess();
        const pending=service.shareInvitations.filter(i=>i.status===0);
        sheet.body.replaceChildren();
        if(!pending.length)sheet.body.append(paragraph('You have no pending notebook invitations.'));
        for(const invitation of pending){
            const row=make('div','la-invitation');
            const details=invitationSummary(invitation);
            // The share service may mutate existing records in place during
            // refresh. Keep the identity and key the user actually reviewed.
            const signature = entry => JSON.stringify([entry.id,entry.share?.id,entry.share?.user?.id,
                entry.share?.folder?.id,entry.master_key,invitationSummary(entry)]);
            const reviewed=signature(invitation);
            row.append(make('strong','',details.title),paragraph('From '+details.sender),
                paragraph('To '+(account().email || 'this account')+' · '+details.role),
                paragraph('Includes subnotebooks, attachments and future changes.'));
            for(const [title,accept] of [['Accept',true],['Decline',false]]){
                if (accept && details.role==='No read access') continue;
                row.append(action(title,accept?'la-primary':'la-secondary',()=>sheet.run('Updating invitation…',async()=>{
                    await service.refreshShareInvitations();
                    checkAccess();
                    const current=service.shareInvitations.find(i=>i.id===invitation.id && i.status===0);
                    if (!current || !current.share?.id || signature(current)!==reviewed) {
                        await drawInvitations(sheet);
                        throw Error('The invitation changed. Review it again.');
                    }
                    if (row.isConnected===false) return;
                    service.setProcessingShareInvitationResponse(true);
                    try{await service.respondInvitation(current.id,current.share,current.master_key,accept);}
                    finally{service.setProcessingShareInvitationResponse(false);}
                    await drawInvitations(sheet);engine.reg.scheduleSync(1000);sheet.tell(accept?'Invitation accepted. Your notebook will appear after sync.':'Invitation declined.');
                })));
            }
            sheet.body.append(row);
        }
    }
    async function openInvitations(){
        await window.notesAPI.ready;
        const sheet=space('Sharing invitations');if(!sheet)return currentSheet.promise;
        if(connected(sheet))void sheet.run('Loading invitations…',()=>drawInvitations(sheet),true);
        return sheet.promise;
    }
    // Only retain timing and counters. Native reports may contain complete
    // request URLs, server response bodies or note text.
    function monitor() {
        if (!engine.health || !engine.store.subscribe) return;
        const key = 'lots.sync.events.' + encodeURIComponent(window.lotsDraftNamespace || 'primary');
        const events = [];
        try {
            for (const row of JSON.parse(window.localStorage.getItem(key) || '[]').slice(-24)) {
                if (['complete','paused','interrupted','stalled'].includes(row.status) &&
                    [row.time,row.read,row.sent].every(Number.isSafeInteger))
                    events.push({status:row.status,time:row.time,read:row.read,sent:row.sent});
            }
        } catch {}
        let running=false, changedAt=0, signature='', stalled=false, watchdog;
        let retryAt=0, failures=0, retryTimer, retry;
        const announce = () => window.dispatchEvent(new Event('lots-sync-health'));
        function stats() {
            const report = engine.store.getState().syncReport || {};
            const n = name => Number.isSafeInteger(report[name]) ? report[name] : 0;
            return {read:n('fetchingProcessed'),total:n('fetchingTotal'),sent:n('createRemote')+n('updateRemote')+n('deleteRemote'),
                received:n('createLocal')+n('updateLocal')+n('deleteLocal'),started:n('startTime')};
        }
        function remember(status) {
            const {read,sent}=stats();
            events.push({status,time:Date.now(),read,sent});
            if (events.length>24) events.shift();
            try { window.localStorage.setItem(key,JSON.stringify(events)); } catch {}
        }
        function schedule(state) {
            const errors = state.syncReport?.errors || [];
            const transient = error => {
                const message = syncFailure({syncReport:{errors:[error]}});
                return /Cannot reach|limiting requests|HTTP (500|502|503|504)/.test(message);
            };
            if (state.mustAuthenticate || !errors.length || !errors.every(transient) || account().target!==9 || failures>=4) return;
            const guard = accountGuard(account());
            const delay = Math.max([30000,60000,120000,300000][failures++],
                ...errors.map(error => Number(error?.retryAfter)*1000 || 0),
                errors.some(error=>/limiting requests/.test(syncFailure({syncReport:{errors:[error]}}))) ? 120000 : 0);
            if (delay>2147483647) return;
            retryAt=Date.now()+delay;
            retry=()=>{
                if (!retryAt || running || window.navigator?.onLine===false) return;
                retryAt=0;
                clearTimeout(retryTimer);
                announce();
                try { guard(); } catch { return; }
                synchronize().catch(()=>{ /* Completion reports handle subsequent retries. */ });
            };
            retryTimer=setTimeout(retry,delay);
        }
        window.addEventListener('online',()=>{ if (retryAt && retryAt<=Date.now()) retry(); });
        window.LotsHealthSync=()=>{
            const pending=engine.health.pending();
            return {...stats(),running,stalled,retryAt,events:events.map(row=>({...row})),
                pending:pending ? {count:pending.count,direction:pending.direction} : null};
        };
        function observe() {
            const state=engine.store.getState();
            if (state.syncStarted) {
                const next=JSON.stringify(stats());
                if (running && next===signature) return;
                signature=next;
                changedAt=Date.now();
                stalled=false;
                if (running) return;
                running=true;
                clearTimeout(retryTimer);
                retryAt=0;
                watchdog=setInterval(()=>{
                    if (!stalled && Date.now()-changedAt>=180000) {
                        stalled=true;
                        remember('stalled');
                    }
                    announce();
                },3000);
            } else if (running) {
                clearInterval(watchdog);
                running=false;
                stalled=false;
                const interrupted=state.syncReport?.cancelling || !state.syncReport?.completedTime;
                if (interrupted) remember('interrupted');
                else if (syncFailure(state)) { remember('paused'); schedule(state); }
                else { remember('complete'); failures=0; }
                announce();
            }
        }
        engine.store.subscribe(observe);
        observe();
    }
    function reviewDeletion() {
        const item = engine.health?.pending();
        if (!item) throw Error('This deletion request has changed. Check sync again.');
        const guard=accountGuard(account());
        return {count:item.count,direction:item.direction,approve(){
            guard();
            if (engine.store.getState().syncStarted || !engine.health.approve(item.token))
                throw Error('This deletion request has changed. Check sync again.');
        }};
    }
    connect();
    window.LotsAccount=Object.freeze({checkMoveAccess,reviewDeletion,cancelSync:()=>engine.health?.cancel(),openSettings,openShare,openInvitations,renderSettingsPage,attachmentDownloadMode,synchronize,syncFailure});
})();
