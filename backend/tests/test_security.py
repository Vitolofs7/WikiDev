from io import BytesIO
import os
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

# Configura entorno de pruebas aislado antes de importar módulos de la app
os.environ.setdefault("ENVIRONMENT", "test")
os.environ.setdefault("CODE_EXECUTION_MODE", "local_unsafe")

from auth.models import User  # noqa: E402
from main import app  # noqa: E402
from notes.database import get_db  # noqa: E402
from shared import config  # noqa: E402
from shared.db_base import Base  # noqa: E402
from shared.rate_limit import reset_all_rate_limiters  # noqa: E402


def _make_png_bytes(width: int = 16, height: int = 16) -> bytes:
    buf = BytesIO()
    img = Image.new("RGB", (width, height), color=(124, 109, 250))
    img.save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture()
def test_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "test_wikidev.db"
    images_dir = tmp_path / "note_images"
    images_dir.mkdir(parents=True, exist_ok=True)

    engine = create_engine(
        f"sqlite:///{db_file.as_posix()}",
        connect_args={"check_same_thread": False},
    )

    @event.listens_for(engine, "connect")
    def _fk_on(dbapi_conn, _rec):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)

    def _override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    monkeypatch.setattr(config, "IMAGES_DIR", images_dir)
    monkeypatch.setattr(config, "CODE_EXECUTION_MODE", "local_unsafe")
    app.dependency_overrides[get_db] = _override_get_db
    reset_all_rate_limiters()

    yield {
        "session_factory": TestingSessionLocal,
        "images_dir": images_dir,
    }

    app.dependency_overrides.clear()
    reset_all_rate_limiters()
    engine.dispose()


def _new_client() -> TestClient:
    return TestClient(app, base_url="http://localhost")


def _register_user(
    client: TestClient,
    username: str,
    email: str,
    password: str = "StrongPass!2026",
):
    res = client.post(
        "/api/auth/register",
        json={"username": username, "email": email, "password": password},
    )
    assert res.status_code in (201, 202), res.text
    if res.status_code == 201:
        return res.json()

    db_gen = app.dependency_overrides[get_db]()
    db = next(db_gen)
    try:
        user = db.query(User).filter(User.username == username).first()
        assert user is not None
        user.approval_status = "approved"
        user.is_active = True
        db.commit()
    finally:
        db_gen.close()

    login_res = client.post(
        "/api/auth/login",
        json={"identifier": username, "password": password},
    )
    assert login_res.status_code == 200, login_res.text
    return login_res.json()


# ---------------------------------------------------------------------------
# 1. Control de acceso y autenticación (SEC-002)
# ---------------------------------------------------------------------------


def test_unauthenticated_requests_are_rejected(test_env):
    client = _new_client()
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/notes/").status_code == 401
    assert client.post("/api/notes/", json={"title": "x", "content": ""}).status_code == 401
    assert client.put("/api/notes/1", json={"title": "x"}).status_code == 401
    assert client.delete("/api/notes/1").status_code == 401
    assert (
        client.get("/api/notes/images/00000000-0000-0000-0000-000000000000.png").status_code
        == 401
    )
    assert (
        client.post("/api/execute", json={"language": "python", "code": "print(1)"}).status_code
        == 401
    )


def test_password_policy_argon2id_and_cookie_flags(test_env):
    client = _new_client()
    weak = client.post(
        "/api/auth/register",
        json={"username": "weakuser", "email": "weak@example.com", "password": "password"},
    )
    assert weak.status_code == 422

    res = client.post(
        "/api/auth/register",
        json={
            "username": "alice",
            "email": "alice@example.com",
            "password": "StrongPass!2026",
        },
    )
    assert res.status_code == 202
    assert client.cookies.get("wikidev_session") is None
    assert res.headers.get("cache-control") == "no-store"

    # Verifica almacenamiento con Argon2id (nunca texto plano) y aprueba la cuenta
    db = test_env["session_factory"]()
    try:
        user = db.query(User).filter(User.username == "alice").first()
        assert user is not None
        assert user.password_hash.startswith("$argon2id$")
        assert "StrongPass!2026" not in user.password_hash
        user.approval_status = "approved"
        user.is_active = True
        db.commit()
    finally:
        db.close()

    login_res = client.post(
        "/api/auth/login",
        json={"identifier": "alice", "password": "StrongPass!2026"},
    )
    assert login_res.status_code == 200

    # Verifica atributo HttpOnly en la cookie de sesión y Cache-Control: no-store
    set_cookies = login_res.headers.get_list("set-cookie")
    session_cookie_header = next(c for c in set_cookies if c.startswith("wikidev_session="))
    assert "httponly" in session_cookie_header.lower()
    assert "samesite=lax" in session_cookie_header.lower()
    assert login_res.headers.get("cache-control") == "no-store"


