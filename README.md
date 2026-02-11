# AI Factory - Mini App Collection

AI Factory 수업에서 만든 미니 앱 모음집입니다.

---

## 1. W5Q1_link-tree (링크북)

나만의 링크 모음 페이지를 만들고 공유할 수 있는 서비스

**기술 스택**: Express.js, React 18 (CDN), Tailwind CSS, Supabase (PostgreSQL + OAuth + Storage), Drizzle ORM

**주요 기능**:
- Google OAuth 로그인
- 링크 추가/수정/삭제 (CRUD)
- 프로필 이미지 업로드 (Supabase Storage)
- 공개 프로필 페이지 공유

**배포**: https://4link-tree.vercel.app

---

## 2. W5Q2_sweet-potato-talk (고구마톡)

실시간 1:1 메시징 PWA 앱

**기술 스택**: Express.js, React 18 (CDN), Tailwind CSS, Supabase (PostgreSQL + Realtime), Drizzle ORM, JWT, bcryptjs, Web Push API

**주요 기능**:
- 카카오 로그인 / 이메일 회원가입+로그인
- 실시간 1:1 채팅 (Supabase Realtime + 폴링 폴백)
- 온라인/오프라인 상태 표시 (Presence + Heartbeat)
- 푸시 알림 (Web Push, iOS PWA 지원)
- 읽지 않은 메시지 뱃지
- PWA (홈 화면 추가, 오프라인 지원)

**배포**: https://sweet-potato-talk.vercel.app

---

## 3. W5_shoe(toss-payment) (BRUTAL.SHOES)

토스페이먼츠 결제 위젯이 연동된 신발 쇼핑몰

**기술 스택**: Express.js, React 18 (CDN), Tailwind CSS, PostgreSQL (pg), JWT, bcryptjs, TossPayments SDK

**주요 기능**:
- 이메일 회원가입/로그인
- 상품 목록 및 상세 페이지
- 장바구니
- 토스페이먼츠 결제 위젯 연동 (카드, 간편결제 등)
- 주문/결제 승인 처리

**배포**: https://shopping-mall-six-vert.vercel.app

---

## 4. W5G1_todo-db(login) (할 일 관리)

로그인 기능이 있는 할 일 관리 앱

**기술 스택**: Express.js, PostgreSQL (pg), JWT, bcryptjs

**주요 기능**:
- 이메일 회원가입/로그인 (JWT 인증)
- 할 일 추가/수정/삭제/완료 (CRUD)
- 사용자별 데이터 분리

---

## 5. W5_upload-test(storage) (파일 업로드 테스트)

Supabase Storage 파일 업로드 테스트 앱

**기술 스택**: Express.js, Multer, Supabase Storage REST API

**주요 기능**:
- 파일 업로드 (Supabase Storage)
- 업로드된 파일 목록 조회
- 파일 삭제

---

## 공통 구조

모든 프로젝트는 **빌드 도구 없이** 3개 파일로 구성됩니다:

| 파일 | 역할 |
|------|------|
| `server.js` | Express.js 백엔드 (API + 정적 파일 서빙) |
| `index.html` | CDN 기반 React 프론트엔드 (단일 파일) |
| `.env` | 환경변수 (DB 접속 정보, API 키 등) |
