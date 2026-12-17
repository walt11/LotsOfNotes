package net.lotsofnotes.android;

import android.app.*;
import android.appwidget.AppWidgetManager;
import android.content.*;
import android.os.Bundle;
import android.widget.*;
import java.util.*;
import org.json.*;

public class WidgetSettings extends Activity {

    private void describe(SeekBar slider, TextView label, String name) {
        label.setText(name + " · " + slider.getProgress());
        slider.setContentDescription(name);
        slider.setOnSeekBarChangeListener(
            new SeekBar.OnSeekBarChangeListener() {
                public void onProgressChanged(SeekBar bar, int value, boolean user) {
                    label.setText(name + " · " + value);
                }

                public void onStartTrackingTouch(SeekBar bar) {}

                public void onStopTrackingTouch(SeekBar bar) {}
            }
        );
    }

    @Override
    public void onCreate(Bundle saved) {
        super.onCreate(saved);
        setResult(RESULT_CANCELED);
        int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1);
        AppWidgetManager mgr = AppWidgetManager.getInstance(this);
        if (
            id <= 0 ||
            mgr.getAppWidgetInfo(id) == null ||
            !new ComponentName(this, NotesWidget.class).equals(mgr.getAppWidgetInfo(id).provider)
        ) {
            finish();
            return;
        }
        JSONObject config;
        try {
            config = new JSONObject(NotesWidget.store(this).getString("widget-" + id, "{}"));
        } catch (Exception e) {
            config = new JSONObject();
        }
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(20 * getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad, pad, pad);
        if (android.os.Build.VERSION.SDK_INT >= 30) box.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets bars = insets.getInsets(
                android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout()
            );
            v.setPadding(pad + bars.left, pad + bars.top, pad + bars.right, pad + bars.bottom);
            return insets;
        });
        TextView header = new TextView(this);
        header.setText("Lots of Notes");
        header.setTextSize(28);
        box.addView(header);
        JSONArray items = NotesWidget.notes(this);
        ArrayList<String> names = new ArrayList<>(), ids = new ArrayList<>();
        names.add("Default note from app");
        ids.add("default");
        names.add("Recent notes");
        ids.add("recent");
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            names.add(
                item.optString("title") +
                " · " +
                item.optString("book") +
                " · " +
                android.text.format.DateFormat.getDateFormat(this).format(
                    new java.util.Date(item.optLong("version"))
                )
            );
            ids.add(items.optJSONObject(i).optString("id"));
        }
        if (config.has("note") && !ids.contains(config.optString("note"))) {
            names.add("Previously selected note unavailable");
            ids.add(config.optString("note"));
        }
        if (items.length() == 0) {
            TextView tip = new TextView(this);
            tip.setText("Allow notes in Settings → Widgets first.");
            box.addView(tip);
        }
        Spinner picker = new Spinner(this);
        picker.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, names));
        picker.setSelection(Math.max(0, ids.indexOf(config.optString("note"))));
        box.addView(picker);
        if (items.length() > 0) {
            Button search = new Button(this);
            search.setText("Find a note");
            search.setOnClickListener(v -> {
                LinearLayout panel = new LinearLayout(this);
                panel.setOrientation(LinearLayout.VERTICAL);
                EditText query = new EditText(this);
                query.setSingleLine(true);
                query.setHint("Title or notebook");
                panel.addView(query);
                ListView choices = new ListView(this);
                panel.addView(choices);
                AlertDialog dialog = new AlertDialog.Builder(this)
                    .setTitle("Choose a note")
                    .setView(panel)
                    .setNegativeButton("Cancel", null)
                    .create();
                ArrayList<Integer> matches = new ArrayList<>();
                Runnable filter = () -> {
                    matches.clear();
                    ArrayList<String> labels = new ArrayList<>();
                    String term = query.getText().toString().trim().toLowerCase(Locale.ROOT);
                    for (int i = 2; i < 2 + items.length(); i++) {
                        if (!names.get(i).toLowerCase(Locale.ROOT).contains(term)) continue;
                        labels.add(names.get(i));
                        matches.add(i);
                    }
                    choices.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, labels));
                };
                query.addTextChangedListener(
                    new android.text.TextWatcher() {
                        public void beforeTextChanged(CharSequence s, int start, int count, int after) {}

                        public void onTextChanged(CharSequence s, int start, int before, int count) {
                            filter.run();
                        }

                        public void afterTextChanged(android.text.Editable value) {}
                    }
                );
                choices.setOnItemClickListener((list, row, index, key) -> {
                    picker.setSelection(matches.get(index));
                    dialog.dismiss();
                });
                filter.run();
                dialog.show();
            });
            box.addView(search);
        }
        SeekBar size = new SeekBar(this);
        size.setMin(11);
        size.setMax(26);
        size.setProgress(config.optInt("size", 15));
        TextView label = new TextView(this);
        describe(size, label, "Text size");
        box.addView(label);
        box.addView(size);
        CheckBox title = new CheckBox(this);
        title.setText("Show title");
        title.setChecked(config.optBoolean("title", true));
        box.addView(title);
        CheckBox hide = new CheckBox(this);
        hide.setText("Hide completed tasks");
        hide.setChecked(config.optBoolean("hide"));
        box.addView(hide);
        TextView countLabel = new TextView(this);
        countLabel.setText("Number of recent notes");
        box.addView(countLabel);
        SeekBar count = new SeekBar(this);
        count.setMin(1);
        count.setMax(4);
        count.setProgress(config.optInt("count", 4));
        describe(count, countLabel, "Number of recent notes");
        box.addView(count);
        picker.setOnItemSelectedListener(
            new AdapterView.OnItemSelectedListener() {
                public void onNothingSelected(AdapterView<?> parent) {}

                public void onItemSelected(
                    AdapterView<?> parent,
                    android.view.View view,
                    int position,
                    long key
                ) {
                    boolean recent = ids.get(position).equals("recent");
                    countLabel.setVisibility(recent ? 0 : 8);
                    count.setVisibility(recent ? 0 : 8);
                    title.setVisibility(recent ? 8 : 0);
                    hide.setVisibility(recent ? 8 : 0);
                }
            }
        );
        Button done = new Button(this);
        done.setText("Save widget");
        box.addView(done);
        done.setOnClickListener(v -> {
            try {
                JSONObject result = new JSONObject()
                    .put("note", ids.get(picker.getSelectedItemPosition()))
                    .put("size", size.getProgress())
                    .put("hide", hide.isChecked())
                    .put("title", title.isChecked())
                    .put("count", count.getProgress());
                NotesWidget.store(this).edit().putString("widget-" + id, result.toString()).apply();
                NotesWidget.render(this, id);
                setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id));
                finish();
            } catch (JSONException ignored) {}
        });
        ScrollView scroll = new ScrollView(this);
        scroll.addView(box);
        setContentView(scroll);
    }
}
