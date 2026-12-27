package net.lotsofnotes.android;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.Arrays;
import javax.crypto.*;
import javax.crypto.spec.*;

// One key per portable archive. Authenticate the exact entry path as well as the bytes.
final class BackupCipher {
    static final byte[] MAGIC = "LONENC01".getBytes(StandardCharsets.US_ASCII);
    private static final SecureRandom random = new SecureRandom();
    private final byte[] salt;
    private final SecretKey key;

    static byte[] fresh(int count) {
        byte[] bytes = new byte[count];
        random.nextBytes(bytes);
        return bytes;
    }

    BackupCipher(String password, byte[] salt) throws GeneralSecurityException {
        this.salt = salt.clone();
        PBEKeySpec spec = new PBEKeySpec(password.toCharArray(), salt, 600000, 256);
        try {
            key = new SecretKeySpec(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
                .generateSecret(spec).getEncoded(), "AES");
        } finally {
            spec.clearPassword();
        }
    }

    private Cipher cipher(String name, byte[] nonce, int mode) throws GeneralSecurityException {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(mode, key, new GCMParameterSpec(128, nonce));
        c.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        return c;
    }

    byte[] seal(String name, byte[] data) throws Exception {
        byte[] nonce = fresh(12);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(MAGIC);
        out.write(salt);
        out.write(nonce);
        out.write(cipher(name, nonce, Cipher.ENCRYPT_MODE).doFinal(data));
        return out.toByteArray();
    }

    byte[] open(String name, byte[] data) throws GeneralSecurityException {
        if (data.length < 52 || !Arrays.equals(MAGIC, Arrays.copyOf(data, 8)) ||
            !Arrays.equals(salt, Arrays.copyOfRange(data, 8, 24))) throw new GeneralSecurityException();
        return cipher(name, Arrays.copyOfRange(data, 24, 36), Cipher.DECRYPT_MODE)
            .doFinal(data, 36, data.length - 36);
    }
}
