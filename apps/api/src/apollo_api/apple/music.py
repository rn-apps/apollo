"""The only code that talks to Music.app, through `osascript`."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Final, NamedTuple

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

_PLAYLIST: Final = """on run argv
    set theID to item 1 of argv
    set theName to item 2 of argv
    with timeout of 60 seconds
        tell application "Music"
            set theResult to (count of (every user playlist whose name is theName)) as text
            if theID is not "" then
                set theMatches to (every user playlist whose persistent ID is theID)
                if (count of theMatches) > 0 then
                    set thePlaylist to item 1 of theMatches
                    set theResult to theResult & linefeed & ((count of tracks of thePlaylist) as text) & "|" & ((smart of thePlaylist) as text)
                end if
            end if
            return theResult
        end tell
    end timeout
end run"""

# A failed clear must fail the push, so it has no `try`.
_REPLACE: Final = """on run argv
    set theID to item 1 of argv
    set theName to item 2 of argv
    with timeout of 600 seconds
        tell application "Music"
            if theID is "" then
                set thePlaylist to make new user playlist with properties {name:theName}
            else
                set thePlaylist to first user playlist whose persistent ID is theID
                if (count of tracks of thePlaylist) > 0 then delete every track of thePlaylist
            end if
            repeat with itemIndex from 3 to count of argv
                try
                    add POSIX file (item itemIndex of argv) to thePlaylist
                end try
            end repeat
            return (persistent ID of thePlaylist) & tab & ((count of tracks of thePlaylist) as text)
        end tell
    end timeout
end run"""

_RUNNING: Final = 'return (application "Music" is running) as text'

_NOT_ADDED: Final = "Music.app did not add the file"
_NOT_EXPORTED: Final = "Music.app did not export its library"
_DENIED: Final = (
    "macOS denied Automation access to Music.app. Grant it in System Settings"
    " > Privacy & Security > Automation, then try again."
)


class MusicTarget(NamedTuple):
    """What Music.app holds of a playlist about to be sent."""

    #: Track count and smart of the playlist with the given id, if it is there.
    linked: tuple[int, bool] | None
    #: User playlists with the name, the linked one included.
    same_name: int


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

    def playlist(self, persistent_id: str, name: str) -> MusicTarget:
        """Read the user playlist with this id, "" for none, and count those of `name`."""
        same_name, *found = self._run(_PLAYLIST, persistent_id, name).splitlines()
        if not found:
            return MusicTarget(None, int(same_name))
        count, smart = found[0].split("|")
        return MusicTarget((int(count), smart == "true"), int(same_name))

    def replace_playlist(
        self, persistent_id: str, name: str, paths: Sequence[str]
    ) -> tuple[str, int]:
        """Fill the playlist with this id, or a new one of `name` when the id is "".

        Returns its persistent id and the tracks now in it. This one can block
        for ten minutes.
        """
        output = self._run(_REPLACE, persistent_id, name, *paths)
        new_id, count = output.split("\t")
        return new_id, int(count)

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
