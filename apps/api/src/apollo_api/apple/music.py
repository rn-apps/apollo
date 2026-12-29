"""The only code that talks to Music.app, through `osascript`."""

from __future__ import annotations

from pathlib import Path
from typing import Final

from rn_forge.commons.runtime.commands import CommandRunner

from apollo_api.platform.errors import MusicAppError

_ADD: Final = """on run argv
    set theFile to POSIX file (item 1 of argv)
    with timeout of 60 seconds
        tell application "Music"
            set theTrack to add theFile to library playlist 1
            return persistent ID of theTrack
        end tell
    end timeout
end run"""

_REMOVE: Final = """on run argv
    set theID to item 1 of argv
    with timeout of 60 seconds
        tell application "Music"
            repeat with theTrack in (every track of library playlist 1 whose persistent ID is theID)
                delete theTrack
            end repeat
        end tell
    end timeout
end run"""

_MOVE: Final = """on run argv
    set theID to item 1 of argv
    set theFile to POSIX file (item 2 of argv)
    with timeout of 60 seconds
        tell application "Music"
            set location of (first track of library playlist 1 whose persistent ID is theID) to theFile
        end tell
    end timeout
end run"""

_EXPORT: Final = """on run argv
    set theFile to POSIX file (item 1 of argv)
    with timeout of 300 seconds
        tell application "Music" to export source 1 as XML to theFile
    end timeout
end run"""

_RUNNING: Final = 'return (application "Music" is running) as text'

_NOT_ADDED: Final = "Music.app did not add the file"
_NOT_EXPORTED: Final = "Music.app did not export its library"
_DENIED: Final = (
    "macOS denied Automation access to Music.app. Grant it in System Settings"
    " > Privacy & Security > Automation, then try again."
)


class MusicApp:
    """Music.app's library; each call blocks for up to a minute."""

    def __init__(self, runner: CommandRunner) -> None:
        """Run `osascript` through `runner`."""
        self._runner = runner

    def add(self, path: Path) -> str:
        """Add the file at `path` to the library and return the track's persistent id."""
        persistent_id = self._run(_ADD, str(path))
        if not persistent_id:
            raise MusicAppError(_NOT_ADDED)
        return persistent_id

    def remove(self, persistent_id: str) -> None:
        """Delete the library track with this id; one already gone is not an error."""
        self._run(_REMOVE, persistent_id)

    def set_location(self, persistent_id: str, path: Path) -> None:
        """Point the library track with this id at the file at `path`."""
        self._run(_MOVE, persistent_id, str(path))

    def export_library(self, destination: Path) -> None:
        """Write the library's XML export to `destination`, replacing an old one.

        This one can block for five minutes.
        """
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.unlink(missing_ok=True)
        self._run(_EXPORT, str(destination))
        if not destination.is_file():
            raise MusicAppError(_NOT_EXPORTED)

    def running(self) -> bool:
        """Whether Music.app is running, without starting it."""
        try:
            return self._run(_RUNNING) == "true"
        except MusicAppError:
            return False

    def _run(self, script: str, *arguments: str) -> str:
        """Run `script` with its arguments and return its output."""
        result = self._runner.run(("osascript", "-e", script, *arguments))
        if not result.ok:
            if "-1743" in result.stderr or "not authorized" in result.stderr.lower():
                raise MusicAppError(_DENIED)
            lines = [s for line in result.stderr.splitlines() if (s := line.strip())]
            raise MusicAppError("{}", lines[-1] if lines else _NOT_ADDED)
        return result.stdout.strip()
