# Batch correction: a mistyped batch number or expiry

What to do when a goods receipt or opening stock was posted with a batch number or expiry that does not match the
packs (#167, revised review CA-19). The owner and the pharmacist in charge review this procedure before the pilot.

**EVR** marks what needs expert validation before it is relied on. This procedure does not settle any legal or
regulatory requirement.

## Why it matters

FEFO, the near-expiry list, recalls and the controlled register all go by the batch and expiry in the system. A wrong
expiry can let a short-dated pack sell after newer ones, or hide it from the expiry run. A wrong batch number can make a
recall miss the stock.

## Who corrects it

A user with `batches.correct`: Owner / Manager and Pharmacist by default. Someone who notices a mismatch and cannot
correct it tells the pharmacist on duty. They do not adjust stock instead: an adjustment would lose the receipt, the
supplier and the cost.

## Before correcting

1. **Check the packs.** Read the batch number and expiry from at least two packs of the lot, and from the supplier's
   invoice or delivery note. If the packs disagree with each other, stop: quarantine the stock and contact the supplier.
2. **Find the batch** in **Batches**, by the number as it was typed. Its page lists, under **Where it came from**, each
   lot with the receipt or opening stock that brought it in.
3. **Check what cannot be corrected:**
   - a **recalled** batch: deal with the recall first (a return to the supplier or a disposal);
   - stock **found in a count** or **returned by a customer**: it was not typed from a receipt;
   - a lot with **nothing left**: what was sold stays as it was.

## Correcting

1. On the batch's page, press **Correct batch or expiry** on the lot's row.
2. Type the **batch number** and **expiry** exactly as printed on the packs. The expiry is a date (2027-03-15) or a
   month (03/2027).
3. Give the **reason**, for example "Expiry typed from the invoice, the packs say 03/2028".
4. Press **Correct the batch**. The correction opens, with its number (BCR).

What is left of the lot, at every location, moves to the corrected batch at the same cost, from the same receipt and
supplier. If the corrected batch number is new, the system creates it.

## After correcting

- **Relabel the shelf** if it shows the batch or expiry.
- **Sales already made** stay on the mistyped batch. The sales trace of either batch lists them all and names the
  other batch, so a recall of either reaches every customer.
- **A customer return** of something sold before the correction goes back to the mistyped batch. Correct that lot
  again the same way.
- **The controlled register** shows the correction as stock out of one batch and into the other, with the reason. It
  is not counted as received or issued. Whether the regulator must be told of a corrected entry in the register is
  **EVR** (pharmacist and regulator).
- **The exceptions report** lists each correction under the user who made it. The manager reviews them weekly.
- **Telling the supplier** of a wrong batch number or expiry on their invoice or delivery note is **EVR** (owner).
