import logging
from datetime import timedelta
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from auth.dependencies import get_current_session, verify_csrf, verify_origin
from auth.models import User, UserSession
from auth.roles import (
    ApprovalStatus,
    UserRole,
    find_configured_admin,
    is_configured_admin,
)
from auth.schemas import (
    AuthResponse,
    ChangePasswordRequest,
    LoginRequest,
    RegisterPendingResponse,
    RegisterRequest,
    UserOut,
)
from auth.security import (
    cleanup_expired_sessions,
    clear_auth_cookies,
    create_user_session,
    ensure_utc,
    hash_password,
    set_auth_cookies,
    utc_now,
    verify_dummy_password,
    verify_password,
)
from notes.database import get_db
from shared import config
from shared.logging_utils import log_security_event
from shared.rate_limit import auth_login_limiter, auth_register_limiter, get_client_ip

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post(
    "/register",
    response_model=AuthResponse | RegisterPendingResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(auth_register_limiter), Depends(verify_origin)],
)
def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    """Registra un nuevo usuario con solicitud pendiente de aprobación (salvo admin configurado)."""
    existing = (
        db.query(User)
        .filter(
            or_(
                func.lower(User.email) == payload.email.lower(),
                func.lower(User.username) == payload.username.lower(),
            )
        )
        .first()
    )
    if existing:
        log_security_event(
            "register_conflict",
            level=logging.WARNING,
            ip=get_client_ip(request),
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="No fue posible completar el registro con los datos proporcionados",
        )

    admin_account = is_configured_admin(payload.username, payload.email)
    if admin_account and find_configured_admin(db) is not None:
        log_security_event(
            "register_conflict",
            level=logging.WARNING,
            ip=get_client_ip(request),
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="No fue posible completar el registro con los datos proporcionados",
        )
    user = User(
        username=payload.username,
        email=payload.email,
        password_hash=hash_password(payload.password),
        role=UserRole.ADMIN.value if admin_account else UserRole.USER.value,
        approval_status=(
            ApprovalStatus.APPROVED.value
            if admin_account
            else ApprovalStatus.PENDING.value
        ),
        is_active=admin_account,
    )
    db.add(user)
    try:
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="No fue posible completar el registro con los datos proporcionados",
        )

    ip = get_client_ip(request)
    if not admin_account:
        response.status_code = status.HTTP_202_ACCEPTED
        log_security_event(
            "access_requested",
            user_id=user.id,
            ip=ip,
        )
        return RegisterPendingResponse(
            message="Solicitud enviada. El administrador debe aprobar tu cuenta antes de poder entrar."
        )

    raw_token, session = create_user_session(
        db=db,
        user=user,
        ip_address=ip,
        user_agent=request.headers.get("user-agent"),
    )
    set_auth_cookies(response, raw_token, session.csrf_token)
    response.status_code = status.HTTP_201_CREATED

    log_security_event(
        "user_registered",
        user_id=user.id,
        ip=ip,
    )

    return AuthResponse(user=UserOut.model_validate(user), csrf_token=session.csrf_token)


