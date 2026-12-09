/**
 * js/api.js
 * VOCAL FORENSICS — PythonAnywhere 백엔드 API 통신 및 응답 정규화 모듈
 */

import { API_CONFIG, AUDIO_CONFIG, getApiUrl } from './config.js';

/* -------------------------------------------------------------------------- */
/* [API 링크 삽입 영역]                                                        */
/* PythonAnywhere에서 배포한 웹페이지 API 주소를 아래 '(링크)' 자리에 입력하세요. */
/* -------------------------------------------------------------------------- */

// 1. 서버 연결 상태 확인용 엔드포인트 (예: 'https://username.pythonanywhere.com/health')
const HEALTH_API_URL = 'https://minjeongmin.pythonanywhere.com/health';

// 2. 음성 파일 업로드 및 딥페이크 판별 요청용 엔드포인트 (예: 'https://username.pythonanywhere.com/predict')
const PREDICT_API_URL = 'https://minjeongmin.pythonanywhere.com/predict';

/* -------------------------------------------------------------------------- */

/**
 * api.js에 직접 입력된 링크를 우선 사용하고, 아직 '(링크)' 상태라면 config.js 설정을 참조합니다.
 * @param {string} directUrl
 * @param {'HEALTH' | 'PREDICT'} configKey
 * @returns {string}
 */
function resolveEndpointUrl(directUrl, configKey) {
  const trimmed = (directUrl || '').trim();
  if (trimmed && trimmed !== '(링크)') {
    return trimmed;
  }

  const fallbackUrl = getApiUrl(configKey);
  if (fallbackUrl.includes('YOUR_USERNAME')) {
    throw new Error('API 주소가 설정되지 않았습니다. js/api.js의 (링크) 부분을 실제 PythonAnywhere 주소로 변경해 주세요.');
  }

  return fallbackUrl;
}

/**
 * 상단 우측 'API: CONNECTED' 상태 표시를 위해 백엔드 응답 여부를 확인합니다.
 * @returns {Promise<{ connected: boolean, isMock: boolean }>}
 */
