"""core

Revision ID: 0001
Revises: 
Create Date: 2026-11-21 14:43:10.152358

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0001'
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE companies (
            id serial PRIMARY KEY,
            name text NOT NULL,
            ats text NOT NULL,
            board text NOT NULL,
            active bool NOT NULL DEFAULT true,
            UNIQUE (ats, board)
        );

        CREATE TABLE postings (
            id serial PRIMARY KEY,
            company_id int NOT NULL REFERENCES companies (id),
            ats_job_id text NOT NULL,
            title text NOT NULL,
            location text NOT NULL DEFAULT '',
            remote bool,
            department text,
            url text NOT NULL,
            description_text text NOT NULL DEFAULT '',
            salary_text text,
            content_hash text NOT NULL,
            location_verdict text NOT NULL DEFAULT 'unclear',
            location_reason text NOT NULL DEFAULT '',
            first_seen_at timestamptz NOT NULL,
            last_seen_at timestamptz NOT NULL,
            closed_at timestamptz,
            published_at timestamptz,
            UNIQUE (company_id, ats_job_id)
        );

        CREATE INDEX postings_first_seen_at_idx ON postings (first_seen_at);
        CREATE INDEX postings_open_by_company_idx ON postings (company_id) WHERE closed_at IS NULL;

        CREATE TABLE fetch_runs (
            id serial PRIMARY KEY,
            company_id int NOT NULL REFERENCES companies (id),
            started_at timestamptz NOT NULL,
            finished_at timestamptz,
            status text NOT NULL,
            new_count int NOT NULL DEFAULT 0,
            changed_count int NOT NULL DEFAULT 0,
            closed_count int NOT NULL DEFAULT 0,
            error text
        );
    """)


def downgrade() -> None:
    op.execute("""
        DROP TABLE fetch_runs;
        DROP TABLE postings;
        DROP TABLE companies;
    """)
