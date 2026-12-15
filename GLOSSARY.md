# Dem Fragen

Dem Fragen answers a person's legal question with cited passages from a library of legal sources, and says when the library does not cover the question. It is legal information, not legal advice.

## Language

### Law

**Source**:
A piece of legal text in the library, such as one section of an Act, that an answer can cite. Each **Source** belongs to one **Area of law** and one **Country**.
_Avoid_: Document, file, entry, record

**Passage**:
A paragraph of a **Source** that an answer can cite on its own. Each **Passage** carries its **Lead-in**.
_Avoid_: Chunk, snippet, fragment

**Lead-in**:
The opening words of the sub-section or clause that a **Passage** sits under, which tell a reader what the paragraph qualifies.
_Avoid_: Heading, context, prefix

**Area of law**:
A subject the product answers questions about, such as employment or real estate. An **Area of law** serves one or more **Countries**.
_Avoid_: Domain, topic, practice area

**Country**:
The legal system a **Source** belongs to. Its code is IN for India or DE for Germany. Only India has content today.
_Avoid_: Region, locale, market, nation

**Jurisdiction**:
The part of its **Country** that a **Source** applies to: the whole country, one state, or one local area.
_Avoid_: Scope, location, region

**Verification**:
A lawyer's check that a **Source** is faithful to the law. It is given once for the whole **Source**, not for each **Passage**, and it ends when the text of the **Source** changes.
_Avoid_: Approval, sign-off

### Answering

**Provider**:
The service that runs the language model which classifies a question and writes its answer in **Live mode**.
_Avoid_: Vendor, backend

**Mock mode**:
An answering mode with no language model. A keyword classifier and template answers stand in for the model, while retrieval and the confidence gate still run for real. Its answers are labelled as mock.
_Avoid_: Demo, offline, test mode

**Live mode**:
An answering mode in which a **Provider**'s language model classifies the question and writes the answer.
_Avoid_: Production, real mode

**Eval**:
A fixed set of labelled questions, run in a mode, that scores how often the product gives the expected cited answer. Its results are reported with the mode they were run in.
_Avoid_: Benchmark, test
