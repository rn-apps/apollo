"""Domain errors: each carries a stable problem code and HTTP status."""

from __future__ import annotations

from rn_forge.web import ProblemError


class ApolloError(ProblemError):
    """Base domain failure: a stable problem code and an HTTP status.

    A subclass publishes only the ``error_data`` members it names in
    ``wire_fields``.
    """


class FileMissingError(ApolloError):
    """An indexed media path is absent from disk."""

    code = "file-missing"
    status_code = 409


class WriteFailedError(ApolloError):
    """A file or tag mutation failed after validation."""

    code = "write-failed"
    status_code = 500


class MusicAppError(ApolloError):
    """Music.app did not do what it was asked.

    Not a 5xx: the kit hides a 5xx detail, and this one says what to do.
    """

    code = "music-app-failed"
    status_code = 409


class ArtworkFetchError(ApolloError):
    """An artwork URL could not be retrieved."""

    code = "artwork-fetch"
    status_code = 502


class ArtworkInvalidImageError(ApolloError):
    """Fetched artwork is not a supported image or exceeds the safety cap."""

    code = "artwork-invalid-image"
    status_code = 422


class JobFailedError(ApolloError):
    """A requested job cannot produce a successful outcome."""

    code = "job-failed"
    status_code = 500

    def __str__(self) -> str:
        """Return the message alone: the worker stores it as the job's error."""
        return self.message


class ICloudSyncActiveError(ApolloError):
    """A destructive action is blocked by Music Sync Library."""

    code = "icloud-sync-active"
    status_code = 409


class InvalidSourceError(ApolloError):
    """An intake source overlaps a path Apollo already manages."""

    code = "invalid-source"
    status_code = 422


class InboxPreviewStaleError(ApolloError):
    """An inbox file changed after promotion was previewed."""

    code = "inbox-preview-stale"
    status_code = 409


class TrimRangeError(ApolloError):
    """Requested trim endpoints do not form a valid range."""

    code = "trim-range"
    status_code = 422


class TrimResultTooShortError(ApolloError):
    """Requested trim would retain less than five seconds."""

    code = "trim-result-too-short"
    status_code = 422


class CapabilityUnavailableError(ApolloError):
    """A feature's required runtime capability is unavailable."""

    code = "capability-unavailable"
    status_code = 409


class InvalidQueryError(ApolloError):
    """A beets query could not be parsed."""

    code = "invalid-query"
    status_code = 422


class PlanStaleError(ApolloError):
    """A plan was made against state that has since changed."""

    code = "plan-stale"
    status_code = 409