def test_anti_enumeration_lockout_and_session_revocation(test_env):
    client = _new_client()
    auth = _register_user(client, "bob", "bob@example.com")
    csrf = auth["csrf_token"]
    old_session = client.cookies.get("wikidev_session")

    # Logout revoca sesión en servidor
    logout_res = client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf})
    assert logout_res.status_code == 200

    # Reutilizar la cookie revocada falla con 401
    client.cookies.set("wikidev_session", old_session)
    assert client.get("/api/auth/me").status_code == 401
    client.cookies.clear()

    # Mensajes genéricos idénticos ante usuario inexistente vs contraseña incorrecta
    r_unknown = client.post(
        "/api/auth/login",
        json={"identifier": "nobody@example.com", "password": "WrongPassword!1"},
    )
    r_wrong = client.post(
        "/api/auth/login",
        json={"identifier": "bob@example.com", "password": "WrongPassword!1"},
    )
    assert r_unknown.status_code == 401
    assert r_wrong.status_code == 401
    assert r_unknown.json()["detail"] == r_wrong.json()["detail"]

    # Agota los 5 intentos fallidos para activar bloqueo de cuenta
    for _ in range(4):
        res = client.post(
            "/api/auth/login",
            json={"identifier": "bob@example.com", "password": "WrongPassword!1"},
        )
        assert res.status_code == 401

    # Incluso con la contraseña correcta la cuenta bloqueada responde 401
    locked = client.post(
        "/api/auth/login",
        json={"identifier": "bob@example.com", "password": "StrongPass!2026"},
    )
    assert locked.status_code == 401


def test_session_rotation_on_login_and_inactive_user_blocked(test_env):
    client = _new_client()
    _register_user(client, "carol", "carol@example.com")
    first_cookie = client.cookies.get("wikidev_session")

    login_res = client.post(
        "/api/auth/login",
        json={"identifier": "carol", "password": "StrongPass!2026"},
    )
    assert login_res.status_code == 200
    second_cookie = client.cookies.get("wikidev_session")
    assert second_cookie != first_cookie

    # Desactivar la cuenta invalida inmediatamente su sesión
    db = test_env["session_factory"]()
    try:
        user = db.query(User).filter(User.username == "carol").first()
        user.is_active = False
        db.commit()
    finally:
        db.close()

    assert client.get("/api/auth/me").status_code == 401

    # Contraseña incorrecta en cuenta inactiva responde 401; contraseña correcta responde 403
    bad_inactive = client.post(
        "/api/auth/login",
        json={"identifier": "carol", "password": "WrongPassword!1"},
    )
    assert bad_inactive.status_code == 401
    assert bad_inactive.json()["detail"] == "Credenciales inválidas"

    inactive_login = client.post(
        "/api/auth/login",
        json={"identifier": "carol", "password": "StrongPass!2026"},
    )
    assert inactive_login.status_code == 403
    assert "desactivada" in inactive_login.json()["detail"].lower()


# ---------------------------------------------------------------------------
# 2. Aislamiento multiusuario y prevención IDOR/BOLA (SEC-002)
# ---------------------------------------------------------------------------


