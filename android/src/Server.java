package net.lotsofnotes.android;

import android.content.*;
import android.security.keystore.*;
import android.util.Base64;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

// The WebView never receives a session token or a stored password. Requests
// are constrained to the confirmed account and Joplin's sync endpoints.
final class Server {

    static class Problem extends IOException {

        Problem(String s) {
            super(s);
        }
    }

    private final Context app;
    private final SharedPreferences preferences;
    private static final String ALIAS = "lots-server";

    Server(Context a) {
        app = a;
        preferences = a.getSharedPreferences(ALIAS, 0);
    }

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) return (SecretKey) ks.getKey(ALIAS, null);
        KeyGenerator g = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        g.init(
            new KeyGenParameterSpec.Builder(
                ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes("GCM")
                .setEncryptionPaddings("NoPadding")
                .build()
        );
        return g.generateKey();
    }

    private synchronized JSONObject credentials() throws Exception {
        String saved = preferences.getString("session", null);
        if (saved == null) throw new Problem("Connect to Joplin Server first.");
        byte[] data = Base64.decode(saved, 0);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, data, 0, 12));
        return new JSONObject(new String(c.doFinal(data, 12, data.length - 12), StandardCharsets.UTF_8));
    }

    private void store(JSONObject session) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(c.getIV());
        out.write(c.doFinal(session.toString().getBytes(StandardCharsets.UTF_8)));
        if (
            !preferences.edit().putString("session", Base64.encodeToString(out.toByteArray(), 2)).commit()
        ) throw new IOException();
    }

    private JSONObject login(JSONObject data) throws Exception {
        URI base = new URI(data.getString("base").trim().replaceAll("/+$", ""));
        if (
            !"https".equals(base.getScheme()) ||
            base.getHost() == null ||
            base.getUserInfo() != null ||
            base.getQuery() != null ||
            base.getFragment() != null
        ) throw new Problem("Enter the final HTTPS server address.");
        JSONObject session = new JSONObject()
            .put("base", base.toASCIIString())
            .put("email", data.getString("email").trim());
        JSONObject payload = new JSONObject()
            .put("email", session.getString("email"))
            .put("password", data.getString("password"))
            .put("platform", 4)
            .put("type", 2)
            .put("version", "3.7.24");
        JSONObject response = http(
            session,
            "sessions",
            "POST",
            new JSONObject().put("body", payload.toString())
        );
        if (response.getInt("status") / 100 != 2) throw new Problem(
            "Sign-in failed (HTTP " + response.getInt("status") + ")."
        );
        JSONObject auth = new JSONObject(response.getString("body"));
        String uid = auth.getString("user_id");
        if (!uid.matches("[A-Za-z0-9_-]+")) throw new IOException();
        String account = base.toASCIIString() + "#" + uid;
        if (!preferences.getString("account", account).equals(account)) throw new Problem(
            "This library belongs to another account. Sign in with the original account."
        );
        session.put("user", uid).put("token", auth.getString("id"));
        if (data.optBoolean("remember")) session
            .put("password", data.getString("password"))
            .put("remember", true);
        if (!preferences.edit().putString("account", account).commit()) throw new IOException();
        store(session);
        return session;
    }

    Object run(JSONObject data) throws Exception {
        // Only sync item GETs may overlap. Serialize writes, binary transfers
        // and account changes, including renewal after simultaneous failures.
        if ("read".equals(data.optString("action"))) return request(data);
        synchronized (this) {
            return request(data);
        }
    }

    private Object request(JSONObject data) throws Exception {
        String action = data.getString("action");
        if (action.equals("login")) {
            login(data);
            return true;
        }
        if (action.equals("forget")) {
            JSONObject saved = credentials();
            saved.remove("password");
            saved.remove("remember");
            store(saved);
            return true;
        }
        if (action.equals("logout")) return preferences.edit().remove("session").commit();
        if (
            data.optBoolean("wifiOnly") &&
            (action.equals("available") || action.equals("binary") || action.equals("attach"))
        ) {
            android.net.ConnectivityManager network = app.getSystemService(
                android.net.ConnectivityManager.class
            );
            android.net.NetworkCapabilities capabilities = network.getNetworkCapabilities(
                network.getActiveNetwork()
            );
            if (
                capabilities == null ||
                !capabilities.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)
            ) throw new Problem("Waiting for Wi-Fi to transfer this attachment.");
        }
        JSONObject session = credentials();
        String bound = session.getString("base") + "#" + session.getString("user");
        if (!bound.equals(preferences.getString("account", "")))
            throw new Problem("Account mismatch. Reconnect the original server.");
        if (action.equals("identity")) return Base64.encodeToString(
            java.security.MessageDigest.getInstance("SHA-256").digest(bound.getBytes(StandardCharsets.UTF_8)), 2);
        if (action.equals("sharing")) return sharing(session, data);
        String id = data.optString("id"), path;
        if (!id.isEmpty() && !id.matches("[0-9a-fA-F]{32}")) throw new IOException();
        String root = "items/root:/";
        switch (action) {
            case "info":
            case "initialize":
                path = root + "info.json:/content";
                break;
            case "children":
                path = root + ":/children";
                break;
            case "delta":
                path =
                    root +
                    ":/delta" +
                    (data.optString("cursor").isEmpty()
                            ? ""
                            : "?cursor=" + URLEncoder.encode(data.getString("cursor"), "UTF-8"));
                break;
            case "delete":
            case "read":
            case "write":
            case "available":
            case "binary":
            case "attach":
                if (id.isEmpty()) throw new IOException();
                path =
                    root +
                    ((action.equals("available") || action.equals("binary") || action.equals("attach"))
                            ? ".resource/" + id
                            : id + ".md") +
                    ":/content";
                break;
            default:
                throw new IOException();
        }
        if (action.equals("delete")) path = root + id + ".md:";
        String share = data.optString("share");
        if (action.equals("attach") && !share.isEmpty()) {
            if (!share.matches("[A-Za-z0-9_-]+")) throw new IOException();
            path += "?share_id=" + share;
        }
        String method = action.equals("available")
            ? "HEAD"
            : action.equals("delete")
                ? "DELETE"
                : action.matches("write|attach|initialize") ? "PUT" : "GET";
        JSONObject result = http(session, path, method, data);
        int status = result.getInt("status");
        if ((status == 401 || status == 403) && session.has("password")) {
            JSONObject retry = null;
            synchronized (this) {
                JSONObject current = credentials();
                if (
                    !current.getString("user").equals(session.getString("user")) ||
                    !current.getString("base").equals(session.getString("base"))
                ) return result;
                if (!current.getString("token").equals(session.getString("token"))) retry = current;
                else if (current.has("password")) {
                    int check = http(
                        current,
                        "users/" + current.getString("user"),
                        "GET",
                        new JSONObject()
                    ).getInt("status");
                    if (check == 401 || check == 403) retry = login(current);
                }
            }
            if (retry != null) result = http(retry, path, method, data);
        }
        return result;
    }

    private JSONObject sharing(JSONObject session, JSONObject data) throws Exception {
        String id = data.optString("key"), verb = "GET", path;
        if (!id.isEmpty() && !id.matches("[a-zA-Z0-9_-]{1,128}")) throw new IOException();
        JSONObject body = new JSONObject();
        switch (data.getString("op")) {
            case "owned":
                path = "shares";
                break;
            case "invites":
                path = "share_users";
                break;
            case "members":
                path = "shares/" + id + "/users";
                break;
            case "account":
                path = "users/" + session.getString("user");
                break;
            case "published":
                path = "shares?item=" + id;
                break;
            case "startShare":
                path = "shares";
                verb = "POST";
                body.put("folder_id", id).put("master_key_id", "");
                break;
            case "publish":
                path = "shares";
                verb = "POST";
                body.put("note_id", id).put("recursive", 0);
                break;
            case "stopShare":
            case "unpublish":
                path = "shares/" + id;
                verb = "DELETE";
                break;
            case "invite":
                path = "shares/" + id + "/users";
                verb = "POST";
                body.put("email", data.getString("email")).put("master_key", "null");
                if (data.has("write")) body
                    .put("can_read", 1)
                    .put("can_write", data.getBoolean("write") ? 1 : 0);
                break;
            case "remove":
                path = "share_users/" + id;
                verb = "DELETE";
                break;
            case "respond":
                path = "share_users/" + id;
                verb = "PATCH";
                body.put("status", data.getBoolean("accept") ? 1 : 2);
                break;
            case "role":
                path = "share_users/" + id;
                verb = "PATCH";
                body.put("can_read", 1).put("can_write", data.getBoolean("write") ? 1 : 0);
                break;
            default:
                throw new IOException();
        }
        if (!data.optString("cursor").isEmpty()) path +=
            (path.contains("?") ? "&" : "?") +
            "cursor=" +
            URLEncoder.encode(data.getString("cursor"), "UTF-8");
        JSONObject result = http(session, path, verb, new JSONObject().put("body", body.toString()));
        return result.put("user", session.getString("user"));
    }

    private static final java.util.Timer deadlines = new java.util.Timer("Sync deadlines",true);

    private static InputStream metered(InputStream source, java.util.concurrent.atomic.AtomicLong progress) {
        return new FilterInputStream(source) {
            private int moved(int count) {
                progress.set(android.os.SystemClock.elapsedRealtime());
                return count;
            }

            @Override
            public int read() throws IOException {
                return moved(super.read());
            }

            @Override
            public int read(byte[] bytes, int offset, int length) throws IOException {
                return moved(super.read(bytes, offset, length));
            }
        };
    }

    private static final java.util.concurrent.atomic.AtomicBoolean swept =
        new java.util.concurrent.atomic.AtomicBoolean();

    // Android can end the app during a download. Remove what it left behind.
    private void sweepParts() {
        if (swept.getAndSet(true)) return;
        File[] old = app.getFilesDir().listFiles((folder, name) -> name.matches("resource-?\\d+part"));
        if (old != null) for (File file : old)
            if (System.currentTimeMillis() - file.lastModified() > 86400000L) file.delete();
    }

    private JSONObject http(JSONObject session, String path, String method, JSONObject data)
        throws Exception {
        HttpsURLConnection c = (HttpsURLConnection) new URL(
            session.getString("base") + "/api/" + path
        ).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setConnectTimeout(15000);
        c.setReadTimeout(45000);
        c.setRequestMethod(method);
        c.setRequestProperty("X-API-MIN-VERSION", "2.6.0");
        if (session.has("token")) c.setRequestProperty("X-API-AUTH", session.getString("token"));
        // A large file on a slow connection may take long. Stop it only when no
        // bytes have moved for two minutes. Other requests are small.
        boolean transfer = data.optString("action").matches("binary|attach");
        java.util.concurrent.atomic.AtomicLong progress =
            new java.util.concurrent.atomic.AtomicLong(android.os.SystemClock.elapsedRealtime());
        java.util.TimerTask deadline = new java.util.TimerTask() {
            public void run() {
                if (android.os.SystemClock.elapsedRealtime() - progress.get() >= 120000L) c.disconnect();
            }
        };
        if (transfer) deadlines.schedule(deadline, 120000L, 15000L);
        else deadlines.schedule(deadline, 120000L);
        try {
            if (method.equals("DELETE")) {
                if (!data.optString("etag").isEmpty()) c.setRequestProperty(
                    "If-Match",
                    data.getString("etag")
                );
                else if (!data.optString("modified").isEmpty()) c.setRequestProperty(
                    "If-Unmodified-Since",
                    data.getString("modified")
                );
            } else if (!method.equals("GET") && !method.equals("HEAD")) {
                c.setDoOutput(true);
                c.setRequestProperty(
                    "Content-Type",
                    (method.equals("POST") || method.equals("PATCH"))
                        ? "application/json"
                        : "application/octet-stream"
                );
                if (method.equals("PUT")) {
                    if (data.optBoolean("create")) c.setRequestProperty("If-None-Match", "*");
                    else if (data.optString("etag").matches("\"[^\\r\\n\"]+\"")) c.setRequestProperty(
                        "If-Match",
                        data.getString("etag")
                    );
                    else if (!data.optString("modified").isEmpty()) c.setRequestProperty(
                        "If-Unmodified-Since",
                        data.getString("modified")
                    );
                }
                if (data.optString("action").equals("attach")) {
                    File f = data.has("handle")
                        ? LibraryJob.temp(app, data.getString("handle"))
                        : LibraryJob.file(app, data.getString("id"));
                    c.setFixedLengthStreamingMode(f.length());
                    try (InputStream in = metered(new FileInputStream(f), progress); OutputStream out = c.getOutputStream()) {
                        MainActivity.copy(in, out, 768L << 20);
                    }
                } else {
                    byte[] bytes = data.getString("body").getBytes(StandardCharsets.UTF_8);
                    c.setFixedLengthStreamingMode(bytes.length);
                    try (OutputStream out = c.getOutputStream()) {
                        out.write(bytes);
                    }
                }
            }
            int status = c.getResponseCode();
            JSONObject result = new JSONObject()
                .put("status", status)
                .put("retryAfter", c.getHeaderField("Retry-After"))
                .put("etag", c.getHeaderField("ETag"))
                .put("modified", c.getHeaderField("Last-Modified"));
            if (method.equals("HEAD")) return result;
            if (status >= 300) {
                try (
                    InputStream in = c.getErrorStream();
                    ByteArrayOutputStream out = new ByteArrayOutputStream()
                ) {
                    MainActivity.copy(in, out, 65536);
                    JSONObject problem = new JSONObject(out.toString("UTF-8"));
                    if (status == 400 && "resyncRequired".equals(problem.optString("code")))
                        result.put("code", "resyncRequired");
                    String reason = problem.optString("error", problem.optString("message", ""));
                    String lower = reason.toLowerCase(java.util.Locale.ROOT);
                    if (lower.contains("quota") || lower.contains("storage limit")) result.put(
                        "reason",
                        "Account storage limit reached."
                    );
                    else if (lower.contains("too large") || lower.contains("maximum size")) result.put(
                        "reason",
                        "Item exceeds the server size limit."
                    );
                    else if (lower.contains("read-only") || lower.contains("read only")) result.put(
                        "reason",
                        "The server marked this item read-only."
                    );
                    else if (lower.contains("permission") || lower.contains("forbidden")) result.put(
                        "reason",
                        "Access denied. Check notebook permissions."
                    );
                    else if (lower.contains("null byte") || lower.contains("0x00")) result.put(
                        "reason",
                        "Invalid null character in item."
                    );
                    else if (lower.contains("duplicate key")) result.put(
                        "reason",
                        "An item with this identifier already exists."
                    );
                } catch (Exception ignored) {}
                return result;
            }
            if (data.optString("action").equals("binary")) {
                long expected = Math.max(c.getContentLengthLong(), data.optLong("size",0));
                if (app.getFilesDir().getUsableSpace() - (32L << 20) <= expected)
                    throw new Problem("Free storage before downloading more files.");
                sweepParts();
                File tmp = File.createTempFile("resource", "part", app.getFilesDir());
                try {
                    try (InputStream in = metered(c.getInputStream(), progress); OutputStream out = new FileOutputStream(tmp)) {
                        MainActivity.copy(in, out, 768L << 20);
                    }
                    if (data.has("handle")) {
                        result.put("size", tmp.length());
                        if (
                            !tmp.renameTo(LibraryJob.temp(app, data.getString("handle")))
                        ) throw new IOException();
                    } else LibraryJob.publish(app, data.getString("id"), tmp,
                        data.getLong("size"), data.optBoolean("repair"));
                } finally {
                    tmp.delete();
                }
            } else try (
                InputStream in = c.getInputStream();
                ByteArrayOutputStream out = new ByteArrayOutputStream()
            ) {
                MainActivity.copy(in, out, 32 << 20);
                result.put("body", out.toString("UTF-8"));
            }
            return result;
        } finally {
            deadline.cancel();
            deadlines.purge();
            c.disconnect();
        }
    }
}
