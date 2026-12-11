# Recommended rules

Rules that work well with the team but are not on by default. To use one, copy its section into your own
`.claude/local/AGENTS.md` (git-ignored; `AGENTS.md` reads it).

# Threads in messages to the owner

The team page shows each agent's conversation with the owner in threads, one per ticket or topic. The page files a
message under the thread its tag names; without the tag, everything from that agent is in General.

Every agent that is not a developer or a tester starts each
message it writes to the owner in its own pane with that message's thread, in square brackets, at the very start:

- a ticket's key for work on a ticket: `[SE-2736]`;
- a short name for anything with no ticket, written the same way every time for the same thing: `[GitHub billing block]`;
- both names when a conversation becomes a ticket, on your first message about the ticket:
  `[SE-2736 · was GitHub billing block]`. The page then shows the two as one thread; after that, use the ticket's key alone;
- ` · ask` added when the message asks the owner something: `[GitHub billing block · ask]`. Asking the same thing
  again, before the owner answers, keeps the same tag.
- Each paragraph about another thread opens with that thread's tag, so nothing about one thing sits under another's
  tag: general remarks go under `[General]`. A message about nothing in particular has no tag.
- A turn with nothing new for the owner writes nothing at all: never "Nothing needs you right now" or any other line
  saying there is nothing, after a nudge, a teammate's message or anything else.
- An ask names what is wanted in its own paragraph, the last one before any command to run, so the page can show it.

The page hides the tag and files the message under it. The tag is the only place a ticket key may open a question to
the owner. A message from the owner that starts "Re <thread>: " is about that thread: answer it under the same tag.
Developers and testers write no tag for the ticket they hold: that is their thread. A paragraph about any other ticket
(one the delivery lead has them help with, say) opens with that ticket's tag, `[SE-2741]`, and the paragraphs after it
are that ticket's until one opens with another tag; back on their own ticket, they open the paragraph with its tag.
