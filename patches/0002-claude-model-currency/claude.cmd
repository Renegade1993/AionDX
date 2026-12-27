@ECHO off
REM ---------------------------------------------------------------------------
REM  AionUi account router shim.  Rebuilt by AionDX patch 0002 on 2026-09-22.
REM
REM  Routes each AionUi conversation to the correct Claude account by reading
REM  AIONDX_CONVERSATION_ID. Outside AionUi this behaves exactly like stock claude.
REM
REM  WHY IT HAD TO BE REBUILT
REM  `claude install latest` deletes the npm package it replaces, and the npm shim
REM  goes with it. When that happened, `claude` on PATH resolved straight to
REM  %USERPROFILE%\.local\bin\claude.exe, the router stopped being consulted, and both
REM  AionUi agents would have billed the main account again. This shim lives in the
REM  npm directory, which sits earlier on PATH than .local\bin, so it wins the lookup.
REM
REM  Every failure path falls through to launching the native build unmodified.
REM
REM  To revert:  del "%~dp0claude.cmd"     (PATH then finds .local\bin\claude.exe)
REM ---------------------------------------------------------------------------
SETLOCAL DISABLEDELAYEDEXPANSION
SET "DP0=%~dp0"
IF NOT EXIST "%DP0%claude-account-router.js" GOTO passthrough

REM  Node.js comes from the PATH only (December 22nd, 2026). A bare "node" is looked up in the working
REM  folder first. The search runs from the Windows folder, so an empty or relative PATH entry does not
REM  mean the working folder either; Claude itself still starts where it was called.
SET "ROUTER_NODE="
SET "ROUTER_PATH="
PUSHD "%SystemRoot%\" || GOTO passthrough
FOR %%I IN (node.cmd node.bat node.com node.exe) DO IF NOT "%%~$PATH:I"=="" SET "ROUTER_NODE=%%~$PATH:I"
IF DEFINED ROUTER_NODE GOTO found
REM  Entries in quotes are not found that way: once more without the quotes.
IF NOT DEFINED PATH GOTO found
SETLOCAL ENABLEDELAYEDEXPANSION
SET "ROUTER_PATH=!PATH:"=!"
FOR /F "delims=" %%P IN ("!ROUTER_PATH!") DO ENDLOCAL & SET "ROUTER_PATH=%%P"
FOR %%I IN (node.cmd node.bat node.com node.exe) DO IF NOT "%%~$ROUTER_PATH:I"=="" SET "ROUTER_NODE=%%~$ROUTER_PATH:I"
SET "ROUTER_PATH="
:found
POPD
IF NOT DEFINED ROUTER_NODE GOTO passthrough

"%ROUTER_NODE%" "%DP0%claude-account-router.js" %*
EXIT /B %ERRORLEVEL%

REM  No blocks in brackets from here on: they would lose Claude's exit code and end at a ")" in an argument.
:passthrough
REM  In a chat, no attachments: Claude Code follows the core's switch for files a message names since 2.1.299, and the version isn't known here.
IF DEFINED AIONDX_CONVERSATION_ID SET "CLAUDE_CODE_DISABLE_ATTACHMENTS=1"
IF DEFINED AIONUI_CONVERSATION_ID SET "CLAUDE_CODE_DISABLE_ATTACHMENTS=1"
IF NOT EXIST "%USERPROFILE%\.local\bin\claude.exe" GOTO npm
"%USERPROFILE%\.local\bin\claude.exe" %*
EXIT /B %ERRORLEVEL%
:npm
IF NOT EXIST "%DP0%node_modules\@anthropic-ai\claude-code\bin\claude.exe" GOTO none
"%DP0%node_modules\@anthropic-ai\claude-code\bin\claude.exe" %*
EXIT /B %ERRORLEVEL%
:none
ECHO claude.cmd: no Claude Code binary found. Run: claude install latest 1>&2
EXIT /B 1
