# 메뉴 현황표 (menu inventory)

> 2026-12-11 기준, 코드를 읽어 정리한 표입니다(코드 변경 없음). 메뉴 정리 준비용.
> 1부 표는 `lib/menu.ts` 의 `MENU_ITEMS` 배열을 스크립트로 그대로 뽑았습니다(배열 순서 = 화면 순서).

## 0. 먼저 알아 둘 구조

- **메뉴의 단일 출처는 `lib/menu.ts`.** PC 사이드바(`app/(app)/Sidebar.tsx`)·휴대폰 드로어(`app/components/HeaderClient.tsx`)·첫 화면 카드(`app/components/EmployeeDashboard.tsx`)가 모두 이 배열을 읽습니다. 사이드바·드로어는 `lib/menuTree.ts buildMenuTree` 를 거친 같은 트리를 그립니다.
- **휴대폰 하단 메뉴는 없습니다.** 화면 폭 768px(md) 미만에서는 사이드바를 숨기고, 상단 왼쪽 ☰ 버튼으로 여는 **왼쪽 드로어**가 사이드바와 같은 트리를 그립니다. 그래서 아래 표의 "사이드바·드로어" 열이 곧 휴대폰 메뉴 여부입니다.
- **그룹 순서:** 메인(🏠, 그룹 밖 고정) → 내 정보(my) → 공통(common) → 시설관리 → 회계 → 인사 → 상조회 → 채용 → 방과후아카데미 → 관리자 영역(admin) → 맨 아래 '이전 기능'(legacy, 접힘 기본). 볼 항목이 하나도 없는 그룹은 통째로 안 보입니다.
- **소제목(section)은 공통 그룹에만** 있습니다: 소통 / 사업·프로그램 / 대장·자료 / 함께 보기.
- **"누구에게 보이는지"의 뜻** (`lib/menu.ts meetsVisibility`):
  - everyone: 로그인한 직원 전원
  - m0: 권한등급 M0(관장·부장·master)
  - role: X / m0OrRole: X / m0OrAnyRole: …: 직무(employee_roles) 보유자, 또는 M0
  - personnel 계열: 인사 파일 열람 권한자(관장·부장·master 자동 + 관장이 지정한 사람). personnelStaff = 그중 M0 아닌 사람, m0Personnel = M0이면서 보유자
  - managerAdmin: /admin 진입 가능자(구글 세션이면서 master 또는 직급 '관장'). **m0 보다 좁음**(부장 제외)
  - smsSender: 문자 발송 허용자(lib/smsAccess)
  - when=myTrainings: 권한과 별개로 "올해 배정된 의무교육이 있을 때만"
- ○ = 그 화면에 나옴, ✗ = `sidebar:false` / `card:false` 로 일부러 뺌.

## 1. 사이드바·드로어 메뉴 전체 (lib/menu.ts)

