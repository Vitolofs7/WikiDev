# Private Access & Admin User Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lock WikiDev behind an authenticated, admin-approved user perimeter with a global private access screen and a `/admin` user management panel.

**Architecture:** FastAPI tracks `approval_status` (`pending` | `approved`) alongside `is_active` on `User`, returning HTTP `202` without session cookies for non-admin registrations and exposing `/api/admin/users` endpoints guarded by `require_admin` + `verify_csrf`. Next.js wraps the application shell inside `PrivateAppGuard` so unauthenticated visitors see only the private access/request form while the `admin` manages requests and accounts from `/admin`.

**Tech Stack:** Python 3.10+, FastAPI, SQLAlchemy (SQLite/PostgreSQL), Pydantic v2, pytest; Next.js 16 (App Router), React 19, TypeScript 5, Tailwind CSS 4, Lucide icons.

**Spec:** `docs/superpowers/specs/2026-12-04-private-access-admin-design.md`

## Global Constraints

- Legacy SQLite database (`backend/wikidev.db`) migration in `init_db()` must be non-destructive and default existing `users` rows to `approval_status = 'approved'`.
- All state-changing `/api/admin/*` endpoints must enforce `Depends(require_admin)`, `Depends(verify_csrf)`, and `Depends(notes_write_limiter)`.
- `admin` must never be allowed to deactivate or delete their own account or any `role == "admin"` account (`HTTP 400`).
- Deleting a user via `/api/admin/users/{user_id}` must delete physical note attachment files from `config.IMAGES_DIR` in addition to cascading DB rows.
- Zero `middleware.ts` cookie coupling on Next.js SSR so split-origin deployments continue to work.
- All user-facing copy in Spanish, matching WikiDev's deep maritime slate + coastal teal visual tokens.

## Review Focus

1. Submitting an **incorrect password** for a `pending` or `disabled` account must return `401 Credenciales inválidas` (never `403`) so third parties cannot enumerate account states without knowing the password (pinned in Task 1).
2. Re-registering with a username or email that already has a `pending` request must return `409` without overwriting the existing pending account (pinned in Task 1).
3. Startup `sync_admin_role(db)` when `ADMIN_USERNAME` points to a previously `pending` (`is_active=False`) account must promote it to `role="admin"`, `approval_status="approved"`, `is_active=True` so the owner is never locked out (pinned in Task 1).
4. Calling `/api/admin/users/{id}/approve`, `/status`, or `DELETE` with a non-existent `user_id` must return `404` cleanly (pinned in Task 2).
5. Admin approving or reactivating an account with prior `locked_until` / `failed_login_attempts` must clear both fields so the user can sign in immediately (pinned in Task 2).

---

### Task 1: Backend `approval_status`, SQLite Migration, and Pending Registration / Login Guards

**Files:**
- Modify: `backend/auth/models.py`
- Modify: `backend/notes/database.py`
- Modify: `backend/auth/roles.py`
- Modify: `backend/auth/schemas.py`
- Modify: `backend/auth/dependencies.py`
- Modify: `backend/auth/router.py`
- Test: `backend/tests/test_security.py`

**Interfaces:**
- Produces:
  - `User.approval_status: str` (`"pending"` | `"approved"`, default `"approved"` on model/SQLite migration)
  - `ApprovalStatus(str, Enum)` in `backend/auth/roles.py` (`PENDING = "pending"`, `APPROVED = "approved"`)
  - `RegisterPendingResponse(BaseModel)` in `backend/auth/schemas.py`: `{ status: Literal["pending"], message: str }`
  - `AuthResponse(BaseModel)` in `backend/auth/schemas.py`: `{ status: Literal["authenticated"] = "authenticated", user: UserOut, csrf_token: str }` (`UserOut` includes `is_active: bool` and `approval_status: ApprovalStatus`)
  - `POST /api/auth/register` returns `202` (`RegisterPendingResponse`) for regular users and `201` (`AuthResponse` + cookies) for configured admin

- [ ] **Step 1: Update existing test helper and write failing tests in `backend/tests/test_security.py`**

Update `_register_user` in `backend/tests/test_security.py` so regular test users registered via `_register_user` are approved in the test DB and logged in when `res.status_code == 202` (keeping all 13 existing security tests exercising real endpoints), update `test_password_policy_argon2id_and_cookie_flags` and `test_user_roles_admin_assignment_sync_and_access_control` for `202` non-admin registration, and add `test_pending_registration_and_login_guards`:

