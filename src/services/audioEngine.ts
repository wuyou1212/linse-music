import { buildProxiedArtworkUrl, buildProxiedMediaUrl, isNativeApp, LinseNative } from '@/services/httpBridge';
import type { MusicTrack, StreamResolution } from '@/types/music';

export interface PlaybackCallbacks {
  onTimeUpdate: (positionSec: number, durationSec: number) => void;
  onPlayStateChange: (isPlaying: boolean, isBuffering: boolean) => void;
  onEnded: () => void;
  onError: (message: string) => void;
  onNext: () => void;
  onPrev: () => void;
}

const EQ_FREQS = [60, 230, 910, 3600, 14000];

/**
 * 统一跨端音频引擎：
 * - Android Capacitor 端：调用原生 Media3 ExoPlayer + MediaSessionService（锁屏通知、后台播放、自定义 Referer 头、硬件 EQ）
 * - Web 桌面/移动端预览：HTML5 Audio + Web Audio API 5 段均衡器 + 实时频谱能量采样（驱动 Folia Smart Beat 节奏律动）
 */
class LinseAudioEngine {
  private audio: HTMLAudioElement;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private freqBins: Uint8Array<ArrayBuffer> | null = null;
  private callbacks: PlaybackCallbacks | null = null;
  private nativePollTimer: number | null = null;
  private lastNativeEnded = false;
  private lastReportedNativeError = '';
  private usingNativePlayer = false;
  private seekLockUntil = 0;
  private seekTargetSec = 0;
  private currentEqBands = [0, 0, 0, 0, 0];

  constructor() {
    this.audio = new Audio();
    this.audio.crossOrigin = 'anonymous';
    this.audio.preload = 'auto';

    this.audio.addEventListener('timeupdate', () => {
      if (!this.usingNativePlayer) {
        this.callbacks?.onTimeUpdate(
          this.audio.currentTime || 0,
          Number.isFinite(this.audio.duration) ? this.audio.duration : 0,
        );
      }
    });
    this.audio.addEventListener('playing', () => {
      if (!this.usingNativePlayer) this.callbacks?.onPlayStateChange(true, false);
    });
    this.audio.addEventListener('pause', () => {
      if (!this.usingNativePlayer) this.callbacks?.onPlayStateChange(false, false);
    });
    this.audio.addEventListener('waiting', () => {
      if (!this.usingNativePlayer) this.callbacks?.onPlayStateChange(!this.audio.paused, true);
    });
    this.audio.addEventListener('ended', () => {
      if (!this.usingNativePlayer) this.callbacks?.onEnded();
    });
    this.audio.addEventListener('error', () => {
      if (!this.usingNativePlayer) {
        const code = this.audio.error?.code;
        this.callbacks?.onError(`音频流解码失败（错误码 ${code || 'unknown'}）`);
      }
    });
  }

  public bindCallbacks(cb: PlaybackCallbacks): void {
    this.callbacks = cb;
    this.setupWebMediaSession();
  }

