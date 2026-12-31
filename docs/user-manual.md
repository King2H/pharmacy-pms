# Pharmacy PMS: user manual (V1)

For everyone who works in the pharmacy: the owner, pharmacists, cashiers, the store keeper and the administrator.
It shows each daily task step by step. The screenshots are in English; every screen is also in Amharic.

Installing the server, backups and restores are in their own guides ([deployment.md](deployment.md),
[backup.md](backup.md), [restore.md](restore.md)). This manual only says what each person sees and does.

## Contents

1. [Before you start](#1-before-you-start)
2. [Signing in](#2-signing-in)
3. [Finding your way](#3-finding-your-way)
4. [Cashier: shifts and the counter](#4-cashier-shifts-and-the-counter)
5. [Pharmacist: prescriptions and controlled medicines](#5-pharmacist-prescriptions-and-controlled-medicines)
6. [Store keeper: receiving, counting and moving stock](#6-store-keeper-receiving-counting-and-moving-stock)
7. [Expiry, recalls and disposal](#7-expiry-recalls-and-disposal)
8. [Owner: closing the day, money and reports](#8-owner-closing-the-day-money-and-reports)
9. [Administrator: users, settings and the system status](#9-administrator-users-settings-and-the-system-status)
10. [When the computer is down: paper sales](#10-when-the-computer-is-down-paper-sales)
11. [Messages you may see](#11-messages-you-may-see)

## 1. Before you start

- **The computer.** In V1 the PMS runs on one PC in the pharmacy. Use **Google Chrome or Microsoft Edge**. Open the
  address your installer gave you (for example `https://pharmacy.local`). Nothing else is installed.
- **Your own user.** Everyone has their own username. Never share a password or a PIN: every sale, count and change
  records who did it, and the record cannot be changed afterwards.
- **Your role decides what you see.** A cashier sees the counter and shifts; a store keeper sees stock; the owner
  sees everything. A page you cannot use is not in your menu.
- **Dates.** Dates are shown in the Ethiopian calendar by default, for example *Tahsas 21, 2019 E.C.* Reports can
  also use the Gregorian calendar.
- **Money** is in birr, shown as `ETB 1,234.50` in English and `1,234.50 ብር` in Amharic.

## 2. Signing in

![The sign-in screen](user-manual/sign-in.png)

1. Choose **አማርኛ** or **English** at the top of the form.
2. Type your **username** and **password**, then press **Enter**.

**The first time**, you sign in with the one-time password the administrator gave you:

1. **Two-step sign-in**, if your role needs it: anyone who manages users, settings or backups, changes prices or
   dispenses controlled medicines (so the owner, the administrator and pharmacists). Install an
   authenticator app on your phone (for example Google Authenticator or Microsoft Authenticator), scan the code on
   the screen, and type the 6-digit code it shows.
2. **Recovery codes.** The screen shows ten codes once. Write them down and keep them somewhere safe, away from the
   PC. Each code lets you in once if you lose your phone.
3. **Choose your own password.** At least the length the screen asks for. Do not reuse another password.

**After that**, the PMS asks for the code from your phone at each sign-in, if your role uses two-step sign-in:

![The two-step code](user-manual/two-step-code.png)

**Sharing the counter PC.** **Switch user** hands the PC to another person: they sign in with their PIN and the
first person's work stays recorded as theirs. Administration pages need a full sign-in with the password, not a PIN. After a while without use, the PC **locks itself**; unlock it with
your PIN. Always **Sign out** when you leave.

**Wrong password.** After too many wrong attempts the account is locked for some minutes. If you forgot your
password, ask the administrator to reset it.

## 3. Finding your way

![The home page](user-manual/home.png)

- **The menu** on the left is grouped: *Sales*, *Patients and prescriptions*, *Catalogue*, *Purchasing*,
  *Inventory*, *Finance* and *Administration*. Click a group to open it. The button at the top left folds the menu
  to icons.
- **The home page** shows today at a glance: sales, takings by payment method, open shifts, prescriptions waiting,
  low stock, expiry, counts and prices waiting for a decision, and supplier invoices due. Click a title to open it.
- **The bar at the top** shows the branch, who is signed in, the language buttons, **My account**, **Switch user**
  and **Sign out**.
- **Picking a record.** Wherever you choose a product, supplier, patient or customer, type part of its name, code or
  barcode and choose it from the list.
- **Red banners** at the top of every page mean something needs attention, such as a failed backup. They say what to
  check. Tell the owner or the administrator.

## 4. Cashier: shifts and the counter

### 4.1 Open your shift

Nobody sells without an open shift. Open **Sales → My shift**, choose the **cash drawer**, type the **opening float**
(the cash in the drawer now, in birr) and press **Open the shift**.

### 4.2 Sell at the counter

Open **Sales → Counter**. The cursor is already in the product box.

![The counter](user-manual/counter.png)

1. **Add products.** Scan the barcode, or type the name or code and press **Enter**. Scanning a strip's barcode adds
   a strip; typing the code adds the smallest unit (a tablet). The line shows the stock left and the nearest
   expiry. The PMS takes the lot that expires first.
2. **Change a line.** **F3** goes to the quantity of the last line, **F4** to its unit. Press **Enter** to go back
   to the product box. **×** removes a line.
3. **Pay.** **F8** goes to the payment. For cash, type the cash given: the change appears as you type. Press
   **Enter** to complete the sale.
4. **Other ways to pay.** Add a payment method under *Payment*, such as telebirr, a card or a bank transfer. Every
   payment that is not cash needs its **transaction reference**, and a reference already used is refused. A sale
   can be split across several methods.
5. **The receipt.** **F9** prints the receipt of the sale just completed.

![The receipt](user-manual/receipt.png)

The receipt prints in Amharic by default, on 80 mm or 58 mm paper. Printing it again marks it **COPY**. A receipt
from the PMS is an internal receipt, not a fiscal one.

**Keys at the counter**

| Key | What it does |
|---|---|
| F2 | Back to the product box |
| F3 / F4 | Quantity / unit of the last line |
| F5 | Find the prescription or dispensing order |
| F6 | Discount on the last line |
| F7 | Discount on the whole sale |
| F8 | Pay |
| Enter | Complete the sale (from the payment) |
| F9 | Print the receipt |
| F10 | Hold the sale |
| F1 | Held sales |

### 4.3 Discounts

**F6** gives a discount on the line, **F7** on the sale: type `10%` for a percentage or `10` for birr. Above your
role's limit, someone whose limit covers it types their username and PIN or password to approve it. You cannot
approve your own discount.

### 4.4 Hold a sale

When a customer steps away, press **F10**, type a short note (for example *blue cap*) and press **Enter**. The
counter is free for the next customer. **F1** lists the held sales: type part of the note and choose
**Recall**. Held sales do not keep the stock aside.

### 4.5 Prescription medicines

A prescription (Rx) or controlled medicine cannot be sold without its prescription. The counter marks the line
*needs a prescription: find it with F5*. Press **F5**, find the prescription by its number, the patient or the
prescriber, and the line is linked to it. A pharmacist verifies it (section 5).

### 4.6 Credit customers

A clinic or company with a credit account pays later. Add the **Customer credit** payment method, find the customer
by name, and type the amount on credit. The screen shows what the customer owes and how much of the limit is left;
above the limit the sale is refused. **Finance → Customers → Statement** shows the account.

### 4.7 Returns and voids

![Returns and voids](user-manual/sale-returns.png)

Open **Sales → Returns and voids** and type the sale number from the receipt.

- **Void** a sale made by mistake, in the same open shift: type why it is voided and press **Void** with the sale's
  number. All of it goes back on the shelf.
- **Return** part of a sale: type the quantity of each item taken back and the reason, then **Return**. The refund
  is shown. Returned items go to **Quarantine**, not back on the shelf, unless you tick them as sealed and in date.

Above a limit, a void needs someone allowed to approve it.

### 4.8 Close your shift

Open **Sales → My shift** and close it. Count the cash in the drawer by notes and coins **before** you see what the
PMS expected: this is a *blind* count. The difference (the variance) is shown after you count. If there is one,
write why in the note.

## 5. Pharmacist: prescriptions and controlled medicines

### 5.1 Patients and prescribers

Open **Patients and prescriptions → Patients** to add or find a patient. Record the patient's **allergies**, or that
they have none known: the allergy record is shown every time you dispense for them. Prescribers and health
facilities have their own pages.

![Patients](user-manual/patients.png)

### 5.2 Enter a prescription

Open **Prescriptions**, add one, and choose the patient and the prescriber. Add each prescribed medicine with its
quantity and refills, the issue date, and attach a photo or scan of the paper prescription. A prescription can be
dispensed in parts; the PMS keeps the balance.

![Prescriptions](user-manual/prescriptions.png)

### 5.3 Dispense and verify

The pharmacy works in one of two ways (a setting):

- **One step:** the person at the counter links the prescription (F5) and sells it. A pharmacist verifies it at the
  counter with their username and PIN.
- **Two steps:** the counter prepares a **dispensing order** from the prescription and sends it to be verified. The
  pharmacist opens **Sales → Dispensing orders**, checks the order and the patient's allergies, and presses
  **Verify**. The cash desk opens the verified order and presses **Take payment**.

![Dispensing orders](user-manual/dispensing-orders.png)

Every dispensing records the verifying pharmacist.

### 5.4 Dispensing labels

From the receipt or the dispensing order, print a label with the patient's name and the directions, in Amharic or
English.

### 5.5 The registers

**Patients and prescriptions → Controlled drug register** lists every controlled medicine dispensed, with the patient,
the prescriber and the balance. **Prescription register** lists every prescription dispensed. Both can be filtered
by period, printed and exported.

![The controlled drug register](user-manual/controlled-register.png)

## 6. Store keeper: receiving, counting and moving stock

### 6.1 Purchase orders

Open **Purchasing → Purchase orders → New order**. Find the supplier, add each product with its quantity and expected
cost, and **Save draft**. When you send it to the supplier, press **Mark as sent**. The order can be printed.

![A new purchase order](user-manual/purchase-order.png)

### 6.2 Receive goods

Open **Purchasing → Goods receipts**, add one, with or without a purchase order.

![Goods receipts](user-manual/goods-receipts.png)

1. Find the supplier; type the supplier's **invoice number** and date.
2. Add each product: the quantity paid for, any **bonus** quantity, the cost per unit, and the **batch number** and
   **expiry** printed on the pack. Batch and expiry are always required.
3. **Save draft**, check it, tick any warning you have checked, and **Post**. Only posting adds the stock.

A mistyped batch or expiry on a posted receipt is corrected from the batch's page, with a reason
([batch-correction.md](batch-correction.md)).

### 6.3 Count stock

Open **Inventory → Stock counts → New count**. Choose the location (or all), and every product, a category or
chosen products. **Start the count**.

![The counting sheet](user-manual/stock-count.png)

1. For each lot, type what you **find** on the shelf, in any unit. Type `0` where there is none. The sheet does not
   show what the PMS expects: count what is there.
2. **Save** as you go. Selling can go on while you count.
3. **Finish counting** when every lot is counted.

**Someone else posts the count.** The owner (or whoever approves counts) opens it, reviews the differences, and
**posts** it, or **sends it back** for a recount of the lots that look wrong. Posting corrects the stock. A
pharmacist signs off any difference in a controlled medicine.

![Reviewing a count](user-manual/stock-count-review.png)

### 6.4 Move stock between locations

**Inventory → Stock transfers**: choose **From** and **To** (Store, Dispensary, Quarantine), add the products and
the lot of each, **Save draft** and **Post the transfer**. Only the Dispensary sells.

### 6.5 Adjustments

**Inventory → Stock adjustments** records damaged, broken, lost, stolen or found stock, with a reason. Above your
limit, someone allowed to approve adjustments types their name and PIN.

## 7. Expiry, recalls and disposal

### 7.1 Near expiry

**Inventory → Near expiry** lists the lots that expire soon, with their value. **Expiry calendar** shows them by
month. Every night, expired stock is moved out of sale automatically. Expired, blocked or recalled stock can never
be sold.

![Near expiry](user-manual/near-expiry.png)

### 7.2 Block a batch

When a batch is in doubt (a quality notice, damaged cartons), open **Inventory → Batches**, choose the batch and
**Block the batch** with a reason and a reference. None of it can be sold until it is unblocked.

![Blocking a batch](user-manual/batch-block.png)

**Recalls.** For a recall from the authority or the manufacturer, open **Inventory → Recalls** and enter it. The
batch's page shows where every unit went: which sales and which patients.

### 7.3 Disposal

Move the stock to **Quarantine** first (6.4). Then open **Inventory → Disposals**, add one, tick each lot to take and
its quantity, and record the **method**, the date, the **authority reference** and the **witnesses** (name and
role). **Post the disposal**. It can be printed for the authority. Returns to a supplier are made the same way from
**Purchasing → Supplier returns**.

![A disposal](user-manual/disposal.png)

## 8. Owner: closing the day, money and reports

### 8.1 Close the day

When every shift of the day is closed and counted, open **Sales → Day close**. It shows the day's sales, voids,
returns and each payment method. Press **Close the business day**, then **Yes, close and lock the day**. Nothing
more can be dated on that day, and this cannot be undone: anything later goes on the next business day. **Print the day report** for your records.

![Day close](user-manual/day-close.png)

### 8.2 Expenses

**Sales → Record an expense**: find the category, who was paid, the amount, the VAT if any and the payment method.
Cash paid from the drawer is taken from your open shift. An expense is never edited: a mistake is voided and
recorded again.

![Recording an expense](user-manual/expense.png)

### 8.3 Suppliers and customers

- **Finance → Payables**: supplier invoices, payments (with withholding where it applies), credit notes and how
  overdue each is.
- **Finance → Receivables** and **Sales → Take a customer payment**: what credit customers owe, and their payments.

### 8.4 Reports

Every report has the same period picker: a **day**, a **month**, the **fiscal year** or a **date range**, in the
**Ethiopian** or **Gregorian** calendar. Every report can be printed (choose *Save as PDF* in the print dialog for a
PDF) and exported to **CSV** or **Excel**.

![The sales report](user-manual/sales-report.png)

| Report | Where | What it answers |
|---|---|---|
| Sales | Sales → Sales report | Sales by day, shift, seller, product, category and payment method; returns and discounts |
| Profit and loss | Finance → Profit and loss | Sales, the lot cost of what was sold, expenses and profit for the period |
| Profitability | Finance → Profitability | Gross margin by product and category |
| Stock valuation | Inventory → Stock valuation | Stock at lot cost, as of any date |
| Stock movements | Inventory → Stock movements | Every movement of a product or lot, with its document |
| Slow-moving stock | Inventory → Slow-moving stock | What has not sold for a while |
| Purchases | Purchasing → Purchase history, Purchases summary | By supplier and by product, last cost |
| Exceptions | Administration → Exceptions by user | Voids, returns, overrides and discounts by user |
| Tax summary | Finance → Tax summary | Tax for the period, per the pharmacy's tax regime |

![Profit and loss](user-manual/profit-and-loss.png)

## 9. Administrator: users, settings and the system status

### 9.1 Users and roles

Open **Administration → Users → Add user**. Type the username and full name, tick the roles, and for a pharmacist
the qualification and licence number. The PMS shows a **one-time password once**: give it to the person, who
chooses their own at the first sign-in. To reset a forgotten password, open the user and choose **Reset password**;
for a lost phone, **Reset two-step sign-in**.

![Users](user-manual/users.png)

The administrator manages users and settings but does not sell or change stock: that keeps duties separate.
**Roles** lists what each role may do.

### 9.2 Settings and the audit log

**Settings** holds the pharmacy's choices, such as the near-expiry days and the counter mode. The **audit log**
records every document and every security event (sign-ins, changes of permissions or settings, and who opened a
patient's record). It cannot be changed.

### 9.3 The system status and backups

Open **Administration → System status** once a day.

![The system status](user-manual/system-status.png)

- **Backups** run every night by themselves, and each is restored as a test. The page shows the last good backup
  and the last restore test.
- **Restore to a moment (WAL archiving)** should say *On*, with a recent segment.
- **The off-site copy** reads *Not set up* in V1: the weekly USB rotation is the off-site copy. Each week, copy the
  newest backup file and the configuration file to the USB drive, swap it with the other drive, and keep one away
  from the pharmacy ([backup.md](backup.md#the-usb-rotation-v1s-off-site-copy)).
- A problem shows as a **red banner** on every page until it is fixed. [backup.md](backup.md) says what each one
  means.

## 10. When the computer is down: paper sales

If the PC or the power is down, sell on the printed **paper slips** ([paper-fallback.md](paper-fallback.md)). Write
the date and time (24-hour clock), each item, the quantities, prices and payment on every slip.

When the PMS is back, open **Sales → Late entry of paper sales** and type each slip in. Each sale is dated on the
day and time written on its slip, and the day report lists the late entries.

![Late entry of paper sales](user-manual/late-entries.png)

## 11. Messages you may see

| Message | What to do |
|---|---|
| *You have no open shift. Nobody sells without one.* | Open your shift (4.1) |
| *needs a prescription: find it with F5* | Link the prescription (4.5), or do not sell it |
| *Wrong username, password or PIN* | Type it again carefully; after several tries the account locks for some minutes |
| *Terminal locked* | Unlock with your PIN, or let another user sign in with theirs |
| A discount or void *above your limit* | Ask someone whose limit covers it to approve it |
| *You started or counted this count: someone else must post it* | Ask the owner to review and post the count |
| A red banner about backups | Tell the administrator; see [backup.md](backup.md) |

Something else looks wrong? Note the time, what you did and what you saw, and tell the owner. A serious problem
follows the [incident procedure](incident-response.md).