| # | key | 메뉴 이름 | group | section | href | 누구에게 보이는지 | 사이드바·드로어(휴대폰 포함) | 첫 화면 카드 | 비고 |
|---|---|---|---|---|---|---|---|---|---|
| 0 | `__home__` (MENU_HOME) | 🏠 메인 | (그룹 밖, 맨 위 고정) | | `/` | 로그인 직원 전원 | ○ | ✗ | 배열 밖 상수. 카드 없음 |
| 1 | `my-profile` | 🗂 내 인사기록카드 | my (내 정보) |  | `/profile/hr` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 2 | `my-contracts` | 📝 내 계약서 | my (내 정보) |  | `/profile/hr#contracts` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 3 | `my-certificates` | 🧾 증명서 발급 | my (내 정보) |  | `/profile/hr#my-certificates` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 4 | `my-trainings` | 🎓 내 의무교육 | my (내 정보) |  | `/profile/hr#my-trainings` | everyone (로그인 직원 전원) | ○ | ○ | 데이터 조건 when=myTrainings |
| 5 | `common-mail` | 📬 공용 메일함 | common (공통) | 소통 | `/mail` | everyone (로그인 직원 전원) | ○ | ○ | 배지 숫자 |
| 6 | `common-sms` | ✉️ 문자 발송 | common (공통) | 소통 | `/sms` | smsSender (문자 발송 허용자) | ○ | ○ |  |
| 7 | `common-press-news` | 📰 언론보도 | common (공통) | 소통 | `/press-news` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 8 | `common-business-results` | 📊 사업실적 | common (공통) | 사업·프로그램 | `/business-results` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 9 | `common-business-years` | 🗂️ 연도별 사업 | common (공통) | 사업·프로그램 | `/business-years` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 10 | `common-clubs` | 🎸 동아리관리 | common (공통) | 사업·프로그램 | `/hr/clubs` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 11 | `saem-instructors` | 🧑‍🏫 강사·프로그램 관리 | common (공통) | 사업·프로그램 | `/hr/saems/instructors` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 12 | `common-org-records` | 🏆 기관 대장 | common (공통) | 대장·자료 | `/hr/org-records` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 13 | `common-seal-register` | 🔖 직인사용대장 | common (공통) | 대장·자료 | `/seal-register` | everyone (로그인 직원 전원) | ○ | ○ | 배지 숫자 |
| 14 | `common-partners` | 🤝 거래처관리 | common (공통) | 대장·자료 | `/hr/partners` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 15 | `common-cards` | 💳 명함첩 | common (공통) | 대장·자료 | `/hr/cards` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 16 | `common-duty-board` | 🗓 복무 현황판 | common (공통) | 함께 보기 | `/duties` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 17 | `common-mutual` | 🤲 상조회 현황 | common (공통) | 함께 보기 | `/hr/mutual/ledger` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 18 | `common-credentials` | 🔐 비밀번호 관리 | common (공통) | 함께 보기 | `/hr/credentials` | everyone (로그인 직원 전원) | ○ | ○ |  |
| 19 | `facility-assets` | 📦 비품관리 | facility (시설관리) |  | `/hr/facility/assets` | m0OrRole: M0 또는 facility | ○ | ○ |  |
| 20 | `facility-safety` | 🦺 안전점검 | facility (시설관리) |  | `/hr/facility/safety` | m0OrRole: M0 또는 facility | ○ | ○ |  |
| 21 | `facility-driving` | 🚗 운행기록 | facility (시설관리) |  | `/hr/facility/driving` | m0OrRole: M0 또는 facility | ○ | ○ |  |
| 22 | `facility-rentals` | 🏛️ 대관예약 | facility (시설관리) |  | `/hr/facility/rentals` | m0OrRole: M0 또는 facility | ○ | ○ |  |
| 23 | `facility-institution-visits` | 🏢 기관방문 대장 | facility (시설관리) |  | `/hr/facility/institution-visits` | m0OrRole: M0 또는 facility | ○ | ○ |  |
| 24 | `accounting-salary` | 💰 급여 기준 관리 | accounting (회계) |  | `/hr/salary` | m0OrRoleOrPersonnel: M0·accounting·열람 권한자 | ○ | ○ |  |
| 25 | `accounting-payouts` | 🧾 강사비 지출표 | accounting (회계) |  | `/hr/payouts` | m0OrRole: M0 또는 accounting | ○ | ○ |  |
| 26 | `accounting-leave-plans` | 🌴 연차 사용촉진 | accounting (회계) |  | `/hr/leave-plans` | personnel (인사 파일 열람 권한자) | ○ | ○ |  |
| 27 | `accounting-budget` | 📊 예산 | accounting (회계) |  | `` | m0OrRole: M0 또는 accounting | ○ | ○ | 준비 중(링크 아님) |
| 28 | `hr-records` | 👥 직원 인사관리 | hr (인사) |  | `/hr?tab=records` | personnelStaff (열람 권한자 중 M0 아님) | ○ | ○ |  |
| 29 | `hr-certificates` | 🧾 증명서 발급대장 | hr (인사) |  | `/hr/certificates` | personnelStaff (열람 권한자 중 M0 아님) | ○ | ○ |  |
| 30 | `hr-discipline` | ⚖️ 상벌·인사위원회 | hr (인사) |  | `/hr/discipline` | m0 (권한등급 M0: 관장·부장·master) | ○ | ○ |  |
| 31 | `hr-evaluations` | 📊 인사평가 | hr (인사) |  | `/hr/evaluations` | m0 (권한등급 M0: 관장·부장·master) | ○ | ○ |  |
| 32 | `hr-contracts` | 📝 계약서 | hr (인사) |  | `/hr/contracts` | roleOrPersonnel: hr 또는 personnelStaff | ○ | ○ |  |
| 33 | `hr-leave-promotion` | 🌴 연차 사용촉진 | hr (인사) |  | `/hr/leave-plans` | m0OrRole: M0 또는 hr | ○ | ○ |  |
| 34 | `hr-leave-payout` | 💰 연차수당 산정 | hr (인사) |  | `/hr/leave-payout` | m0OrAnyRole: M0 또는 hr/erp_finance | ○ | ○ |  |
| 35 | `hr-duty-dashboard` | 📈 복무·연차 대시보드 | hr (인사) |  | `/hr/duty-dashboard` | m0OrRole: M0 또는 hr | ○ | ○ |  |
| 36 | `hr-trainings` | 🎓 의무교육 현황 | hr (인사) |  | `/hr/trainings` | roleOrPersonnel: hr 또는 personnelStaff | ○ | ○ | 배지 숫자 |
| 37 | `mutual-manage` | 🤲 상조회 관리 | mutual (상조회) |  | `/hr/mutual/ledger` | role: mutual | ○ | ○ |  |
| 38 | `recruitment-manage` | 📢 채용 관리 | recruitment (채용) |  | `/hr?tab=recruitment` | role: recruitment | ○ | ○ |  |
| 39 | `bangka-members` | 🎒 학생·보호자 관리 | bangka (방과후아카데미) |  | `/bangka/members` | m0OrRole: M0 또는 bangka | ○ | ○ |  |
| 40 | `bangka-enroll` | 📝 신규 접수 | bangka (방과후아카데미) |  | `/bangka/enroll` | m0OrRole: M0 또는 bangka | ○ | ○ |  |
| 41 | `bangka-posts` | 📣 공지·알림장 | bangka (방과후아카데미) |  | `/bangka/posts` | m0OrRole: M0 또는 bangka | ○ | ○ |  |
| 42 | `bangka-meals` | 🍱 급식 | bangka (방과후아카데미) |  | `/bangka/meals` | m0OrRole: M0 또는 bangka | ○ | ○ |  |
| 43 | `bangka-events` | 🗓️ 연간일정 | bangka (방과후아카데미) |  | `/bangka/events` | m0OrRole: M0 또는 bangka | ○ | ○ |  |
| 44 | `admin-mail` | 📬 공용 메일함 | admin (관리자 영역) |  | `/mail` | m0 (권한등급 M0: 관장·부장·master) | ○ | ○ | 배지 숫자 |
| 45 | `admin-recruitment` | 📢 채용 관리 | admin (관리자 영역) |  | `/hr?tab=recruitment` | m0 (권한등급 M0: 관장·부장·master) | ○ | ○ |  |
| 46 | `admin-records` | 👥 전 직원 인사관리 | admin (관리자 영역) |  | `/hr?tab=records` | m0Personnel (M0 이면서 열람 권한자) | ○ | ○ |  |
| 47 | `admin-roles` | 🔑 권한·직무 지정 | admin (관리자 영역) |  | `/hr?tab=records` | m0Personnel (M0 이면서 열람 권한자) | ○ | ○ |  |
| 48 | `admin-trainings` | 🎓 의무교육 현황 | admin (관리자 영역) |  | `/hr/trainings` | m0 (권한등급 M0: 관장·부장·master) | ○ | ○ | 배지 숫자 |
| 49 | `admin-external-judges` | 🧑‍⚖️ 외부 심사위원 | admin (관리자 영역) |  | `/hr/external-judges` | m0 (권한등급 M0: 관장·부장·master) | ○ | ○ |  |
| 50 | `admin-mutual` | 🤲 상조회 | admin (관리자 영역) |  | `/hr/mutual/ledger` | m0 (권한등급 M0: 관장·부장·master) | ○ | ○ |  |
| 51 | `admin-certificates` | 🧾 증명서 발급대장 | admin (관리자 영역) |  | `/hr/certificates` | m0Personnel (M0 이면서 열람 권한자) | ○ | ○ | 배지 숫자 |
| 52 | `admin-contracts` | 📝 계약서 | admin (관리자 영역) |  | `/hr/contracts` | m0 (권한등급 M0: 관장·부장·master) | ○ | ○ |  |
| 53 | `admin-seal` | 🔴 기관 직인 | admin (관리자 영역) |  | `/hr/seal` | m0 (권한등급 M0: 관장·부장·master) | ○ | ○ |  |
| 54 | `admin-saems` | 🧑‍🏫 강사·프로그램 관리 | admin (관리자 영역) |  | `/hr/saems/instructors` | m0 (권한등급 M0: 관장·부장·master) | ○ | ○ |  |
| 55 | `admin-business-results` | 📊 사업실적 | admin (관리자 영역) |  | `/business-results` | m0 (권한등급 M0: 관장·부장·master) | ○ | ○ |  |
| 56 | `admin-press` | 📰 보도자료 기자 | admin (관리자 영역) |  | `/press` | managerAdmin (/admin 진입: 구글 세션 master 또는 관장) | ○ | ○ |  |
| 57 | `admin-erp` | 🔄 ERP 연동 상태 | admin (관리자 영역) |  | `/admin/erp` | managerAdmin (/admin 진입: 구글 세션 master 또는 관장) | ○ | ○ |  |
| 58 | `admin-console` | 🛠 관리자 대시보드 | admin (관리자 영역) |  | `/admin` | managerAdmin (/admin 진입: 구글 세션 master 또는 관장) | ○ | ○ |  |
| 59 | `legacy-activities` | 📒 활동일지 | legacy (활동일지) |  | `/activities` | managerAdmin (/admin 진입: 구글 세션 master 또는 관장) | ○ | ✗ | legacy: 사이드바 맨 아래 '이전 기능'(접힘) |
| 60 | `legacy-new` | ✍️ 활동 작성 | legacy (활동일지) |  | `/new` | managerAdmin (/admin 진입: 구글 세션 master 또는 관장) | ○ | ✗ | legacy: 사이드바 맨 아래 '이전 기능'(접힘) |

