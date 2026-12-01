from uuid import UUID, uuid4

from sqlalchemy import Boolean, ForeignKey, String, true
from sqlalchemy.orm import Mapped, mapped_column

from forge.db.base import Base


class Publication(Base):
    __tablename__ = "agent_publications"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    agent_version_id: Mapped[UUID] = mapped_column(ForeignKey("agent_versions.id"), unique=True)
    title: Mapped[str] = mapped_column(String(80))
    active: Mapped[bool] = mapped_column(Boolean, server_default=true())