```python
def test_pending_registration_and_login_guards(
    test_env, monkeypatch: pytest.MonkeyPatch
):
    from auth.roles import ApprovalStatus, UserRole, sync_admin_role

    monkeypatch.setattr(config, "ADMIN_USERNAME", "boss")
    monkeypatch.setattr(config, "ADMIN_EMAIL", "")

    client = _new_client()
    # 1. Non-admin registration -> 202 pending, no session cookie
    reg = client.post(
        "/api/auth/register",
        json={
            "username": "guest1",
            "email": "guest1@example.com",
            "password": "StrongPass!2026",
        },
    )
    assert reg.status_code == 202
    assert reg.json()["status"] == "pending"
    assert client.cookies.get("wikidev_session") is None

    # 2. Duplicate registration against pending account -> 409
    dup = client.post(
        "/api/auth/register",
        json={
            "username": "guest1",
            "email": "other@example.com",
            "password": "StrongPass!2026",
        },
    )
    assert dup.status_code == 409

    # 3. Wrong password on pending account -> generic 401 (no state leak)
    bad_pw = client.post(
        "/api/auth/login",
        json={"identifier": "guest1", "password": "WrongPassword!1"},
    )
    assert bad_pw.status_code == 401
    assert bad_pw.json()["detail"] == "Credenciales inválidas"

    # 4. Correct password on pending account -> 403 pending message
    pending_login = client.post(
        "/api/auth/login",
        json={"identifier": "guest1", "password": "StrongPass!2026"},
    )
    assert pending_login.status_code == 403
    assert "pendiente" in pending_login.json()["detail"].lower()

    # 5. Configured admin registers -> 201 immediate session + approved
    admin_client = _new_client()
    admin_reg = admin_client.post(
        "/api/auth/register",
        json={
            "username": "boss",
            "email": "boss@example.com",
            "password": "StrongPass!2026",
        },
    )
    assert admin_reg.status_code == 201
    assert admin_reg.json()["user"]["role"] == UserRole.ADMIN.value
    assert admin_reg.json()["user"]["approval_status"] == ApprovalStatus.APPROVED.value

    # 6. sync_admin_role promotes a pending account if configured as admin
    monkeypatch.setattr(config, "ADMIN_USERNAME", "guest1")
    db = test_env["session_factory"]()
    try:
        sync_admin_role(db)
        promoted = db.query(User).filter(User.username == "guest1").first()
        assert promoted.role == UserRole.ADMIN.value
        assert promoted.approval_status == ApprovalStatus.APPROVED.value
        assert promoted.is_active is True
    finally:
        db.close()
```

- [ ] **Step 2: Run backend tests to verify the new test fails**

Run: `npm run test:backend`
Expected: FAIL (`ImportError: cannot import name 'ApprovalStatus'` / `201 != 202`).

- [ ] **Step 3: Implement `ApprovalStatus`, DB migration, schemas, session check, and register/login handlers**

1. `backend/auth/roles.py`: add `class ApprovalStatus(str, Enum): PENDING = "pending"; APPROVED = "approved"`. In `sync_admin_role(db)`, when `should_be_admin` is `True`, also ensure `user.approval_status = ApprovalStatus.APPROVED.value` and `user.is_active = True`.
2. `backend/auth/models.py`: add `approval_status = Column(String(20), default="approved", nullable=False, index=True)` on `User`.
3. `backend/notes/database.py`: add `_ensure_legacy_users_columns()` called from `init_db()` adding `approval_status VARCHAR(20) NOT NULL DEFAULT 'approved'` + index `ix_notes_users_approval_status` if missing on `users`.
4. `backend/auth/schemas.py`: add `is_active: bool = True` and `approval_status: ApprovalStatus = ApprovalStatus.APPROVED` to `UserOut`; add `status: Literal["authenticated"] = "authenticated"` to `AuthResponse`; add `RegisterPendingResponse(BaseModel)` with `status: Literal["pending"] = "pending"` and `message: str`.
5. `backend/auth/dependencies.py`: in `get_current_session`, add `or session.user.approval_status != ApprovalStatus.APPROVED.value` to the `401` guard.
6. `backend/auth/router.py`:
   - `POST /register` (`response_model=AuthResponse | RegisterPendingResponse`): if `is_configured_admin(...)`, create with `role="admin"`, `approval_status="approved"`, `is_active=True`, create session, set cookies, return `201` (`JSONResponse` or `response.status_code = 201`). Otherwise create with `role="user"`, `approval_status="pending"`, `is_active=False`, set `response.status_code = status.HTTP_202_ACCEPTED`, log `"access_requested"`, and return `RegisterPendingResponse(message="Solicitud enviada. El administrador debe aprobar tu cuenta antes de poder entrar.")`.
   - `POST /login`: verify password FIRST (`if not is_valid:` increment `failed_login_attempts` and raise `401 Credenciales inválidas`). Once password is valid: if `user.approval_status == ApprovalStatus.PENDING.value`, log `"login_blocked_pending"` and raise `HTTPException(403, "Tu solicitud de acceso sigue pendiente de aprobación por el administrador.")`; if `not user.is_active`, log `"login_blocked_inactive"` and raise `HTTPException(403, "Tu cuenta está desactivada. Contacta con el administrador.")`.

