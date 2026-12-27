package net.lotsofnotes.android;

import android.provider.DocumentsContract;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import java.util.zip.*;
import org.json.*;

// No entry name is ever used as a filesystem path. Attachments are streamed
// under new random IDs; only the manifest and note source enter the WebView.
final class Portable {

    // The picker can receive a 512 MiB ZIP. Compressed libraries may contain
    // several larger files in aggregate. Bound both sides of the round trip.
    static final long ZIP_LIMIT = 512L << 20, FILE_LIMIT = 512L << 20, TOTAL_LIMIT = 2L << 30;
    static final int TEXT_LIMIT = 16 << 20, SOURCE_CHARS = 24000000;
    private final MainActivity app;

    private static Server.Problem tooLarge() {
        return new Server.Problem("Backup exceeds Android restore limits. Choose fewer notebooks or files.");
    }

    private static void checkText(String text) throws Exception {
        if (text.getBytes(StandardCharsets.UTF_8).length > TEXT_LIMIT) throw tooLarge();
    }

    private static final class Counter extends OutputStream {
        long count;
        final OutputStream target;
        Counter(OutputStream target) { this.target = target; }
        public void write(int value) throws IOException {
            if (target != null) target.write(value);
            count++;
        }
        public void write(byte[] bytes, int offset, int length) throws IOException {
            if (target != null) target.write(bytes, offset, length);
            count += length;
        }
        public void close() throws IOException { if (target != null) target.close(); }
    }

    Portable(MainActivity app) {
        this.app = app;
    }