  private ensureWebAudioGraph(): void {
    if (isNativeApp() || this.audioCtx) return;
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.audioCtx = new Ctx();
      this.sourceNode = this.audioCtx.createMediaElementSource(this.audio);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.82;
      this.freqBins = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

      this.eqFilters = EQ_FREQS.map((freq, idx) => {
        const filter = this.audioCtx!.createBiquadFilter();
        filter.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
        filter.frequency.value = freq;
        filter.Q.value = 1.1;
        filter.gain.value = this.currentEqBands[idx] || 0;
        return filter;
      });

      let node: AudioNode = this.sourceNode;
      for (const f of this.eqFilters) {
        node.connect(f);
        node = f;
      }
      node.connect(this.analyser);
      this.analyser.connect(this.audioCtx.destination);
    } catch {
      // 某些受限环境下安全降级为普通 HTML5 Audio 播放
    }
  }

  private setupWebMediaSession(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', () => void this.resume());
      navigator.mediaSession.setActionHandler('pause', () => void this.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => this.callbacks?.onPrev());
      navigator.mediaSession.setActionHandler('nexttrack', () => this.callbacks?.onNext());
    } catch {
      // ignore
    }
  }

  private updateWebMediaMetadata(track: MusicTrack): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') {
      return;
    }
    try {
      const art = track.artworkUrl ? buildProxiedArtworkUrl(track.artworkUrl) : '/icon.png';
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album || 'Linse',
        artwork: [{ src: art, sizes: '512x512', type: 'image/png' }],
      });
    } catch {
      // ignore
    }
  }

  private startNativePolling(): void {
    if (this.nativePollTimer !== null) return;
    this.nativePollTimer = window.setInterval(() => {
      // 页面隐藏（锁屏/退至后台）时暂停桥接轮询，原生 ExoPlayer 照常播放且零 WebView 唤醒耗电
      if (!this.usingNativePlayer || document.hidden) return;
      void LinseNative.getPlaybackState()
        .then((st) => {
          if (!this.usingNativePlayer) return;
          const now = Date.now();
          const reportedPos = st.positionMs / 1000;
          const durSec = st.durationMs / 1000;
          const effectivePos =
            now < this.seekLockUntil && Math.abs(reportedPos - this.seekTargetSec) > 1.5
              ? this.seekTargetSec
              : reportedPos;
          this.callbacks?.onTimeUpdate(effectivePos, durSec);
          this.callbacks?.onPlayStateChange(st.isPlaying, st.buffering);
          if (st.error && st.error !== this.lastReportedNativeError) {
            this.lastReportedNativeError = st.error;
            this.callbacks?.onError(`原生解码异常：${st.error}`);
          } else if (!st.error) {
            this.lastReportedNativeError = '';
          }
          if (st.ended && !this.lastNativeEnded) {
            this.lastNativeEnded = true;
            this.callbacks?.onEnded();
          } else if (!st.ended) {
            this.lastNativeEnded = false;
          }
        })
        .catch(() => {
          // ignore
        });
    }, 320);
  }

  public async play(track: MusicTrack, stream: StreamResolution, volume: number, rate: number): Promise<void> {
    this.lastNativeEnded = false;
    this.lastReportedNativeError = '';
    this.seekLockUntil = 0;
    this.updateWebMediaMetadata(track);

    // 若是浏览器内存 blob: 地址（例如极少数 WebView 场景回退），走 HTML5 Audio 避免 ExoPlayer 无法读取 blob:
    const shouldUseNative = isNativeApp() && !stream.url.startsWith('blob:');
    this.usingNativePlayer = shouldUseNative;

    if (shouldUseNative) {
      this.audio.pause();
      this.callbacks?.onPlayStateChange(false, true);
      await LinseNative.playAudio({
        url: stream.url,
        title: track.title,
        artist: track.artist,
        album: track.album || '',
        artworkUrl: track.artworkUrl,
        headers: stream.headers,
        isLive: Boolean(track.isLive || stream.isLive),
      });
      await LinseNative.setVolume({ volume });
      await LinseNative.setPlaybackRate({ rate });
      this.startNativePolling();
      return;
    }

    if (isNativeApp()) {
      void LinseNative.pauseAudio().catch(() => {});
    }

    this.ensureWebAudioGraph();
    if (this.audioCtx?.state === 'suspended') {
      void this.audioCtx.resume();
    }

    const playUrl = stream.url.startsWith('blob:')
      ? stream.url
      : buildProxiedMediaUrl(stream.url, stream.headers);
    this.callbacks?.onPlayStateChange(false, true);
    this.audio.src = playUrl;
    this.audio.volume = Math.max(0, Math.min(1, volume));
    this.audio.playbackRate = rate;
    this.audio.load();
    await this.audio.play();
  }

  public async pause(): Promise<void> {
    if (this.usingNativePlayer) {
      await LinseNative.pauseAudio();
      return;
    }
    this.audio.pause();
  }

  public async resume(): Promise<void> {
    if (this.usingNativePlayer) {
      await LinseNative.resumeAudio();
      return;
    }
    if (this.audioCtx?.state === 'suspended') {
      void this.audioCtx.resume();
    }
    await this.audio.play();
  }

  public async seek(seconds: number): Promise<void> {
    const safeSec = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    if (this.usingNativePlayer) {
      this.seekTargetSec = safeSec;
      this.seekLockUntil = Date.now() + 950;
      await LinseNative.seekTo({ positionMs: Math.round(safeSec * 1000) });
      return;
    }
    if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
      this.audio.currentTime = Math.min(safeSec, Math.max(0, this.audio.duration - 0.1));
    } else {
      this.audio.currentTime = safeSec;
    }
  }

  public async setVolume(volume: number): Promise<void> {
    const clamped = Math.max(0, Math.min(1, volume));
    if (this.usingNativePlayer) {
      await LinseNative.setVolume({ volume: clamped });
      return;
    }
    this.audio.volume = clamped;
  }

  public async setPlaybackRate(rate: number): Promise<void> {
    if (this.usingNativePlayer) {
      await LinseNative.setPlaybackRate({ rate });
      return;
    }
    this.audio.playbackRate = rate;
  }

  public async setEqualizer(bands: number[]): Promise<void> {
    this.currentEqBands = bands.slice(0, 5);
    if (this.usingNativePlayer) {
      await LinseNative.setEqualizer({ bands: this.currentEqBands });
      return;
    }
    this.eqFilters.forEach((f, idx) => {
      f.gain.value = this.currentEqBands[idx] || 0;
    });
  }

  /**
   * 采样实时低频节拍能量（0..1），驱动 Folia Smart Beat 舞台光晕与 3D 专辑折射呼吸感
   */
  public sampleBeatEnergy(isPlaying: boolean): number {
    if (!isPlaying) return 0;
    if (this.analyser && this.freqBins) {
      this.analyser.getByteFrequencyData(this.freqBins);
      let sum = 0;
      const count = Math.min(12, this.freqBins.length);
      for (let i = 0; i < count; i += 1) {
        sum += this.freqBins[i];
      }
      const norm = sum / (count * 255);
      if (norm > 0.02) return Math.min(1, norm * 1.45);
    }
    // 原生播放器或静音流时的柔和拟真节拍呼吸
    const t = performance.now() / 1000;
    return 0.22 + 0.16 * Math.sin(t * 3.8) + 0.08 * Math.sin(t * 7.6);
  }
}

export const audioEngine = new LinseAudioEngine();
