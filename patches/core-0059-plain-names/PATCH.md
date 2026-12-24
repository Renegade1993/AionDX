# Core-0059 · Ids and names that become file names are plain file names

`0001-plain-names.patch`, `0002-dots-and-spaces.patch`, `0003-older-names.patch`. Target: AionCore v0.2.2. The first two stand on their own
and need no other AionDX patch. The third is for hosted members and needs core-0043 (`0002-seats-and-same-start.patch`).

## What it does

An id or a name that the core uses as the name of a file or folder has to be exactly that: one name, without a path in it. The check is
one function, `aionui_common::file_names::is_plain_file_name`, and it's the same on every system, so what one PC stores can be opened on
another. It refuses `/`, `\`, `:`, control characters, a name of dots only, a dot or a space at the end, and the names Windows keeps for
devices (`CON`, `NUL`, `COM1` and so on, with any ending).

| Where | What is checked | What happens otherwise |
| --- | --- | --- |
| Assistants, created or imported | the id; a `:` is allowed, as the core's own ids have one | refused, nothing is stored |
| Assistant pictures | the file name; for an id with a `:` it's written encoded | - |
| Skills, added or imported | the name | refused, the other skills stay |
| Skills in a zip file | each part of each entry's path | the zip is refused |
| Exporting a skill | the target | refused when the skill itself would be replaced |
| Extensions from the hub | the name, also when one is removed | refused |
| Scheduled jobs | the id, for the job's own skill file | refused |
| Uploaded files | the chat's id; the file's name is cleaned | an id is refused; in a name `:` becomes `_`, on Windows also `?`, `*`, `"`, `<`, `>` and `\|` |
| A new chat's folder | the agent's name in it | the agent type is used instead |

Before a folder is deleted or replaced, the core checks that it lies directly in the folder it belongs in.

A chat's own view of its skills never writes onto a file that is there already. On Windows, of two skills whose names differ only in
capitals, the first one is in the view. An assistant's picture is replaced or removed only with that assistant.

## What stays as it was

- Assistants, skills and chats that already exist keep working. That includes a picture or rule file under its earlier name, also with a
  `:` in it, and a chat folder made earlier.
- A skill stored earlier under a name that isn't taken any more still works in chats and can be deleted. Its folder in the chat's view has
  a name made from it, such as `a%3Ab` for `a:b`.
- A hosted team member whose assistant has such a skill starts as before: its folder is prepared under the same made name. One limit: a
  stored name with `..` inside it, such as `a..b`, still keeps a hosted member from starting.
- A skill exported to a folder that has a real folder of the same name still replaces that one.

## Storage and log

Nothing new is stored. There is one new log line, for a skill left out of the view because of its capitals.
