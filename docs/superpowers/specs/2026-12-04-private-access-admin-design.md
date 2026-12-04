# Diseño: Acceso Privado Global y Gestión de Cuentas por Admin (Entrega 1)

**Fecha:** 2026-12-04  
**Rama objetivo:** `feat/private-access-admin`  
**Alcance:** Entrega 1 de 2 (1. Acceso privado + control de usuarios; 2. Autoría MDX en la app + revisiones tipo Pull Request).

---

## 1. Intención y motivación

WikiDev se desplegará como una aplicación web privada cuyo acceso debe estar controlado exclusivamente por su propietario (`admin`). Ningún visitante anónimo debe poder navegar por la portada, la documentación (`/docs`), el cuaderno (`/notes`) ni el buscador (`Ctrl+K`), y ningún registro nuevo debe obtener acceso efectivo hasta que el administrador apruebe su solicitud.

Esta primera entrega establece el perímetro de acceso privado y el panel de administración de usuarios sobre la base de roles (`admin` / `user`) ya existente, dejando lista la plataforma para la segunda entrega (creación/edición colaborativa de áreas y artículos MDX con flujo de aprobación tipo *pull request*).

---

## 2. Objetivos, No-Objetivos y Anti-Objetivos

### Objetivos
1. **Cierre global de la interfaz para usuarios no autenticados:** mostrar únicamente una pantalla dedicada de acceso privado (*Iniciar sesión* / *Solicitar acceso*) mientras no exista sesión activa aprobada.
2. **Flujo de solicitud de acceso (`pending`):** cualquier nuevo registro que no coincida con `ADMIN_USERNAME` / `ADMIN_EMAIL` queda registrado con estado `pending` e `is_active = False`, sin emitir sesión ni cookies hasta su aprobación.
3. **Panel y API `/admin` exclusivos para el rol `admin`:** permitir listar cuentas, ver cuántas solicitudes están pendientes, aprobar solicitudes, desactivar/reactivar cuentas (revocando todas sus sesiones activas al instante) y eliminar usuarios limpiando sus recursos asociados.
4. **Compatibilidad de despliegue:** funcionar tanto en despliegues unificados como separando frontend y backend en dominios/servicios distintos.

### No-Objetivos (reservados para la Entrega 2 o futuras iteraciones)
- Creación/edición de áreas, capítulos y artículos MDX desde la interfaz y bandeja de *pull requests* internas (Entrega 2).
- Envío de correos electrónicos transaccionales (SMTP) al aprobar o rechazar una cuenta.
- Códigos de invitación de un solo uso (descartado a favor del flujo de solicitud + aprobación).

### Anti-Objetivos (fallos inaceptables aunque el código compile)
- Permitir que el `admin` pueda desactivarse o eliminarse a sí mismo por accidente quedando fuera del sistema.
- Permitir enumeración de usuarios/correos por terceros que no conozcan la contraseña de una cuenta.
- Acoplar el bloqueo de rutas a lectura SSR de cookies del backend en `middleware.ts`, lo que rompería despliegues cross-origin (p. ej. Vercel + Render/Railway).

---

## 3. Restricciones técnicas y de seguridad

- **Stack existente:** FastAPI + SQLAlchemy (SQLite en desarrollo, compatible con PostgreSQL en producción) y Next.js 16 (App Router) + React 19 + Tailwind CSS 4.
- **Migración sin pérdida de datos:** la base de datos SQLite existente (`backend/wikidev.db`) ya contiene la cuenta `admin` del propietario; añadir columnas a `users` debe realizarse de forma no destructiva en `init_db()` asignando `'approved'` por defecto a las cuentas ya existentes.
- **Defensa CSRF, Origin y Rate Limiting:** todas las mutaciones en `/api/admin/*` deben exigir `Depends(require_admin)` y `Depends(verify_csrf)`, además de limitación de tasa.
- **Limpieza física de archivos:** al eliminar un usuario desde `/api/admin/users/{id}`, deben borrarse del disco (`IMAGES_DIR`) todas las imágenes asociadas a sus notas antes/después de eliminar las filas en cascada, igual que hace `DELETE /api/notes/{id}`.

---

## 4. Enfoques considerados

### Enfoque 1 (Elegido): Guardia global en cliente (`PrivateAppGuard`) + Estado de aprobación en Backend + API `/api/admin/users`
- **Descripción:** un componente guardia envuelve el árbol principal del frontend (`RootLayout`) ocultando barra de navegación, buscador `Ctrl+K` y páginas mientras `user === null`, renderizando en su lugar una pantalla de acceso privado. El backend gestiona `approval_status` (`pending` | `approved`), impide crear sesiones para usuarios no aprobados y expone `/api/admin/users` bajo `require_admin`.
- **Ventajas:** funciona sin fricción aunque frontend y backend vivan en dominios distintos; revocar a un usuario invalida su sesión en servidor inmediatamente; experiencia clara para quien solicita acceso.
- **Cesiones:** los archivos `.mdx` estáticos compilados en el bundle de Next.js siguen existiendo en los chunks JS públicos (dichos archivos ya viven en el repositorio de GitHub, mientras que notas, usuarios y los futuros artículos en BD quedan 100 % protegidos en servidor tras sesión activa).