def test_idor_isolation_between_users_for_notes_and_images(test_env):
    client_a = _new_client()
    auth_a = _register_user(client_a, "user_a", "a@example.com")
    csrf_a = auth_a["csrf_token"]

    note_res = client_a.post(
        "/api/notes/",
        json={"title": "Secreto de A", "content": "Contenido privado"},
        headers={"X-CSRF-Token": csrf_a},
    )
    assert note_res.status_code == 200
    note_id = note_res.json()["id"]

    img_res = client_a.post(
        f"/api/notes/{note_id}/images",
        files={"file": ("foto.png", _make_png_bytes(), "image/png")},
        headers={"X-CSRF-Token": csrf_a},
    )
    assert img_res.status_code == 200
    img = img_res.json()["images"][0]

    # Usuario B no puede leer, editar, borrar ni descargar recursos de A
    client_b = _new_client()
    auth_b = _register_user(client_b, "user_b", "b@example.com")
    csrf_b = auth_b["csrf_token"]

    assert client_b.get("/api/notes/").json() == []
    assert (
        client_b.put(
            f"/api/notes/{note_id}",
            json={"title": "Hackeada"},
            headers={"X-CSRF-Token": csrf_b},
        ).status_code
        == 404
    )
    assert (
        client_b.delete(
            f"/api/notes/{note_id}",
            headers={"X-CSRF-Token": csrf_b},
        ).status_code
        == 404
    )
    assert (
        client_b.post(
            f"/api/notes/{note_id}/images",
            files={"file": ("otra.png", _make_png_bytes(), "image/png")},
            headers={"X-CSRF-Token": csrf_b},
        ).status_code
        == 404
    )
    assert (
        client_b.delete(
            f"/api/notes/{note_id}/images/{img['id']}",
            headers={"X-CSRF-Token": csrf_b},
        ).status_code
        == 404
    )
    assert client_b.get(f"/api/notes/images/{img['filename']}").status_code == 404

    # Usuario A sí puede descargar su propia imagen con cabeceras seguras
    dl = client_a.get(f"/api/notes/images/{img['filename']}")
    assert dl.status_code == 200
    assert dl.headers["content-type"] == "image/png"
    assert dl.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in dl.headers["content-security-policy"]


# ---------------------------------------------------------------------------
# 3. Protección CSRF y Origin (SEC-007)
# ---------------------------------------------------------------------------


def test_csrf_and_origin_protection(test_env):
    client = _new_client()
    auth = _register_user(client, "csrfuser", "csrf@example.com")
    csrf = auth["csrf_token"]

    # Sin token CSRF
    assert client.post("/api/notes/", json={"title": "t", "content": ""}).status_code == 403
    # Token CSRF incorrecto
    assert (
        client.post(
            "/api/notes/",
            json={"title": "t", "content": ""},
            headers={"X-CSRF-Token": "invalid-token"},
        ).status_code
        == 403
    )
    # Origin no autorizado
    assert (
        client.post(
            "/api/notes/",
            json={"title": "t", "content": ""},
            headers={"X-CSRF-Token": csrf, "Origin": "https://attacker.example"},
        ).status_code
        == 403
    )
    # Ejecución de código sin CSRF
    assert (
        client.post(
            "/api/execute",
            json={"language": "python", "code": "print(1)"},
        ).status_code
        == 403
    )


# ---------------------------------------------------------------------------
# 4. Archivos: validación real, límites y borrado físico (SEC-005)
# ---------------------------------------------------------------------------


def test_file_upload_validation_and_disk_cleanup(test_env):
    client = _new_client()
    auth = _register_user(client, "uploader", "up@example.com")
    csrf = auth["csrf_token"]

    note = client.post(
        "/api/notes/",
        json={"title": "Con imagen", "content": ""},
        headers={"X-CSRF-Token": csrf},
    ).json()
    note_id = note["id"]

    # Contenido HTML disfrazado con extensión .png -> rechazado (400)
    fake_png = client.post(
        f"/api/notes/{note_id}/images",
        files={"file": ("evil.png", b"<script>alert(1)</script>", "image/png")},
        headers={"X-CSRF-Token": csrf},
    )
    assert fake_png.status_code == 400

    # Extensión peligrosa -> rechazada (400)
    bad_ext = client.post(
        f"/api/notes/{note_id}/images",
        files={"file": ("evil.svg", b"<svg></svg>", "image/svg+xml")},
        headers={"X-CSRF-Token": csrf},
    )
    assert bad_ext.status_code == 400

    # Tamaño superior a 5 MB -> rechazado (413)
    oversized = client.post(
        f"/api/notes/{note_id}/images",
        files={"file": ("big.png", b"\x89PNG" + b"A" * (5 * 1024 * 1024 + 10), "image/png")},
        headers={"X-CSRF-Token": csrf},
    )
    assert oversized.status_code == 413

    # Path traversal en descarga -> rechazado (400)
    traversal = client.get("/api/notes/images/..%2Fmain.py")
    assert traversal.status_code in (400, 404)

    # Subida válida y limpieza física al borrar la nota
    ok_upload = client.post(
        f"/api/notes/{note_id}/images",
        files={"file": ("valid.png", _make_png_bytes(), "image/png")},
        headers={"X-CSRF-Token": csrf},
    )
    assert ok_upload.status_code == 200
    saved_filename = ok_upload.json()["images"][0]["filename"]
    saved_path = test_env["images_dir"] / saved_filename
    assert saved_path.is_file()

    del_note = client.delete(f"/api/notes/{note_id}", headers={"X-CSRF-Token": csrf})
    assert del_note.status_code == 200
    assert not saved_path.exists()


