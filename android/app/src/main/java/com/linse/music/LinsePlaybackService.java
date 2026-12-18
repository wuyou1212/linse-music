package com.linse.music;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.CommandButton;
import androidx.media3.session.MediaNotification;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.MediaStyleNotificationHelper;

import com.google.common.collect.ImmutableList;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * Linse 原生后台音频播放与媒体会话服务（Media3 ExoPlayer + Foreground MediaSessionService）
 * 1. 前台常驻媒体通知栏：完整支持上一首 / 播放暂停 / 下一首 / 关闭，高清专辑封面与实时歌词同步
 * 2. 适配系统灵动岛 / 小米澎湃超级岛 / 锁屏卡片 / 蓝牙耳机线控
 * 3. 铁壁级息屏与后台自动切歌：启用 WAKE_MODE_NETWORK + PARTIAL_WAKE_LOCK + 原生预加载下一首无缝接力，
 *    即使锁屏后 WebView 被系统休眠冻结，歌曲播完仍可毫秒级自动切播下一首并同步状态
 */
@OptIn(markerClass = UnstableApi.class)
public class LinsePlaybackService extends MediaSessionService {

    public static final String CHANNEL_ID = "linse_media_playback";
    public static final int NOTIFICATION_ID = 10086;

    public static final String ACTION_PREV = "com.linse.music.ACTION_PREV";
    public static final String ACTION_TOGGLE = "com.linse.music.ACTION_TOGGLE";
    public static final String ACTION_NEXT = "com.linse.music.ACTION_NEXT";
    public static final String ACTION_STOP = "com.linse.music.ACTION_STOP";
    public static final String ACTION_SYNC_NOTIFICATION = "com.linse.music.ACTION_SYNC_NOTIFICATION";

    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static final ExecutorService ARTWORK_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Map<String, Map<String, String>> HEADER_REGISTRY = new ConcurrentHashMap<>();

    private static volatile Map<String, String> activeTrackHeaders = Collections.emptyMap();
    private static volatile String lastErrorMessage = null;

    private static volatile LinsePlaybackService serviceInstance;
    private static volatile ExoPlayer sharedPlayer;
    private static volatile ForwardingPlayer sharedSessionPlayer;
    private static volatile MediaSession sharedSession;
    private static volatile Equalizer sharedEqualizer;
    private static volatile float[] pendingEqBands = new float[]{0f, 0f, 0f, 0f, 0f};

    private static volatile TrackDescriptor activeTrack = null;
    private static final CopyOnWriteArrayList<TrackDescriptor> UPCOMING_QUEUE = new CopyOnWriteArrayList<>();
    private static volatile boolean repeatOneMode = false;
    private static volatile String currentLiveLyric = "";
    private static volatile Bitmap currentArtworkBitmap = null;
    private static volatile byte[] currentArtworkBytes = null;
    private static volatile String loadedArtworkUrl = null;
    private static volatile long playSerial = 0L;
    private static volatile long handledEndedSerial = -1L;

    private static volatile PlaybackEventListener eventListener;

    private static final OkHttpClient ARTWORK_CLIENT = new OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(12, TimeUnit.SECONDS)
        .build();

    public static class TrackDescriptor {
        public final String trackId;
        public final String url;
        public final String title;
        public final String artist;
        public final String album;
        @Nullable
        public final String artworkUrl;
        public final Map<String, String> headers;

        public TrackDescriptor(
            @Nullable String trackId,
            String url,
            @Nullable String title,
            @Nullable String artist,
            @Nullable String album,
            @Nullable String artworkUrl,
            @Nullable Map<String, String> headers
        ) {
            this.trackId = trackId != null ? trackId : "";
            this.url = url;
            this.title = title != null && !title.isEmpty() ? title : "Linse";
            this.artist = artist != null ? artist : "";
            this.album = album != null ? album : "";
            this.artworkUrl = artworkUrl;
            this.headers = headers != null ? new HashMap<>(headers) : Collections.emptyMap();
        }
    }