### Enfoque 2 (Descartado): Middleware SSR de Next.js + API `/api/admin/users`
- **Descripción:** añade validación de la cookie `wikidev_session` en un `middleware.ts` de Next.js antes de servir rutas.
- **Motivo de descarte:** exige que frontend y backend compartan exactamente el mismo dominio para que Next.js pueda leer la cookie `HttpOnly` emitida por FastAPI, bloqueando despliegues separados habituales.

---

## 5. Diseño detallado

### 5.1 Modelo de datos y migración (`backend/auth/models.py`, `backend/notes/database.py`)
- En `User` (`users`):
  - Añadir columna `approval_status = Column(String(20), default="approved", nullable=False, index=True)` con valores válidos `"pending"` | `"approved"`.
- En `notes/database.py`:
  - Añadir `_ensure_legacy_users_columns()` ejecutada dentro de `init_db()`: si `approval_status` no existe en `users`, ejecuta `ALTER TABLE users ADD COLUMN approval_status VARCHAR(20) NOT NULL DEFAULT 'approved'` y crea su índice. Así toda cuenta previa conserva acceso inmediato.
- En `auth/roles.py` (`sync_admin_role`):
  - Asegurar que la cuenta que coincide con `ADMIN_USERNAME` o `ADMIN_EMAIL` tenga además `approval_status = "approved"` e `is_active = True` al arrancar el servidor.

### 5.2 Registro e inicio de sesión (`backend/auth/router.py`, `backend/auth/schemas.py`)
- **`POST /api/auth/register`:**
  - Si el nuevo usuario coincide con `is_configured_admin(username, email)`:
    - Se crea con `role = "admin"`, `approval_status = "approved"`, `is_active = True`.
    - Inicia sesión directamente y devuelve `201 Created` con `AuthResponse` (`status = "authenticated"`, `user`, `csrf_token`) + cookies `HttpOnly`, igual que hoy.
  - Si es un usuario común (`role = "user"`):
    - Se crea con `role = "user"`, `approval_status = "pending"`, `is_active = False`.
    - **No** crea fila en `user_sessions` ni establece cookies.
    - Devuelve `202 Accepted` con `{ "status": "pending", "message": "Solicitud enviada. El administrador debe aprobar tu cuenta antes de poder entrar." }`.
- **`POST /api/auth/login`:**
  - Si el usuario no existe, está temporalmente bloqueado (`locked_until > now`) o la contraseña **no** coincide: mantiene exactamente el comportamiento anti-enumeración actual (`401 Credenciales inválidas`, con `verify_dummy_password` e incremento de `failed_login_attempts`).
  - Solo cuando la contraseña **es válida** (quien intenta entrar ya conoce la credencial real de esa cuenta):
    - Si `user.approval_status == "pending"`: registra evento `login_blocked_pending` y responde `403` con `"Tu solicitud de acceso sigue pendiente de aprobación por el administrador."`.
    - Si `not user.is_active`: registra evento `login_blocked_inactive` y responde `403` con `"Tu cuenta está desactivada. Contacta con el administrador."`.
    - En caso contrario (`approval_status == "approved"` y `is_active == True`): crea sesión y cookies normalmente (`200 OK`).
- **`get_current_session` (`backend/auth/dependencies.py`):**
  - Añade verificación `session.user.approval_status == "approved"` junto a `session.user.is_active` para que ninguna sesión sea válida si la cuenta no está aprobada y activa.

### 5.3 API de administración de usuarios (`backend/auth/admin_router.py`, montado en `/api/admin`)
Todos los endpoints exigen `Depends(require_admin)`. Las operaciones `POST` y `DELETE` exigen además `Depends(verify_csrf)` y `Depends(notes_write_limiter)` (lecturas con `Depends(notes_read_limiter)`).

- **`GET /api/admin/users`** -> `AdminUsersListResponse`:
  - `counts`: `{ total: int, pending: int, active: int, disabled: int }`
  - `users`: lista de `AdminUserOut` (`id`, `username`, `email`, `role`, `is_active`, `approval_status`, `created_at`, `notes_count`) ordenada con pendientes primero (`approval_status == "pending"`), luego por `created_at DESC`.
- **`GET /api/admin/users/pending-count`** -> `{ pending: int }`:
  - Endpoint ligero para mostrar el contador de solicitudes pendientes en la barra superior del `admin`.
- **`POST /api/admin/users/{user_id}/approve`** -> `AdminUserOut`:
  - Marca `approval_status = "approved"`, `is_active = True`, limpia `failed_login_attempts = 0` y `locked_until = None`.
  - Registra `log_security_event("admin_user_approved", admin_id=..., target_user_id=...)`.
