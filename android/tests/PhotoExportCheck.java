package net.lotsofnotes.android;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.file.Files;
import java.util.Arrays;

// Standalone emulator check. Run from app_process with the test APK on CLASSPATH.
public final class PhotoExportCheck {
    public static void main(String[] args) throws Exception {
        File file = File.createTempFile("photo", ".png", new File("/data/local/tmp"));
        try {
            Bitmap input = Bitmap.createBitmap(120, 80, Bitmap.Config.ARGB_8888);
            input.eraseColor(Color.BLUE);
            for (int x=0; x<60; x++) for (int y=0; y<80; y++) input.setPixel(x,y,Color.RED);
            try (FileOutputStream out = new FileOutputStream(file)) {
                input.compress(Bitmap.CompressFormat.PNG, 100, out);
            }
            byte[] original = Files.readAllBytes(file.toPath());
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            Class.forName("net.lotsofnotes.android.MainActivity")
                .getDeclaredMethod("exportPhoto", File.class, String.class, java.io.OutputStream.class)
                .invoke(null, file, "1,0,0,1000000,500000", output);
            Bitmap result = BitmapFactory.decodeByteArray(output.toByteArray(), 0, output.size());
            if (result.getWidth()!=80 || result.getHeight()!=60 || result.getPixel(20,30)!=Color.RED)
                throw new AssertionError("Incorrect clockwise rotation or crop");
            if (!Arrays.equals(original, Files.readAllBytes(file.toPath())))
                throw new AssertionError("Original changed");
            System.out.println("PASS Android crop, rotation and original bytes");
        } finally {
            file.delete();
        }
    }
}
