const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
test('portable archive opens the shared Unicode vector and authenticates each entry', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-test-'));
    try {
        const vector = require('../../tests/portable-encryption.json');
        fs.writeFileSync(path.join(tmp, 'Check.java'), `package net.lotsofnotes.android;
import java.util.*;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
class Check {
    public static void main(String[] args) throws Exception {
        byte[] data = Base64.getDecoder().decode(args[3]);
        BackupCipher box = new BackupCipher(args[0], Arrays.copyOfRange(data, 8, 24));
        byte[] plain = args[2].getBytes(StandardCharsets.UTF_8);
        if (!Arrays.equals(plain, box.open(args[1], data))) throw new AssertionError();
        byte[] encrypted = box.seal(args[1], plain);
        if (!Arrays.equals(plain, box.open(args[1], encrypted))) throw new AssertionError();
        try {box.open("Different.txt", encrypted); throw new AssertionError();} catch (GeneralSecurityException ok) {}
        data[data.length-1] ^= 1;
        try {box.open(args[1], data); throw new AssertionError();} catch (GeneralSecurityException ok) {}
    }
}`);
        const tool = name => fs.existsSync('/opt/homebrew/opt/openjdk@17/bin/' + name)
            ? '/opt/homebrew/opt/openjdk@17/bin/' + name : name;
        execFileSync(tool('javac'), ['--release','11','-d',tmp,path.resolve(__dirname,'../src/BackupCipher.java'),path.join(tmp,'Check.java')]);
        execFileSync(tool('java'), ['-cp',tmp,'net.lotsofnotes.android.Check',vector.password,vector.path,vector.plaintext,vector.fileBase64]);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
