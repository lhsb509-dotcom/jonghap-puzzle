# SUDOKU DAILY – BINGO & LUCKY 모바일 앱 (`sgame`)

**SUDOKU(혼자 하기·친구 대결·데일리)**, **FRIENDS BINGO(2~4인 턴제 실시간 멀티플레이)**, **FRIENDS LUCKY(2~20인 7종 복불복 + 나만의 복불복)**, 공통 친구 시스템 및 통합 랭킹을 담은 멀티플레이 모바일 게임 앱입니다.

---

## 스마트폰 & 앱으로 사용하는 3가지 방법

### 방법 1. 지금 바로 Wi-Fi + LTE/5G 어디서나 스마트폰·앱(PWA)으로 사용하기 (추천)
1. `sgame\start_public_mobile.bat`을 더블클릭하거나 터미널에서 실행합니다:
   ```powershell
   python sgame\run_sgame.py
   ```
2. 서버가 시작되면서 **같은 Wi-Fi 주소**와 함께 **Cloudflare 공인 HTTPS 주소(`https://xxxx.trycloudflare.com`)**가 자동으로 연결됩니다. (터널 없이 로컬/Wi-Fi만 쓸 때는 `--no-tunnel` 옵션 사용)
3. PC 브라우저(`http://127.0.0.1:8010`) 우측 상단 **📱 버튼**을 누르면:
   - **🌐 LTE/5G 어디서나 (HTTPS)** QR 코드 & 카톡·문자 공유 링크
   - **📶 같은 Wi-Fi 빠른 접속** QR 코드
   를 바로 스캔하거나 공유할 수 있습니다.
4. 스마트폰으로 HTTPS 주소에 접속해 **홈 화면에 앱 설치**:
   - **Android (Chrome)**: 상단 **📲 지금 설치** 배너 또는 우측 상단 `⋮` → **앱 설치**
   - **iPhone (Safari)**: 하단 **공유(□↑)** → **홈 화면에 추가**
   → 브라우저 주소창 없는 **전체화면 네이티브 앱**처럼 홈 화면 아이콘으로 실행됩니다.

### 방법 2. PC를 꺼도 24시간 접속되는 영구 서버 (무료 HTTPS 클라우드 배포)
- `sgame/` 폴더를 GitHub에 올린 뒤 **Render.com**에서 `render.yaml`로 연결하면 3분 만에 고정 HTTPS 주소(`https://...onrender.com`)가 배포됩니다.
- PC가 꺼져 있어도 언제든 스마트폰 앱으로 접속하고 친구를 초대할 수 있습니다.

### 방법 3. 실제 Android 설치 파일(`.apk`) / iOS 네이티브 앱 빌드
- `sgame/mobile_native/` 폴더에 Capacitor 네이티브 프로젝트와 GitHub Actions 자동 APK 빌드 워크플로(`build-android-apk.yml`)가 준비되어 있습니다.
- `mobile_native/capacitor.config.json`의 `server.url`에 배포된 HTTPS 서버 주소를 입력하고 GitHub Actions를 실행하면 `app-debug.apk`가 자동 생성됩니다.

---

## 테스트 실행

```powershell
python -m pytest sgame/tests/test_sgame_all.py -v
```