export async function checkApiHealth() {
  if (API_CONFIG.USE_MOCK_API) {
    return { connected: true, isMock: true };
  }

  let url;
  try {
    url = resolveEndpointUrl(HEALTH_API_URL, 'HEALTH');
  } catch {
    return { connected: false, isMock: false };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), API_CONFIG.HEALTH_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      signal: controller.signal,
    });
    return { connected: response.ok, isMock: false };
  } catch {
    return { connected: false, isMock: false };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * 음성 파일을 PythonAnywhere API로 전송해 스펙트로그램 및 딥페이크 판정 결과를 받아옵니다.
 * @param {File} file
 * @returns {Promise<{
 *   verdict: 'DEEPFAKE' | 'REAL',
 *   syntheticProb: number,
 *   realProb: number,
 *   spectrogramUrl: string,
 *   metadata: { sample_rate: string, bit_depth: string, fft_window: string, mel_bands: string },
 *   summaryLeft: string,
 *   summaryRight: string
 * }>}
 */
export async function analyzeAudioSpecimen(file) {
  // 목업 모드: 백엔드 없이 2단계 로딩 및 3단계 줌아웃 결과 화면 테스트
  if (API_CONFIG.USE_MOCK_API) {
    return runMockAnalysis(file);
  }

  const url = resolveEndpointUrl(PREDICT_API_URL, 'PREDICT');
  const formData = new FormData();
  formData.append(API_CONFIG.FORM_FIELD_NAME, file);

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), API_CONFIG.TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'POST',
      mode: 'cors',
      body: formData,
      signal: controller.signal,
    });

    if (!response.ok) {
      let detail = '';
      try {
        const errJson = await response.json();
        detail = errJson.error || errJson.message || '';
      } catch {
        // JSON이 아닌 에러 응답 무시
      }
      throw new Error(
        detail
          ? `서버 분석 오류 (${response.status}): ${detail}`
          : `서버 응답 오류가 발생했습니다. (HTTP ${response.status})`
      );
    }

    const rawData = await response.json();
    return normalizePredictionResponse(rawData);
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('분석 요청 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.');
    }
    if (error instanceof TypeError) {
      throw new Error('백엔드 API에 연결할 수 없습니다. PythonAnywhere 서버 상태와 CORS 설정을 확인해 주세요.');
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * 백엔드에서 내려오는 다양한 JSON 필드 형식을 UI 표준 구조로 정규화합니다.
 * (확률이 0~1 소수점이든 0~100 백분율이든 자동으로 백분율로 변환)
 * @param {Record<string, any>} raw
 */
function normalizePredictionResponse(raw = {}) {
  // 1. 확률값 추출 및 0~100 정규화
  let syntheticProb = toPercent(
    raw.synthetic_prob ?? raw.deepfake_prob ?? raw.fake_prob ?? raw.probability
  );
  let realProb = toPercent(raw.real_prob ?? raw.authentic_prob);

  if (syntheticProb === null && realProb !== null) {
    syntheticProb = 100 - realProb;
  } else if (realProb === null && syntheticProb !== null) {
    realProb = 100 - syntheticProb;
  } else if (syntheticProb === null && realProb === null) {
    syntheticProb = 50;
    realProb = 50;
  }

  // 2. 최종 판정 정규화 ('DEEPFAKE' | 'REAL')
  const rawVerdict = String(raw.verdict ?? raw.prediction ?? raw.label ?? '').toUpperCase();
  let verdict;
  if (['DEEPFAKE', 'FAKE', 'SYNTHETIC', 'SPOOF', '1', 'TRUE'].includes(rawVerdict)) {
    verdict = 'DEEPFAKE';
  } else if (['REAL', 'BONAFIDE', 'AUTHENTIC', 'HUMAN', '0', 'FALSE'].includes(rawVerdict)) {
    verdict = 'REAL';
  } else {
    verdict = syntheticProb >= 50 ? 'DEEPFAKE' : 'REAL';
  }

  // 3. 스펙트로그램 이미지 URL / Base64 처리
  const spectrogramUrl = formatSpectrogramSource(
    raw.spectrogram_base64 ?? raw.spectrogram_url ?? raw.spectrogram ?? ''
  );

  // 4. 음향 메타데이터 병합
  const meta = raw.metadata || {};
  const defaults = AUDIO_CONFIG.DEFAULT_METADATA;
  const metadata = {
    sample_rate: meta.sample_rate || raw.sample_rate || defaults.sampleRate,
    bit_depth: meta.bit_depth || raw.bit_depth || defaults.bitDepth,
    fft_window: String(meta.fft_window || raw.fft_window || defaults.fftWindow),
    mel_bands: String(meta.mel_bands || raw.mel_bands || defaults.melBands),
  };

  // 5. 감식 요약 소견 (백엔드 미제공 시 판정 결과에 맞춘 기본 소견 출력)
  const summary = raw.summary || {};
  const defaultNotes = getDefaultForensicNotes(verdict, syntheticProb, realProb);

  return {
    verdict,
    syntheticProb,
    realProb,
    spectrogramUrl,
    metadata,
    summaryLeft: summary.left_note || raw.summary_left || defaultNotes.left,
    summaryRight: summary.right_note || raw.summary_right || defaultNotes.right,
  };
}

function toPercent(value) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  // 0~1 범위의 소수로 전달된 경우 백분율(%)로 변환
  const percent = num >= 0 && num <= 1 ? num * 100 : num;
  return Math.max(0, Math.min(100, percent));
}

