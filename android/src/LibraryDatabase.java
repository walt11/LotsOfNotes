package net.lotsofnotes.android;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.*;
import android.webkit.JavascriptInterface;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.json.*;

// One connection per process. A new renderer revokes the previous writer so
// a finishing background job cannot overwrite a foreground edit.
final class LibraryDatabase extends SQLiteOpenHelper {

    private static LibraryDatabase instance;
    private long owner;
    private final File space;
    private int version;

    static synchronized Port attach(Context context) {
        if (instance == null) instance = new LibraryDatabase(context.getApplicationContext());
        synchronized (instance) {
            return instance.new Port(++instance.owner);
        }
    }

    private LibraryDatabase(Context context) {
        super(context, "lots-library.db", null, 1, db -> {
            throw new SQLiteDatabaseCorruptException("Library needs recovery");
        });
        space = context.getFilesDir();
        try { version = context.getPackageManager().getPackageInfo(context.getPackageName(),0).versionCode; }
        catch (Exception ignored) { version = 0; }
    }

    @Override
    public void onConfigure(SQLiteDatabase db) {
        db.execSQL("PRAGMA synchronous=FULL");
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL(
            "CREATE TABLE library (id TEXT NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(id, part))"
        );
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("Unsupported library format");
    }

    public final class Port {

        final long token;

        Port(long token) {
            this.token = token;
        }

        @JavascriptInterface
        public int build() { return version; }

        @JavascriptInterface
        public boolean room(long requested) {
            return requested >= 0 && space.getUsableSpace() - (32L << 20) > requested;
        }

        @JavascriptInterface
        public boolean integrity() {
            synchronized (LibraryDatabase.this) {
                if (token != owner) return false;
                try {
                    SQLiteDatabase db = getWritableDatabase();
                    try (Cursor c = db.rawQuery("PRAGMA quick_check", null)) {
                        if (!c.moveToFirst() || !"ok".equals(c.getString(0)) || c.moveToNext()) return false;
                    }
                    db.execSQL("CREATE TABLE IF NOT EXISTS recovery (stamp INTEGER, reason TEXT, id TEXT, part INTEGER, data BLOB, PRIMARY KEY(stamp,id,part))");
                    db.execSQL("CREATE TABLE IF NOT EXISTS drafts (id TEXT PRIMARY KEY, data BLOB)");
                    return true;
                } catch (Exception e) { return false; }
            }
        }

        @JavascriptInterface
        public boolean snapshot(String reason) {
            synchronized (LibraryDatabase.this) {
                if (token != owner || !reason.matches("import|removals|manual|update|trash")) return false;
                try {
                    SQLiteDatabase db = getWritableDatabase();
                    try (Cursor c = db.rawQuery("SELECT coalesce(sum(length(data)),0) FROM library", null)) {
                        if (!c.moveToFirst() || !room(2*c.getLong(0))) return false;
                    }
                    db.beginTransaction();
                    try {
                        db.execSQL("INSERT INTO recovery SELECT ?,?,id,part,data FROM library",
                            new Object[]{ System.currentTimeMillis(), reason });
                        db.execSQL("DELETE FROM recovery WHERE stamp NOT IN (SELECT DISTINCT stamp FROM recovery ORDER BY stamp DESC LIMIT 3)");
                        db.setTransactionSuccessful();
                    } finally { db.endTransaction(); }
                    return true;
                } catch (Exception e) { return false; }
            }
        }

        @JavascriptInterface
        public String copies() {
            synchronized (LibraryDatabase.this) {
                if (token != owner) return null;
                try (Cursor c = getReadableDatabase().rawQuery(
                    "SELECT stamp,reason FROM recovery GROUP BY stamp,reason ORDER BY stamp DESC", null)) {
                    JSONArray list = new JSONArray();
                    while (c.moveToNext()) list.put(new JSONArray().put(c.getLong(0)).put(c.getString(1)));
                    return list.toString();
                } catch (Exception e) { return null; }
            }
        }