    public static class PlaybackSnapshot {
        public final boolean isPlaying;
        public final long positionMs;
        public final long durationMs;
        public final boolean buffering;
        public final boolean ended;
        public final String currentTrackId;
        public final String error;

        public PlaybackSnapshot(
            boolean isPlaying,
            long positionMs,
            long durationMs,
            boolean buffering,
            boolean ended,
            @Nullable String currentTrackId,
            @Nullable String error
        ) {
            this.isPlaying = isPlaying;
            this.positionMs = positionMs;
            this.durationMs = durationMs;
            this.buffering = buffering;
            this.ended = ended;
            this.currentTrackId = currentTrackId != null ? currentTrackId : "";
            this.error = error;
        }
    }

    public interface SnapshotCallback {
        void onSnapshot(PlaybackSnapshot snapshot);
    }

    public interface PlaybackEventListener {
        void onPlaybackEvent(String type, @Nullable String trackId);
    }

    public static void setEventListener(@Nullable PlaybackEventListener listener) {
        eventListener = listener;
    }

    private static void dispatchEvent(String type, @Nullable String trackId) {
        PlaybackEventListener listener = eventListener;
        if (listener != null) {
            MAIN_HANDLER.post(() -> {
                try {
                    listener.onPlaybackEvent(type, trackId);
                } catch (Throwable ignored) {}
            });
        }
    }

    /**
     * 为系统媒体中心、锁屏控件、澎湃超级岛与蓝牙耳机提供完整上一首 / 下一首指令支持的 ForwardingPlayer
     */
    private static class LinseForwardingPlayer extends ForwardingPlayer {
        private final Context appCtx;

        LinseForwardingPlayer(Context context, Player player) {
            super(player);
            this.appCtx = context.getApplicationContext();
        }

