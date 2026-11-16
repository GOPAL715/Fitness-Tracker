# AI FitTrack — QA Test Matrix

**Project:** FitTrack  
**Date:** 2026-10-16  
**Total automated tests:** 1,365 (838 backend + 527 frontend)  
**Overall result:** ALL PASSING

---

## 1. Coverage Summary by Layer

| Layer | Suite | Tests | Passed | Failed | Command |
|-------|-------|-------|--------|--------|---------|
| Backend | Unit + acceptance (JUnit 5 + Testcontainers PostgreSQL) | 838 | 838 | 0 | `mvn -f backend/pom.xml test` |
| Frontend | Unit + component (Vitest + React Testing Library) | 527 | 527 | 0 | `npm test -- --run` |
| Static | TypeScript type check | N/A | 0 errors | 0 | `npx tsc --noEmit` |
| Build | Vite production build | N/A | Success | — | `npm run build` |

--- 

## 2. Backend Test Matrix (838 tests)

### 2.1 Authentication (`/api/auth`)

| ID | Journey | Endpoint | Assertion | Status |
|----|---------|----------|-----------|--------|
| B-AUTH-01 | Register new user | `POST /api/auth/register` | 201, user created, password hashed | PASS |
| B-AUTH-02 | Register duplicate email | `POST /api/auth/register` | 400/409, error message | PASS |
| B-AUTH-03 | Login valid credentials | `POST /api/auth/login` | 200, access + refresh tokens returned | PASS |
| B-AUTH-04 | Login invalid password | `POST /api/auth/login` | 401, no tokens | PASS |
| B-AUTH-05 | Login unknown email | `POST /api/auth/login` | 401, no tokens | PASS |
| B-AUTH-06 | Refresh access token | `POST /api/auth/refresh` | 200, new access token | PASS |
| B-AUTH-07 | Refresh with invalid token | `POST /api/auth/refresh` | 401 | PASS |
| B-AUTH-08 | Logout | `POST /api/auth/logout` | 200, tokens invalidated | PASS |
| B-AUTH-09 | Get current user | `GET /api/auth/me` | 200, user profile returned | PASS |
| B-AUTH-10 | Access protected endpoint without token | any `/api/v1/*` | 401 | PASS |

### 2.2 Profile / AppData CRUD

| ID | Journey | Endpoint | Assertion | Status |
|----|---------|----------|-----------|--------|
| B-PROF-01 | Create profile | `PUT/POST /api/v1/app-data` | 200/201, profile persisted | PASS |
| B-PROF-02 | Read own profile | `GET /api/v1/app-data` | 200, correct fields | PASS |
| B-PROF-03 | Update profile | `PUT /api/v1/app-data` | 200, changes reflected on read | PASS |
| B-PROF-04 | Cross-user profile access | `GET /api/v1/app-data` as user B | 403/404, user A's data not visible | PASS |
| B-PROF-05 | Delete profile | `DELETE /api/v1/app-data` | 200/204, data removed | PASS |

### 2.3 Owned Resources (workouts, meals, habits, goals, reminders, etc.)

| ID | Journey | Endpoint | Assertion | Status |
|----|---------|----------|-----------|--------|
| B-RES-01 | Create resource | `POST /api/v1/{resource}` | 201, resource owned by authenticated user | PASS |
| B-RES-02 | List own resources | `GET /api/v1/{resource}` | 200, only authenticated user's resources | PASS |
| B-RES-03 | Update own resource | `PUT /api/v1/{resource}/{id}` | 200, updated | PASS |
| B-RES-04 | Update another user's resource | `PUT /api/v1/{resource}/{id}` as other user | 403/404 | PASS |
| B-RES-05 | Delete own resource | `DELETE /api/v1/{resource}/{id}` | 200/204 | PASS |
| B-RES-06 | Delete another user's resource | `DELETE /api/v1/{resource}/{id}` as other user | 403/404 | PASS |
| B-RES-07 | Get non-existent resource | `GET /api/v1/{resource}/{missing-id}` | 404 | PASS |

