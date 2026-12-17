package net.lotsofnotes.android;

import android.app.*;
import android.appwidget.*;
import android.content.*;
import android.net.Uri;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import org.json.*;

public class NotesWidget extends AppWidgetProvider {

    static SharedPreferences store(Context context) {
        return context.getSharedPreferences("widgets", 0);
    }

    static JSONArray notes(Context context) {
        try {
            return new JSONArray(store(context).getString("allowed", "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    static JSONObject tasks(Context context) {
        try {
            return new JSONObject(store(context).getString("pending", "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    static JSONObject find(Context c, String id) {
        JSONArray items = notes(c);
        for (int i = 0; i < items.length(); i++) if (
            items.optJSONObject(i).optString("id").equals(id)
        ) return items.optJSONObject(i);
        return null;
    }

    static synchronized void update(Context c, JSONArray allowed) {
        store(c).edit().putString("allowed", allowed.toString()).commit();
        refresh(c);
    }

    static synchronized void acknowledge(Context c, JSONObject data) throws JSONException {
        JSONObject pending = tasks(c);
        for (java.util.Iterator<String> it = data.keys(); it.hasNext();) {
            String key = it.next();
            if (data.getBoolean(key) == pending.optBoolean(key)) pending.remove(key);
        }
        store(c).edit().putString("pending", pending.toString()).commit();
    }

    static void refresh(Context c) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(c);
        for (int id : mgr.getAppWidgetIds(new ComponentName(c, NotesWidget.class))) render(c, id);
    }

    @Override
    public void onDeleted(Context c, int[] ids) {
        for (int id : ids) store(c).edit().remove("widget-" + id).apply();
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager manager, int[] ids) {
        for (int id : ids) render(c, id);
    }

    static PendingIntent open(Context c, String id) {
        Intent intent = new Intent(
            Intent.ACTION_VIEW,
            Uri.parse("lotsofnotes://" + (id.isEmpty() ? "capture/widgets" : "note/" + id)),
            c,
            MainActivity.class
        );
        return PendingIntent.getActivity(
            c,
            0,
            intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );
    }

    static void add(Context c, RemoteViews root, CharSequence text, int size, int lines, PendingIntent tap) {
        add(c, root, text, size, lines, tap, null, false);
    }

    static void add(
        Context c,
        RemoteViews root,
        CharSequence text,
        int size,
        int lines,
        PendingIntent tap,
        PendingIntent task,
        boolean done
    ) {
        RemoteViews line = new RemoteViews(c.getPackageName(), R.layout.line);
        line.setTextViewText(R.id.line, text);
        line.setTextViewTextSize(R.id.line, TypedValue.COMPLEX_UNIT_SP, size);
        line.setInt(R.id.line, "setMaxLines", lines);
        line.setOnClickPendingIntent(R.id.line, tap);
        if (task != null) {
            line.setViewVisibility(R.id.task, View.VISIBLE);
            line.setTextViewText(R.id.task, done ? "☑" : "☐");
            line.setContentDescription(R.id.task, (done ? "Mark incomplete, " : "Mark complete, ") + text);
            line.setOnClickPendingIntent(R.id.task, task);
        }
        root.addView(R.id.lines, line);
    }

    static void render(Context c, int id) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        v.removeAllViews(R.id.lines);
        JSONObject config;
        try {
            config = new JSONObject(store(c).getString("widget-" + id, "{}"));
        } catch (Exception e) {
            config = new JSONObject();
        }
        String selected = config.optString("note", "");
        if (selected.equals("default")) {
            JSONArray all = notes(c);
            selected = "";
            for (int i = 0; i < all.length(); i++) if (all.optJSONObject(i).optBoolean("primary")) selected =
                all.optJSONObject(i).optString("id");
        }
        int size = config.optInt("size", 15);
        JSONObject note = find(c, selected);
        v.setOnClickPendingIntent(R.id.widget, open(c, note == null ? "" : selected));
        String heading = "Lots of Notes";
        if (selected.equals("recent") && notes(c).length() > 0) {
            heading = "Recent notes";
            JSONArray all = notes(c);
            int displayed = 0;
            for (int i = 0; i < all.length() && displayed < config.optInt("count", 4); i++) {
                JSONObject r = all.optJSONObject(i);
                if (!r.optBoolean("recent", true)) continue;
                displayed++;
                add(
                    c,
                    v,
                    r.optString("title"),
                    size,
                    config.optInt("count", 4) <= 2 ? 4 : 2,
                    open(c, r.optString("id"))
                );
            }
            if (displayed == 0) add(c, v, "No matching notes", size, 2, open(c, ""));
        } else if (note != null) {
            heading = note.optString("title");
            JSONArray lines = note.optJSONArray("lines");
            v.setViewVisibility(
                R.id.heading,
                config.optBoolean("title", true) || lines.length() == 0 ? View.VISIBLE : View.GONE
            );
            JSONObject pending = tasks(c);
            int visibleRows = 0;
            for (int i = 0; i < lines.length(); i++) {
                JSONObject row = lines.optJSONObject(i);
                String text = row.optString("text");
                PendingIntent click = null;
                boolean done = false;
                if (row.has("task")) {
                    String key = selected + "/" + note.optLong("version") + "/" + row.optInt("task");
                    done = pending.optBoolean(key, row.optBoolean("checked"));
                    if (done && config.optBoolean("hide")) continue;

                    Intent toggle = new Intent(
                        "net.lotsofnotes.TOGGLE",
                        Uri.parse("lotstask://toggle/" + key),
                        c,
                        NotesWidget.class
                    );
                    click = PendingIntent.getBroadcast(c, 0, toggle, PendingIntent.FLAG_IMMUTABLE);
                }
                android.text.SpannableString styled = new android.text.SpannableString(text);
                if (row.optBoolean("strong")) styled.setSpan(
                    new android.text.style.StyleSpan(android.graphics.Typeface.BOLD),
                    0,
                    text.length(),
                    0
                );
                if (row.optBoolean("code")) styled.setSpan(
                    new android.text.style.TypefaceSpan("monospace"),
                    0,
                    text.length(),
                    0
                );
                visibleRows++;
                add(c, v, styled, size, 12, open(c, selected), click, done);
            }
            if (visibleRows == 0) v.setViewVisibility(R.id.heading, View.VISIBLE);
        } else add(c, v, "Tap to choose notes in Settings", size, 3, open(c, ""));
        v.setTextViewText(R.id.heading, heading);
        v.setTextViewTextSize(R.id.heading, TypedValue.COMPLEX_UNIT_SP, size + 1);
        AppWidgetManager.getInstance(c).updateAppWidget(id, v);
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        if (!"net.lotsofnotes.TOGGLE".equals(intent.getAction())) {
            super.onReceive(c, intent);
            return;
        }
        synchronized (NotesWidget.class) {
            try {
                String key = intent.getData().getPath().substring(1);
                String[] parts = key.split("/");
                JSONObject r = find(c, parts[0]);
                if (r == null || r.getLong("version") != Long.parseLong(parts[1])) return;
                JSONArray lines = r.getJSONArray("lines");
                for (int i = 0; i < lines.length(); i++) {
                    JSONObject row = lines.getJSONObject(i);
                    if (row.optInt("task", -1) != Integer.parseInt(parts[2])) continue;
                    JSONObject pending = tasks(c);
                    pending.put(key, !pending.optBoolean(key, row.getBoolean("checked")));
                    store(c).edit().putString("pending", pending.toString()).commit();
                    refresh(c);
                    LibraryJob.tasksChanged(c);
                    return;
                }
            } catch (Exception ignored) {}
        }
    }
}
