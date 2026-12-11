/**
 * 종합퍼즐 — 프리미엄 Web Audio 게임 효과음 엔진 (리버브 에코 · 하모닉 벨 · 콤보 마림바 · 콘페티).
 * - iOS Safari / Android Chrome / PC 브라우저 첫 터치 즉시 AudioContext 잠금 해제
 * - 마스터 컴프레서 + 부드러운 스테레오 공간감 딜레이 리버브로 세련되고 화려한 게임 사운드 구현
 */
class SoundEngine {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this.master = null;
    this.reverbSend = null;
    this._noiseBuf = null;
    this._comboIdx = 0;
    this._lastPopAt = 0;
    this._bindUnlock();
  }

  _bindUnlock() {
    const unlock = () => {
      try {
        const c = this._ensureCtx();
        if (!c) return;
        if (c.state === "suspended") c.resume().catch(() => {});
        const buf = c.createBuffer(1, 1, 22050);
        const src = c.createBufferSource();
        src.buffer = buf;
        src.connect(c.destination);
        src.start(0);
      } catch (_) {}
    };
    ["pointerdown", "touchstart", "mousedown", "keydown"].forEach((ev) => {
      window.addEventListener(ev, unlock, { passive: true });
    });
  }

  _ensureCtx() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      const c = new AC();
      this.ctx = c;

      // 마스터 버스: 부드러운 컴프레서로 클리핑 없이 맑고 풍성한 볼륨 유지
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.004;
      comp.release.value = 0.12;

      const master = c.createGain();
      master.gain.value = 0.9;
      master.connect(comp);
      comp.connect(c.destination);
      this.master = master;

      // 세련된 공간감 에코 리버브 (짧은 듀얼 탭 피드백 딜레이 + 로우패스)
      const send = c.createGain();
      send.gain.value = 0.24;
      const delay = c.createDelay(0.5);
      delay.delayTime.value = 0.115;
      const lp = c.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 2600;
      const fb = c.createGain();
      fb.gain.value = 0.28;

      send.connect(delay);
      delay.connect(lp);
      lp.connect(master);
      lp.connect(fb);
      fb.connect(delay);
      this.reverbSend = send;
    }
    return this.ctx;
  }

  _run(fn) {
    if (!this.enabled) return;
    const c = this._ensureCtx();
    if (!c) return;
    const exec = () => {
      try {
        fn(c);
      } catch (_) {}
    };
    if (c.state === "suspended") c.resume().then(exec).catch(() => {});
    else exec();
  }

  _getNoiseBuffer(c) {
    if (this._noiseBuf && this._noiseBuf.sampleRate === c.sampleRate) return this._noiseBuf;
    const len = Math.floor(c.sampleRate * 0.45);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this._noiseBuf = buf;
    return buf;
  }

  _connectOut(node, wet = true) {
    node.connect(this.master);
    if (wet && this.reverbSend) node.connect(this.reverbSend);
  }

  tone(freq, dur = 0.12, type = "sine", vol = 0.28, delay = 0, freqEnd = null, wet = true) {
    this._run((c) => {
      const t0 = c.currentTime + delay;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (freqEnd && freqEnd > 0) {
        osc.frequency.exponentialRampToValueAtTime(freqEnd, t0 + dur);
      }
      gain.gain.setValueAtTime(0.0008, t0);
      gain.gain.linearRampToValueAtTime(vol, t0 + 0.007);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
      osc.connect(gain);
      this._connectOut(gain, wet);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    });
  }

  /** 맑은 글로켄슈필/크리스탈 벨 (기본음 + 옥타브 배음) */
  bell(freq, dur = 0.24, vol = 0.24, delay = 0) {
    this.tone(freq, dur, "sine", vol, delay, null, true);
    this.tone(freq * 2, dur * 0.62, "triangle", vol * 0.34, delay + 0.003, null, true);
    this.tone(freq * 3, dur * 0.32, "sine", vol * 0.12, delay + 0.005, null, true);
  }

  /** 따뜻하고 둥근 우드 마림바 */
  marimba(freq, dur = 0.14, vol = 0.3, delay = 0) {
    this.tone(freq, dur, "sine", vol, delay, freq * 0.992, true);
    this.tone(freq * 4, dur * 0.22, "sine", vol * 0.14, delay, null, false);
  }

  noiseBurst(dur = 0.05, vol = 0.28, filterFreq = 1600, filterType = "bandpass", delay = 0, wet = false) {
    this._run((c) => {
      const t0 = c.currentTime + delay;
      const src = c.createBufferSource();
      src.buffer = this._getNoiseBuffer(c);
      const filter = c.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(filterFreq, t0);
      filter.Q.setValueAtTime(1.5, t0);
      const gain = c.createGain();
      gain.gain.setValueAtTime(vol, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      src.connect(filter);
      filter.connect(gain);
      this._connectOut(gain, wet);
      src.start(t0);
      src.stop(t0 + dur + 0.02);
    });
  }

  vibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (_) {}
  }

  /** 세련된 물방울 크리스탈 클릭 */
  playClick() {
    this.tone(720, 0.06, "sine", 0.2, 0, 960, true);
    this.tone(1440, 0.04, "triangle", 0.08, 0.004, null, true);
    this.vibrate(10);
  }

  /** 스도쿠 숫자 입력 — 연속 정답 시 펜타토닉 콤보 음계로 올라가는 화려한 마림바+벨! */
  playSudokuPop() {
    const now = performance.now();
    if (now - this._lastPopAt > 4500) this._comboIdx = 0;
    this._lastPopAt = now;
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];
    const f = scale[this._comboIdx % scale.length];
    this._comboIdx = Math.min(scale.length - 1, this._comboIdx + 1);
    this.marimba(f, 0.16, 0.3, 0);
    this.bell(f * 1.5, 0.18, 0.12, 0.025);
    this.vibrate(12);
  }

  /** 오목 동물 바둑알 착수 — 고급 원목 바둑판 "탁!" + 말랑한 캐릭터 "뿅!" 조화 */
  playStone() {
    this.noiseBurst(0.032, 0.42, 2300, "bandpass", 0, false);
    this.tone(320, 0.07, "triangle", 0.34, 0, 128, false);
    this.tone(145, 0.09, "sine", 0.26, 0.004, 86, false);
    this.bell(880, 0.11, 0.12, 0.012);
    this.vibrate(16);
  }

  /** 오목 무르기 — 부드러운 하강 하프 글리산도 */
  playUndo() {
    [783.99, 659.25, 523.25].forEach((f, i) => this.bell(f, 0.14, 0.18, i * 0.045));
    this.vibrate(12);
  }

  /** 오답 / 금수 — 귀 아프지 않은 세련된 로우 마림바 2연타 */
  playError() {
    this._comboIdx = 0;
    this.marimba(246.94, 0.14, 0.3, 0);
    this.marimba(196.0, 0.2, 0.32, 0.11);
    this.vibrate([32, 22, 42]);
  }

  /** 게임 시작 / 빙고 추첨 — 화려한 4음 상승 스타트 차임 */
  playDraw() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.bell(f, 0.2, 0.2, i * 0.055));
    this.vibrate(22);
  }

  /** 힌트 / 아이템 획득 / 확인 — 요정 스파클 하프 아르페지오 */
  playCheck() {
    const notes = [659.25, 783.99, 987.77, 1318.51, 1567.98];
    notes.forEach((f, i) => this.bell(f, 0.24, 0.18, i * 0.045));
    this.vibrate(18);
  }

  /** 복불복 카드 뒤집기 — 실키 스윕 + 딩동 벨 */
  playFlip() {
    this.noiseBurst(0.05, 0.2, 3400, "highpass", 0, true);
    this.bell(659.25, 0.14, 0.2, 0.02);
    this.bell(987.77, 0.18, 0.2, 0.075);
    this.vibrate(15);
  }

  /** 룰렛 회전 / 폭탄 초침 — 고급 우드 마림바 틱 */
  playTick() {
    this.noiseBurst(0.018, 0.2, 4000, "bandpass", 0, false);
    this.marimba(1174.66, 0.05, 0.2, 0);
    this.vibrate(8);
  }

  /** 폭탄 폭발 — 펀치감 있는 서브베이스 임팩트 + 필터 노이즈 */
  playBoom() {
    this.noiseBurst(0.42, 0.48, 380, "lowpass", 0, true);
    this.tone(150, 0.48, "sawtooth", 0.34, 0, 36, true);
    this.tone(84, 0.56, "triangle", 0.36, 0.02, 28, false);
    this.vibrate([120, 40, 180]);
  }

  /** 화려한 승리 / 클리어 풀 팡파르 (메이저 9th 화음 + 스파클 트릴) */
  playFanfare() {
    const lead = [523.25, 659.25, 783.99, 1046.5, 987.77, 1046.5];
    const times = [0.0, 0.09, 0.18, 0.27, 0.39, 0.48];
    lead.forEach((f, i) => {
      this.bell(f, 0.36, 0.24, times[i]);
      this.tone(f * 0.5, 0.32, "triangle", 0.16, times[i], null, true);
    });
    // 풍성한 마지막 화음 (C5 + E5 + G5 + D6 + C6)
    [523.25, 659.25, 783.99, 1046.5, 1174.66, 1567.98].forEach((f, idx) => {
      this.bell(f, 0.62, 0.16, 0.52 + idx * 0.02);
    });
    this.vibrate([50, 35, 50, 35, 120]);
  }
}

export const sfx = new SoundEngine();

export function launchConfetti() {
  const canvas = document.getElementById("confettiCanvas");
  if (!canvas) return;
  canvas.classList.remove("hidden");
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const ctx = canvas.getContext("2d");
  const colors = ["#ff8c1a", "#ffd41d", "#40c057", "#fa3e3e", "#22a6f2", "#a855f7"];
  const pieces = Array.from({ length: 120 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * 200,
    vx: (Math.random() - 0.5) * 5,
    vy: 3 + Math.random() * 5,
    size: 6 + Math.random() * 6,
    color: colors[Math.floor(Math.random() * colors.length)],
    rot: Math.random() * 360,
  }));
  let frames = 0;
  function step() {
    frames++;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    pieces.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.rot += 6;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate((p.rot * Math.PI) / 180);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
      ctx.restore();
    });
    if (frames < 120) requestAnimationFrame(step);
    else canvas.classList.add("hidden");
  }
  requestAnimationFrame(step);
}
