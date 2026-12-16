package com.linse.music;

import android.content.Context;
import android.content.Intent;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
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
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Request;

/**
 * Linse 原生后台音频播放服务（Media3 ExoPlayer + MediaSessionService）
 * - 支持自定义 Referer / User-Agent / Cookie 请求头动态注入（适配 Bilibili DASH 与第三方音源）
 * - 支持系统锁屏与通知栏播控、音频焦点管理、耳机拔出自动暂停与 5 段硬件均衡器
 */
@OptIn(markerClass = UnstableApi.class)
public class LinsePlaybackService extends MediaSessionService {

    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static final Map<String, Map<String, String>> HEADER_REGISTRY = new ConcurrentHashMap<>();
    private static volatile Map<String, String> activeTrackHeaders = Collections.emptyMap();
    private static volatile String lastErrorMessage = null;

    private static volatile ExoPlayer sharedPlayer;
    private static volatile MediaSession sharedSession;
    private static volatile Equalizer sharedEqualizer;
    private static volatile float[] pendingEqBands = new float[]{0f, 0f, 0f, 0f, 0f};

    public static class PlaybackSnapshot {
        public final boolean isPlaying;
        public final long positionMs;
        public final long durationMs;
        public final boolean buffering;
        public final boolean ended;
        public final String error;

        public PlaybackSnapshot(
            boolean isPlaying,
            long positionMs,
            long durationMs,
            boolean buffering,
            boolean ended,
            @Nullable String error
        ) {
            this.isPlaying = isPlaying;
            this.positionMs = positionMs;
            this.durationMs = durationMs;
            this.buffering = buffering;
            this.ended = ended;
            this.error = error;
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
                    // 音频流发生 302 重定向或拖拽 Range 分段请求时，沿用当前曲目定制请求头（如 Bilibili Referer）
                    customHeaders = activeTrackHeaders;
                }
                Request.Builder builder = original.newBuilder();
                boolean hasUa = false;
                if (customHeaders != null) {
                    for (Map.Entry<String, String> entry : customHeaders.entrySet()) {
                        if (entry.getKey() != null && entry.getValue() != null) {
                            String k = entry.getKey();
                            // 绝不覆盖 ExoPlayer 自己发出的 Range / Host 头，保障拖动进度条正常分段续传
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

        // 必须用 DefaultDataSource.Factory 包装 OkHttp，才能同时原生播放 content:// 本地文件、file:// 与 http(s):// 网络流
        OkHttpDataSource.Factory httpDataSourceFactory = new OkHttpDataSource.Factory(streamClient);
        DefaultDataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(appCtx, httpDataSourceFactory);
        DefaultMediaSourceFactory mediaSourceFactory = new DefaultMediaSourceFactory(dataSourceFactory);

        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build();

        // 增大音频流缓冲窗口（20s~60s），避免移动网络波动时歌曲放到后半段被提前截断跳歌
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(20000, 60000, 1500, 3000)
            .build();

        ExoPlayer player = new ExoPlayer.Builder(appCtx)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(mediaSourceFactory)
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .build();

        player.addListener(new Player.Listener() {
            @Override
            public void onAudioSessionIdChanged(int audioSessionId) {
                attachEqualizer(audioSessionId);
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                lastErrorMessage = error.getErrorCodeName()
                    + (error.getMessage() != null ? (": " + error.getMessage()) : "");
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_READY) {
                    lastErrorMessage = null;
                }
            }
        });

        sharedPlayer = player;
        attachEqualizer(player.getAudioSessionId());
        return player;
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
        } catch (Throwable ignored) {
            // 部分模拟器或特定 ROM 不开放系统 EQ，静默忽略即可
        }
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
        } catch (Throwable ignored) {
            // ignore
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ExoPlayer player = ensurePlayer(this);
        if (sharedSession == null) {
            sharedSession = new MediaSession.Builder(this, player).build();
        }
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        if (sharedSession == null) {
            sharedSession = new MediaSession.Builder(this, ensurePlayer(this)).build();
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
        if (sharedSession != null) {
            sharedSession.release();
            sharedSession = null;
        }
        if (sharedEqualizer != null) {
            try {
                sharedEqualizer.release();
            } catch (Throwable ignored) {
            }
            sharedEqualizer = null;
        }
        if (sharedPlayer != null) {
            sharedPlayer.release();
            sharedPlayer = null;
        }
        super.onDestroy();
    }

    public static void playStream(
        Context context,
        String url,
        String title,
        String artist,
        String album,
        @Nullable String artworkUrl,
        @Nullable Map<String, String> headers
    ) {
        Map<String, String> safeHeaders = headers != null ? new HashMap<>(headers) : Collections.emptyMap();
        activeTrackHeaders = safeHeaders;
        lastErrorMessage = null;
        if (!safeHeaders.isEmpty()) {
            HEADER_REGISTRY.put(url, safeHeaders);
        }

        MAIN_HANDLER.post(() -> {
            try {
                Intent svcIntent = new Intent(context.getApplicationContext(), LinsePlaybackService.class);
                context.getApplicationContext().startService(svcIntent);
            } catch (Throwable ignored) {
            }

            ExoPlayer player = ensurePlayer(context);
            MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .setTitle(title != null ? title : "")
                .setArtist(artist != null ? artist : "")
                .setAlbumTitle(album != null ? album : "");
            if (artworkUrl != null && !artworkUrl.isEmpty()) {
                meta.setArtworkUri(Uri.parse(artworkUrl));
            }
            MediaItem item = new MediaItem.Builder()
                .setUri(Uri.parse(url))
                .setMediaMetadata(meta.build())
                .build();

            player.setMediaItem(item);
            player.prepare();
            player.play();
        });
    }

    public static void pause(Context context) {
        MAIN_HANDLER.post(() -> {
            if (sharedPlayer != null) sharedPlayer.pause();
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
            if (p == null) {
                callback.onSnapshot(new PlaybackSnapshot(false, 0L, 0L, false, false, null));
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
                    err
                )
            );
        });
    }

    public interface SnapshotCallback {
        void onSnapshot(PlaybackSnapshot snapshot);
    }
}
