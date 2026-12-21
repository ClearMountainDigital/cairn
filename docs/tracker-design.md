# Keep issue-writing skills optional

For [#10](https://github.com/ClearMountainDigital/cairn/issues/10), we reviewed
[Matt Pocock’s skills v1.3.2](https://github.com/mattpocock/skills/tree/v1.3.2).
Teams can use them to prepare issues. Cairn reads the resulting issues, relationships
and PR evidence. It can check a PR or reconcile a board without the upstream plugin.

The key decision is who can approve work. Upstream
[`to-tickets`](https://github.com/mattpocock/skills/blob/v1.3.2/skills/engineering/to-tickets/SKILL.md)
can apply `ready-for-agent` when it creates a ticket. Keep that label separate from
the maintainer’s approval. A ticket can be clear enough to implement and still be blocked.

## Install and update

Use one [upstream installation method](https://github.com/mattpocock/skills/blob/v1.3.2/README.md)
per agent. The commands below follow the plugin release channel. Version 1.3.2 is the
version reviewed here.

- For Claude Code, run `claude plugin install mattpocock-skills@claude-plugins-official`.
  Automatic updates are on by default.
- For Codex, run `codex plugin marketplace add mattpocock/skills`, then
  `codex plugin add mattpocock-skills@mattpocock`. Codex updates the plugin at startup.

Run [`/setup-matt-pocock-skills`](https://github.com/mattpocock/skills/blob/v1.3.2/docs/engineering/setup-matt-pocock-skills.md)
once in the project. Review its changes to `docs/agents/` and agent instructions.
Keep existing policy in `AGENTS.md` outside generated blocks. After an upgrade,
check tracker and label mappings before letting the skills publish tickets.

Cairn still supports Node 18.17. Teams choosing the separate
[`skills` CLI 1.10.1](https://github.com/vercel-labs/skills/blob/v1.10.1/package.json)
need Node 22.20 or later for that tool. Cairn ships no copies of these skills.
The [MIT license](https://github.com/mattpocock/skills/blob/v1.3.2/LICENSE) requires
Matt Pocock’s copyright and permission notices in copies or substantial portions.

## Trial on a disposable board

Run `node --test test/tracker.test.mjs` from the Cairn repository to replay the
[worked example](harness/tracker.md#worked-example) with a local stand-in for the
GitHub CLI. The tests use real Git history and a disposable board. They exercise
the output of triage and ticket writing without requiring any skill installation.
To compare the optional workflow in a separate test project, use these steps.

1. Keep the project’s existing `intake` and `owner-approved` labels. Use `/triage`
   on an incoming report that exports omit the last day. Leave it in `intake`.
2. Use `/to-spec` to record the agreed date range. Ask `/to-tickets` to create two
   sub-issues in `intake`, leaving approval to the owner. The first tests date
   boundaries. The second tests the downloaded file. Mark the first as a blocker
   of the second using GitHub’s issue dependencies.
3. Have the owner approve both children. Preview the queue with the first child
   open, closed and reopened. The second should be eligible only while its blocker
   is resolved. Its priority and approval should stay intact.
4. Repeat with the same issues entered by hand. Expect the same queue and no
   change to the project’s labels. A merged PR alone supplies no release or
   acceptance evidence.
