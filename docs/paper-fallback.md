# Paper fallback: selling on paper while the server is down

What the counters do when the system cannot take sales, and how those paper sales are entered afterwards (#164,
revised review CA-18, §7.2). The owner and the pharmacist in charge review this procedure before the pilot.

**EVR** marks what needs expert validation before it is relied on. This procedure does not settle any legal or
fiscal requirement.

## Before it is needed

- **Print blank paper slips** (**Paper sale slips**, from **Late entry of paper sales**), and keep a stack at every
  counter. The web app is down too when the server is, so slips cannot be printed then.
  - Give a first number, such as `P-0001`, to number them. Each print run starts after the last number used. Or
    print them blank and number them by hand, with one series for the branch.
  - Keep unused slips together, in number order, so a missing one can be noticed.
- **Know who may enter them:** a user with `sales.late_entry` (Owner / Manager and Pharmacist by default).
- **Know the limit:** a slip can be entered up to `pos.late_entry_days` days after it was written (7 by default, a
  branch setting). After that, the system refuses it.

## When to switch to paper

Switch when the counter cannot complete a sale and the cause is not quickly fixed:

- the counter shows it cannot reach the server, or the page does not load;
- the server is off, restarting or being replaced (see `docs/power.md` for power cuts and the standby PC);
- the person in charge (the pharmacist on duty, or the manager) decides to switch.

Switch every counter at once, and switch back only when the person in charge says the system works again. Write the
time of each switch in the branch's log book.

A sale the counter had confirmed before the outage is in the system. Do not write it again on paper. If it is
unclear whether a sale went through, check it once the system is back (**Returns and voids**, by sale number, or
the shift's sales). Enter it from paper only if it is not there.

## What each paper slip records

One slip per sale, filled in at the counter while the customer is there:

- the **slip number** (printed, or written by hand);
- the **date and time** of the sale, on the 24-hour clock in Addis Ababa time, such as `14:30` (not the Ethiopian
  12-hour count of the day);
- **each line:** the product as on its pack, the unit (tablet, strip, box…), the quantity, the price and the amount;
- any **discount** given, and the **total**;
- **how it was paid:** cash, mobile money, bank or card with the payment's reference, or credit with the credit
  customer's name;
- **who sold it:** name and signature.

The customer may be given a copy. Whether a paper slip may serve as the customer's receipt, and what fiscal rules
apply to sales made on paper, is **EVR** (tax adviser).

**Prescription medicines are not sold on paper slips.** Late entry dispenses no prescription, and the system
refuses a prescription-only product entered late. How a prescription is dispensed and recorded during an outage is
for the pharmacist in charge to decide, within the pharmacy's existing paper registers. Whether and how it is entered
later is **EVR** (pharmacist and regulator) and a later part of this work.

Keep the slips' cash apart from what the drawer held before the outage, with the slips, until they are entered.

## Who enters the slips, and when

As soon as the system is back, and within `pos.late_entry_days` days:

1. A user with `sales.late_entry` **opens a shift**, at the drawer that takes the slips' cash, and puts the slips'
   cash in it.
2. On **Late entry of paper sales**, they ring up each slip as it reads: the lines and the payment, then the slip
   number, and the date and time written on it. **Enter the paper sale** enters it.
   - The sale is priced at today's prices. If the total differs from the slip's because a price changed since, the
     difference is a discount (with approval above the limit) or a cash variance. Write the reason on the slip.
   - The sale is dated on the day written on the slip. If that day is already closed, the sale is dated on the next
     open day, and still keeps the time written on it.
   - The system refuses a slip number entered before at the branch, whatever its case or spacing. It also refuses a
     time in the future, or one more than `pos.late_entry_days` days back.
3. They write on each slip the sale number it was entered as, and sign it.
4. When all slips are entered, they count the drawer and close the shift as usual.
5. The day report counts these sales among the day's sales and also lists them apart as **paper sales entered
   late**. The exceptions report charges each one to whoever entered it.

Keep the entered slips with the day's papers. How long they must be kept is **EVR** (accountant).

## Afterwards

- The manager checks the exceptions report (**Paper sales entered late**) against the slips, and the slip numbers for
  gaps.
- A slip that cannot be entered (too old, or refused) goes to the manager. It is not entered in another way.
