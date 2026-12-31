// Personal Joplin KeyV1 / StringV1 / FileV1. Non-exportable PBKDF2 keys live
// only in the WebView process. Keep file transforms bounded to one frame.
'use strict';
const JED = (() => {
    const utf8 = new TextEncoder(),
        ascii = new TextDecoder('utf-8', { fatal: true });
    function check(value) {
        if (!value) throw Error('Invalid or unsupported encrypted Joplin data.');
    }
    function b64(bytes) {
        let s = '';
        for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return btoa(s);
    }
    const bytes = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
    const importKey = (raw) => crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
    const derive = (password, salt, iterations = 3) =>
        crypto.subtle.deriveKey(
            { name: 'PBKDF2', salt, iterations, hash: 'SHA-512' },
            password,
            { name: 'AES-GCM', length: 256 },
            false,
            ['encrypt', 'decrypt'],
        );
    async function unseal(record, password, rounds = 3) {
        const salt = bytes(record.salt),
            iv = bytes(record.iv),
            ct = bytes(record.ct);
        check(salt.length === 32 && iv.length === 12 && ct.length > 16 && ct.length <= 131088);
        const key = await derive(password, salt, rounds);
        return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
    }
    // Joplin also records in this file when it first uses a key, and adds sharing
    // keys. That changes no key held here. Compare only what decides which keys
    // are used, or each such note would lock sync.
    const unusable = (row) => !!row.share_id || row.enabled === false || row.enabled === 0;
    const fingerprint = (info) => {
        const rows = (info.masterKeys || []).map((row) =>
            unusable(row) ? [row.id] : [row.id, row.encryption_method, row.content]);
        rows.sort((a, b) => (a[0] < b[0] ? -1 : 1));
        return JSON.stringify([info.version, info.e2ee?.value, info.activeMasterKeyId?.value, rows]);
    };
    async function unlock(info, passphrase) {
        const active = info.activeMasterKeyId?.value,
            seen = new Set(),
            keys = new Map();
        check(
            passphrase &&
                info.version === 3 &&
                info.e2ee?.value === true &&
                Array.isArray(info.masterKeys) &&
                info.masterKeys.length <= 64,
        );
        const pass = await importKey(utf8.encode(passphrase));
        for (const row of info.masterKeys) {
            check(/^[a-f0-9]{32}$/.test(row.id) && !seen.has(row.id));
            seen.add(row.id);
            if (unusable(row)) continue;
            check(row.encryption_method === 8 && row.content.length < 8192);
            const raw = await unseal(JSON.parse(row.content), pass, 220000);
            check(raw.length === 256);
            const hex = Array.from(raw, (x) => x.toString(16).padStart(2, '0')).join('');
            keys.set(row.id, await importKey(utf8.encode(hex)));
            raw.fill(0);
        }
        check(keys.has(active));
        const signature = fingerprint(info);
        async function encrypt(source, write, method) {
            await write(utf8.encode('JED01000022' + method + active));
            for (let offset = 0; offset < source.size; offset += 131072) {
                const chunk = await source.read(offset, Math.min(131072, source.size - offset));
                const salt = crypto.getRandomValues(new Uint8Array(32)),
                    iv = crypto.getRandomValues(new Uint8Array(12));
                const key = await derive(keys.get(active), salt);
                const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, chunk);
                const payload = JSON.stringify({ salt: b64(salt), iv: b64(iv), ct: b64(new Uint8Array(ct)) });
                await write(utf8.encode(payload.length.toString(16).padStart(6, '0') + payload));
            }
        }
        async function decrypt(source, write, method) {
            const header = ascii.decode(await source.read(0, 45)),
                password = keys.get(header.slice(13));
            check(header.startsWith('JED01000022' + method) && password);
            for (let offset = 45; offset < source.size; ) {
                const field = ascii.decode(await source.read(offset, 6));
                offset += 6;
                const len = parseInt(field, 16);
                check(/^[0-9a-f]{6}$/.test(field) && len > 0 && len <= 196608 && offset + len <= source.size);
                const record = JSON.parse(ascii.decode(await source.read(offset, len)));
                const clear = await unseal(record, password);
                check(method !== '0a' || clear.length % 2 === 0);
                await write(clear);
                offset += len;
            }
        }
        async function string(text, inbound) {
            check(text.length <= 67108864);
            const buffer = inbound ? utf8.encode(text) : new Uint8Array(text.length * 2);
            if (!inbound)
                for (let i = 0; i < text.length; i++) {
                    buffer[2 * i] = text.charCodeAt(i);
                    buffer[2 * i + 1] = text.charCodeAt(i) >> 8;
                }
            const decoder = new TextDecoder(inbound ? 'utf-16le' : 'utf-8', { fatal: true, ignoreBOM: true });
            const output = [];
            await (inbound ? decrypt : encrypt)(
                { size: buffer.length, read: (pos, n) => buffer.subarray(pos, pos + n) },
                (chunk) => output.push(decoder.decode(chunk, { stream: true })),
                '0a',
            );
            return output.join('') + decoder.decode();
        }
        return {
            matches: (next) => signature === fingerprint(next),
            string,
            file: (source, write, inbound) => (inbound ? decrypt : encrypt)(source, write, '09'),
        };
    }
    return { unlock, bytes, b64 };
})();
if (typeof module !== 'undefined') module.exports = JED;