# ---------------------------------------------------------------------------
# 5. Ejecución de código: aislamiento de env, modo disabled y límites (SEC-001)
# ---------------------------------------------------------------------------


def test_code_execution_env_scrubbing_limits_and_disabled_mode(
    test_env, monkeypatch: pytest.MonkeyPatch
):
    client = _new_client()
    auth = _register_user(client, "coder", "coder@example.com")
    csrf = auth["csrf_token"]

    # Establece un secreto simulado en el entorno del proceso backend
    monkeypatch.setenv("WIKIDEV_SECRET_TEST", "super-secret-value")

    # Ejecución Python legítima + comprobación de que el secreto NO se hereda
    py_res = client.post(
        "/api/execute",
        json={
            "language": "python",
            "code": "import os\nprint('OK', os.environ.get('WIKIDEV_SECRET_TEST'))",
        },
        headers={"X-CSRF-Token": csrf},
    )
    assert py_res.status_code == 200
    assert py_res.json()["stdout"].strip() == "OK None"
    assert py_res.json()["exit_code"] == 0

    # Ejecución JavaScript legítima
    js_res = client.post(
        "/api/execute",
        json={"language": "javascript", "code": "console.log(2 + 2)"},
        headers={"X-CSRF-Token": csrf},
    )
    assert js_res.status_code == 200
    assert js_res.json()["stdout"].strip() == "4"

    # Límites de tamaño de code y stdin
    assert (
        client.post(
            "/api/execute",
            json={"language": "python", "code": "x" * 10_001},
            headers={"X-CSRF-Token": csrf},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/execute",
            json={"language": "python", "code": "print(1)", "stdin": "s" * 10_001},
            headers={"X-CSRF-Token": csrf},
        ).status_code
        == 422
    )

    # Modo disabled (por defecto en producción) bloquea con 503
    monkeypatch.setattr(config, "CODE_EXECUTION_MODE", "disabled")
    disabled_res = client.post(
        "/api/execute",
        json={"language": "python", "code": "print(1)"},
        headers={"X-CSRF-Token": csrf},
    )
    assert disabled_res.status_code == 503


# ---------------------------------------------------------------------------
# 6. Validación, escape LIKE, Rate Limit, Cabeceras y Host (SEC-004/006/008/010)
# ---------------------------------------------------------------------------


def test_validation_like_escape_headers_host_and_rate_limit(test_env):
    client = _new_client()
    auth = _register_user(client, "searcher", "s@example.com")
    csrf = auth["csrf_token"]

    # Cabeceras HTTP de seguridad
    health = client.get("/health")
    assert health.status_code == 200
    assert health.headers["x-content-type-options"] == "nosniff"
    assert health.headers["x-frame-options"] == "DENY"
    assert health.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert "permissions-policy" in health.headers

    # Host header malicioso bloqueado por TrustedHostMiddleware
    bad_host = client.get("/health", headers={"Host": "evil.example/bypass"})
    assert bad_host.status_code == 400

    # Límites de longitud en notas
    assert (
        client.post(
            "/api/notes/",
            json={"title": "A" * 201, "content": ""},
            headers={"X-CSRF-Token": csrf},
        ).status_code
        == 422
    )

    # Escape de comodines LIKE ('%' no debe devolver notas que no contienen '%')
    client.post(
        "/api/notes/",
        json={"title": "Nota normal", "content": "Sin simbolos"},
        headers={"X-CSRF-Token": csrf},
    )
    client.post(
        "/api/notes/",
        json={"title": "Descuento 50%", "content": "Con porcentaje"},
        headers={"X-CSRF-Token": csrf},
    )
    res_pct = client.get("/api/notes/?search=%25")
    assert res_pct.status_code == 200
    titles = [n["title"] for n in res_pct.json()]
    assert titles == ["Descuento 50%"]

    # Rate limit en /api/execute (límite 20/minuto -> la 21 devuelve 429)
    for _ in range(20):
        r = client.post(
            "/api/execute",
            json={"language": "python", "code": "print(1)"},
            headers={"X-CSRF-Token": csrf},
        )
        assert r.status_code == 200
    blocked = client.post(
        "/api/execute",
        json={"language": "python", "code": "print(1)"},
        headers={"X-CSRF-Token": csrf},
    )
    assert blocked.status_code == 429
    assert "retry-after" in blocked.headers