function formatSpectrogramSource(source) {
  if (!source || typeof source !== 'string') return '';
  const trimmed = source.trim();
  if (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  // 순수 Base64 문자열만 전달된 경우 PNG Data URI 접두어 자동 부착
  return `data:image/png;base64,${trimmed}`;
}

function getDefaultForensicNotes(verdict, syntheticProb, realProb) {
  if (verdict === 'DEEPFAKE') {
    return {
      left: `고주파 대역의 스펙트럼 밀도 분포에서 합성 보코더 특유의 주기적 패턴이 관측되었습니다. (합성 확률 ${syntheticProb.toFixed(1)}%)`,
      right: '발화 구간 간 하모닉 감쇠 및 미세 위상 연속성이 자연 발화 기준치에서 벗어나는 경향을 보입니다.',
    };
  }
  return {
    left: `전 주파수 대역에 걸쳐 자연스러운 발화 포먼트 구조와 호흡 노이즈 분포가 확인되었습니다. (실제 음성 확률 ${realProb.toFixed(1)}%)`,
    right: '신경망 합성 모델에서 흔히 나타나는 고주파 절단 및 인공적 격자 아티팩트가 탐지되지 않았습니다.',
  };
}

/* -------------------------------------------------------------------------- */
/* 목업(Mock) 시뮬레이션 — USE_MOCK_API: true 일 때만 동작                     */
/* -------------------------------------------------------------------------- */

async function runMockAnalysis(file) {
  await new Promise((resolve) => window.setTimeout(resolve, API_CONFIG.MOCK_DELAY_MS));

  // 파일명에 'real'이 포함되어 있으면 실제 음성, 그 외에는 딥페이크 결과로 테스트 가능
  const isRealTest = file?.name?.toLowerCase().includes('real');
  const verdict = isRealTest ? 'REAL' : 'DEEPFAKE';
  const syntheticProb = isRealTest ? 4.2 : 96.4;
  const realProb = Number((100 - syntheticProb).toFixed(1));
  const defaultNotes = getDefaultForensicNotes(verdict, syntheticProb, realProb);

  return {
    verdict,
    syntheticProb,
    realProb,
    spectrogramUrl: generateMockSpectrogramDataUrl(verdict === 'DEEPFAKE'),
    metadata: {
      sample_rate: AUDIO_CONFIG.DEFAULT_METADATA.sampleRate,
      bit_depth: AUDIO_CONFIG.DEFAULT_METADATA.bitDepth,
      fft_window: AUDIO_CONFIG.DEFAULT_METADATA.fftWindow,
      mel_bands: AUDIO_CONFIG.DEFAULT_METADATA.melBands,
    },
    summaryLeft: defaultNotes.left,
    summaryRight: defaultNotes.right,
  };
}

/**
 * 라이트 모드 컬러 시스템(#EBEAE7 바탕, #2A3636 잉크)에 맞춘 테스트용 로그-멜 스펙트로그램 이미지 생성
 * @param {boolean} isDeepfake
 * @returns {string}
 */
function generateMockSpectrogramDataUrl(isDeepfake) {
  const width = 760;
  const height = 280;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // 배경색 (#EBEAE7)
  ctx.fillStyle = '#EBEAE7';
  ctx.fillRect(0, 0, width, height);

  // 저주파(하단)에서 고주파(상단)로 갈수록 밀도가 변화하는 스펙트럼 밴드 렌더링
  const cols = 190;
  const rows = 56;
  const cellW = width / cols;
  const cellH = height / rows;

  for (let x = 0; x < cols; x += 1) {
    const speechEnvelope =
      0.55 +
      0.35 * Math.sin(x * 0.09) +
      0.2 * Math.cos(x * 0.23) +
      (x % 29 < 4 ? -0.35 : 0);

    for (let y = 0; y < rows; y += 1) {
      const freqRatio = 1 - y / rows; // 0(저주파) ~ 1(고주파)
      const harmonic = Math.abs(Math.sin(freqRatio * 18 + Math.sin(x * 0.06) * 2));
      const baseEnergy = Math.pow(1 - freqRatio, 1.35) * speechEnvelope * (0.45 + 0.55 * harmonic);

      // 딥페이크 테스트 시 고주파 대역에 미세한 수평 아티팩트 밴드 추가
      const artifact =
        isDeepfake && freqRatio > 0.68 && freqRatio < 0.78
          ? 0.26 * (0.6 + 0.4 * Math.sin(x * 0.45))
          : 0;

      const noise = ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) * 0.08;
      const intensity = Math.max(0, Math.min(0.92, baseEnergy + artifact + Math.abs(noise)));

      if (intensity > 0.06) {
        ctx.fillStyle = `rgba(42, 54, 54, ${intensity.toFixed(3)})`;
        ctx.fillRect(x * cellW, y * cellH, Math.ceil(cellW), Math.ceil(cellH));
      }
    }
  }

  return canvas.toDataURL('image/png');
}