총 60개 항목(+ 메인 1개). 같은 주소가 여러 그룹에 있는 경우는 3부에 정리했습니다. 정리할 때 key 로 구분하세요.

## 2. 사이드바 밖의 링크

### 2-1. 상단 바 (app/components/Header.tsx · HeaderClient.tsx) — 로그인 후 모든 화면

| 위치 | 이름 | href | 누구에게 | 사이드바에 같은 주소 |
|---|---|---|---|---|
| 왼쪽 로고 | 동업자씨 로고 | `/` | 전원 | 메인 |
| ☰ 버튼(폰만) | 메뉴 드로어 열기 | — | 로그인 직원 | (드로어 = 1부 표) |
| 🔍 기능 찾기(Ctrl K) | 메뉴 검색 | 1부 표 항목(권한 맞는 것) + 아래 2-2 바로가기 | 로그인 직원 | — |
| 빨간 숫자 배지 | 확인할 일 N건 | `/` | 확인할 일이 1건 이상인 사람 | 메인 |
| 이름 칩(PC 드롭다운) | 관리자 대시보드 | `/admin` | managerAdmin(관장·master)에게만 | 있음(관리자 영역) |
| 이름 칩(PC 드롭다운) | 내 인사기록카드 | `/profile/hr` | managerAdmin 이 **아닌** 직원 | 있음(`my-profile`) |
| 이름 칩(PC 드롭다운) | 비밀번호 변경 | `/profile/password` | managerAdmin 이 아닌 직원 | **없음** |
| 이름 칩(PC 드롭다운) | 로그아웃 | (폼 전송) | 전원 | — |
| 드로어 맨 아래(폰) | 관리자 대시보드 / 내 인사기록카드·비밀번호 변경 / 로그아웃 | 위와 같음 | 위와 같음 | 위와 같음 |

