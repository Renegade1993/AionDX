@echo off
rem run-release-tests.cmd - the test set run before a release, against the staged app. Meant to be started on a hidden desktop:
rem   tools\hidden-run.exe cmd.exe /c "C:\AI Projects\AionDX\tools\run-release-tests.cmd"
rem Writes %TEMP%\dx-release-tests.out and cleans up what the tests leave in %TEMP% at the end (tools\clean-test-leftovers.ps1).
cd /d "%~dp0.."
rem The test apps scan every drive for chats kept on one (D: to Z:) and would take in, and write back to, the user's real
rem packages (November 16th, 2026). They look only in this empty folder; a test that needs a drive sets its own.
if not exist "%TEMP%\dx-test-roots" mkdir "%TEMP%\dx-test-roots"
set AIONDX_PORTABLE_ROOTS=%TEMP%\dx-test-roots\
set OUT=%TEMP%\dx-release-tests.out
echo ==== renderer-names > "%OUT%"
node tools\check-renderer-names.js >> "%OUT%" 2>&1
node tools\test-planted-programs.js >> "%OUT%" 2>&1
node patches\0027-fast-streams\test.js >> "%OUT%" 2>&1
node patches\0028-upstream-fixes\test.js >> "%OUT%" 2>&1
node patches\0009-identity\test-wake.js >> "%OUT%" 2>&1
echo ==== anchors >> "%OUT%"
node tools\test-live-anchors.js >> "%OUT%" 2>&1
echo ==== nobrowser >> "%OUT%"
node tools\test-live-nobrowser.js >> "%OUT%" 2>&1
echo ==== menu >> "%OUT%"
node tools\test-live-menu.js >> "%OUT%" 2>&1
echo ==== smoke >> "%OUT%"
node tools\smoke-standalone.js >> "%OUT%" 2>&1
echo ==== oct9 >> "%OUT%"
node tools\test-live-oct9.js >> "%OUT%" 2>&1
echo ==== drive >> "%OUT%"
node tools\test-live-drive.js >> "%OUT%" 2>&1
echo ==== places >> "%OUT%"
node tools\test-live-places.js >> "%OUT%" 2>&1
echo ==== second pc >> "%OUT%"
node tools\test-live-second-pc.js >> "%OUT%" 2>&1
echo ==== big files and folders >> "%OUT%"
node tools\test-live-biglinks.js >> "%OUT%" 2>&1
echo ==== chat to team and back >> "%OUT%"
node tools\test-live-chatteam.js >> "%OUT%" 2>&1
echo ==== swap a member >> "%OUT%"
node tools\test-live-swap.js >> "%OUT%" 2>&1
echo ==== codex resume >> "%OUT%"
node tools\test-live-codex-resume.js >> "%OUT%" 2>&1
echo ==== codex approval card >> "%OUT%"
node tools\test-live-codex-approval.js --stage "%CD%\vendor\release\stage\AionDX" >> "%OUT%" 2>&1
echo ==== the profile package carries the data folder AionDX uses >> "%OUT%"
node tools\profile-move\test-profile-move.js >> "%OUT%" 2>&1
echo ==== the Files panel opens only when the user opens it >> "%OUT%"
node tools\test-live-files-panel.js >> "%OUT%" 2>&1
echo ==== a lane too short to scroll loads its history >> "%OUT%"
node tools\test-live-shortlist.js >> "%OUT%" 2>&1
echo ==== a chat stays on its newest message until you scroll up >> "%OUT%"
node tools\test-live-follow.js >> "%OUT%" 2>&1
echo ==== look >> "%OUT%"
node tools\test-live-look.js >> "%OUT%" 2>&1
echo ==== theme and accent >> "%OUT%"
node tools\test-live-theme.js >> "%OUT%" 2>&1
echo ==== undo >> "%OUT%"
node tools\test-live-undo.js >> "%OUT%" 2>&1
echo ==== lane model button >> "%OUT%"
node tools\test-live-lane-model.js >> "%OUT%" 2>&1
type .tmp\test-live-lane-model.out >> "%OUT%"
echo ==== the effort of a stopped agent >> "%OUT%"
node tools\test-live-stopped-effort.js >> "%OUT%" 2>&1
echo ==== chats moved and kept on a drive >> "%OUT%"
node patches\0016-data-move\test-place-move.js >> "%OUT%" 2>&1
node patches\0016-data-move\test-place-move-second-pc.js >> "%OUT%" 2>&1
node patches\0016-data-move\test-place-projects.js >> "%OUT%" 2>&1
node patches\0009-identity\test-places-main.js >> "%OUT%" 2>&1
node patches\0009-identity\test-places-merge.js >> "%OUT%" 2>&1
echo ==== a chat made into a team, from its menu >> "%OUT%"
node tools\test-live-maketeam.js >> "%OUT%" 2>&1
type .tmp\test-live-maketeam.out >> "%OUT%"
echo ==== file with no words (Haiku) >> "%OUT%"
node tools\test-live-attach.js >> "%OUT%" 2>&1
type .tmp\test-live-attach.out >> "%OUT%"
echo ==== model and effort on a chat that is not running (Haiku) >> "%OUT%"
node tools\test-live-model-pick.js >> "%OUT%" 2>&1
type .tmp\test-live-model-pick.out >> "%OUT%"
echo ==== team lane bolts (Haiku) >> "%OUT%"
node tools\test-live-lane-bolt.js >> "%OUT%" 2>&1
type .tmp\test-live-lane-bolt.out >> "%OUT%"
echo ==== dead stop (Haiku) >> "%OUT%"
node tools\test-live-dead-stop.js >> "%OUT%" 2>&1
type .tmp\test-live-dead-stop.out >> "%OUT%"
echo ==== click >> "%OUT%"
node tools\dx-harness\click-test.js >> "%OUT%" 2>&1
echo ==== cleanup >> "%OUT%"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools\clean-test-leftovers.ps1 -OlderThanMinutes 0 >> "%OUT%" 2>&1
echo ==== DONE >> "%OUT%"
