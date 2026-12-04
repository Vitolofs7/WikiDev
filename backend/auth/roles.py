from enum import Enum
import logging
from sqlalchemy import func
from sqlalchemy.orm import Session
from auth.models import User
from shared import config
from shared.logging_utils import log_security_event


class UserRole(str, Enum):
    ADMIN = "admin"
    USER = "user"


class ApprovalStatus(str, Enum):
    PENDING = "pending"
    APPROVED = "approved"


def has_admin_config() -> bool:
    return bool(config.ADMIN_USERNAME or config.ADMIN_EMAIL)


def is_configured_admin(username: str, email: str) -> bool:
    """Comprueba si un usuario coincide con ADMIN_USERNAME o ADMIN_EMAIL."""
    if not has_admin_config():
        return False
    u_match = bool(
        config.ADMIN_USERNAME and username.strip().lower() == config.ADMIN_USERNAME
    )
    e_match = bool(
        config.ADMIN_EMAIL and email.strip().lower() == config.ADMIN_EMAIL
    )
    return u_match or e_match


def sync_admin_role(db: Session) -> None:
    """
    Sincroniza el rol `admin` en base de datos a partir de ADMIN_USERNAME / ADMIN_EMAIL.

    Garantiza que únicamente la cuenta configurada tenga rol `admin`,
    degradando a `user` cualquier otra cuenta que tuviera privilegios previos.
    """
    if not has_admin_config():
        return

    users = db.query(User).all()
    changed = False

    for user in users:
        should_be_admin = is_configured_admin(user.username, user.email)
        target_role = UserRole.ADMIN.value if should_be_admin else UserRole.USER.value
        if user.role != target_role:
            previous_role = user.role
            user.role = target_role
            changed = True
            log_security_event(
                "user_role_synced",
                level=logging.INFO,
                user_id=user.id,
                previous_role=previous_role,
                new_role=target_role,
            )
        if should_be_admin:
            if user.approval_status != ApprovalStatus.APPROVED.value:
                user.approval_status = ApprovalStatus.APPROVED.value
                changed = True
            if not user.is_active:
                user.is_active = True
                changed = True

    if changed:
        db.commit()


def find_configured_admin(db: Session) -> User | None:
    """Devuelve el usuario que coincide con la configuración de admin, si existe."""
    if not has_admin_config():
        return None
    if config.ADMIN_USERNAME:
        match = (
            db.query(User)
            .filter(func.lower(User.username) == config.ADMIN_USERNAME)
            .first()
        )
        if match:
            return match
    if config.ADMIN_EMAIL:
        return (
            db.query(User)
            .filter(func.lower(User.email) == config.ADMIN_EMAIL)
            .first()
        )
    return None