        // Separate durable write. A failed note commit leaves this draft in place.
        @JavascriptInterface
        public boolean journal(String id, String text) {
            synchronized (LibraryDatabase.this) {
                if (token != owner || !id.matches("[a-fA-F0-9]{32}")) return false;
                try {
                    SQLiteDatabase db = getWritableDatabase();
                    if (text.isEmpty()) db.delete("drafts", "id=?", new String[]{id});
                    else db.execSQL("INSERT OR REPLACE INTO drafts VALUES(?,?)",
                        new Object[]{ id, text.getBytes(StandardCharsets.UTF_8) });
                    return true;
                } catch (Exception e) { return false; }
            }
        }

        @JavascriptInterface
        public String journals() {
            synchronized (LibraryDatabase.this) {
                if (token != owner) return null;
                // Split drafts into chunks smaller than CursorWindow's limit.
                try (Cursor ids = getReadableDatabase().rawQuery("SELECT id,length(data) FROM drafts", null)) {
                    StringBuilder result = new StringBuilder("[");
                    while (ids.moveToNext()) {
                        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                        for (int pos = 1; pos <= ids.getInt(1); pos += 524288) {
                            try (Cursor c = getReadableDatabase().rawQuery("SELECT substr(data,?,524288) FROM drafts WHERE id=?",
                                new String[]{ Integer.toString(pos), ids.getString(0) })) {
                                if (!c.moveToFirst()) return null;
                                bytes.write(c.getBlob(0));
                            }
                        }
                        if (result.length() > 1) result.append(',');
                        result.append(bytes.toString("UTF-8"));
                    }
                    return result.append(']').toString();
                } catch (Exception e) { return null; }
            }
        }

        @JavascriptInterface
        public String read(String after) { return archived(after, 0); }

        @JavascriptInterface
        public String archived(String after, long stamp) {
            synchronized (LibraryDatabase.this) {
                if (token != owner) return null;
                try (
                    Cursor cursor = getReadableDatabase()
                        .rawQuery(
                            stamp == 0 ? "SELECT id,part,data FROM library WHERE id>? ORDER BY id,part" :
                                "SELECT id,part,data FROM recovery WHERE stamp=? AND id>? ORDER BY id,part",
                            stamp == 0 ? new String[]{after} : new String[]{Long.toString(stamp), after}
                        )
                ) {
                    StringBuilder result = new StringBuilder("[");
                    String previous = null;
                    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                    int part = 0;
                    while (cursor.moveToNext()) {
                        String id = cursor.getString(0);
                        if (!id.equals(previous)) {
                            if (previous != null) {
                                result.append(bytes.toString("UTF-8"));
                                if (result.length() >= 1048576) return result.append(']').toString();
                                result.append(',');
                            }
                            previous = id;
                            bytes.reset();
                            part = 0;
                        }
                        if (cursor.getInt(1) != part++) return null;
                        bytes.write(cursor.getBlob(2));
                    }
                    if (previous != null) result.append(bytes.toString("UTF-8"));
                    return result.append(']').toString();
                } catch (Exception e) {
                    return null;
                }
            }
        }

        @JavascriptInterface
        public boolean commit(String changes) {
            synchronized (LibraryDatabase.this) {
                if (token != owner) return false;
                try {
                    JSONArray batch = new JSONArray(changes);
                    SQLiteDatabase db = getWritableDatabase();
                    db.beginTransaction();
                    try {
                        for (int i = 0; i < batch.length(); i++) {
                            JSONArray pair = batch.getJSONArray(i);
                            String id = pair.getString(0);
                            if (!id.matches("settings|[0-9a-fA-F]{32}")) return false;
                            db.delete("library", "id=?", new String[] { id });
                            if (pair.isNull(1)) {
                                if (id.equals("settings")) return false;
                                continue;
                            }
                            // Keep individual rows below CursorWindow's limit.
                            byte[] b = pair.getString(1).getBytes(StandardCharsets.UTF_8);
                            int limit = 524288;
                            for (int pos = 0; pos < b.length; pos += limit) {
                                db.execSQL(
                                    "INSERT INTO library VALUES(?,?,?)",
                                    new Object[] {
                                        id,
                                        pos / limit,
                                        Arrays.copyOfRange(b, pos, Math.min(pos + limit, b.length)),
                                    }
                                );
                            }
                        }
                        db.setTransactionSuccessful();
                    } finally {
                        db.endTransaction();
                    }
                    return true;
                } catch (Exception e) {
                    return false;
                }
            }
        }
    }
}
