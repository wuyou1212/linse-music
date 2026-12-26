package com.linse.music;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Dialog;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/**
 * Linse 原生桥接插件：
 * 1. httpRequest：基于 OkHttp 的零跨域原生网络引擎，支持自定义 Referer/Cookie/UA 与 set-cookie 完整回传
 * 2. playAudio/pause/resume/seekTo/setPlaybackRate/setVolume/setEqualizer/getPlaybackState：直连 Media3 ExoPlayer 服务
 * 3. openWebLogin：内置全屏官方网页登录 WebView，自动安全捕获 QQ 音乐 / 网易云登录态 Cookie
 */
@CapacitorPlugin(name = "LinseNative")
public class LinseNativePlugin extends Plugin {

    private static final ExecutorService HTTP_EXECUTOR = Executors.newCachedThreadPool();
    private static volatile String apkDlStatus = "idle";
    private static volatile int apkDlPercent = 0;
    private static volatile long apkDlBytes = 0L;
    private static volatile long apkDlTotal = 0L;
    private static volatile String apkDlError = "";

    // 离线音频本地缓存下载实时进度
    private static final Object CACHE_INDEX_LOCK = new Object();
    private static volatile String cacheDlTrackId = "";
    private static volatile int cacheDlPercent = 0;
    private static volatile String cacheDlStatus = "idle";
    private static final OkHttpClient BASE_HTTP_CLIENT = new OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build();

    @PluginMethod
    public void httpRequest(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Missing target url");
            return;
        }
        String method = call.getString("method", "GET").toUpperCase();
        JSObject headersObj = call.getObject("headers", new JSObject());
        String bodyStr = call.getString("body");
        String responseType = call.getString("responseType", "text");
        int timeoutMs = call.getInt("timeout", 18000);

