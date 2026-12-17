package net.lotsofnotes.android;

import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;

// Only the explicitly granted camera result URI is writable. No library
// file, cache path or directory is resolved from caller-controlled input.
public final class CaptureProvider extends ContentProvider {

    static File camera(Context c) {
        return new File(c.getCacheDir(), "camera-output.jpg");
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public String getType(Uri uri) {
        return "image/jpeg";
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"/capture.jpg".equals(uri.getPath())) throw new FileNotFoundException();
        return ParcelFileDescriptor.open(camera(getContext()), ParcelFileDescriptor.parseMode(mode));
    }

    @Override
    public Cursor query(Uri u, String[] projection, String selection, String[] args, String order) {
        MatrixCursor result = new MatrixCursor(
            new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }
        );
        result.addRow(new Object[] { "capture.jpg", camera(getContext()).length() });
        return result;
    }

    @Override
    public Uri insert(Uri u, ContentValues values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri u, String selection, String[] args) {
        return 0;
    }

    @Override
    public int update(Uri u, ContentValues values, String selection, String[] args) {
        return 0;
    }
}
