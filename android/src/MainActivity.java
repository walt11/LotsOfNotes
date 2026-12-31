package net.lotsofnotes.android;

import android.app.*;
import android.content.*;
import android.database.Cursor;
import android.graphics.*;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.*;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

public final class MainActivity extends Activity {

    static final String ORIGIN = "https://appassets.androidplatform.net/";
    final ExecutorService io = Executors.newFixedThreadPool(8);
    WebView view;
    Server server;
    int pending;
    JSONObject request;
    boolean ready, background;
    static final int PICK = 10, SAVE = 11, UNLOCK = 12, CAMERA = 13, FOLDER = 14;
    final ConcurrentMap<String, Uri> importTrees = new ConcurrentHashMap<>();

    static void exportPhoto(File source, String frame, OutputStream out) throws IOException {
        if (!frame.matches("[0-3](,[0-9]{1,7}){4}")) throw new IOException("Invalid crop");
        int[] v = Arrays.stream(frame.split(",")).mapToInt(Integer::parseInt).toArray();
        if (v[1] >= v[3] || v[2] >= v[4] || v[3] > 1000000 || v[4] > 1000000)
            throw new IOException("Invalid crop");
        Bitmap original = ImageDecoder.decodeBitmap(ImageDecoder.createSource(source), (decoder, info, src) -> {
            long pixels = (long) info.getSize().getWidth() * info.getSize().getHeight();
            if (pixels > 50000000 || pixels * 8 > Runtime.getRuntime().maxMemory() * 3 / 4)
                throw new IllegalArgumentException("Photo too large to export");
            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
        });
        try {
            int w = original.getWidth(), h = original.getHeight();
            int width = v[0] % 2 == 0 ? w : h, height = v[0] % 2 == 0 ? h : w;
            int x = (int) Math.round(v[1] / 1e6 * width), y = (int) Math.round(v[2] / 1e6 * height);
            int right = (int) Math.round(v[3] / 1e6 * width), bottom = (int) Math.round(v[4] / 1e6 * height);
            if (right <= x || bottom <= y) throw new IOException("Choose a larger crop");
            Bitmap result = Bitmap.createBitmap(right - x, bottom - y, Bitmap.Config.ARGB_8888);
            try {
                Canvas canvas = new Canvas(result);
                canvas.translate((v[0] == 1 || v[0] == 2 ? width : 0) - x, (v[0] >= 2 ? height : 0) - y);
                canvas.rotate(v[0] * 90);
                canvas.drawBitmap(original, null, new Rect(0, 0, w, h), null);
                if (!result.compress(Bitmap.CompressFormat.PNG, 100, out)) throw new IOException();
            } finally {
                result.recycle();
            }
        } finally {
            original.recycle();
        }
    }

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        LibraryJob.attach(this);
        server = new Server(this);
        if (
            (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
        ) WebView.setWebContentsDebuggingEnabled(true);
        view = new WebView(this);
        view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher()
            .registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                this::onBackPressed
            );
        configure(this, view);
        view.setWebChromeClient(cinema());
        view.addJavascriptInterface(new Bridge(), "Device");
        setContentView(view);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            view.setOnApplyWindowInsetsListener((v, i) -> {
                android.graphics.Insets pad = i.getInsets(
                    WindowInsets.Type.systemBars() |
                    WindowInsets.Type.displayCutout() |
                    WindowInsets.Type.ime()
                );
                ((View) v.getParent()).setPadding(pad.left, pad.top, pad.right, pad.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        android.content.SharedPreferences launch = getSharedPreferences("launch",0);
        int attempts = launch.getInt("attempts",0);
        int build;
        try { build = getPackageManager().getPackageInfo(getPackageName(),0).versionCode; }
        catch (Exception ignored) { build = 0; }
        if (build < launch.getInt("highest",0) || (attempts > 0 && build != launch.getInt("lastGood",build)))
            attempts = 2;
        launch.edit().putInt("current", build).putInt("highest",Math.max(build,launch.getInt("highest",0))).apply();
        launch.edit().putInt("attempts",attempts+1).commit();
        if (attempts >= 2 || launch.getBoolean("safe",false)) {
            new android.app.AlertDialog.Builder(this).setTitle("Startup recovery")
                .setMessage("Open offline to inspect recovery copies and export private notes. You can try a normal launch when ready.")
                .setPositiveButton("Open offline", (d,i) -> startLibrary(true))
                .setNegativeButton("Try normally", (d,i) -> startLibrary(false))
                .setOnCancelListener(d -> finish()).show();
        } else startLibrary(false);
    }

    private void startLibrary(boolean safeMode) {
        getSharedPreferences("launch",0).edit().putBoolean("safe",safeMode).commit();
        view.loadUrl(ORIGIN + "index.html" + (safeMode ? "#safe" : ""));
    }

    static void configure(Context context, WebView view) {
        view.addJavascriptInterface(LibraryDatabase.attach(context), "StoragePort");
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        view.setWebViewClient(
            new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) {
                    return true;
                }

                @Override
                public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest r) {
                    String url = r.getUrl().toString();
                    if (url.startsWith(ORIGIN)) {
                        String name = r.getUrl().getPath().substring(1);
                        if (name.matches("(covers/)?[a-zA-Z0-9_-]+([.]min)?[.](js|css|html|png|webp)")) {
                            String mime = name.endsWith(".js")
                                ? "application/javascript"
                                : name.endsWith(".css")
                                    ? "text/css"
                                    : name.endsWith(".webp") ? "image/webp" : name.endsWith(".png") ? "image/png" : "text/html";
                            try {
                                return new WebResourceResponse(mime, "UTF-8", context.getAssets().open(name));
                            } catch (IOException ignored) {}
                        }
                    }
                    return new WebResourceResponse("text/plain", "UTF-8", null);
                }
            }
        );
    }

    @Override
    public void onBackPressed() {
        if (full!=null) {exitFull();return;}
        if (ready) js("mobile.back()");
        else super.onBackPressed();
    }

    @Override
    protected void onPause() {
        if (ready) js("mobile.pause()");
        super.onPause();
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (microphone!=null) {discardMemo();js("window.LotsMedia?.cancel()");}
        if (ready && pending == 0) {
            background = true;
            js("mobile.leave()");
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (background) {
            background = false;
            js("mobile.resume()");
        }
    }

    @Override
    protected void onDestroy() {
        discardMemo();AudioService.release(this);
        LibraryJob.detach(this);
        io.shutdown();
        view.destroy();
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (ready) receive();
    }

    void js(String code) {
        runOnUiThread(() -> {
            if (!isDestroyed()) view.evaluateJavascript(code, null);
        });
    }

    void receive() {
        Intent intent = getIntent();
        setIntent(new Intent());
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) {
            js("mobile.link(" + JSONObject.quote(intent.getDataString()) + ")");
        } else if (
            Intent.ACTION_SEND.equals(intent.getAction()) ||
            Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())
        ) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            io.execute(() -> {
                try {
                    js(
                        "mobile.shared(" +
                        JSONObject.quote(text == null ? "" : text) +
                        "," +
                        files(intent, true) +
                        ")"
                    );
                } catch (Exception e) {
                    js("mobile.alert('Could not import the shared files.')");
                }
            });
        }
    }

    void reply(int id, Object value, String error) {
        try {
            js(
                "mobile.reply(" +
                id +
                "," +
                new JSONArray().put(value).toString() +
                ".at(0)" +
                "," +
                JSONObject.quote(error) +
                ")"
            );
        } catch (Exception ignored) {
            js("mobile.reply(" + id + ",null,'Could not read the response.')");
        }
    }

    void fail(int id, Exception e) {
        reply(
            id,
            null,
            e instanceof Server.Problem
                ? e.getMessage()
                : "Could not complete this action. Check storage, access and connectivity."
        );
    }

    // WebView resolves the named Android families and aliases. Anonymous
    // fallback files are not selectable CSS families.
    static JSONArray fontFamilies() {
        java.util.Set<String> names = new java.util.TreeSet<>();
        for (String path : new String[]{"/system/etc/fonts.xml", "/system/etc/font_fallback.xml",
                "/product/etc/fonts_customization.xml", "/system_ext/etc/fonts_customization.xml"}) {
            try (java.io.FileInputStream stream = new java.io.FileInputStream(path)) {
                org.xmlpull.v1.XmlPullParser xml = android.util.Xml.newPullParser();
                xml.setInput(stream, null);
                while (xml.next() != org.xmlpull.v1.XmlPullParser.END_DOCUMENT) {
                    if (xml.getEventType() != org.xmlpull.v1.XmlPullParser.START_TAG ||
                        !("family".equals(xml.getName()) || "alias".equals(xml.getName()))) continue;
                    String name = xml.getAttributeValue(null,"name");
                    if (name != null && !name.isEmpty()) names.add(name);
                }
            } catch (Exception unavailable) {
                // Device-dependent files may be absent or inaccessible.
            }
        }
        // XML aliases can intentionally share the system face. Only probe
        // fallback names on devices that do not expose the catalog.
        if (names.isEmpty() && android.graphics.Typeface.DEFAULT != null) {
            for (String name : new String[]{"sans-serif-light", "sans-serif-thin", "sans-serif-medium",
                    "sans-serif-condensed", "sans-serif-black", "cursive", "casual", "serif-monospace",
                    "sans-serif-smallcaps", "fantasy"}) {
                if (!android.graphics.Typeface.DEFAULT.equals(android.graphics.Typeface.create(name,0)))
                    names.add(name);
            }
        }
        names.add("sans-serif");
        names.add("serif");
        names.add("monospace");
        return new JSONArray(names);
    }

    public final class Bridge {

        @JavascriptInterface
        public void call(int id, String action, String payload) {
            io.execute(() -> {
                try {
                    JSONObject data = new JSONObject(payload);
                    switch (action) {
                        case "fontFamilies":
                            reply(id, fontFamilies(), null);
                            return;
                        case "widgets":
                            NotesWidget.update(MainActivity.this, data.getJSONArray("notes"));
                            reply(id, true, null);
                            return;
                        case "copyResource":
                            String newID = randomId();
                            try (
                                InputStream input = new FileInputStream(file(data.getString("id")));
                                OutputStream output = new FileOutputStream(file(newID))
                            ) {
                                copy(input, output, 512L << 20);
                            }
                            reply(id, newID, null);
                            return;
                        case "tasks":
                            reply(id, NotesWidget.tasks(MainActivity.this), null);
                            return;
                        case "ackTasks":
                            NotesWidget.acknowledge(MainActivity.this, data);
                            reply(id, true, null);
                            return;
                        case "schedule":
                            LibraryJob.schedule(MainActivity.this, data.getBoolean("enabled"));
                            reply(id, true, null);
                            return;
                        case "jobDone":
                            runOnUiThread(() ->
                                LibraryJob.complete(data.optInt("token"), data.optBoolean("retry"))
                            );
                            reply(id, true, null);
                            return;
                        case "cacheStats":
                            reply(id, LibraryJob.cacheStats(MainActivity.this, data), null);
                            return;
                        case "cleanup":
                            reply(id, LibraryJob.cleanup(MainActivity.this, data), null);
                            return;
                        case "server":
                            if (getSharedPreferences("launch",0).getBoolean("safe",false))
                                throw new Server.Problem("Offline recovery mode. Restart normally to sync.");
                            reply(id, server.run(data), null);
                            return;
                        case "verified":
                            reply(id, LibraryJob.verified(MainActivity.this, data.getString("id")), null);
                            return;
                        case "exists":
                            if (data.optBoolean("touch")) LibraryJob.touch(
                                MainActivity.this,
                                data.getString("id")
                            );
                            reply(id, file(data.getString("id")).isFile(), null);
                            return;
                        case "preview":
                            reply(id, preview(data), null);
                            return;
                        case "pack":
                            reply(id, new Portable(MainActivity.this).pack(data), null);
                            return;
                        case "unpack":
                            reply(id, new Portable(MainActivity.this).unpack(data), null);
                            return;
                        case "length":
                            reply(id, temporary(data.getString("handle")).length(), null);
                            return;
                        case "temporary":
                            String handle = randomId();
                            if (!temporary(handle).createNewFile()) throw new IOException();
                            reply(id, handle, null);
                            return;
                        case "append":
                            File part = temporary(data.getString("handle"));
                            if (!part.isFile() || part.length() > 768L << 20) throw new IOException();
                            try (OutputStream dest = new FileOutputStream(part, true)) {
                                dest.write(Base64.decode(data.getString("chunk"), 0));
                            }
                            reply(id, true, null);
                            return;
                        case "discard":
                            temporary(data.getString("handle")).delete();
                            reply(id, true, null);
                            return;
                        case "commit":
                            LibraryJob.publish(MainActivity.this, data.getString("id"),
                                temporary(data.getString("handle")), data.getLong("size"), data.optBoolean("repair"));
                            reply(id, true, null);
                            return;
                        case "range":
                            try (
                                RandomAccessFile f = new RandomAccessFile(
                                    data.has("handle")
                                        ? temporary(data.getString("handle"))
                                        : file(data.getString("id")),
                                    "r"
                                )
                            ) {
                                int n = data.getInt("length");
                                long off = data.getLong("offset");
                                if (
                                    n < 0 ||
                                    n > 4194304 ||
                                    off < 0 ||
                                    off > f.length() - n ||
                                    f.length() != data.getLong("size")
                                ) throw new IOException();
                                byte[] bytes = new byte[n];
                                f.seek(off);
                                f.readFully(bytes);
                                reply(id, Base64.encodeToString(bytes, Base64.NO_WRAP), null);
                            }
                            return;
                        case "scanPdf":
                            reply(
                                id,
                                DocumentScan.build(MainActivity.this, data.getJSONArray("pages")),
                                null
                            );
                            return;
                        case "discardScan":
                            JSONArray discarded = data.getJSONArray("ids");
                            for (int n = 0; n < discarded.length(); n++) DocumentScan.source(
                                MainActivity.this,
                                discarded.getString(n)
                            ).delete();
                            reply(id, true, null);
                            return;
                        case "release":
                            JSONArray unused = data.getJSONArray("ids");
                            for (int n = 0; n < unused.length(); n++) file(unused.getString(n)).delete();
                            reply(id, true, null);
                            return;
                        case "drawing":
                            byte[] png = Base64.decode(data.getString("png"), Base64.DEFAULT);
                            String key = randomId();
                            try (
                                OutputStream out = new FileOutputStream(
                                    data.optBoolean("scan")
                                        ? DocumentScan.source(MainActivity.this, key)
                                        : file(key)
                                )
                            ) {
                                out.write(png);
                            }
                            reply(
                                id,
                                new JSONObject()
                                    .put("title", "Drawing.png")
                                    .put("id", key)
                                    .put("mime", "image/png")
                                    .put("size", png.length),
                                null
                            );
                            return;
                        default:
                            runOnUiThread(() -> ui(id, action, data));
                    }
                } catch (Exception e) {
                    fail(id, e);
                }
            });
        }
    }

    private android.media.MediaRecorder microphone;
    private File memo;
    private int permissionRequest;
    private View full;
    private WebChromeClient.CustomViewCallback fullCallback;

    private WebChromeClient cinema() {
        return new WebChromeClient() {
            @Override public void onShowCustomView(View v,CustomViewCallback callback) {
                if (full!=null) {callback.onCustomViewHidden();return;}
                full=v;fullCallback=callback;
                addContentView(v,new ViewGroup.LayoutParams(-1,-1));
            }
            @Override public void onHideCustomView() {exitFull();}
        };
    }
    private void exitFull() {
        if (full==null) return;
        ((ViewGroup)full.getParent()).removeView(full);
        full=null;fullCallback.onCustomViewHidden();fullCallback=null;
    }
    private void embed(String url) throws IOException {
        if (!url.matches("https://(www[.]youtube-nocookie[.]com/embed/[a-zA-Z0-9_-]{11}|player[.]vimeo[.]com/video/[0-9]{5,15}|geo[.]dailymotion[.]com/player/[a-zA-Z0-9_-]{1,64}[.]html[?]video=[a-zA-Z0-9]{1,32})"))
            throw new IOException();
        // Separate WebView, without editor bridges or local file access.
        WebView player=new WebView(this);
        player.getSettings().setJavaScriptEnabled(true);
        player.getSettings().setAllowContentAccess(false);
        player.getSettings().setAllowFileAccess(false);
        player.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r) {
                return r.isForMainFrame() || !"https".equals(r.getUrl().getScheme());
            }
        });
        Dialog dialog=new Dialog(this,android.R.style.Theme_Material_NoActionBar);
        dialog.setContentView(player);
        dialog.setOnDismissListener(d->{player.stopLoading();player.destroy();});
        player.loadDataWithBaseURL("https://net.lotsofnotes.android/",
            "<body style='margin:0;background:black'><iframe width='100%' height='100%' frameborder='0' allowfullscreen src='"+url+"'></iframe></body>",
            "text/html","UTF-8",null);
        dialog.show();
    }
    private void discardMemo() {
        if (microphone!=null) {microphone.release();microphone=null;}
        if (memo!=null) {memo.delete();memo=null;}
    }
    private void beginMemo(int id) {
        try {
            if (microphone!=null || isFinishing() || background) throw new IOException();
            memo=File.createTempFile("voice-",".m4a",getCacheDir());
            microphone=new android.media.MediaRecorder();
            microphone.setAudioSource(android.media.MediaRecorder.AudioSource.MIC);
            microphone.setOutputFormat(android.media.MediaRecorder.OutputFormat.MPEG_4);
            microphone.setAudioEncoder(android.media.MediaRecorder.AudioEncoder.AAC);
            microphone.setAudioSamplingRate(44100);
            microphone.setAudioEncodingBitRate(96000);
            microphone.setMaxDuration(1805000);
            microphone.setOutputFile(memo);
            microphone.prepare();microphone.start();
            reply(id,true,null);
        } catch (Exception e) {discardMemo();fail(id,e);}
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results) {
        if (code!=42) {super.onRequestPermissionsResult(code,permissions,results);return;}
        int id=permissionRequest;permissionRequest=0;
        if (id==0) return;
        if (results.length>0 && results[0]==0) beginMemo(id);
        else reply(id,null,"Allow microphone access to record a voice memo.");
    }
    private void voice(int id,String action) throws Exception {
        if ("start".equals(action)) {
            if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)!=0) {
                permissionRequest=id;
                requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO},42);
            } else beginMemo(id);
            return;
        }
        if ("pause".equals(action) || "resume".equals(action)) {
            if (microphone==null) throw new IOException();
            if ("pause".equals(action)) microphone.pause();
            else microphone.resume();
            reply(id,true,null);
            return;
        }
        try {
            if ("cancel".equals(action)) {reply(id,true,null);return;}
            if (!"finish".equals(action) || microphone==null) throw new IOException();
            microphone.stop();
            String key=randomId();
            File target=file(key);
            if (!memo.renameTo(target)) throw new IOException();
            reply(id,new JSONObject().put("id",key).put("title","Voice memo "+System.currentTimeMillis()+".m4a")
                .put("size",target.length()).put("mime","audio/mp4"),null);
        } finally {discardMemo();}
    }

    void ui(int id, String action, JSONObject data) {
        try {
            switch (action) {
                case "ready":
                    android.content.SharedPreferences launch = getSharedPreferences("launch",0);
                    launch.edit().putInt("attempts",0).putInt("lastGood",launch.getInt("current",0)).apply();
                    ready = true;
                    receive();
                    break;
                case "voice": voice(id,data.getString("action"));return;
                case "audio": reply(id,AudioService.command(this,data),null);return;
                case "stopAudio": AudioService.release(this);break;
                case "video": embed(data.getString("url"));break;
                case "pip":
                    if (full==null || !enterPictureInPictureMode(new PictureInPictureParams.Builder().build()))
                        throw new IOException();
                    break;
                case "appSettings":
                    startActivity(
                        new Intent(
                            android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:" + getPackageName())
                        )
                    );
                    break;
                case "home":
                    moveTaskToBack(true);
                    break;
                case "find":
                    view.showFindDialog(null, true);
                    break;
                case "privacy":
                    if (data.optBoolean("secure")) getWindow()
                        .addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                    int flags =
                        View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    getWindow().getDecorView().setSystemUiVisibility(data.optBoolean("dark") ? 0 : flags);
                    // The app draws its own bar background. The system scrim keeps the old theme.
                    getWindow().setNavigationBarContrastEnforced(false);
                    getWindow()
                        .getDecorView()
                        .setBackgroundColor(data.optBoolean("dark") ? Color.BLACK : Color.WHITE);
                    break;
                case "copy":
                    ClipData clip = ClipData.newPlainText("LotsOfNotes", data.getString("text"));
                    PersistableBundle flagsCopy = new PersistableBundle();
                    flagsCopy.putBoolean("android.content.extra.IS_SENSITIVE", true);
                    clip.getDescription().setExtras(flagsCopy);
                    getSystemService(ClipboardManager.class).setPrimaryClip(clip);
                    break;
                case "external":
                    Uri url = Uri.parse(data.getString("url"));
                    if (
                        !Arrays.asList("https", "http", "mailto").contains(url.getScheme())
                    ) throw new IOException();
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                    break;
                case "share":
                    startActivity(
                        Intent.createChooser(
                            new Intent(Intent.ACTION_SEND)
                                .setType("text/plain")
                                .putExtra(Intent.EXTRA_TEXT, data.getString("text")),
                            "Share note"
                        )
                    );
                    break;
                case "print":
                    getSystemService(android.print.PrintManager.class).print(
                        "LotsOfNotes",
                        view.createPrintDocumentAdapter("Note"),
                        null
                    );
                    break;
                case "folder":
                case "pick":
                case "save":
                case "unlock":
                case "camera":
                    if (pending != 0) throw new IOException();
                    int code;
                    Intent intent;
                    if (action.equals("camera")) {
                        code = CAMERA;
                        CaptureProvider.camera(this).delete();
                        Uri output = Uri.parse("content://net.lotsofnotes.android.capture/capture.jpg");
                        intent = new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE).putExtra(
                            android.provider.MediaStore.EXTRA_OUTPUT,
                            output
                        );
                        intent.setClipData(ClipData.newRawUri("capture", output));
                        intent.addFlags(
                            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                        );
                    } else if (action.equals("unlock")) {
                        code = UNLOCK;
                        intent = getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent(
                            "LotsOfNotes",
                            "Unlock with your device credentials"
                        );
                        if (intent == null) throw new Server.Problem("Set up a device screen lock first.");
                    } else if (action.equals("folder")) {
                        code = FOLDER;
                        intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
                            Intent.FLAG_GRANT_READ_URI_PERMISSION
                        );
                    } else if (action.equals("pick")) {
                        code = PICK;
                        intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(data.optString("mime", "*/*"))
                            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                        if (data.optBoolean("photos"))
                            intent.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"image/*","video/*"});
                    } else {
                        code = SAVE;
                        intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(data.optString("mime", "application/octet-stream"))
                            .putExtra(Intent.EXTRA_TITLE, data.getString("title"));
                    }
                    startActivityForResult(intent, code);
                    pending = id;
                    request = data;
                    return;
                default:
                    throw new IOException();
            }
            reply(id, true, null);
        } catch (Exception e) {
            fail(id, e);
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent intent) {
        super.onActivityResult(code, result, intent);
        int id = pending;
        JSONObject data = request;
        pending = 0;
        request = null;
        if (code == CAMERA) {
            revokeUriPermission(
                Uri.parse("content://net.lotsofnotes.android.capture/capture.jpg"),
                Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION
            );
            if (result != RESULT_OK) CaptureProvider.camera(this).delete();
        }
        if (result != RESULT_OK) {
            reply(id, null, null);
            return;
        }
        if (code == UNLOCK) {
            reply(id, true, null);
            return;
        }
        io.execute(() -> {
            try {
                if (code == CAMERA) reply(id, capture(data.optBoolean("scan")), null);
                if (code == FOLDER) {
                    Uri tree = intent.getData();
                    if (
                        tree == null ||
                        !"content".equals(tree.getScheme()) ||
                        !android.provider.DocumentsContract.isTreeUri(tree)
                    ) throw new IOException();
                    importTrees.clear();
                    String handle = randomId();
                    importTrees.put(handle, tree);
                    reply(id, handle, null);
                }
                if (code == PICK) reply(id, files(intent, false, data.optBoolean("scan")), null);
                if (code == SAVE) {
                    try (OutputStream out = getContentResolver().openOutputStream(intent.getData(), "wt")) {
                        if (data.has("text")) out.write(
                            data.getString("text").getBytes(StandardCharsets.UTF_8)
                        );
                        else if (data.has("framing")) {
                            exportPhoto(file(data.getString("id")), data.getString("framing"), out);
                        } else try (
                            InputStream in = new FileInputStream(
                                data.has("handle")
                                    ? temporary(data.getString("handle"))
                                    : file(data.getString("id"))
                            )
                        ) {
                            copy(in, out, Long.MAX_VALUE);
                        }
                    }
                    reply(id, true, null);
                }
            } catch (Exception e) {
                fail(id, e);
            }
        });
    }

    static String randomId() {
        return UUID.randomUUID().toString().replace("-", "");
    }

    File temporary(String key) throws IOException {
        if (!key.matches("[0-9a-f]{32}")) throw new IOException();
        return LibraryJob.temp(this, key);
    }

    File file(String key) throws IOException {
        return LibraryJob.file(this, key);
    }

    static void copy(InputStream in, OutputStream out, long left) throws IOException {
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) != -1) {
            if ((left -= n) < 0) throw new IOException();
            out.write(buf, 0, n);
        }
    }

    JSONArray files(Intent intent, boolean shared) throws Exception {
        return files(intent, shared, false);
    }

    JSONArray files(Intent intent, boolean shared, boolean scan) throws Exception {
        List<Uri> uris = new ArrayList<>();
        JSONArray items = new JSONArray();
        ClipData clips = intent.getClipData();
        if (clips != null) {
            for (int i = 0; i < clips.getItemCount(); i++) uris.add(clips.getItemAt(i).getUri());
        } else if (shared) {
            if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                List<Uri> input = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (input != null) uris.addAll(input);
            } else uris.add(intent.getParcelableExtra(Intent.EXTRA_STREAM));
        } else uris.add(intent.getData());
        for (Uri uri : uris) {
            if (uri == null || !"content".equals(uri.getScheme())) continue;
            ContentResolver resolver = getContentResolver();
            String title = "Attachment", mime = resolver.getType(uri), key = randomId();
            try (
                Cursor c = resolver.query(
                    uri,
                    new String[] { OpenableColumns.DISPLAY_NAME },
                    null,
                    null,
                    null
                )
            ) {
                if (c != null && c.moveToFirst() && !c.isNull(0)) title = c.getString(0);
            }
            File f = scan ? DocumentScan.source(this, key) : file(key);
            try (InputStream in = resolver.openInputStream(uri); OutputStream out = new FileOutputStream(f)) {
                copy(in, out, 512L << 20);
            } catch (Exception e) {
                f.delete();
                throw e;
            }
            JSONObject item = new JSONObject()
                .put("id", key)
                .put("title", title.replaceAll("[\\r\\n]", " "))
                .put("mime", mime == null ? "application/octet-stream" : mime)
                .put("size", f.length());
            if (!shared && title.matches("(?i).*\\.(md|markdown)") && f.length() <= 16777216) {
                String markdown = StandardCharsets.UTF_8.newDecoder()
                    .decode(java.nio.ByteBuffer.wrap(java.nio.file.Files.readAllBytes(f.toPath())))
                    .toString();
                if (markdown.indexOf(0) >= 0) throw new Server.Problem("Choose a UTF-8 Markdown file.");
                item.put("markdown", markdown.replaceFirst("^\uFEFF", ""));
            }
            items.put(item);
        }
        return items;
    }

    JSONObject capture(boolean scan) throws Exception {
        String key = randomId();
        File src = CaptureProvider.camera(this), dest = scan ? DocumentScan.source(this, key) : file(key);
        if (src.length() == 0) throw new IOException();
        try {
            if (!src.renameTo(dest)) throw new IOException();
        } finally {
            src.delete();
        }
        return new JSONObject()
            .put("id", key)
            .put("title", "Photo.jpg")
            .put("mime", "image/jpeg")
            .put("size", dest.length());
    }

    JSONObject preview(JSONObject data) throws Exception {
        File f = data.optBoolean("scan")
            ? DocumentScan.source(this, data.getString("id"))
            : file(data.getString("id"));
        String kind = data.getString("kind");
        int side = Math.max(128, Math.min(2048, data.optInt("side", 900))), page = data.optInt("page");
        JSONObject result = new JSONObject().put("pageCount", 1).put("page", page);
        if (kind.equals("xps")) return result.put("xpsSize", f.length());
        if (kind.equals("text")) {
            byte[] b = new byte[(int) Math.min(f.length(), 65536)];
            try (RandomAccessFile in = new RandomAccessFile(f, "r")) {
                in.readFully(b);
            }
            return result.put("text", new String(b, StandardCharsets.UTF_8));
        }
        Bitmap bitmap;
        if (kind.equals("pdf")) {
            try (
                PdfRenderer doc = new PdfRenderer(
                    ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)
                );
                PdfRenderer.Page p = doc.openPage(page - 1)
            ) {
                float scale = (float) side / Math.max(p.getWidth(), p.getHeight());
                bitmap = Bitmap.createBitmap(
                    Math.max(1, Math.round(p.getWidth() * scale)),
                    Math.max(1, Math.round(p.getHeight() * scale)),
                    Bitmap.Config.ARGB_8888
                );
                bitmap.eraseColor(Color.WHITE);
                p.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                result.put("pageCount", doc.getPageCount());
            }
        } else {
            bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(f), (decoder, info, source) -> {
                int w = info.getSize().getWidth(), h = info.getSize().getHeight();
                double factor = Math.min(1, (double) side / Math.max(w, h));
                decoder.setTargetSize(Math.max(1, (int) (w * factor)), Math.max(1, (int) (h * factor)));
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            });
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, bytes);
        bitmap.recycle();
        return result.put(
            "dataUrl",
            "data:image/png;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
        );
    }
}
