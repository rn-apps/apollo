"""Alembic environment: delegates to the kit's runner with apollo's metadata."""

from rn_forge.sqlalchemy.migrate import run_env

from apollo_api.migrations import METADATA

run_env(METADATA)
