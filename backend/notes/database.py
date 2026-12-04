from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import sessionmaker
from shared import config
from shared.db_base import Base

DATABASE_URL = config.DATABASE_URL

_connect_args = (
    {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
)

engine = create_engine(DATABASE_URL, connect_args=_connect_args, pool_pre_ping=True)

if DATABASE_URL.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def _ensure_legacy_users_columns() -> None:
    """
    Actualización no destructiva para bases de datos SQLite existentes:
    añade approval_status e índice ix_users_approval_status a users si faltan.
    """
    inspector = inspect(engine)
    if "users" not in inspector.get_table_names():
        return
    columns = {col["name"] for col in inspector.get_columns("users")}
    indexes = {idx["name"] for idx in inspector.get_indexes("users")}
    with engine.begin() as conn:
        if "approval_status" not in columns:
            conn.execute(
                text(
                    "ALTER TABLE users ADD COLUMN approval_status VARCHAR(20) NOT NULL DEFAULT 'approved'"
                )
            )
        if "ix_users_approval_status" not in indexes:
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_users_approval_status ON users (approval_status)"
                )
            )


def _ensure_legacy_notes_columns() -> None:
    """
    Actualización no destructiva para bases de datos SQLite existentes:
    añade user_id y doc_slug a notes si todavía no existen.
    """
    inspector = inspect(engine)
    if "notes" not in inspector.get_table_names():
        return
    columns = {col["name"] for col in inspector.get_columns("notes")}
    with engine.begin() as conn:
        if "user_id" not in columns:
            conn.execute(text("ALTER TABLE notes ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_notes_user_id ON notes (user_id)"))
        if "doc_slug" not in columns:
            conn.execute(text("ALTER TABLE notes ADD COLUMN doc_slug VARCHAR(255)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_notes_doc_slug ON notes (doc_slug)"))
        if "is_pinned" not in columns:
            conn.execute(text("ALTER TABLE notes ADD COLUMN is_pinned BOOLEAN NOT NULL DEFAULT 0"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_notes_is_pinned ON notes (is_pinned)"))


def init_db() -> None:
    """Crea todas las tablas definidas en los modelos y aplica ajustes seguros de esquema."""
    # Importar modelos para garantizar que estén registrados en Base.metadata.
    import auth.models  # noqa: F401
    import notes.models  # noqa: F401

    Base.metadata.create_all(bind=engine)
    _ensure_legacy_users_columns()
    _ensure_legacy_notes_columns()


def get_db():
    """Generador de dependencias para obtener una sesión de base de datos."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