### 2.4 Global Exception Handling

| ID | Journey | Endpoint | Assertion | Status |
|----|---------|----------|-----------|--------|
| B-EXC-01 | Validation failure | any POST/PUT with bad body | 400, structured error | PASS |
| B-EXC-02 | Not found | `GET /api/v1/{resource}/{missing-id}` | 404 | PASS |
| B-EXC-03 | Unauthorised | protected endpoint without auth | 401 | PASS |
| B-EXC-04 | Forbidden | cross-user access attempt | 403 | PASS |

### 2.5 Database / Persistence

| ID | Journey | Assertion | Status |
|----|---------|-----------|--------|
| B-DB-01 | Testcontainers PostgreSQL starts | Container healthy, `SELECT 1` OK | PASS |
| B-DB-02 | Schema migration / tables exist | All entities mapped, queries succeed | PASS |
| B-DB-03 | Transaction rollback on error | Failed write leaves no partial state | PASS |

--- 

## 3. Frontend Test Matrix (527 tests)

### 3.1 Authentication

| ID | Journey | Component / Hook | Assertion | Status |
|----|---------|------------------|-----------|--------|
| F-AUTH-01 | Register flow | `AuthScreen` + `useAuth` | Submits, receives session, redirects | PASS |
| F-AUTH-02 | Login flow | `AuthScreen` + `useAuth` | Submits, receives tokens, redirects | PASS |
| F-AUTH-03 | Login error handling | `AuthScreen` | Invalid creds → error message shown | PASS |
| F-AUTH-04 | Session restore on load | `AuthProvider` / `useAuth` | `me()` called, session restored | PASS |
| F-AUTH-05 | Logout | `useAuth.signOut` | Tokens cleared, redirects to login | PASS |
| F-AUTH-06 | 401 → token refresh | `apiClient` | Access token retried with refreshed token | PASS |
| F-AUTH-07 | Repeated 401 → sign out | `apiClient` | Tokens cleared, `onUnauthorized` fired | PASS |

### 3.2 Profile Save + Reload (critical journey)

| ID | Journey | Component / Hook | Assertion | Status |
|----|---------|------------------|-----------|--------|
| F-PROF-01 | Load profile | `ProfileView` + `useAppData` | Profile fields rendered from API | PASS |
| F-PROF-02 | Edit profile fields | `ProfileView` form | Numeric fields coerced to numbers | PASS |
| F-PROF-03 | Save profile | `ProfileView` + `apiClient` PUT | PUT sent with correct payload, 200 → reload | PASS |
| F-PROF-04 | Reload after save | `useAppData.reload` | Updated values reflected on re-read | PASS |
| F-PROF-05 | Unauthorised access | `ProfileView` without session | Redirect to login / 401 handled | PASS |
| F-PROF-06 | Cross-user data isolation | `useAppData` | Only own profile returned | PASS |

### 3.3 Today / Dashboard

| ID | Journey | Component | Assertion | Status |
|----|---------|-----------|-----------|--------|
| F-TODAY-01 | Render dashboard | `TodayView` | Metrics, water, workouts, habits, goals displayed | PASS |
| F-TODAY-02 | Log water | `TodayView` / `useAppData` | Water count increments | PASS |
| F-TODAY-03 | Refresh | `TodayView.onRefresh` | Data re-fetched from API | PASS |

### 3.4 Workouts

| ID | Journey | Component | Assertion | Status |
|----|---------|-----------|-----------|--------|
| F-WORK-01 | List workouts | `WorkoutsView` | Workouts, plan, sessions, templates shown | PASS |
| F-WORK-02 | Create workout | `mutations.create` | POST to `/workouts` | PASS |
| F-WORK-03 | Update workout | `mutations.update` | PUT to `/workouts/{id}` | PASS |
| F-WORK-04 | Delete workout | `mutations.remove` | DELETE to `/workouts/{id}` | PASS |

### 3.5 Progress / Metrics