- [ ] **Step 4: Run backend tests and Bandit to verify everything passes**

Run: `npm run test:backend` and `Set-Location backend; .\.venv\Scripts\python.exe -m bandit -r auth code_execution notes shared main.py -ll -q`
Expected: `14 passed` and `0` Bandit findings.

- [ ] **Step 5: Commit Task 1**

```powershell
git add backend/auth/models.py backend/notes/database.py backend/auth/roles.py backend/auth/schemas.py backend/auth/dependencies.py backend/auth/router.py backend/tests/test_security.py
git commit -m "feat(auth): require admin approval for new user registrations"
```

---

### Task 2: Backend Admin User Management API (`/api/admin/users`)

**Files:**
- Create: `backend/auth/admin_router.py`
- Modify: `backend/auth/schemas.py`
- Modify: `backend/notes/router.py` (export `remove_note_image_file` or reuse shared safe image cleanup helper)
- Modify: `backend/main.py`
- Test: `backend/tests/test_security.py`

**Interfaces:**
- Consumes: `require_admin`, `verify_csrf`, `User`, `UserSession`, `ApprovalStatus`, `UserRole`, `Note`, `NoteImage`
- Produces:
  - `AdminUserOut`: `{ id: int, username: str, email: str, role: UserRole, is_active: bool, approval_status: ApprovalStatus, created_at: datetime, notes_count: int }`
  - `AdminUsersCounts`: `{ total: int, pending: int, active: int, disabled: int }`
  - `AdminUsersListResponse`: `{ counts: AdminUsersCounts, users: list[AdminUserOut] }`
  - `UserStatusUpdate`: `{ is_active: bool }`
  - Endpoints on `/api/admin/users`:
    - `GET /api/admin/users` -> `AdminUsersListResponse`
    - `GET /api/admin/users/pending-count` -> `{ "pending": int }`
    - `POST /api/admin/users/{user_id}/approve` -> `AdminUserOut`
    - `POST /api/admin/users/{user_id}/status` -> `AdminUserOut`
    - `DELETE /api/admin/users/{user_id}` -> `{ "ok": True }`

- [ ] **Step 1: Write failing test `test_admin_users_api_approve_suspend_delete_and_guards` in `backend/tests/test_security.py`**