def test_change_password_and_logout_all_revoke_sessions(test_env):
    client_1 = _new_client()
    auth_1 = _register_user(client_1, "multi", "multi@example.com")
    csrf_1 = auth_1["csrf_token"]

    # Segunda sesión simultánea del mismo usuario
    client_2 = _new_client()
    login_2 = client_2.post(
        "/api/auth/login",
        json={"identifier": "multi", "password": "StrongPass!2026"},
    )
    assert login_2.status_code == 200

    # Cambiar contraseña con contraseña actual incorrecta falla (401)
    bad_pw = client_1.post(
        "/api/auth/change-password",
        json={
            "current_password": "WrongPassword!1",
            "new_password": "NewStrongPass!2027",
        },
        headers={"X-CSRF-Token": csrf_1},
    )
    assert bad_pw.status_code == 401

    # Cambiar contraseña rota sesión actual y revoca client_2
    ok_pw = client_1.post(
        "/api/auth/change-password",
        json={
            "current_password": "StrongPass!2026",
            "new_password": "NewStrongPass!2027",
        },
        headers={"X-CSRF-Token": csrf_1},
    )
    assert ok_pw.status_code == 200
    new_csrf_1 = ok_pw.json()["csrf_token"]
    assert client_1.get("/api/auth/me").status_code == 200
    assert client_2.get("/api/auth/me").status_code == 401

    # Nueva sesión con la contraseña actualizada + logout-all revoca todas
    client_3 = _new_client()
    assert (
        client_3.post(
            "/api/auth/login",
            json={"identifier": "multi", "password": "NewStrongPass!2027"},
        ).status_code
        == 200
    )
    assert (
        client_1.post(
            "/api/auth/logout-all",
            headers={"X-CSRF-Token": new_csrf_1},
        ).status_code
        == 200
    )
    assert client_1.get("/api/auth/me").status_code == 401
    assert client_3.get("/api/auth/me").status_code == 401


def test_contextual_notes_doc_slug_filtering_validation_and_isolation(test_env):
    slug = "python/funciones-basicas/que-es-una-funcion"
    client_a = _new_client()
    auth_a = _register_user(client_a, "ctx_alice", "ctx_alice@example.com")
    csrf_a = auth_a["csrf_token"]

    client_b = _new_client()
    auth_b = _register_user(client_b, "ctx_bob", "ctx_bob@example.com")
    csrf_b = auth_b["csrf_token"]

    # Slugs inválidos (path traversal, esquemas peligrosos, XSS) son rechazados con 422
    for bad_slug in ("../etc/passwd", "javascript:alert(1)", "python/<script>", "/leading/slash"):
        bad = client_a.post(
            "/api/notes/",
            headers={"X-CSRF-Token": csrf_a},
            json={"title": "Mala", "content": "", "doc_slug": bad_slug},
        )
        assert bad.status_code == 422, f"Esperado 422 para {bad_slug}"

    # Alice crea una nota vinculada a la lección y otra general
    n_linked = client_a.post(
        "/api/notes/",
        headers={"X-CSRF-Token": csrf_a},
        json={"title": "Apunte de función", "content": "def f(): pass", "doc_slug": slug},
    )
    assert n_linked.status_code == 200
    assert n_linked.json()["doc_slug"] == slug

    n_general = client_a.post(
        "/api/notes/",
        headers={"X-CSRF-Token": csrf_a},
        json={"title": "Nota general", "content": "Sin lección"},
    )
    assert n_general.status_code == 200
    assert n_general.json()["doc_slug"] is None

    # Bob crea una nota en el mismo doc_slug (debe mantenerse aislada)
    n_bob = client_b.post(
        "/api/notes/",
        headers={"X-CSRF-Token": csrf_b},
        json={"title": "Nota de Bob", "content": "Privada", "doc_slug": slug},
    )
    assert n_bob.status_code == 200

    # Filtrar por doc_slug devuelve solo la nota de esa lección del usuario autenticado
    filtered_a = client_a.get("/api/notes/", params={"doc_slug": slug})
    assert filtered_a.status_code == 200
    data_a = filtered_a.json()
    assert len(data_a) == 1
    assert data_a[0]["title"] == "Apunte de función"

    # Desvincular doc_slug mediante PUT con null
    unlinked = client_a.put(
        f"/api/notes/{n_linked.json()['id']}",
        headers={"X-CSRF-Token": csrf_a},
        json={"doc_slug": None},
    )
    assert unlinked.status_code == 200
    assert unlinked.json()["doc_slug"] is None
    assert client_a.get("/api/notes/", params={"doc_slug": slug}).json() == []


