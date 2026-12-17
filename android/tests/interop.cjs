#!/usr/bin/env node
// Called by ios/Tests/E2EEInterop.cjs in its disposable test directory.
const fs = require('node:fs'),
    path = require('node:path'),
    assert = require('node:assert/strict');
const JED = require('../web/encryption.js');
const file = (name) => path.join(process.argv[2], name);
const read = (name) => fs.readFileSync(file(name));
(async () => {
    const info = JSON.parse(read('info.json'));
    const ring = await JED.unlock(info, 'Fixture 🔑 e\u0301');
    const wire = read('string.jed').toString();
    const text = await ring.string(wire, true);
    assert.equal(text, read('string.txt').toString());
    await assert.rejects(ring.string(wire.slice(0, -8) + 'A!', true));
    fs.writeFileSync(file('swift-string.jed'), await ring.string(text, false));
    async function transform(buffer, inbound) {
        const parts = [];
        await ring.file(
            { size: buffer.length, read: (start, count) => buffer.subarray(start, start + count) },
            (b) => parts.push(b),
            inbound,
        );
        return Buffer.concat(parts);
    }
    const blob = await transform(read('resource.jed'), true);
    assert.deepEqual(blob, read('resource.bin'));
    fs.writeFileSync(file('swift-resource.jed'), await transform(blob, false));
})().catch((error) => {
    console.error(error.name);
    process.exitCode = 1;
});
