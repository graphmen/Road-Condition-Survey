---
apply: always
---

# Git and Version Control

Follow `.aiassistant/rules/project.md`.

Keep changes focused on the requested task. Do not modify unrelated files or refactor unrelated parts of the application.

Do not commit secrets, passwords, API keys, tokens, environment files containing sensitive information, database dumps, build artifacts, IDE-specific files, or generated files that should not be version controlled.

Before considering a change complete, inspect the files that were modified and ensure that only relevant changes are included.

Use clear commit messages that describe the purpose of the change.

Do not rewrite or delete existing project history unless explicitly requested.

When resolving merge conflicts, preserve the intended behavior of both sides where possible and inspect the resulting code carefully for duplicated logic or broken functionality.

Do not automatically create commits unless explicitly requested.