※ 폰에서는 이름 칩이 드롭다운이 아니라 이름 표시만이고, 같은 링크가 드로어 맨 아래에 있습니다.

### 2-2. 상단 검색 전용 바로가기 (lib/menuSearch.ts `SEARCH_SHORTCUTS`) — 사이드바에는 없음

| key | 이름 | href | 누구에게 보이는지 | 사이드바에 같은 주소 |
|---|---|---|---|---|
| `act-visit-backfill` | 기관방문 과거 자료 전체 가져오기 | `/hr/facility/institution-visits` | managerAdmin | 있음 |
| `act-erp-backfill` | 기관방문 과거 자료 (ERP 연동 상태) | `/admin/erp` | managerAdmin | 있음 |
| `act-erp-sync` | ERP 지금 동기화 | `/admin/erp` | managerAdmin | 있음 |
| `act-erp-link` | ERP 직원 계정 연결 | `/admin/erp` | managerAdmin | 있음 |
| `act-rental-sync` | 대관예약 지금 동기화 | `/hr/facility/rentals` | managerAdmin | 있음 |
| `act-visit-check` | 기관방문 결과 확인 | `/hr/facility/institution-visits?tab=list&status=needs_check` | m0OrRole: facility | 있음(탭 없이) |
| `act-visit-stats` | 기관방문 통계·엑셀 | `/hr/facility/institution-visits?tab=stats` | m0OrRole: facility | 있음(탭 없이) |
| `act-visit-ledger-print` | 기관방문 대장 출력 | `/hr/facility/institution-visits` | m0OrRole: facility | 있음 |
| `act-visit-manual` | 기관방문 직접 등록·엑셀 올리기 | `/hr/facility/institution-visits?tab=list` | m0OrRole: facility | 있음(탭 없이) |
| `act-visit-ledger-close` | 기관방문 마감 | `/hr/facility/institution-visits` | managerAdmin | 있음 |
| `act-payroll-order` | 급여대장 출력 순서 | `/hr/salary?tab=monthly` | personnel | 있음(탭 없이) |
| `act-payslip-send` | 급여명세서 발송 | `/hr/salary?tab=monthly` | personnel | 있음(탭 없이) |
| `act-sms-send` | 문자 보내기 | `/sms` | smsSender | 있음 |
| `act-backup` | 데이터 백업 | `/hr/backup` | m0 | **없음** |
| `act-sensitive-log` | 민감정보 열람 기록 | `/admin/sensitive` | m0 | **없음** |
| `act-accounts` | 직원 계정 관리 | `/admin?tab=accounts` | managerAdmin | 있음(`/admin`) |
| `act-press-homepage` | 보도자료 홈페이지 게시 | `/press-news/homepage` | m0 | **없음**(`/press-news` 는 있음) |
| `act-business-resync` | 사업실적 대관·기관방문 다시 불러오기 | `/business-results` | everyone | 있음 |
| `act-password` | 비밀번호 변경 | `/profile/password` | everyone | **없음** |

