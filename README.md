# 소소도담 메일

Apple Mail의 느린 동기화를 대체하기 위한 **멀티 계정(10개 이상) 실시간 웹메일**입니다.
모든 계정에 IMAP IDLE 연결을 상시 유지하고, 받은 메일은 로컬 SQLite에 저장해 목록 조회와 검색을 즉시 처리합니다.

- Next.js 16 (App Router) · TypeScript · Tailwind CSS 4
- imapflow (IMAP IDLE) · nodemailer (SMTP) · mailparser (MIME 파싱)
- better-sqlite3 (로컬 캐시 + FTS5 trigram 한글 부분 검색)
- Pretendard · Lucide 아이콘

## 실행

```bash
npm install
```

```bash
npm run build
```

```bash
npm start
```

http://127.0.0.1:3000 에 접속한 뒤 **계정 추가**에서 메일 계정을 등록합니다.
개발 모드는 `npm run dev`로 실행합니다.

> 동기화 엔진이 서버 프로세스 안에서 상시 동작하므로 `next start`처럼 **계속 실행되는 Node 서버**가 필요합니다.
> Vercel 같은 서버리스 환경에서는 동작하지 않습니다.

### 환경 변수 (선택)

`.env.example`을 `.env.local`로 복사해서 사용합니다.

| 변수 | 설명 |
| --- | --- |
| `MAIL_DATA_DIR` | SQLite DB·암호화 키 저장 위치 (기본 `./data`) |
| `MAIL_SECRET_KEY` | 비밀번호 암호화 키 (hex 64자). 없으면 `data/.secret.key`를 자동 생성 |
| `APP_PASSWORD` | 설정하면 전체 앱에 HTTP Basic 인증 적용. **외부에서 접근 가능한 곳에 띄울 때는 필수** |
| `SYNC_INBOX_LIMIT` / `SYNC_FOLDER_LIMIT` | 초기 동기화 범위 (기본 받은편지함 1000통, 기타 폴더 300통) |
| `IMAP_ALLOW_SELF_SIGNED` | `1`이면 자체 서명 인증서 허용 (사내 메일 서버용) |

기본 `npm start`는 `127.0.0.1`에만 열립니다. 같은 네트워크의 다른 기기에서 쓰려면 `APP_PASSWORD`를 설정하고 `npm run start:lan`으로 실행하세요.

## 구조

```
src/
  instrumentation.ts      서버 시작 시 동기화 엔진 기동
  proxy.ts                APP_PASSWORD Basic 인증
  server/
    sync.ts               계정별 워커: IDLE 연결(INBOX 상시) + 작업 연결, 자동 재연결(지수 백오프)
    store.ts              폴더/메일 캐시, 목록·검색 쿼리, 본문·첨부 저장
    actions.ts            읽음/별표/삭제/이동/보관, SMTP 발송 + 보낸편지함 저장
    db.ts                 SQLite 스키마 (WAL, FTS5 trigram)
    crypto.ts             AES-256-GCM 비밀번호 암호화
    events.ts             서버 이벤트 버스 → SSE
  app/api/                REST + SSE(/api/events)
  components/             3단 레이아웃 UI
```

### 동기화 방식

1. 계정마다 IMAP 연결 2개를 사용합니다.
   - **IDLE 연결**: 받은편지함을 상시 선택해 두고 서버 푸시(EXISTS/EXPUNGE/FETCH FLAGS)를 받습니다.
   - **작업 연결**: 본문 다운로드, 플래그 변경, 이동·삭제, 다른 폴더 동기화에 사용합니다. 작업 때문에 IDLE이 끊기지 않습니다.
2. 새 메일이 오면 새 UID의 헤더만 받아 SQLite에 저장하고, SSE로 화면에 반영하고 알림을 띄웁니다. 최근 메일 40통은 본문까지 미리 받아 둡니다.
3. 연결이 끊기면 1초~60초 지수 백오프로 자동 재연결하고, 마지막 UID 이후만 이어서 받습니다. UIDVALIDITY가 바뀌면 해당 폴더 캐시를 새로 만듭니다.
4. 보낸편지함·임시보관함·보관함·휴지통·스팸은 3분마다, 그 밖의 폴더는 열 때 동기화합니다.

### HTML 메일 렌더링

- `sandbox` iframe(`allow-scripts` 없음) + `srcdoc`로 격리해서 메일 CSS가 앱 화면에 섞이지 않고, 스크립트도 실행되지 않습니다.
- CSP 메타 태그로 외부 리소스를 제한합니다. 환경 설정에서 원격 이미지(추적 픽셀)를 차단할 수 있습니다.
- `color-scheme: light`로 고정해서 OS 다크 모드에서도 글자가 안 보이는 일이 없도록 했습니다.
- `cid:` 인라인 이미지는 로컬에 저장한 첨부 URL로 바꿔서 표시합니다.

## 단축키

| 키 | 동작 | 키 | 동작 |
| --- | --- | --- | --- |
| `J` / `K` | 다음 / 이전 메일 | `E` | 보관 |
| `R` | 답장 | `#` | 삭제 |
| `A` | 전체 답장 | `S` | 별표 |
| `F` | 전달 | `U` | 읽음/안읽음 |
| `C` | 새 메일 | `/` | 검색 |
| `⌘/Ctrl + Enter` | 보내기 | | |

## macOS 앱처럼 쓰기 (PWA)

Chrome/Edge에서 주소창의 설치 버튼, Safari(macOS Sonoma 이상)에서 **파일 → Dock에 추가**를 선택하면 독립된 창으로 실행됩니다.
안 읽은 메일 수가 Dock 아이콘 배지로 표시되고, 창이 백그라운드에 있을 때 새 메일 시스템 알림을 받습니다(계정 관리 → 알림 허용).
Mac에서 상시 실행하려면 `launchd`나 `pm2`로 `npm start`를 로그인 시 자동 실행하도록 등록하세요.

## 계정 등록 팁

- **Gmail**: 2단계 인증을 켠 뒤 '앱 비밀번호'를 발급해서 사용합니다.
- **iCloud**: appleid.apple.com에서 '앱 암호'를 발급합니다.
- **네이버 / 다음**: 메일 환경설정에서 IMAP/SMTP 사용을 켜야 합니다.
- 저장하기 전에 **접속 테스트**로 IMAP·SMTP 연결을 확인할 수 있습니다.