```python
def test_admin_users_api_approve_suspend_delete_and_guards(
    test_env, monkeypatch: pytest.MonkeyPatch
):
    from datetime import timedelta
    from auth.security import utc_now

    monkeypatch.setattr(config, "ADMIN_USERNAME", "rootadmin")
    monkeypatch.setattr(config, "ADMIN_EMAIL", "")

    admin_client = _new_client()
    admin_auth = _register_user(admin_client, "rootadmin", "root@example.com")
    admin_csrf = admin_auth["csrf_token"]
    admin_id = admin_auth["user"]["id"]

    # Regular user submits access request (pending)
    guest_client = _new_client()
    guest_client.post(
        "/api/auth/register",
        json={
            "username": "invited_user",
            "email": "invited@example.com",
            "password": "StrongPass!2026",
        },
    )

    # Check pending-count and list
    assert admin_client.get("/api/admin/users/pending-count").json() == {"pending": 1}
    listing = admin_client.get("/api/admin/users").json()
    assert listing["counts"] == {"total": 2, "pending": 1, "active": 1, "disabled": 0}
    guest_id = next(u["id"] for u in listing["users"] if u["username"] == "invited_user")

    # Simulate prior lockout on pending user to verify approve clears it
    db = test_env["session_factory"]()
    try:
        g = db.query(User).filter(User.id == guest_id).first()
        g.failed_login_attempts = 4
        g.locked_until = utc_now() + timedelta(minutes=15)
        db.commit()
    finally:
        db.close()

    # Non-existent user -> 404
    assert (
        admin_client.post(
            "/api/admin/users/99999/approve",
            headers={"X-CSRF-Token": admin_csrf},
        ).status_code
        == 404
    )

    # Approve guest -> can now log in, create note + image
    approved = admin_client.post(
        f"/api/admin/users/{guest_id}/approve",
        headers={"X-CSRF-Token": admin_csrf},
    )
    assert approved.status_code == 200
    assert approved.json()["approval_status"] == "approved"
    assert approved.json()["is_active"] is True

    login_res = guest_client.post(
        "/api/auth/login",
        json={"identifier": "invited_user", "password": "StrongPass!2026"},
    )
    assert login_res.status_code == 200
    guest_csrf = login_res.json()["csrf_token"]

    # Approved regular user cannot access /api/admin/users* -> 403
    assert guest_client.get("/api/admin/users").status_code == 403
    assert (
        guest_client.post(
            f"/api/admin/users/{admin_id}/status",
            json={"is_active": False},
            headers={"X-CSRF-Token": guest_csrf},
        ).status_code
        == 403
    )

    # Guest uploads an image to verify physical cleanup on user deletion
    note_id = guest_client.post(
        "/api/notes/",
        json={"title": "Apunte", "content": "x"},
        headers={"X-CSRF-Token": guest_csrf},
    ).json()["id"]
    img_filename = guest_client.post(
        f"/api/notes/{note_id}/images",
        files={"file": ("pic.png", _make_png_bytes(), "image/png")},
        headers={"X-CSRF-Token": guest_csrf},
    ).json()["images"][0]["filename"]
    img_path = test_env["images_dir"] / img_filename
    assert img_path.is_file()

    # Admin cannot deactivate or delete themselves -> 400
    assert (
        admin_client.post(
            f"/api/admin/users/{admin_id}/status",
            json={"is_active": False},
            headers={"X-CSRF-Token": admin_csrf},
        ).status_code
        == 400
    )
    assert (
        admin_client.delete(
            f"/api/admin/users/{admin_id}",
            headers={"X-CSRF-Token": admin_csrf},
        ).status_code
        == 400
    )

    # Admin deactivates guest -> active session immediately revoked (401)
    deact = admin_client.post(
        f"/api/admin/users/{guest_id}/status",
        json={"is_active": False},
        headers={"X-CSRF-Token": admin_csrf},
    )
    assert deact.status_code == 200
    assert deact.json()["is_active"] is False
    assert guest_client.get("/api/auth/me").status_code == 401

    # Admin deletes guest -> DB rows + physical image file removed
    deleted = admin_client.delete(
        f"/api/admin/users/{guest_id}",
        headers={"X-CSRF-Token": admin_csrf},
    )
    assert deleted.status_code == 200
    assert not img_path.exists()
```

- [ ] **Step 2: Run backend tests to verify the new test fails**

Run: `npm run test:backend`
Expected: FAIL (`404` on `/api/admin/users/pending-count`).

- [ ] **Step 3: Implement `backend/auth/admin_router.py`, schemas, and wire in `backend/main.py`**

1. Add `AdminUserOut`, `AdminUsersCounts`, `AdminUsersListResponse`, and `UserStatusUpdate` to `backend/auth/schemas.py`.
2. Export `remove_file_safely` (alias of `_remove_file_safely`) in `backend/notes/router.py` so `admin_router.py` reuses the exact validated image-deletion helper without duplicating path checks.
3. Create `backend/auth/admin_router.py` (`APIRouter(prefix="/admin/users", tags=["admin"])`) implementing the 5 endpoints per Spec §5.3 (`case((User.approval_status == "pending", 0), else_=1)` ordering, `func.count(Note.id)` outerjoin for `notes_count`, `404` on missing user, `400` on admin target, session revocation on `is_active=False`, physical file cleanup on `DELETE`).
4. Register `app.include_router(admin_router, prefix="/api")` in `backend/main.py`.

