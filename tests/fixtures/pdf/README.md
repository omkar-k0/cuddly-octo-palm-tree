# PDF fixtures

Pages of the Karnataka Rent Act, 1999 as India Code serves it
(`34_of_2001_e.pdf`, English). Used by `tests/pdf-scrape.test.ts`.

- `karnataka-rent-act-pp46-49.pdf`: pages 46 to 49 of the Act, with the PDF's
  own text layer. Page 46 holds sections 50 to 52 and the tail of 49; page 47
  opens with the omitted section 53 and section 54, whose amendment notes are
  at the top of page 49.
- `scanned-page.pdf`: page 47 rendered to a picture and wrapped alone in a
  new PDF, so it has no text layer. This is what a scanned Act looks like.
- `karnataka-rent-act-p46-then-scanned.pdf`: page 46 with its text layer,
  then the scanned picture of page 47.
