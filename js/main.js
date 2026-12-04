/**
 * js/main.js
 * VOCAL FORENSICS — 메인 애플리케이션 컨트롤러
 *
 * 상태 흐름(data-stage):
 * 1) idle      : 시작 화면 (중앙 AUDIO SPECIMEN 및 '+' 드롭존만 표시)
 * 2) ready     : 파일 업로드 후 (파일명, 파형, ANALYZE SPECIMEN 버튼 표시)
 * 3) analyzing : API 추론 중 (2번 화면 유지 + 인라인 로딩 표시)
 * 4) result    : 분석 완료 (줌아웃 전환 후 좌·우 2단 전체 레이아웃 표시)
 */

import { AUDIO_CONFIG, UI_CONFIG } from './config.js';
import { checkApiHealth, analyzeAudioSpecimen } from './api.js';
import { AudioVisualizer } from './audio-visualizer.js';
import { transitionToResultStage } from './transition.js';

// DOM 요소 참조
const elements = {
  apiStatusText: document.getElementById('api-status-text'),
  workspace: document.getElementById('workspace'),
  specimenPanel: document.getElementById('specimen-panel'),
  metadataPanel: document.getElementById('metadata-panel'),
  rightColumn: document.querySelector('.column-right'),

  fileInput: document.getElementById('audio-file-input'),
  dropzone: document.getElementById('upload-dropzone'),
  dropzonePlus: document.getElementById('dropzone-plus'),
  dropzoneFilename: document.getElementById('dropzone-filename'),

  specimenControls: document.getElementById('specimen-controls'),
  playToggleBtn: document.getElementById('play-toggle-btn'),
  playGlyph: document.querySelector('#play-toggle-btn .play-glyph'),
  waveformCanvas: document.getElementById('waveform-canvas'),
  timecodeDisplay: document.getElementById('timecode-display'),
  analyzeBtn: document.getElementById('analyze-btn'),

  loadingIndicator: document.getElementById('loading-indicator'),
  loadingBar: document.getElementById('loading-bar'),
  loadingStatusText: document.getElementById('loading-status-text'),

  metaSampleRate: document.getElementById('meta-sample-rate'),
  metaBitDepth: document.getElementById('meta-bit-depth'),
  metaFftWindow: document.getElementById('meta-fft-window'),
  metaMelBands: document.getElementById('meta-mel-bands'),

  spectrogramViewport: document.getElementById('spectrogram-viewport'),
  spectrogramImage: document.getElementById('spectrogram-image'),
  crosshairX: document.getElementById('spectrogram-crosshair-x'),
  crosshairY: document.getElementById('spectrogram-crosshair-y'),
  spectrogramReadout: document.getElementById('spectrogram-readout'),
  axisXTicks: document.getElementById('axis-x-ticks'),

  verdictPanel: document.getElementById('verdict-panel'),
  verdictHeadline: document.getElementById('verdict-headline'),
  probSyntheticValue: document.getElementById('prob-synthetic-value'),
  probRealValue: document.getElementById('prob-real-value'),
  probabilityBarFill: document.getElementById('probability-bar-fill'),
  summaryNoteLeft: document.getElementById('summary-note-left'),
  summaryNoteRight: document.getElementById('summary-note-right'),
};

// 애플리케이션 내부 상태
const state = {
  stage: 'idle',          // 'idle' | 'ready' | 'analyzing' | 'result'
  selectedFile: null,
  audioDuration: 0,       // 초 단위 (스펙트로그램 X축 눈금 및 십자선 계산용)
  localSampleRate: null,  // 브라우저 디코딩 시 추출된 샘플레이트(Hz)
  loadingTimerId: null,
  hasResultRendered: false,
};

// 단색 오디오 파형 및 재생 컨트롤러 인스턴스
const visualizer = new AudioVisualizer({
  canvas: elements.waveformCanvas,
  onTimeUpdate: (currentSec, totalSec) => {
    elements.timecodeDisplay.textContent = `${formatTimecode(currentSec)} / ${formatTimecode(totalSec)}`;
  },
  onPlayStateChange: (isPlaying) => {
    elements.playToggleBtn.dataset.playing = String(isPlaying);
    elements.playToggleBtn.setAttribute('aria-label', isPlaying ? '오디오 일시정지' : '오디오 재생');
    elements.playGlyph.textContent = isPlaying ? '❚❚' : '▶';
  },
});

