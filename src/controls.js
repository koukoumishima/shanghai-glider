// 操作：引っ張り続け操縦（バーチャルスティック）＋ 矢印/WASD。
// ★ この操作感は維持対象。定数・入力写像・スムージング（ループ側）は 1-A から不変。
// このモジュールは入力の「生の値」だけを管理し、飛行の積分はアニメーションループ側で行う。
//
// 引っ張りスティック：押し続けている間、基準点からのズレ量(norm)に応じて連続的に
//   ptrTurn（右+/左-）と ptrClimb（上+/下-）を出力する。
// keys：矢印/WASD の押下集合。ループ側でスティック入力と合成する。
const DEAD_ZONE = 10;   // px
const MAX_RADIUS = 110; // px
const KNOB_MAX = 42;    // 表示上の最大移動量 px

export function createControls(){
  const stickEl = document.getElementById('stick');
  const knobEl = document.getElementById('stick-knob');

  const state = {
    ptrTurn: 0,
    ptrClimb: 0,
    keys: new Set()
  };

  let dragging = false, activePointerId = null;
  let anchorX = 0, anchorY = 0;

  function resetPointer(){
    dragging = false;
    activePointerId = null;
    state.ptrTurn = 0;
    state.ptrClimb = 0;
    stickEl.style.display = 'none';
  }

  function updateStickInput(clientX, clientY){
    const dx = clientX - anchorX;
    const dy = clientY - anchorY;
    const dist = Math.hypot(dx, dy);
    if (dist <= DEAD_ZONE) {
      state.ptrTurn = 0;
      state.ptrClimb = 0;
      knobEl.style.transform = 'translate(0px, 0px)';
      return;
    }
    const clamped = Math.min(dist, MAX_RADIUS);
    const norm = (clamped - DEAD_ZONE) / (MAX_RADIUS - DEAD_ZONE);
    const ux = dx / dist, uy = dy / dist;
    // 右へ引っ張る(dx>0) => +turn(右旋回), 上へ引っ張る(dy<0) => +climb(上昇)
    state.ptrTurn = ux * norm;
    state.ptrClimb = -uy * norm;
    const visualR = (clamped / MAX_RADIUS) * KNOB_MAX;
    knobEl.style.transform = `translate(${(ux * visualR).toFixed(1)}px, ${(uy * visualR).toFixed(1)}px)`;
  }

  addEventListener('pointerdown', e => {
    if (dragging) return;
    dragging = true;
    activePointerId = e.pointerId;
    anchorX = e.clientX;
    anchorY = e.clientY;
    state.ptrTurn = 0;
    state.ptrClimb = 0;
    stickEl.style.left = `${anchorX}px`;
    stickEl.style.top = `${anchorY}px`;
    stickEl.style.display = 'block';
    knobEl.style.transform = 'translate(0px, 0px)';
  });
  addEventListener('pointermove', e => {
    if (!dragging || e.pointerId !== activePointerId) return;
    updateStickInput(e.clientX, e.clientY);
  });
  addEventListener('pointerup', e => { if (e.pointerId === activePointerId) resetPointer(); });
  addEventListener('pointercancel', e => { if (e.pointerId === activePointerId) resetPointer(); });
  addEventListener('blur', () => { resetPointer(); state.keys.clear(); });

  addEventListener('keydown', e => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'KeyW', 'KeyS'].includes(e.code)) {
      state.keys.add(e.code);
      e.preventDefault();
    }
  });
  addEventListener('keyup', e => { state.keys.delete(e.code); });

  return state;
}
