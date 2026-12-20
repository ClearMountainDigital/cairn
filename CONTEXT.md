# Cairn terminology

| Term | Meaning |
| --- | --- |
| Distribution | The installer, its libraries, package manifest and templates shipped at a version. |
| Installation plan | The changes setup proposes and the files, settings and Git hooks it preserves. |
| Harness | The rules, scripts, skills and hooks installed in a project. |
| Gate | The checks a project runs before a pull request or release. |
| Target | The branch a change will merge into. Cairn uses `main`. |
| Task worktree | A separate checkout for one branch that keeps other work intact. |
| Gate evidence | The local record of the tested commit, its target, the target commit and the commands that passed. |