/* -------------------------------------------------------------------------- */
/* 1. 초기화                                                                   */
/* -------------------------------------------------------------------------- */

function init() {
  bindUploadEvents();
  bindAudioEvents();
  bindAnalyzeEvent();
  bindSpectrogramCrosshair();
  verifyBackendConnection();
}

async function verifyBackendConnection() {
  setApiStatus('checking', 'CHECKING');
  const health = await checkApiHealth();

  if (health.connected) {
    setApiStatus('connected', health.isMock ? 'MOCK MODE' : 'CONNECTED');
  } else {
    setApiStatus('offline', 'OFFLINE');
  }
}

function setApiStatus(statusKey, label) {
  elements.apiStatusText.dataset.status = statusKey;
  elements.apiStatusText.textContent = label;
}

/* -------------------------------------------------------------------------- */
/* 2. 파일 업로드 및 드래그 앤 드롭                                             */
/* -------------------------------------------------------------------------- */

function bindUploadEvents() {
  const { dropzone, fileInput } = elements;

  dropzone.addEventListener('click', () => {
    if (state.stage === 'analyzing') return;
    fileInput.click();
  });

  dropzone.addEventListener('keydown', (event) => {
    if (state.stage === 'analyzing') return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    if (file) {
      handleFileSelected(file);
    }
    // 동일 파일 재선택 허용
    fileInput.value = '';
  });

  ['dragenter', 'dragover'].forEach((eventName) => {
    dropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      if (state.stage === 'analyzing') return;
      dropzone.classList.add('is-dragover');
    });
  });

  ['dragleave', 'drop'].forEach((eventName) => {
    dropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropzone.classList.remove('is-dragover');
    });
  });

  dropzone.addEventListener('drop', (event) => {
    if (state.stage === 'analyzing') return;
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      handleFileSelected(file);
    }
  });
}

function validateAudioFile(file) {
  const lowerName = file.name.toLowerCase();
  const hasAllowedExt = AUDIO_CONFIG.ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  const isAudioMime = file.type.startsWith('audio/');

  if (!hasAllowedExt && !isAudioMime) {
    return `지원하지 않는 파일 형식입니다. (${AUDIO_CONFIG.ALLOWED_EXTENSIONS.join(', ')})`;
  }

  const maxBytes = AUDIO_CONFIG.MAX_FILE_SIZE_MB * 1024 * 1024;
  if (file.size > maxBytes) {
    return `파일 용량이 ${AUDIO_CONFIG.MAX_FILE_SIZE_MB}MB를 초과합니다.`;
  }

  return null;
}

async function handleFileSelected(file) {
  const errorMsg = validateAudioFile(file);
  if (errorMsg) {
    showInlineMessage(errorMsg, true);
    return;
  }

  clearInlineMessage();
  state.selectedFile = file;

  // 드롭존 내부를 '+'에서 파일명으로 전환
  elements.dropzonePlus.hidden = true;
  elements.dropzoneFilename.textContent = file.name;
  elements.dropzoneFilename.hidden = false;
  elements.dropzone.classList.add('has-file');

  // 파형 및 분석 버튼 영역 표시
  elements.specimenControls.hidden = false;

  // 1단계(idle)였다면 2단계(ready)로 전환 (이미 result 상태라면 레이아웃 유지)
  if (state.stage === 'idle') {
    setWorkspaceStage('ready');
  }

  // 브라우저 내 오디오 디코딩 및 단색 파형 렌더링
  try {
    const audioInfo = await visualizer.loadFile(file);
    state.audioDuration = audioInfo.duration;
    state.localSampleRate = audioInfo.sampleRate;
    elements.timecodeDisplay.textContent = `00:00.0 / ${formatTimecode(audioInfo.duration)}`;
  } catch (err) {
    console.error('오디오 디코딩 오류:', err);
    showInlineMessage('오디오 파형을 디코딩할 수 없습니다. 파일 상태를 확인해 주세요.', true);
  }
}

/* -------------------------------------------------------------------------- */
/* 3. 오디오 재생 및 분석 실행 (로딩 → 줌아웃 전환 → 결과 출력)                 */
/* -------------------------------------------------------------------------- */

function bindAudioEvents() {
  elements.playToggleBtn.addEventListener('click', () => {
    if (!state.selectedFile) return;
    visualizer.togglePlay();
  });

  // 창 크기 변경 시 파형 캔버스 선명도 유지
  window.addEventListener('resize', () => {
    if (state.selectedFile) {
      visualizer.redraw();
    }
  });
}

