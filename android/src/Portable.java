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

    private final MainActivity app;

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

    static void write(ZipOutputStream zip, String path, String text) throws Exception {
        zip.putNextEntry(new ZipEntry(path));
        zip.write(text.getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }

    String pack(JSONObject data) throws Exception {
        JSONObject pkg = data.getJSONObject("pkg");
        JSONArray notes = pkg.getJSONArray("notes"), files = pkg.getJSONArray("files");
        String key = MainActivity.randomId();
        File target = app.temporary(key);
        try (
            ZipOutputStream zip = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(target)))
        ) {
            for (int i = 0; i < files.length(); i++) {
                JSONObject f = files.getJSONObject(i);
                zip.putNextEntry(new ZipEntry(f.getString("path")));
                f.put("hash", digest(new FileInputStream(app.file(f.getString("id"))), zip, 512L << 20));
                zip.closeEntry();
            }
            for (int i = 0; i < notes.length(); i++) {
                JSONObject n = notes.getJSONObject(i);
                write(zip, n.getString("path"), (String) n.remove("markdown"));
                if (!data.optBoolean("markdownOnly")) write(
                    zip,
                    "Source/" + n.getString("id") + ".txt",
                    (String) n.remove("source")
                );
            }
            if (!data.optBoolean("markdownOnly")) write(zip, "LotsOfNotes.json", pkg.toString());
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

        Archive(MainActivity app, String key) throws Exception {
            this.app = app;
            tree = app.importTrees.get(key);
            if (tree != null) {
                zip = null;
                return;
            }
            zip = new ZipFile(app.file(key));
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

    JSONObject unpack(JSONObject data) throws Exception {
        List<File> staged = new ArrayList<>();
        try (Archive zip = new Archive(app, data.getString("id"))) {
            String manifest = read(zip, "LotsOfNotes.json", 16L << 20, data.optString("manifestHash", null));
            JSONObject pkg = new JSONObject(manifest);
            if (zip.tree != null && !data.optBoolean("restore")) {
                String hash = digest(
                    new ByteArrayInputStream(manifest.getBytes(StandardCharsets.UTF_8)),
                    new ByteArrayOutputStream(),
                    16L << 20
                );
                return new JSONObject().put("manifestHash", hash).put("pkg", pkg);
            }
            if (zip.tree != null && !data.has("manifestHash")) throw new IOException();
            if (!data.optBoolean("restore")) return pkg;
            JSONArray notes = pkg.getJSONArray("notes"), files = pkg.getJSONArray("files");
            long total = 0;
            for (int i = 0; i < notes.length(); i++) {
                JSONObject n = notes.getJSONObject(i);
                String source = read(
                    zip,
                    "Source/" + n.getString("id") + ".txt",
                    16L << 20,
                    n.getString("sourceHash")
                );
                total += source.length();
                if (total > 24000000) throw new Server.Problem(
                    "Restore a smaller collection on this device."
                );
                n.put("source", source);
                read(zip, n.getString("path"), 16L << 20, n.getString("hash"));
            }
            long remaining = 512L << 20;
            for (int i = 0; i < files.length(); i++) {
                JSONObject f = files.getJSONObject(i);
                String key = MainActivity.randomId();
                File target = app.file(key);
                staged.add(target);
                try (OutputStream out = new FileOutputStream(target)) {
                    if (
                        !digest(zip.open(f.getString("path")), out, remaining).equals(f.getString("hash"))
                    ) throw new Server.Problem("An attachment did not match the original export.");
                }
                remaining -= target.length();
                f.put("key", key).put("size", target.length());
            }
            return pkg;
        } catch (Exception e) {
            for (File f : staged) f.delete();
            throw e;
        }
    }
}
