"""Operator-only enrollment invitation; account details are entered in the browser."""

import argparse
import asyncio
import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import select

from forge.agents.models import Organization
from forge.agents.schemas import OrganizationCreate
from forge.agents.service import RegistryService
from forge.core.config import Settings
from forge.db.session import Database
from forge.reviewers.models import ReviewerAccount, ReviewerInvitation


async def issue(session, organization_id, reviewer_id=None):
    if await session.get(Organization, organization_id) is None:
        raise ValueError("Workspace not found")
    if (
        await session.scalar(
            select(ReviewerAccount.id).where(ReviewerAccount.organization_id == organization_id)
        )
        is not None
    ):
        raise ValueError("A reviewer account already exists; sign in instead")
    token = secrets.token_urlsafe(32)
    session.add(
        ReviewerInvitation(
            token_hash=hashlib.sha256(token.encode()).hexdigest(),
            organization_id=organization_id,
            reviewer_id=reviewer_id or uuid4(),
            expires_at=datetime.now(UTC) + timedelta(hours=24),
        )
    )
    await session.commit()
    return token


async def main(org, new_workspace, origin):
    settings = Settings()
    origin = origin or next(iter(settings.reviewer_origins), None)
    if origin not in settings.reviewer_origins:
        raise ValueError("Choose an origin from FORGE_REVIEWER_ORIGINS")
    database = Database(settings)
    try:
        async with database.sessions() as session:
            if new_workspace is not None:
                workspace = await RegistryService(session).create_organization(
                    OrganizationCreate(name=new_workspace[0], slug=new_workspace[1])
                )
                org = workspace.id
                print(f"Workspace ID: {org}")
            previous_id = (
                settings.approval_reviewer_id if settings.reviewer_organization_id == org else None
            )
            token = await issue(session, org, previous_id)
            print(f"{origin}/reviewer/setup#invitation={token}")
    finally:
        await database.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("organization_id", type=UUID, nargs="?")
    parser.add_argument("--new", nargs=2, metavar=("NAME", "SLUG"))
    parser.add_argument("--origin", help="Browser origin from FORGE_REVIEWER_ORIGINS")
    args = parser.parse_args()
    if (args.organization_id is None) == (args.new is None):
        parser.error("specify an existing workspace ID or --new NAME SLUG")
    try:
        asyncio.run(main(args.organization_id, args.new, args.origin))
    except ValueError as error:
        parser.exit(1, f"{error}\n")