function bindAnalyzeEvent() {
  elements.analyzeBtn.addEventListener('click', handleAnalyzeClick);
}

async function handleAnalyzeClick() {
  if (!state.selectedFile || state.stage === 'analyzing') return;

  const previousStage = state.stage;
  visualizer.pause();
  startAnalyzingUI();

  try {
    const result = await analyzeAudioSpecimen(state.selectedFile);
    stopLoadingTicker(true);

    // 결과 데이터를 DOM에 바인딩
    renderAnalysisResult(result);

    // 2단계 화면에서 3단계 전체 화면으로 줌아웃(FLIP) 전환 실행
    if (!state.hasResultRendered) {
      await transitionToResultStage({
        workspace: elements.workspace,
        specimenPanel: elements.specimenPanel,
        metadataPanel: elements.metadataPanel,
        rightColumn: elements.rightColumn,
        durationMs: UI_CONFIG.TRANSITION_DURATION_MS,
        onStageApplied: () => {
          state.stage = 'result';
          state.hasResultRendered = true;
          elements.metadataPanel.setAttribute('aria-hidden', 'false');
          elements.rightColumn.setAttribute('aria-hidden', 'false');
        },
      });
    } else {
      setWorkspaceStage('result');
    }

    // 줌아웃으로 좌측 칼럼 폭이 축소된 후 파형 캔버스를 새 폭에 맞춰 재렌더링
    visualizer.redraw();
    finishAnalyzingUI();
  } catch (error) {
    console.error('음성 분석 요청 실패:', error);
    stopLoadingTicker(false);
    setWorkspaceStage(previousStage);
    finishAnalyzingUI();
    showInlineMessage(error.message || 'API 서버와 통신 중 오류가 발생했습니다.', true);
  }
}

function startAnalyzingUI() {
  setWorkspaceStage('analyzing');
  elements.analyzeBtn.disabled = true;
  elements.analyzeBtn.textContent = 'ANALYZING SPECIMEN...';
  elements.dropzone.setAttribute('aria-disabled', 'true');

  elements.loadingIndicator.hidden = false;
  elements.loadingIndicator.classList.remove('is-error');
  elements.loadingBar.style.width = '18%';

  const stages = UI_CONFIG.LOADING_STAGES;
  let stageIndex = 0;
  elements.loadingStatusText.textContent = stages[0];

  clearInterval(state.loadingTimerId);
  state.loadingTimerId = window.setInterval(() => {
    stageIndex = Math.min(stageIndex + 1, stages.length - 1);
    elements.loadingStatusText.textContent = stages[stageIndex];

    const progressWidths = ['25%', '62%', '88%'];
    elements.loadingBar.style.width = progressWidths[stageIndex] || '88%';
  }, 750);
}

function stopLoadingTicker(isSuccess) {
  clearInterval(state.loadingTimerId);
  state.loadingTimerId = null;

  if (isSuccess) {
    elements.loadingBar.style.width = '100%';
  }
}

function finishAnalyzingUI() {
  elements.analyzeBtn.disabled = false;
  elements.analyzeBtn.textContent = 'ANALYZE SPECIMEN';
  elements.dropzone.removeAttribute('aria-disabled');

  if (!elements.loadingIndicator.classList.contains('is-error')) {
    elements.loadingIndicator.hidden = true;
    elements.loadingBar.style.width = '0%';
  }
}

function showInlineMessage(message, isError = false) {
  elements.loadingIndicator.hidden = false;
  elements.loadingIndicator.classList.toggle('is-error', isError);
  elements.loadingBar.style.width = isError ? '100%' : '0%';
  elements.loadingStatusText.textContent = message;
}

function clearInlineMessage() {
  elements.loadingIndicator.hidden = true;
  elements.loadingIndicator.classList.remove('is-error');
  elements.loadingStatusText.textContent = '';
}

function setWorkspaceStage(nextStage) {
  state.stage = nextStage;
  elements.workspace.dataset.stage = nextStage;
}

/* -------------------------------------------------------------------------- */
/* 4. 분석 결과 렌더링 (메타데이터, 스펙트로그램, 판정 영역)                    */
/* -------------------------------------------------------------------------- */

function renderAnalysisResult(result) {
  renderMetadata(result.metadata);
  renderSpectrogram(result.spectrogramUrl);
  renderVerdict(result);
}