def test_note_pinning_ordering_and_isolation(test_env):
    client = _new_client()
    auth = _register_user(client, "pinner", "pinner@example.com")
    csrf = auth["csrf_token"]

    n1 = client.post(
        "/api/notes/",
        headers={"X-CSRF-Token": csrf},
        json={"title": "Primera", "content": "A"},
    ).json()
    n2 = client.post(
        "/api/notes/",
        headers={"X-CSRF-Token": csrf},
        json={"title": "Segunda", "content": "B"},
    ).json()

    assert n1["is_pinned"] is False
    assert n2["is_pinned"] is False

    # Fijar la primera nota la coloca por delante de la segunda
    pinned = client.put(
        f"/api/notes/{n1['id']}",
        headers={"X-CSRF-Token": csrf},
        json={"is_pinned": True},
    )
    assert pinned.status_code == 200
    assert pinned.json()["is_pinned"] is True

    ordered = client.get("/api/notes/").json()
    assert ordered[0]["id"] == n1["id"]
    assert ordered[1]["id"] == n2["id"]


def test_user_roles_admin_assignment_sync_and_access_control(
    test_env, monkeypatch: pytest.MonkeyPatch
):
    from fastapi import HTTPException
    from starlette.requests import Request
    from auth.dependencies import require_admin
    from auth.roles import UserRole, sync_admin_role

    monkeypatch.setattr(config, "ADMIN_USERNAME", "owner")
    monkeypatch.setattr(config, "ADMIN_EMAIL", "")

    # Un usuario común siempre recibe rol "user", incluso si intenta inyectar role="admin"
    client_user = _new_client()
    res_user = client_user.post(
        "/api/auth/register",
        json={
            "username": "regular_dev",
            "email": "regular@example.com",
            "password": "StrongPass!2026",
            "role": "admin",
        },
    )
    assert res_user.status_code == 202
    assert res_user.json()["status"] == "pending"

    # La cuenta configurada en ADMIN_USERNAME recibe automáticamente rol "admin"
    client_admin = _new_client()
    res_admin = _register_user(client_admin, "owner", "owner@example.com")
    assert res_admin["user"]["role"] == UserRole.ADMIN.value

    # sync_admin_role degrada cualquier otro admin no autorizado y mantiene solo al configurado
    db = test_env["session_factory"]()
    try:
        regular = db.query(User).filter(User.username == "regular_dev").first()
        owner = db.query(User).filter(User.username == "owner").first()
        assert regular.role == UserRole.USER.value
        regular.role = UserRole.ADMIN.value
        owner.role = UserRole.USER.value
        db.commit()

        sync_admin_role(db)
        db.refresh(regular)
        db.refresh(owner)

        assert owner.role == UserRole.ADMIN.value
        assert regular.role == UserRole.USER.value

        # La dependencia require_admin acepta al admin y rechaza con 403 al usuario común
        dummy_request = Request(
            {"type": "http", "method": "GET", "path": "/api/admin/test", "headers": []}
        )
        assert require_admin(request=dummy_request, current_user=owner).id == owner.id

        with pytest.raises(HTTPException) as exc_info:
            require_admin(request=dummy_request, current_user=regular)
        assert exc_info.value.status_code == 403
    finally:
        db.close()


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

    # 2. Duplicate registration against pending account (exact + case-variant) -> 409
    dup = client.post(
        "/api/auth/register",
        json={
            "username": "guest1",
            "email": "other@example.com",
            "password": "StrongPass!2026",
        },
    )
    assert dup.status_code == 409

    dup_case_guest = client.post(
        "/api/auth/register",
        json={
            "username": "Guest1",
            "email": "other2@example.com",
            "password": "StrongPass!2026",
        },
    )
    assert dup_case_guest.status_code == 409

    # 3. Wrong password on pending account -> generic 401 (no state leak)
    bad_pw = client.post(
        "/api/auth/login",
        json={"identifier": "guest1", "password": "WrongPassword!1"},
    )
    assert bad_pw.status_code == 401
    assert bad_pw.json()["detail"] == "Credenciales inválidas"

    # 4. Correct password on pending account (including case-variant username) -> 403 pending message
    pending_login = client.post(
        "/api/auth/login",
        json={"identifier": "GUEST1", "password": "StrongPass!2026"},
    )
    assert pending_login.status_code == 403
    assert "pendiente" in pending_login.json()["detail"].lower()

    # 5. Configured admin registers -> 201 immediate session + approved;
    #    case-variant username ("Boss") and unused secondary admin identifier both return 409
    reset_all_rate_limiters()
    monkeypatch.setattr(config, "ADMIN_EMAIL", "boss-alt@example.com")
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

    dup_case_boss = _new_client().post(
        "/api/auth/register",
        json={
            "username": "Boss",
            "email": "attacker@evil.com",
            "password": "StrongPass!2026",
        },
    )
    assert dup_case_boss.status_code == 409

    dup_second_admin = _new_client().post(
        "/api/auth/register",
        json={
            "username": "intruder",
            "email": "boss-alt@example.com",
            "password": "StrongPass!2026",
        },
    )
    assert dup_second_admin.status_code == 409

    # 6. sync_admin_role promotes a pending account if configured as admin
    monkeypatch.setattr(config, "ADMIN_USERNAME", "guest1")
    monkeypatch.setattr(config, "ADMIN_EMAIL", "")
    db = test_env["session_factory"]()
    try:
        sync_admin_role(db)
        promoted = db.query(User).filter(User.username == "guest1").first()
        assert promoted.role == UserRole.ADMIN.value
        assert promoted.approval_status == ApprovalStatus.APPROVED.value
        assert promoted.is_active is True

        # 7. Active session whose user is no longer approved is rejected with 401
        boss_user = db.query(User).filter(User.username == "boss").first()
        boss_user.approval_status = ApprovalStatus.PENDING.value
        boss_user.is_active = True
        db.commit()
    finally:
        db.close()

    assert admin_client.get("/api/auth/me").status_code == 401