### 2-3. 첫 화면(로그인 후 `/`, app/(app)/page.tsx · EmployeeDashboard.tsx) — 메뉴 카드 밖의 링크

메뉴 카드 자체(내 정보·공통·담당 업무·관리자 영역)는 1부 표의 "첫 화면 카드 ○" 항목을 같은 권한으로 그립니다. 그 밖에 있는 링크는 다음과 같습니다(위에서 아래 순서).

| 구역 | 이름 | href | 누구에게(나타나는 조건) | 사이드바에 같은 주소 |
|---|---|---|---|---|
| 맨 위 배너 | 채용 진행 중 N건 보기 | `/recruitment` | 공개 중인 공고가 1건 이상일 때 전원 | **없음**(공개 페이지) |
| 배너 | PIN 설정 제안 | `/profile/pin` | PIN 대상인데 아직 설정 안 한 직원 | **없음** |
| 인사말 아래 | 내 인사기록카드에서 입력하기 → | `/profile/hr` | 이메일·연락처·입사일 등이 비어 있는 직원 | 있음 |
| 확인할 일 | 인사발령 정정 요청 | `/hr?tab=records&driver=…&section=appointment` | personnel | 있음(`/hr`) |
| 확인할 일 | 증명서 발급 승인 대기 | `/hr/certificates` | M0 | 있음 |
| 확인할 일 | 직인 결재 대기 | `/seal-register` | 직인 결재 직급(SEAL_APPROVER_RANKS) | 있음 |
| 확인할 일 | 강사 계약서 관장 날인 대기 | `/hr/saems/contracts?contract=…` 또는 `?filter=seal_pending` | 관장(isDirector) | **없음**(강사 화면 안 탭) |
| 확인할 일 | 근로·연봉계약서 센터장 서명 대기 | `/hr/contracts?…filter=sign_pending` | 관장(isDirector) | 있음(`/hr/contracts`) |
| 확인할 일 | 강사 강의확인증 신청 대기 | `/hr/saems/certificates` | M0 또는 saem 직무 | **없음** |
| 확인할 일 | 연차 사용촉진(기한 경과·D-3·계획서 미제출) | `/hr/leave-plans` | M0 또는 hr 직무 | 있음 |
| 확인할 일 | 기관방문 결과 확인 | `/hr/facility/institution-visits?tab=list&status=needs_check` | M0 또는 facility 직무 | 있음(탭 없이) |
| 내 심사 배정 | 공고별 면접 심사 | `/recruitment/<slug>/interview` | 면접 심사위원으로 배정된 사람 | **없음** |
| 복무 현황판 | 전체 보기 / 더 보기 | `/duties` | 전원 | 있음 |
| 복무 현황판 | 기관방문 건 링크(행마다) | 그날 기관방문 화면 주소 | 그날 기관방문이 있을 때 | 있음 |
| 공지사항 | 전체 보기 → / 각 공지 | `/announcements` | 전원 | **없음** |
| 내 정보 구역 | 연차 사용계획서 작성 | `/profile/hr#leave-plan` | 계획서가 발부됐는데 아직 안 낸 직원 | 없음(`/profile/hr` 탭) |