- **`POST /api/admin/users/{user_id}/status`** (body `{ "is_active": bool }`) -> `AdminUserOut`:
  - Si `target.id == current_admin.id` o `target.role == "admin"`, rechaza con `400 No puedes desactivar la cuenta administradora`.
  - Si el usuario estaba `pending` y se activa (`is_active = True`), también pasa `approval_status = "approved"`.
  - Si `is_active` pasa a `False`, revoca en el acto todas sus sesiones activas (`UserSession.revoked = True`).
  - Registra `log_security_event("admin_user_status_changed", ...)`.
- **`DELETE /api/admin/users/{user_id}`** -> `{ "ok": True }`:
  - Si `target.id == current_admin.id` o `target.role == "admin"`, rechaza con `400 No puedes eliminar la cuenta administradora`.
  - Recopila todos los `NoteImage.filename` pertenecientes a las notas de `target.id`, elimina el usuario en BD (cascada sobre sesiones, notas y `note_images`) y borra los archivos físicos del disco de forma segura.
  - Registra `log_security_event("admin_user_deleted", ...)`.

### 5.4 Interfaz Frontend

*(Decisiones de implementación asumidas por el constructor para mantener coherencia con el sistema de diseño actual de WikiDev: paleta maritime slate + coastal teal, tipografía Bricolage Grotesque + Source Sans 3, sin modales innecesarios).*

1. **`PrivateAppGuard` (`frontend/src/auth/components/PrivateAppGuard.tsx`):**
   - Envuelve el contenido dentro de `AuthProvider` en `frontend/src/app/layout.tsx` (por encima de `SearchProvider`, `ConditionalNavbar` y `HistoryTracker`, de modo que sin sesión ni siquiera se montan los atajos `Ctrl+K` ni la barra de navegación).
   - **Estado `loading`:** pantalla limpia a altura completa con indicador sutil de verificación de sesión.
   - **Estado `!user`:** pantalla dedicada `PrivateAccessScreen` centrada con la identidad de WikiDev, conmutador claro entre **Iniciar sesión** y **Solicitar acceso**:
     - Al enviar *Solicitar acceso* y recibir estado `pending`, muestra una confirmación clara en pantalla (*«Solicitud registrada para `<usuario>`. Cuando el administrador la apruebe podrás iniciar sesión con tu contraseña.»*) con botón para volver a *Iniciar sesión*.
2. **Navegación para `admin` (`frontend/src/navigation/components/Navbar.tsx`):**
   - Si `isAdmin` es `true`, añade un enlace `Admin` (`/admin`) en la navegación principal (escritorio y menú móvil) con un badge numérico en vivo cuando `pendingCount > 0`. Se expone una función `refreshPendingCount` o evento ligero al aprobar/eliminar desde `/admin` para actualizar el badge al instante.
3. **Panel `/admin` (`frontend/src/app/admin/page.tsx` + `frontend/src/auth/components/AdminUsersWorkspace.tsx`):**
   - Si un usuario autenticado con rol `user` navega manualmente a `/admin`, ve un aviso limpio de *Acceso restringido al administrador* con enlace de vuelta a `/`.
   - Para `admin`:
     - Cabecera con resumen en línea (`X usuarios · Y pendientes · Z activos`).
     - Pestañas de filtro (`Todos`, `Pendientes`, `Activos`, `Desactivados`) + buscador rápido por usuario o correo.
     - Tabla/lista escaneable con estado claro (`Pendiente` en ámbar, `Activo` en verde, `Desactivado` en gris, `Admin` en cian) y acciones directas:
       - Si es `pending`: botones **Aprobar** y **Rechazar** (elimina la solicitud con confirmación).
       - Si es `user` aprobado: botones **Desactivar** / **Reactivar** y **Eliminar** (con confirmación modal).
       - En la fila del propio `admin`: etiqueta `Propietario` sin botones destructivos.

### 5.5 Estrategia de pruebas (`backend/tests/test_security.py`)
- Adaptar `_register_user` en los tests existentes para que apruebe e inicie sesión cuando corresponda (o añadir helper explícito) sin desactivar la regla real de negocio, manteniendo las 13 pruebas de seguridad existentes en verde.
- Añadir pruebas específicas para:
  1. Registro común devuelve `202` sin cookie de sesión y bloquea login con `403` mientras sigue `pending`.
  2. Contraseña errónea sobre cuenta `pending` sigue devolviendo `401` genérico (sin filtrar estado a quien no conoce la contraseña).
  3. Un usuario `user` recibe `403` en todos los endpoints `/api/admin/users*`.
  4. `admin` aprueba cuenta `pending` -> el usuario ya puede hacer login (`200`), luego `admin` lo desactiva -> su sesión activa queda invalidada (`401` inmediato en `/api/auth/me`), y el `admin` no puede desactivarse ni borrarse a sí mismo (`400`).
  5. Eliminar un usuario desde `/api/admin/users/{id}` borra también de disco las imágenes de sus notas.