def test_legacy_users_sqlite_migration(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    from sqlalchemy import inspect, text
    import notes.database as notes_db

    legacy_db_file = tmp_path / "legacy_wikidev.db"
    legacy_engine = create_engine(
        f"sqlite:///{legacy_db_file.as_posix()}",
        connect_args={"check_same_thread": False},
    )
    try:
        with legacy_engine.begin() as conn:
            conn.execute(
                text(
                    """
                    CREATE TABLE users (
                        id INTEGER PRIMARY KEY,
                        username VARCHAR(50) NOT NULL UNIQUE,
                        email VARCHAR(255) NOT NULL UNIQUE,
                        password_hash VARCHAR(255) NOT NULL,
                        role VARCHAR(20) NOT NULL DEFAULT 'user',
                        is_active BOOLEAN NOT NULL DEFAULT 1,
                        failed_login_attempts INTEGER NOT NULL DEFAULT 0,
                        locked_until DATETIME
                    )
                    """
                )
            )
            conn.execute(
                text(
                    """
                    INSERT INTO users (username, email, password_hash, role, is_active, failed_login_attempts)
                    VALUES ('legacy_user', 'legacy@example.com', '$argon2id$dummy', 'user', 1, 0)
                    """
                )
            )

        monkeypatch.setattr(notes_db, "engine", legacy_engine)
        notes_db.init_db()
        # Segunda llamada para verificar idempotencia
        notes_db.init_db()

        inspector = inspect(legacy_engine)
        col_names = {col["name"] for col in inspector.get_columns("users")}
        idx_names = {idx["name"] for idx in inspector.get_indexes("users")}
        assert "approval_status" in col_names
        assert "ix_users_approval_status" in idx_names

        with legacy_engine.connect() as conn:
            status_val = conn.execute(
                text("SELECT approval_status FROM users WHERE username = 'legacy_user'")
            ).scalar_one()
            assert status_val == "approved"
    finally:
        legacy_engine.dispose()


def test_admin_users_api_approve_suspend_delete_and_guards(
    test_env, monkeypatch: pytest.MonkeyPatch
):
    from datetime import timedelta
    from auth.security import utc_now

    monkeypatch.setattr(config, "ADMIN_USERNAME", "rootadmin")
    monkeypatch.setattr(config, "ADMIN_EMAIL", "")

    # Unauthenticated requests to /api/admin/users* -> 401
    anon_client = _new_client()
    assert anon_client.get("/api/admin/users").status_code == 401
    assert anon_client.get("/api/admin/users/pending-count").status_code == 401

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

    # Check pending-count and list (pending users ordered first)
    assert admin_client.get("/api/admin/users/pending-count").json() == {"pending": 1}
    listing = admin_client.get("/api/admin/users").json()
    assert listing["counts"] == {"total": 2, "pending": 1, "active": 1, "disabled": 0}
    assert listing["users"][0]["username"] == "invited_user"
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
    assert (
        admin_client.post(
            "/api/admin/users/99999/status",
            json={"is_active": False},
            headers={"X-CSRF-Token": admin_csrf},
        ).status_code
        == 404
    )
    assert (
        admin_client.delete(
            "/api/admin/users/99999",
            headers={"X-CSRF-Token": admin_csrf},
        ).status_code
        == 404
    )

    # Missing CSRF on admin mutation -> 403
    assert admin_client.post(f"/api/admin/users/{guest_id}/approve").status_code == 403

    # Approve guest -> can now log in, create note + image
    approved = admin_client.post(
        f"/api/admin/users/{guest_id}/approve",
        headers={"X-CSRF-Token": admin_csrf},
    )
    assert approved.status_code == 200
    assert approved.json()["approval_status"] == "approved"
    assert approved.json()["is_active"] is True
    assert approved.json()["notes_count"] == 0

    login_res = guest_client.post(
        "/api/auth/login",
        json={"identifier": "invited_user", "password": "StrongPass!2026"},
    )
    assert login_res.status_code == 200
    guest_csrf = login_res.json()["csrf_token"]

    # Approved regular user cannot access /api/admin/users* -> 403
    assert guest_client.get("/api/admin/users").status_code == 403
    assert guest_client.get("/api/admin/users/pending-count").status_code == 403
    assert (
        guest_client.post(
            f"/api/admin/users/{guest_id}/approve",
            headers={"X-CSRF-Token": guest_csrf},
        ).status_code
        == 403
    )
    assert (
        guest_client.post(
            f"/api/admin/users/{admin_id}/status",
            json={"is_active": False},
            headers={"X-CSRF-Token": guest_csrf},
        ).status_code
        == 403
    )
    assert (
        guest_client.delete(
            f"/api/admin/users/{admin_id}",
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
    assert deact.json()["notes_count"] == 1
    assert guest_client.get("/api/auth/me").status_code == 401
    assert admin_client.get("/api/admin/users").json()["counts"] == {
        "total": 2,
        "pending": 0,
        "active": 1,
        "disabled": 1,
    }

    # Admin reactivates guest -> cleared lockout, can log in again
    db = test_env["session_factory"]()
    try:
        g = db.query(User).filter(User.id == guest_id).first()
        g.failed_login_attempts = 4
        g.locked_until = utc_now() + timedelta(minutes=15)
        db.commit()
    finally:
        db.close()

    react = admin_client.post(
        f"/api/admin/users/{guest_id}/status",
        json={"is_active": True},
        headers={"X-CSRF-Token": admin_csrf},
    )
    assert react.status_code == 200
    assert react.json()["is_active"] is True
    assert (
        guest_client.post(
            "/api/auth/login",
            json={"identifier": "invited_user", "password": "StrongPass!2026"},
        ).status_code
        == 200
    )

    # Admin deletes guest -> DB rows + physical image file removed
    deleted = admin_client.delete(
        f"/api/admin/users/{guest_id}",
        headers={"X-CSRF-Token": admin_csrf},
    )
    assert deleted.status_code == 200
    assert deleted.json() == {"ok": True}
    assert not img_path.exists()
    assert guest_client.get("/api/auth/me").status_code == 401

    from auth.models import UserSession
    from notes.models import Note, NoteImage

    db = test_env["session_factory"]()
    try:
        assert db.query(User).filter(User.id == guest_id).count() == 0
        assert db.query(UserSession).filter(UserSession.user_id == guest_id).count() == 0
        assert db.query(Note).filter(Note.id == note_id).count() == 0
        assert db.query(NoteImage).filter(NoteImage.note_id == note_id).count() == 0
    finally:
        db.close()

    final_list_res = admin_client.get("/api/admin/users")
    assert final_list_res.headers.get("cache-control") == "no-store"
    assert final_list_res.json()["counts"] == {
        "total": 1,
        "pending": 0,
        "active": 1,
        "disabled": 0,
    }

