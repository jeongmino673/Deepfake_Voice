/**
 * js/transition.js
 * VOCAL FORENSICS — 2단계(중앙 집중) → 3단계(좌·우 2단) 줌아웃 전환 모듈
 *
 * 동작 원리 (FLIP):
 * 1. First  : 2단계 상태일 때 #specimen-panel의 화면 좌표와 크기를 측정
 * 2. Last   : data-stage="result" 적용 후 좌측 상단에 배치된 최종 좌표와 크기를 측정
 * 3. Invert : 최종 위치의 요소를 원래 중앙 위치·크기로 역변환(translate + scale)
 * 4. Play   : 역변환을 0(원래 최종 위치)으로 부드럽게 되돌리며 나머지 결과 영역을 페이드인
 */

/**
 * 2단계 화면에서 3단계 전체 결과 화면으로 줌아웃 전환을 실행합니다.
 * 애니메이션 지원 불가 또는 '동작 줄이기(prefers-reduced-motion)' 설정 시 즉시 전환합니다.
 *
 * @param {Object} params
 * @param {HTMLElement} params.workspace
 * @param {HTMLElement} params.specimenPanel
 * @param {HTMLElement} params.metadataPanel
 * @param {HTMLElement} params.rightColumn
 * @param {number} [params.durationMs=650]
 * @param {Function} [params.onStageApplied]
 * @returns {Promise<void>}
 */
export async function transitionToResultStage({
  workspace,
  specimenPanel,
  metadataPanel,
  rightColumn,
  durationMs = 650,
  onStageApplied,
}) {
  if (!workspace || !specimenPanel) {
    applyResultStageImmediately(workspace, onStageApplied);
    return;
  }

  // 애니메이션 미지원 브라우저 또는 사용자 접근성(동작 줄이기) 설정 시 일반 즉시 전환
  if (!canRunFlipAnimation(specimenPanel)) {
    applyResultStageImmediately(workspace, onStageApplied);
    return;
  }

  // [1. FIRST] 전환 전(2단계 중앙 상태) 위치와 크기 측정
  const firstRect = specimenPanel.getBoundingClientRect();
  if (firstRect.width === 0 || firstRect.height === 0) {
    applyResultStageImmediately(workspace, onStageApplied);
    return;
  }

  // 전환 중 스크롤바 깜빡임 및 중복 클릭 방지
  workspace.classList.add('is-transitioning');

  // 새로 나타날 영역(메타데이터, 우측 스펙트로그램·판정 영역)을 페인트 전에 투명 처리
  const revealTargets = [metadataPanel, rightColumn].filter(Boolean);
  revealTargets.forEach((el) => {
    el.style.opacity = '0';
  });

  // [2. LAST] 3단계 결과 레이아웃 적용 후 좌측 상단 위치와 크기 측정
  workspace.dataset.stage = 'result';
  if (typeof onStageApplied === 'function') {
    onStageApplied();
  }

  // 레이아웃 강제 재계산(Reflow) 후 최종 좌표 획득
  const lastRect = specimenPanel.getBoundingClientRect();

  // 레이아웃 변화가 거의 없는 경우(예: 좁은 모바일 화면) 즉시 표시 후 종료
  const scaleRatio = lastRect.width > 0 ? firstRect.width / lastRect.width : 1;
  const deltaX = firstRect.left - lastRect.left;
  const deltaY = firstRect.top - lastRect.top;

  const isNegligibleMove =
    Math.abs(deltaX) < 4 &&
    Math.abs(deltaY) < 4 &&
    Math.abs(scaleRatio - 1) < 0.03;

  if (isNegligibleMove) {
    revealTargets.forEach((el) => {
      el.style.opacity = '';
    });
    workspace.classList.remove('is-transitioning');
    return;
  }

  // [3. INVERT & 4. PLAY]
  // 타이포그래피가 세로로 찌그러지지 않도록 가로 비율 기반 균일 스케일(uniform scale) 적용
  const safeScale = clamp(scaleRatio, 0.5, 2.2);
  const easing = 'cubic-bezier(0.22, 1, 0.36, 1)'; // 반동 없는 정밀 감속 곡선

  specimenPanel.style.transformOrigin = 'top left';
  specimenPanel.style.willChange = 'transform';

  try {
    // 1) AUDIO SPECIMEN 패널 줌아웃 이동 애니메이션
    const zoomOutAnim = specimenPanel.animate(
      [
        {
          transform: `translate3d(${deltaX}px, ${deltaY}px, 0) scale(${safeScale})`,
        },
        {
          transform: 'translate3d(0, 0, 0) scale(1)',
        },
      ],
      {
        duration: durationMs,
        easing,
        fill: 'both',
      }
    );

    // 2) 패널이 좌측 상단으로 거의 안착할 시점(약 45%)에 나머지 결과 영역 순차 페이드인
    const revealDelay = Math.round(durationMs * 0.45);
    const revealDuration = Math.round(durationMs * 0.55);

    const revealAnims = revealTargets.map((el, index) => {
      const stagger = index * 70;
      return el.animate(
        [
          { opacity: 0 },
          { opacity: 1 },
        ],
        {
          duration: revealDuration,
          delay: revealDelay + stagger,
          easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)',
          fill: 'both',
        }
      );
    });

    await Promise.all([
      zoomOutAnim.finished,
      ...revealAnims.map((anim) => anim.finished),
    ]);

    // 애니메이션 종료 후 fill 상태 정리
    zoomOutAnim.cancel();
    revealAnims.forEach((anim) => anim.cancel());
  } catch (err) {
    // 애니메이션 도중 중단되거나 오류 발생 시 즉시 최종 상태로 복구
    console.warn('줌아웃 전환 폴백 처리:', err);
  } finally {
    specimenPanel.style.transformOrigin = '';
    specimenPanel.style.willChange = '';
    revealTargets.forEach((el) => {
      el.style.opacity = '';
    });
    workspace.classList.remove('is-transitioning');
  }
}

/**
 * 효과 없이 즉시 3단계 레이아웃으로 전환하는 폴백 함수
 */
function applyResultStageImmediately(workspace, onStageApplied) {
  if (workspace) {
    workspace.dataset.stage = 'result';
  }
  if (typeof onStageApplied === 'function') {
    onStageApplied();
  }
}

/**
 * Web Animations API 지원 여부 및 접근성 동작 줄이기 설정 확인
 */
function canRunFlipAnimation(element) {
  if (typeof element.animate !== 'function') {
    return false;
  }

  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return false;
  }

  return true;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}