### 2-4. 로그인 전 첫 화면(`/`, 헤더·사이드바 없음)

| 이름 | href | 조건 |
|---|---|---|
| 채용 공고 카드 | `/recruitment` | 공개 중인 공고가 1건 이상 |
| 직원 업무 시스템(구글 로그인) | `/api/auth/google/login?next=/` | 항상 |
| PIN 입력 | (같은 화면) | 이 기기에서 PIN 을 설정한 적이 있을 때 |

## 3. 정리할 때 눈여겨볼 점 (관찰만, 판단은 정리 회의에서)

- **사이드바에 없고 다른 곳에서만 들어가는 주소:** `/announcements`(공지사항), `/profile/password`, `/profile/pin`, `/hr/backup`, `/admin/sensitive`, `/press-news/homepage`, `/hr/saems/contracts`·`/hr/saems/certificates`(강사 화면 안), `/recruitment`.
- **같은 주소가 여러 번 나오는 항목(10곳)** — 조건이 겹치는지에 따라 실제로 한 사람에게 두 번 보이는지가 갈립니다:
  - `/mail`: common-mail(everyone) · admin-mail(m0) → **M0 에게 두 번**
  - `/business-results`: common-business-results(everyone) · admin-business-results(m0) → **M0 에게 두 번**
  - `/hr/saems/instructors`: saem-instructors(everyone) · admin-saems(m0) → **M0 에게 두 번**
  - `/hr/mutual/ledger`: common-mutual(everyone) · mutual-manage(role mutual) · admin-mutual(m0) → **M0 에게 두 번, M0+mutual 직무면 세 번**
  - `/hr/trainings`: hr-trainings(hr 직무 또는 personnelStaff) · admin-trainings(m0) → M0 이면서 hr 직무면 두 번
  - `/hr/contracts`: hr-contracts(hr 직무 또는 personnelStaff) · admin-contracts(m0) → M0 이면서 hr 직무면 두 번
  - `/hr?tab=recruitment`: recruitment-manage(role recruitment) · admin-recruitment(m0) → M0 이면서 recruitment 직무면 두 번
  - `/hr/leave-plans`: accounting-leave-plans(personnel) · hr-leave-promotion(M0 또는 hr) → 열람 권한자인 M0 는 두 번
  - `/hr?tab=records`: hr-records(personnelStaff) · admin-records·admin-roles(둘 다 m0Personnel) → hr-records 와 관리자 쪽은 겹치지 않지만, **관리자 영역 안의 두 항목은 같은 사람에게 같은 주소로 두 번**
  - `/hr/certificates`: hr-certificates(personnelStaff) · admin-certificates(m0Personnel) → 겹치지 않음(한 번만 보임)
  - (`/profile/hr#…` 내 정보 4개는 탭이 달라 중복 아님)
- **휴대폰 하단 탭 바는 없음** — 하단 메뉴를 새로 만들 계획이면 `lib/menu.ts` 에 표시 여부 칸(예: sidebar/card 처럼)을 하나 더 두는 방식이 기존 구조와 맞습니다.
- 상단 이름 칩의 '내 인사기록카드·비밀번호 변경'은 **관장(managerAdmin)에게는 안 보이고** 대신 '관리자 대시보드'만 보입니다.
