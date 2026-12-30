package net.lotsofnotes.android;

import java.util.HashSet;
import org.json.JSONArray;

// Use the packaged class on a disposable emulator without installing the app.
public final class FontCatalogCheck {
    public static void main(String[] args) throws Exception {
        JSONArray fonts = (JSONArray) Class.forName("net.lotsofnotes.android.MainActivity")
            .getDeclaredMethod("fontFamilies").invoke(null);
        HashSet<String> names = new HashSet<>();
        for (int i=0; i<fonts.length(); i++) {
            String name = fonts.getString(i);
            if (name.isEmpty() || !names.add(name)) throw new AssertionError("Empty or duplicate family");
        }
        if (!names.contains("serif") || !names.contains("monospace") ||
            !names.contains("sans-serif") || names.size() < 4) throw new AssertionError("Incomplete catalog");
        System.out.println("PASS Android font catalog, " + names.size() + " named families and aliases");
    }
}
