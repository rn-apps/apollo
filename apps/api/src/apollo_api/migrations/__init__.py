"""apollo.db's embedded Alembic migrations, and the metadata they target."""

from pathlib import Path
from typing import Final

from rn_forge.sqlalchemy import Base

from apollo_api.apple import models as _apple
from apollo_api.platform import models as _platform
from apollo_api.validation import models as _validation
from apollo_api.workflows import models as _workflows

#: The model modules imported above, so their tables register on `Base.metadata`.
_MODEL_MODULES: Final = (_apple, _platform, _validation, _workflows)

#: The script directory handed to Alembic.
SCRIPT_LOCATION: Final = Path(__file__).parent

#: Every apollo table; what autogenerate and the baseline compare against.
METADATA: Final = Base.metadata