        @NonNull
        @Override
        public Commands getAvailableCommands() {
            return super.getAvailableCommands().buildUpon()
                .add(COMMAND_SEEK_TO_PREVIOUS)
                .add(COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                .add(COMMAND_SEEK_TO_NEXT)
                .add(COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                .build();
        }

        @Override
        public boolean isCommandAvailable(int command) {
            if (command == COMMAND_SEEK_TO_PREVIOUS
                || command == COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM
                || command == COMMAND_SEEK_TO_NEXT
                || command == COMMAND_SEEK_TO_NEXT_MEDIA_ITEM) {
                return true;
            }
            return super.isCommandAvailable(command);
        }

        @Override
        public boolean hasPreviousMediaItem() {
            return true;
        }

        @Override
        public boolean hasNextMediaItem() {
            return true;
        }

        @Override
        public void seekToNext() {
            handleExternalNextRequest(appCtx);
        }

        @Override
        public void seekToNextMediaItem() {
            handleExternalNextRequest(appCtx);
        }

        @Override
        public void seekToPrevious() {
            dispatchEvent("prev", activeTrack != null ? activeTrack.trackId : null);
        }

        @Override
        public void seekToPreviousMediaItem() {
            dispatchEvent("prev", activeTrack != null ? activeTrack.trackId : null);
        }
    }

    private static @Nullable TrackDescriptor pollNextUpcoming() {
        synchronized (UPCOMING_QUEUE) {
            if (UPCOMING_QUEUE.isEmpty()) return null;
            return UPCOMING_QUEUE.remove(0);
        }
    }

    public static boolean isPlaybackActive() {
        ExoPlayer p = sharedPlayer;
        if (p == null) return activeTrack != null;
        return p.isPlaying() || p.getPlayWhenReady() || activeTrack != null;
    }

    private static void handleExternalNextRequest(Context context) {
        TrackDescriptor next = pollNextUpcoming();
        if (next != null) {
            startTrackInternal(context, next, true);
            dispatchEvent("autoAdvanced", next.trackId);
        } else {
            dispatchEvent("next", activeTrack != null ? activeTrack.trackId : null);
        }
    }

    private static synchronized ExoPlayer ensurePlayer(Context context) {
        if (sharedPlayer != null) {
            return sharedPlayer;
        }
        Context appCtx = context.getApplicationContext();

        OkHttpClient streamClient = new OkHttpClient.Builder()
            .followRedirects(true)
            .followSslRedirects(true)
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .addInterceptor(chain -> {
                Request original = chain.request();
                String urlKey = original.url().toString();
                Map<String, String> customHeaders = HEADER_REGISTRY.get(urlKey);
                if (customHeaders == null || customHeaders.isEmpty()) {
                    customHeaders = activeTrackHeaders;
                }
                Request.Builder builder = original.newBuilder();
                boolean hasUa = false;
                if (customHeaders != null) {
                    for (Map.Entry<String, String> entry : customHeaders.entrySet()) {
                        if (entry.getKey() != null && entry.getValue() != null) {
                            String k = entry.getKey();
                            if ("range".equalsIgnoreCase(k) || "host".equalsIgnoreCase(k)) continue;
                            if ("user-agent".equalsIgnoreCase(k)) hasUa = true;
                            builder.header(k, entry.getValue());
                        }
                    }
                }
                if (!hasUa) {
                    builder.header(
                        "User-Agent",
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                    );
                }
                return chain.proceed(builder.build());
            })
            .build();

        OkHttpDataSource.Factory httpDataSourceFactory = new OkHttpDataSource.Factory(streamClient);
        DefaultDataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(appCtx, httpDataSourceFactory);
        DefaultMediaSourceFactory mediaSourceFactory = new DefaultMediaSourceFactory(dataSourceFactory);

        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build();

        // 极速起播缓冲：首帧仅需 500ms 即可出声，最大保留 50s 长缓冲保障移动网络不断流
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(15000, 50000, 500, 1200)
            .build();

        ExoPlayer player = new ExoPlayer.Builder(appCtx)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(mediaSourceFactory)
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .build();

        // 息屏状态下自动持有网络与 CPU 唤醒锁，保障连续播放与流式续传不掉线
        player.setWakeMode(C.WAKE_MODE_NETWORK);

        player.addListener(new Player.Listener() {
            @Override
            public void onAudioSessionIdChanged(int audioSessionId) {
                attachEqualizer(audioSessionId);
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                lastErrorMessage = error.getErrorCodeName()
                    + (error.getMessage() != null ? (": " + error.getMessage()) : "");
                refreshNotificationIfRunning(appCtx);
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                refreshNotificationIfRunning(appCtx);
                dispatchEvent(isPlaying ? "play" : "pause", activeTrack != null ? activeTrack.trackId : null);
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_READY) {
                    lastErrorMessage = null;
                    refreshNotificationIfRunning(appCtx);
                } else if (playbackState == Player.STATE_ENDED) {
                    handleNativeTrackEnded(appCtx, player);
                }
            }
        });

        sharedPlayer = player;
        sharedSessionPlayer = new LinseForwardingPlayer(appCtx, player);
        attachEqualizer(player.getAudioSessionId());
        return player;
    }

    /** 歌曲播放结束时的双保险自动切歌逻辑（亮屏与息屏锁屏均 100% 触发） */
    private static void handleNativeTrackEnded(Context appCtx, ExoPlayer player) {
        final long currentSerial = playSerial;
        if (handledEndedSerial == currentSerial) return;
        handledEndedSerial = currentSerial;

        PowerManager.WakeLock wakeLock = null;
        try {
            PowerManager pm = (PowerManager) appCtx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Linse:AutoNextLock");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(12_000L);
            }
        } catch (Throwable ignored) {}

        try {
            if (repeatOneMode) {
                handledEndedSerial = -1L;
                player.seekTo(0L);
                player.play();
                refreshNotificationIfRunning(appCtx);
                return;
            }

            TrackDescriptor next = pollNextUpcoming();
            if (next != null) {
                startTrackInternal(appCtx, next, true);
                dispatchEvent("autoAdvanced", next.trackId);
                return;
            }

            // 队列暂无预存流时立刻推送原生 ended 事件通知前端切歌
            dispatchEvent("ended", activeTrack != null ? activeTrack.trackId : null);
        } finally {
            final PowerManager.WakeLock finalLock = wakeLock;
            if (finalLock != null) {
                MAIN_HANDLER.postDelayed(() -> {
                    try {
                        if (finalLock.isHeld()) finalLock.release();
                    } catch (Throwable ignored) {}
                }, 4000L);
            }
        }
    }

