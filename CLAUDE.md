# CLAUDE.md

## Read this first

**[docs/HANDOVER.md](docs/HANDOVER.md)** — what the project is, what state it is
in, and the six things that will bite you. It links the other five documents;
this file exists mainly to point at it, because nothing else does.

Most of what you need is already written down. The rest of this file is only
the conventions a new session cannot infer from the code.

## Be terse

**Chat replies and commit messages: extremely concise. Sacrifice grammar for
concision.** Fragments over sentences. Cut every word that survives only to
make a sentence well-formed.

Applies to prose written *at* the owner. Not to code comments, which stay as
they are — see HANDOVER's conventions; a comment explains why a line exists and
that reasoning does not compress. Not to `docs/`, and not to the FIVB email.

## Who merges

**Open a pull request; do not merge it.** One PR per idea, the reasoning in the
commit message. The repository owner reviews and merges — including your own
work, including when CI is green and the change is trivial. Never merge, never
approve, never enable auto-merge.

When a PR of yours merges while you are still working, verify your last pushed
commit is actually an ancestor of `origin/main` before touching anything else,
and never push a follow-up onto a branch that has already merged: that commit
strands silently where nobody will look for it again.

**Subscribe to every PR you open, as you open it.** Nothing — a merge, a CI
failure, a review — reaches a session that has not subscribed, so a merged PR
looks exactly like an untouched one. Two merged and one hit a conflict before
anyone noticed.

**PR titles and bodies are plain text, not HTML.** `&quot;` renders as those
six characters. Write the punctuation.

## Prove a regression test fails

A test written alongside a fix is worth nothing until you have watched it fail.
**Break the code the test guards and run it**, then restore. Check the total
test count is unchanged while doing so — a count that drops means you caused a
compile error, not the behaviour failure you were testing for.

This catches the assertion that passes on an empty list, and the one that
passes for a reason unrelated to the thing it names. Where a test guards a
boundary, break it in both directions: widening the rule and narrowing it
should each fail a different test.

## Coverage only goes up

Every feature arrives with the tests for it. CI counts what the unit and
browser tests run together, and fails a pull request that leaves less of the
code tested than `main` has. When it does, test the lines it names. Do not
exclude files, and do not write a test that runs a line without checking what
it did: that raises the number and proves nothing, and the rule above still
applies to every test added for it. `npm run coverage` gives the count locally.

## Numbers come from the archive

Already in HANDOVER, repeated because it is the convention most often broken
under time pressure: every count in a comment, document or PR description is
measured against live VIS data, not estimated. When a measurement contradicts
something already written down, the written thing is what changes.

## The published tree is regenerated, never merged

A conflict under `web/public/v1/` is resolved by running `npm run ingest` over
the merged source, never by choosing lines out of two machine-written files.

**A clean merge is not evidence the tree is right.** A branch that *adds*
generated files has nothing to conflict with, so one that regenerated before a
fix landed on main will reintroduce what the fix removed — 35 placeholder names
came back that way inside new classification files, past a clean merge and a
green suite. After merging main into anything touching the ingest, regenerate
and grep the artifact for whatever main just fixed.

## Design changes get a mockup first

Anything that changes how the site looks goes to the owner as a published
Artifact before it goes into a PR — real content from the archive, drawn in
both themes, with the options side by side. Declare the `artifact` capability
so the choice can be recorded on the page itself rather than in chat, and build
the static comparison first: the capability is granted per viewer and may not
resolve, and the page has to be readable either way.

**When the decision is about an interaction, make the mockup do it.** A still
of the finished state skips the question being asked: "lightbox or inline
expansion" is about what *opening* feels like. Both mockups drew the thing
already open, so the owner compared two end states and could click neither. It
is a page with a script in it — opening on click costs a few lines. Keep the
resting state complete, for the reader who never clicks and for the thumbnail.
