# Writing Style

These rules cover text for anyone other than the user: Slack, GitHub PR text and review replies, Jira, Confluence, design docs, Google Docs, and email. Every such draft goes through the `ship-writing` skill, a short Slack reply included. The one exception is a one-line "Fixed in `<sha>`" review reply (GIT_WORKFLOW.md, "Review threads"). Every other review reply stays in the loop. Chat replies follow CLAUDE.md. Commit messages follow GIT_WORKFLOW.md, "Committing". A repo's own style guide or doc-lint wins where stricter or more specific.

Every rule is mandatory, and each **Test** is a required check. A draft that fails a test is not finished.

# Sentences

## Name the actor

The subject is whoever or whatever does the action. Use "we" only for a real team decision or action.

**Test.** Point at who or what performs each verb. If you can't, make the actor the subject. Make each "is", "are", "was", "were", or "been" plus a past participle active, unless the actor is unknown or irrelevant.

## Every sentence has a subject and a verb

Labels on purpose, like `TL;DR:` or a table cell, are the only exception.

**Test.** Find every sentence with no finite verb. Give it one, or delete it.

## One idea per sentence

A sentence carries one claim. Keep two clauses together only with "so", "because", "but", "unless", or "if", when the second is a cause, effect, contrast, or condition of the first.

**Test.** Split a bare "and", a "which" chain, and any semicolon, colon, or dash between independent clauses. Most sentences run 8 to 20 words. Past 25, split or cut, however well the clauses connect. If 4 or more sentences in a row sound like a checklist, join one causally linked pair, keeping it under 20 words.

## Cut the padding inside a sentence

**Test.** Delete each word or phrase in turn. If the meaning is unchanged, leave it deleted. Cut or replace on sight:

- Wordy phrases: "in order to" (to), "is able to" (can), "due to the fact that" (because), "a number of" (a count), "at this point" (now), "in terms of", "with regard to", "going forward".
- Verbs hidden in nouns: "make a decision" (decide), "perform an analysis" (analyze), "provide support for" (support).
- Filler adverbs: "basically", "essentially", "actually", "simply", "just", "really", "quite", "fairly". The user's kudos posts are the exception.
- Vague nouns where a specific one exists: "aspect", "element", "factor", "approach", "solution", "space", "landscape".
- Stretchy openers: "there is", "there are", "it is X that", "the fact that". Start with the subject and verb.
- Asides that interrupt the main clause: a parenthetical or "which" clause. Move it to its own sentence or cut it.

Cutting never drops a fact, number, name, or link. If a whole sentence is hollow, delete it and say so.

## Commit to the claim

Write like a colleague who knows the system. Commit with "will" and "must". Use short verbs: send, put, write, set up, use, run, keep, own. State a tradeoff in one sentence: who gains, and what they must now do. Say doubt once per claim in plain words: "we expect", "we do not know". Ground a claim in what happened: "In practice, this led to X."

**Test.** For each "should", "could", "may", "is recommended", and "it is suggested", decide whether the point is firm. If it is, write "will" or "must". If not, delete it.

## Plain words

Use the word a person says out loud. Keep a technical term only when it says something narrower than the plain word.

**Test.** For each unusual word, use the plain word if it says exactly the same thing. Cut on sight:

- Inflated words: `leverage`, `utilize`, `facilitate`, `commence`, `initiate`, `delve`, `dive into`, `unpack`, `robust`, `seamless`, `powerful`, `effortless`, `comprehensive`, `pivotal`, `transformative`, `groundbreaking`, `game-changing`, `revolutionary`, `world-class`, `next-generation`, `cutting-edge`, `intricate`, `holistic`, `myriad`, `plethora`, `realm`, `landscape`, `foster`, `testament to`, `underscores`, `actionable`, `learnings`, `best practices`, `at its core`, `synergy`, `paradigm shift`, `significant shift`.
- Formal connectives: "prior to" (before), "subsequent to" (after), "regarding" and "concerning" (about).
- Copula dodges: "serves as", "functions as", "acts as", "marks". Write "is" or "has".
- Metaphors for a property: `load-bearing`, `seam`, `heavy lifting`, `belt and suspenders`, `throughline`, `the whole game`, `lean into`, `double-click on`, `pave the way`, `shed light on`. Name the concrete property.
- Tics: "note that", "worth noting", "it is important to note", "cannot be overstated", "at the end of the day", "here's where it gets interesting", "let's break it down", "that's the tell", "sit with".
- Frames that announce importance instead of stating the fact.
- Hedges on a known fact: "might", "could potentially", "should generally", "arguably". Never stack two qualifiers on one claim.
- Bare intensifiers ("real", "genuine", "true") on an abstract noun. Name the property or cut the word.
- Contrast pivots: "not X, but Y", "not just X", "not only X", "X, never Y", a dash followed by "not". Say what the thing is. Keep a contrast only when readers would reach for the wrong tool.

## Describe the current state

State how things are now, and state decisions as facts.

**Test.** Rewrite each history word ("previously", "used to", "changed from", "no longer") as the current fact. Move each sentence that argues a choice is safe or obvious to the decision record, once. A design doc's History section and dated status line follow DESIGN_DOCS.md.