    private static void attachEqualizer(int sessionId) {
        if (sessionId == C.AUDIO_SESSION_ID_UNSET || sessionId <= 0) return;
        try {
            if (sharedEqualizer != null) {
                sharedEqualizer.release();
                sharedEqualizer = null;
            }
            Equalizer eq = new Equalizer(0, sessionId);
            eq.setEnabled(true);
            sharedEqualizer = eq;
            applyEqualizerLevels(pendingEqBands);
        } catch (Throwable ignored) {}
    }

    private static void applyEqualizerLevels(float[] bands) {
        Equalizer eq = sharedEqualizer;
        if (eq == null || bands == null) return;
        try {
            short numBands = eq.getNumberOfBands();
            short[] range = eq.getBandLevelRange();
            if (range == null || range.length < 2) return;
            short minLevel = range[0];
            short maxLevel = range[1];
            int count = Math.min(numBands, bands.length);
            for (int i = 0; i < count; i++) {
                int mb = Math.round(bands[i] * 100f);
                short clamped = (short) Math.max(minLevel, Math.min(maxLevel, mb));
                eq.setBandLevel((short) i, clamped);
            }
        } catch (Throwable ignored) {}
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "Linse 音乐播控",
                    NotificationManager.IMPORTANCE_LOW
                );
                ch.setDescription("显示当前播放曲目、实时歌词与通知栏/超级岛播控按钮");
                ch.setShowBadge(false);
                ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                ch.setSound(null, null);
                ch.enableVibration(false);
                nm.createNotificationChannel(ch);
            }
        }
    }

    private PendingIntent createServiceActionPendingIntent(String action, int requestCode) {
        Intent intent = new Intent(this, LinsePlaybackService.class);
        intent.setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getService(this, requestCode, intent, flags);
    }

    private PendingIntent createOpenAppPendingIntent() {
        Intent launch = new Intent(this, MainActivity.class);
        launch.setAction(Intent.ACTION_MAIN);
        launch.addCategory(Intent.CATEGORY_LAUNCHER);
        launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(this, 100, launch, flags);
    }

    private Notification buildMediaNotification() {
        ensureNotificationChannel();
        TrackDescriptor track = activeTrack;
        String title = track != null ? track.title : "Linse 空间音乐";
        String artist = track != null && !track.artist.isEmpty() ? track.artist : "阿良木";
        boolean playing = sharedPlayer != null && (sharedPlayer.isPlaying() || sharedPlayer.getPlayWhenReady());
        String lyric = currentLiveLyric;

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_linse)
            .setContentTitle(title)
            .setContentText(lyric != null && !lyric.isEmpty() ? lyric : artist)
            .setSubText(lyric != null && !lyric.isEmpty() ? artist : (track != null && !track.album.isEmpty() ? track.album : "Linse"))
            .setContentIntent(createOpenAppPendingIntent())
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(playing)
            .addAction(
                android.R.drawable.ic_media_previous,
                "上一首",
                createServiceActionPendingIntent(ACTION_PREV, 201)
            )
            .addAction(
                playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                playing ? "暂停" : "播放",
                createServiceActionPendingIntent(ACTION_TOGGLE, 202)
            )
            .addAction(
                android.R.drawable.ic_media_next,
                "下一首",
                createServiceActionPendingIntent(ACTION_NEXT, 203)
            )
            .addAction(
                android.R.drawable.ic_menu_close_clear_cancel,
                "关闭",
                createServiceActionPendingIntent(ACTION_STOP, 204)
            );

        if (currentArtworkBitmap != null && !currentArtworkBitmap.isRecycled()) {
            builder.setLargeIcon(currentArtworkBitmap);
        }

        if (lyric != null && !lyric.isEmpty()) {
            builder.setTicker(lyric);
        }

        // 绑定标准 Media3 MediaStyle（小米澎湃超级岛 / 锁屏媒体卡片 / 实况窗核心识别标准）
        if (sharedSession != null) {
            builder.setStyle(
                new MediaStyleNotificationHelper.MediaStyle(sharedSession)
                    .setShowActionsInCompactView(0, 1, 2)
            );
        }

        // 附带 Android 16 实况灵动胶囊建议标记（向后完全兼容低版本）
        Bundle extras = new Bundle();
        extras.putBoolean("android.requestPromotedOngoing", true);
        builder.addExtras(extras);

        return builder.build();
    }

    private void promoteOrUpdateForegroundNotification() {
        try {
            Notification notification = buildMediaNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Throwable ignored) {
            try {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.notify(NOTIFICATION_ID, buildMediaNotification());
                }
            } catch (Throwable ignored2) {}
        }
    }

    private static void refreshNotificationIfRunning(Context context) {
        MAIN_HANDLER.post(() -> {
            LinsePlaybackService svc = serviceInstance;
            if (svc != null && activeTrack != null) {
                svc.promoteOrUpdateForegroundNotification();
            }
        });
    }

    private static void loadArtworkAsync(Context appCtx, @Nullable String artworkUrl, long expectedSerial) {
        if (artworkUrl == null || artworkUrl.trim().isEmpty()) {
            currentArtworkBitmap = null;
            currentArtworkBytes = null;
            loadedArtworkUrl = null;
            refreshNotificationIfRunning(appCtx);
            return;
        }
        final String cleanUrl = artworkUrl.startsWith("//")
            ? ("https:" + artworkUrl)
            : artworkUrl.replaceFirst("^http://", "https://");
        if (cleanUrl.equals(loadedArtworkUrl) && currentArtworkBitmap != null) {
            applyArtworkBytesToActiveMediaItem(currentArtworkBytes);
            refreshNotificationIfRunning(appCtx);
            return;
        }

        ARTWORK_EXECUTOR.execute(() -> {
            try {
                Request.Builder rb = new Request.Builder()
                    .url(cleanUrl)
                    .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");
                if (cleanUrl.contains("hdslb.com") || cleanUrl.contains("bilibili")) {
                    rb.header("Referer", "https://www.bilibili.com/");
                } else if (cleanUrl.contains("qq.com") || cleanUrl.contains("gtimg.cn")) {
                    rb.header("Referer", "https://y.qq.com/");
                } else if (cleanUrl.contains("126.net") || cleanUrl.contains("163.com")) {
                    rb.header("Referer", "https://music.163.com/");
                }
                try (Response resp = ARTWORK_CLIENT.newCall(rb.build()).execute()) {
                    if (!resp.isSuccessful() || resp.body() == null) return;
                    byte[] raw = resp.body().bytes();
                    if (raw.length == 0 || playSerial != expectedSerial) return;

                    BitmapFactory.Options opts = new BitmapFactory.Options();
                    opts.inJustDecodeBounds = true;
                    BitmapFactory.decodeByteArray(raw, 0, raw.length, opts);
                    int maxDim = Math.max(opts.outWidth, opts.outHeight);
                    int sample = 1;
                    while (maxDim / sample > 320) sample *= 2;
                    opts.inJustDecodeBounds = false;
                    opts.inSampleSize = sample;
                    Bitmap decoded = BitmapFactory.decodeByteArray(raw, 0, raw.length, opts);
                    if (decoded == null || playSerial != expectedSerial) return;

                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    decoded.compress(Bitmap.CompressFormat.JPEG, 86, baos);
                    byte[] jpegBytes = baos.toByteArray();

                    MAIN_HANDLER.post(() -> {
                        if (playSerial != expectedSerial) return;
                        currentArtworkBitmap = decoded;
                        currentArtworkBytes = jpegBytes;
                        loadedArtworkUrl = cleanUrl;
                        applyArtworkBytesToActiveMediaItem(jpegBytes);
                        refreshNotificationIfRunning(appCtx);
                    });
                }
            } catch (Throwable ignored) {}
        });
    }

    /** 将真实封面位图字节同步更新进 MediaSession 当前 MediaItem，确保锁屏和澎湃超级岛立刻展示高清专辑图 */
    private static void applyArtworkBytesToActiveMediaItem(@Nullable byte[] jpegBytes) {
        ExoPlayer p = sharedPlayer;
        if (p == null || jpegBytes == null || jpegBytes.length == 0) return;
        try {
            if (p.getMediaItemCount() > 0) {
                MediaItem cur = p.getCurrentMediaItem();
                if (cur != null) {
                    MediaMetadata updatedMeta = cur.mediaMetadata.buildUpon()
                        .setArtworkData(jpegBytes, MediaMetadata.PICTURE_TYPE_FRONT_COVER)
                        .build();
                    MediaItem updated = cur.buildUpon().setMediaMetadata(updatedMeta).build();
                    p.replaceMediaItem(p.getCurrentMediaItemIndex(), updated);
                }
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        serviceInstance = this;
        ensureNotificationChannel();
        ensurePlayer(this);
        if (sharedSession == null) {
            sharedSession = new MediaSession.Builder(this, sharedSessionPlayer)
                .setSessionActivity(createOpenAppPendingIntent())
                .build();
        }
        // 使用我们自定义的唯一通知提供者，彻底消除重复通知并保留完整 MediaStyle + 实时歌词
        setMediaNotificationProvider(new MediaNotification.Provider() {
            @NonNull
            @Override
            public MediaNotification createNotification(
                @NonNull MediaSession mediaSession,
                @NonNull ImmutableList<CommandButton> customLayout,
                @NonNull MediaNotification.ActionFactory actionFactory,
                @NonNull Callback onNotificationChangedCallback
            ) {
                return new MediaNotification(NOTIFICATION_ID, buildMediaNotification());
            }

            @Override
            public boolean handleCustomCommand(
                @NonNull MediaSession session,
                @NonNull String action,
                @NonNull Bundle extras
            ) {
                return false;
            }
        });
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        super.onStartCommand(intent, flags, startId);
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_PREV.equals(action)) {
            promoteOrUpdateForegroundNotification();
            dispatchEvent("prev", activeTrack != null ? activeTrack.trackId : null);
        } else if (ACTION_NEXT.equals(action)) {
            promoteOrUpdateForegroundNotification();
            handleExternalNextRequest(this);
        } else if (ACTION_TOGGLE.equals(action)) {
            ExoPlayer p = sharedPlayer;
            if (p != null) {
                if (p.isPlaying()) {
                    p.pause();
                } else {
                    if (p.getPlaybackState() == Player.STATE_IDLE) p.prepare();
                    p.play();
                }
            }
            promoteOrUpdateForegroundNotification();
        } else if (ACTION_STOP.equals(action)) {
            if (sharedPlayer != null) {
                sharedPlayer.pause();
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
            stopSelf();
            return START_NOT_STICKY;
        } else {
            promoteOrUpdateForegroundNotification();
        }
        return START_STICKY;
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        if (sharedSession == null) {
            ensurePlayer(this);
            sharedSession = new MediaSession.Builder(this, sharedSessionPlayer)
                .setSessionActivity(createOpenAppPendingIntent())
                .build();
        }
        return sharedSession;
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        ExoPlayer player = sharedPlayer;
        if (player == null || !player.getPlayWhenReady() || player.getMediaItemCount() == 0) {
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        serviceInstance = null;
        if (sharedSession != null) {
            sharedSession.release();
            sharedSession = null;
        }
        if (sharedEqualizer != null) {
            try {
                sharedEqualizer.release();
            } catch (Throwable ignored) {}
            sharedEqualizer = null;
        }
        if (sharedPlayer != null) {
            sharedPlayer.release();
            sharedPlayer = null;
            sharedSessionPlayer = null;
        }
        super.onDestroy();
    }

    private static void startTrackInternal(Context context, TrackDescriptor descriptor, boolean keepServiceForeground) {
        Context appCtx = context.getApplicationContext();
        activeTrack = descriptor;
        activeTrackHeaders = descriptor.headers;
        lastErrorMessage = null;
        currentLiveLyric = "";
        if (!descriptor.headers.isEmpty()) {
            HEADER_REGISTRY.put(descriptor.url, descriptor.headers);
        }

        final long serial = ++playSerial;
        handledEndedSerial = -1L;

        MAIN_HANDLER.post(() -> {
            ExoPlayer player = ensurePlayer(appCtx);

            MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .setTitle(descriptor.title)
                .setArtist(descriptor.artist)
                .setAlbumTitle(descriptor.album);
            if (descriptor.artworkUrl != null && !descriptor.artworkUrl.isEmpty()) {
                meta.setArtworkUri(Uri.parse(descriptor.artworkUrl));
            }
            MediaItem item = new MediaItem.Builder()
                .setMediaId(descriptor.trackId)
                .setUri(Uri.parse(descriptor.url))
                .setMediaMetadata(meta.build())
                .build();

            player.setMediaItem(item);
            player.prepare();
            player.play();

            if (keepServiceForeground) {
                try {
                    Intent svcIntent = new Intent(appCtx, LinsePlaybackService.class);
                    svcIntent.setAction(ACTION_SYNC_NOTIFICATION);
                    ContextCompat.startForegroundService(appCtx, svcIntent);
                } catch (Throwable ignored) {
                    try {
                        Intent fallback = new Intent(appCtx, LinsePlaybackService.class);
                        appCtx.startService(fallback);
                    } catch (Throwable ignored2) {}
                }
            }
            refreshNotificationIfRunning(appCtx);
            loadArtworkAsync(appCtx, descriptor.artworkUrl, serial);
        });
    }

    public static void playStream(
        Context context,
        @Nullable String trackId,
        String url,
        String title,
        String artist,
        String album,
        @Nullable String artworkUrl,
        @Nullable Map<String, String> headers
    ) {
        synchronized (UPCOMING_QUEUE) {
            // 如果即将播放的正好是队列头部，顺手弹出，保留队列中后续已预加载曲目
            if (!UPCOMING_QUEUE.isEmpty() && trackId != null && trackId.equals(UPCOMING_QUEUE.get(0).trackId)) {
                UPCOMING_QUEUE.remove(0);
            }
        }
        TrackDescriptor desc = new TrackDescriptor(trackId, url, title, artist, album, artworkUrl, headers);
        startTrackInternal(context, desc, true);
    }

    /** 批量同步待播原生队列（支持连续预存多首已解析流或全部离线缓存歌曲，后台/息屏无限连播绝不中断） */
    public static void setUpcomingQueue(List<TrackDescriptor> tracks) {
        synchronized (UPCOMING_QUEUE) {
            UPCOMING_QUEUE.clear();
            if (tracks != null) {
                for (TrackDescriptor desc : tracks) {
                    if (desc == null || desc.url == null || desc.url.trim().isEmpty()) continue;
                    if (!desc.headers.isEmpty()) {
                        HEADER_REGISTRY.put(desc.url, desc.headers);
                    }
                    UPCOMING_QUEUE.add(desc);
                }
            }
        }
    }

    /** 预存单首下一曲（若已在队列中则移至队首，兼容旧调用） */
    public static void preloadNext(
        @Nullable String trackId,
        String url,
        String title,
        String artist,
        String album,
        @Nullable String artworkUrl,
        @Nullable Map<String, String> headers
    ) {
        if (url == null || url.trim().isEmpty()) {
            return;
        }
        TrackDescriptor desc = new TrackDescriptor(trackId, url, title, artist, album, artworkUrl, headers);
        if (!desc.headers.isEmpty()) {
            HEADER_REGISTRY.put(desc.url, desc.headers);
        }
        synchronized (UPCOMING_QUEUE) {
            List<TrackDescriptor> filtered = new ArrayList<>();
            filtered.add(desc);
            for (TrackDescriptor existing : UPCOMING_QUEUE) {
                if (existing != null && !existing.trackId.equals(desc.trackId)) {
                    filtered.add(existing);
                }
            }
            UPCOMING_QUEUE.clear();
            UPCOMING_QUEUE.addAll(filtered);
        }
    }

    public static void clearPreloadedNext() {
        synchronized (UPCOMING_QUEUE) {
            UPCOMING_QUEUE.clear();
        }
    }

    public static void setRepeatOneMode(boolean enabled) {
        repeatOneMode = enabled;
    }

    /** 实时更新当前播放歌词到系统通知栏与澎湃超级岛（仅在文本变更时刷新，极低耗电） */
    public static void updateLiveLyric(Context context, @Nullable String lyric) {
        String clean = lyric != null ? lyric.trim() : "";
        if (clean.equals(currentLiveLyric)) return;
        currentLiveLyric = clean;
        refreshNotificationIfRunning(context.getApplicationContext());
    }

    public static void pause(Context context) {
        MAIN_HANDLER.post(() -> {
            if (sharedPlayer != null) sharedPlayer.pause();
            refreshNotificationIfRunning(context.getApplicationContext());
        });
    }

    public static void resume(Context context) {
        MAIN_HANDLER.post(() -> {
            if (sharedPlayer != null) {
                if (sharedPlayer.getPlaybackState() == Player.STATE_IDLE) {
                    sharedPlayer.prepare();
                }
                sharedPlayer.play();
            }
            if (activeTrack != null) {
                try {
                    Intent svcIntent = new Intent(context.getApplicationContext(), LinsePlaybackService.class);
                    svcIntent.setAction(ACTION_SYNC_NOTIFICATION);
                    ContextCompat.startForegroundService(context.getApplicationContext(), svcIntent);
                } catch (Throwable ignored) {}
            }
            refreshNotificationIfRunning(context.getApplicationContext());
        });
    }

    public static void seekTo(Context context, long positionMs) {
        MAIN_HANDLER.post(() -> {
            ExoPlayer p = sharedPlayer;
            if (p == null) return;
            long safePos = Math.max(0L, positionMs);
            long dur = p.getDuration();
            if (dur != C.TIME_UNSET && dur > 500L) {
                safePos = Math.min(safePos, Math.max(0L, dur - 200L));
            }
            boolean shouldPlay = p.getPlayWhenReady() || p.isPlaying();
            int state = p.getPlaybackState();
            if (state == Player.STATE_IDLE) {
                p.prepare();
            }
            handledEndedSerial = -1L;
            p.seekTo(safePos);
            if (shouldPlay) {
                p.play();
            }
        });
    }

    public static void setPlaybackRate(Context context, float rate) {
        MAIN_HANDLER.post(() -> {
            if (sharedPlayer != null) {
                float safe = Math.max(0.5f, Math.min(2.5f, rate));
                sharedPlayer.setPlaybackParameters(new PlaybackParameters(safe));
            }
        });
    }

    public static void setVolume(Context context, float volume) {
        MAIN_HANDLER.post(() -> {
            if (sharedPlayer != null) {
                sharedPlayer.setVolume(Math.max(0f, Math.min(1f, volume)));
            }
        });
    }

    public static void setEqualizerBands(float[] bands) {
        pendingEqBands = bands;
        MAIN_HANDLER.post(() -> applyEqualizerLevels(bands));
    }

    public static void readSnapshot(SnapshotCallback callback) {
        MAIN_HANDLER.post(() -> {
            ExoPlayer p = sharedPlayer;
            String curId = activeTrack != null ? activeTrack.trackId : "";
            if (p == null) {
                callback.onSnapshot(new PlaybackSnapshot(false, 0L, 0L, false, false, curId, null));
                return;
            }
            int state = p.getPlaybackState();
            long dur = p.getDuration();
            String err = lastErrorMessage;
            callback.onSnapshot(
                new PlaybackSnapshot(
                    p.isPlaying(),
                    Math.max(0L, p.getCurrentPosition()),
                    dur == C.TIME_UNSET ? 0L : Math.max(0L, dur),
                    state == Player.STATE_BUFFERING,
                    state == Player.STATE_ENDED,
                    curId,
                    err
                )
            );
        });
    }
}
