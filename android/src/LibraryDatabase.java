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
        public String read(String after) {
            synchronized (LibraryDatabase.this) {
                if (token != owner) return null;
                try (
                    Cursor cursor = getReadableDatabase()
                        .rawQuery(
                            "SELECT id,part,data FROM library WHERE id>? ORDER BY id,part",
                            new String[] { after }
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
