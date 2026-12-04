from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import case, func
from sqlalchemy.orm import Session
from auth.dependencies import require_admin, verify_csrf
from auth.models import User, UserSession
from auth.roles import ApprovalStatus, UserRole, is_configured_admin
from auth.schemas import (
    AdminPendingCountResponse,
    AdminUserOut,
    AdminUsersCounts,
    AdminUsersListResponse,
    UserStatusUpdate,
)
from notes.database import get_db
from notes.models import Note, NoteImage
from notes.router import remove_file_safely
from shared.logging_utils import log_security_event
from shared.rate_limit import notes_read_limiter, notes_write_limiter

router = APIRouter(prefix="/admin", tags=["admin"])

AdminDep = Annotated[User, Depends(require_admin)]
DbDep = Annotated[Session, Depends(get_db)]


def _to_admin_user_out(user: User, notes_count: int) -> AdminUserOut:
    return AdminUserOut(
        id=user.id,
        username=user.username,
        email=user.email,
        role=user.role,
        is_active=user.is_active,
        approval_status=user.approval_status,
        created_at=user.created_at,
        notes_count=int(notes_count or 0),
    )


def _count_user_notes(db: Session, user_id: int) -> int:
    count = db.query(func.count(Note.id)).filter(Note.user_id == user_id).scalar()
    return int(count or 0)


def _get_target_user_or_404(db: Session, user_id: int) -> User:
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    return target


@router.get(
    "/users",
    response_model=AdminUsersListResponse,
    dependencies=[Depends(notes_read_limiter)],
)
def list_users(
    _current_admin: AdminDep,
    db: DbDep,
) -> AdminUsersListResponse:
    """Lista todos los usuarios con contadores de estado y número de notas."""
    pending_first = case(
        (User.approval_status == ApprovalStatus.PENDING.value, 0),
        else_=1,
    )
    rows = (
        db.query(User, func.count(Note.id).label("notes_count"))
        .outerjoin(Note, Note.user_id == User.id)
        .group_by(User.id)
        .order_by(pending_first, User.created_at.desc(), User.id.desc())
        .all()
    )

    total = len(rows)
    pending = sum(
        1 for u, _ in rows if u.approval_status == ApprovalStatus.PENDING.value
    )
    active = sum(
        1
        for u, _ in rows
        if u.approval_status == ApprovalStatus.APPROVED.value and u.is_active
    )
    disabled = sum(
        1
        for u, _ in rows
        if u.approval_status == ApprovalStatus.APPROVED.value and not u.is_active
    )

    return AdminUsersListResponse(
        counts=AdminUsersCounts(
            total=total,
            pending=pending,
            active=active,
            disabled=disabled,
        ),
        users=[_to_admin_user_out(user, notes_count) for user, notes_count in rows],
    )


@router.get(
    "/users/pending-count",
    response_model=AdminPendingCountResponse,
    dependencies=[Depends(notes_read_limiter)],
)
def get_pending_users_count(
    _current_admin: AdminDep,
    db: DbDep,
) -> AdminPendingCountResponse:
    """Devuelve el total de solicitudes de acceso pendientes de aprobación."""
    pending = (
        db.query(func.count(User.id))
        .filter(User.approval_status == ApprovalStatus.PENDING.value)
        .scalar()
        or 0
    )
    return AdminPendingCountResponse(pending=int(pending))


@router.post(
    "/users/{user_id}/approve",
    response_model=AdminUserOut,
    dependencies=[Depends(notes_write_limiter), Depends(verify_csrf)],
)
def approve_user(
    user_id: int,
    current_admin: AdminDep,
    db: DbDep,
) -> AdminUserOut:
    """Aprueba una solicitud de acceso pendiente y habilita la cuenta."""
    target = _get_target_user_or_404(db, user_id)
    target.approval_status = ApprovalStatus.APPROVED.value
    target.is_active = True
    target.failed_login_attempts = 0
    target.locked_until = None
    db.commit()
    db.refresh(target)

    log_security_event(
        "admin_user_approved",
        admin_id=current_admin.id,
        target_user_id=target.id,
    )
    return _to_admin_user_out(target, _count_user_notes(db, target.id))


@router.post(
    "/users/{user_id}/status",
    response_model=AdminUserOut,
    dependencies=[Depends(notes_write_limiter), Depends(verify_csrf)],
)
def update_user_status(
    user_id: int,
    payload: UserStatusUpdate,
    current_admin: AdminDep,
    db: DbDep,
) -> AdminUserOut:
    """Activa o desactiva una cuenta de usuario, revocando sesiones si se desactiva."""
    target = _get_target_user_or_404(db, user_id)
    if (
        target.id == current_admin.id
        or target.role == UserRole.ADMIN.value
        or is_configured_admin(target.username, target.email)
    ):
        raise HTTPException(
            status_code=400,
            detail="No puedes desactivar ni modificar la cuenta administradora",
        )

    target.is_active = payload.is_active
    if payload.is_active:
        target.approval_status = ApprovalStatus.APPROVED.value
        target.failed_login_attempts = 0
        target.locked_until = None
    else:
        db.query(UserSession).filter(
            UserSession.user_id == target.id,
            UserSession.revoked.is_(False),
        ).update({"revoked": True}, synchronize_session=False)

    db.commit()
    db.refresh(target)

    log_security_event(
        "admin_user_status_changed",
        admin_id=current_admin.id,
        target_user_id=target.id,
        is_active=payload.is_active,
    )
    return _to_admin_user_out(target, _count_user_notes(db, target.id))


@router.delete(
    "/users/{user_id}",
    dependencies=[Depends(notes_write_limiter), Depends(verify_csrf)],
)
def delete_user(
    user_id: int,
    current_admin: AdminDep,
    db: DbDep,
) -> dict[str, bool]:
    """Elimina un usuario, sus sesiones, notas y archivos de imagen asociados."""
    target = _get_target_user_or_404(db, user_id)
    if (
        target.id == current_admin.id
        or target.role == UserRole.ADMIN.value
        or is_configured_admin(target.username, target.email)
    ):
        raise HTTPException(
            status_code=400,
            detail="No puedes eliminar la cuenta administradora",
        )

    filenames = [
        row[0]
        for row in (
            db.query(NoteImage.filename)
            .join(Note, NoteImage.note_id == Note.id)
            .filter(Note.user_id == target.id)
            .all()
        )
    ]

    note_ids = [
        row[0] for row in db.query(Note.id).filter(Note.user_id == target.id).all()
    ]
    if note_ids:
        db.query(NoteImage).filter(NoteImage.note_id.in_(note_ids)).delete(
            synchronize_session=False
        )
        db.query(Note).filter(Note.user_id == target.id).delete(
            synchronize_session=False
        )
    db.query(UserSession).filter(UserSession.user_id == target.id).delete(
        synchronize_session=False
    )
    db.delete(target)
    db.commit()

    for filename in filenames:
        remove_file_safely(filename)

    log_security_event(
        "admin_user_deleted",
        admin_id=current_admin.id,
        target_user_id=user_id,
    )
    return {"ok": True}
