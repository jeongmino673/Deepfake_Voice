/**
 * js/audio-visualizer.js
 * VOCAL FORENSICS — Web Audio 디코딩, 단색 파형 캔버스 렌더링 및 오디오 재생 제어
 */

import { UI_CONFIG } from './config.js';

export class AudioVisualizer {
  /**
   * @param {Object} options
   * @param {HTMLCanvasElement} options.canvas
   * @param {(currentSec: number, totalSec: number) => void} [options.onTimeUpdate]
   * @param {(isPlaying: boolean) => void} [options.onPlayStateChange]
   */
  constructor({ canvas, onTimeUpdate, onPlayStateChange }) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.onTimeUpdate = onTimeUpdate || (() => {});
    this.onPlayStateChange = onPlayStateChange || (() => {});

    this.audio = new Audio();
    this.audio.preload = 'auto';

    this.objectUrl = null;
    this.audioBuffer = null;
    this.channelData = null; // 모노 병합된 원본 PCM 샘플 데이터
    this.duration = 0;
    this.sampleRate = 0;
    this.isPlaying = false;
    this.rafId = null;

    this._bindEvents();
  }

  /**
   * 오디오 재생 상태 및 파형 캔버스 클릭 탐색(Seek) 이벤트 바인딩
   */
  _bindEvents() {
    this.audio.addEventListener('play', () => {
      this.isPlaying = true;
      this.onPlayStateChange(true);
      this._startRenderLoop();
    });

    this.audio.addEventListener('pause', () => {
      this.isPlaying = false;
      this.onPlayStateChange(false);
      this._stopRenderLoop();
      this.redraw();
    });

    this.audio.addEventListener('ended', () => {
      this.isPlaying = false;
      this.audio.currentTime = 0;
      this.onPlayStateChange(false);
      this.onTimeUpdate(0, this.duration);
      this._stopRenderLoop();
      this.redraw();
    });

    // 파형 캔버스 클릭 시 해당 지점으로 재생 위치 이동
    if (this.canvas) {
      this.canvas.addEventListener('click', (event) => {
        if (!this.duration || !this.channelData) return;

        const rect = this.canvas.getBoundingClientRect();
        if (rect.width <= 0) return;

        const ratio = Math.max(0, Math.min((event.clientX - rect.left) / rect.width, 1));
        const targetTime = ratio * this.duration;

        this.audio.currentTime = targetTime;
        this.onTimeUpdate(targetTime, this.duration);
        this.redraw();
      });
    }
  }

  /**
   * 음성 파일을 로드하고 Web Audio API로 디코딩해 파형 데이터를 추출합니다.
   * @param {File} file
   * @returns {Promise<{ duration: number, sampleRate: number }>}
   */
  async loadFile(file) {
    this.pause();
    this._revokeObjectUrl();

    // 재생용 Object URL 설정
    this.objectUrl = URL.createObjectURL(file);
    this.audio.src = this.objectUrl;
    this.audio.load();

    // 파형 시각화 및 제원(샘플레이트·길이) 추출용 PCM 디코딩
    const arrayBuffer = await file.arrayBuffer();
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const audioContext = new AudioCtx();

    try {
      const decodedBuffer = await audioContext.decodeAudioData(arrayBuffer);
      this.audioBuffer = decodedBuffer;
      this.duration = decodedBuffer.duration;
      this.sampleRate = decodedBuffer.sampleRate;
      this.channelData = this._extractMonoSamples(decodedBuffer);
    } finally {
      if (typeof audioContext.close === 'function') {
        await audioContext.close().catch(() => {});
      }
    }

    this.onTimeUpdate(0, this.duration);

    // DOM 표시 직후 레이아웃 폭이 확정된 다음 프레임에 파형 렌더링
    requestAnimationFrame(() => {
      this.redraw();
    });

    return {
      duration: this.duration,
      sampleRate: this.sampleRate,
    };
  }

  /**
   * 재생 / 일시정지 토글
   */
  async togglePlay() {
    if (!this.objectUrl) return;

    if (this.isPlaying) {
      this.pause();
    } else {
      try {
        await this.audio.play();
      } catch (err) {
        console.error('오디오 재생 시작 실패:', err);
      }
    }
  }

  /**
   * 오디오 일시정지
   */
  pause() {
    if (!this.audio.paused) {
      this.audio.pause();
    }
    this.isPlaying = false;
    this._stopRenderLoop();
  }

  /**
   * 현재 캔버스 크기(창 리사이즈 및 줌아웃 전환 이후 폭 포함)에 맞춰 파형을 다시 그립니다.
   */
  redraw() {
    if (!this.canvas || !this.ctx || !this.channelData) return;

    const rect = this.canvas.getBoundingClientRect();
    const cssWidth = Math.floor(rect.width);
    const cssHeight = Math.floor(rect.height);

    if (cssWidth <= 0 || cssHeight <= 0) return;

    // HiDPI(Retina) 환경에서 1px 선과 막대가 번지지 않도록 물리 픽셀 스케일링
    const dpr = window.devicePixelRatio || 1;
    const targetPixelWidth = Math.floor(cssWidth * dpr);
    const targetPixelHeight = Math.floor(cssHeight * dpr);

    if (this.canvas.width !== targetPixelWidth || this.canvas.height !== targetPixelHeight) {
      this.canvas.width = targetPixelWidth;
      this.canvas.height = targetPixelHeight;
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);

    const style = UI_CONFIG.WAVEFORM_STYLE;
    const centerY = cssHeight / 2;

    // 1. 배경 초기화
    ctx.fillStyle = style.BACKGROUND;
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    // 2. 중앙 기준선 (계측기 0dB 기준축)
    ctx.fillStyle = 'rgba(42, 54, 54, 0.14)';
    ctx.fillRect(0, Math.floor(centerY), cssWidth, 1);

    // 3. 현재 폭에 맞춘 파형 막대 개수 계산 및 피크 샘플링
    const barUnit = style.BAR_WIDTH + style.BAR_GAP;
    const barCount = Math.max(1, Math.floor(cssWidth / barUnit));
    const peaks = this._computeNormalizedPeaks(this.channelData, barCount);

    const progressRatio = this.duration > 0 ? this.audio.currentTime / this.duration : 0;
    const playheadX = Math.max(0, Math.min(progressRatio * cssWidth, cssWidth));
    const maxBarHeight = Math.max(4, cssHeight - 8);

    // 4. 대칭형 단색 파형 막대 렌더링
    for (let i = 0; i < barCount; i += 1) {
      const x = i * barUnit;
      const barHeight = Math.max(2, peaks[i] * maxBarHeight);
      const y = centerY - barHeight / 2;

      ctx.fillStyle = x <= playheadX ? style.BAR_PLAYED : style.BAR_INACTIVE;
      ctx.fillRect(x, Math.round(y), style.BAR_WIDTH, Math.round(barHeight));
    }

    // 5. 재생 중이거나 탐색 위치가 0보다 클 때 1px 수직 플레이헤드 표시
    if (progressRatio > 0 && progressRatio < 1) {
      ctx.fillStyle = style.PLAYHEAD;
      ctx.fillRect(Math.round(playheadX), 0, 1, cssHeight);
    }

    ctx.restore();
  }

  /**
   * 멀티 채널 오디오를 단일 모노 배열로 병합해 파형 정확도를 높입니다.
   * @param {AudioBuffer} audioBuffer
   * @returns {Float32Array}
   */
  _extractMonoSamples(audioBuffer) {
    const numChannels = audioBuffer.numberOfChannels;
    const length = audioBuffer.length;

    if (numChannels === 1) {
      return audioBuffer.getChannelData(0);
    }

    const mono = new Float32Array(length);
    for (let ch = 0; ch < numChannels; ch += 1) {
      const channel = audioBuffer.getChannelData(ch);
      for (let i = 0; i < length; i += 1) {
        mono[i] += channel[i] / numChannels;
      }
    }
    return mono;
  }

  /**
   * 캔버스 막대 수에 맞춰 구간별 최대 진폭을 계산하고 0~1 범위로 정규화합니다.
   * @param {Float32Array} samples
   * @param {number} barCount
   * @returns {Float32Array}
   */
  _computeNormalizedPeaks(samples, barCount) {
    const peaks = new Float32Array(barCount);
    const blockSize = Math.max(1, Math.floor(samples.length / barCount));
    // 긴 오디오에서도 연산이 지연되지 않도록 블록당 샘플링 간격 최적화
    const stride = Math.max(1, Math.floor(blockSize / 64));

    let globalMax = 0;

    for (let i = 0; i < barCount; i += 1) {
      const start = i * blockSize;
      const end = Math.min(start + blockSize, samples.length);
      let peak = 0;

      for (let j = start; j < end; j += stride) {
        const amp = Math.abs(samples[j]);
        if (amp > peak) peak = amp;
      }

      peaks[i] = peak;
      if (peak > globalMax) globalMax = peak;
    }

    if (globalMax > 0) {
      for (let i = 0; i < barCount; i += 1) {
        peaks[i] /= globalMax;
      }
    }

    return peaks;
  }

  /**
   * 재생 중 프레임 단위로 타임코드 및 플레이헤드 갱신
   */
  _startRenderLoop() {
    this._stopRenderLoop();

    const step = () => {
      if (!this.isPlaying) return;
      this.onTimeUpdate(this.audio.currentTime, this.duration);
      this.redraw();
      this.rafId = requestAnimationFrame(step);
    };

    this.rafId = requestAnimationFrame(step);
  }

  _stopRenderLoop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _revokeObjectUrl() {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }

  /**
   * 메모리 정리용 해제 메서드
   */
  destroy() {
    this.pause();
    this._revokeObjectUrl();
    this.audio.src = '';
    this.audioBuffer = null;
    this.channelData = null;
  }
}