- [ ] **Step 4: Run backend tests and Bandit to verify everything passes**

Run: `npm run test:backend` and `Set-Location backend; .\.venv\Scripts\python.exe -m bandit -r auth code_execution notes shared main.py -ll -q`
Expected: `15 passed` and `0` Bandit findings.

- [ ] **Step 5: Commit Task 2**

```powershell
git add backend/auth/schemas.py backend/auth/admin_router.py backend/notes/router.py backend/main.py backend/tests/test_security.py
git commit -m "feat(admin): add user approval, status, and deletion API endpoints"
```

---

### Task 3: Frontend Auth Service, Context & Global `PrivateAppGuard`

**Files:**
- Modify: `frontend/src/auth/services/auth.service.ts`
- Modify: `frontend/src/auth/context/AuthProvider.tsx`
- Modify: `frontend/src/auth/components/AuthModal.tsx`
- Create: `frontend/src/auth/components/PrivateAppGuard.tsx`
- Modify: `frontend/src/app/layout.tsx`

**Interfaces:**
- Produces:
  - `ApprovalStatus = "pending" | "approved"`
  - `RegisterOutcome = { status: "authenticated"; user: AuthUser; csrf_token: string } | { status: "pending"; message: string }`
  - `AdminUserItem`, `AdminUsersCounts`, `AdminUsersListResponse` in `auth.service.ts`
  - `adminUsersApi` in `auth.service.ts`: `list()`, `getPendingCount()`, `approve(userId)`, `setStatus(userId, isActive)`, `remove(userId)`
  - `useAuth()` additions: `register(...) => Promise<RegisterOutcome>`, `pendingUsersCount: number`, `refreshPendingCount: () => Promise<void>`
  - `PrivateAppGuard` wrapping `SearchProvider`, `ConditionalNavbar`, `HistoryTracker`, and `<main>` in `frontend/src/app/layout.tsx`

- [ ] **Step 1: Extend `auth.service.ts` and `AuthProvider.tsx` with `RegisterOutcome`, `adminUsersApi`, and `pendingUsersCount`**

1. In `frontend/src/auth/services/auth.service.ts`:
   - Add `is_active?: boolean` and `approval_status?: ApprovalStatus` to `AuthUser`.
   - Update `authApi.register` so HTTP `202` returns `{ status: "pending", message: body.message }` without calling `setCsrfToken`, while HTTP `201` sets CSRF token and returns `{ status: "authenticated", user: data.user, csrf_token: data.csrf_token }`.
   - Export `adminUsersApi` calling `/api/admin/users`, `/api/admin/users/pending-count`, `/approve`, `/status`, and `DELETE /{id}` with `credentials: "include"` and `X-CSRF-Token` on mutations.
2. In `frontend/src/auth/context/AuthProvider.tsx`:
   - Update `register` to return `RegisterOutcome`; only call `setUser(outcome.user)` and `setModalOpen(false)` when `outcome.status === "authenticated"`.
   - Add `pendingUsersCount` state + `refreshPendingCount` callback (fetches `adminUsersApi.getPendingCount()` whenever `user?.role === "admin"`, resets to `0` otherwise).
3. Update `frontend/src/auth/components/AuthModal.tsx` so if `register` returns `{ status: "pending", message }`, it displays the confirmation state cleanly inside the modal as fallback.

- [ ] **Step 2: Create `PrivateAppGuard.tsx` and wire it in `frontend/src/app/layout.tsx`**

1. Create `frontend/src/auth/components/PrivateAppGuard.tsx`:
   - While `loading` is `true`: full-viewport (`min-h-screen bg-(--bg)`) centered loading indicator (`Verificando acceso…`).
   - When `!user`: full-viewport private access screen featuring WikiDev `Logo`, concise title (`Acceso privado a WikiDev`), segmented tabs (`Iniciar sesión` | `Solicitar acceso`), password requirements helper on request mode, inline error alert (`401` / `403` pending or disabled messages), and a dedicated confirmation state upon `{ status: "pending" }` showing the server message and a button `Volver a iniciar sesión`.
   - When `user` is present: renders `{children}`.