# Paragraphs and flow

## Lead with the point, at every level

The first sentence of a doc, section, paragraph, email, or reply carries the answer, decision, or ask. Give only the context the reader needs to accept it, and link the rest.

**Test.** Read only the first sentence of each unit. It states the point, not a setup. A doc opens with a commitment verb ("proposes", "decides", "replaces"), not "examines" or "explores". A design doc opens with its TL;DR.

## No warm-up, no wind-down

Start with the content and stop when it ends. A closer is fine only when it names one concrete next step, like "Next: run the tests."

**Test.** Delete the first and last sentences. If no fact was lost, leave them deleted and repeat. Delete any standalone sentence that only announces what comes next. Cut on sight: "Good question", "Great catch", "Short answer:", "Here's what I found", "To answer your question", "Let me explain", "In summary", "Let me know if you have questions", "Hope this helps".

## Length matches the question

**Test.** If the text could lose half its sentences and still answer, cut that half. For each edge case or caveat, name the decision it changes. If none, cut it.

## The first sentence stands alone

**Test.** In the first sentence of the doc and of every section and reply, check each pronoun and reference ("this", "that", "it", "these", "the above"). Its antecedent must sit inside the same sentence. If not, name the thing.

## Every sentence adds information

Each fact or decision appears once. Every pronoun has one clear referent. Every term is defined before the first sentence that relies on it.

**Test.** Delete each sentence in turn. If no new fact was lost, leave it deleted. For each pronoun with 2 candidate referents, repeat the noun.

## Examples follow the claim

**Test.** Remove each example or parenthetical. If the sentence stops making sense, restate the claim so it stands alone. An example that interrupts a clause or runs past a few words moves to the next sentence.

## Define in one sentence

A definition names the category, then the property that sets the term apart. Why it matters goes in the next sentence.

**Test.** Cross out everything after the definition's first sentence. A complete definition must remain.

## Reference only what the reader can open

Every identifier (doc name, task number, stage label, file path, ticket) must be one the reader can open or already recognizes.

**Test.** For each identifier, ask whether every reader at this destination can open or recognize it. If not, describe the behavior in plain words.

## One job per paragraph

**Test.** Title each paragraph in one short phrase. If the title needs "and", split it. A paragraph over 5 sentences usually fails.

## Reread after every edit

**Test.** After any edit, reread the whole section that contains it, top to bottom, as a first-time reader. Check for lost referents and repeated facts.

## Register follows the reader

Records (minutes, logs, research notes) stay terse and chronological. Broad announcements can use second person and warmth. A voice shift happens at a section boundary.

**Test.** Name each section's reader. The voice must match that reader.

## Brief and courteous

Write full sentences with their articles and verbs. Use "please" and "thanks" where a person would say them, once each.

**Test.** Read as the recipient. Cut words that talk down: "obviously", "clearly", "simply", "as I said", "as mentioned". Rephrase an order to a peer as a request. Restore missing words in anything that reads like a telegram.

# Formatting

- Use digits for numbers unless a style guide says otherwise.
- Never use an em dash or en dash. Use a period, a comma, or a colon. Hyphens appear only inside compound words.
- Bold a single word only when it carries a hard constraint, like "only" or "must". Never bold a label.
- Use bullets only for parallel items. If the bullets read naturally as one sentence joined with "and", write the sentence. Bold-label bullets and 5 same-shape bullets in a row are tells of generated text.
- Use a table when 3 or more items are compared on the same attributes, and follow it with a sentence stating what it shows.
- Link code, config, or schemas longer than about 10 lines. Embed only a minimal illustration.

# Evidence

Every claim can be checked by the reader without asking the writer.

- Replace vague quantifiers and adjectives ("several", "many", "significant", "fast") with counts, versions, identifiers, or links.
- Write calculations out term by term. Trace behavior claims to their source. Show a multi-step flow across systems as a diagram, one line per step.
- State the sample size or number of trials before the conclusion. Express real uncertainty as one plain qualifier.
- Include the log, output, or trace, not a claim that it passed.
- Show changes before and after in one view.

**Test.** For each claim, name what a skeptical reader needs to verify it. If that isn't in the text or linked, add it or soften the claim.

# The user's voice

Text goes out under the user's name, so it sounds like the user within the limits above. The user joins related clauses with "so", "because", or "but", uses "we" for team decisions, and writes in a spoken tone. Shared docs never use "I".

**Test.** Read the draft aloud. If 4 sentences in a row have the same short shape, join one causally linked pair.

## Slack

- Direct, professional, and casual, with no fluff. DMs stay short.
- Updates run "What's done, what's next, open questions", with exact PR numbers, metric names, and figures.
- The user says "unblock" and "POC" and uses technical names as they are.
- Emoji are rare in technical channels and absent in cross-team ones. Cross-team posts are more formal and link PRs and docs up front.
- Kudos posts stay warm and specific, add the personal why, and keep the user's intensifiers ("a lot of", "really"), "folks", and one exclamation mark.
- When editing the user's own text, fix only typos, spacing, and grammar.
