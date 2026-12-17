package net.lotsofnotes.android;

import android.graphics.*;
import android.graphics.pdf.PdfDocument;
import java.io.*;
import org.json.*;

final class DocumentScan {

    static File source(MainActivity app, String id) throws IOException {
        if (!id.matches("[a-f0-9]{32}")) throw new IOException();
        return new File(app.getCacheDir(), "scan-" + id);
    }

    static JSONObject build(MainActivity app, JSONArray pages) throws Exception {
        if (pages.length() < 1 || pages.length() > 12) throw new IOException();
        String key = MainActivity.randomId();
        File dest = app.file(key);
        PdfDocument pdf = new PdfDocument();
        try (OutputStream out = new FileOutputStream(dest)) {
            for (int i = 0; i < pages.length(); i++) {
                JSONObject page = pages.getJSONObject(i);
                Bitmap input = ImageDecoder.decodeBitmap(
                    ImageDecoder.createSource(source(app, page.getString("id"))),
                    (decoder, info, s) -> {
                        int w = info.getSize().getWidth(), h = info.getSize().getHeight();
                        float scale = Math.min(1f, 1800f / Math.max(w, h));
                        decoder.setTargetSize(Math.max(1, (int) (w * scale)), Math.max(1, (int) (h * scale)));
                        decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                    }
                );
                try {
                    addPage(pdf, input, page, i + 1);
                } finally {
                    input.recycle();
                }
            }
            pdf.writeTo(out);
        } catch (Exception e) {
            dest.delete();
            throw e;
        } finally {
            pdf.close();
        }
        return new JSONObject()
            .put("id", key)
            .put("mime", "application/pdf")
            .put("title", "Scan.pdf")
            .put("size", dest.length());
    }

    static float distance(float[] pts, int a, int b) {
        return (float) Math.hypot(pts[a] - pts[b], pts[a + 1] - pts[b + 1]);
    }

    static void addPage(PdfDocument pdf, Bitmap input, JSONObject page, int index) throws Exception {
        float[] src = new float[8];
        JSONArray corners = page.getJSONArray("corners");
        for (int i = 0; i < 8; i++) {
            double f = corners.getDouble(i);
            if (!(f >= 0 && f <= 1)) throw new IOException();
            src[i] = (float) f * (i % 2 == 0 ? input.getWidth() : input.getHeight());
        }
        for (int i = 0; i < 8; i += 2) {
            int j = (i + 2) % 8, k = (i + 4) % 8;
            if (
                (src[j] - src[i]) * (src[k + 1] - src[i + 1]) -
                    (src[j + 1] - src[i + 1]) * (src[k] - src[i]) <
                1
            ) throw new IOException();
        }
        int w = Math.round(Math.max(distance(src, 0, 2), distance(src, 6, 4)));
        int h = Math.round(Math.max(distance(src, 0, 6), distance(src, 2, 4)));
        Matrix transform = new Matrix();
        if (
            !transform.setPolyToPoly(src, 0, new float[] { 0, 0, w, 0, w, h, 0, h }, 0, 4)
        ) throw new IOException();
        Bitmap flat = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        flat.eraseColor(Color.WHITE);
        Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
        if (page.optBoolean("gray")) {
            ColorMatrix gray = new ColorMatrix();
            gray.setSaturation(0);
            paint.setColorFilter(new ColorMatrixColorFilter(gray));
        }
        new Canvas(flat).drawBitmap(input, transform, paint);
        int turns = Math.floorMod(page.optInt("turns"), 4);
        boolean landscape = (w > h) ^ (turns % 2 == 1);
        int width = landscape ? 842 : 595, height = landscape ? 595 : 842;
        PdfDocument.Page output = pdf.startPage(
            new PdfDocument.PageInfo.Builder(width, height, index).create()
        );
        try {
            Canvas canvas = output.getCanvas();
            canvas.translate(width / 2f, height / 2f);
            canvas.rotate(turns * 90f);
            float scale = Math.min(842f / Math.max(w, h), 595f / Math.min(w, h));
            canvas.scale(scale, scale);
            canvas.drawBitmap(flat, -w / 2f, -h / 2f, null);
        } finally {
            pdf.finishPage(output);
            flat.recycle();
        }
    }
}