function renderMetadata(metadata = {}) {
  const defaults = AUDIO_CONFIG.DEFAULT_METADATA;
  const fallbackSampleRate = state.localSampleRate
    ? `${(state.localSampleRate / 1000).toFixed(1)} kHz`
    : defaults.sampleRate;

  elements.metaSampleRate.textContent = metadata.sample_rate || fallbackSampleRate;
  elements.metaBitDepth.textContent = metadata.bit_depth || defaults.bitDepth;
  elements.metaFftWindow.textContent = metadata.fft_window || defaults.fftWindow;
  elements.metaMelBands.textContent = metadata.mel_bands || defaults.melBands;
}

function renderSpectrogram(spectrogramUrl) {
  if (spectrogramUrl) {
    elements.spectrogramImage.src = spectrogramUrl;
    elements.spectrogramImage.hidden = false;
  }
  updateTimeAxisTicks(state.audioDuration || 14);
}

function updateTimeAxisTicks(totalDuration) {
  const tickCount = 8;
  const maxSec = Math.max(totalDuration, 1);
  const step = maxSec / (tickCount - 1);

  elements.axisXTicks.innerHTML = '';
  for (let i = 0; i < tickCount; i += 1) {
    const value = step * i;
    const span = document.createElement('span');
    span.textContent = maxSec >= 10 ? Math.round(value).toString() : value.toFixed(1);
    elements.axisXTicks.appendChild(span);
  }
}

function renderVerdict(result) {
  const isDeepfake = result.verdict === 'DEEPFAKE';
  const syntheticProb = clampPercent(result.syntheticProb);
  const realProb = clampPercent(result.realProb ?? (100 - syntheticProb));

  // 판정 결과에 따라 제한된 상태 색상(#6B0F1A / #2F3D4A) 적용
  elements.verdictPanel.dataset.verdict = isDeepfake ? 'deepfake' : 'real';
  elements.verdictHeadline.textContent = isDeepfake
    ? UI_CONFIG.VERDICT_LABELS.DEEPFAKE
    : UI_CONFIG.VERDICT_LABELS.REAL;

  elements.probSyntheticValue.textContent = `${syntheticProb.toFixed(1)}%`;
  elements.probRealValue.textContent = `${realProb.toFixed(1)}%`;

  // 단일 우측 확률 게이지 바 폭 갱신 (딥페이크 판정 시 synthetic 비율, 실제 음성 시 real 비율 강조)
  const primaryBarPercent = isDeepfake ? syntheticProb : realProb;
  elements.probabilityBarFill.style.width = `${primaryBarPercent.toFixed(1)}%`;

  elements.summaryNoteLeft.textContent = result.summaryLeft || '';
  elements.summaryNoteRight.textContent = result.summaryRight || '';
}

/* -------------------------------------------------------------------------- */
/* 5. 스펙트로그램 십자선(Crosshair) 좌표 계측 인터랙션                         */
/* -------------------------------------------------------------------------- */

function bindSpectrogramCrosshair() {
  const { spectrogramViewport, crosshairX, crosshairY, spectrogramReadout } = elements;

  spectrogramViewport.addEventListener('mousemove', (event) => {
    if (elements.spectrogramImage.hidden) return;

    const rect = spectrogramViewport.getBoundingClientRect();
    const relX = Math.max(0, Math.min(event.clientX - rect.left, rect.width));
    const relY = Math.max(0, Math.min(event.clientY - rect.top, rect.height));

    const timeSec = (relX / rect.width) * (state.audioDuration || 14);
    const freqKhz = (1 - relY / rect.height) * AUDIO_CONFIG.SPECTROGRAM_MAX_FREQ_KHZ;

    crosshairX.style.top = `${relY}px`;
    crosshairY.style.left = `${relX}px`;
    crosshairX.hidden = false;
    crosshairY.hidden = false;

    spectrogramReadout.textContent = `${timeSec.toFixed(2)}s · ${freqKhz.toFixed(2)} kHz`;
    spectrogramReadout.hidden = false;
  });

  spectrogramViewport.addEventListener('mouseleave', () => {
    crosshairX.hidden = true;
    crosshairY.hidden = true;
    spectrogramReadout.hidden = true;
  });
}

/* -------------------------------------------------------------------------- */
/* 유틸리티 함수                                                               */
/* -------------------------------------------------------------------------- */

function formatTimecode(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds - Math.floor(seconds)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function clampPercent(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, num));
}

// DOM 준비 완료 시 초기화 실행
document.addEventListener('DOMContentLoaded', init);