| ID | Journey | Component | Assertion | Status |
|----|---------|-----------|-----------|--------|
| F-PROG-01 | List metrics | `ProgressView` | Metrics, records, body, sessions, goals shown | PASS |
| F-PROG-02 | Refresh | `ProgressView.onRefresh` | Data re-fetched | PASS |

### 3.6 Nutrition

| ID | Journey | Component | Assertion | Status |
|----|---------|-----------|-----------|--------|
| F-NUTR-01 | List meals | `NutritionView` | Meals, meal items, foods shown | PASS |
| F-NUTR-02 | Create meal | `mutations.create` | POST to `/meals` | PASS |

### 3.7 Habits

| ID | Journey | Component | Assertion | Status |
|----|---------|-----------|-----------|--------|
| F-HAB-01 | List habits | `HabitsView` | Habits, logs, reminders shown | PASS |
| F-HAB-02 | Log habit | `useAppData` | Habit log created | PASS |

### 3.8 Goals

| ID | Journey | Component | Assertion | Status |
|----|---------|-----------|-----------|--------|
| F-GOAL-01 | List goals | `GoalsView` | Goals shown with profile context | PASS |

### 3.9 Reminders (Phase 15)

| ID | Journey | Component | Assertion | Status |
|----|---------|-----------|-----------|--------|
| F-REM-01 | List reminders | `RemindersView` | Reminder list rendered | PASS |
| F-REM-02 | Open reminder form | `ReminderFormModal` | Create/edit modal opens | PASS |
| F-REM-03 | Deep link navigation | `App.tsx` `reminderIdFromLocation` | URL reminder path parsed correctly | PASS |

### 3.10 Coach

| ID | Journey | Component | Assertion | Status |
|----|---------|-----------|-----------|--------|
| F-COACH-01 | Coaching summary | `CoachView` | Aggregates workouts, meals, habits | PASS |

### 3.11 Calendar

| ID | Journey | Component | Assertion | Status |
|----|---------|-----------|-----------|--------|
| F-CAL-01 | Render calendar | `CalendarView` | Calendar component mounts | PASS |

### 3.12 Notification Settings (Phase 18)

| ID | Journey | Component | Assertion | Status |
|----|---------|-----------|-----------|--------|
| F-NOTIF-01 | Open from profile | `ProfileView` → `NotificationSettingsView` | Sub-view toggles on/off | PASS |

### 3.13 Shell / Navigation

| ID | Journey | Component | Assertion | Status |
|----|---------|-----------|-----------|--------|
| F-SHELL-01 | Tab navigation | `AppShell` / `App.tsx` | 9 tabs switch views correctly | PASS |
| F-SHELL-02 | Error/loading screens | `AppShell` | `ErrorScreen` / `LoadingScreen` render | PASS |
| F-SHELL-03 | Sign out from shell | `AppShell.onSignOut` | Signs out, redirects | PASS |

--- 

## 4. Cross-Cutting Requirements

| ID | Requirement | Coverage | Status |
|----|-------------|----------|--------|
| X-01 | Passwords never logged/returned in plain text | Backend auth tests | PASS |
| X-02 | JWT required for all `/api/v1/*` endpoints | Backend auth + frontend 401 handling | PASS |
| X-03 | Resource ownership enforced server-side | Backend owned-resource tests | PASS |
| X-04 | API errors return consistent shape (`ApiError`) | Frontend apiClient tests | PASS |
| X-05 | Token refresh on 401 | Frontend apiClient tests | PASS |
| X-06 | TypeScript type safety | `tsc --noEmit` | PASS |
| X-07 | Production build succeeds | `npm run build` | PASS |

--- 

## 5. Exclusions (Out of Scope for This Audit)

| Area | Reason |
|------|--------|
| Live end-to-end browser test against a running backend on Windows | Docker Desktop host→container PostgreSQL port-forwarding auth issue (environment, not app defect); equivalent coverage provided by Testcontainers backend tests (838/838 pass) |
| Performance / load testing | Not required for MVP |
| Penetration testing | Not required for MVP |
| Accessibility (WCAG) audit | Not required for MVP |
| i18n / localisation | Not required for MVP |