2. Modify `frontend/src/app/layout.tsx`: wrap `<SearchProvider>...</SearchProvider>` inside `<PrivateAppGuard>` (within `<AuthProvider>`) so neither `Navbar`, `SearchProvider` (`Ctrl+K`), `HistoryTracker`, nor any route renders when unauthenticated.

- [ ] **Step 3: Run frontend typecheck and lint**

Run: `Set-Location frontend; npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run lint }`
Expected: PASS (`0` errors, `0` warnings).

- [ ] **Step 4: Commit Task 3**

```powershell
git add frontend/src/auth/services/auth.service.ts frontend/src/auth/context/AuthProvider.tsx frontend/src/auth/components/AuthModal.tsx frontend/src/auth/components/PrivateAppGuard.tsx frontend/src/app/layout.tsx
git commit -m "feat(frontend): enforce global private access guard and pending request flow"
```

---

### Task 4: Frontend `/admin` User Management Workspace & Navbar Pending Badge

**Files:**
- Create: `frontend/src/auth/components/AdminUsersWorkspace.tsx`
- Create: `frontend/src/app/admin/page.tsx`
- Modify: `frontend/src/navigation/components/Navbar.tsx`

**Interfaces:**
- Consumes: `useAuth()` (`user`, `isAdmin`, `pendingUsersCount`, `refreshPendingCount`), `adminUsersApi`, `ModalShell`
- Produces: `/admin` route and `Admin` navigation item in `Navbar`

- [ ] **Step 1: Implement `AdminUsersWorkspace.tsx` and `frontend/src/app/admin/page.tsx`**

1. Create `frontend/src/auth/components/AdminUsersWorkspace.tsx`:
   - Non-admin guard (`!isAdmin`): centered `Acceso restringido` card explaining only the administrator can manage accounts, with a `Link` back to `/`.
   - Admin view (`max-w-5xl mx-auto px-6 py-9 sm:px-10 sm:py-12`):
     - Header: `Gestión de usuarios` + inline live summary (`X cuentas · Y pendientes · Z activas`) + `Actualizar` button.
     - Toolbar: search input (filters by `username` or `email`) + filter tabs (`Todos`, `Pendientes`, `Activos`, `Desactivados`) with `tabular-nums` counts; defaults to `Pendientes` automatically if `counts.pending > 0` on initial load, otherwise `Todos`.
     - User rows/list: displays username, email, role/status pill (`Propietario` in teal for `admin`, `Pendiente` in amber, `Activo` in emerald, `Desactivado` in muted slate), created date, notes count, and action buttons:
       - `pending` user: primary **Aprobar** button + **Rechazar** button (opens confirmation modal -> `adminUsersApi.remove`).
       - `approved` regular user: **Desactivar** / **Reactivar** button (`adminUsersApi.setStatus`) + **Eliminar** button (opens confirmation modal -> `adminUsersApi.remove`).
       - Calls `await refreshPendingCount()` after every mutation so the `Navbar` badge updates immediately.
2. Create `frontend/src/app/admin/page.tsx` exporting `metadata = { title: "Administración — WikiDev" }` and rendering `<AdminUsersWorkspace />`.

- [ ] **Step 2: Add `Admin` link with `pendingUsersCount` badge in `Navbar.tsx`**

Modify `frontend/src/navigation/components/Navbar.tsx`:
- When `isAdmin` is `true`, render a `Link` to `/admin` (`ShieldCheck` icon + `Admin` + numeric pill when `pendingUsersCount > 0`) in both desktop `<nav>` and mobile menu `#mobile-main-nav`.

- [ ] **Step 3: Run full-stack verification (`typecheck`, `lint`, `build`, `pytest`, `bandit`)**

Run:
- `Set-Location frontend; npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run lint }`
- `Set-Location frontend; npm run build`
- `npm run test:backend`
- `Set-Location backend; .\.venv\Scripts\python.exe -m bandit -r auth code_execution notes shared main.py -ll -q`
Expected: `0` TS/ESLint errors, all static routes (`/`, `/admin`, `/docs/...`, `/notes`) built cleanly, `15 passed` in `pytest`, `0` Bandit findings.

- [ ] **Step 4: Commit Task 4**

```powershell
git add frontend/src/auth/components/AdminUsersWorkspace.tsx frontend/src/app/admin/page.tsx frontend/src/navigation/components/Navbar.tsx
git commit -m "feat(admin): add /admin user management panel and pending requests badge"
```
