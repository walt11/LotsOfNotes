package net.lotsofnotes.android;

import android.app.job.*;
import android.content.*;
import android.os.*;
import android.webkit.*;
import java.io.*;
import java.lang.ref.WeakReference;
import java.util.concurrent.*;
import org.json.*;

// All runtime ownership changes occur on the Android main thread. While an
// Activity exists its WebView is the sole owner of the SQLite writer.
public final class LibraryJob extends JobService {

    static final int SYNC = 5101, TASKS = 5102;
    static WeakReference<MainActivity> activity = new WeakReference<>(null);
    static LibraryJob running;
    static int serial;
    final Handler main = new Handler(Looper.getMainLooper());
    private Runnable timeout;
    JobParameters params;
    WebView worker;
    int token;
    ExecutorService executor;

    static void attach(MainActivity a) {
        if (running != null) running.finish(true);
        activity = new WeakReference<>(a);
    }

    static void detach(MainActivity a) {
        if (activity.get() == a) {
            if (running != null) running.finish(true);
            activity.clear();
        }
    }

    static void schedule(Context context, boolean enabled) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (!enabled) {
            scheduler.cancel(SYNC);
            return;
        }
        // Migrate the old unconstrained periodic job once. Widget edits use
        // TASKS and can still be saved locally without power or a connection.
        JobInfo pending = scheduler.getPendingJob(SYNC);
        if (pending == null || !pending.isRequireBatteryNotLow() || pending.getRequiredNetwork() == null) {
            JobInfo info = new JobInfo.Builder(SYNC, new ComponentName(context, LibraryJob.class))
                .setPeriodic(15 * 60 * 1000L)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setRequiresBatteryNotLow(true)
                .setPersisted(true)
                .build();
            if (scheduler.schedule(info) != JobScheduler.RESULT_SUCCESS) throw new IllegalStateException();
        }
    }

    static void tasksChanged(Context context) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        JobInfo job = new JobInfo.Builder(TASKS, new ComponentName(context, LibraryJob.class))
            .setMinimumLatency(100)
            .setOverrideDeadline(2000)
            .build();
        scheduler.schedule(job);
    }

    static File file(Context c, String id) throws IOException {
        if (!id.matches("[0-9a-fA-F]{32}")) throw new IOException();
        return new File(c.getFilesDir(), id);
    }

    static File temp(Context c, String id) throws IOException {
        if (!id.matches("[0-9a-f]{32}")) throw new IOException();
        return new File(c.getCacheDir(), "sync-" + id);
    }

    static String checksum(File file) throws Exception {
        return Portable.digest(new FileInputStream(file), new OutputStream() {
            public void write(int b) {}
            public void write(byte[] data, int offset, int length) {}
        }, 768L << 20);
    }

    static boolean verified(Context context, String id) throws Exception {
        File local = file(context,id);
        String expected = context.getSharedPreferences("downloads",0).getString(id,null);
        return expected != null && local.isFile() && expected.equals(checksum(local));
    }

    static void publish(Context context, String id, File source, long size, boolean repair) throws Exception {
        File target = file(context,id);
        if (!source.isFile() || source.length() != size) throw new Server.Problem("Incorrect attachment size.");
        String digest = checksum(source);
        SharedPreferences checks = context.getSharedPreferences("downloads",0);
        String expected = checks.getString(id,null);
        if (expected != null && !digest.equals(expected))
            throw new Server.Problem("The server attachment changed. Your local file was preserved.");
        if (target.exists()) {
            if (!repair) throw new IOException();
            if (expected == null && !digest.equals(checksum(target)))
                throw new Server.Problem("The local and server files differ. Both were preserved.");
        }
        if (!checks.edit().putString(id,digest).commit() || !source.renameTo(target)) throw new IOException();
    }

    static void touch(Context c, String id) throws IOException {
        File f = file(c, id);
        if (f.isFile()) f.setLastModified(System.currentTimeMillis());
    }

    static JSONObject cacheStats(Context c, JSONObject data) throws Exception {
        long total = 0;
        File[] files = c.getFilesDir().listFiles();
        if (files != null) for (File f : files) if (f.getName().matches("[a-f0-9]{32}")) total += f.length();
        JSONArray rows = new JSONArray(), ids = data.getJSONArray("ids");
        for (int i = 0; i < ids.length(); i++) {
            String id = ids.getString(i);
            long modified = file(c, id).lastModified();
            if (modified > 0) rows.put(new JSONArray().put(id).put(modified));
        }
        return new JSONObject().put("files", rows).put("bytes", total);
    }

    static int cleanup(Context c, JSONObject data) throws Exception {
        int days = data.getInt("days"), count = 0;
        if (days < 1) return 0;
        long cutoff = System.currentTimeMillis() - 86400000L * days;
        JSONArray ids = data.getJSONArray("ids");
        for (int i = 0; i < ids.length(); i++) {
            File f = file(c, ids.getString(i));
            if (!verified(c,ids.getString(i))) continue;
            long modified = f.lastModified();
            if (modified > 0 && modified < cutoff && f.delete()) count++;
        }
        return count;
    }

    @Override
    public boolean onStartJob(JobParameters p) {
        if (getSharedPreferences("launch",0).getBoolean("safe",false)) return false;
        if (running != null) {
            main.post(() -> jobFinished(p, true));
            return true;
        }
        MainActivity a = activity.get();
        if (a != null && !a.ready) {
            main.post(() -> jobFinished(p, true));
            return true;
        }
        running = this;
        params = p;
        token = ++serial;
        int expected = token;
        timeout = () -> complete(expected, true);
        main.postDelayed(timeout, 110000);
        if (a != null) {
            a.js("mobile.job(" + token + "," + (p.getJobId() == TASKS) + ")");
        } else {
            executor = Executors.newFixedThreadPool(6);
            worker = new WebView(getApplicationContext());
            MainActivity.configure(this, worker);
            worker.addJavascriptInterface(new BackgroundBridge(expected), "Device");
            worker.loadUrl(MainActivity.ORIGIN + "index.html#job-" + token + "-" + p.getJobId());
        }
        return true;
    }

    static void complete(int expected, boolean retry) {
        if (running != null && running.token == expected) running.finish(retry);
    }

    private void finish(boolean retry) {
        JobParameters done = params;
        release();
        if (done != null) jobFinished(done, retry);
    }

    private void release() {
        // A different job may already have a retry acknowledgement queued.
        // Its callback must survive cleanup. Worker replies check their token.
        if (timeout != null) main.removeCallbacks(timeout);
        timeout = null;
        if (worker != null) {
            worker.destroy();
            worker = null;
        }
        if (executor != null) {
            executor.shutdownNow();
            executor = null;
        }
        if (running == this) running = null;
        token = 0;
        params = null;
    }

    @Override
    public boolean onStopJob(JobParameters p) {
        if (params != null && params.getJobId() == p.getJobId()) release();
        return true;
    }

    final class BackgroundBridge {

        final int expected;
        final Server server = new Server(LibraryJob.this);

        BackgroundBridge(int id) {
            expected = id;
        }

        @JavascriptInterface
        public void call(int id, String action, String payload) {
            main.post(() -> {
                if (token != expected || worker == null) return;
                if (action.equals("jobDone")) {
                    try {
                        complete(expected, new JSONObject(payload).optBoolean("retry"));
                    } catch (Exception e) {
                        complete(expected, true);
                    }
                    return;
                }
                executor.execute(() -> {
                    try {
                        JSONObject data = new JSONObject(payload);
                        Object value;
                        switch (action) {
                            case "server":
                                String op = data.getString("action");
                                if (
                                    !op.matches(
                                        "identity|info|read|write|delta|attach|binary|delete|sharing|available"
                                    )
                                ) throw new IOException();
                                if (
                                    op.equals("sharing") && !data.getString("op").matches("owned|invites")
                                ) throw new IOException();
                                value = server.run(data);
                                break;
                            case "tasks":
                                value = NotesWidget.tasks(LibraryJob.this);
                                break;
                            case "ackTasks":
                                NotesWidget.acknowledge(LibraryJob.this, data);
                                value = true;
                                break;
                            case "widgets":
                                NotesWidget.update(LibraryJob.this, data.getJSONArray("notes"));
                                value = true;
                                break;
                            case "cacheStats":
                                value = cacheStats(LibraryJob.this, data);
                                break;
                            case "cleanup":
                                value = cleanup(LibraryJob.this, data);
                                break;
                            case "exists":
                                value = file(LibraryJob.this, data.getString("id")).isFile();
                                break;
                            default:
                                throw new IOException();
                        }
                        send(id, value, "");
                    } catch (Exception e) {
                        send(id, null, "Background work interrupted. Retry in Sync and recovery.");
                    }
                });
            });
        }

        void send(int id, Object value, String error) {
            String result = new JSONArray().put(value).toString();
            main.post(() -> {
                if (worker != null && token == expected) worker.evaluateJavascript(
                    "mobile.reply(" + id + "," + result + "[0]," + JSONObject.quote(error) + ")",
                    null
                );
            });
        }
    }
}
