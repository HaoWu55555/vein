# why: invoices that explain themselves

Any value on this page can be asked "why?". The answer comes from the rules that made it, and from the history that blood-pg keeps of itself.

It needs a blood-pg that is built: the one in a folder `blood-pg` next to vein, or `PGD=/path/to/pgd`. Bun puts the page together.

    ./run.sh            # then open http://localhost:8090
    node check.mjs      # compares every answer with a model of the shop; SEED=2 plays other changes

Look at invoice 1001 as Ann, a customer. Ask why it is $412, then why the discount is 10%, then why there is no refund. Look at the same as Sam,
who works in support, and change the discount of invoice 1003.

## How it works

- **Sums and conditions are lists** (`parts` and `refund_rules` in `app/store.blood`). The page adds up the first and the refund itself demands all of the
  second. The explanation reads the same lists, one entry at a time, so it cannot say something else than what is done.
- **Changes** (`app/past.blood`). No table holds old values. `SHOW HISTORY ALL` gives the commits, and `SHOW CHANGES SINCE` says which of them changed the
  value. Each transaction of the app also adds a row to `request`, and the one in the same commit says who it was. A change made past the app is told as such.
- **Privacy.** A question about an invoice begins with the query that says who may see it. Customers hear "our support team", never names or notes.
- **React** knows nothing of this: `<Why of="total" invoice={1001}>$412</Why>` asks the server and shows the steps.

## What it is not

- There is no sign-in. The page says who is looking, and is believed.
- Finding a change goes back commit by commit and compares the whole table each time, about 20 ms for each commit of this small shop. A real one needs
  blood-pg to follow a single row through its history.
- Only the last change is told, not the ones before it.
- The history goes back as far as blood-pg keeps it.
- The words of the answers are written by hand for this app. Only what they are filled with is found automatically.
