/**
 * js/config.js
 * VOCAL FORENSICS — 전역 설정 및 PythonAnywhere API 연동 구성
 *
 * [사용 방법]
 * 1. PythonAnywhere 배포 완료 후 API_CONFIG.BASE_URL을 본인 웹페이지 주소로 변경하세요.
 * 2. 실제 API와 연동할 때 API_CONFIG.USE_MOCK_API 값을 false로 변경하세요.
 */

export const API_CONFIG = {
  // PythonAnywhere 웹페이지 기본 주소 (끝에 슬래시 '/' 제외)
  BASE_URL: 'https://minjeongmin.pythonanywhere.com',

  // 백엔드 라우트 경로
  ENDPOINTS: {
    HEALTH: 'https://minjeongmin.pythonanywhere.com/health',   // 상단 우측 'API: CONNECTED' 연결 상태 확인용 (GET)
    PREDICT: 'https://minjeongmin.pythonanywhere.com/predict', // 음성 파일 업로드 및 딥페이크 판별 요청용 (POST)
  },

  // FormData에 음성 파일을 담을 때 사용할 키 이름 (Flask 예: request.files['audio'])
  FORM_FIELD_NAME: 'audio',

  // 요청 제한 시간 (ms) — 스펙트로그램 변환 및 모델 추론 시간을 고려해 60초 설정
  TIMEOUT_MS: 60000,
  HEALTH_TIMEOUT_MS: 8000,

  // true: 백엔드 없이 UI·로딩·줌아웃 전환 테스트 가능 / false: 실제 PythonAnywhere API 호출
  USE_MOCK_API: false,

  // 목업 모드에서 2번 화면 로딩 표시를 확인할 대기 시간 (ms)
  MOCK_DELAY_MS: 2200,
};

export const AUDIO_CONFIG = {
  // 허용할 음성 파일 확장자 및 최대 용량
  ALLOWED_EXTENSIONS: ['.wav', '.mp3', '.flac', '.m4a', '.ogg'],
  MAX_FILE_SIZE_MB: 25,

  // 백엔드 응답에 메타데이터 일부가 누락되었을 때 표시할 기본 분석 파라미터
  DEFAULT_METADATA: {
    sampleRate: '44.1 kHz',
    bitDepth: '16-BIT PCM',
    fftWindow: '2048',
    melBands: '128',
  },

  // 스펙트로그램 Y축(주파수) 최대 표기 범위 (kHz) — 십자선(Crosshair) 좌표 계산에 사용
  SPECTROGRAM_MAX_FREQ_KHZ: 12,
};

export const UI_CONFIG = {
  // 2번 화면 분석 진행 중 순차 표시되는 로딩 문구
  LOADING_STAGES: [
    'ENCODING LOG-MEL SPECTROGRAM...',
    'TRANSMITTING TO INFERENCE ENDPOINT...',
    'EVALUATING SPECTRAL ARTIFACTS...',
  ],

  // 2번 화면 → 3번 화면 줌아웃(FLIP) 전환 지속 시간 (ms)
  TRANSITION_DURATION_MS: 650,

  // 라이트 모드 단일 컬러 시스템 (Canvas 단색 파형 렌더링용)
  WAVEFORM_STYLE: {
    BACKGROUND: '#EBEAE7',
    BAR_INACTIVE: 'rgba(42, 54, 54, 0.28)',
    BAR_PLAYED: '#2A3636',
    PLAYHEAD: '#2A3636',
    BAR_WIDTH: 2,
    BAR_GAP: 2,
  },

  // 판정 결과 헤드라인 텍스트
  VERDICT_LABELS: {
    DEEPFAKE: 'DEEPFAKE DETECTED',
    REAL: 'REAL VOICE VERIFIED',
  },
};

/**
 * 전체 API 엔드포인트 URL을 조합해 반환하는 헬퍼 함수
 * @param {'HEALTH' | 'PREDICT'} endpointKey
 * @returns {string}
 */
export function getApiUrl(endpointKey) {
  const base = API_CONFIG.BASE_URL.replace(/\/+$/, '');
  const path = API_CONFIG.ENDPOINTS[endpointKey] || '';
  return `${base}${path}`;
}