    static String digest(InputStream in, OutputStream out, long limit) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (DigestInputStream src = new DigestInputStream(in, sha)) {
            MainActivity.copy(src, out, limit);
        }
        StringBuilder result = new StringBuilder();
        for (byte b : sha.digest()) result.append(String.format(Locale.US, "%02x", b & 255));
        return result.toString();
    }

    static void write(ZipOutputStream zip, String path, String text, BackupCipher cipher) throws Exception {
        zip.putNextEntry(new ZipEntry(path));
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        zip.write(cipher == null ? bytes : cipher.seal(path, bytes));
        zip.closeEntry();
    }

    String pack(JSONObject data) throws Exception {
        JSONObject pkg = data.getJSONObject("pkg");
        JSONArray notes = pkg.getJSONArray("notes"), files = pkg.getJSONArray("files");
        boolean portable = !data.optBoolean("markdownOnly");
        String password = data.optString("password", "");
        BackupCipher cipher = password.isEmpty() ? null : new BackupCipher(password, BackupCipher.fresh(16));
        long remaining = TOTAL_LIMIT, chars = 0;
        if (portable && 1L + 2L * notes.length() + files.length() > 65535) throw tooLarge();
        String key = MainActivity.randomId();
        File target = app.temporary(key);
        try (
            ZipOutputStream zip = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(target)))
        ) {
            for (int i = 0; i < files.length(); i++) {
                JSONObject f = files.getJSONObject(i);
                zip.putNextEntry(new ZipEntry(f.getString("path")));
                File input = app.file(f.getString("id"));
                long limit = Math.min(FILE_LIMIT, remaining);
                if (input.length() > limit) throw tooLarge();
                if (cipher != null && input.length() > TEXT_LIMIT) throw encryptedLimit();
                ByteArrayOutputStream bytes = cipher == null ? null : new ByteArrayOutputStream();
                Counter written = new Counter(bytes == null ? zip : bytes);
                f.put("hash", digest(new FileInputStream(input), written, bytes == null ? limit : Math.min(limit, TEXT_LIMIT)));
                if (cipher != null) zip.write(cipher.seal(f.getString("path"), bytes.toByteArray()));
                remaining -= written.count;
                zip.closeEntry();
            }
            for (int i = 0; i < notes.length(); i++) {
                JSONObject n = notes.getJSONObject(i);
                if (portable) {
                    String source = n.getString("source");
                    chars += source.length();
                    if (chars > SOURCE_CHARS) throw tooLarge();
                    checkText(source);
                    checkText(n.getString("markdown"));
                }
                write(zip, n.getString("path"), (String) n.remove("markdown"), cipher);
                if (!data.optBoolean("markdownOnly")) write(
                    zip,
                    "Source/" + n.getString("id") + ".txt",
                    (String) n.remove("source"), cipher
                );
            }
            if (portable) {
                String manifest = pkg.toString();
                checkText(manifest);
                write(zip, "LotsOfNotes.json", manifest, cipher);
                zip.finish();
                zip.flush();
                if (target.length() > ZIP_LIMIT) throw tooLarge();
            }
        } catch (Exception e) {
            target.delete();
            throw e;
        }
        // Reopen the completed ZIP through the restore path before the picker can publish it.
        if (portable) try {
            unpack(new JSONObject().put("id", key).put("verify", true).put("password", password), true);
        } catch (Exception e) {
            target.delete();
            throw e;
        }
        return key;
    }

    // The user grants read access to one directory. Walk provider-issued
    // document IDs by exact display name, never by joining filesystem paths.
    static final class Archive implements Closeable {

        final MainActivity app;
        final ZipFile zip;
        final android.net.Uri tree;
        final Map<String, Map<String, String>> cache = new HashMap<>();
        int entries;

        private BackupCipher cipher;
        private final String password;
        Archive(MainActivity app, String key, String password, boolean staged) throws Exception {
            this.password = password;
            this.app = app;
            tree = app.importTrees.get(key);
            if (tree != null) {
                zip = null;
                return;
            }
            zip = new ZipFile(staged ? app.temporary(key) : app.file(key));
            try {
                if (zip.size() > 65535) throw new IOException();
                Set<String> names = new HashSet<>();
                Enumeration<? extends ZipEntry> files = zip.entries();
                while (files.hasMoreElements()) if (
                    !names.add(files.nextElement().getName())
                ) throw new IOException();
            } catch (Exception e) {
                zip.close();
                throw e;
            }
        }

        public void close() throws IOException {
            if (zip != null) zip.close();
        }

        Map<String, String> list(String parent) throws Exception {
            if (cache.containsKey(parent)) return cache.get(parent);
            Map<String, String> result = new HashMap<>();
            try (
                android.database.Cursor c = app
                    .getContentResolver()
                    .query(
                        DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent),
                        new String[] {
                            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                        },
                        null,
                        null,
                        null
                    )
            ) {
                if (c == null) throw new IOException();
                while (c.moveToNext()) {
                    if (
                        ++entries > 65535 || result.put(c.getString(0), c.getString(1)) != null
                    ) throw new IOException();
                }
            }
            cache.put(parent, result);
            return result;
        }

        InputStream open(String name) throws Exception {
            BufferedInputStream input = new BufferedInputStream(raw(name));
            try {
                if (name.equals("LotsOfNotes.json")) {
                    input.mark(24);
                    byte[] header = new byte[24];
                    new DataInputStream(input).readFully(header);
                    input.reset();
                    if (Arrays.equals(Arrays.copyOf(header, 8), BackupCipher.MAGIC)) {
                        if (password.isEmpty()) throw new Server.Problem("Backup password required.");
                        cipher = new BackupCipher(password, Arrays.copyOfRange(header, 8, 24));
                    } else if (!password.isEmpty()) throw new Server.Problem("Expected an encrypted backup.");
                }
                if (cipher == null) return input;
                // Android providers can buffer the entire GCM message. Bound memory and
                // never hand unauthenticated bytes to the parser or filesystem.
                ByteArrayOutputStream data = new ByteArrayOutputStream();
                try (InputStream src = input) {
                    MainActivity.copy(src, data, TEXT_LIMIT + 52);
                } catch (IOException e) {
                    throw encryptedLimit();
                }
                return new ByteArrayInputStream(cipher.open(name, data.toByteArray()));
            } catch (GeneralSecurityException e) {
                input.close();
                throw new Server.Problem("Wrong backup password or damaged backup.");
            } catch (Exception e) {
                input.close();
                throw e;
            }
        }

        private InputStream raw(String name) throws Exception {
            if (zip != null) {
                ZipEntry entry = zip.getEntry(name);
                if (entry == null || entry.isDirectory()) throw new IOException();
                return zip.getInputStream(entry);
            }
            String parent = DocumentsContract.getTreeDocumentId(tree);
            String[] parts = name.split("/", -1);
            if (parts.length > 128) throw new IOException();
            for (String part : parts) {
                if (
                    part.isEmpty() || part.equals(".") || part.equals("..") || part.contains("\\")
                ) throw new IOException();
                parent = list(parent).get(part);
                if (parent == null) throw new Server.Problem(
                    "Choose the original folder containing LotsOfNotes.json and its files."
                );
            }
            InputStream in = app
                .getContentResolver()
                .openInputStream(DocumentsContract.buildDocumentUriUsingTree(tree, parent));
            if (in == null) throw new IOException();
            return in;
        }
    }

    private static String read(Archive zip, String name, long limit, String expected) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        String actual = digest(zip.open(name), out, limit);
        if (expected != null && !actual.equals(expected)) throw new Server.Problem(
            "A note or attachment did not match the original export."
        );
        return out.toString("UTF-8");
    }

    private static Set<String> selection(JSONObject data, String key) throws JSONException {
        if (!data.has(key)) return null;
        JSONArray values = data.getJSONArray(key);
        Set<String> result = new HashSet<>();
        for (int i = 0; i < values.length(); i++) result.add(values.getString(i));
        return result;
    }

    private static Server.Problem encryptedLimit() {
        return new Server.Problem("Android supports encrypted backups with files up to 16 MiB each.");
    }

    JSONObject unpack(JSONObject data) throws Exception {
        return unpack(data, false);
    }

    private JSONObject unpack(JSONObject data, boolean selfCheck) throws Exception {
        List<File> staged = new ArrayList<>();
        try (Archive zip = new Archive(app, data.getString("id"), data.optString("password", ""), selfCheck)) {
            String manifest = read(zip, "LotsOfNotes.json", 16L << 20, data.optString("manifestHash", null));
            JSONObject pkg = new JSONObject(manifest);
            boolean verify = data.optBoolean("verify");
            if (zip.tree != null && !data.optBoolean("restore") && !verify) {
                String hash = digest(
                    new ByteArrayInputStream(manifest.getBytes(StandardCharsets.UTF_8)),
                    new ByteArrayOutputStream(),
                    16L << 20
                );
                return new JSONObject().put("manifestHash", hash).put("pkg", pkg);
            }
            if (zip.tree != null && !data.has("manifestHash")) throw new IOException();
            if (!data.optBoolean("restore") && !verify) return pkg;
            JSONArray notes = pkg.getJSONArray("notes"), files = pkg.getJSONArray("files");
            Set<String> selectedNotes = selection(data,"noteIDs");
            Set<String> selectedFiles = selection(data,"fileIDs");
            long total = 0;
            for (int i = 0; i < notes.length(); i++) {
                JSONObject n = notes.getJSONObject(i);
                n.remove("source");
                if (selectedNotes != null && !selectedNotes.contains(n.getString("id"))) continue;
                String source = read(
                    zip,
                    "Source/" + n.getString("id") + ".txt",
                    16L << 20,
                    n.getString("sourceHash")
                );
                total += source.length();
                if (total > SOURCE_CHARS) throw new Server.Problem(
                    "Restore a smaller collection on this device."
                );
                if (!verify) n.put("source", source);
                read(zip, n.getString("path"), 16L << 20, n.getString("hash"));
            }
            long remaining = TOTAL_LIMIT;
            for (int i = 0; i < files.length(); i++) {
                JSONObject f = files.getJSONObject(i);
                f.remove("key");
                if (selectedFiles != null && !selectedFiles.contains(f.getString("id"))) continue;
                String key = MainActivity.randomId();
                File target = app.file(key);
                if (!verify) {
                    if (!target.createNewFile()) throw new IOException();
                    staged.add(target);
                }
                try (Counter out = new Counter(verify ? null : new FileOutputStream(target))) {
                    String actual = digest(zip.open(f.getString("path")), out, Math.min(FILE_LIMIT, remaining));
                    if (!actual.equals(f.getString("hash")))
                        throw new Server.Problem("An attachment did not match the original export.");
                    remaining -= out.count;
                    if (!verify) f.put("key", key).put("size", out.count);
                }
            }
            return pkg;
        } catch (Exception e) {
            for (File f : staged) f.delete();
            throw e;
        }
    }
}