        HTTP_EXECUTOR.execute(() -> {
            try {
                OkHttpClient client = BASE_HTTP_CLIENT.newBuilder()
                    .connectTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                    .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                    .callTimeout(timeoutMs + 3000L, TimeUnit.MILLISECONDS)
                    .build();

                Request.Builder reqBuilder = new Request.Builder().url(url);
                String contentType = null;
                boolean hasUa = false;

                if (headersObj != null) {
                    Iterator<String> keys = headersObj.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        String val = headersObj.getString(key);
                        if (val != null) {
                            if ("content-type".equalsIgnoreCase(key)) contentType = val;
                            if ("user-agent".equalsIgnoreCase(key)) hasUa = true;
                            reqBuilder.header(key, val);
                        }
                    }
                }
                if (!hasUa) {
                    reqBuilder.header(
                        "User-Agent",
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                    );
                }

                if ("GET".equals(method) || "HEAD".equals(method)) {
                    reqBuilder.method(method, null);
                } else {
                    MediaType mediaType = MediaType.parse(
                        contentType != null ? contentType : "application/json; charset=utf-8"
                    );
                    RequestBody reqBody = RequestBody.create(bodyStr != null ? bodyStr : "", mediaType);
                    reqBuilder.method(method, reqBody);
                }

                try (Response resp = client.newCall(reqBuilder.build()).execute()) {
                    byte[] rawBytes = resp.body() != null ? resp.body().bytes() : new byte[0];
                    String bodyOut = "base64".equalsIgnoreCase(responseType)
                        ? Base64.encodeToString(rawBytes, Base64.NO_WRAP)
                        : new String(rawBytes, StandardCharsets.UTF_8);

                    JSObject respHeaders = new JSObject();
                    for (String name : resp.headers().names()) {
                        String lower = name.toLowerCase();
                        if ("set-cookie".equals(lower)) {
                            List<String> cookies = resp.headers("Set-Cookie");
                            JSArray arr = new JSArray();
                            for (String c : cookies) arr.put(c);
                            respHeaders.put("set-cookie", arr);
                        } else {
                            respHeaders.put(lower, resp.header(name));
                        }
                    }

                    JSObject result = new JSObject();
                    result.put("status", resp.code());
                    result.put("statusText", resp.message());
                    result.put("url", resp.request().url().toString());
                    result.put("headers", respHeaders);
                    result.put("body", bodyOut);
                    call.resolve(result);
                }
            } catch (Throwable err) {
                call.reject(err.getMessage() != null ? err.getMessage() : "HTTP request failed");
            }
        });
    }

    @Override
    public void load() {
        super.load();
        LinsePlaybackService.setEventListener((type, trackId) -> {
            if (getBridge() == null) return;
            WebView webView = getBridge().getWebView();
            if (webView == null) return;
            final String safeType = org.json.JSONObject.quote(type != null ? type : "");
            final String safeTrackId = org.json.JSONObject.quote(trackId != null ? trackId : "");
            webView.post(() -> {
                try {
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('linse-native-playback-event',{detail:{type:"
                            + safeType
                            + ",trackId:"
                            + safeTrackId
                            + "}}));",
                        null
                    );
                } catch (Throwable ignored) {}
            });
        });
    }

    @PluginMethod
    public void playAudio(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Missing audio url");
            return;
        }
        String trackId = call.getString("trackId", "");
        String title = call.getString("title", "Linse");
        String artist = call.getString("artist", "");
        String album = call.getString("album", "");
        String artworkUrl = call.getString("artworkUrl");
        JSObject headersObj = call.getObject("headers");

        Map<String, String> headersMap = new HashMap<>();
        if (headersObj != null) {
            Iterator<String> keys = headersObj.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                String v = headersObj.getString(k);
                if (v != null) headersMap.put(k, v);
            }
        }

        LinsePlaybackService.playStream(
            getContext(),
            trackId,
            url,
            title,
            artist,
            album,
            artworkUrl,
            headersMap
        );
        call.resolve();
    }

    /** 预存下一首曲目的可播流，保障锁屏/息屏时也能毫秒级自动连播下一首 */
    @PluginMethod
    public void preloadNextTrack(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            LinsePlaybackService.clearPreloadedNext();
            call.resolve();
            return;
        }
        String trackId = call.getString("trackId", "");
        String title = call.getString("title", "Linse");
        String artist = call.getString("artist", "");
        String album = call.getString("album", "");
        String artworkUrl = call.getString("artworkUrl");
        JSObject headersObj = call.getObject("headers");

        Map<String, String> headersMap = new HashMap<>();
        if (headersObj != null) {
            Iterator<String> keys = headersObj.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                String v = headersObj.getString(k);
                if (v != null) headersMap.put(k, v);
            }
        }

        LinsePlaybackService.preloadNext(trackId, url, title, artist, album, artworkUrl, headersMap);
        call.resolve();
    }

    @PluginMethod
    public void clearPreloadedNextTrack(PluginCall call) {
        LinsePlaybackService.clearPreloadedNext();
        call.resolve();
    }

    /** 批量同步待播原生队列（连续多首已解析流或离线缓存曲目，后台/息屏无限连播绝不依赖 WebView） */
    @PluginMethod
    public void syncUpcomingTracks(PluginCall call) {
        JSONArray arr = call.getArray("tracks");
        List<LinsePlaybackService.TrackDescriptor> list = new ArrayList<>();
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item == null) continue;
                String url = item.optString("url", "").trim();
                if (url.isEmpty()) continue;
                String trackId = item.optString("trackId", "");
                String title = item.optString("title", "Linse");
                String artist = item.optString("artist", "");
                String album = item.optString("album", "");
                String artworkUrl = item.optString("artworkUrl", null);
                Map<String, String> headersMap = new HashMap<>();
                JSONObject hObj = item.optJSONObject("headers");
                if (hObj != null) {
                    Iterator<String> keys = hObj.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        String v = hObj.optString(k, null);
                        if (v != null) headersMap.put(k, v);
                    }
                }
                list.add(new LinsePlaybackService.TrackDescriptor(
                    trackId, url, title, artist, album, artworkUrl, headersMap
                ));
            }
        }
        LinsePlaybackService.setUpcomingQueue(list);
        call.resolve();
    }

    private File getOfflineCacheDir() {
        File extMusic = getContext().getExternalFilesDir(Environment.DIRECTORY_MUSIC);
        File root = extMusic != null ? extMusic : getContext().getFilesDir();
        File dir = new File(root, "LinseOffline");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private static String sha1Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] dig = md.digest((input != null ? input : "").getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : dig) sb.append(String.format("%02x", b));
            return sb.toString().substring(0, 20);
        } catch (Throwable ignored) {
            return String.valueOf(Math.abs((input != null ? input : "linse").hashCode()));
        }
    }

    private static String inferAudioExt(String url, String contentType) {
        String ct = contentType != null ? contentType.toLowerCase() : "";
        if (ct.contains("flac")) return "flac";
        if (ct.contains("mp4") || ct.contains("aac") || ct.contains("m4a")) return "m4a";
        if (ct.contains("ogg") || ct.contains("opus")) return "ogg";
        if (ct.contains("wav")) return "wav";
        if (ct.contains("mpeg") || ct.contains("mp3")) return "mp3";
        String cleanUrl = url != null ? url.split("\\?")[0].toLowerCase() : "";
        if (cleanUrl.endsWith(".flac")) return "flac";
        if (cleanUrl.endsWith(".m4a") || cleanUrl.endsWith(".mp4") || cleanUrl.endsWith(".m4s")) return "m4a";
        if (cleanUrl.endsWith(".ogg") || cleanUrl.endsWith(".opus")) return "ogg";
        if (cleanUrl.endsWith(".wav")) return "wav";
        if (cleanUrl.endsWith(".aac")) return "aac";
        return "mp3";
    }

    private JSONArray readOfflineIndexArray() {
        File idxFile = new File(getOfflineCacheDir(), "index.json");
        if (!idxFile.exists()) return new JSONArray();
        try (FileInputStream fis = new FileInputStream(idxFile)) {
            byte[] buf = new byte[(int) Math.min(idxFile.length(), 4 * 1024 * 1024)];
            int read = fis.read(buf);
            if (read <= 0) return new JSONArray();
            return new JSONArray(new String(buf, 0, read, StandardCharsets.UTF_8));
        } catch (Throwable ignored) {
            return new JSONArray();
        }
    }

    private void writeOfflineIndexArray(JSONArray arr) {
        File dir = getOfflineCacheDir();
        File tmp = new File(dir, "index.json.tmp");
        File dst = new File(dir, "index.json");
        try (FileOutputStream fos = new FileOutputStream(tmp)) {
            fos.write(arr.toString().getBytes(StandardCharsets.UTF_8));
            fos.flush();
            if (dst.exists()) dst.delete();
            tmp.renameTo(dst);
        } catch (Throwable ignored) {}
    }

    /** 将指定可播音频流、封面与歌词持久化下载到本地存储，实现彻底离线免网播放 */
    @PluginMethod
    public void cacheTrackToLocal(PluginCall call) {
        final String trackId = call.getString("trackId", "").trim();
        final String url = call.getString("url", "").trim();
        if (trackId.isEmpty() || url.isEmpty()) {
            call.reject("缺少曲目 ID 或可播音频链接");
            return;
        }
        final String title = call.getString("title", "未知曲目");
        final String artist = call.getString("artist", "未知艺人");
        final String album = call.getString("album", "");
        final int durationSec = call.getInt("durationSec", 0);
        final String sourceName = call.getString("sourceName", "离线缓存");
        final String quality = call.getString("quality", "320k");
        final String artworkUrl = call.getString("artworkUrl", "");
        final String lyricsJson = call.getString("lyricsJson", "");
        final JSObject headersObj = call.getObject("headers");

        final Map<String, String> headersMap = new HashMap<>();
        if (headersObj != null) {
            Iterator<String> keys = headersObj.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                String v = headersObj.getString(k);
                if (v != null) headersMap.put(k, v);
            }
        }

        cacheDlTrackId = trackId;
        cacheDlPercent = 1;
        cacheDlStatus = "downloading";

        HTTP_EXECUTOR.execute(() -> {
            File dir = getOfflineCacheDir();
            String keyHash = sha1Hex(trackId);
            File partFile = new File(dir, keyHash + ".part");
            try {
                OkHttpClient dlClient = BASE_HTTP_CLIENT.newBuilder()
                    .connectTimeout(15, TimeUnit.SECONDS)
                    .readTimeout(45, TimeUnit.SECONDS)
                    .callTimeout(5, TimeUnit.MINUTES)
                    .build();

                Request.Builder rb = new Request.Builder().url(url);
                boolean hasUa = false;
                for (Map.Entry<String, String> entry : headersMap.entrySet()) {
                    if ("range".equalsIgnoreCase(entry.getKey()) || "host".equalsIgnoreCase(entry.getKey())) continue;
                    if ("user-agent".equalsIgnoreCase(entry.getKey())) hasUa = true;
                    rb.header(entry.getKey(), entry.getValue());
                }
                if (!hasUa) {
                    rb.header("User-Agent", DESKTOP_CHROME_UA);
                }

                String ext;
                long savedBytes = 0L;
                try (Response resp = dlClient.newCall(rb.build()).execute()) {
                    if (!resp.isSuccessful() || resp.body() == null) {
                        throw new IllegalStateException("音频下载失败（HTTP " + resp.code() + "）");
                    }
                    String ct = resp.header("Content-Type", "");
                    if (ct != null && ct.toLowerCase().contains("text/html")) {
                        throw new IllegalStateException("当前音频直链已失效，请切源后再缓存");
                    }
                    ext = inferAudioExt(url, ct);
                    long total = resp.body().contentLength();
                    if (partFile.exists()) partFile.delete();
                    try (InputStream in = resp.body().byteStream();
                         FileOutputStream fos = new FileOutputStream(partFile)) {
                        byte[] buf = new byte[16384];
                        int read;
                        boolean checkedHead = false;
                        while ((read = in.read(buf)) != -1) {
                            if (!checkedHead && read >= 5) {
                                checkedHead = true;
                                String head = new String(buf, 0, Math.min(read, 16), StandardCharsets.ISO_8859_1).trim().toLowerCase();
                                if (head.startsWith("<!doc") || head.startsWith("<html")) {
                                    throw new IllegalStateException("下载内容非有效音频文件");
                                }
                            }
                            fos.write(buf, 0, read);
                            savedBytes += read;
                            if (total > 0) {
                                cacheDlPercent = (int) Math.min(95L, (savedBytes * 95L) / total);
                            }
                        }
                        fos.flush();
                    }
                }

                if (savedBytes < 16 * 1024) {
                    if (partFile.exists()) partFile.delete();
                    throw new IllegalStateException("音频文件过小或为空，缓存取消");
                }

                File finalAudio = new File(dir, keyHash + "." + ext);
                if (finalAudio.exists()) finalAudio.delete();
                if (!partFile.renameTo(finalAudio)) {
                    try (FileInputStream cpIn = new FileInputStream(partFile);
                         FileOutputStream cpOut = new FileOutputStream(finalAudio)) {
                        byte[] cpBuf = new byte[16384];
                        int r;
                        while ((r = cpIn.read(cpBuf)) != -1) cpOut.write(cpBuf, 0, r);
                    }
                    partFile.delete();
                }

                // 顺便下载封面图到本地，确保断网离线也能展示高清专辑封面
                String localArtworkPath = "";
                if (artworkUrl != null && !artworkUrl.trim().isEmpty() && artworkUrl.startsWith("http")) {
                    try {
                        String cleanArt = artworkUrl.replaceFirst("^http://", "https://");
                        Request.Builder artRb = new Request.Builder().url(cleanArt).header("User-Agent", DESKTOP_CHROME_UA);
                        if (cleanArt.contains("hdslb.com") || cleanArt.contains("bilibili")) {
                            artRb.header("Referer", "https://www.bilibili.com/");
                        } else if (cleanArt.contains("qq.com") || cleanArt.contains("gtimg.cn")) {
                            artRb.header("Referer", "https://y.qq.com/");
                        } else if (cleanArt.contains("126.net") || cleanArt.contains("163.com")) {
                            artRb.header("Referer", "https://music.163.com/");
                        }
                        try (Response artResp = dlClient.newCall(artRb.build()).execute()) {
                            if (artResp.isSuccessful() && artResp.body() != null) {
                                byte[] artBytes = artResp.body().bytes();
                                if (artBytes.length > 512 && artBytes.length < 4 * 1024 * 1024) {
                                    File artFile = new File(dir, keyHash + "_cover.jpg");
                                    try (FileOutputStream afos = new FileOutputStream(artFile)) {
                                        afos.write(artBytes);
                                    }
                                    localArtworkPath = artFile.getAbsolutePath();
                                }
                            }
                        }
                    } catch (Throwable ignored) {}
                }

                long nowMs = System.currentTimeMillis();
                JSONObject entry = new JSONObject();
                entry.put("trackId", trackId);
                entry.put("title", title);
                entry.put("artist", artist);
                entry.put("album", album);
                entry.put("durationSec", durationSec);
                entry.put("sourceName", sourceName);
                entry.put("quality", quality);
                entry.put("audioPath", finalAudio.getAbsolutePath());
                entry.put("audioUri", Uri.fromFile(finalAudio).toString());
                entry.put("artworkPath", localArtworkPath);
                entry.put("artworkUrl", artworkUrl != null ? artworkUrl : "");
                entry.put("sizeBytes", finalAudio.length());
                entry.put("cachedAt", nowMs);
                if (lyricsJson != null && !lyricsJson.isEmpty()) {
                    entry.put("lyricsJson", lyricsJson);
                }

                synchronized (CACHE_INDEX_LOCK) {
                    JSONArray existing = readOfflineIndexArray();
                    JSONArray updated = new JSONArray();
                    updated.put(entry);
                    for (int i = 0; i < existing.length(); i++) {
                        JSONObject old = existing.optJSONObject(i);
                        if (old == null) continue;
                        if (trackId.equals(old.optString("trackId", ""))) {
                            // 若之前扩展名不同，删掉旧文件避免垃圾残留
                            String oldPath = old.optString("audioPath", "");
                            if (!oldPath.isEmpty() && !oldPath.equals(finalAudio.getAbsolutePath())) {
                                try { new File(oldPath).delete(); } catch (Throwable ignored) {}
                            }
                            continue;
                        }
                        updated.put(old);
                    }
                    writeOfflineIndexArray(updated);
                }

                cacheDlPercent = 100;
                cacheDlStatus = "done";
                JSObject out = new JSObject(entry.toString());
                call.resolve(out);
            } catch (Throwable err) {
                if (partFile.exists()) partFile.delete();
                cacheDlStatus = "error";
                call.reject(err.getMessage() != null ? err.getMessage() : "离线缓存失败");
            }
        });
    }

    @PluginMethod
    public void getTrackCacheProgress(PluginCall call) {
        JSObject out = new JSObject();
        out.put("trackId", cacheDlTrackId);
        out.put("percent", cacheDlPercent);
        out.put("status", cacheDlStatus);
        call.resolve(out);
    }

    /** 列出全部真实存在于本机的离线缓存歌曲及总占用体积 */
    @PluginMethod
    public void listCachedTracks(PluginCall call) {
        HTTP_EXECUTOR.execute(() -> {
            JSONArray valid = new JSONArray();
            long totalBytes = 0L;
            boolean dirty = false;
            synchronized (CACHE_INDEX_LOCK) {
                JSONArray existing = readOfflineIndexArray();
                for (int i = 0; i < existing.length(); i++) {
                    JSONObject item = existing.optJSONObject(i);
                    if (item == null) continue;
                    String audioPath = item.optString("audioPath", "");
                    File f = new File(audioPath);
                    if (!audioPath.isEmpty() && f.exists() && f.length() > 1024) {
                        totalBytes += f.length();
                        valid.put(item);
                    } else {
                        dirty = true;
                    }
                }
                if (dirty) writeOfflineIndexArray(valid);
            }
            try {
                JSObject out = new JSObject();
                out.put("tracks", new JSArray(valid.toString()));
                out.put("totalBytes", totalBytes);
                out.put("storageDir", getOfflineCacheDir().getAbsolutePath());
                call.resolve(out);
            } catch (Throwable err) {
                call.reject(err.getMessage() != null ? err.getMessage() : "读取本地下载失败");
            }
        });
    }

    /** 将已下载的本地歌曲导出到手机系统公共目录 Music/Linse/（Android 10+ 走 MediaStore 零存储权限要求） */
    @PluginMethod
    public void exportCachedTrackToPublicMusic(PluginCall call) {
        final String trackId = call.getString("trackId", "").trim();
        if (trackId.isEmpty()) {
            call.reject("缺少曲目 ID");
            return;
        }
        HTTP_EXECUTOR.execute(() -> {
            try {
                JSONObject target = null;
                synchronized (CACHE_INDEX_LOCK) {
                    JSONArray existing = readOfflineIndexArray();
                    for (int i = 0; i < existing.length(); i++) {
                        JSONObject item = existing.optJSONObject(i);
                        if (item != null && trackId.equals(item.optString("trackId", ""))) {
                            target = item;
                            break;
                        }
                    }
                }
                if (target == null) {
                    call.reject("未找到该本地已下载曲目");
                    return;
                }
                File srcFile = new File(target.optString("audioPath", ""));
                if (!srcFile.exists() || srcFile.length() < 1024) {
                    call.reject("本地音频文件不存在");
                    return;
                }
                String title = target.optString("title", "LinseAudio").replaceAll("[\\\\/:*?\"<>|]", "_").trim();
                String artist = target.optString("artist", "").replaceAll("[\\\\/:*?\"<>|]", "_").trim();
                String name = srcFile.getName();
                int dot = name.lastIndexOf('.');
                String ext = dot > 0 ? name.substring(dot + 1).toLowerCase() : "mp3";
                String mime = "audio/mpeg";
                if ("flac".equals(ext)) mime = "audio/flac";
                else if ("m4a".equals(ext) || "aac".equals(ext)) mime = "audio/mp4";
                else if ("ogg".equals(ext)) mime = "audio/ogg";
                else if ("wav".equals(ext)) mime = "audio/wav";

                String displayFileName = (artist.isEmpty() ? title : (title + " - " + artist)) + "." + ext;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = getContext().getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, displayFileName);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_MUSIC + "/Linse");
                    values.put(MediaStore.Audio.Media.IS_MUSIC, 1);
                    values.put(MediaStore.Audio.Media.TITLE, title);
                    if (!artist.isEmpty()) values.put(MediaStore.Audio.Media.ARTIST, artist);

                    Uri itemUri = resolver.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, values);
                    if (itemUri == null) {
                        call.reject("写入系统 Music/Linse 目录失败");
                        return;
                    }
                    try (FileInputStream in = new FileInputStream(srcFile);
                         java.io.OutputStream outStream = resolver.openOutputStream(itemUri)) {
                        if (outStream == null) throw new IllegalStateException("无法打开系统音乐输出流");
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) != -1) outStream.write(buf, 0, n);
                        outStream.flush();
                    }
                    JSObject ok = new JSObject();
                    ok.put("exportedPath", "Music/Linse/" + displayFileName);
                    call.resolve(ok);
                } else {
                    File pubDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC), "Linse");
                    if (!pubDir.exists()) pubDir.mkdirs();
                    File dst = new File(pubDir, displayFileName);
                    try (FileInputStream in = new FileInputStream(srcFile);
                         FileOutputStream outStream = new FileOutputStream(dst)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) != -1) outStream.write(buf, 0, n);
                        outStream.flush();
                    }
                    JSObject ok = new JSObject();
                    ok.put("exportedPath", dst.getAbsolutePath());
                    call.resolve(ok);
                }
            } catch (Throwable err) {
                call.reject(err.getMessage() != null ? err.getMessage() : "导出到系统音乐目录失败");
            }
        });
    }

    /** 删除单首已离线缓存歌曲释放本机空间 */
    @PluginMethod
    public void removeCachedTrack(PluginCall call) {
        final String trackId = call.getString("trackId", "").trim();
        HTTP_EXECUTOR.execute(() -> {
            synchronized (CACHE_INDEX_LOCK) {
                JSONArray existing = readOfflineIndexArray();
                JSONArray next = new JSONArray();
                for (int i = 0; i < existing.length(); i++) {
                    JSONObject item = existing.optJSONObject(i);
                    if (item == null) continue;
                    if (trackId.equals(item.optString("trackId", ""))) {
                        String ap = item.optString("audioPath", "");
                        String art = item.optString("artworkPath", "");
                        if (!ap.isEmpty()) try { new File(ap).delete(); } catch (Throwable ignored) {}
                        if (!art.isEmpty()) try { new File(art).delete(); } catch (Throwable ignored) {}
                        continue;
                    }
                    next.put(item);
                }
                writeOfflineIndexArray(next);
            }
            call.resolve();
        });
    }

    /** 清空全部离线缓存音频 */
    @PluginMethod
    public void clearAllCachedTracks(PluginCall call) {
        HTTP_EXECUTOR.execute(() -> {
            synchronized (CACHE_INDEX_LOCK) {
                File dir = getOfflineCacheDir();
                File[] files = dir.listFiles();
                if (files != null) {
                    for (File f : files) {
                        try { f.delete(); } catch (Throwable ignored) {}
                    }
                }
            }
            call.resolve();
        });
    }

    /** 实时同步当前句歌词至系统通知栏与澎湃超级岛 */
    @PluginMethod
    public void updateLiveLyric(PluginCall call) {
        String lyric = call.getString("lyric", "");
        LinsePlaybackService.updateLiveLyric(getContext(), lyric);
        call.resolve();
    }

    /** 同步单曲循环模式至原生播放服务，确保息屏单曲循环准确无缝 */
    @PluginMethod
    public void setRepeatOneMode(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        LinsePlaybackService.setRepeatOneMode(enabled);
        call.resolve();
    }

    /** 打开本应用系统通知权限页（方便一键开启通知栏播控与小米澎湃超级岛/焦点通知） */
    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        try {
            Intent intent = new Intent();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            } else {
                intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Throwable err) {
            call.reject(err.getMessage() != null ? err.getMessage() : "无法打开通知设置");
        }
    }

    /** 随应用主题动态同步手机顶部状态栏与底部导航条配色及深浅图标（适配瓷韵晨雾等浅色高定主题） */
    @PluginMethod
    public void setSystemBarStyle(PluginCall call) {
        final String bgHex = call.getString("backgroundColor", "#09090B");
        final boolean lightIcons = Boolean.TRUE.equals(call.getBoolean("lightIcons", false));
        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                int parsedColor = Color.parseColor(bgHex);
                android.view.Window window = activity.getWindow();
                window.setStatusBarColor(parsedColor);
                window.setNavigationBarColor(parsedColor);
                WindowInsetsControllerCompat ctrl = WindowCompat.getInsetsController(window, window.getDecorView());
                if (ctrl != null) {
                    ctrl.setAppearanceLightStatusBars(lightIcons);
                    ctrl.setAppearanceLightNavigationBars(lightIcons);
                }
            } catch (Throwable ignored) {}
            call.resolve();
        });
    }

    @PluginMethod
    public void pauseAudio(PluginCall call) {
        LinsePlaybackService.pause(getContext());
        call.resolve();
    }

    @PluginMethod
    public void resumeAudio(PluginCall call) {
        LinsePlaybackService.resume(getContext());
        call.resolve();
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        // 重要：Capacitor getLong 遇到 JSON 整数(Integer)时会回退默认值 0L，必须使用 optDouble 精确读取毫秒
        double posD = call.getData() != null ? call.getData().optDouble("positionMs", 0d) : 0d;
        long posMs = Double.isFinite(posD) ? Math.max(0L, Math.round(posD)) : 0L;
        LinsePlaybackService.seekTo(getContext(), posMs);
        call.resolve();
    }

    @PluginMethod
    public void setPlaybackRate(PluginCall call) {
        double rateD = call.getData() != null ? call.getData().optDouble("rate", 1.0d) : 1.0d;
        float rate = Double.isFinite(rateD) ? (float) rateD : 1.0f;
        LinsePlaybackService.setPlaybackRate(getContext(), rate);
        call.resolve();
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        double volD = call.getData() != null ? call.getData().optDouble("volume", 1.0d) : 1.0d;
        float volume = Double.isFinite(volD) ? (float) volD : 1.0f;
        LinsePlaybackService.setVolume(getContext(), volume);
        call.resolve();
    }

    @PluginMethod
    public void setEqualizer(PluginCall call) {
        JSONArray arr = call.getArray("bands");
        if (arr != null && arr.length() > 0) {
            float[] bands = new float[arr.length()];
            for (int i = 0; i < arr.length(); i++) {
                try {
                    bands[i] = (float) arr.getDouble(i);
                } catch (JSONException ignored) {
                    bands[i] = 0f;
                }
            }
            LinsePlaybackService.setEqualizerBands(bands);
        }
        call.resolve();
    }

    @PluginMethod
    public void getPlaybackState(PluginCall call) {
        LinsePlaybackService.readSnapshot(snapshot -> {
            JSObject out = new JSObject();
            out.put("isPlaying", snapshot.isPlaying);
            out.put("positionMs", snapshot.positionMs);
            out.put("durationMs", snapshot.durationMs);
            out.put("buffering", snapshot.buffering);
            out.put("ended", snapshot.ended);
            out.put("currentTrackId", snapshot.currentTrackId);
            if (snapshot.error != null) {
                out.put("error", snapshot.error);
            }
            call.resolve(out);
        });
    }

    /** 切至后台保留音乐播放（双击返回键时使用，避免直接杀死后台播放服务） */
    @PluginMethod
    public void moveAppToBackground(PluginCall call) {
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> activity.moveTaskToBack(true));
        }
        call.resolve();
    }

    /** 查询 APK 应用内更新下载实时进度 */
    @PluginMethod
    public void getApkDownloadProgress(PluginCall call) {
        JSObject out = new JSObject();
        out.put("status", apkDlStatus);
        out.put("percent", apkDlPercent);
        out.put("downloadedBytes", apkDlBytes);
        out.put("totalBytes", apkDlTotal);
        out.put("error", apkDlError);
        call.resolve(out);
    }

    /** 国内多镜像自动竞速下载新版 APK 并拉起系统安装器一键覆盖更新 */
    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        List<String> candidateUrls = new ArrayList<>();
        JSONArray arr = call.getArray("urls");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                String u = arr.optString(i, "").trim();
                if (!u.isEmpty()) candidateUrls.add(u);
            }
        }
        String singleUrl = call.getString("url");
        if (singleUrl != null && !singleUrl.trim().isEmpty() && !candidateUrls.contains(singleUrl.trim())) {
            candidateUrls.add(0, singleUrl.trim());
        }
        if (candidateUrls.isEmpty()) {
            call.reject("缺少有效的 APK 下载地址");
            return;
        }
        String fileName = call.getString("fileName", "Linse-update.apk");
        if (fileName == null || !fileName.endsWith(".apk")) fileName = "Linse-update.apk";
        final String safeFileName = fileName.replaceAll("[^a-zA-Z0-9._-]", "_");

        apkDlStatus = "downloading";
        apkDlPercent = 0;
        apkDlBytes = 0L;
        apkDlTotal = 0L;
        apkDlError = "";

        HTTP_EXECUTOR.execute(() -> {
            File cacheRoot = getContext().getExternalCacheDir();
            if (cacheRoot == null) cacheRoot = getContext().getCacheDir();
            File updateDir = new File(cacheRoot, "updates");
            if (!updateDir.exists()) updateDir.mkdirs();
            File outFile = new File(updateDir, safeFileName);
            File partFile = new File(updateDir, safeFileName + ".part");
            String lastErr = "下载失败";

            OkHttpClient dlClient = BASE_HTTP_CLIENT.newBuilder()
                .connectTimeout(8, TimeUnit.SECONDS)
                .readTimeout(22, TimeUnit.SECONDS)
                .callTimeout(5, TimeUnit.MINUTES)
                .build();

            boolean success = false;
            for (String url : candidateUrls) {
                try {
                    if (partFile.exists()) partFile.delete();
                    Request req = new Request.Builder()
                        .url(url)
                        .header("User-Agent", "LinseMusic-Android-Updater")
                        .build();
                    try (Response resp = dlClient.newCall(req).execute()) {
                        if (!resp.isSuccessful() || resp.body() == null) {
                            lastErr = "HTTP " + resp.code();
                            continue;
                        }
                        long total = resp.body().contentLength();
                        apkDlTotal = Math.max(0L, total);
                        apkDlBytes = 0L;
                        apkDlPercent = 0;

                        try (InputStream in = resp.body().byteStream();
                             FileOutputStream fos = new FileOutputStream(partFile)) {
                            byte[] buf = new byte[16384];
                            int read;
                            boolean checkedMagic = false;
                            while ((read = in.read(buf)) != -1) {
                                if (!checkedMagic && read >= 2) {
                                    checkedMagic = true;
                                    // 校验 APK 合法 ZIP 文件头（PK），防止下到国内镜像拦截 HTML 页
                                    if (buf[0] != 0x50 || buf[1] != 0x4B) {
                                        throw new IllegalStateException("该下载节点返回了非 APK 页面，自动切换下一国内镜像");
                                    }
                                }
                                fos.write(buf, 0, read);
                                apkDlBytes += read;
                                if (total > 0) {
                                    apkDlPercent = (int) Math.min(99L, (apkDlBytes * 100L) / total);
                                }
                            }
                            fos.flush();
                        }
                        if (partFile.length() > 512 * 1024) {
                            if (outFile.exists()) outFile.delete();
                            if (!partFile.renameTo(outFile)) {
                                try (InputStream cpIn = new java.io.FileInputStream(partFile);
                                     FileOutputStream cpOut = new FileOutputStream(outFile)) {
                                    byte[] cpBuf = new byte[16384];
                                    int cpRead;
                                    while ((cpRead = cpIn.read(cpBuf)) != -1) {
                                        cpOut.write(cpBuf, 0, cpRead);
                                    }
                                }
                                partFile.delete();
                            }
                            success = true;
                            apkDlPercent = 100;
                            break;
                        } else {
                            lastErr = "安装包体积异常，切换下一国内节点";
                        }
                    }
                } catch (Throwable err) {
                    lastErr = err.getMessage() != null ? err.getMessage() : "网络异常";
                }
            }

            if (!success) {
                apkDlStatus = "error";
                apkDlError = lastErr;
                call.reject("更新包下载失败：" + lastErr);
                return;
            }

            apkDlStatus = "installing";
            launchInstallerForFile(outFile, call);
        });
    }

    /** 对已下载到本地缓存的 APK 再次拉起系统安装器（授权安装未知应用后无需重新下载） */
    @PluginMethod
    public void installDownloadedApk(PluginCall call) {
        String fileName = call.getString("fileName", "Linse-update.apk");
        if (fileName == null || !fileName.endsWith(".apk")) fileName = "Linse-update.apk";
        String safeFileName = fileName.replaceAll("[^a-zA-Z0-9._-]", "_");
        File cacheRoot = getContext().getExternalCacheDir();
        if (cacheRoot == null) cacheRoot = getContext().getCacheDir();
        File outFile = new File(new File(cacheRoot, "updates"), safeFileName);
        if (!outFile.exists()) {
            outFile = new File(cacheRoot, safeFileName);
        }
        if (!outFile.exists()) {
            call.reject("安装包文件不存在，请重新下载");
            return;
        }
        launchInstallerForFile(outFile, call);
    }

    private void launchInstallerForFile(File apkFile, PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getContext().getPackageManager().canRequestPackageInstalls()) {
                Intent settingsIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                settingsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    getContext().startActivity(settingsIntent);
                } catch (Throwable ignored) {}
                apkDlStatus = "done";
                JSObject needPerm = new JSObject();
                needPerm.put("path", apkFile.getAbsolutePath());
                needPerm.put("size", apkFile.length());
                needPerm.put("fileName", apkFile.getName());
                needPerm.put("needsInstallPermission", true);
                needPerm.put("message", "请先开启「允许安装未知来源应用」，开启后返回再点一次「立即安装」");
                call.resolve(needPerm);
                return;
            }

            Uri apkUri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(installIntent);
            apkDlStatus = "done";
            JSObject ok = new JSObject();
            ok.put("path", apkFile.getAbsolutePath());
            ok.put("size", apkFile.length());
            ok.put("fileName", apkFile.getName());
            ok.put("needsInstallPermission", false);
            call.resolve(ok);
        } catch (Throwable err) {
            apkDlStatus = "error";
            apkDlError = err.getMessage() != null ? err.getMessage() : "拉起安装器失败";
            call.reject(apkDlError);
        }
    }

    /** 通过系统 SAF 选择本地音乐文件夹，持久化只读权限并递归扫描音频返回原生可播 content:// URI */
    @PluginMethod
    public void pickLocalFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        startActivityForResult(call, intent, "handleFolderPickResult");
    }

    @ActivityCallback
    private void handleFolderPickResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject out = new JSObject();
            out.put("cancelled", true);
            out.put("tracks", new JSArray());
            call.resolve(out);
            return;
        }
        final Uri treeUri = result.getData().getData();
        final ContentResolver resolver = getContext().getContentResolver();
        try {
            resolver.takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Throwable ignored) {}

        HTTP_EXECUTOR.execute(() -> {
            JSArray tracksArr = new JSArray();
            String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
            String folderName = rootDocId != null && rootDocId.contains("/")
                ? rootDocId.substring(rootDocId.lastIndexOf('/') + 1)
                : (rootDocId != null && rootDocId.contains(":") ? rootDocId.substring(rootDocId.lastIndexOf(':') + 1) : "本地文件夹");
            scanSafTreeRecursive(resolver, treeUri, rootDocId, folderName, tracksArr, 0);

            JSObject out = new JSObject();
            out.put("cancelled", false);
            out.put("folderName", folderName);
            out.put("tracks", tracksArr);
            call.resolve(out);
        });
    }

    /** 通过系统 SAF 多选本地音频文件，返回持久化可播 content:// URI */
    @PluginMethod
    public void pickLocalAudioFiles(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("audio/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
            "audio/*",
            "application/ogg",
            "application/x-flac"
        });
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "handleFilesPickResult");
    }

    @ActivityCallback
    private void handleFilesPickResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject out = new JSObject();
            out.put("cancelled", true);
            out.put("tracks", new JSArray());
            call.resolve(out);
            return;
        }
        final Intent data = result.getData();
        final ContentResolver resolver = getContext().getContentResolver();

        HTTP_EXECUTOR.execute(() -> {
            JSArray tracksArr = new JSArray();
            ClipData clip = data.getClipData();
            if (clip != null && clip.getItemCount() > 0) {
                for (int i = 0; i < clip.getItemCount(); i++) {
                    Uri u = clip.getItemAt(i).getUri();
                    if (u != null) appendPickedAudioFile(resolver, u, tracksArr);
                }
            } else if (data.getData() != null) {
                appendPickedAudioFile(resolver, data.getData(), tracksArr);
            }

            JSObject out = new JSObject();
            out.put("cancelled", false);
            out.put("tracks", tracksArr);
            call.resolve(out);
        });
    }

    private void appendPickedAudioFile(ContentResolver resolver, Uri fileUri, JSArray outArr) {
        try {
            resolver.takePersistableUriPermission(fileUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Throwable ignored) {}
        String displayName = queryDisplayName(resolver, fileUri);
        String mime = resolver.getType(fileUri);
        if (!isSupportedAudioEntry(displayName, mime)) return;
        outArr.put(extractAudioMetadataJson(fileUri, displayName, "本地设备文件"));
    }

    private void scanSafTreeRecursive(
        ContentResolver resolver,
        Uri treeUri,
        String parentDocId,
        String folderLabel,
        JSArray outArr,
        int depth
    ) {
        if (depth > 4 || outArr.length() >= 500) return;
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        String[] projection = new String[]{
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE
        };
        try (Cursor cursor = resolver.query(childrenUri, projection, null, null, null)) {
            if (cursor == null) return;
            while (cursor.moveToNext() && outArr.length() < 500) {
                String docId = cursor.getString(0);
                String name = cursor.getString(1);
                String mime = cursor.getString(2);
                if (docId == null || name == null) continue;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    scanSafTreeRecursive(resolver, treeUri, docId, name, outArr, depth + 1);
                } else if (isSupportedAudioEntry(name, mime)) {
                    Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                    outArr.put(extractAudioMetadataJson(docUri, name, folderLabel));
                }
            }
        } catch (Throwable ignored) {}
    }

    private static boolean isSupportedAudioEntry(String name, String mime) {
        if (mime != null && mime.toLowerCase().startsWith("audio/")) return true;
        if (name == null) return false;
        String lower = name.toLowerCase();
        return lower.endsWith(".mp3")
            || lower.endsWith(".flac")
            || lower.endsWith(".wav")
            || lower.endsWith(".m4a")
            || lower.endsWith(".ogg")
            || lower.endsWith(".aac")
            || lower.endsWith(".opus")
            || lower.endsWith(".wma")
            || lower.endsWith(".alac")
            || lower.endsWith(".aiff")
            || lower.endsWith(".ape")
            || lower.endsWith(".webm");
    }

    private static String queryDisplayName(ContentResolver resolver, Uri uri) {
        try (Cursor c = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                if (n != null && !n.trim().isEmpty()) return n;
            }
        } catch (Throwable ignored) {}
        String last = uri.getLastPathSegment();
        return last != null ? last : "audio_track.mp3";
    }

    private JSObject extractAudioMetadataJson(Uri fileUri, String fileName, String defaultAlbum) {
        String base = fileName.replaceFirst("\\.[^.]+$", "");
        String[] parts = base.split("\\s*-\\s*", 2);
        String fallbackArtist = parts.length == 2 ? parts[0].trim() : "本地音乐";
        String fallbackTitle = parts.length == 2 ? parts[1].trim() : base.trim();
        String title = fallbackTitle;
        String artist = fallbackArtist;
        String album = defaultAlbum != null && !defaultAlbum.isEmpty() ? defaultAlbum : "本地设备文件";
        int durationSec = 0;

        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            mmr.setDataSource(getContext(), fileUri);
            String mTitle = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE);
            String mArtist = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST);
            String mAlbum = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM);
            String mDur = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (mTitle != null && !mTitle.trim().isEmpty()) title = mTitle.trim();
            if (mArtist != null && !mArtist.trim().isEmpty()) artist = mArtist.trim();
            if (mAlbum != null && !mAlbum.trim().isEmpty()) album = mAlbum.trim();
            if (mDur != null) {
                long ms = Long.parseLong(mDur.trim());
                durationSec = (int) Math.max(0L, Math.round(ms / 1000.0));
            }
        } catch (Throwable ignored) {
            // 部分特殊封装格式或无 ID3 标签的文件沿用文件名解析结果
        } finally {
            try {
                mmr.release();
            } catch (Throwable ignored) {}
        }

        JSObject item = new JSObject();
        item.put("uri", fileUri.toString());
        item.put("name", fileName);
        item.put("title", title.isEmpty() ? base : title);
        item.put("artist", artist.isEmpty() ? "本地音乐" : artist);
        item.put("album", album);
        item.put("durationSec", durationSec);
        return item;
    }

    private static final String DESKTOP_CHROME_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static final String DESKTOP_ENV_SPOOF_JS =
        "(function(){try{"
        + "Object.defineProperty(navigator,'platform',{get:function(){return 'Win32';},configurable:true});"
        + "Object.defineProperty(navigator,'maxTouchPoints',{get:function(){return 0;},configurable:true});"
        + "if(navigator.userAgentData){Object.defineProperty(navigator,'userAgentData',{get:function(){return {mobile:false,platform:'Windows',brands:[{brand:'Google Chrome',version:'131'}]};},configurable:true});}"
        + "}catch(e){}})();";

    private static boolean isMobileMusicUrl(String provider, String url) {
        if (url == null) return false;
        String lower = url.toLowerCase();
        if ("netease".equalsIgnoreCase(provider)) {
            return lower.contains("://m.music.163.com")
                || lower.contains("://y.music.163.com/m/");
        }
        if ("qishui".equalsIgnoreCase(provider)) {
            return lower.contains("://m.music.douyin.com")
                || lower.contains("://m.qishui.com");
        }
        return lower.contains("://i.y.qq.com/n2/m")
            || lower.contains("://y.qq.com/m/")
            || lower.contains("://m.y.qq.com");
    }

    private static void clearProviderSessionCookies(String provider) {
        try {
            CookieManager cm = CookieManager.getInstance();
            String[] domains;
            if ("netease".equalsIgnoreCase(provider)) {
                domains = new String[]{"https://music.163.com", "https://m.music.163.com", "https://interface.music.163.com"};
            } else if ("qishui".equalsIgnoreCase(provider)) {
                domains = new String[]{"https://music.douyin.com", "https://qishui.douyin.com", "https://qishui.com", "https://douyin.com"};
            } else {
                domains = new String[]{"https://y.qq.com", "https://i.y.qq.com", "https://c.y.qq.com", "https://u.y.qq.com", "https://qq.com", "https://xui.ptlogin2.qq.com"};
            }
            for (String d : domains) {
                String raw = cm.getCookie(d);
                if (raw == null || raw.isEmpty()) continue;
                for (String part : raw.split(";")) {
                    int idx = part.indexOf('=');
                    if (idx <= 0) continue;
                    String k = part.substring(0, idx).trim();
                    if (!k.isEmpty()) {
                        cm.setCookie(d, k + "=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/");
                    }
                }
            }
            cm.flush();
        } catch (Throwable ignored) {}
    }

    /**
     * 内置全屏官方网页登录窗口（强制永久保持电脑版网页，绝不跳回手机版页面）：
     * 直接加载 QQ 音乐（y.qq.com）、网易云音乐（music.163.com）或汽水音乐（music.douyin.com/qishui）电脑版官网登录页，
     * 自动监听 CookieManager 并在检测到登录态时自动回传，也支持「切换账号」清空旧缓存重登。
     */
    @SuppressLint("SetJavaScriptEnabled")
    @PluginMethod
    public void openWebLogin(PluginCall call) {
        final String provider = call.getString("provider", "qq");
        final boolean clearExisting = Boolean.TRUE.equals(call.getBoolean("clearExisting", false));
        final String desktopHomeUrl = "netease".equalsIgnoreCase(provider)
            ? "https://music.163.com/"
            : ("qishui".equalsIgnoreCase(provider) ? "https://music.douyin.com/qishui" : "https://y.qq.com/");
        final String targetUrl = call.getString("url", desktopHomeUrl);
        final String defaultTitle = "netease".equalsIgnoreCase(provider)
            ? "网易云电脑版网页登录"
            : ("qishui".equalsIgnoreCase(provider) ? "汽水音乐电脑版网页登录" : "QQ 音乐电脑版网页登录");
        final String title = call.getString("title", defaultTitle);

        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("Activity unavailable");
            return;
        }

        activity.runOnUiThread(() -> {
            final AtomicBoolean resolved = new AtomicBoolean(false);
            final Handler handler = new Handler(Looper.getMainLooper());
            final float density = activity.getResources().getDisplayMetrics().density;
            final int dp8 = Math.round(8 * density);
            final int dp12 = Math.round(12 * density);
            final int dp14 = Math.round(14 * density);
            final int dp48 = Math.round(48 * density);

            final WebView webView = new WebView(activity);
            final Dialog dialog = new Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen) {
                @Override
                public void onBackPressed() {
                    if (webView.canGoBack()) {
                        webView.goBack();
                    } else {
                        super.onBackPressed();
                    }
                }
            };

            final Runnable[] pollTaskHolder = new Runnable[1];

            final java.util.function.BiConsumer<String, Boolean> finishLogin = (cookieStr, cancelled) -> {
                if (!resolved.compareAndSet(false, true)) return;
                if (pollTaskHolder[0] != null) {
                    handler.removeCallbacks(pollTaskHolder[0]);
                }
                try {
                    CookieManager.getInstance().flush();
                } catch (Throwable ignored) {}
                try {
                    if (dialog.isShowing()) dialog.dismiss();
                } catch (Throwable ignored) {}
                try {
                    webView.stopLoading();
                    webView.destroy();
                } catch (Throwable ignored) {}

                JSObject out = new JSObject();
                out.put("cookie", cookieStr != null ? cookieStr : "");
                out.put("cancelled", cancelled);
                call.resolve(out);
            };

            // 根布局：顶部暗夜玻璃导航栏 + 提示条 + 全屏 WebView（适配刘海屏/挖孔屏状态栏安全边距）
            LinearLayout root = new LinearLayout(activity);
            root.setOrientation(LinearLayout.VERTICAL);
            root.setBackgroundColor(Color.parseColor("#09090B"));
            root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            ));
            ViewCompat.setOnApplyWindowInsetsListener(root, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return windowInsets;
            });

            LinearLayout toolbar = new LinearLayout(activity);
            toolbar.setOrientation(LinearLayout.HORIZONTAL);
            toolbar.setGravity(Gravity.CENTER_VERTICAL);
            toolbar.setBackgroundColor(Color.parseColor("#11131A"));
            toolbar.setPadding(dp12, dp8, dp12, dp8);
            toolbar.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp48
            ));

            TextView cancelBtn = new TextView(activity);
            cancelBtn.setText("取消");
            cancelBtn.setTextColor(Color.parseColor("#B8C0CC"));
            cancelBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            cancelBtn.setPadding(dp8, dp8, dp12, dp8);
            cancelBtn.setOnClickListener(v -> finishLogin.accept("", true));

            TextView titleView = new TextView(activity);
            titleView.setText(title);
            titleView.setTextColor(Color.WHITE);
            titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            titleView.setGravity(Gravity.CENTER);
            titleView.setSingleLine(true);
            LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                0,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                1f
            );
            titleView.setLayoutParams(titleParams);

            TextView resetBtn = new TextView(activity);
            resetBtn.setText("切换账号");
            resetBtn.setTextColor(Color.parseColor("#FBBF24"));
            resetBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            resetBtn.setPadding(dp8, dp8, dp8, dp8);
            resetBtn.setOnClickListener(v -> {
                clearProviderSessionCookies(provider);
                webView.clearCache(true);
                webView.loadUrl(desktopHomeUrl);
            });

            TextView doneBtn = new TextView(activity);
            doneBtn.setText("完成授权");
            doneBtn.setTextColor(Color.parseColor("#38BDF8"));
            doneBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            doneBtn.setPadding(dp8, dp8, dp8, dp8);
            doneBtn.setOnClickListener(v -> {
                String collected = collectProviderCookies(provider);
                finishLogin.accept(collected, false);
            });

            toolbar.addView(cancelBtn);
            toolbar.addView(titleView);
            toolbar.addView(resetBtn);
            toolbar.addView(doneBtn);

            TextView hintBar = new TextView(activity);
            hintBar.setText("已锁定电脑版官网（可双指放大点右上角登录）；登录后自动回传，也可点「切换账号」清空旧缓存");
            hintBar.setTextColor(Color.parseColor("#94A3B8"));
            hintBar.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            hintBar.setBackgroundColor(Color.parseColor("#0D1017"));
            hintBar.setPadding(dp14, dp8, dp14, dp8);

            // WebView 参数配置：强制桌面 Windows Chrome UA + 桌面视口缩放 + 允许第三方 Cookie
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            cm.setAcceptThirdPartyCookies(webView, true);
            if (clearExisting) {
                clearProviderSessionCookies(provider);
            }

            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setJavaScriptCanOpenWindowsAutomatically(true);
            settings.setSupportMultipleWindows(false);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
            settings.setSupportZoom(true);
            settings.setBuiltInZoomControls(true);
            settings.setDisplayZoomControls(false);
            settings.setTextZoom(100);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
            settings.setUserAgentString(DESKTOP_CHROME_UA);
            webView.setInitialScale(1);

            webView.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            ));
            webView.setWebChromeClient(new WebChromeClient());
            webView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    Uri uri = request.getUrl();
                    String urlStr = uri != null ? uri.toString() : "";
                    String scheme = uri != null && uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
                    if ("http".equals(scheme) || "https".equals(scheme)) {
                        // 强力拦截任何手机版跳转（如 i.y.qq.com/n2/m、m.music.163.com），强制停留在电脑版官网
                        if (isMobileMusicUrl(provider, urlStr)) {
                            view.loadUrl(desktopHomeUrl);
                            return true;
                        }
                        return false;
                    }
                    // 允许 QQ / 微信 / 网易云一键跳转拉起客户端授权，未安装时静默忽略避免报 ERR_UNKNOWN_URL_SCHEME
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        activity.startActivity(intent);
                    } catch (Throwable ignored) {}
                    return true;
                }

                @Override
                public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                    super.onPageStarted(view, url, favicon);
                    if (isMobileMusicUrl(provider, url)) {
                        view.stopLoading();
                        view.loadUrl(desktopHomeUrl);
                        return;
                    }
                    view.evaluateJavascript(DESKTOP_ENV_SPOOF_JS, null);
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    view.evaluateJavascript(DESKTOP_ENV_SPOOF_JS, null);
                    String collected = collectProviderCookies(provider);
                    if (hasProviderAuthToken(provider, collected)) {
                        finishLogin.accept(collected, false);
                    }
                }
            });

            root.addView(toolbar);
            root.addView(hintBar);
            root.addView(webView);

            dialog.setContentView(root);
            dialog.setOnCancelListener(d -> finishLogin.accept("", true));
            dialog.setOnDismissListener(d -> {
                if (!resolved.get()) {
                    finishLogin.accept("", true);
                }
            });

            // 每 1.3 秒自动探测一次目标域名的登录态 Cookie
            pollTaskHolder[0] = new Runnable() {
                @Override
                public void run() {
                    if (resolved.get()) return;
                    String collected = collectProviderCookies(provider);
                    if (hasProviderAuthToken(provider, collected)) {
                        finishLogin.accept(collected, false);
                        return;
                    }
                    handler.postDelayed(this, 1300L);
                }
            };

            dialog.show();
            webView.loadUrl(targetUrl);
            handler.postDelayed(pollTaskHolder[0], 2200L);
        });
    }

    /** 汇总目标音乐平台多子域名下的全部 Cookie 并按 key 去重 */
    private static String collectProviderCookies(String provider) {
        CookieManager cm = CookieManager.getInstance();
        String[] domains;
        if ("netease".equalsIgnoreCase(provider)) {
            domains = new String[]{
                "https://music.163.com",
                "https://m.music.163.com",
                "https://interface.music.163.com"
            };
        } else if ("qishui".equalsIgnoreCase(provider)) {
            domains = new String[]{
                "https://music.douyin.com",
                "https://qishui.douyin.com",
                "https://qishui.com",
                "https://douyin.com"
            };
        } else {
            domains = new String[]{
                "https://y.qq.com",
                "https://y.qq.com/n/ryqq_v2",
                "https://i.y.qq.com",
                "https://c.y.qq.com",
                "https://u.y.qq.com",
                "https://u6.y.qq.com",
                "https://qq.com",
                "https://xui.ptlogin2.qq.com"
            };
        }

        Map<String, String> merged = new LinkedHashMap<>();
        for (String domain : domains) {
            String raw = cm.getCookie(domain);
            if (raw == null || raw.trim().isEmpty()) continue;
            for (String part : raw.split(";")) {
                String trimmed = part.trim();
                int idx = trimmed.indexOf('=');
                if (idx <= 0) continue;
                String k = trimmed.substring(0, idx).trim();
                String v = trimmed.substring(idx + 1).trim();
                if (!k.isEmpty() && (!v.isEmpty() || !merged.containsKey(k))) {
                    merged.put(k, v);
                }
            }
        }
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> entry : merged.entrySet()) {
            if (sb.length() > 0) sb.append("; ");
            sb.append(entry.getKey()).append('=').append(entry.getValue());
        }
        return sb.toString();
    }

    /** 校验是否已捕获到核心登录鉴权字段 */
    private static boolean hasProviderAuthToken(String provider, String cookie) {
        if (cookie == null || cookie.trim().isEmpty()) return false;
        if ("netease".equalsIgnoreCase(provider)) {
            return cookie.contains("MUSIC_U=") && !cookie.contains("MUSIC_U=;");
        }
        if ("qishui".equalsIgnoreCase(provider)) {
            return (cookie.contains("sessionid=") && !cookie.contains("sessionid=;"))
                || (cookie.contains("sessionid_ss=") && !cookie.contains("sessionid_ss=;"))
                || (cookie.contains("sid_tt=") && !cookie.contains("sid_tt=;"))
                || (cookie.contains("uid_tt=") && !cookie.contains("uid_tt=;"));
        }
        boolean hasKey = (cookie.contains("qm_keyst=") && !cookie.contains("qm_keyst=;"))
            || (cookie.contains("qqmusic_key=") && !cookie.contains("qqmusic_key=;"))
            || (cookie.contains("musickey=") && !cookie.contains("musickey=;"));
        boolean hasUin = cookie.contains("uin=") || cookie.contains("p_uin=") || cookie.contains("o_cookie=") || cookie.contains("wxuin=") || cookie.contains("euin=");
        return hasKey && hasUin;
    }
}
