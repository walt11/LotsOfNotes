package net.lotsofnotes.android;

import android.content.Context;
import android.content.ContextWrapper;
import java.io.File;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONObject;

// Runs via app_process with a scratch directory on an emulator. No app install.
public final class RecoveryCheck {
    private static void require(boolean ok, String label) {
        if (!ok) throw new AssertionError(label);
    }
    public static void main(String[] args) throws Exception {
        File dir = new File(args[0]);
        require(dir.getCanonicalPath().matches("/data/local/tmp/recovery\\.[a-zA-Z0-9]+"), "scratch directory");
        Context context = new ContextWrapper(null) {
            @Override public Context getApplicationContext() { return this; }
            @Override public File getDatabasePath(String name) { return new File(dir, name); }
            @Override public File getFilesDir() { return dir; }
        };
        LibraryDatabase.Port db = LibraryDatabase.attach(context);
        require(db.integrity() && db.room(0) && !db.room(Long.MAX_VALUE), "preflight");
        String id = "1234567890abcdef1234567890abcdef";
        char[] chars = new char[550000];
        Arrays.fill(chars, 'é');
        String body = new String(chars);
        String entry = new JSONObject().put("id", id).put("body", body).toString();
        String batch = new JSONArray().put(new JSONArray().put(id).put(entry)).toString();
        require(db.commit(batch) && db.journal(id, entry), "save");
        require(db.snapshot("manual"), "snapshot");
        long stamp = new JSONArray(db.copies()).getJSONArray(0).getLong(0);
        require(db.commit("[[\"" + id + "\",null]]") && db.read("").equals("[]"), "remove");
        LibraryDatabase.Port next = LibraryDatabase.attach(context);
        require(!db.commit(batch) && !db.journal(id, ""), "stale writer");
        require(new JSONArray(next.archived("",stamp)).getJSONObject(0).getString("body").equals(body), "restore");
        require(new JSONArray(next.journals()).getJSONObject(0).getString("body").equals(body), "journal");
        require(next.journal(id,"") && next.journals().equals("[]"), "journal clear");
        require(next.integrity(), "final integrity");
        System.out.println("PASS Android SQLite snapshots, writer takeover, chunked drafts and storage checks");
    }
}