@router.post(
    "/login",
    response_model=AuthResponse,
    dependencies=[Depends(auth_login_limiter), Depends(verify_origin)],
)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    """Autentica al usuario con protección frente a fuerza bruta y enumeración."""
    ip = get_client_ip(request)
    identifier_lower = payload.identifier.lower()

    user = (
        db.query(User)
        .filter(
            or_(
                func.lower(User.email) == identifier_lower,
                func.lower(User.username) == identifier_lower,
            )
        )
        .first()
    )

    now = utc_now()

    if not user:
        verify_dummy_password(payload.password)
        log_security_event("login_failed", level=logging.WARNING, reason="unknown", ip=ip)
        raise HTTPException(status_code=401, detail="Credenciales inválidas")

    locked_until = ensure_utc(user.locked_until)
    if locked_until and locked_until > now:
        verify_dummy_password(payload.password)
        log_security_event(
            "login_blocked_locked",
            level=logging.WARNING,
            user_id=user.id,
            ip=ip,
        )
        raise HTTPException(status_code=401, detail="Credenciales inválidas")

    is_valid, needs_rehash = verify_password(payload.password, user.password_hash)

    if not is_valid:
        user.failed_login_attempts += 1
        if user.failed_login_attempts >= config.MAX_FAILED_LOGINS:
            user.locked_until = now + timedelta(minutes=config.ACCOUNT_LOCKOUT_MINUTES)
            user.failed_login_attempts = 0
        db.commit()
        log_security_event(
            "login_failed",
            level=logging.WARNING,
            user_id=user.id,
            active=user.is_active,
            ip=ip,
        )
        raise HTTPException(status_code=401, detail="Credenciales inválidas")

    if user.approval_status != ApprovalStatus.APPROVED.value:
        log_security_event(
            "login_blocked_pending",
            level=logging.WARNING,
            user_id=user.id,
            ip=ip,
        )
        raise HTTPException(
            status_code=403,
            detail="Tu solicitud de acceso sigue pendiente de aprobación por el administrador.",
        )

    if not user.is_active:
        log_security_event(
            "login_blocked_inactive",
            level=logging.WARNING,
            user_id=user.id,
            ip=ip,
        )
        raise HTTPException(
            status_code=403,
            detail="Tu cuenta está desactivada. Contacta con el administrador.",
        )

    # Inicio de sesión exitoso: reinicia contadores y actualiza hash si hace falta.
    user.failed_login_attempts = 0
    user.locked_until = None
    if needs_rehash:
        user.password_hash = hash_password(payload.password)
    db.commit()

    # Revoca cualquier sesión previa enviada en la cookie actual para prevenir Session Fixation.
    old_cookie = request.cookies.get(config.SESSION_COOKIE_NAME)
    if old_cookie:
        from auth.security import hash_session_token

        db.query(UserSession).filter(
            UserSession.token_hash == hash_session_token(old_cookie)
        ).update({"revoked": True})
        db.commit()

    raw_token, session = create_user_session(
        db=db,
        user=user,
        ip_address=ip,
        user_agent=request.headers.get("user-agent"),
    )
    cleanup_expired_sessions(db)
    set_auth_cookies(response, raw_token, session.csrf_token)

    log_security_event("login_success", user_id=user.id, ip=ip)
    return AuthResponse(user=UserOut.model_validate(user), csrf_token=session.csrf_token)


@router.post("/logout", dependencies=[Depends(verify_csrf)])
def logout(
    request: Request,
    response: Response,
    session: UserSession = Depends(get_current_session),
    db: Session = Depends(get_db),
):
    """Revoca la sesión activa en servidor y limpia las cookies de autenticación."""
    session.revoked = True
    db.commit()
    clear_auth_cookies(response)
    log_security_event(
        "logout_success",
        user_id=session.user_id,
        ip=get_client_ip(request),
    )
    return {"ok": True}


@router.post("/logout-all", dependencies=[Depends(verify_csrf)])
def logout_all(
    request: Request,
    response: Response,
    session: UserSession = Depends(get_current_session),
    db: Session = Depends(get_db),
):
    """Revoca todas las sesiones activas del usuario autenticado."""
    db.query(UserSession).filter(
        UserSession.user_id == session.user_id,
        UserSession.revoked.is_(False),
    ).update({"revoked": True}, synchronize_session=False)
    db.commit()
    clear_auth_cookies(response)
    log_security_event(
        "logout_all_success",
        user_id=session.user_id,
        ip=get_client_ip(request),
    )
    return {"ok": True}


@router.post(
    "/change-password",
    response_model=AuthResponse,
    dependencies=[Depends(auth_login_limiter), Depends(verify_csrf)],
)
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    response: Response,
    session: UserSession = Depends(get_current_session),
    db: Session = Depends(get_db),
):
    """Cambia la contraseña del usuario autenticado y rota todas sus sesiones activas."""
    ip = get_client_ip(request)
    user = session.user

    is_valid, _ = verify_password(payload.current_password, user.password_hash)
    if not is_valid:
        log_security_event(
            "password_change_failed",
            level=logging.WARNING,
            user_id=user.id,
            ip=ip,
        )
        raise HTTPException(status_code=401, detail="Contraseña actual incorrecta")

    if payload.new_password == payload.current_password:
        raise HTTPException(
            status_code=400,
            detail="La nueva contraseña debe ser diferente de la actual",
        )

    user.password_hash = hash_password(payload.new_password)
    db.query(UserSession).filter(
        UserSession.user_id == user.id,
        UserSession.revoked.is_(False),
    ).update({"revoked": True}, synchronize_session=False)
    db.commit()

    raw_token, new_session = create_user_session(
        db=db,
        user=user,
        ip_address=ip,
        user_agent=request.headers.get("user-agent"),
    )
    set_auth_cookies(response, raw_token, new_session.csrf_token)
    log_security_event("password_changed", user_id=user.id, ip=ip)
    return AuthResponse(
        user=UserOut.model_validate(user),
        csrf_token=new_session.csrf_token,
    )


@router.get("/me", response_model=AuthResponse)
def get_me(session: UserSession = Depends(get_current_session)):
    """Devuelve el usuario autenticado actual y su token CSRF de sesión."""
    return AuthResponse(
        user=UserOut.model_validate(session.user),
        csrf_token=session.csrf_token,
    )
