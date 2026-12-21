# Writing

Everything a user or {{OWNER}} reads follows this page: the product's words and errors, help
pages, emails, release notes, pull request summaries and agent messages.

## For users

1. Use plain, common words. Write the way you would explain it to someone at your table.
2. Say "you" for the user and "we" for {{PROJECT}}.
3. Write full, friendly sentences.
4. Say what changed and why it matters. "Before, … Now, …" works well.
5. Name each button and screen exactly as the product shows it.
6. Give a real example when it helps.
7. Explain any word a user might not know. Leave out code names and file names.
8. Check every statement against the product. Never say it does something it does not do.

### Facts to keep straight

- **Privacy.** Never put a real user's data in an example. Invent one.
- **Errors tell the truth.** Never say "nothing changed" or "try again" unless the product knows
  it is true. Never show raw database text.
- **No promises.** Never promise a fix or a date that is not certain.
- **Names.** Use the words in `CONTEXT.md`.

## For {{OWNER}}

Every agent message passes this check before it is sent. Read the draft as {{OWNER}}. If a
sentence makes them stop and say "wait — what?", it is not ready.

1. **The premise is on the page.** Make it clear to {{OWNER}} without assuming they know a file, function,
   table or package. Define each technical term the first time.
2. **Every noun is theirs.** Use the words from `CONTEXT.md` and from {{OWNER}}'s own messages.
3. **The outcome leads.** First line: what changed, whether it worked, what to do next.
4. **Simple register.** Short common words, one idea per sentence, active voice.

A message that fails is missing context, not carrying too many words. Add the premise and drop
the jargon.

- A decision: two options at most, one line each, then the recommendation and its reason.
- Checklists and numbered steps over prose.
- Code, commands, paths and errors exact and unstyled.
